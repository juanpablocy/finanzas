/**
 * ============================================================
 *  FINANZAS PERSONALES · Backend en Google Apps Script
 * ============================================================
 *  Este archivo se pega COMPLETO en el editor de Apps Script del
 *  Google Sheets de finanzas (Extensiones > Apps Script).
 *
 *  Funciones que ejecutas tú desde el editor (menú de funciones > Ejecutar):
 *    setup()            Crea o actualiza todas las hojas. Se puede repetir:
 *                       nunca borra Transacciones ni lo que escribiste en Config.
 *    generarToken()     Crea el token secreto y lo guarda en las Propiedades del script.
 *    mostrarToken()     Muestra el token actual en el registro de ejecución.
 *    regenerarToken()   Reemplaza el token (la app te pedirá el nuevo).
 *    instalarTrigger()  Activa el registro automático diario de gastos recurrentes.
 *
 *  Todo lo demás lo usa la app a través del Web App (doGet / doPost).
 *  Después de cambiar este código: Implementar > Gestionar implementaciones >
 *  lápiz (Editar) > Versión: "Nueva versión" > Implementar.
 * ============================================================
 */

const VERSION_API = '1.0.0';
const ZONA = 'America/Lima';

const HOJA_TX = 'Transacciones';
const HOJA_CFG = 'Config';
const HOJA_RES = 'Resumen';
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
  'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

const ENCABEZADOS_TX = ['ID', 'Fecha', 'Tipo', 'Categoría', 'Contexto', 'Monto', 'Origen', 'Creado'];
const TIPOS = ['Gasto', 'Ingreso'];
const ORIGENES = ['manual', 'recurrente'];

const CATEGORIAS_INICIALES = ['Compras', 'Comida', 'Transporte', 'Consumibles',
  'Entretenimiento', 'Suscripciones', 'Salud', 'Educación', 'Otros'];
const FUENTES_INICIALES = ['Sueldo', 'Propina', 'Otros ingresos'];

// Posiciones en la hoja Config. Los datos de cada tabla empiezan en la fila 5.
const CFG_FILA = 5;
const CFG_COL_CAT = 1;     // A      Categoría
const CFG_COL_FUENTE = 3;  // C      Fuente
const CFG_COL_REC = 5;     // E:J    ID | Nombre | Monto | Categoría | Día | Activo
const CFG_COL_DIST = 12;   // L:P    Año | Mes | Gastar | Ahorrar | Invertir

const FMT_SOLES = '"S/ "#,##0.00';
const FMT_FECHA = 'dd/mm/yyyy';
const FMT_FECHA_HORA = 'dd/mm/yyyy hh:mm';
const COLOR_TINTA = '#1f1d1a';
const COLOR_GRIS = '#8a8478';
const COLOR_FONDO_ENCABEZADO = '#f2efe8';

const ALFABETO_TOKEN = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin I, L, O, 0, 1 (no se confunden)
const LARGO_TOKEN = 20;
const MAX_LOTE = 200;

class ErrorApi extends Error {
  constructor(codigo, mensaje) {
    super(mensaje);
    this.codigo = codigo;
  }
}

// ============================================================
//  Web App: puntos de entrada
// ============================================================

/** GET: solo un ping de diagnóstico. No requiere token y no devuelve datos. */
function doGet(e) {
  const accion = e && e.parameter && e.parameter.accion ? String(e.parameter.accion) : 'ping';
  if (accion !== 'ping') {
    return salidaJson_({ ok: false, error: 'accion_no_permitida', mensaje: 'Por GET solo está disponible accion=ping.' });
  }
  return salidaJson_(ping_());
}

/**
 * POST: toda la API. La app envía Content-Type text/plain (evita el preflight de CORS)
 * con un cuerpo JSON: { token, accion, datos }.
 */
function doPost(e) {
  const texto = e && e.postData ? e.postData.contents : '';
  return salidaJson_(procesarPedido_(texto));
}

const ACCIONES = {
  verificar: () => ({ mensaje: 'Conexión y token correctos.', version: VERSION_API }),
  agregar: accionAgregar_,
  editar: accionEditar_,
  borrar: accionBorrar_,
  listarMes: accionListarMes_,
  dashboard: accionDashboard_,
  getConfig: accionGetConfig_,
  setDistribucion: accionSetDistribucion_,
  setRecurrentes: accionSetRecurrentes_,
};

function procesarPedido_(texto) {
  let pedido;
  try {
    pedido = JSON.parse(texto);
  } catch (err) {
    return { ok: false, error: 'json_invalido', mensaje: 'El cuerpo de la petición no es JSON válido.' };
  }
  if (!pedido || typeof pedido !== 'object') {
    return { ok: false, error: 'json_invalido', mensaje: 'El cuerpo de la petición no es JSON válido.' };
  }
  try {
    verificarToken_(pedido.token);
    const accion = String(pedido.accion || '');
    if (!Object.prototype.hasOwnProperty.call(ACCIONES, accion)) {
      throw new ErrorApi('accion_desconocida', 'Acción desconocida: "' + accion + '".');
    }
    const datos = pedido.datos && typeof pedido.datos === 'object' ? pedido.datos : {};
    return Object.assign({ ok: true, accion: accion }, ACCIONES[accion](datos));
  } catch (err) {
    return { ok: false, error: err.codigo || 'error_interno', mensaje: mensajeDe_(err) };
  }
}

