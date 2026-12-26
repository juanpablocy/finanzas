/* Pruebas de punta a punta de la PWA: la app real (docs/) dentro de un iframe,
 * hablando con el backend real (Code.gs) que corre sobre el simulador de Apps Script.
 * Abre: http://127.0.0.1:8765/pruebas-pwa/        (añade ?ver=1 para solo mirar la app conectada)
 */
/* global __simulador, setup, generarToken, regenerarToken, doPost, PropertiesService */
(async function () {
  'use strict';
  const URL_API = 'https://script.google.com/macros/s/AKfycbPRUEBA_local-123/exec';
  const estado = __simulador.estado;
  const frame = document.getElementById('app');
  const red = { modo: 'ok', llamadas: 0 };
  let d;
  let w;
  let erroresApp = [];

  // ---------------------------------------------------------- backend simulado
  __simulador.reiniciar();
  setup();
  generarToken();
  estado.activo = null;
  const token = () => PropertiesService.getScriptProperties().getProperty('TOKEN');

  window.__apiSimulada = async (url, opciones) => {
    red.llamadas++;
    await new Promise((r) => setTimeout(r, 15));
    if (red.modo === 'offline' || url !== URL_API) throw new TypeError('Failed to fetch');
    const salida = doPost({ postData: { contents: opciones.body } });
    if (red.modo === 'perder-respuesta') { red.modo = 'ok'; throw new TypeError('Failed to fetch'); }
    return new Response(salida.getContent(), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const filasTx = () => {
    const h = estado.libro.getSheetByName('Transacciones');
    const n = h.getLastRow();
    return n < 2 ? [] : h.getRange(2, 1, n - 1, 8).getValues();
  };

  // ---------------------------------------------------------- ayudas
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  async function esperar(cond, desc, ms) {
    const fin = Date.now() + (ms || 3000);
    while (Date.now() < fin) {
      try { if (cond()) return; } catch (e) { /* aún no */ }
      await espera(20);
    }
    throw new Error('Tiempo agotado esperando: ' + desc);
  }
  function cargarApp() {
    return new Promise((resolver) => {
      frame.onload = () => {
        d = frame.contentDocument;
        w = frame.contentWindow;
        w.addEventListener('error', (e) => erroresApp.push(e.message));
        w.addEventListener('unhandledrejection', (e) => erroresApp.push(String(e.reason)));
        setTimeout(resolver, 50);
      };
      frame.src = '/docs/index.html?t=' + Date.now();
    });
  }
  const q = (sel) => d.querySelector(sel);
  const qa = (sel) => Array.from(d.querySelectorAll(sel));
  const clic = (sel) => { const e = q(sel); if (!e) throw new Error('No existe ' + sel); e.click(); };
  const visible = (id) => !d.getElementById(id).hidden;
  const texto = (sel) => q(sel).textContent.trim();
  const teclear = (s) => { for (const c of s) clic('[data-tecla="' + c + '"]'); };
  const borrarMonto = () => { for (let i = 0; i < 12; i++) clic('[data-tecla="borrar"]'); };
  const elegir = (nombre) => clic('[data-categoria="' + nombre + '"]');
  const ls = (clave) => JSON.parse(w.localStorage.getItem('fin.v1.' + clave));
  const aviso = () => texto('.aviso__titulo') + ' | ' + texto('.aviso__detalle');
  const hoyIso = () => { const f = new Date(); return f.getFullYear() + '-' + String(f.getMonth() + 1).padStart(2, '0') + '-' + String(f.getDate()).padStart(2, '0'); };
  function pegarConexion(valor) {
    q('#conectar-texto').value = valor;
    clic('#btn-conectar');
  }
  function igual(a, b, msg) {
    const x = JSON.stringify(a);
    const y = JSON.stringify(b);
    if (x !== y) throw new Error((msg ? msg + ': ' : '') + 'esperaba ' + y + ' y obtuve ' + x);
  }
  function verdad(c, msg) { if (!c) throw new Error(msg || 'condición falsa'); }

  const resultados = [];
  async function prueba(nombre, fn) {
    try { await fn(); resultados.push({ nombre, ok: true }); } catch (e) { resultados.push({ nombre, ok: false, error: e.stack || String(e) }); }
  }

  // ---------------------------------------------------------- modo "solo mirar"
  w = null;
  localStorage.clear();
  if (/ver=1/.test(location.search)) {
    localStorage.setItem('fin.v1.conexion', JSON.stringify({ url: URL_API, token: token() }));
    document.body.classList.add('solo-app');
    await cargarApp();
    return;
  }

  // ---------------------------------------------------------- pruebas
  await cargarApp();

  await prueba('sin conexión guardada, abre la pantalla Conectar', async () => {
    verdad(visible('vista-conectar') && !visible('vista-registro'), 'vista');
    verdad(q('#btn-ajustes').hidden, 'sin botón Ajustes');
  });

  await prueba('Conectar: mensajes claros si falta la URL o el token', async () => {
    pegarConexion('hola');
    igual(texto('#conectar-error'), 'No encontré ni la URL ni el token. Pega los dos.');
    pegarConexion(URL_API);
    verdad(texto('#conectar-error').startsWith('Falta el token'), texto('#conectar-error'));
    pegarConexion('ABCD-EFGH-JKMN-PQRS-TUVW');
    verdad(texto('#conectar-error').startsWith('Falta la URL'), texto('#conectar-error'));
    igual(red.llamadas, 0, 'no llama al servidor sin datos completos');
  });

  await prueba('Conectar: token incorrecto se rechaza y no se guarda', async () => {
    pegarConexion(URL_API + '\nABCD-EFGH-JKMN-PQRS-TUVW');
    await esperar(() => !q('#conectar-error').hidden, 'error');
    verdad(texto('#conectar-error').includes('Token incorrecto'), texto('#conectar-error'));
    igual(ls('conexion'), null);
  });

  await prueba('Conectar: acepta token en minúsculas, con espacios y en cualquier orden', async () => {
    const t = token().toLowerCase().replace(/-/g, ' ');
    pegarConexion('mi token: ' + t + '\n\nurl -> ' + URL_API + ' gracias');
    await esperar(() => visible('vista-registro'), 'vista registro');
    igual(ls('conexion'), { url: URL_API, token: token() });
    verdad(aviso().startsWith('Conectado ✓'), aviso());
    igual(qa('[data-categoria]').map((b) => b.textContent),
      ['Compras', 'Comida', 'Transporte', 'Consumibles', 'Entretenimiento', 'Suscripciones', 'Salud', 'Educación', 'Otros']);
    verdad(ls('catalogo').fuentes.length === 3, 'catálogo guardado');
  });

  await prueba('teclado: ceros iniciales, decimales, miles y máximo de dígitos', async () => {
    teclear('005');
    igual(texto('#monto-cifra'), '5');
    borrarMonto();
    igual(texto('#monto-cifra'), '0');
    verdad(q('#monto').classList.contains('monto--vacio'), 'monto vacío atenuado');
    teclear('.555');
    igual(texto('#monto-cifra'), '0.55');
    borrarMonto();
    teclear('12345678');
    igual(texto('#monto-cifra'), '1,234,567');
    clic('[data-tecla="borrar"]');
    igual(texto('#monto-cifra'), '123,456');
    borrarMonto();
    igual(texto('#btn-guardar'), 'Escribe el monto');
    verdad(q('#btn-guardar').disabled, 'deshabilitado sin monto');
  });

  await prueba('registrar un gasto en 3 pasos: monto, categoría, guardar', async () => {
    teclear('12.5');
    igual(texto('#btn-guardar'), 'Elige la categoría');
    verdad(q('#btn-guardar').disabled, 'deshabilitado sin categoría');
    elegir('Comida');
    igual(q('[data-categoria="Comida"]').getAttribute('aria-checked'), 'true');
    igual(texto('#btn-guardar'), 'Guardar gasto');
    q('#contexto').value = 'Menú del día';
    clic('#btn-guardar');
    await esperar(() => texto('.aviso__titulo') === 'Guardado ✓', 'Guardado ✓');
    verdad(/S\/\s?12\.50 · Comida/.test(texto('.aviso__detalle')), aviso());
    const f = filasTx();
    igual(f.length, 1);
    igual([f[0][2], f[0][3], f[0][4], f[0][5], f[0][6]], ['Gasto', 'Comida', 'Menú del día', 12.5, 'manual']);
    verdad(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(f[0][0]), 'UUID: ' + f[0][0]);
    igual(texto('#monto-cifra'), '0', 'formulario reiniciado');
    igual(q('#contexto').value, '');
    igual(qa('[aria-checked="true"][data-categoria]').length, 0);
    igual(ls('cola'), []);
  });

  await prueba('registrar un ingreso: cambia a fuentes y al color de ingreso', async () => {
    clic('[data-tipo="Ingreso"]');
    igual(q('#app').dataset.tipo, 'Ingreso');
    igual(qa('[data-categoria]').map((b) => b.textContent), ['Sueldo', 'Propina', 'Otros ingresos']);
    teclear('300');
    igual(texto('#btn-guardar'), 'Elige la fuente');
    elegir('Propina');
    clic('#btn-guardar');
    await esperar(() => texto('.aviso__titulo') === 'Guardado ✓', 'Guardado ✓');
    const f = filasTx();
    igual([f[1][2], f[1][3], f[1][5]], ['Ingreso', 'Propina', 300]);
    clic('[data-tipo="Gasto"]');
  });

  await prueba('fecha: elegir "ayer" guarda esa fecha y luego vuelve a "Hoy"', async () => {
    igual(texto('#fecha-texto'), 'Hoy');
    const f = new Date();
    f.setDate(f.getDate() - 1);
    const ayer = f.getFullYear() + '-' + String(f.getMonth() + 1).padStart(2, '0') + '-' + String(f.getDate()).padStart(2, '0');
    q('#fecha').value = ayer;
    q('#fecha').dispatchEvent(new w.Event('change'));
    igual(texto('#fecha-texto'), 'Ayer');
    teclear('8');
    elegir('Transporte');
    clic('#btn-guardar');
    await esperar(() => texto('.aviso__titulo') === 'Guardado ✓', 'Guardado ✓');
    verdad(texto('.aviso__detalle').endsWith('· Ayer'), aviso());
    const fila = filasTx()[2];
    const iso = fila[1].toISOString ? new Date(fila[1].getTime() - 5 * 3600e3).toISOString().slice(0, 10) : '';
    igual(iso, ayer);
    igual(texto('#fecha-texto'), 'Hoy');
  });

  await prueba('sin internet: queda en el dispositivo, avisa y se envía al volver la conexión', async () => {
    red.modo = 'offline';
    teclear('7');
    elegir('Transporte');
    clic('#btn-guardar');
    await esperar(() => q('.aviso').classList.contains('aviso--cola'), 'aviso sin conexión');
    igual(ls('cola').length, 1);
    igual(filasTx().length, 3);
    verdad(!q('#btn-sync').hidden && texto('#btn-sync') === '1 por enviar', texto('#btn-sync'));
    red.modo = 'ok';
    w.dispatchEvent(new w.Event('online'));
    await esperar(() => ls('cola').length === 0, 'cola vacía');
    igual(filasTx().length, 4);
    await esperar(() => q('#btn-sync').hidden, 'indicador oculto');
  });

  await prueba('respuesta perdida: el reintento no duplica (idempotencia)', async () => {
    red.modo = 'perder-respuesta'; // el servidor guarda pero el teléfono no recibe la respuesta
    teclear('9');
    elegir('Salud');
    clic('#btn-guardar');
    await esperar(() => q('.aviso').classList.contains('aviso--cola'), 'aviso');
    igual(filasTx().length, 5, 'el servidor sí lo guardó');
    igual(ls('cola').length, 1, 'el teléfono lo cree pendiente');
    clic('#btn-sync');
    await esperar(() => texto('.aviso__titulo') === 'Todo enviado ✓', 'todo enviado');
    igual(filasTx().length, 5, 'sin duplicado');
    igual(ls('cola').length, 0);
  });

  await prueba('rechazo del servidor: avisa, lo aparta y permite reintentar', async () => {
    const cfg = estado.libro.getSheetByName('Config');
    const celda = cfg.getRange('A5:A13').getValues().findIndex((f) => f[0] === 'Salud') + 5;
    cfg.getRange(celda, 1).setValue('Salud y bienestar');
    teclear('5');
    elegir('Salud');
    clic('#btn-guardar');
    await esperar(() => texto('.aviso__titulo') === 'El Sheets no lo aceptó', 'aviso de rechazo');
    verdad(texto('.aviso__detalle').includes('"Salud" no es una categoría'), aviso());
    igual(ls('rechazados').length, 1);
    igual(texto('#btn-sync'), '1 con error');
    clic('#btn-ajustes');
    verdad(visible('vista-ajustes') && visible('seccion-rechazados'), 'ajustes muestra rechazados');
    verdad(texto('.lista__motivo').includes('Salud'), texto('.lista__motivo'));
    cfg.getRange(celda, 1).setValue('Salud');
    clic('[data-accion="reintentar"]');
    await esperar(() => ls('rechazados').length === 0 && ls('cola').length === 0, 'reintento enviado');
    igual(filasTx().length, 6);
    verdad(q('#seccion-rechazados').hidden, 'sección oculta');
    clic('#btn-ajustes');
    verdad(visible('vista-registro'), 'Listo vuelve a registrar');
  });

  await prueba('token cambiado en el servidor: no se pierde nada y se arregla pegando el token nuevo', async () => {
    regenerarToken();
    teclear('3');
    elegir('Comida');
    clic('#btn-guardar');
    await esperar(() => texto('.aviso__titulo') === 'No se pudo enviar al Sheets', 'aviso de error');
    verdad(texto('.aviso__detalle').includes('Token incorrecto'), aviso());
    igual(ls('cola').length, 1, 'sigue pendiente');
    clic('#btn-ajustes');
    clic('#btn-cambiar-conexion');
    verdad(visible('vista-conectar') && !q('#btn-cancelar-conexion').hidden, 'conectar con opción de cancelar');
    pegarConexion(token()); // solo el token: conserva la URL
    await esperar(() => visible('vista-registro'), 'vuelve a registrar');
    await esperar(() => ls('cola').length === 0, 'pendiente enviado');
    igual(filasTx().length, 7);
  });

  await prueba('al reabrir la app: recuerda la conexión y envía lo pendiente', async () => {
    red.modo = 'offline';
    teclear('4');
    elegir('Otros');
    clic('#btn-guardar');
    await esperar(() => ls('cola').length === 1, 'en cola');
    red.modo = 'ok';
    await cargarApp();
    verdad(visible('vista-registro'), 'abre directo en Registrar');
    await esperar(() => ls('cola').length === 0, 'enviado al abrir');
    igual(filasTx().length, 8);
  });

  await prueba('categorías nuevas del Sheets aparecen con "Actualizar categorías"', async () => {
    estado.libro.getSheetByName('Config').getRange('A14').setValue('Mascotas');
    clic('#btn-ajustes');
    clic('#btn-catalogo');
    await esperar(() => texto('.aviso__titulo') === 'Categorías actualizadas ✓', 'aviso');
    clic('#btn-ajustes');
    verdad(qa('[data-categoria]').some((b) => b.textContent === 'Mascotas'), 'Mascotas visible');
    igual(qa('[data-categoria]').length, 10);
  });

  await prueba('seguridad: el contexto se muestra como texto, nunca como HTML', async () => {
    red.modo = 'offline';
    teclear('1');
    elegir('Comida');
    q('#contexto').value = '<img src=x onerror="window.__xss=1">';
    clic('#btn-guardar');
    await esperar(() => ls('cola').length === 1, 'en cola');
    clic('#btn-ajustes');
    verdad(texto('#ajustes-pendientes').includes('<img src=x'), 'se ve el texto');
    igual(q('#ajustes-pendientes img'), null, 'no se crea ninguna imagen');
    igual(w.__xss, undefined);
    red.modo = 'ok';
    clic('#btn-sincronizar');
    await esperar(() => ls('cola').length === 0, 'enviado');
    clic('#btn-ajustes');
  });

  await prueba('teclado físico: números, Enter guarda', async () => {
    const tecla = (key) => d.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true }));
    ['2', ',', '5'].forEach(tecla);
    igual(texto('#monto-cifra'), '2.5');
    elegir('Compras');
    tecla('Enter');
    await esperar(() => texto('.aviso__titulo') === 'Guardado ✓', 'guardado');
    igual(filasTx().length, 10);
  });

  await prueba('desconectar borra la URL y el token del dispositivo', async () => {
    w.confirm = () => true;
    clic('#btn-ajustes');
    clic('#btn-desconectar');
    verdad(visible('vista-conectar'), 'vuelve a Conectar');
    igual(ls('conexion'), null);
    verdad(q('#btn-cancelar-conexion').hidden, 'sin cancelar si no hay conexión');
  });

  await prueba('la app no tuvo errores de JavaScript', async () => {
    igual(erroresApp, []);
  });

  // ---------------------------------------------------------- resultados
  const fallidas = resultados.filter((r) => !r.ok);
  window.__resultadoPruebas = { total: resultados.length, fallidas: fallidas.length, resultados };
  document.getElementById('resultado').innerHTML = '<h1>' + (fallidas.length ? '✗ ' : '✓ ') +
    (resultados.length - fallidas.length) + ' de ' + resultados.length + ' pruebas OK</h1><ol>' +
    resultados.map((r) => '<li class="' + (r.ok ? 'ok' : 'mal') + '">' + r.nombre +
      (r.ok ? '' : '<pre>' + r.error.replace(/</g, '&lt;') + '</pre>') + '</li>').join('') + '</ol>';
})();
