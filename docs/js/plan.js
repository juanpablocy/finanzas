// Distribución del mes (gastar / ahorrar / invertir) y gastos recurrentes.
import { leer, escribir } from './almacen.js';
import * as cola from './cola.js';
import * as resumen from './resumen.js';
import { MESES, vista, clave } from './mes.js';
import { formatearSoles, leerMonto, fechaHoy, etiquetaFecha } from './formato.js';

const $ = (id) => document.getElementById(id);
const PARTES = ['gastar', 'ahorrar', 'invertir'];
let op = {};

/** opciones: { enviarYAvisar(id, detalle, titulo), irA(vista), actualizarCatalogo(), categorias() } */
export function configurar(opciones) {
  op = opciones;
  PARTES.forEach((p) => $('campo-' + p).addEventListener('input', pintarReparto));
  $('btn-guardar-dist').addEventListener('click', guardarDistribucion);

  $('btn-rec-nuevo').addEventListener('click', () => abrirFormulario(null));
  $('rec-lista').addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    const r = b && (recurrentes() || []).find((x) => x.id === b.dataset.id);
    if (r) abrirFormulario(r);
  });
  ['rec-dia', 'rec-activo'].forEach((id) => $(id).addEventListener('change', pintarNotaDia));
  $('btn-rec-guardar').addEventListener('click', guardarRecurrente);
  $('btn-rec-eliminar').addEventListener('click', eliminarRecurrente);
  $('btn-rec-cancelar').addEventListener('click', cerrarFormulario);
  $('rec-dia').replaceChildren(...Array.from({ length: 31 }, (_, i) => opcion(String(i + 1))));
}

function opcion(valor) {
  const o = document.createElement('option');
  o.value = valor;
  o.textContent = valor;
  return o;
}

function mostrarError(id, texto) {
  $(id).textContent = texto || '';
  $(id).hidden = !texto;
}

// ------------------------------------------------------------ distribución
let mesDist = null;

export function abrirDistribucion() {
  mesDist = { anio: vista.anio, mes: vista.mes };
  const d = resumen.distribucionDe(mesDist.anio, mesDist.mes) || { gastar: 0, ahorrar: 0, invertir: 0 };
  $('dist-titulo').textContent = 'Reparte ' + MESES[mesDist.mes - 1].toLowerCase() + ' ' + mesDist.anio;
  PARTES.forEach((p) => { $('campo-' + p).value = d[p] ? String(d[p]) : ''; });
  mostrarError('dist-error', '');
  pintarReparto();
}

function pintarReparto() {
  const p = resumen.guardado(mesDist.anio, mesDist.mes);
  const recibido = p ? p.datos.resumen.ingresos : 0;
  const montos = PARTES.map((x) => leerMonto($('campo-' + x).value));
  $('dist-recibido').textContent = formatearSoles(recibido);
  if (montos.indexOf(null) !== -1) { $('dist-resto-nombre').textContent = 'Sin repartir'; $('dist-resto').textContent = '–'; return; }
  const resto = Math.round((recibido - montos.reduce((a, b) => a + b, 0)) * 100) / 100;
  $('dist-resto-nombre').textContent = resto < 0 ? 'Repartiste de más' : 'Sin repartir';
  $('dist-resto').textContent = formatearSoles(Math.abs(resto));
}

function guardarDistribucion() {
  const datos = { anio: mesDist.anio, mes: mesDist.mes };
  for (const p of PARTES) {
    datos[p] = leerMonto($('campo-' + p).value);
    if (datos[p] === null) {
      mostrarError('dist-error', 'Revisa el monto de "' + p + '": escribe solo números, por ejemplo 250.50.');
      return;
    }
  }
  const id = 'dist-' + clave(datos.anio, datos.mes);
  try {
    cola.cambiar({ id: id, accion: 'setDistribucion', datos: datos });
  } catch (e) {
    mostrarError('dist-error', 'El dispositivo no permitió guardar: ' + e.message);
    return;
  }
  op.irA('resumen');
  op.enviarYAvisar(id, 'Distribución de ' + MESES[datos.mes - 1].toLowerCase());
}

// ------------------------------------------------------------ recurrentes
let editando = null; // null = lista; {} = nuevo; {id,…} = existente
let revisando = false;
let errorLectura = '';

/** La tabla vigente: la que falta enviar, o la última leída de Config. null = todavía no se conoce. */
function recurrentes() {
  const c = cola.cambioDe('recurrentes');
  if (c) return c.datos.recurrentes;
  return leer('catalogo', {}).recurrentes || null;
}

/** Refleja en la copia local la tabla que el servidor ya confirmó. */
export function aplicarRecurrentes(lista) {
  escribir('catalogo', Object.assign(leer('catalogo', {}), { recurrentes: lista }));
}

export async function abrirRecurrentes() {
  cerrarFormulario();
  // Guardar reemplaza la tabla completa: primero se lee la versión actual del Sheets.
  revisando = true;
  errorLectura = '';
  pintarRecurrentes();
  try {
    await op.actualizarCatalogo();
  } catch (e) {
    errorLectura = e.message;
  }
  revisando = false;
  pintarRecurrentes();
}

