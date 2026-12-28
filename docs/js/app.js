// Finanzas · interfaz principal
import { leer, escribir, borrar } from './almacen.js';
import { llamar, ErrorRed } from './api.js';
import * as cola from './cola.js';
import * as mes from './mes.js';
import * as resumen from './resumen.js';
import * as movimientos from './movimientos.js';
import * as plan from './plan.js';
import { formatearSoles, agruparMiles, fechaHoy, etiquetaFecha, uuid } from './formato.js';

const CATEGORIAS_POR_DEFECTO = ['Compras', 'Comida', 'Transporte', 'Consumibles', 'Entretenimiento',
  'Suscripciones', 'Salud', 'Educación', 'Otros'];
const FUENTES_POR_DEFECTO = ['Sueldo', 'Propina', 'Otros ingresos'];
const MAX_ENTEROS = 7;
const VISTAS = ['registro', 'movimientos', 'resumen', 'distribucion', 'recurrentes', 'conectar', 'ajustes'];
const PRINCIPALES = ['registro', 'movimientos', 'resumen'];

const $ = (id) => document.getElementById(id);
const el = {};
const estado = {
  vista: null,
  vistaPrevia: 'registro',
  tipo: leer('tipo', 'Gasto') === 'Ingreso' ? 'Ingreso' : 'Gasto',
  monto: '',
  categoria: null,
  fecha: fechaHoy(),
  fechaElegida: false,
  editando: null, // { tx, volverA, borrador } mientras se edita un movimiento
};

const conexion = () => leer('conexion', null);

// ------------------------------------------------------------ inicio
function iniciar() {
  ['app', 'btn-sync', 'btn-ajustes', 'aviso', 'monto', 'monto-cifra', 'categorias', 'fecha', 'fecha-texto',
    'contexto', 'teclado', 'btn-guardar', 'conectar-texto', 'conectar-error', 'btn-conectar',
    'btn-cancelar-conexion', 'ajustes-url', 'ajustes-pendientes', 'ajustes-sin-pendientes', 'ajustes-rechazados',
    'seccion-rechazados', 'btn-sincronizar', 'ajustes-version', 'nav', 'edicion', 'selector-mes']
    .forEach((id) => { el[id] = $(id); });

  cola.configurar({ obtenerConexion: conexion, alCambiar: pintarSync, alConfirmar: reflejarConfirmado });
  mes.configurar({ alCambiar: () => (estado.vista === 'movimientos' ? movimientos : resumen).cargar() });
  resumen.configurar({ obtenerConexion: conexion });
  movimientos.configurar({ obtenerConexion: conexion, alElegir: (tx) => abrirEditor(tx, 'movimientos') });
  plan.configurar({
    enviarYAvisar: enviarYAvisar,
    irA: mostrarVista,
    actualizarCatalogo: actualizarCatalogo,
    categorias: () => listaCategorias('Gasto'),
  });
  enlazarEventos();
  pintarTipo();
  pintarMonto();
  pintarFecha();

  if (conexion()) {
    mostrarVista('registro');
    actualizarCatalogo().catch(() => { /* sin red: se usan las categorías guardadas */ });
    sincronizarEnSilencio();
  } else {
    mostrarVista('conectar');
  }
  pintarSync();
  registrarServiceWorker();
}