function ping_() {
  const r = { ok: true, app: 'finanzas', version: VERSION_API, hora: new Date().toISOString() };
  try {
    r.hojaAccesible = !!libro_().getSheetByName(HOJA_TX);
    if (!r.hojaAccesible) {
      r.ok = false;
      r.error = 'sin_setup';
      r.mensaje = 'No existe la hoja Transacciones. Ejecuta setup() en el editor.';
    }
  } catch (err) {
    r.ok = false;
    r.hojaAccesible = false;
    r.error = 'sin_acceso_hoja';
    r.mensaje = mensajeDe_(err);
  }
  r.tokenConfigurado = !!PropertiesService.getScriptProperties().getProperty('TOKEN');
  return r;
}

// ============================================================
//  Token secreto
// ============================================================

function generarToken() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('TOKEN')) {
    console.log('Ya existe un token y NO lo cambié.\n' +
      '· Para verlo: ejecuta mostrarToken().\n' +
      '· Para reemplazarlo: ejecuta regenerarToken() (tendrás que ingresarlo de nuevo en la app).');
    return;
  }
  const token = crearToken_();
  props.setProperty('TOKEN', token);
  console.log('Token creado y guardado en las Propiedades del script:\n\n        ' + token +
    '\n\nNo lo pegues en chats ni en archivos. Lo ingresarás una sola vez en la app.');
}

function mostrarToken() {
  const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  console.log(token ? 'Tu token es:\n\n        ' + token : 'Todavía no hay token. Ejecuta generarToken().');
}

function regenerarToken() {
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');
  generarToken();
}

function crearToken_() {
  const n = ALFABETO_TOKEN.length;
  const limite = Math.floor(256 / n) * n; // muestreo por rechazo: sin sesgo
  let salida = '';
  while (salida.length < LARGO_TOKEN) {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
      Utilities.getUuid() + Utilities.getUuid() + Date.now());
    for (let i = 0; i < bytes.length && salida.length < LARGO_TOKEN; i++) {
      const v = (bytes[i] + 256) % 256;
      if (v < limite) salida += ALFABETO_TOKEN.charAt(v % n);
    }
  }
  return salida.match(/.{4}/g).join('-');
}

function verificarToken_(token) {
  const esperado = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!esperado) {
    throw new ErrorApi('token_no_configurado', 'El servidor no tiene token. Ejecuta generarToken() en el editor de Apps Script.');
  }
  if (typeof token !== 'string' || !igualSeguro_(normalizarToken_(token), normalizarToken_(esperado))) {
    throw new ErrorApi('no_autorizado', 'Token incorrecto. Revísalo en la configuración de la app.');
  }
}

/** Acepta minúsculas, espacios y guiones: "abcd efgh..." equivale a "ABCD-EFGH-...". */
function normalizarToken_(t) {
  return String(t).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function igualSeguro_(a, b) {
  if (a.length !== b.length) return false;
  let dif = 0;
  for (let i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return dif === 0;
}

// ============================================================
//  Acciones de la API
// ============================================================

/** datos: { txs: [tx, ...] } o { tx }. Ignora IDs ya registrados (idempotente). */
function accionAgregar_(d) {
  const lista = Array.isArray(d.txs) ? d.txs : (d.tx ? [d.tx] : []);
  if (!lista.length) throw new ErrorApi('datos_invalidos', 'No se envió ninguna transacción.');
  if (lista.length > MAX_LOTE) throw new ErrorApi('datos_invalidos', 'Máximo ' + MAX_LOTE + ' transacciones por envío.');
  const resultados = agregarTransacciones_(libro_(), lista);
  const contar = (estado) => resultados.filter((r) => r.estado === estado).length;
  return { resultados: resultados, creados: contar('creado'), duplicados: contar('duplicado'), errores: contar('error') };
}

function agregarTransacciones_(ss, lista) {
  const cfg = leerConfig_(ss);
  return conBloqueo_(() => {
    const hoja = hoja_(ss, HOJA_TX);
    const ids = new Set(idsExistentes_(hoja));
    const ahora = new Date();
    const filas = [];
    const resultados = [];
    lista.forEach((tx) => {
      try {
        const v = validarTx_(tx, cfg);
        if (ids.has(v.id)) {
          resultados.push({ id: v.id, estado: 'duplicado' });
          return;
        }
        ids.add(v.id);
        filas.push(filaTx_(v, ahora));
        resultados.push({ id: v.id, estado: 'creado' });
      } catch (err) {
        if (!err.codigo) throw err;
        resultados.push({ id: tx && tx.id ? String(tx.id) : null, estado: 'error', error: err.codigo, mensaje: err.message });
      }
    });
    if (filas.length) {
      const desde = hoja.getLastRow() + 1;
      asegurarFilas_(hoja, desde + filas.length - 1);
      hoja.getRange(desde, 1, filas.length, ENCABEZADOS_TX.length).setValues(filas);
    }
    return resultados;
  });
}

/** datos: { tx } con el mismo id. Cambia fecha, tipo, categoría, contexto y monto. */
function accionEditar_(d) {
  const ss = libro_();
  const v = validarTx_(d.tx, leerConfig_(ss));
  return conBloqueo_(() => {
    const hoja = hoja_(ss, HOJA_TX);
    const fila = buscarFila_(hoja, v.id);
    if (!fila) throw new ErrorApi('no_encontrado', 'No encontré ese movimiento. Puede que ya se haya borrado.');
    hoja.getRange(fila, 2, 1, 5).setValues([[serialDeIso_(v.fecha), v.tipo, v.categoria, textoSeguro_(v.contexto), v.monto]]);
    return { id: v.id, estado: 'editado' };
  });
}

/** datos: { id }. Si ya no existe, responde "no_existia" (también es idempotente). */
function accionBorrar_(d) {
  const id = validarId_(d.id);
  const ss = libro_();
  return conBloqueo_(() => {
    const hoja = hoja_(ss, HOJA_TX);
    const fila = buscarFila_(hoja, id);
    if (!fila) return { id: id, estado: 'no_existia' };
    hoja.deleteRow(fila);
    return { id: id, estado: 'borrado' };
  });
}

/** datos: { anio, mes }. Devuelve los movimientos del mes, del más reciente al más antiguo. */
function accionListarMes_(d) {
  const ss = libro_();
  const { anio, mes } = anioMes_(d, ss);
  const prefijo = anio + '-' + pad2_(mes) + '-';
  const lista = leerTransacciones_(ss)
    .filter((t) => t.fecha.indexOf(prefijo) === 0)
    .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : b.fila - a.fila))
    .map(sinFila_);
  return { anio: anio, mes: mes, transacciones: lista };
}

