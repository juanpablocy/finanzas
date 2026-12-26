// Cola local de movimientos por enviar.
// Todo guardado pasa por aquí: primero se escribe en el iPhone y luego se envía.
// Si no hay internet, queda en la cola y se reintenta al abrir la app o al volver la conexión.
// Reintentar es seguro: el servidor ignora los IDs que ya tiene.
import { leer, escribir } from './almacen.js';
import { llamar, ErrorApi } from './api.js';

const CLAVE_COLA = 'cola';
const CLAVE_RECHAZADOS = 'rechazados';
const TAM_LOTE = 50;

let obtenerConexion = () => null;
let alCambiar = () => {};
let activos = 0;
let cadena = Promise.resolve();

export function configurar(opciones) {
  obtenerConexion = opciones.obtenerConexion;
  alCambiar = opciones.alCambiar || alCambiar;
}

export const pendientes = () => leer(CLAVE_COLA, []);
export const rechazados = () => leer(CLAVE_RECHAZADOS, []);
export const sincronizando = () => activos > 0;

function notificar() {
  try { alCambiar(); } catch (e) { console.error(e); }
}

export function encolar(tx) {
  escribir(CLAVE_COLA, pendientes().concat([tx]));
  notificar();
}

/** 'pendiente' | 'rechazado' (con mensaje) | 'enviado' */
export function estadoDe(id) {
  if (pendientes().some((t) => t.id === id)) return { estado: 'pendiente' };
  const r = rechazados().find((t) => t.id === id);
  if (r) return { estado: 'rechazado', mensaje: r.error };
  return { estado: 'enviado' };
}

/** Cada llamada espera a la anterior y luego intenta vaciar la cola completa. */
export function sincronizar() {
  const p = cadena.then(vaciar);
  cadena = p.catch(() => {});
  return p;
}

function paraServidor(tx) {
  return { id: tx.id, fecha: tx.fecha, tipo: tx.tipo, categoria: tx.categoria, contexto: tx.contexto, monto: tx.monto, origen: tx.origen };
}

async function vaciar() {
  if (!pendientes().length) return;
  const conexion = obtenerConexion();
  if (!conexion) throw new ErrorApi('sin_conexion', 'La app no está conectada a tu Sheets.');
  activos++;
  notificar();
  try {
    for (let vuelta = 0; vuelta < 100; vuelta++) {
      const lote = pendientes().slice(0, TAM_LOTE);
      if (!lote.length) return;
      const r = await llamar(conexion, 'agregar', { txs: lote.map(paraServidor) });
      const porId = new Map((r.resultados || []).map((x) => [x.id, x]));
      if (!lote.some((tx) => porId.has(tx.id))) {
        throw new ErrorApi('respuesta_invalida', 'El servidor no confirmó los movimientos enviados.');
      }
      const nuevosRechazados = [];
      const resto = pendientes().filter((tx) => {
        const x = porId.get(tx.id);
        if (!x) return true;
        if (x.estado === 'error') nuevosRechazados.push(Object.assign({}, tx, { error: x.mensaje, rechazadoEn: new Date().toISOString() }));
        return false; // creado, duplicado o rechazado: sale de la cola
      });
      if (nuevosRechazados.length) escribir(CLAVE_RECHAZADOS, rechazados().concat(nuevosRechazados));
      escribir(CLAVE_COLA, resto);
      notificar();
    }
  } finally {
    activos--;
    notificar();
  }
}

export function reintentarRechazado(id) {
  const r = rechazados().find((t) => t.id === id);
  if (!r) return;
  escribir(CLAVE_RECHAZADOS, rechazados().filter((t) => t.id !== id));
  const tx = Object.assign({}, r);
  delete tx.error;
  delete tx.rechazadoEn;
  encolar(tx);
}

export function descartarRechazado(id) {
  escribir(CLAVE_RECHAZADOS, rechazados().filter((t) => t.id !== id));
  notificar();
}
