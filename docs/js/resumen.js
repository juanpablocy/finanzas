// Pantalla Resumen: disponible del mes, ranking por categoría y tendencia del año.
// Guarda la última respuesta de cada mes en el dispositivo: se ve al instante (y sin internet)
// mientras llega la versión nueva desde el Sheets.
import { leer, escribir, borrar } from './almacen.js';
import { llamar } from './api.js';
import * as cola from './cola.js';
import { MESES, vista, clave, alDia, irA } from './mes.js';
import { pintarCarga } from './carga.js';
import { formatearSoles } from './formato.js';

const MAX_GUARDADOS = 24;
const SVG = 'http://www.w3.org/2000/svg';

const $ = (id) => document.getElementById(id);

let obtenerConexion = () => null;
let abierta = false;
let turno = 0;          // descarta respuestas de un mes que ya no se está mirando
let cargando = false;
let error = null;

export function configurar(opciones) {
  obtenerConexion = opciones.obtenerConexion;
  $('resumen-actualizar').addEventListener('click', cargar);
  const g = $('grafico');
  g.addEventListener('click', (e) => elegirDesdeGrafico(e.target));
  g.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    elegirDesdeGrafico(e.target);
  });
}

export function abrir() {
  abierta = true;
  alDia();
  cargar();
}

export function cerrar() {
  abierta = false;
}

/** Borra los datos guardados en el dispositivo (al desconectar o cambiar de Sheets). */
export function olvidar() {
  turno++;
  cargando = false;
  error = null;
  borrar('panel');
}

// ------------------------------------------------------------ mes
function elegirDesdeGrafico(objetivo) {
  const b = objetivo.closest('[data-mes]');
  if (!b) return;
  const mes = Number(b.getAttribute('data-mes'));
  if (mes !== vista.mes) irA(vista.anio, mes);
}

// ------------------------------------------------------------ datos
export const guardado = (anio, mes) => leer('panel', {})[clave(anio, mes)] || null;

function guardarPanel(datos) {
  const panel = leer('panel', {});
  panel[clave(datos.anio, datos.mes)] = { hora: Date.now(), datos: datos };
  const sobrantes = Object.keys(panel).sort((a, b) => panel[b].hora - panel[a].hora).slice(MAX_GUARDADOS);
  sobrantes.forEach((k) => { delete panel[k]; });
  try { escribir('panel', panel); } catch (e) { /* sin espacio: solo se pierde la copia local */ }
}

/** Distribución del mes: la que acabas de definir (aunque falte enviarla) o la última recibida. */
export function distribucionDe(anio, mes) {
  const c = cola.cambioDe('dist-' + clave(anio, mes));
  const p = guardado(anio, mes);
  const d = c ? c.datos : p ? p.datos.resumen : null;
  return d ? { gastar: d.gastar, ahorrar: d.ahorrar, invertir: d.invertir } : null;
}

/** Refleja en la copia local una distribución que el servidor ya confirmó. */
export function aplicarDistribucion(d) {
  const panel = leer('panel', {});
  const p = panel[clave(d.anio, d.mes)];
  if (!p) return;
  Object.assign(p.datos.resumen, { gastar: d.gastar, ahorrar: d.ahorrar, invertir: d.invertir });
  try { escribir('panel', panel); } catch (e) { /* se corrige al actualizar */ }
}

/** La serie de 12 meses más reciente que tengamos de ese año, venga del mes que venga. */
function serieDe(anio) {
  const panel = leer('panel', {});
  const mejor = Object.keys(panel).map((k) => panel[k]).filter((p) => p.datos.anio === anio)
    .sort((a, b) => b.hora - a.hora)[0];
  return mejor ? mejor.datos.serie : null;
}