/** datos: { anio, mes }. Resumen del mes, ranking por categoría y serie de los 12 meses. */
function accionDashboard_(d) {
  const ss = libro_();
  const { anio, mes } = anioMes_(d, ss);
  const cfg = leerConfig_(ss);
  const serie = MESES.map((nombre, i) => ({ mes: i + 1, nombre: nombre, ingresos: 0, gastos: 0 }));
  const porCategoria = {};
  leerTransacciones_(ss).forEach((t) => {
    const partes = t.fecha.split('-').map(Number);
    if (partes[0] !== anio) return;
    const s = serie[partes[1] - 1];
    if (t.tipo === 'Ingreso') s.ingresos += t.monto;
    if (t.tipo === 'Gasto') {
      s.gastos += t.monto;
      if (partes[1] === mes) porCategoria[t.categoria] = (porCategoria[t.categoria] || 0) + t.monto;
    }
  });
  serie.forEach((s) => { s.ingresos = redondear_(s.ingresos); s.gastos = redondear_(s.gastos); });
  const dist = cfg.distribucion.find((x) => x.anio === anio && x.mes === mes) || { gastar: 0, ahorrar: 0, invertir: 0 };
  const actual = serie[mes - 1];
  const ranking = Object.keys(porCategoria)
    .map((c) => ({ categoria: c, monto: redondear_(porCategoria[c]) }))
    .sort((a, b) => b.monto - a.monto);
  return {
    anio: anio,
    mes: mes,
    resumen: {
      ingresos: actual.ingresos,
      gastos: actual.gastos,
      balance: redondear_(actual.ingresos - actual.gastos),
      gastar: dist.gastar,
      ahorrar: dist.ahorrar,
      invertir: dist.invertir,
      disponible: redondear_(actual.ingresos - actual.gastos - dist.ahorrar - dist.invertir),
    },
    ranking: ranking,
    serie: serie,
  };
}

function accionGetConfig_() {
  const ss = libro_();
  return Object.assign({ zona: ss.getSpreadsheetTimeZone(), version: VERSION_API }, leerConfig_(ss));
}

/** datos: { anio, mes, gastar, ahorrar, invertir }. Crea o reemplaza la fila de ese mes. */
function accionSetDistribucion_(d) {
  const anio = entero_(d.anio, 2000, 2100, 'Año');
  const mes = entero_(d.mes, 1, 12, 'Mes');
  const montos = ['gastar', 'ahorrar', 'invertir'].map((k) => {
    const n = Number(d[k] == null || d[k] === '' ? 0 : d[k]);
    if (!isFinite(n) || n < 0 || n > 1e9) throw new ErrorApi('monto_invalido', 'El monto para "' + k + '" no es válido.');
    return redondear_(n);
  });
  const ss = libro_();
  return conBloqueo_(() => {
    const hoja = hoja_(ss, HOJA_CFG);
    const ultima = Math.max(hoja.getLastRow(), CFG_FILA);
    const claves = hoja.getRange(CFG_FILA, CFG_COL_DIST, ultima - CFG_FILA + 1, 2).getValues();
    let fila = 0;
    let ultimaOcupada = CFG_FILA - 1;
    claves.forEach((k, i) => {
      if (String(k[0]).trim() !== '') ultimaOcupada = CFG_FILA + i;
      if (Number(k[0]) === anio && Number(k[1]) === mes) fila = CFG_FILA + i;
    });
    if (!fila) fila = ultimaOcupada + 1;
    asegurarFilas_(hoja, fila);
    hoja.getRange(fila, CFG_COL_DIST, 1, 5).setValues([[anio, mes].concat(montos)]);
    return { distribucion: { anio: anio, mes: mes, gastar: montos[0], ahorrar: montos[1], invertir: montos[2] } };
  });
}