function enlazarEventos() {
  document.querySelectorAll('.tipo [data-tipo]').forEach((b) => b.addEventListener('click', () => cambiarTipo(b.dataset.tipo)));

  el.teclado.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tecla]');
    if (b) teclear(b.dataset.tecla);
  });
  // Mantener presionado ⌫ borra todo el monto
  const borrarTodo = el.teclado.querySelector('[data-tecla="borrar"]');
  let relojBorrar = null;
  borrarTodo.addEventListener('pointerdown', () => {
    relojBorrar = setTimeout(() => { estado.monto = ''; pintarMonto(); relojBorrar = 'hecho'; }, 550);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => borrarTodo.addEventListener(ev, () => {
    if (relojBorrar && relojBorrar !== 'hecho') clearTimeout(relojBorrar);
  }));
  borrarTodo.addEventListener('click', (e) => {
    if (relojBorrar === 'hecho') { e.stopPropagation(); relojBorrar = null; }
  }, true);

  el.categorias.addEventListener('click', (e) => {
    const b = e.target.closest('[data-categoria]');
    if (!b) return;
    estado.categoria = estado.categoria === b.dataset.categoria ? null : b.dataset.categoria;
    pintarCategorias();
  });

  el.fecha.addEventListener('change', () => {
    estado.fecha = el.fecha.value || fechaHoy();
    estado.fechaElegida = estado.fecha !== fechaHoy();
    pintarFecha();
  });

  el.contexto.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.contexto.blur(); });
  el['btn-guardar'].addEventListener('click', guardar);

  // Teclado físico (útil en computadora)
  document.addEventListener('keydown', (e) => {
    const enCampo = e.target instanceof Element && e.target.matches('input, textarea');
    if (estado.vista !== 'registro' || enCampo || e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^[0-9]$/.test(e.key)) teclear(e.key);
    else if (e.key === '.' || e.key === ',') teclear('.');
    else if (e.key === 'Backspace') teclear('borrar');
    else if (e.key === 'Enter') guardar();
    else return;
    e.preventDefault();
  });

  el['btn-ajustes'].addEventListener('click', () => {
    const volver = { ajustes: estado.vistaPrevia, recurrentes: 'ajustes', distribucion: 'resumen' };
    mostrarVista(volver[estado.vista] || 'ajustes');
  });
  $('btn-recurrentes').addEventListener('click', () => mostrarVista('recurrentes'));
  $('dist-abrir').addEventListener('click', () => mostrarVista('distribucion'));
  $('btn-cancelar-edicion').addEventListener('click', () => mostrarVista(estado.editando.volverA));
  $('btn-borrar-mov').addEventListener('click', borrarMovimiento);
  el.nav.addEventListener('click', (e) => {
    const b = e.target.closest('[data-vista]');
    if (b && b.dataset.vista !== estado.vista) mostrarVista(b.dataset.vista);
  });
  el['btn-sync'].addEventListener('click', () => sincronizarConAviso());
  el.aviso.addEventListener('click', ocultarAviso);

  el['btn-conectar'].addEventListener('click', conectar);
  el['btn-cancelar-conexion'].addEventListener('click', () => mostrarVista('ajustes'));
  $('btn-probar').addEventListener('click', probarConexion);
  $('btn-catalogo').addEventListener('click', async () => {
    try {
      await actualizarCatalogo();
      avisar('Categorías actualizadas ✓', 'ok');
    } catch (e) {
      avisarError('No pude actualizar las categorías', e);
    }
  });
  $('btn-cambiar-conexion').addEventListener('click', () => mostrarVista('conectar'));
  $('btn-desconectar').addEventListener('click', desconectar);
  el['btn-sincronizar'].addEventListener('click', () => sincronizarConAviso());
  el['ajustes-rechazados'].addEventListener('click', (e) => {
    const b = e.target.closest('[data-accion]');
    if (!b) return;
    if (b.dataset.accion === 'reintentar') { cola.reintentarRechazado(b.dataset.id); sincronizarConAviso(); }
    if (b.dataset.accion === 'corregir') { corregirRechazado(b.dataset.id); return; }
    if (b.dataset.accion === 'descartar') cola.descartarRechazado(b.dataset.id);
    pintarAjustes();
  });

  window.addEventListener('online', sincronizarEnSilencio);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!estado.fechaElegida && !estado.editando) { estado.fecha = fechaHoy(); pintarFecha(); }
    if (estado.vista === 'resumen') resumen.abrir(); // también envía lo pendiente
    else if (estado.vista === 'movimientos') movimientos.abrir();
    else sincronizarEnSilencio();
  });
}

