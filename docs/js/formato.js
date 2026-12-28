// Formatos en español de Perú y utilidades pequeñas.
const soles = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN', minimumFractionDigits: 2 });
const diaCorto = new Intl.DateTimeFormat('es-PE', { weekday: 'short', day: 'numeric', month: 'short' });

export function formatearSoles(n) {
  return soles.format(n);
}

/** "1234.5" → "1,234.5" (respeta lo que se está tecleando, incluido el punto final). */
export function agruparMiles(texto) {
  const [entero, decimales] = texto.split('.');
  const conComas = entero.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return decimales === undefined ? conComas : conComas + '.' + decimales;
}

export function isoLocal(fecha) {
  const p = (n) => String(n).padStart(2, '0');
  return fecha.getFullYear() + '-' + p(fecha.getMonth() + 1) + '-' + p(fecha.getDate());
}

export function fechaHoy() {
  return isoLocal(new Date());
}

export function desdeIso(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(a, m - 1, d);
}

export function etiquetaFecha(iso) {
  const hoy = new Date();
  if (iso === isoLocal(hoy)) return 'Hoy';
  const ayer = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 1);
  if (iso === isoLocal(ayer)) return 'Ayer';
  return diaCorto.format(desdeIso(iso)).replace(/\.$/, '');
}

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}

/** Monto escrito a mano: "1200", "1,200.50", "S/ 35,9" → número. Vacío → 0. Inválido o negativo → null. */
export function leerMonto(texto) {
  let t = String(texto).replace(/^\s*S\//i, '').replace(/\s/g, '');
  if (t === '') return 0;
  if (/^\d+,\d{1,2}$/.test(t)) t = t.replace(',', '.'); // algunos teclados solo ofrecen la coma decimal
  t = t.replace(/,/g, '');
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Math.round(parseFloat(t) * 100) / 100;
  return n <= 9999999.99 ? n : null;
}