/** datos: { recurrentes: [{ id?, nombre, monto, categoria, dia, activo }] }. Reemplaza la tabla completa. */
function accionSetRecurrentes_(d) {
  if (!Array.isArray(d.recurrentes)) throw new ErrorApi('datos_invalidos', 'Falta la lista de recurrentes.');
  if (d.recurrentes.length > 50) throw new ErrorApi('datos_invalidos', 'Máximo 50 gastos recurrentes.');
  const ss = libro_();
  const cfg = leerConfig_(ss);
  const vistos = new Set();
  const lista = d.recurrentes.map((r) => {
    if (!r || typeof r !== 'object') throw new ErrorApi('datos_invalidos', 'Gasto recurrente vacío.');
    const id = r.id ? String(r.id).trim() : 'r' + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    if (!/^[A-Za-z0-9_-]{2,30}$/.test(id) || vistos.has(id)) throw new ErrorApi('datos_invalidos', 'ID de recurrente inválido o repetido: ' + id);
    vistos.add(id);
    const nombre = String(r.nombre || '').trim().slice(0, 60);
    if (!nombre) throw new ErrorApi('datos_invalidos', 'Cada gasto recurrente necesita un nombre.');
    const monto = Number(r.monto);
    if (!isFinite(monto) || monto <= 0 || monto > 1e9) throw new ErrorApi('monto_invalido', 'Monto inválido en "' + nombre + '".');
    const categoria = String(r.categoria || '').trim();
    if (cfg.categorias.indexOf(categoria) === -1) throw new ErrorApi('categoria_invalida', 'Categoría inválida en "' + nombre + '".');
    const dia = entero_(r.dia, 1, 31, 'Día del mes de "' + nombre + '"');
    return { id: id, nombre: nombre, monto: redondear_(monto), categoria: categoria, dia: dia, activo: r.activo !== false };
  });
  return conBloqueo_(() => {
    const hoja = hoja_(ss, HOJA_CFG);
    const ultima = Math.max(hoja.getLastRow(), CFG_FILA);
    const viejo = hoja.getRange(CFG_FILA, CFG_COL_REC, ultima - CFG_FILA + 1, 6);
    viejo.clearDataValidations();
    viejo.clearContent();
    if (lista.length) {
      asegurarFilas_(hoja, CFG_FILA + lista.length - 1);
      hoja.getRange(CFG_FILA, CFG_COL_REC, lista.length, 6)
        .setValues(lista.map((r) => [r.id, textoSeguro_(r.nombre), r.monto, r.categoria, r.dia, r.activo]));
      hoja.getRange(CFG_FILA, CFG_COL_REC + 5, lista.length, 1).insertCheckboxes();
    }
    return { recurrentes: lista };
  });
}

// ============================================================
//  Gastos recurrentes (trigger diario)
// ============================================================

/** La ejecuta el trigger diario. También puedes ejecutarla a mano: nunca duplica. */
function procesarRecurrentes() {
  const r = procesarRecurrentes_(null);
  console.log('Recurrentes registrados hoy: ' + r.registrados + (r.resultados.length ? '\n' + JSON.stringify(r.resultados) : ''));
  const errores = r.resultados.filter((x) => x.estado === 'error');
  if (errores.length) {
    // Lanzar un error hace que Google te envíe un correo avisando del fallo.
    throw new Error('Algunos gastos recurrentes no se pudieron registrar: ' + JSON.stringify(errores));
  }
  return r;
}

/**
 * Registra, para el mes de "hoy", cada recurrente activo cuyo día ya llegó.
 * Guarda qué registró (REC_HECHOS) para no volver a crearlo aunque lo borres a mano.
 */
function procesarRecurrentes_(hoyIso) {
  const ss = libro_();
  const hoy = hoyIso || Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  const partes = hoy.split('-').map(Number);
  const anio = partes[0];
  const mes = partes[1];
  const dia = partes[2];
  const ultimoDia = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  const periodo = anio + '-' + pad2_(mes);
  const periodoAnterior = mes === 1 ? (anio - 1) + '-12' : anio + '-' + pad2_(mes - 1);
  const props = PropertiesService.getScriptProperties();
  const hechos = new Set(JSON.parse(props.getProperty('REC_HECHOS') || '[]'));

  const pendientes = [];
  leerConfig_(ss).recurrentes.forEach((r) => {
    if (!r.activo) return;
    const diaCobro = Math.min(Math.max(1, Math.floor(r.dia)), ultimoDia); // día 31 en un mes de 30 → día 30
    if (dia < diaCobro) return;
    const id = 'rec-' + r.id + '-' + periodo;
    if (hechos.has(id)) return;
    pendientes.push({
      id: id, fecha: periodo + '-' + pad2_(diaCobro), tipo: 'Gasto', categoria: r.categoria,
      contexto: r.nombre, monto: r.monto, origen: 'recurrente',
    });
  });
  if (!pendientes.length) return { registrados: 0, resultados: [] };

  const resultados = agregarTransacciones_(ss, pendientes);
  resultados.forEach((x) => { if (x.estado !== 'error') hechos.add(x.id); });
  const vigentes = Array.from(hechos).filter((id) => id.endsWith(periodo) || id.endsWith(periodoAnterior));
  props.setProperty('REC_HECHOS', JSON.stringify(vigentes));
  return { registrados: resultados.filter((x) => x.estado === 'creado').length, resultados: resultados };
}

/** Crea (o recrea) el trigger diario de las 6:00 a. m. (hora de Lima). */
function instalarTrigger() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'procesarRecurrentes')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('procesarRecurrentes').timeBased().everyDays(1).atHour(6).inTimezone(ZONA).create();
  console.log('Listo: procesarRecurrentes() correrá todos los días entre las 6 y 7 a. m. (hora de Lima).');
}

// ============================================================
//  Lectura y validación de datos
// ============================================================

function libro_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  const activo = SpreadsheetApp.getActiveSpreadsheet();
  if (activo) return activo;
  throw new ErrorApi('sin_setup', 'Falta ejecutar setup() desde el editor de Apps Script.');
}

function hoja_(ss, nombre) {
  const h = ss.getSheetByName(nombre);
  if (!h) throw new ErrorApi('sin_setup', 'No existe la hoja "' + nombre + '". Ejecuta setup() en el editor.');
  return h;
}