export async function cargar() {
  const mio = ++turno;
  const { anio, mes } = vista;
  cargando = true;
  error = null;
  pintar();
  try {
    // Primero se envía lo pendiente, para que los totales ya lo incluyan.
    if (cola.porEnviar()) await cola.sincronizar().catch(() => { /* se avisa abajo como "por enviar" */ });
    const r = await llamar(obtenerConexion(), 'dashboard', { anio: anio, mes: mes });
    if (mio !== turno) return;
    guardarPanel({ anio: r.anio, mes: r.mes, resumen: r.resumen, ranking: r.ranking, serie: r.serie });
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
  const { anio, mes } = vista;
  const panel = guardado(anio, mes);
  const serie = serieDe(anio);
  pintarCifras(panel, serie ? serie[mes - 1] : null);
  pintarRanking(panel);
  pintarTendencia(serie);
  pintarEstado(panel);
}

function pintarCifras(panel, delMes) {
  const r = panel ? distribucionDe(vista.anio, vista.mes) : null;
  const recibido = delMes ? delMes.ingresos : null;
  const gastado = delMes ? delMes.gastos : null;
  // Se recalcula con la serie más reciente para que las tres cifras siempre cuadren entre sí.
  const apartado = r ? r.ahorrar + r.invertir : 0;
  const disponible = r && delMes ? Math.round((recibido - gastado - apartado) * 100) / 100 : null;
  $('cifra-disponible').textContent = disponible === null ? '–' : sinMoneda(disponible);
  $('cifra-recibido').textContent = recibido === null ? '–' : formatearSoles(recibido);
  $('cifra-gastado').textContent = gastado === null ? '–' : formatearSoles(gastado);
  const notas = [];
  if (disponible !== null && disponible < 0) notas.push(apartado > 0 ? 'Te pasaste de lo que recibiste, contando lo apartado.' : 'Gastaste más de lo que recibiste.');
  if (apartado > 0) notas.push('Ya descuenta ' + formatearSoles(apartado) + ' para ahorrar e invertir.');
  $('nota-disponible').textContent = notas.join(' ');
  pintarDistribucion(r, gastado);
}

function pintarDistribucion(d, gastado) {
  const definida = !!d && d.gastar + d.ahorrar + d.invertir > 0;
  $('dist-cifras').hidden = !definida;
  $('dist-abrir').disabled = !d;
  $('dist-abrir').textContent = definida ? 'Cambiar distribución' : 'Repartir el dinero de este mes';
  if (!definida) return;
  $('dist-gastar').textContent = formatearSoles(d.gastar);
  $('dist-ahorrar').textContent = formatearSoles(d.ahorrar);
  $('dist-invertir').textContent = formatearSoles(d.invertir);
  const queda = Math.round((d.gastar - gastado) * 100) / 100;
  $('dist-nota').textContent = d.gastar <= 0 ? '' : queda >= 0
    ? 'Te quedan ' + formatearSoles(queda) + ' de lo que pensabas gastar.'
    : 'Te pasaste por ' + formatearSoles(-queda) + ' de lo que pensabas gastar.';
}

function pintarRanking(panel) {
  const lista = $('ranking');
  const vacio = $('ranking-vacio');
  const ranking = panel ? panel.datos.ranking : [];
  if (!ranking.length) {
    lista.replaceChildren();
    vacio.textContent = panel ? 'Sin gastos en este mes.' : cargando ? 'Cargando…' : 'Sin datos de este mes.';
    vacio.hidden = false;
    return;
  }
  vacio.hidden = true;
  const total = ranking.reduce((s, c) => s + c.monto, 0);
  const mayor = ranking[0].monto;
  lista.replaceChildren(...ranking.map((c) => {
    const li = document.createElement('li');
    li.className = 'puesto';
    const barra = nodo('span', 'puesto__barra');
    barra.style.width = Math.max(0.5, (c.monto / mayor) * 100) + '%';
    li.append(nodo('span', 'puesto__nombre', c.categoria), nodo('span', 'puesto__parte', porcentaje(c.monto / total)),
      nodo('span', 'puesto__monto', formatearSoles(c.monto)), barra);
    return li;
  }));
}

function pintarTendencia(serie) {
  const { anio, mes } = vista;
  $('tendencia-titulo').textContent = 'Ingresos y gastos ' + anio;
  $('leyenda-mes').textContent = MESES[mes - 1];
  $('leyenda-ingresos').textContent = serie ? formatearSoles(serie[mes - 1].ingresos) : '–';
  $('leyenda-gastos').textContent = serie ? formatearSoles(serie[mes - 1].gastos) : '–';
  $('tabla-anual').hidden = !serie;
  const g = $('grafico');
  if (!serie) {
    g.replaceChildren(nodo('p', 'grafico__vacio', cargando ? 'Cargando…' : 'Sin datos de este año.'));
    return;
  }
  const foco = g.contains(document.activeElement) ? document.activeElement.getAttribute('data-mes') : null;
  g.replaceChildren(dibujarColumnas(serie, mes));
  if (foco) g.querySelector('[data-mes="' + foco + '"]').focus({ preventScroll: true }); // redibujar no quita el foco
  const total = serie.reduce((t, s) => ({ ingresos: t.ingresos + s.ingresos, gastos: t.gastos + s.gastos }), { ingresos: 0, gastos: 0 });
  $('tabla-cuerpo').replaceChildren(...serie.map((s, i) => filaTabla(MESES[i], s, i + 1 === mes)));
  $('tabla-pie').replaceChildren(filaTabla('Total', total, false));
}

function filaTabla(nombre, s, actual) {
  const tr = document.createElement('tr');
  if (actual) tr.className = 'actual';
  const th = nodo('th', '', nombre);
  th.scope = 'row';
  tr.append(th, ...[s.ingresos, s.gastos, s.ingresos - s.gastos].map((n) => nodo('td', '', sinMoneda(n))));
  return tr;
}

function pintarEstado(panel) {
  const n = cola.pendientes().length + cola.cambios().filter((c) => c.accion === 'editar' || c.accion === 'borrar').length;
  pintarCarga($('resumen-estado'), $('resumen-actualizar'), {
    cargando: cargando,
    error: error,
    hora: panel ? panel.hora : null,
    nota: n === 0 ? '' : n === 1 ? 'Falta enviar 1 movimiento: aún no está sumado aquí.'
      : 'Falta enviar ' + n + ' movimientos: aún no están sumados aquí.',
  });
}

// ------------------------------------------------------------ gráfico
const ANCHO = 350;
const ALTO = 176;
const IZQ = 36;
const ARRIBA = 10;
const BASE = 152;

function dibujarColumnas(serie, mesElegido) {
  const svg = s('svg', { viewBox: '0 0 ' + ANCHO + ' ' + ALTO, class: 'columnas', role: 'group', 'aria-label': 'Ingresos y gastos por mes. Toca un mes para verlo.' });
  const { tope, paso } = escala(Math.max(...serie.map((m) => Math.max(m.ingresos, m.gastos))));
  const y = (v) => BASE - (v / tope) * (BASE - ARRIBA);
  const hueco = (ANCHO - IZQ) / 12;
  const x0 = (i) => IZQ + i * hueco;

  svg.append(s('rect', { class: 'columnas__elegido', x: x0(mesElegido - 1), y: 0, width: hueco, height: ALTO }));
  for (let v = 0; v <= tope + paso / 2; v += paso) {
    svg.append(s('line', { class: v === 0 ? 'columnas__base' : 'columnas__guia', x1: IZQ, x2: ANCHO, y1: y(v), y2: y(v) }));
    svg.append(s('text', { class: 'columnas__eje', x: IZQ - 6, y: y(v) + 3.5, 'text-anchor': 'end' }, corto(v)));
  }
  serie.forEach((m, i) => {
    const g = s('g', { class: 'columnas__mes', 'data-mes': i + 1, role: 'button', tabindex: 0, 'aria-pressed': i + 1 === mesElegido,
      'aria-label': MESES[i] + ': ingresos ' + formatearSoles(m.ingresos) + ', gastos ' + formatearSoles(m.gastos) });
    g.append(s('rect', { class: 'columnas__toque', x: x0(i), y: 0, width: hueco, height: ALTO }));
    [['ingresos', -10], ['gastos', 1]].forEach(([serieNombre, dx]) => {
      const v = m[serieNombre];
      if (v <= 0) return;
      const alto = Math.max(1, BASE - y(v));
      g.append(s('rect', { class: 'serie serie--' + serieNombre, x: x0(i) + hueco / 2 + dx, y: BASE - alto, width: 9, height: alto }));
    });
    g.append(s('text', { class: 'columnas__nombre', x: x0(i) + hueco / 2, y: BASE + 16, 'text-anchor': 'middle' }, MESES[i].slice(0, 3)));
    svg.append(g);
  });
  return svg;
}

/** Eje con números redondos: entre 2 y 4 divisiones. */
export function escala(maximo) {
  if (!(maximo > 0)) return { tope: 100, paso: 50 };
  const base = Math.pow(10, Math.floor(Math.log10(maximo / 2)));
  const paso = [1, 2, 2.5, 5, 10].map((k) => k * base).find((p) => maximo / p <= 4);
  return { tope: paso * Math.ceil(maximo / paso - 1e-9), paso: paso };
}

function corto(v) {
  const n = (x) => String(Math.round(x * 100) / 100);
  if (v >= 1e6) return n(v / 1e6) + ' M';
  if (v >= 1e4) return n(v / 1e3) + ' k';
  return n(v).replace(/\B(?=(\d{3})+(?!\d))/g, v >= 1000 ? ',' : '');
}

// ------------------------------------------------------------ ayudas
function nodo(etiqueta, clase, texto) {
  const e = document.createElement(etiqueta);
  if (clase) e.className = clase;
  if (texto !== undefined) e.textContent = texto;
  return e;
}

function s(etiqueta, atributos, texto) {
  const e = document.createElementNS(SVG, etiqueta);
  Object.keys(atributos).forEach((k) => e.setAttribute(k, atributos[k]));
  if (texto !== undefined) e.textContent = texto;
  return e;
}

const numero = new Intl.NumberFormat('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function sinMoneda(n) {
  return numero.format(Math.round(n * 100) / 100 || 0).replace('-', '−');
}

function porcentaje(parte) {
  const p = Math.round(parte * 100);
  return p < 1 ? '<1 %' : p + ' %';
}
