/* Pruebas de punta a punta de la PWA: la app real (docs/) dentro de un iframe,
 * hablando con el backend real (Code.gs) que corre sobre el simulador de Apps Script.
 * Abre: http://127.0.0.1:8765/pruebas-pwa/        (añade ?ver=1 para solo mirar la app conectada,
 *        o ?ver=1&datos=1 para verla con un año de movimientos inventados)
 */
/* global __simulador, setup, generarToken, regenerarToken, doPost, PropertiesService */
(async function () {
  'use strict';
  const URL_API = 'https://script.google.com/macros/s/AKfycbPRUEBA_local-123/exec';
  const estado = __simulador.estado;
  const frame = document.getElementById('app');
  const red = { modo: 'ok', llamadas: 0, demoras: [] };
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
    await new Promise((r) => setTimeout(r, red.demoras.length ? red.demoras.shift() : 15));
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

  const api = (accion, datos) => {
    const r = JSON.parse(doPost({ postData: { contents: JSON.stringify({ token: token(), accion, datos }) } }).getContent());
    if (!r.ok) throw new Error(r.mensaje);
    return r;
  };
  /** Datos inventados, solo para mirar el diseño del Resumen. */
  function sembrarEjemplo() {
    const f = new Date();
    const pesos = { Comida: 310, Transporte: 145, Compras: 220, Entretenimiento: 90, Suscripciones: 45, Salud: 60, Educación: 130, Otros: 25 };
    const txs = [];
    for (let m = 1; m <= f.getMonth() + 1; m++) {
      const fecha = f.getFullYear() + '-' + String(m).padStart(2, '0') + '-01';
      const tx = (tipo, categoria, monto) => txs.push({ id: 'ejemplo-' + m + '-' + categoria.replace(/[^a-z]/gi, ''), fecha, tipo, categoria, contexto: '', monto });
      tx('Ingreso', 'Sueldo', 1300);
      if (m % 3 === 0) tx('Ingreso', 'Propina', 250);
      Object.keys(pesos).forEach((c, i) => tx('Gasto', c, Math.round(pesos[c] * (0.7 + ((m * 7 + i * 5) % 11) / 12) * 100) / 100));
    }
    const mal = api('agregar', { txs }).resultados.filter((r) => r.estado !== 'creado');
    if (mal.length) throw new Error(JSON.stringify(mal[0]));
  }

  // ---------------------------------------------------------- modo "solo mirar"
  w = null;
  localStorage.clear();
  if (/ver=1/.test(location.search)) {
    localStorage.setItem('fin.v1.conexion', JSON.stringify({ url: URL_API, token: token() }));
    if (/datos=1/.test(location.search)) sembrarEjemplo();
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

  // ---- Resumen (fase 3)
  const hoy = new Date();
  const anio = hoy.getFullYear();
  const mes = hoy.getMonth() + 1;
  const NOMBRES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const iso = (m, dia) => anio + '-' + String(m).padStart(2, '0') + '-' + String(dia).padStart(2, '0');
  const plano = (sel) => texto(sel).replace(/\s/g, ' ');
  const cargado = () => esperar(() => texto('#resumen-estado').startsWith('Actualizado:'), 'resumen actualizado');
  const otroMes = mes === 1 ? 2 : mes - 1;
  let n = 0;
  const poner = (fecha, tipo, categoria, monto) => api('agregar', { txs: [{ id: 'panel-prueba-' + (++n), fecha, tipo, categoria, contexto: '', monto }] });

  await prueba('Resumen: disponible, recibido, gastado y ranking cuadran con el Sheets', async () => {
    filasTx().forEach((f) => api('borrar', { id: f[0] }));
    poner(iso(mes, 1), 'Ingreso', 'Sueldo', 1500);
    poner(iso(mes, 1), 'Gasto', 'Transporte', 50.25);
    poner(iso(mes, 1), 'Gasto', 'Comida', 100.1);
    poner(iso(mes, 1), 'Gasto', 'Comida', 100.2);
    poner(iso(otroMes, 1), 'Ingreso', 'Propina', 40);
    poner(iso(otroMes, 1), 'Gasto', 'Salud', 90);
    poner((anio - 1) + '-12-31', 'Gasto', 'Otros', 777);
    clic('#nav [data-vista="resumen"]');
    verdad(visible('vista-resumen') && !visible('vista-registro'), 'vista');
    await cargado();
    igual(texto('#mes-texto'), NOMBRES[mes - 1] + ' ' + anio);
    igual(texto('#cifra-disponible'), '1,249.45');
    igual(plano('#cifra-recibido'), 'S/ 1,500.00');
    igual(plano('#cifra-gastado'), 'S/ 250.55');
    igual(qa('.puesto').map((p) => p.querySelector('.puesto__nombre').textContent + ' ' + p.querySelector('.puesto__parte').textContent), ['Comida 80 %', 'Transporte 20 %']);
    igual(qa('.puesto__barra')[0].style.width, '100%');
    verdad(Math.abs(parseFloat(qa('.puesto__barra')[1].style.width) - 25.09) < 0.1, qa('.puesto__barra')[1].style.width);
  });

  await prueba('Resumen: la distribución del mes se descuenta de Disponible', async () => {
    api('setDistribucion', { anio, mes, gastar: 900, ahorrar: 200, invertir: 100 });
    clic('#resumen-actualizar');
    await esperar(() => texto('#cifra-disponible') === '949.45', 'disponible con distribución');
    verdad(plano('#nota-disponible').includes('S/ 300.00'), texto('#nota-disponible'));
    api('setDistribucion', { anio, mes, gastar: 0, ahorrar: 0, invertir: 0 });
  });

  await prueba('Resumen: tocar un mes en el gráfico cambia todo el resumen; saldo negativo se explica', async () => {
    q('#grafico [data-mes="' + otroMes + '"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    igual(texto('#mes-texto'), NOMBRES[otroMes - 1] + ' ' + anio);
    igual(plano('#cifra-gastado'), 'S/ 90.00', 'gastado inmediato desde la serie');
    igual(qa('.puesto').length, 0, 'no muestra el ranking de otro mes');
    await cargado();
    igual(texto('#cifra-disponible'), '−50.00');
    igual(texto('#nota-disponible'), 'Gastaste más de lo que recibiste.');
    igual(qa('.puesto__nombre').map((e) => e.textContent), ['Salud']);
    igual(q('#grafico [data-mes="' + otroMes + '"]').getAttribute('aria-pressed'), 'true');
  });

  await prueba('Resumen: gráfico y tabla del año tienen los 12 meses y el total', async () => {
    igual(qa('#grafico [data-mes]').length, 12);
    igual(qa('#grafico .serie').length, 4, 'solo dibuja lo que tiene datos');
    igual(qa('#tabla-cuerpo tr').length, 12);
    igual(Array.from(q('#tabla-pie tr').children).map((c) => c.textContent), ['Total', '1,540.00', '340.55', '1,199.45']);
  });

  await prueba('Resumen: flechas cruzan de año y no pasan de diciembre', async () => {
    for (let i = 0; i < otroMes; i++) clic('#mes-anterior');
    igual(texto('#mes-texto'), 'Diciembre ' + (anio - 1));
    await cargado();
    igual(plano('#cifra-gastado'), 'S/ 777.00');
    for (let i = 0; i < 12; i++) clic('#mes-siguiente');
    igual(texto('#mes-texto'), 'Diciembre ' + anio);
    verdad(q('#mes-siguiente').disabled, 'flecha siguiente deshabilitada');
    await cargado();
    if (mes !== 12) { q('#grafico [data-mes="' + mes + '"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true })); await cargado(); }
    igual(texto('#cifra-disponible'), '1,249.45');
  });

  await prueba('Resumen: una respuesta lenta de otro mes no pisa el mes que se está mirando', async () => {
    red.demoras = [250, 15];
    q('#grafico [data-mes="' + otroMes + '"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    q('#grafico [data-mes="' + mes + '"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await espera(400);
    igual(texto('#mes-texto'), NOMBRES[mes - 1] + ' ' + anio);
    igual(texto('#cifra-disponible'), '1,249.45');
    verdad(texto('#resumen-estado').startsWith('Actualizado:'), texto('#resumen-estado'));
  });

  await prueba('Resumen: sin internet muestra lo último guardado y lo dice; avisa lo que falta enviar', async () => {
    red.modo = 'offline';
    clic('#nav [data-vista="registro"]');
    teclear('10');
    elegir('Comida');
    clic('#btn-guardar');
    await esperar(() => q('.aviso').classList.contains('aviso--cola'), 'aviso');
    clic('#nav [data-vista="resumen"]');
    igual(texto('#cifra-disponible'), '1,249.45', 'copia local al instante');
    await esperar(() => q('#resumen-estado').classList.contains('estado--error'), 'error visible');
    verdad(texto('#resumen-estado').includes('Estás viendo los datos de hoy'), texto('#resumen-estado'));
    verdad(texto('#resumen-estado').includes('Falta enviar 1 movimiento'), texto('#resumen-estado'));
    igual(texto('#resumen-actualizar'), 'Reintentar');
  });

  await prueba('Resumen: Reintentar envía lo pendiente primero y ya lo suma', async () => {
    red.modo = 'ok';
    clic('#resumen-actualizar');
    await cargado();
    igual(ls('cola').length, 0);
    igual(texto('#cifra-disponible'), '1,239.45');
  });

  await prueba('Resumen: mes sin datos y sin copia, sin internet: mensaje claro, sin cifras falsas', async () => {
    red.modo = 'offline';
    for (let i = 0; i < mes + 12; i++) clic('#mes-anterior');
    await esperar(() => q('#resumen-estado').classList.contains('estado--error'), 'error');
    igual([texto('#cifra-disponible'), texto('#cifra-recibido'), texto('#ranking-vacio')], ['–', '–', 'Sin datos de este mes.']);
    red.modo = 'ok';
    clic('#resumen-actualizar');
    await cargado();
    igual(texto('#ranking-vacio'), 'Sin gastos en este mes.');
  });

  await prueba('Resumen: Ajustes → Listo vuelve al Resumen; nada queda más ancho que la pantalla', async () => {
    clic('#btn-ajustes');
    clic('#btn-ajustes');
    verdad(visible('vista-resumen'), 'vuelve al Resumen');
    q('#tabla-anual').open = true;
    verdad(d.documentElement.scrollWidth <= w.innerWidth, d.documentElement.scrollWidth + ' > ' + w.innerWidth);
    q('#tabla-anual').open = false;
  });

  await prueba('desconectar borra la URL, el token y los resúmenes del dispositivo', async () => {
    w.confirm = () => true;
    clic('#btn-ajustes');
    clic('#btn-desconectar');
    verdad(visible('vista-conectar'), 'vuelve a Conectar');
    igual(ls('conexion'), null);
    igual(ls('panel'), null, 'resúmenes borrados');
    verdad(q('#nav').hidden, 'sin navegación');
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