function leerConfig_(ss) {
  const hoja = hoja_(ss, HOJA_CFG);
  const anio = Number(hoja.getRange('B1').getValue()) || Number(Utilities.formatDate(new Date(), ZONA, 'yyyy'));
  const ultima = Math.max(hoja.getLastRow(), CFG_FILA);
  const datos = hoja.getRange(CFG_FILA, 1, ultima - CFG_FILA + 1, 16).getValues();
  const columna = (c) => datos.map((f) => String(f[c - 1]).trim()).filter((x) => x !== '');
  const recurrentes = datos
    .filter((f) => String(f[4]).trim() !== '')
    .map((f) => ({
      id: String(f[4]).trim(),
      nombre: leerTexto_(f[5]),
      monto: Number(f[6]) || 0,
      categoria: String(f[7]).trim(),
      dia: Number(f[8]) || 1,
      activo: f[9] === true || /^(true|verdadero|sí|si)$/i.test(String(f[9]).trim()),
    }));
  const distribucion = datos
    .filter((f) => Number(f[11]) && Number(f[12]))
    .map((f) => ({
      anio: Number(f[11]), mes: Number(f[12]),
      gastar: Number(f[13]) || 0, ahorrar: Number(f[14]) || 0, invertir: Number(f[15]) || 0,
    }));
  return {
    anio: anio,
    categorias: columna(CFG_COL_CAT),
    fuentes: columna(CFG_COL_FUENTE),
    recurrentes: recurrentes,
    distribucion: distribucion,
  };
}

function leerTransacciones_(ss) {
  const hoja = hoja_(ss, HOJA_TX);
  const tz = ss.getSpreadsheetTimeZone();
  const ultima = hoja.getLastRow();
  if (ultima < 2) return [];
  return hoja.getRange(2, 1, ultima - 1, ENCABEZADOS_TX.length).getValues()
    .map((f, i) => ({
      fila: i + 2,
      id: String(f[0]).trim(),
      fecha: isoDeCelda_(f[1], tz),
      tipo: String(f[2]).trim(),
      categoria: String(f[3]).trim(),
      contexto: leerTexto_(f[4]),
      monto: redondear_(Number(f[5]) || 0),
      origen: String(f[6] || 'manual').trim(),
      creado: f[7] instanceof Date ? f[7].toISOString() : String(f[7] || ''),
    }))
    .filter((t) => t.id && t.fecha);
}

function idsExistentes_(hoja) {
  const ultima = hoja.getLastRow();
  if (ultima < 2) return [];
  return hoja.getRange(2, 1, ultima - 1, 1).getValues().map((f) => String(f[0]).trim());
}

function buscarFila_(hoja, id) {
  const ultima = hoja.getLastRow();
  if (ultima < 2) return 0;
  const celda = hoja.getRange(2, 1, ultima - 1, 1).createTextFinder(id).matchCase(true).matchEntireCell(true).findNext();
  return celda ? celda.getRow() : 0;
}

function validarTx_(tx, cfg) {
  if (!tx || typeof tx !== 'object') throw new ErrorApi('datos_invalidos', 'Transacción vacía.');
  const id = validarId_(tx.id);
  const fecha = String(tx.fecha || '').trim();
  if (!esIsoValida_(fecha)) throw new ErrorApi('fecha_invalida', 'Fecha inválida (se espera AAAA-MM-DD).');
  const tipo = String(tx.tipo || '').trim();
  if (TIPOS.indexOf(tipo) === -1) throw new ErrorApi('tipo_invalido', 'El tipo debe ser Gasto o Ingreso.');
  const categoria = String(tx.categoria || '').trim();
  const permitidas = tipo === 'Gasto' ? cfg.categorias : cfg.fuentes;
  if (permitidas.indexOf(categoria) === -1) {
    throw new ErrorApi('categoria_invalida', '"' + categoria + '" no es una ' +
      (tipo === 'Gasto' ? 'categoría de gasto' : 'fuente de ingreso') + ' de tu Config.');
  }
  const monto = typeof tx.monto === 'number' ? tx.monto : Number(String(tx.monto).trim());
  if (!isFinite(monto) || monto <= 0 || monto > 1e9) throw new ErrorApi('monto_invalido', 'El monto debe ser un número mayor que 0.');
  const contexto = String(tx.contexto == null ? '' : tx.contexto).replace(/\s+/g, ' ').trim().slice(0, 200);
  const origen = tx.origen == null || tx.origen === '' ? 'manual' : String(tx.origen);
  if (ORIGENES.indexOf(origen) === -1) throw new ErrorApi('origen_invalido', 'Origen inválido.');
  return { id: id, fecha: fecha, tipo: tipo, categoria: categoria, contexto: contexto, monto: redondear_(monto), origen: origen };
}

function validarId_(id) {
  const s = String(id == null ? '' : id).trim();
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(s)) throw new ErrorApi('id_invalido', 'ID de transacción inválido.');
  return s;
}

function filaTx_(v, creado) {
  return [v.id, serialDeIso_(v.fecha), v.tipo, v.categoria, textoSeguro_(v.contexto), v.monto, v.origen, creado];
}

// ============================================================
//  Utilidades
// ============================================================

