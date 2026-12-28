// Cola local de lo que falta enviar al Sheets. Todo pasa por aquí: primero se escribe en el
// dispositivo y luego se envía. Si no hay internet, se reintenta al abrir la app o al volver la conexión.
//
//   'cola'       movimientos nuevos. Reintentar es seguro: el servidor ignora los IDs que ya tiene.
//   'cambios'    editar, borrar, distribución y recurrentes. Uno por id: el último reemplaza al anterior.
//                También es seguro reintentarlos: repetirlos deja el Sheets igual.
//   'rechazados' lo que el servidor no aceptó; se revisa en Ajustes.
import { leer, escribir } from './almacen.js';
import { llamar, ErrorApi } from './api.js';

const TAM_LOTE = 50;
// Errores que no se arreglan reintentando: el cambio se aparta en vez de trabar la cola.
const DEFINITIVOS = ['no_encontrado', 'fecha_invalida', 'tipo_invalido', 'categoria_invalida', 'monto_invalido',
  'origen_invalido', 'id_invalido', 'datos_invalidos'];

let obtenerConexion = () => null;
let alCambiar = () => {};
let alConfirmar = () => {};
let activos = 0;
let confirmados = 0;
let marcas = 0;
let cadena = Promise.resolve();

export function configurar(opciones) {
  obtenerConexion = opciones.obtenerConexion;
  alCambiar = opciones.alCambiar || alCambiar;
  alConfirmar = opciones.alConfirmar || alConfirmar;
}

export const pendientes = () => leer('cola', []);
export const cambios = () => leer('cambios', []);
export const rechazados = () => leer('rechazados', []);
export const porEnviar = () => pendientes().length + cambios().length;
export const cambioDe = (id) => cambios().find((c) => c.id === id) || null;
export const sincronizando = () => activos > 0;
/** Cuenta lo que el servidor ya confirmó. Si cambia durante una consulta, esa respuesta puede estar vieja. */
export const confirmaciones = () => confirmados;

function notificar() {
  try { alCambiar(); } catch (e) { console.error(e); }
}

function confirmar(c) {
  confirmados++;
  try { alConfirmar(c); } catch (e) { console.error(e); }
}

export function encolar(tx) {
  // enviado:false = todavía no salió del dispositivo; se puede corregir aquí mismo sin avisar al servidor.
  escribir('cola', pendientes().concat([Object.assign({}, tx, { enviado: false })]));
  notificar();
}

/** c: { id, accion, datos, tx? } (tx solo sirve para mostrarlo). */
export function cambiar(c) {
  const nuevo = Object.assign({ marca: Date.now() + '-' + (++marcas) }, c);
  escribir('cambios', cambios().filter((x) => x.id !== c.id).concat([nuevo]));
  notificar();
}

function quitarCambio(marca) {
  const antes = cambios();
  const despues = antes.filter((c) => c.marca !== marca);
  escribir('cambios', despues);
  return despues.length < antes.length;
}

export function editar(tx) {
  const p = pendientes();
  const i = p.findIndex((t) => t.id === tx.id);
  if (i >= 0) {
    const salio = p[i].enviado !== false;
    p[i] = Object.assign({}, tx, { enviado: p[i].enviado });
    escribir('cola', p);
    if (!salio) { notificar(); return; }
  }
  cambiar({ id: tx.id, accion: 'editar', datos: { tx: paraServidor(tx) }, tx: paraServidor(tx) });
}

export function eliminar(tx) {
  const p = pendientes();
  const enCola = p.find((t) => t.id === tx.id);
  if (enCola) escribir('cola', p.filter((t) => t.id !== tx.id));
  if (enCola && enCola.enviado === false) { notificar(); return; }
  cambiar({ id: tx.id, accion: 'borrar', datos: { id: tx.id }, tx: paraServidor(tx) });
}

/** 'pendiente' | 'rechazado' (con mensaje) | 'enviado' */
export function estadoDe(id) {
  if (pendientes().some((t) => t.id === id) || cambioDe(id)) return { estado: 'pendiente' };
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

export function paraServidor(tx) {
  return { id: tx.id, fecha: tx.fecha, tipo: tx.tipo, categoria: tx.categoria, contexto: tx.contexto, monto: tx.monto, origen: tx.origen };
}

function rechazar(item, mensaje) {
  escribir('rechazados', rechazados().filter((r) => r.id !== item.id)
    .concat([Object.assign({}, item, { error: mensaje, rechazadoEn: new Date().toISOString() })]));
}

async function vaciar() {
  if (!porEnviar()) return;
  const conexion = obtenerConexion();
  if (!conexion) throw new ErrorApi('sin_conexion', 'La app no está conectada a tu Sheets.');
  activos++;
  notificar();
  try {
    await enviarNuevos(conexion); // primero los nuevos: un cambio puede referirse a uno de ellos
    await enviarCambios(conexion);
  } finally {
    activos--;
    notificar();
  }
}

async function enviarNuevos(conexion) {
  for (let vuelta = 0; vuelta < 100; vuelta++) {
    const lote = pendientes().slice(0, TAM_LOTE);
    if (!lote.length) return;
    const ids = new Set(lote.map((t) => t.id));
    escribir('cola', pendientes().map((t) => (ids.has(t.id) ? Object.assign({}, t, { enviado: true }) : t)));
    const r = await llamar(conexion, 'agregar', { txs: lote.map(paraServidor) });
    const porId = new Map((r.resultados || []).map((x) => [x.id, x]));
    if (!lote.some((tx) => porId.has(tx.id))) {
      throw new ErrorApi('respuesta_invalida', 'El servidor no confirmó los movimientos enviados.');
    }
    const resto = pendientes().filter((tx) => {
      const x = porId.get(tx.id);
      if (!x) return true;
      if (x.estado !== 'error') return false;
      const corregido = cambioDe(tx.id); // lo corregiste mientras se enviaba la versión rechazada
      if (corregido) { quitarCambio(corregido.marca); return true; }
      rechazar(paraServidor(tx), x.mensaje);
      return false;
    });
    escribir('cola', resto);
    lote.forEach((tx) => {
      const x = porId.get(tx.id);
      if (x && x.estado !== 'error') confirmar({ accion: 'agregar', tx: paraServidor(tx) });
    });
    notificar();
  }
}

async function enviarCambios(conexion) {
  for (let vuelta = 0; vuelta < 200; vuelta++) {
    const c = cambios()[0];
    if (!c) return;
    let respuesta;
    try {
      respuesta = await llamar(conexion, c.accion, c.datos);
    } catch (e) {
      if (!(e instanceof ErrorApi) || DEFINITIVOS.indexOf(e.codigo) === -1) throw e;
      if (quitarCambio(c.marca)) rechazar(c, e.message); // si no estaba, ya lo reemplazó uno más nuevo
      notificar();
      continue;
    }
    quitarCambio(c.marca);
    confirmar({ accion: c.accion, datos: c.datos, tx: c.tx, respuesta: respuesta });
    notificar();
  }
}

export function reintentarRechazado(id) {
  const r = rechazados().find((t) => t.id === id);
  if (!r) return;
  descartarRechazado(id);
  if (r.accion) cambiar({ id: r.id, accion: r.accion, datos: r.datos, tx: r.tx });
  else encolar(paraServidor(r));
}

export function descartarRechazado(id) {
  escribir('rechazados', rechazados().filter((t) => t.id !== id));
  notificar();
}
