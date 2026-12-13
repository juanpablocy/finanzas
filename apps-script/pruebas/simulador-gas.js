/*
 * Simulador mínimo de los servicios de Google Apps Script, para probar Code.gs
 * en el navegador sin tocar tu Google Sheets real.
 *
 * Solo implementa los métodos que usa Code.gs. Si el código llama a un método
 * que no está aquí, la prueba falla (así detectamos nombres mal escritos).
 * Las fórmulas NO se calculan: se guardan como texto. Las fórmulas se verifican
 * en el Sheets real.
 */
(function (global) {
  'use strict';

  const FILAS_INICIALES = 1000;
  const COLUMNAS_INICIALES = 26;

  function columnaANumero(letras) {
    let n = 0;
    for (const ch of letras.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n;
  }

  function parsearA1(a1, maxFilas) {
    const m = /^([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/i.exec(String(a1).replace(/\$/g, ''));
    if (!m) throw new Error('Notación A1 inválida: ' + a1);
    const c1 = columnaANumero(m[1]);
    const f1 = m[2] ? Number(m[2]) : 1;
    if (!m[3]) {
      if (!m[2]) throw new Error('Notación A1 inválida: ' + a1);
      return [f1, c1, 1, 1];
    }
    const c2 = columnaANumero(m[3]);
    const f2 = m[4] ? Number(m[4]) : maxFilas;
    return [f1, c1, f2 - f1 + 1, c2 - c1 + 1];
  }

  function encadenable(nombres) {
    const o = {};
    nombres.forEach((n) => { o[n] = function () { return this; }; });
    return o;
  }

  // Métodos de formato que existen en Apps Script y que el simulador ignora.
  const FORMATO_RANGO = ['setNumberFormat', 'setFontWeight', 'setFontColor', 'setFontSize', 'setBackground',
    'setBorder', 'setHorizontalAlignment', 'setVerticalAlignment', 'setFontFamily', 'setWrap'];
  const FORMATO_HOJA = ['setFrozenRows', 'setColumnWidth', 'setColumnWidths', 'setTabColor', 'hideColumns'];

  // Zona horaria con que Sheets entrega las fechas (America/Lima = UTC-5, sin horario de verano).
  const OFFSET_LIMA_MS = 5 * 3600 * 1000;

  class Rango {
    constructor(hoja, fila, col, nf, nc) {
      if (!(fila >= 1 && col >= 1 && nf >= 1 && nc >= 1)) {
        throw new Error(`Rango inválido (${fila},${col},${nf},${nc}): filas y columnas deben ser >= 1`);
      }
      if (fila + nf - 1 > hoja.maxFilas || col + nc - 1 > hoja.maxCols) {
        throw new Error(`Rango fuera de la hoja "${hoja.nombre}" (${fila},${col},${nf},${nc})`);
      }
      Object.assign(this, { hoja, fila, col, nf, nc });
      Object.assign(this, encadenable(FORMATO_RANGO));
    }
    getRow() { return this.fila; }
    getColumn() { return this.col; }
    getNumRows() { return this.nf; }
    getNumColumns() { return this.nc; }
    getValues() {
      const out = [];
      for (let r = 0; r < this.nf; r++) {
        const fila = [];
        for (let c = 0; c < this.nc; c++) fila.push(this.hoja._leer(this.fila + r, this.col + c));
        out.push(fila);
      }
      return out;
    }
    getValue() { return this.hoja._leer(this.fila, this.col); }
    setValues(valores) {
      if (!Array.isArray(valores) || valores.length !== this.nf || valores.some((f) => !Array.isArray(f) || f.length !== this.nc)) {
        throw new Error(`setValues: las dimensiones no coinciden con el rango (${this.nf}x${this.nc})`);
      }
      valores.forEach((f, r) => f.forEach((v, c) => this.hoja._escribir(this.fila + r, this.col + c, v)));
      return this;
    }
    setValue(v) { this.hoja._escribir(this.fila, this.col, v); return this; }
    setFormula(f) {
      if (typeof f !== 'string' || f[0] !== '=') throw new Error('setFormula: la fórmula debe empezar con "="');
      this.hoja._escribir(this.fila, this.col, f);
      return this;
    }
    clearContent() {
      for (let r = 0; r < this.nf; r++) for (let c = 0; c < this.nc; c++) this.hoja._escribir(this.fila + r, this.col + c, '');
      return this;
    }
    clearDataValidations() { return this; }
    setDataValidation(regla) {
      if (!regla || !regla.__regla) throw new Error('setDataValidation: regla inválida');
      return this;
    }
    insertCheckboxes() {
      for (let r = 0; r < this.nf; r++) {
        for (let c = 0; c < this.nc; c++) {
          const v = this.hoja._leer(this.fila + r, this.col + c);
          if (v === '') this.hoja._escribir(this.fila + r, this.col + c, false);
        }
      }
      return this;
    }
    createTextFinder(texto) {
      const rango = this;
      let entera = false;
      let mayus = false;
      return {
        matchEntireCell(b) { entera = b; return this; },
        matchCase(b) { mayus = b; return this; },
        findNext() {
          for (let r = 0; r < rango.nf; r++) {
            for (let c = 0; c < rango.nc; c++) {
              let v = String(rango.hoja._leer(rango.fila + r, rango.col + c));
              let t = String(texto);
              if (!mayus) { v = v.toLowerCase(); t = t.toLowerCase(); }
              if (entera ? v === t : v.indexOf(t) !== -1) return new Rango(rango.hoja, rango.fila + r, rango.col + c, 1, 1);
            }
          }
          return null;
        },
      };
    }
  }

  class Hoja {
    constructor(libro, nombre) {
      this.libro = libro;
      this.nombre = nombre;
      this.celdas = new Map();
      this.maxFilas = FILAS_INICIALES;
      this.maxCols = COLUMNAS_INICIALES;
      Object.assign(this, encadenable(FORMATO_HOJA));
    }
    _clave(f, c) { return f + ',' + c; }
    _leer(f, c) {
      const v = this.celdas.has(this._clave(f, c)) ? this.celdas.get(this._clave(f, c)) : '';
      // Como Sheets real: una celda con número de serie en la columna Fecha se lee como Date.
      if (this.nombre === 'Transacciones' && c === 2 && f > 1 && typeof v === 'number') {
        return new Date((v - 25569) * 86400000 + OFFSET_LIMA_MS);
      }
      if (typeof v === 'string' && /^'[=+\-@]/.test(v)) return v.slice(1); // el apóstrofo no forma parte del valor
      return v;
    }
    _escribir(f, c, v) {
      if (v instanceof Date || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') {
        if (v === '') this.celdas.delete(this._clave(f, c));
        else this.celdas.set(this._clave(f, c), v);
        return;
      }
      if (v === null || v === undefined) { this.celdas.delete(this._clave(f, c)); return; }
      throw new Error('Valor no admitido en una celda: ' + JSON.stringify(v));
    }
    getName() { return this.nombre; }
    getRange(a, b, c, d) {
      if (typeof a === 'string') {
        const p = parsearA1(a, this.maxFilas);
        return new Rango(this, p[0], p[1], p[2], p[3]);
      }
      return new Rango(this, a, b, c == null ? 1 : c, d == null ? 1 : d);
    }
    getLastRow() {
      let max = 0;
      for (const k of this.celdas.keys()) max = Math.max(max, Number(k.split(',')[0]));
      return max;
    }
    getLastColumn() {
      let max = 0;
      for (const k of this.celdas.keys()) max = Math.max(max, Number(k.split(',')[1]));
      return max;
    }
    getMaxRows() { return this.maxFilas; }
    getMaxColumns() { return this.maxCols; }
    insertRowsAfter(despues, n) {
      if (despues !== this.maxFilas) throw new Error('El simulador solo inserta filas al final');
      this.maxFilas += n;
      return this;
    }
    deleteRow(fila) {
      const nuevas = new Map();
      for (const [k, v] of this.celdas) {
        const [f, c] = k.split(',').map(Number);
        if (f === fila) continue;
        nuevas.set(this._clave(f > fila ? f - 1 : f, c), v);
      }
      this.celdas = nuevas;
      return this;
    }
    clear() { this.celdas.clear(); return this; }
    /** Solo para pruebas: valor crudo (fórmula como texto). */
    _crudo(a1) { const p = parsearA1(a1, this.maxFilas); return this.celdas.get(this._clave(p[0], p[1])); }
  }

  class Libro {
    constructor(id) {
      this.id = id;
      this.hojas = [new Hoja(this, 'Hoja 1')];
      this.activa = this.hojas[0];
      this.zona = 'America/New_York';
      this.locale = 'en_US';
    }
    getId() { return this.id; }
    getName() { return 'Finanzas personales'; }
    getSheetByName(n) { return this.hojas.find((h) => h.nombre === n) || null; }
    getSheets() { return this.hojas.slice(); }
    insertSheet(n) {
      if (this.getSheetByName(n)) throw new Error('Ya existe una hoja llamada ' + n);
      const h = new Hoja(this, n);
      this.hojas.push(h);
      this.activa = h;
      return h;
    }
    deleteSheet(h) {
      if (this.hojas.length === 1) throw new Error('No se puede borrar la única hoja');
      this.hojas = this.hojas.filter((x) => x !== h);
    }
    setActiveSheet(h) { this.activa = h; return h; }
    moveActiveSheet(pos) {
      this.hojas = this.hojas.filter((x) => x !== this.activa);
      this.hojas.splice(pos - 1, 0, this.activa);
    }
    getSpreadsheetTimeZone() { return this.zona; }
    setSpreadsheetTimeZone(z) { this.zona = z; }
    setSpreadsheetLocale(l) { this.locale = l; }
    getSpreadsheetLocale() { return this.locale; }
  }

  function formatearFecha(fecha, zona, formato) {
    const partes = {};
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(fecha).forEach((p) => { partes[p.type] = p.value; });
    return formato.replace('yyyy', partes.year).replace('MM', partes.month).replace('dd', partes.day)
      .replace('HH', partes.hour).replace('mm', partes.minute);
  }

  const estado = {};

  function reiniciar() {
    estado.libro = new Libro('ID-DE-PRUEBA-123');
    estado.activo = estado.libro;
    estado.props = new Map();
    estado.triggers = [];
    estado.lockTomado = false;
    estado.ahora = null; // si se define, new Date() en Utilities usa esta fecha
  }
  reiniciar();

  global.SpreadsheetApp = {
    getActiveSpreadsheet: () => estado.activo,
    openById: (id) => {
      if (id !== estado.libro.id) throw new Error('Service Spreadsheets failed while accessing document with id ' + id + '.');
      return estado.libro;
    },
    flush: () => {},
    newDataValidation: () => {
      const b = {
        requireValueInList(lista) { if (!Array.isArray(lista)) throw new Error('lista inválida'); return b; },
        setAllowInvalid() { return b; },
        build() { return { __regla: true }; },
      };
      return b;
    },
  };

  global.PropertiesService = {
    getScriptProperties: () => ({
      getProperty: (k) => (estado.props.has(k) ? estado.props.get(k) : null),
      setProperty: (k, v) => { estado.props.set(k, String(v)); },
      deleteProperty: (k) => { estado.props.delete(k); },
    }),
  };

  global.LockService = {
    getScriptLock: () => ({
      tryLock: () => { if (estado.lockTomado) throw new Error('Bloqueo tomado dos veces (no reentrante)'); estado.lockTomado = true; return true; },
      releaseLock: () => { estado.lockTomado = false; },
    }),
  };

  global.ContentService = {
    MimeType: { JSON: 'application/json' },
    createTextOutput: (s) => ({
      contenido: s,
      mime: null,
      setMimeType(m) { this.mime = m; return this; },
      getContent() { return this.contenido; },
    }),
  };

  global.Utilities = {
    DigestAlgorithm: { SHA_256: 'SHA_256' },
    getUuid: () => crypto.randomUUID(),
    computeDigest: () => Array.from(crypto.getRandomValues(new Int8Array(32))),
    formatDate: (fecha, zona, formato) => {
      if (!(fecha instanceof Date)) throw new Error('formatDate necesita un Date');
      return formatearFecha(fecha, zona, formato);
    },
  };

  global.ScriptApp = {
    getProjectTriggers: () => estado.triggers.slice(),
    deleteTrigger: (t) => { estado.triggers = estado.triggers.filter((x) => x !== t); },
    newTrigger: (fn) => {
      const t = { fn, getHandlerFunction: () => fn };
      const b = {
        timeBased: () => b, everyDays: (n) => { t.dias = n; return b; }, atHour: (h) => { t.hora = h; return b; },
        inTimezone: (z) => { t.zona = z; return b; }, create: () => { estado.triggers.push(t); return t; },
      };
      return b;
    },
  };

  global.Logger = { log: (...a) => console.log(...a) };
  global.__simulador = { estado, reiniciar };
})(window);