/** Evita que un texto que empieza con =, +, - o @ se convierta en fórmula. */
function textoSeguro_(s) {
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function leerTexto_(v) {
  return String(v == null ? '' : v).replace(/^'(?=[=+\-@])/, '');
}

function esIsoValida_(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const p = s.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2] && p[0] >= 2000 && p[0] <= 2100;
}

/** Fecha "AAAA-MM-DD" → número de serie de Sheets (días desde 30/12/1899). Sin líos de zona horaria. */
function serialDeIso_(iso) {
  const p = iso.split('-').map(Number);
  return Date.UTC(p[0], p[1] - 1, p[2]) / 86400000 + 25569;
}

function isoDeCelda_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  if (typeof v === 'number' && isFinite(v) && v > 0) {
    return new Date(Math.round((Math.floor(v) - 25569) * 86400000)).toISOString().slice(0, 10);
  }
  const s = String(v == null ? '' : v).trim();
  return esIsoValida_(s) ? s : '';
}

function anioMes_(d, ss) {
  const hoy = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM').split('-').map(Number);
  return {
    anio: d.anio == null ? hoy[0] : entero_(d.anio, 2000, 2100, 'Año'),
    mes: d.mes == null ? hoy[1] : entero_(d.mes, 1, 12, 'Mes'),
  };
}

function entero_(v, min, max, nombre) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new ErrorApi('datos_invalidos', nombre + ' inválido.');
  return n;
}

function asegurarFilas_(hoja, filaNecesaria) {
  const max = hoja.getMaxRows();
  if (filaNecesaria > max) hoja.insertRowsAfter(max, filaNecesaria - max + 200);
}

function conBloqueo_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new ErrorApi('ocupado', 'El servidor está ocupado. Intenta de nuevo en unos segundos.');
  try {
    const r = fn();
    SpreadsheetApp.flush();
    return r;
  } finally {
    lock.releaseLock();
  }
}

function sinFila_(t) {
  const copia = Object.assign({}, t);
  delete copia.fila;
  return copia;
}

function redondear_(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function pad2_(n) {
  return (n < 10 ? '0' : '') + n;
}

function mensajeDe_(err) {
  return err && err.message ? err.message : String(err);
}

function salidaJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ============================================================
//  setup(): crea o actualiza toda la estructura del Sheets
// ============================================================

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Abre este editor desde tu Google Sheets (Extensiones > Apps Script) y vuelve a ejecutar setup().');
  ss.setSpreadsheetTimeZone(ZONA);
  try {
    ss.setSpreadsheetLocale('es_PE');
  } catch (err) {
    console.warn('No pude cambiar la configuración regional a Perú: ' + mensajeDe_(err));
  }
  PropertiesService.getScriptProperties().setProperty('SHEET_ID', ss.getId());

  prepararTransacciones_(ss);
  prepararConfig_(ss);
  MESES.forEach((nombre, i) => prepararMes_(ss, nombre, i + 1));
  prepararResumen_(ss);
  ordenarHojas_(ss);
  SpreadsheetApp.flush();
  console.log('✓ setup() terminado: ' + ss.getSheets().length + ' hojas listas.\nSiguiente paso: ejecuta generarToken().');
}

function obtenerOCrear_(ss, nombre) {
  return ss.getSheetByName(nombre) || ss.insertSheet(nombre);
}

function estiloSeccion_(rango) {
  rango.setFontSize(9).setFontWeight('bold').setFontColor(COLOR_GRIS);
}

function estiloEncabezado_(rango) {
  rango.setFontWeight('bold').setFontColor(COLOR_TINTA).setBackground(COLOR_FONDO_ENCABEZADO)
    .setBorder(null, null, true, null, null, null);
}

function prepararTransacciones_(ss) {
  const h = obtenerOCrear_(ss, HOJA_TX);
  estiloEncabezado_(h.getRange(1, 1, 1, ENCABEZADOS_TX.length).setValues([ENCABEZADOS_TX]));
  h.setFrozenRows(1);
  h.getRange('A2:A').setNumberFormat('@');
  h.getRange('B2:B').setNumberFormat(FMT_FECHA);
  h.getRange('C2:E').setNumberFormat('@');
  h.getRange('F2:F').setNumberFormat(FMT_SOLES);
  h.getRange('G2:G').setNumberFormat('@');
  h.getRange('H2:H').setNumberFormat(FMT_FECHA_HORA);
  h.getRange('C2:C').setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(TIPOS, true).setAllowInvalid(false).build());
  h.getRange('G2:G').setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(ORIGENES, true).setAllowInvalid(false).build());
  [280, 95, 75, 130, 260, 100, 95, 135].forEach((ancho, i) => h.setColumnWidth(i + 1, ancho));
}