export function pintarRecurrentes() {
  const lista = recurrentes();
  $('btn-rec-nuevo').disabled = revisando || !lista;
  $('rec-lista').replaceChildren(...(lista || []).slice().sort((a, b) => a.dia - b.dia).map((r) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mov' + (r.activo ? '' : ' mov--pausado');
    b.dataset.id = r.id;
    b.disabled = revisando;
    [['mov__nombre', r.nombre], ['mov__monto', formatearSoles(r.monto)],
      ['mov__nota', 'Día ' + r.dia + ' · ' + r.categoria + (r.activo ? '' : ' · en pausa')]].forEach(([clase, texto]) => {
      const e = document.createElement('span');
      e.className = clase;
      e.textContent = texto;
      b.append(e);
    });
    return b;
  }));
  const activos = (lista || []).filter((r) => r.activo);
  $('rec-estado').textContent = revisando ? 'Leyendo tu Sheets…'
    : !lista ? 'No pude leer tus gastos recurrentes. ' + errorLectura
      : (lista.length ? 'Total al mes: ' + formatearSoles(activos.reduce((s, r) => s + r.monto, 0)) + '.' : 'Todavía no tienes gastos recurrentes.') +
        (errorLectura ? ' No pude revisar si hay cambios en el Sheets: ' + errorLectura : '');
}

function abrirFormulario(r) {
  editando = r || {};
  $('rec-form-titulo').textContent = r ? r.nombre : 'Nuevo gasto recurrente';
  $('rec-nombre').value = r ? r.nombre : '';
  $('rec-monto').value = r ? String(r.monto) : '';
  const cats = op.categorias();
  $('rec-categoria').replaceChildren(...cats.map(opcion));
  $('rec-categoria').value = r && cats.indexOf(r.categoria) !== -1 ? r.categoria : cats.indexOf('Suscripciones') !== -1 ? 'Suscripciones' : cats[0];
  $('rec-dia').value = String(r ? r.dia : Number(fechaHoy().slice(8)));
  $('rec-activo').checked = r ? r.activo : true;
  $('btn-rec-eliminar').hidden = !r;
  mostrarError('rec-error', '');
  pintarNotaDia();
  $('rec-panel-lista').hidden = true;
  $('rec-panel-form').hidden = false;
  window.scrollTo(0, 0);
}

function cerrarFormulario() {
  editando = null;
  $('rec-panel-lista').hidden = false;
  $('rec-panel-form').hidden = true;
}

function pintarNotaDia() {
  const [a, m, hoy] = fechaHoy().split('-').map(Number);
  const dia = Number($('rec-dia').value);
  const cobro = Math.min(dia, new Date(a, m, 0).getDate());
  const partes = [];
  if (dia > 28) partes.push('En los meses más cortos se anota el último día.');
  const yaCorrio = editando.id && editando.activo && editando.dia <= hoy; // este mes ya se anotó
  if ($('rec-activo').checked && cobro <= hoy && !yaCorrio) {
    partes.push('Este mes ya llegó a ese día: se anotará en la próxima revisión diaria con fecha ' +
      etiquetaFecha(clave(a, m) + '-' + String(cobro).padStart(2, '0')).toLowerCase() +
      '. Si ya lo registraste a mano, borra uno de los dos; no volverá a crearse este mes.');
  }
  $('rec-nota-dia').textContent = partes.join(' ');
}

function guardarRecurrente() {
  const nombre = $('rec-nombre').value.trim();
  const monto = leerMonto($('rec-monto').value);
  if (!nombre) return mostrarError('rec-error', 'Escribe un nombre, por ejemplo Netflix.');
  if (!monto) return mostrarError('rec-error', 'Escribe un monto mayor que 0, por ejemplo 44.90.');
  const nuevo = {
    id: editando.id || 'r' + Array.from(crypto.getRandomValues(new Uint8Array(4)), (x) => x.toString(16).padStart(2, '0')).join(''),
    nombre: nombre,
    monto: monto,
    categoria: $('rec-categoria').value,
    dia: Number($('rec-dia').value),
    activo: $('rec-activo').checked,
  };
  const lista = recurrentes();
  const existe = lista.some((r) => r.id === nuevo.id);
  enviarTabla(existe ? lista.map((r) => (r.id === nuevo.id ? nuevo : r)) : lista.concat([nuevo]), nombre + ' · ' + formatearSoles(monto), 'Guardado ✓');
}

function eliminarRecurrente() {
  const { id, nombre } = editando;
  if (!window.confirm('¿Eliminar "' + nombre + '"? Deja de anotarse cada mes. Los gastos ya registrados no se borran.')) return;
  enviarTabla(recurrentes().filter((r) => r.id !== id), nombre, 'Eliminado ✓');
}

function enviarTabla(lista, detalle, titulo) {
  try {
    cola.cambiar({ id: 'recurrentes', accion: 'setRecurrentes', datos: { recurrentes: lista } });
  } catch (e) {
    mostrarError('rec-error', 'El dispositivo no permitió guardar: ' + e.message);
    return;
  }
  cerrarFormulario();
  pintarRecurrentes();
  op.enviarYAvisar('recurrentes', detalle, titulo);
}
