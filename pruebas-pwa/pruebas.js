/* Pruebas de punta a punta de la PWA: la app real (docs/) dentro de un iframe,
 * hablando con el backend real (Code.gs) que corre sobre el simulador de Apps Script.
 * Abre: http://127.0.0.1:8765/pruebas-pwa/        (añade ?ver=1 para solo mirar la app conectada,
 *        o ?ver=1&datos=1 para verla con un año de movimientos inventados)
 */
/* global __simulador, setup, generarToken, regenerarToken, doPost, PropertiesService, procesarRecurrentes_ */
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
      if (m === f.getMonth() + 1) {
        api('setDistribucion', { anio: f.getFullYear(), mes: m, gastar: 1200, ahorrar: 150, invertir: 50 });
        api('setRecurrentes', { recurrentes: [{ id: 'r1', nombre: 'Netflix', monto: 44.9, categoria: 'Suscripciones', dia: 5, activo: true }, { id: 'r2', nombre: 'Gimnasio', monto: 120, categoria: 'Salud', dia: 28, activo: false }] });
        procesarRecurrentes_(fecha.slice(0, 8) + '05');
        txs.push({ id: 'ejemplo-hoy', fecha: hoyIso(), tipo: 'Gasto', categoria: 'Comida', contexto: 'Menú con Ana', monto: 15.5 });
      }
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

  // ---- Movimientos, edición, distribución y recurrentes (fase 4)
  const hoyDia = iso(mes, hoy.getDate());
  const fila = (id) => filasTx().find((f) => f[0] === id);
  const filaIso = (f) => new Date(f[1].getTime() - 5 * 3600e3).toISOString().slice(0, 10);
  const listaLista = () => esperar(() => texto('#mov-estado').startsWith('Actualizado:'), 'movimientos actualizados');
  const irA = (v) => clic('#nav [data-vista="' + v + '"]');
  const montos = () => qa('#mov-lista .mov__monto').map((e) => e.textContent.replace(/\s/g, ' '));
  const titulo = (t) => esperar(() => texto('.aviso__titulo') === t, t);
  const escribirEn = (sel, v) => { q(sel).value = v; q(sel).dispatchEvent(new w.Event(/^SELECT$/.test(q(sel).tagName) ? 'change' : 'input', { bubbles: true })); };
  let idA;

  await prueba('Movimientos: lista del mes por día, lo más reciente primero', async () => {
    filasTx().forEach((f) => api('borrar', { id: f[0] }));
    poner(hoyDia, 'Gasto', 'Comida', 12.5);
    idA = 'panel-prueba-' + n;
    poner(hoyDia, 'Ingreso', 'Propina', 80);
    poner(iso(otroMes, 3), 'Gasto', 'Salud', 33);
    if (texto('#mes-texto') !== NOMBRES[mes - 1] + ' ' + anio) for (let i = 0; i < mes + 12; i++) clic('#mes-siguiente');
    igual(texto('#mes-texto'), NOMBRES[mes - 1] + ' ' + anio);
    irA('movimientos');
    await listaLista();
    igual(qa('.dia__titulo').map((e) => e.textContent), ['Hoy']);
    igual(montos().slice().sort(), ['+ S/ 80.00', 'S/ 12.50']);
  });

  await prueba('Movimientos: editar cambia el Sheets y conserva lo que estabas escribiendo en Registrar', async () => {
    irA('registro');
    teclear('77');
    irA('movimientos');
    await listaLista();
    clic('[data-id="' + idA + '"]');
    verdad(visible('vista-registro') && !q('#edicion').hidden && q('#nav').hidden && q('#btn-ajustes').hidden, 'editor');
    igual([texto('#monto-cifra'), texto('#btn-guardar')], ['12.5', 'Guardar cambios']);
    igual(q('[data-categoria="Comida"]').getAttribute('aria-checked'), 'true');
    borrarMonto();
    teclear('20.9');
    elegir('Transporte');
    q('#contexto').value = 'Taxi';
    clic('#btn-guardar');
    verdad(visible('vista-movimientos'), 'vuelve a la lista');
    await titulo('Cambios guardados ✓');
    const f = fila(idA);
    igual([f[3], f[4], f[5]], ['Transporte', 'Taxi', 20.9]);
    igual(filasTx().length, 3, 'no crea otra fila');
    await listaLista();
    verdad(montos().includes('S/ 20.90') && !montos().includes('S/ 12.50'), montos().join());
    irA('registro');
    igual([texto('#monto-cifra'), q('#edicion').hidden], ['77', true]);
    borrarMonto();
  });

  await prueba('Movimientos: cancelar no cambia nada; editar la fecha lo pasa a otro mes', async () => {
    irA('movimientos');
    await listaLista();
    clic('[data-id="' + idA + '"]');
    teclear('5');
    clic('#btn-cancelar-edicion');
    igual(fila(idA)[5], 20.9);
    clic('[data-id="' + idA + '"]');
    q('#fecha').value = iso(otroMes, 7);
    q('#fecha').dispatchEvent(new w.Event('change'));
    clic('#btn-guardar');
    igual(q('[data-id="' + idA + '"]'), null, 'sale de este mes al instante');
    await titulo('Cambios guardados ✓');
    igual(filaIso(fila(idA)), iso(otroMes, 7));
  });

  await prueba('sin internet: editar y borrar se ven al instante y se envían al volver la conexión', async () => {
    poner(hoyDia, 'Gasto', 'Compras', 50);
    const idB = 'panel-prueba-' + n;
    poner(hoyDia, 'Gasto', 'Compras', 60);
    const idC = 'panel-prueba-' + n;
    await espera(60);
    clic('#mov-actualizar');
    await esperar(() => q('[data-id="' + idC + '"]'), 'lista con los nuevos');
    await listaLista();
    red.modo = 'offline';
    w.confirm = () => true;
    clic('[data-id="' + idB + '"]');
    borrarMonto();
    teclear('55');
    clic('#btn-guardar');
    await esperar(() => ls('cambios').length === 1 && q('.aviso').classList.contains('aviso--cola'), 'edición en cola');
    clic('[data-id="' + idC + '"]');
    clic('#btn-borrar-mov');
    await esperar(() => ls('cambios').length === 2, 'borrado en cola');
    verdad(montos().includes('S/ 55.00') && !montos().includes('S/ 60.00'), montos().join());
    verdad(q('[data-id="' + idB + '"]').textContent.includes('por enviar'), 'marcado por enviar');
    igual([fila(idB)[5], !!fila(idC)], [50, true], 'el Sheets aún no cambia');
    await esperar(() => texto('#btn-sync') === '2 por enviar', '2 por enviar');
    red.modo = 'ok';
    w.dispatchEvent(new w.Event('online'));
    await esperar(() => ls('cambios').length === 0, 'enviado');
    igual([fila(idB)[5], fila(idC)], [55, undefined]);
  });

  await prueba('sin internet: corregir o borrar un gasto que nunca salió del teléfono', async () => {
    const antes = filasTx().length;
    red.modo = 'offline';
    irA('registro');
    teclear('11'); elegir('Otros'); clic('#btn-guardar');
    teclear('22'); elegir('Otros'); clic('#btn-guardar');
    await esperar(() => q('.aviso').classList.contains('aviso--cola') && ls('cola').length === 2, 'dos en cola');
    irA('movimientos');
    const [a, b] = ls('cola');
    clic('[data-id="' + a.id + '"]');
    borrarMonto(); teclear('111'); clic('#btn-guardar');
    clic('[data-id="' + b.id + '"]');
    clic('#btn-borrar-mov');
    igual(q('[data-id="' + b.id + '"]'), null);
    await esperar(() => q('#mov-estado').classList.contains('estado--error'), 'fin del intento');
    red.modo = 'ok';
    clic('#mov-actualizar');
    await esperar(() => ls('cola').length + ls('cambios').length === 0, 'enviado');
    await listaLista();
    igual(filasTx().length, antes + 1);
    igual(fila(a.id)[5], 111);
    igual(fila(b.id), undefined, 'el borrado no aparece en el Sheets');
  });

  await prueba('corregir un gasto mientras se está enviando: gana la corrección, sin duplicar', async () => {
    const antes = filasTx().length;
    irA('registro');
    red.demoras = [200];
    teclear('30'); elegir('Comida'); clic('#btn-guardar');
    irA('movimientos');
    const id = ls('cola')[0].id;
    clic('[data-id="' + id + '"]');
    borrarMonto(); teclear('31'); clic('#btn-guardar');
    await esperar(() => ls('cola').length + ls('cambios').length === 0, 'enviado');
    igual([filasTx().length, fila(id)[5]], [antes + 1, 31]);
    await listaLista();
    verdad(montos().includes('S/ 31.00') && !montos().includes('S/ 30.00'), montos().join());
  });

  await prueba('respuesta perdida al borrar: el reintento termina bien', async () => {
    const id = filasTx().find((f) => f[5] === 31)[0];
    clic('[data-id="' + id + '"]');
    red.modo = 'perder-respuesta';
    clic('#btn-borrar-mov');
    await esperar(() => ls('cambios').length === 0, 'cola vacía');
    igual(fila(id), undefined);
    igual(ls('rechazados') || [], []);
  });

  await prueba('editar algo que ya no existe en el Sheets: avisa y se puede descartar', async () => {
    await listaLista();
    const id = filasTx().find((f) => f[5] === 111)[0];
    api('borrar', { id });
    clic('[data-id="' + id + '"]');
    teclear('1');
    clic('#btn-guardar');
    await titulo('El Sheets no lo aceptó');
    igual(ls('cambios').length, 0, 'no traba la cola');
    clic('#btn-ajustes');
    verdad(texto('#ajustes-rechazados').includes('Editar: ') && texto('.lista__motivo').includes('No encontré'), texto('#ajustes-rechazados'));
    clic('[data-accion="descartar"]');
    igual(ls('rechazados').length, 0);
    clic('#btn-ajustes');
  });

  await prueba('un gasto rechazado se puede corregir y enviar', async () => {
    const cfg = estado.libro.getSheetByName('Config');
    const celda = cfg.getRange('A5:A13').getValues().findIndex((f) => f[0] === 'Educación') + 5;
    cfg.getRange(celda, 1).setValue('Estudios');
    irA('registro');
    teclear('44'); elegir('Educación'); clic('#btn-guardar');
    await titulo('El Sheets no lo aceptó');
    const id = ls('rechazados')[0].id;
    clic('#btn-ajustes');
    clic('[data-accion="corregir"]');
    elegir('Otros');
    clic('#btn-guardar');
    await titulo('Cambios guardados ✓');
    igual([fila(id)[3], fila(id)[5], ls('rechazados').length], ['Otros', 44, 0]);
    cfg.getRange(celda, 1).setValue('Educación');
    verdad(visible('vista-ajustes'), 'vuelve a Ajustes');
    clic('#btn-ajustes');
  });

  await prueba('Distribución: se define desde Resumen, descuenta Disponible y llega a Config', async () => {
    filasTx().forEach((f) => api('borrar', { id: f[0] }));
    poner(hoyDia, 'Ingreso', 'Sueldo', 1000);
    poner(hoyDia, 'Gasto', 'Comida', 120);
    irA('resumen');
    await cargado();
    verdad(q('#dist-cifras').hidden, 'sin definir');
    clic('#dist-abrir');
    igual(plano('#dist-recibido'), 'S/ 1,000.00');
    escribirEn('#campo-gastar', '600');
    escribirEn('#campo-ahorrar', '250,5');
    escribirEn('#campo-invertir', 'abc');
    clic('#btn-guardar-dist');
    verdad(texto('#dist-error').includes('invertir'), texto('#dist-error'));
    escribirEn('#campo-invertir', '1,100');
    igual([texto('#dist-resto-nombre'), plano('#dist-resto')], ['Repartiste de más', 'S/ 950.50']);
    escribirEn('#campo-invertir', '100');
    igual([texto('#dist-resto-nombre'), plano('#dist-resto')], ['Sin repartir', 'S/ 49.50']);
    clic('#btn-guardar-dist');
    verdad(visible('vista-resumen'), 'vuelve al Resumen');
    igual(texto('#cifra-disponible'), '529.50', 'se ve al instante');
    await titulo('Guardado ✓');
    igual(api('getConfig', {}).distribucion.find((x) => x.anio === anio && x.mes === mes), { anio, mes, gastar: 600, ahorrar: 250.5, invertir: 100 });
    await cargado();
    igual([texto('#cifra-disponible'), plano('#dist-nota')], ['529.50', 'Te quedan S/ 480.00 de lo que pensabas gastar.']);
  });

  await prueba('Recurrentes: crear, pausar y eliminar; el servidor los registra solo si están activos', async () => {
    clic('#btn-ajustes');
    clic('#btn-recurrentes');
    verdad(q('#btn-rec-nuevo').disabled, 'espera a leer el Sheets antes de permitir cambios');
    await esperar(() => !q('#btn-rec-nuevo').disabled, 'tabla leída');
    clic('#btn-rec-nuevo');
    clic('#btn-rec-guardar');
    verdad(!q('#rec-error').hidden, 'pide nombre');
    escribirEn('#rec-nombre', 'Netflix');
    escribirEn('#rec-monto', '44.90');
    escribirEn('#rec-categoria', 'Suscripciones');
    escribirEn('#rec-dia', '1');
    verdad(texto('#rec-nota-dia').includes('Este mes ya llegó a ese día'), texto('#rec-nota-dia'));
    clic('#btn-rec-guardar');
    await titulo('Guardado ✓');
    const [r] = api('getConfig', {}).recurrentes;
    igual([r.nombre, r.monto, r.categoria, r.dia, r.activo], ['Netflix', 44.9, 'Suscripciones', 1, true]);
    igual(plano('#rec-estado'), 'Total al mes: S/ 44.90.');
    clic('#rec-lista [data-id="' + r.id + '"]');
    q('#rec-activo').checked = false;
    clic('#btn-rec-guardar');
    await esperar(() => api('getConfig', {}).recurrentes[0].activo === false, 'en pausa');
    igual(procesarRecurrentes_(iso(mes, 1)).registrados, 0);
    await esperar(() => ls('cambios').length === 0, 'enviado');
    clic('#rec-lista [data-id="' + r.id + '"]');
    q('#rec-activo').checked = true;
    clic('#btn-rec-guardar');
    await esperar(() => api('getConfig', {}).recurrentes[0].activo === true, 'activo');
    igual(procesarRecurrentes_(iso(mes, 1)).registrados, 1);
    igual(procesarRecurrentes_(iso(mes, 1)).registrados, 0, 'sin duplicar');
  });

  await prueba('Recurrentes: sin internet se agrega sobre la tabla conocida y no se pierde lo anterior', async () => {
    await esperar(() => ls('cambios').length === 0, 'enviado');
    red.modo = 'offline';
    clic('#btn-rec-nuevo');
    escribirEn('#rec-nombre', 'Gimnasio');
    escribirEn('#rec-monto', '120');
    escribirEn('#rec-categoria', 'Salud');
    clic('#btn-rec-guardar');
    await esperar(() => q('.aviso').classList.contains('aviso--cola'), 'en cola');
    igual(qa('#rec-lista .mov').length, 2);
    red.modo = 'ok';
    clic('#btn-sync');
    await titulo('Todo enviado ✓');
    igual(api('getConfig', {}).recurrentes.map((x) => x.nombre), ['Netflix', 'Gimnasio']);
    clic('#rec-lista [data-id="' + api('getConfig', {}).recurrentes[1].id + '"]');
    clic('#btn-rec-eliminar');
    await titulo('Eliminado ✓');
    igual(api('getConfig', {}).recurrentes.map((x) => x.nombre), ['Netflix']);
    clic('#btn-ajustes');
    clic('#btn-ajustes');
  });

  await prueba('el gasto recurrente aparece en Movimientos, marcado, y se puede editar sin perder el origen', async () => {
    irA('movimientos');
    await listaLista();
    const b = qa('#mov-lista .mov').find((x) => x.textContent.includes('recurrente'));
    verdad(b && b.textContent.includes('Netflix'), 'Netflix marcado como recurrente');
    const id = b.dataset.id;
    b.click();
    borrarMonto(); teclear('50'); clic('#btn-guardar');
    await titulo('Cambios guardados ✓');
    igual([fila(id)[5], fila(id)[6]], [50, 'recurrente']);
  });

  await prueba('montos escritos a mano: punto, coma, miles y errores', async () => {
    const { leerMonto } = await import('/docs/js/formato.js');
    igual(['', '12', '12.5', '12,5', '1,200', '1,200.50', 'S/ 35', '.5', '-3', '1.2.3', 'abc', '12345678'].map(leerMonto),
      [0, 12, 12.5, 12.5, 1200, 1200.5, 35, 0.5, null, null, null, null]);
  });

  await prueba('desconectar borra la URL, el token y los resúmenes del dispositivo', async () => {
    w.confirm = () => true;
    clic('#btn-ajustes');
    clic('#btn-desconectar');
    verdad(visible('vista-conectar'), 'vuelve a Conectar');
    igual(ls('conexion'), null);
    igual([ls('panel'), ls('movs'), ls('catalogo'), ls('cambios')], [null, null, null, null], 'copias borradas');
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