function prepararConfig_(ss) {
  const h = obtenerOCrear_(ss, HOJA_CFG);
  h.getRange('A1').setValue('Año').setFontWeight('bold');
  const celdaAnio = h.getRange('B1');
  if (!celdaAnio.getValue()) celdaAnio.setValue(Number(Utilities.formatDate(new Date(), ZONA, 'yyyy')));
  celdaAnio.setNumberFormat('0').setFontWeight('bold').setFontSize(12);
  h.getRange('C1').setValue('← cambia el año aquí y todas las hojas se actualizan').setFontColor(COLOR_GRIS);

  h.getRange('A3').setValue('CATEGORÍAS DE GASTO');
  h.getRange('C3').setValue('FUENTES DE INGRESO');
  h.getRange(3, CFG_COL_REC).setValue('GASTOS RECURRENTES (los edita la app)');
  h.getRange(3, CFG_COL_DIST).setValue('DISTRIBUCIÓN MENSUAL (la edita la app)');
  ['A3', 'C3', 'E3', 'L3'].forEach((a1) => estiloSeccion_(h.getRange(a1)));

  h.getRange('A4').setValue('Categoría');
  h.getRange('C4').setValue('Fuente');
  h.getRange(4, CFG_COL_REC, 1, 6).setValues([['ID', 'Nombre', 'Monto', 'Categoría', 'Día', 'Activo']]);
  h.getRange(4, CFG_COL_DIST, 1, 5).setValues([['Año', 'Mes', 'Gastar', 'Ahorrar', 'Invertir']]);
  ['A4', 'C4', 'E4:J4', 'L4:P4'].forEach((a1) => estiloEncabezado_(h.getRange(a1)));

  if (!h.getRange(CFG_FILA, CFG_COL_CAT).getValue()) {
    h.getRange(CFG_FILA, CFG_COL_CAT, CATEGORIAS_INICIALES.length, 1).setValues(CATEGORIAS_INICIALES.map((c) => [c]));
  }
  if (!h.getRange(CFG_FILA, CFG_COL_FUENTE).getValue()) {
    h.getRange(CFG_FILA, CFG_COL_FUENTE, FUENTES_INICIALES.length, 1).setValues(FUENTES_INICIALES.map((c) => [c]));
  }
  h.getRange('G5:G').setNumberFormat(FMT_SOLES);
  h.getRange('N5:P').setNumberFormat(FMT_SOLES);
  h.setFrozenRows(4);
  h.setColumnWidth(1, 150);
  h.setColumnWidth(3, 150);
  [110, 160, 90, 130, 50, 60].forEach((ancho, i) => h.setColumnWidth(CFG_COL_REC + i, ancho));
  [60, 50, 90, 90, 90].forEach((ancho, i) => h.setColumnWidth(CFG_COL_DIST + i, ancho));
}

/** Hoja de un mes: solo fórmulas que leen de Transacciones y Config. No escribas aquí. */
function prepararMes_(ss, nombre, m) {
  const h = obtenerOCrear_(ss, nombre);
  h.clear();
  const enMes = 'Transacciones!$B:$B,">="&$Z$1,Transacciones!$B:$B,"<"&$Z$2';
  const suma = (tipo) => 'SUMIFS(Transacciones!$F:$F,Transacciones!$C:$C,"' + tipo + '",' + enMes + ')';
  const dist = (col) => '=SUMIFS(Config!$' + col + ':$' + col + ',Config!$L:$L,Config!$B$1,Config!$M:$M,' + m + ')';
  const lista = (tipo, vacio) => '=IFERROR(SORT(CHOOSECOLS(FILTER(Transacciones!$A$2:$H,' +
    'Transacciones!$C$2:$C="' + tipo + '",Transacciones!$B$2:$B>=$Z$1,Transacciones!$B$2:$B<$Z$2),2,4,5,6),1,TRUE),"' + vacio + '")';

  // Límites del mes (columna Z, oculta)
  h.getRange('Z1').setFormula('=DATE(Config!$B$1,' + m + ',1)');
  h.getRange('Z2').setFormula('=DATE(Config!$B$1,' + (m + 1) + ',1)');

  h.getRange('A1').setFormula('="' + nombre + ' "&Config!$B$1').setFontSize(18).setFontWeight('bold').setFontColor(COLOR_TINTA);

  // Balance
  h.getRange('A3').setValue('BALANCE');
  h.getRange('A4:B7').setValues([
    ['Ingresos', '=' + suma('Ingreso')],
    ['Gastos', '=' + suma('Gasto')],
    ['Balance (ingresos − gastos)', '=B4-B5'],
    ['Libre (balance − ahorrar − invertir)', '=B6-B11-B12'],
  ]);

  // Distribución
  h.getRange('A9').setValue('DISTRIBUCIÓN');
  h.getRange('A10:B13').setValues([
    ['Para gastar', dist('N')],
    ['Ahorrar', dist('O')],
    ['Invertir', dist('P')],
    ['Queda para gastar', '=IF(B10=0,"",B10-B5)'],
  ]);

  // Ingresos por fuente
  h.getRange('A15').setValue('INGRESOS POR FUENTE');
  h.getRange('A16:B16').setValues([['Fuente', 'Monto']]);
  h.getRange('A17').setFormula('=LET(fuentes,FILTER(Config!$C$5:$C,Config!$C$5:$C<>""),' +
    'HSTACK(fuentes,MAP(fuentes,LAMBDA(fuente,SUMIFS(Transacciones!$F:$F,Transacciones!$C:$C,"Ingreso",' +
    'Transacciones!$D:$D,fuente,' + enMes + ')))))');

  // Gasto por categoría (de mayor a menor)
  h.getRange('D3').setValue('GASTO POR CATEGORÍA');
  h.getRange('D4:E4').setValues([['Categoría', 'Monto']]);
  h.getRange('D5').setFormula('=LET(cats,FILTER(Config!$A$5:$A,Config!$A$5:$A<>""),' +
    'SORT(HSTACK(cats,MAP(cats,LAMBDA(cat,SUMIFS(Transacciones!$F:$F,Transacciones!$C:$C,"Gasto",' +
    'Transacciones!$D:$D,cat,' + enMes + ')))),2,FALSE))');

  // Listas del mes
  h.getRange('G3').setValue('GASTOS DEL MES');
  h.getRange('G4:J4').setValues([['Fecha', 'Categoría', 'Contexto', 'Monto']]);
  h.getRange('G5').setFormula(lista('Gasto', 'Sin gastos registrados'));
  h.getRange('L3').setValue('INGRESOS DEL MES');
  h.getRange('L4:O4').setValues([['Fecha', 'Fuente', 'Contexto', 'Monto']]);
  h.getRange('L5').setFormula(lista('Ingreso', 'Sin ingresos registrados'));

  // Formato
  ['A3', 'A9', 'A15', 'D3', 'G3', 'L3'].forEach((a1) => estiloSeccion_(h.getRange(a1)));
  ['A16:B16', 'D4:E4', 'G4:J4', 'L4:O4'].forEach((a1) => estiloEncabezado_(h.getRange(a1)));
  h.getRange('B4:B13').setNumberFormat(FMT_SOLES);
  h.getRange('A6:B6').setFontWeight('bold');
  h.getRange('B17:B40').setNumberFormat(FMT_SOLES);
  h.getRange('E5:E40').setNumberFormat(FMT_SOLES);
  h.getRange('G5:G').setNumberFormat(FMT_FECHA);
  h.getRange('J5:J').setNumberFormat(FMT_SOLES);
  h.getRange('L5:L').setNumberFormat(FMT_FECHA);
  h.getRange('O5:O').setNumberFormat(FMT_SOLES);
  h.getRange('Z1:Z2').setNumberFormat(FMT_FECHA);
  [[1, 230], [2, 110], [3, 24], [4, 130], [5, 100], [6, 24], [7, 90], [8, 120], [9, 220], [10, 95],
    [11, 24], [12, 90], [13, 120], [14, 220], [15, 95]].forEach((p) => h.setColumnWidth(p[0], p[1]));
  h.hideColumns(26);
}

