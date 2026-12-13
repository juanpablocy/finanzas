/* Pruebas de Code.gs contra el simulador. Se ejecutan al abrir index.html. */
/* global __simulador, setup, generarToken, mostrarToken, regenerarToken, doGet, doPost, procesarRecurrentes_,
   instalarTrigger, SpreadsheetApp, PropertiesService */
(function () {
  'use strict';
  const resultados = [];
  const estado = __simulador.estado;

  function prueba(nombre, fn) {
    try {
      fn();
      resultados.push({ nombre, ok: true });
    } catch (e) {
      resultados.push({ nombre, ok: false, error: (e && e.stack) || String(e) });
    }
  }
  function igual(obtenido, esperado, msg) {
    const a = JSON.stringify(obtenido);
    const b = JSON.stringify(esperado);
    if (a !== b) throw new Error((msg ? msg + ': ' : '') + 'esperaba ' + b + ' y obtuve ' + a);
  }
  function verdad(cond, msg) { if (!cond) throw new Error(msg || 'condición falsa'); }

  let TOKEN = '';
  function post(cuerpo) {
    const salida = doPost({ postData: { contents: typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo) } });
    igual(salida.mime, 'application/json', 'MIME');
    return JSON.parse(salida.getContent());
  }
  const api = (accion, datos, token) => post({ token: token === undefined ? TOKEN : token, accion, datos });
  const tx = (id, extra) => Object.assign({ id, fecha: '2026-12-10', tipo: 'Gasto', categoria: 'Comida', contexto: '', monto: 10 }, extra || {});
  const hoja = (n) => estado.libro.getSheetByName(n);

  function prepararTodo() {
    __simulador.reiniciar();
    setup();
    generarToken();
    TOKEN = PropertiesService.getScriptProperties().getProperty('TOKEN');
    estado.activo = null; // como en el Web App: no hay hoja "activa", se usa SHEET_ID
  }

  // ---------------------------------------------------------------- setup
  prueba('setup crea las 15 hojas en orden y borra "Hoja 1"', () => {
    __simulador.reiniciar();
    setup();
    igual(estado.libro.getSheets().map((h) => h.getName()),
      ['Transacciones', 'Config', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto',
        'Septiembre', 'Octubre', 'Noviembre', 'Diciembre', 'Resumen']);
  });

  prueba('setup configura zona, región, SHEET_ID y valores iniciales de Config', () => {
    igual(estado.libro.zona, 'America/Lima');
    igual(estado.libro.locale, 'es_PE');
    igual(PropertiesService.getScriptProperties().getProperty('SHEET_ID'), 'ID-DE-PRUEBA-123');
    const c = hoja('Config');
    igual(c.getRange('B1').getValue(), Number(new Intl.DateTimeFormat('en', { timeZone: 'America/Lima', year: 'numeric' }).format(new Date())));
    igual(c.getRange('A5:A13').getValues().map((f) => f[0]),
      ['Compras', 'Comida', 'Transporte', 'Consumibles', 'Entretenimiento', 'Suscripciones', 'Salud', 'Educación', 'Otros']);
    igual(c.getRange('C5:C7').getValues().map((f) => f[0]), ['Sueldo', 'Propina', 'Otros ingresos']);
    igual(hoja('Transacciones').getRange('A1:H1').getValues()[0],
      ['ID', 'Fecha', 'Tipo', 'Categoría', 'Contexto', 'Monto', 'Origen', 'Creado']);
  });

  prueba('hojas de mes: límites de fecha correctos (diciembre → enero del año siguiente)', () => {
    igual(hoja('Enero')._crudo('Z1'), '=DATE(Config!$B$1,1,1)');
    igual(hoja('Enero')._crudo('Z2'), '=DATE(Config!$B$1,2,1)');
    igual(hoja('Diciembre')._crudo('Z2'), '=DATE(Config!$B$1,13,1)');
    igual(hoja('Marzo')._crudo('A1'), '="Marzo "&Config!$B$1');
    igual(hoja('Marzo')._crudo('B10'), '=SUMIFS(Config!$N:$N,Config!$L:$L,Config!$B$1,Config!$M:$M,3)');
  });

  prueba('todas las fórmulas tienen paréntesis y comillas balanceados', () => {
    let total = 0;
    estado.libro.getSheets().forEach((h) => {
      for (const [k, v] of h.celdas) {
        if (typeof v !== 'string' || v[0] !== '=') continue;
        total++;
        const sinTextos = v.replace(/"[^"]*"/g, '');
        verdad((v.match(/"/g) || []).length % 2 === 0, `comillas impares en ${h.getName()}!${k}: ${v}`);
        let nivel = 0;
        for (const ch of sinTextos) {
          if (ch === '(') nivel++;
          if (ch === ')') nivel--;
          verdad(nivel >= 0, `paréntesis de cierre de más en ${h.getName()}!${k}`);
        }
        igual(nivel, 0, `paréntesis sin cerrar en ${h.getName()}!${k}`);
        verdad(!/;/.test(sinTextos), `punto y coma en ${h.getName()}!${k} (Apps Script usa comas)`);
      }
    });
    verdad(total > 250, 'esperaba más de 250 fórmulas, hay ' + total);
  });

  prueba('Resumen: 12 meses con fórmulas por mes, totales e indicadores', () => {
    const r = hoja('Resumen');
    igual(r.getRange('A4').getValue(), 'Enero');
    igual(r.getRange('A15').getValue(), 'Diciembre');
    verdad(r._crudo('B15').includes('DATE(Config!$B$1,12,1)') && r._crudo('B15').includes('DATE(Config!$B$1,13,1)'), 'B15 diciembre');
    igual(r._crudo('E4'), '=SUMIFS(Config!$O:$O,Config!$L:$L,Config!$B$1,Config!$M:$M,1)');
    igual(r._crudo('H16'), '=IF(B16=0,"",(E16+F16)/B16)');
    igual(r.getRange('J8').getValue(), 'Tasa de ahorro');
  });

  prueba('setup se puede repetir sin perder transacciones ni duplicar Config', () => {
    prepararTodo();
    api('agregar', { tx: tx('a1b2c3d4-0001') });
    estado.libro.getSheetByName('Config').getRange('A14').setValue('Mascotas');
    estado.activo = estado.libro;
    setup();
    estado.activo = null;
    igual(hoja('Transacciones').getLastRow(), 2, 'filas en Transacciones');
    igual(hoja('Config').getRange('A14').getValue(), 'Mascotas', 'categoría agregada a mano');
    igual(hoja('Config').getRange('A15').getValue(), '', 'no duplica categorías');
    igual(estado.libro.getSheets().length, 15);
  });

  // ---------------------------------------------------------------- token
  prueba('token: formato legible, no se sobrescribe y se puede regenerar', () => {
    prepararTodo();
    verdad(/^[A-HJKMNP-Z2-9]{4}(-[A-HJKMNP-Z2-9]{4}){4}$/.test(TOKEN), 'formato: ' + TOKEN);
    generarToken();
    igual(PropertiesService.getScriptProperties().getProperty('TOKEN'), TOKEN, 'generarToken no debe cambiarlo');
    regenerarToken();
    verdad(PropertiesService.getScriptProperties().getProperty('TOKEN') !== TOKEN, 'regenerarToken debe cambiarlo');
    TOKEN = PropertiesService.getScriptProperties().getProperty('TOKEN');
  });

  prueba('token: acepta minúsculas, espacios y sin guiones', () => {
    igual(api('verificar', {}, TOKEN.toLowerCase().replace(/-/g, ' ')).ok, true);
    igual(api('verificar', {}, TOKEN.replace(/-/g, '')).ok, true);
  });

  prueba('seguridad: sin token, token incorrecto o acción rara → rechazado', () => {
    igual(post({ accion: 'listarMes' }).error, 'no_autorizado');
    igual(api('listarMes', {}, 'AAAA-BBBB-CCCC-DDDD-EEEE').error, 'no_autorizado');
    igual(api('listarMes', {}, '').error, 'no_autorizado');
    igual(api('borrarTodo', {}).error, 'accion_desconocida');
    igual(api('__proto__', {}).error, 'accion_desconocida');
    igual(api('toString', {}).error, 'accion_desconocida');
    igual(post('esto no es json').error, 'json_invalido');
    igual(post('null').error, 'json_invalido');
  });

  prueba('sin token configurado en el servidor → token_no_configurado', () => {
    PropertiesService.getScriptProperties().deleteProperty('TOKEN');
    igual(api('verificar', {}).error, 'token_no_configurado');
    PropertiesService.getScriptProperties().setProperty('TOKEN', TOKEN);
  });

  // ---------------------------------------------------------------- GET ping
  prueba('GET ping: ok, sin datos privados', () => {
    const r = JSON.parse(doGet({ parameter: { accion: 'ping' } }).getContent());
    igual([r.ok, r.app, r.hojaAccesible, r.tokenConfigurado], [true, 'finanzas', true, true]);
    verdad(!JSON.stringify(r).includes(TOKEN), 'el ping no debe incluir el token');
    igual(JSON.parse(doGet({ parameter: {} }).getContent()).ok, true, 'sin parámetros también es ping');
    igual(JSON.parse(doGet({ parameter: { accion: 'listarMes' } }).getContent()).error, 'accion_no_permitida');
  });

  prueba('GET ping con un SHEET_ID inaccesible explica el error', () => {
    const props = PropertiesService.getScriptProperties();
    props.setProperty('SHEET_ID', 'OTRO-ID');
    const r = JSON.parse(doGet({}).getContent());
    props.setProperty('SHEET_ID', 'ID-DE-PRUEBA-123');
    igual([r.ok, r.error, r.hojaAccesible], [false, 'sin_acceso_hoja', false]);
    verdad(r.mensaje.includes('Service Spreadsheets failed'), r.mensaje);
  });

  // ---------------------------------------------------------------- agregar
  prueba('agregar un gasto y un ingreso', () => {
    prepararTodo();
    const r = api('agregar', { txs: [
      tx('11111111-aaaa', { contexto: 'Almuerzo menú', monto: 12.5 }),
      tx('22222222-bbbb', { tipo: 'Ingreso', categoria: 'Sueldo', monto: 1500, fecha: '2026-12-01' }),
    ] });
    igual([r.ok, r.creados, r.duplicados, r.errores], [true, 2, 0, 0]);
    const filas = hoja('Transacciones').getRange('A2:G3').getValues();
    igual(filas[0][0], '11111111-aaaa');
    verdad(filas[0][1] instanceof Date, 'la fecha se guarda como fecha');
    igual(filas[0].slice(2, 7), ['Gasto', 'Comida', 'Almuerzo menú', 12.5, 'manual']);
    igual(hoja('Transacciones')._crudo('B2'), 46366, 'serie de 2026-12-10');
  });

  prueba('idempotencia: el mismo ID no se registra dos veces (ni dentro del mismo lote)', () => {
    const r1 = api('agregar', { tx: tx('11111111-aaaa', { monto: 99 }) });
    igual([r1.ok, r1.resultados[0].estado], [true, 'duplicado']);
    const r2 = api('agregar', { txs: [tx('33333333-cccc'), tx('33333333-cccc')] });
    igual(r2.resultados.map((x) => x.estado), ['creado', 'duplicado']);
    igual(hoja('Transacciones').getLastRow(), 4, '3 movimientos + encabezado');
    igual(hoja('Transacciones').getRange('F2').getValue(), 12.5, 'el duplicado no cambia el original');
  });

  prueba('validaciones: cada dato malo da un error claro y no se guarda', () => {
    const casos = [
      [tx('44444444-0001', { monto: -5 }), 'monto_invalido'],
      [tx('44444444-0002', { monto: 0 }), 'monto_invalido'],
      [tx('44444444-0003', { monto: 'abc' }), 'monto_invalido'],
      [tx('44444444-0004', { categoria: 'Viajes' }), 'categoria_invalida'],
      [tx('44444444-0005', { tipo: 'Ingreso', categoria: 'Comida' }), 'categoria_invalida'],
      [tx('44444444-0006', { tipo: 'Transferencia' }), 'tipo_invalido'],
      [tx('44444444-0007', { fecha: '2026-02-30' }), 'fecha_invalida'],
      [tx('44444444-0008', { fecha: '10/12/2026' }), 'fecha_invalida'],
      [tx('corto'), 'id_invalido'],
      [tx('id con espacios'), 'id_invalido'],
      [tx('44444444-0009', { origen: 'gmail' }), 'origen_invalido'],
    ];
    const antes = hoja('Transacciones').getLastRow();
    const r = api('agregar', { txs: casos.map((c) => c[0]) });
    igual(r.resultados.map((x) => x.error), casos.map((c) => c[1]));
    igual(r.errores, casos.length);
    igual(hoja('Transacciones').getLastRow(), antes);
    verdad(r.resultados.every((x) => x.mensaje && x.mensaje.length > 5), 'cada error trae mensaje');
    igual(api('agregar', {}).error, 'datos_invalidos');
    igual(api('agregar', { txs: new Array(201).fill(0).map((_, i) => tx('lote-' + String(i).padStart(4, '0'))) }).error, 'datos_invalidos');
  });

  prueba('seguridad: un contexto que parece fórmula se guarda como texto', () => {
    api('agregar', { tx: tx('55555555-form', { contexto: '=IMPORTXML("http://x")' }) });
    igual(hoja('Transacciones')._crudo('E5'), '\'=IMPORTXML("http://x")', 'con apóstrofo delante');
    const lista = api('listarMes', { anio: 2026, mes: 12 }).transacciones;
    igual(lista.find((t) => t.id === '55555555-form').contexto, '=IMPORTXML("http://x")', 'la API lo devuelve limpio');
  });

  prueba('montos se redondean a 2 decimales; acepta texto numérico', () => {
    api('agregar', { tx: tx('66666666-redo', { monto: 10.005 }) });
    api('agregar', { tx: tx('66666666-text', { monto: '7.5' }) });
    const l = api('listarMes', { anio: 2026, mes: 12 }).transacciones;
    igual(l.find((t) => t.id === '66666666-redo').monto, 10.01);
    igual(l.find((t) => t.id === '66666666-text').monto, 7.5);
  });

  // ---------------------------------------------------------------- listar / editar / borrar
  prueba('listarMes: solo el mes pedido, del más reciente al más antiguo', () => {
    prepararTodo();
    api('agregar', { txs: [
      tx('mes-0001', { fecha: '2026-12-05' }), tx('mes-0002', { fecha: '2026-12-20' }),
      tx('mes-0003', { fecha: '2026-11-30' }), tx('mes-0004', { fecha: '2027-12-05' }),
      tx('mes-0005', { fecha: '2026-12-20' }),
    ] });
    const r = api('listarMes', { anio: 2026, mes: 12 });
    igual(r.transacciones.map((t) => t.id), ['mes-0005', 'mes-0002', 'mes-0001']);
    igual(r.transacciones[0].fecha, '2026-12-20');
    verdad(!('fila' in r.transacciones[0]), 'no expone la fila');
    igual(api('listarMes', { anio: 2026, mes: 13 }).error, 'datos_invalidos');
  });

  prueba('editar cambia los datos; un ID inexistente da no_encontrado', () => {
    const r = api('editar', { tx: tx('mes-0001', { fecha: '2026-12-06', categoria: 'Transporte', monto: 4.2, contexto: 'Bus' }) });
    igual([r.ok, r.estado], [true, 'editado']);
    const t = api('listarMes', { anio: 2026, mes: 12 }).transacciones.find((x) => x.id === 'mes-0001');
    igual([t.fecha, t.categoria, t.monto, t.contexto], ['2026-12-06', 'Transporte', 4.2, 'Bus']);
    igual(api('editar', { tx: tx('no-existe-99') }).error, 'no_encontrado');
    igual(api('editar', { tx: tx('mes-0001', { monto: -1 }) }).error, 'monto_invalido');
  });

  prueba('borrar es idempotente', () => {
    igual(api('borrar', { id: 'mes-0002' }).estado, 'borrado');
    igual(api('borrar', { id: 'mes-0002' }).estado, 'no_existia');
    igual(api('listarMes', { anio: 2026, mes: 12 }).transacciones.map((t) => t.id), ['mes-0005', 'mes-0001']);
    igual(api('borrar', {}).error, 'id_invalido');
  });

  // ---------------------------------------------------------------- dashboard / config
  prueba('dashboard: resumen del mes, ranking y serie anual', () => {
    prepararTodo();
    api('agregar', { txs: [
      tx('d-000001', { fecha: '2026-12-01', tipo: 'Ingreso', categoria: 'Sueldo', monto: 2000 }),
      tx('d-000002', { fecha: '2026-12-02', categoria: 'Comida', monto: 30.1 }),
      tx('d-000003', { fecha: '2026-12-03', categoria: 'Comida', monto: 20.2 }),
      tx('d-000004', { fecha: '2026-12-04', categoria: 'Transporte', monto: 60 }),
      tx('d-000005', { fecha: '2026-11-15', categoria: 'Salud', monto: 80 }),
      tx('d-000006', { fecha: '2026-11-01', tipo: 'Ingreso', categoria: 'Propina', monto: 300 }),
      tx('d-000007', { fecha: '2025-12-04', categoria: 'Comida', monto: 999 }),
    ] });
    api('setDistribucion', { anio: 2026, mes: 12, gastar: 1000, ahorrar: 500, invertir: 300 });
    const r = api('dashboard', { anio: 2026, mes: 12 });
    igual(r.resumen, { ingresos: 2000, gastos: 110.3, balance: 1889.7, gastar: 1000, ahorrar: 500, invertir: 300, disponible: 1089.7 });
    igual(r.ranking, [{ categoria: 'Transporte', monto: 60 }, { categoria: 'Comida', monto: 50.3 }]);
    igual(r.serie.length, 12);
    igual([r.serie[10].ingresos, r.serie[10].gastos], [300, 80]);
    igual(r.serie[0], { mes: 1, nombre: 'Enero', ingresos: 0, gastos: 0 });
  });

  prueba('setDistribucion reemplaza el mismo mes en vez de duplicar', () => {
    api('setDistribucion', { anio: 2026, mes: 12, gastar: 900, ahorrar: 600, invertir: 0 });
    api('setDistribucion', { anio: 2026, mes: 11, gastar: 800 });
    const cfg = api('getConfig', {});
    igual(cfg.distribucion, [
      { anio: 2026, mes: 12, gastar: 900, ahorrar: 600, invertir: 0 },
      { anio: 2026, mes: 11, gastar: 800, ahorrar: 0, invertir: 0 },
    ]);
    igual(api('setDistribucion', { anio: 2026, mes: 12, gastar: -1 }).error, 'monto_invalido');
  });

  prueba('getConfig devuelve año, categorías, fuentes y zona', () => {
    const c = api('getConfig', {});
    igual([c.ok, c.categorias.length, c.fuentes, c.zona], [true, 9, ['Sueldo', 'Propina', 'Otros ingresos'], 'America/Lima']);
    verdad(c.anio >= 2026, 'año');
  });

  // ---------------------------------------------------------------- recurrentes
  const RECS = [
    { id: 'netflix', nombre: 'Netflix', monto: 44.9, categoria: 'Suscripciones', dia: 5, activo: true },
    { id: 'gym', nombre: 'Gimnasio', monto: 120, categoria: 'Salud', dia: 31, activo: true },
    { id: 'spotify', nombre: 'Spotify', monto: 20.9, categoria: 'Suscripciones', dia: 1, activo: false },
  ];

  prueba('setRecurrentes guarda y valida', () => {
    prepararTodo();
    const r = api('setRecurrentes', { recurrentes: RECS });
    igual(r.ok, true);
    igual(api('getConfig', {}).recurrentes, RECS);
    igual(api('setRecurrentes', { recurrentes: [{ nombre: 'X', monto: 5, categoria: 'Nada', dia: 3 }] }).error, 'categoria_invalida');
    igual(api('setRecurrentes', { recurrentes: [{ nombre: 'X', monto: 5, categoria: 'Salud', dia: 32 }] }).error, 'datos_invalidos');
    igual(api('getConfig', {}).recurrentes.length, 3, 'un envío inválido no borra la tabla');
    const sinId = api('setRecurrentes', { recurrentes: RECS.concat([{ nombre: 'Seguro', monto: 50, categoria: 'Salud', dia: 15 }]) });
    verdad(/^r[0-9a-f]{8}$/.test(sinId.recurrentes[3].id), 'genera ID si falta');
    api('setRecurrentes', { recurrentes: RECS });
    igual(api('getConfig', {}).recurrentes.length, 3, 'reemplaza la tabla completa');
  });

  prueba('recurrentes: registra solo los activos cuyo día llegó, sin duplicar', () => {
    let r = procesarRecurrentes_('2026-11-10');
    igual(r.registrados, 1, 'solo Netflix (día 5)');
    r = procesarRecurrentes_('2026-11-10');
    igual(r.registrados, 0, 'segunda corrida el mismo día');
    r = procesarRecurrentes_('2026-11-30');
    igual(r.registrados, 1, 'Gimnasio: día 31 en noviembre → 30');
    const nov = api('listarMes', { anio: 2026, mes: 11 }).transacciones;
    igual(nov.map((t) => [t.id, t.fecha, t.contexto, t.monto, t.origen]), [
      ['rec-gym-2026-11', '2026-11-30', 'Gimnasio', 120, 'recurrente'],
      ['rec-netflix-2026-11', '2026-11-05', 'Netflix', 44.9, 'recurrente'],
    ]);
  });

  prueba('recurrentes: si borras uno a mano, no vuelve a aparecer ese mes', () => {
    api('borrar', { id: 'rec-netflix-2026-11' });
    igual(procesarRecurrentes_('2026-11-30').registrados, 0);
    igual(procesarRecurrentes_('2026-12-05').registrados, 1, 'diciembre sí registra Netflix');
    const hechos = JSON.parse(PropertiesService.getScriptProperties().getProperty('REC_HECHOS'));
    igual(hechos.sort(), ['rec-gym-2026-11', 'rec-netflix-2026-11', 'rec-netflix-2026-12'].sort());
    procesarRecurrentes_('2027-01-31');
    const hechos2 = JSON.parse(PropertiesService.getScriptProperties().getProperty('REC_HECHOS'));
    verdad(!hechos2.some((id) => id.endsWith('2026-11')), 'olvida meses antiguos: ' + hechos2);
  });

  prueba('recurrentes: diciembre → enero y meses de 28 días', () => {
    prepararTodo();
    api('setRecurrentes', { recurrentes: [{ id: 'renta', nombre: 'Renta', monto: 500, categoria: 'Otros', dia: 30 }] });
    igual(procesarRecurrentes_('2027-02-28').registrados, 1);
    igual(api('listarMes', { anio: 2027, mes: 2 }).transacciones[0].fecha, '2027-02-28');
  });

  prueba('instalarTrigger deja exactamente un trigger diario a las 6 (Lima)', () => {
    instalarTrigger();
    instalarTrigger();
    igual(estado.triggers.map((t) => [t.fn, t.dias, t.hora, t.zona]), [['procesarRecurrentes', 1, 6, 'America/Lima']]);
  });

  // ---------------------------------------------------------------- volumen
  prueba('más de 1000 movimientos: la hoja crece sola', () => {
    prepararTodo();
    for (let lote = 0; lote < 6; lote++) {
      const txs = [];
      for (let i = 0; i < 200; i++) txs.push(tx('vol-' + lote + '-' + String(i).padStart(4, '0')));
      igual(api('agregar', { txs }).creados, 200);
    }
    igual(hoja('Transacciones').getLastRow(), 1201);
    igual(api('agregar', { tx: tx('vol-0-0000') }).resultados[0].estado, 'duplicado');
    igual(api('borrar', { id: 'vol-5-0199' }).estado, 'borrado');
  });

  // ---------------------------------------------------------------- mostrar resultados
  const fallidas = resultados.filter((r) => !r.ok);
  window.__resultadoPruebas = { total: resultados.length, fallidas: fallidas.length, resultados };
  const el = document.getElementById('resultado');
  el.innerHTML = '<h1>' + (fallidas.length ? '✗ ' : '✓ ') + (resultados.length - fallidas.length) + ' de ' + resultados.length +
    ' pruebas OK</h1><ol>' + resultados.map((r) => '<li class="' + (r.ok ? 'ok' : 'mal') + '">' + r.nombre +
      (r.ok ? '' : '<pre>' + r.error.replace(/</g, '&lt;') + '</pre>') + '</li>').join('') + '</ol>';
})();