// ------------------------------------------------------------ vistas
function mostrarVista(nombre) {
  if (nombre !== 'registro') cerrarEditor();
  const editando = !!estado.editando;
  if (PRINCIPALES.indexOf(nombre) !== -1 && !editando) estado.vistaPrevia = nombre;
  estado.vista = nombre;
  VISTAS.forEach((v) => { $('vista-' + v).hidden = v !== nombre; });
  const conectado = !!conexion();
  el['btn-ajustes'].hidden = nombre === 'conectar' || editando;
  el['btn-ajustes'].textContent = { ajustes: 'Listo', recurrentes: 'Volver', distribucion: 'Cancelar' }[nombre] || 'Ajustes';
  el.edicion.hidden = !editando;
  el.app.classList.toggle('app--editando', editando);
  el['selector-mes'].hidden = nombre !== 'resumen' && nombre !== 'movimientos';
  el['btn-cancelar-conexion'].hidden = !(nombre === 'conectar' && conectado);
  if (nombre === 'conectar') {
    el['conectar-error'].hidden = true;
    el['conectar-texto'].value = '';
  }
  el.nav.hidden = nombre === 'conectar' || editando;
  el.nav.querySelectorAll('[data-vista]').forEach((b) => {
    if (b.dataset.vista === nombre) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  if (nombre === 'registro') pintarCategorias();
  if (nombre === 'resumen') resumen.abrir();
  else resumen.cerrar();
  if (nombre === 'movimientos') movimientos.abrir();
  else movimientos.cerrar();
  if (nombre === 'distribucion') plan.abrirDistribucion();
  if (nombre === 'recurrentes') plan.abrirRecurrentes();
  if (nombre === 'ajustes') pintarAjustes();
  window.scrollTo(0, 0);
}

// ------------------------------------------------------------ registro
function cambiarTipo(tipo) {
  if (tipo === estado.tipo) return;
  estado.tipo = tipo;
  estado.categoria = null;
  if (!estado.editando) escribir('tipo', tipo);
  pintarTipo();
  pintarCategorias();
}

function pintarTipo() {
  el.app.dataset.tipo = estado.tipo;
  document.querySelectorAll('.tipo [data-tipo]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.tipo === estado.tipo)));
  el.contexto.placeholder = estado.tipo === 'Ingreso' ? '¿De dónde vino? (opcional)' : 'Contexto (opcional)';
  pintarBoton();
}

function listaCategorias(tipo) {
  const cat = leer('catalogo', null);
  if ((tipo || estado.tipo) === 'Gasto') return cat && cat.categorias && cat.categorias.length ? cat.categorias : CATEGORIAS_POR_DEFECTO;
  return cat && cat.fuentes && cat.fuentes.length ? cat.fuentes : FUENTES_POR_DEFECTO;
}

function pintarCategorias() {
  const lista = listaCategorias();
  if (estado.categoria && lista.indexOf(estado.categoria) === -1) estado.categoria = null;
  el.categorias.replaceChildren(...lista.map((nombre) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.dataset.categoria = nombre;
    b.textContent = nombre;
    b.setAttribute('aria-checked', String(nombre === estado.categoria));
    return b;
  }));
  el.categorias.dataset.cantidad = String(lista.length);
  pintarBoton();
}

function teclear(tecla) {
  let m = estado.monto;
  if (tecla === 'borrar') {
    m = m.slice(0, -1);
  } else if (tecla === '.') {
    if (m.indexOf('.') === -1) m = (m || '0') + '.';
  } else {
    const partes = m.split('.');
    if (partes.length === 2) {
      if (partes[1].length < 2) m += tecla;
    } else if (partes[0] === '0' || partes[0] === '') {
      m = tecla;
    } else if (partes[0].length < MAX_ENTEROS) {
      m += tecla;
    }
  }
  estado.monto = m;
  pintarMonto();
}

function montoNumero() {
  const n = parseFloat(estado.monto);
  return isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function pintarMonto() {
  el['monto-cifra'].textContent = agruparMiles(estado.monto || '0');
  el.monto.classList.toggle('monto--vacio', montoNumero() === 0);
  pintarBoton();
}

function pintarFecha() {
  el.fecha.value = estado.fecha;
  el['fecha-texto'].textContent = etiquetaFecha(estado.fecha);
}

function puedeGuardar() {
  return montoNumero() > 0 && !!estado.categoria;
}

function pintarBoton() {
  const b = el['btn-guardar'];
  b.disabled = !puedeGuardar();
  if (montoNumero() === 0) b.textContent = 'Escribe el monto';
  else if (!estado.categoria) b.textContent = estado.tipo === 'Gasto' ? 'Elige la categoría' : 'Elige la fuente';
  else if (estado.editando) b.textContent = 'Guardar cambios';
  else b.textContent = 'Guardar ' + (estado.tipo === 'Gasto' ? 'gasto' : 'ingreso');
}

function reiniciarFormulario() {
  estado.monto = '';
  estado.categoria = null;
  estado.fecha = fechaHoy();
  estado.fechaElegida = false;
  el.contexto.value = '';
  pintarMonto();
  pintarCategorias();
  pintarFecha();
}

async function guardar() {
  if (!puedeGuardar()) return;
  if (estado.editando) { guardarEdicion(); return; }
  const tx = {
    id: uuid(),
    fecha: estado.fecha,
    tipo: estado.tipo,
    categoria: estado.categoria,
    contexto: el.contexto.value.trim(),
    monto: montoNumero(),
    origen: 'manual',
  };
  try {
    cola.encolar(tx);
  } catch (e) {
    avisar('No se pudo guardar', 'error', { persistente: true, detalle: 'El dispositivo no permitió guardar: ' + e.message });
    return;
  }
  reiniciarFormulario();
  await enviarYAvisar(tx.id, enUnaLinea(tx));
}

function enUnaLinea(tx) {
  return formatearSoles(tx.monto) + ' · ' + tx.categoria + (tx.fecha !== fechaHoy() ? ' · ' + etiquetaFecha(tx.fecha) : '');
}

/** Envía la cola y cuenta qué pasó con ese elemento en particular. */
async function enviarYAvisar(id, resumen, titulo) {
  avisar('Guardando…', 'neutro', { persistente: true, detalle: resumen });
  try {
    await cola.sincronizar();
    const r = cola.estadoDe(id);
    if (r.estado === 'enviado') avisar(titulo || 'Guardado ✓', 'ok', { detalle: resumen });
    else if (r.estado === 'rechazado') avisar('El Sheets no lo aceptó', 'error', { persistente: true, detalle: r.mensaje + ' Revísalo en Ajustes.' });
    else avisar('Guardado en el dispositivo', 'cola', { detalle: resumen + ' · se enviará pronto' });
  } catch (e) {
    if (e instanceof ErrorRed && navigator.onLine === false) {
      avisar('Sin conexión · guardado en el dispositivo', 'cola', { detalle: resumen + ' · se enviará solo cuando vuelva internet' });
    } else if (e instanceof ErrorRed) {
      avisar('Guardado en el dispositivo, aún no enviado', 'cola', { persistente: true, detalle: resumen + ' · ' + e.message });
    } else {
      avisar('No se pudo enviar al Sheets', 'error', { persistente: true, detalle: e.message + ' Quedó guardado en el dispositivo y se reintentará.' });
    }
  }
}

// ------------------------------------------------------------ editar y borrar
/** Reutiliza la pantalla de registro. Lo que estabas escribiendo se guarda y vuelve al terminar. */
function abrirEditor(tx, volverA) {
  estado.editando = {
    tx: tx,
    volverA: volverA,
    borrador: { tipo: estado.tipo, monto: estado.monto, categoria: estado.categoria, fecha: estado.fecha,
      fechaElegida: estado.fechaElegida, contexto: el.contexto.value },
  };
  ponerFormulario({ tipo: tx.tipo, monto: String(tx.monto), categoria: tx.categoria, fecha: tx.fecha, fechaElegida: true, contexto: tx.contexto || '' });
  mostrarVista('registro');
}

function cerrarEditor() {
  if (!estado.editando) return;
  const b = estado.editando.borrador;
  estado.editando = null;
  if (!b.fechaElegida) b.fecha = fechaHoy();
  ponerFormulario(b);
}

function ponerFormulario(f) {
  ['tipo', 'monto', 'categoria', 'fecha', 'fechaElegida'].forEach((k) => { estado[k] = f[k]; });
  el.contexto.value = f.contexto;
  pintarTipo();
  pintarMonto();
  pintarCategorias();
  pintarFecha();
}

function guardarEdicion() {
  const { tx: anterior, volverA } = estado.editando;
  const tx = {
    id: anterior.id,
    fecha: estado.fecha,
    tipo: estado.tipo,
    categoria: estado.categoria,
    contexto: el.contexto.value.trim(),
    monto: montoNumero(),
    origen: anterior.origen || 'manual',
  };
  try {
    const rechazado = cola.rechazados().find((r) => r.id === tx.id);
    if (rechazado && !rechazado.accion) cola.encolar(tx); // nunca llegó al Sheets: se envía como nuevo
    else cola.editar(tx);
    if (rechazado) cola.descartarRechazado(tx.id);
  } catch (e) {
    avisar('No se pudo guardar', 'error', { persistente: true, detalle: 'El dispositivo no permitió guardar: ' + e.message });
    return;
  }
  mostrarVista(volverA);
  enviarYAvisar(tx.id, enUnaLinea(tx), 'Cambios guardados ✓');
}

function borrarMovimiento() {
  const { tx, volverA } = estado.editando;
  if (!window.confirm('¿Borrar ' + enUnaLinea(tx) + '? No se puede deshacer.')) return;
  try {
    const rechazado = cola.rechazados().find((r) => r.id === tx.id);
    if (!rechazado || rechazado.accion) cola.eliminar(tx);
    if (rechazado) cola.descartarRechazado(tx.id);
  } catch (e) {
    avisar('No se pudo borrar', 'error', { persistente: true, detalle: 'El dispositivo no permitió guardar el cambio: ' + e.message });
    return;
  }
  mostrarVista(volverA);
  enviarYAvisar(tx.id, enUnaLinea(tx), 'Borrado ✓');
}

function corregirRechazado(id) {
  const r = cola.rechazados().find((x) => x.id === id);
  if (r) abrirEditor(r.accion ? r.tx : r, 'ajustes');
}

/** El servidor confirmó algo: las copias locales se ponen al día sin esperar a descargarlas de nuevo. */
function reflejarConfirmado(c) {
  if (c.accion === 'setDistribucion') resumen.aplicarDistribucion(c.datos);
  else if (c.accion === 'setRecurrentes') plan.aplicarRecurrentes(c.datos.recurrentes);
  else movimientos.aplicar(c);
}

// ------------------------------------------------------------ sincronización
function sincronizarEnSilencio() {
  if (!conexion() || !cola.porEnviar()) return;
  cola.sincronizar().catch((e) => {
    if (!(e instanceof ErrorRed)) {
      avisar('No se pudieron enviar los pendientes', 'error', { persistente: true, detalle: e.message });
    }
  });
}

async function sincronizarConAviso() {
  const n = cola.porEnviar();
  if (!n) {
    if (cola.rechazados().length) mostrarVista('ajustes');
    else avisar('Todo está enviado ✓', 'ok');
    return;
  }
  avisar('Enviando…', 'neutro', { persistente: true, detalle: n === 1 ? '1 cambio' : n + ' cambios' });
  try {
    await cola.sincronizar();
    const rech = cola.rechazados().length;
    if (rech) avisar('Enviado, con observaciones', 'error', { persistente: true, detalle: rech + ' no fue aceptado. Revísalo en Ajustes.' });
    else avisar('Todo enviado ✓', 'ok');
  } catch (e) {
    avisarError('No se pudo enviar', e);
  }
  if (estado.vista === 'ajustes') pintarAjustes();
}

function pintarSync() {
  const b = el['btn-sync'];
  if (!b) return;
  const n = cola.porEnviar();
  const rech = cola.rechazados().length;
  b.classList.toggle('sync--error', rech > 0);
  if (cola.sincronizando()) b.textContent = 'Enviando…';
  else if (n) b.textContent = n === 1 ? '1 por enviar' : n + ' por enviar';
  else if (rech) b.textContent = rech === 1 ? '1 con error' : rech + ' con error';
  b.hidden = !(n || rech) || estado.vista === 'conectar';
  if (estado.vista === 'ajustes') pintarAjustes();
  resumen.pintar();
  movimientos.pintar();
  if (estado.vista === 'recurrentes') plan.pintarRecurrentes();
}

// ------------------------------------------------------------ conexión
/** Busca la URL del Web App y el token dentro de cualquier texto pegado. */
export function interpretarCodigo(texto) {
  const t = String(texto || '');
  const mUrl = t.match(/https:\/\/script\.google\.com\/(?:a\/macros\/[^/\s]+|macros)\/s\/[A-Za-z0-9_-]+\/exec/);
  const resto = (mUrl ? t.replace(mUrl[0], ' ') : t).toUpperCase();
  const mTok = resto.match(/(?:^|[^A-Z0-9])([A-HJKMNP-Z2-9]{4}(?:[\s-]?[A-HJKMNP-Z2-9]{4}){4})(?![A-Z0-9])/);
  return {
    url: mUrl ? mUrl[0] : null,
    token: mTok ? mTok[1].replace(/[\s-]/g, '').match(/.{4}/g).join('-') : null,
  };
}

async function conectar() {
  const err = el['conectar-error'];
  err.hidden = true;
  const datos = interpretarCodigo(el['conectar-texto'].value);
  const anterior = conexion();
  if (!datos.url && anterior && datos.token) datos.url = anterior.url;  // cambiar solo el token
  if (!datos.token && anterior && datos.url) datos.token = anterior.token; // cambiar solo la URL
  if (!datos.url || !datos.token) {
    err.textContent = !datos.url && !datos.token
      ? 'No encontré ni la URL ni el token. Pega los dos.'
      : !datos.url
        ? 'Falta la URL del Web App: empieza con https://script.google.com/macros/s/ y termina en /exec.'
        : 'Falta el token: son 20 letras y números en 5 grupos, como ABCD-EFGH-JKMN-PQRS-TUVW.';
    err.hidden = false;
    return;
  }
  const boton = el['btn-conectar'];
  boton.disabled = true;
  boton.textContent = 'Conectando…';
  try {
    await llamar(datos, 'verificar', {});
    if (anterior && anterior.url !== datos.url) { resumen.olvidar(); movimientos.olvidar(); borrar('catalogo'); } // otro Sheets: sus datos no se mezclan
    escribir('conexion', { url: datos.url, token: datos.token });
    try { await actualizarCatalogo(); } catch (e) { /* se reintenta al abrir */ }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    mostrarVista('registro');
    avisar('Conectado ✓', 'ok', { detalle: 'Ya puedes registrar movimientos' });
    sincronizarEnSilencio();
  } catch (e) {
    err.textContent = e instanceof ErrorRed
      ? 'No hay conexión a internet. Conéctate y vuelve a intentar.'
      : 'No se pudo conectar: ' + e.message;
    err.hidden = false;
  } finally {
    boton.disabled = false;
    boton.textContent = 'Conectar';
  }
}

async function actualizarCatalogo() {
  const antes = cola.confirmaciones();
  const r = await llamar(conexion(), 'getConfig', {});
  // Si mientras tanto se guardó algo, los recurrentes de esta respuesta pueden ser los viejos.
  const rec = antes === cola.confirmaciones() ? r.recurrentes : leer('catalogo', {}).recurrentes;
  escribir('catalogo', { categorias: r.categorias, fuentes: r.fuentes, recurrentes: rec, anio: r.anio, actualizado: new Date().toISOString() });
  if (estado.vista === 'registro') pintarCategorias();
  return r;
}

async function probarConexion() {
  avisar('Probando…', 'neutro', { persistente: true });
  try {
    await llamar(conexion(), 'verificar', {});
    avisar('Conexión correcta ✓', 'ok', { detalle: 'El Sheets responde y el token es válido' });
  } catch (e) {
    avisarError('La conexión falló', e);
  }
}

function desconectar() {
  const n = cola.porEnviar();
  const pregunta = n
    ? 'Hay ' + n + ' cambio(s) sin enviar que se perderán. ¿Desconectar de todas formas?'
    : '¿Borrar la URL y el token de este dispositivo? Tus datos en el Sheets no se tocan.';
  if (!window.confirm(pregunta)) return;
  ['conexion', 'catalogo', 'cola', 'cambios', 'rechazados'].forEach(borrar);
  resumen.olvidar();
  movimientos.olvidar();
  mes.reiniciar();
  estado.vistaPrevia = 'registro';
  mostrarVista('conectar');
  pintarSync();
}

// ------------------------------------------------------------ ajustes
function pintarAjustes() {
  const c = conexion();
  el['ajustes-url'].textContent = c ? c.url.replace(/^https:\/\/script\.google\.com\/(.*\/)?s\/(.{6}).*(.{4})\/exec$/, '…/s/$2…$3/exec') : '—';

  const pend = cola.pendientes().concat(cola.cambios());
  el['ajustes-sin-pendientes'].hidden = pend.length > 0;
  el['btn-sincronizar'].hidden = pend.length === 0;
  el['ajustes-pendientes'].replaceChildren(...pend.map((tx) => itemLista(tx)));

  const rech = cola.rechazados();
  el['seccion-rechazados'].hidden = rech.length === 0;
  el['ajustes-rechazados'].replaceChildren(...rech.map((tx) => {
    const li = itemLista(tx);
    const motivo = document.createElement('p');
    motivo.className = 'lista__motivo';
    motivo.textContent = tx.error;
    const acciones = document.createElement('div');
    acciones.className = 'lista__acciones';
    const corregible = !tx.accion || tx.accion === 'editar';
    [['corregir', 'Corregir'], ['reintentar', 'Reintentar'], ['descartar', 'Descartar']].slice(corregible ? 0 : 1).forEach(([accion, texto]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'enlace';
      b.dataset.accion = accion;
      b.dataset.id = tx.id;
      b.textContent = texto;
      acciones.append(b);
    });
    li.append(motivo, acciones);
    return li;
  }));

  if ('caches' in window) {
    caches.keys().then((k) => {
      const v = k.find((x) => x.indexOf('finanzas-') === 0);
      el['ajustes-version'].textContent = v ? v.replace('finanzas-', '') : 'sin caché (modo desarrollo)';
    }).catch(() => {});
  }
}

const NOMBRES_CAMBIO = { editar: 'Editar: ', borrar: 'Borrar: ', setDistribucion: 'Distribución del mes', setRecurrentes: 'Gastos recurrentes' };

function itemLista(item) {
  const tx = item.accion ? item.tx : item;
  const li = document.createElement('li');
  li.className = 'lista__item';
  if (!tx) { // distribución o recurrentes
    const d = item.accion === 'setDistribucion' ? ' · ' + mes.MESES[item.datos.mes - 1] + ' ' + item.datos.anio : '';
    li.textContent = NOMBRES_CAMBIO[item.accion] + d;
    return li;
  }
  const izq = document.createElement('span');
  izq.textContent = (NOMBRES_CAMBIO[item.accion] || '') + etiquetaFecha(tx.fecha) + ' · ' + tx.categoria + (tx.contexto ? ' · ' + tx.contexto : '');
  const der = document.createElement('span');
  der.className = 'lista__monto' + (tx.tipo === 'Ingreso' ? ' lista__monto--ingreso' : '');
  der.textContent = (tx.tipo === 'Ingreso' ? '+' : '') + formatearSoles(tx.monto);
  const fila = document.createElement('div');
  fila.className = 'lista__fila';
  fila.append(izq, der);
  li.append(fila);
  return li;
}

// ------------------------------------------------------------ avisos
let relojAviso = null;

function avisar(titulo, tipo, opciones) {
  const o = opciones || {};
  clearTimeout(relojAviso);
  el.aviso.className = 'aviso aviso--' + (tipo || 'ok');
  el.aviso.querySelector('.aviso__titulo').textContent = titulo;
  el.aviso.querySelector('.aviso__detalle').textContent = o.detalle || '';
  el.aviso.hidden = false;
  requestAnimationFrame(() => el.aviso.classList.add('aviso--visible'));
  if (!o.persistente) relojAviso = setTimeout(ocultarAviso, tipo === 'cola' ? 4500 : 2600);
}

function avisarError(titulo, e) {
  avisar(titulo, e instanceof ErrorRed ? 'cola' : 'error', { persistente: !(e instanceof ErrorRed), detalle: e.message });
}

function ocultarAviso() {
  clearTimeout(relojAviso);
  el.aviso.classList.remove('aviso--visible');
  el.aviso.hidden = true;
}

// ------------------------------------------------------------ service worker
function registrarServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const local = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  if (local && !/[?&]sw=1/.test(location.search)) return; // en desarrollo, sin caché salvo que se pida
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker no registrado:', e));
}

iniciar();