function prepararResumen_(ss) {
  const h = obtenerOCrear_(ss, HOJA_RES);
  h.clear();
  h.getRange('A1').setFormula('="Resumen "&Config!$B$1').setFontSize(18).setFontWeight('bold').setFontColor(COLOR_TINTA);

  h.getRange('A3:H3').setValues([['Mes', 'Ingresos', 'Gastos', 'Balance', 'Ahorrar', 'Invertir', 'Libre', 'Tasa de ahorro']]);
  const filas = MESES.map((nombre, i) => {
    const m = i + 1;
    const r = 4 + i;
    const enMes = 'Transacciones!$B:$B,">="&DATE(Config!$B$1,' + m + ',1),Transacciones!$B:$B,"<"&DATE(Config!$B$1,' + (m + 1) + ',1)';
    const dist = (col) => '=SUMIFS(Config!$' + col + ':$' + col + ',Config!$L:$L,Config!$B$1,Config!$M:$M,' + m + ')';
    return [
      nombre,
      '=SUMIFS(Transacciones!$F:$F,Transacciones!$C:$C,"Ingreso",' + enMes + ')',
      '=SUMIFS(Transacciones!$F:$F,Transacciones!$C:$C,"Gasto",' + enMes + ')',
      '=B' + r + '-C' + r,
      dist('O'),
      dist('P'),
      '=D' + r + '-E' + r + '-F' + r,
      '=IF(B' + r + '=0,"",(E' + r + '+F' + r + ')/B' + r + ')',
    ];
  });
  h.getRange(4, 1, 12, 8).setValues(filas);
  h.getRange('A16:H16').setValues([['Total', '=SUM(B4:B15)', '=SUM(C4:C15)', '=SUM(D4:D15)', '=SUM(E4:E15)',
    '=SUM(F4:F15)', '=SUM(G4:G15)', '=IF(B16=0,"",(E16+F16)/B16)']]);

  h.getRange('J3').setValue('INDICADORES DEL AÑO');
  h.getRange('J4:K10').setValues([
    ['Total ingresos', '=B16'],
    ['Total gastos', '=C16'],
    ['Total ahorrado', '=E16'],
    ['Total invertido', '=F16'],
    ['Tasa de ahorro', '=H16'],
    ['Balance (ingresos − gastos)', '=D16'],
    ['Libre (balance − ahorrar − invertir)', '=G16'],
  ]);

  estiloEncabezado_(h.getRange('A3:H3'));
  estiloSeccion_(h.getRange('J3'));
  h.getRange('A16:H16').setFontWeight('bold').setBorder(true, null, null, null, null, null);
  h.getRange('B4:G16').setNumberFormat(FMT_SOLES);
  h.getRange('H4:H16').setNumberFormat('0.0%');
  h.getRange('K4:K7').setNumberFormat(FMT_SOLES);
  h.getRange('K8').setNumberFormat('0.0%');
  h.getRange('K9:K10').setNumberFormat(FMT_SOLES);
  h.getRange('K4:K10').setFontWeight('bold');
  h.setFrozenRows(3);
  [[1, 110], [2, 105], [3, 105], [4, 105], [5, 105], [6, 105], [7, 105], [8, 105], [9, 24], [10, 230], [11, 120]]
    .forEach((p) => h.setColumnWidth(p[0], p[1]));
}

function ordenarHojas_(ss) {
  const orden = [HOJA_TX, HOJA_CFG].concat(MESES, [HOJA_RES]);
  orden.forEach((nombre, i) => {
    const h = ss.getSheetByName(nombre);
    if (h) {
      ss.setActiveSheet(h);
      ss.moveActiveSheet(i + 1);
    }
  });
  // Borra hojas vacías que no son nuestras (por ejemplo "Hoja 1").
  ss.getSheets().forEach((h) => {
    if (orden.indexOf(h.getName()) === -1 && h.getLastRow() === 0 && h.getLastColumn() === 0) ss.deleteSheet(h);
  });
  ss.setActiveSheet(ss.getSheetByName(HOJA_RES));
}
