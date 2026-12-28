// Pantalla Movimientos: la lista del mes. Tocar uno abre el editor.
// Muestra la última lista recibida del Sheets con lo que falta enviar ya aplicado encima.
import { leer, escribir, borrar } from './almacen.js';
import { llamar } from './api.js';
import * as cola from './cola.js';
import { vista, clave, alDia } from './mes.js';
import { pintarCarga } from './carga.js';
import { formatearSoles, etiquetaFecha } from './formato.js';

const MAX_GUARDADOS = 12;
const $ = (id) => document.getElementById(id);

let obtenerConexion = () => null;
let alElegir = () => {};
let abierta = false;
let turno = 0;
let cargando = false;
let error = null;
let pintada = null;

export function configurar(opciones) {
  obtenerConexion = opciones.obtenerConexion;
  alElegir = opciones.alElegir;
  $('mov-actualizar').addEventListener('click', cargar);
  $('mov-lista').addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    const m = b && listaDe(vista.anio, vista.mes).find((t) => t.id === b.dataset.id);
    if (m) alElegir(m);
  });
}

export function abrir() {
  abierta = true;
  pintada = null; // las etiquetas "Hoy" y "Ayer" pueden haber cambiado
  alDia();
  cargar();
}

export function cerrar() {
  abierta = false;
}

export function olvidar() {
  turno++;
  cargando = false;
  error = null;
  borrar('movs');
}

// ------------------------------------------------------------ datos
const guardados = () => leer('movs', {});

function guardarMes(k, lista) {
  const g = guardados();
  g[k] = { hora: Date.now(), lista: lista };
  Object.keys(g).sort((a, b) => g[b].hora - g[a].hora).slice(MAX_GUARDADOS).forEach((x) => { delete g[x]; });
  try { escribir('movs', g); } catch (e) { /* sin espacio: solo se pierde la copia local */ }
}

/** Refleja en la copia local un cambio que el servidor ya confirmó. */
export function aplicar(c) {
  const g = guardados();
  let creado = new Date().toISOString();
  Object.keys(g).forEach((k) => {
    const viejo = g[k].lista.find((t) => t.id === c.tx.id);
    if (viejo) creado = viejo.creado;
    g[k].lista = g[k].lista.filter((t) => t.id !== c.tx.id);
  });
  const mes = g[c.tx.fecha.slice(0, 7)];
  if (c.accion !== 'borrar' && mes) mes.lista.push(Object.assign({ creado: creado }, c.tx));
  try { escribir('movs', g); } catch (e) { /* se corrige al actualizar */ }
}

/** Copia del servidor + nuevos sin enviar + ediciones y borrados sin enviar. */
function listaDe(anio, mes) {
  const k = clave(anio, mes);
  const guardado = guardados()[k];
  const porId = new Map((guardado ? guardado.lista : []).map((t) => [t.id, t]));
  cola.pendientes().forEach((t) => porId.set(t.id, Object.assign({ creado: '9' }, t, { porEnviar: true })));
  cola.cambios().forEach((c) => {
    if (c.accion === 'borrar') porId.delete(c.id);
    if (c.accion === 'editar') porId.set(c.id, Object.assign({ creado: '9' }, porId.get(c.id), c.tx, { porEnviar: true }));
  });
  return Array.from(porId.values()).filter((t) => t.fecha.indexOf(k) === 0)
    .sort((a, b) => (a.fecha !== b.fecha ? (a.fecha < b.fecha ? 1 : -1) : String(b.creado).localeCompare(String(a.creado))));
}

export async function cargar() {
  const mio = ++turno;
  const { anio, mes } = vista;
  cargando = true;
  error = null;
  pintar();
  try {
    if (cola.porEnviar()) await cola.sincronizar().catch(() => { /* quedan marcados "por enviar" en la lista */ });
    for (let intento = 0; intento < 3; intento++) {
      const antes = cola.confirmaciones();
      const r = await llamar(obtenerConexion(), 'listarMes', { anio: anio, mes: mes });
      if (mio !== turno) return;
      if (antes !== cola.confirmaciones()) continue; // algo se guardó mientras tanto: pedir de nuevo
      guardarMes(clave(anio, mes), r.transacciones);
      break;
    }
  } catch (e) {
    if (mio !== turno) return;
    error = e;
  }
  cargando = false;
  pintar();
}

// ------------------------------------------------------------ pintar
export function pintar() {
  if (!abierta) return;
  const guardado = guardados()[clave(vista.anio, vista.mes)];
  const lista = listaDe(vista.anio, vista.mes);
  const firma = JSON.stringify(lista);
  if (firma !== pintada) { // redibujar solo si cambió: así no se pierde un toque a mitad de camino
    pintada = firma;
    pintarLista(lista);
  }
  const vacio = $('mov-vacio');
  vacio.hidden = lista.length > 0;
  vacio.textContent = guardado ? 'Sin movimientos en este mes.' : cargando ? 'Cargando…' : 'Sin datos de este mes.';
  pintarCarga($('mov-estado'), $('mov-actualizar'), { cargando: cargando, error: error, hora: guardado ? guardado.hora : null });
}

function pintarLista(lista) {
  const grupos = [];
  lista.forEach((t) => {
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.fecha === t.fecha) ultimo.txs.push(t);
    else grupos.push({ fecha: t.fecha, txs: [t] });
  });
  $('mov-lista').replaceChildren(...grupos.map(pintarDia));
}

function pintarDia(grupo) {
  const s = nodo('section', 'dia');
  s.append(nodo('h2', 'rotulo dia__titulo', etiquetaFecha(grupo.fecha)));
  grupo.txs.forEach((t) => {
    const b = nodo('button', 'mov');
    b.type = 'button';
    b.dataset.id = t.id;
    const ingreso = t.tipo === 'Ingreso';
    const notas = [t.contexto, t.origen === 'recurrente' ? 'recurrente' : '', t.porEnviar ? 'por enviar' : ''].filter(Boolean);
    b.append(nodo('span', 'mov__nombre', t.categoria),
      nodo('span', 'mov__monto' + (ingreso ? ' mov__monto--ingreso' : ''), (ingreso ? '+ ' : '') + formatearSoles(t.monto)));
    if (notas.length) b.append(nodo('span', 'mov__nota', notas.join(' · ')));
    s.append(b);
  });
  return s;
}

function nodo(etiqueta, clase, texto) {
  const e = document.createElement(etiqueta);
  e.className = clase;
  if (texto !== undefined) e.textContent = texto;
  return e;
}
