// Mes que se está mirando. Lo comparten Movimientos y Resumen: si cambias en uno, cambia en el otro.
import { fechaHoy } from './formato.js';

export const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre',
  'Octubre', 'Noviembre', 'Diciembre'];

export const mesActual = () => { const [a, m] = fechaHoy().split('-').map(Number); return { anio: a, mes: m }; };
export const clave = (anio, mes) => anio + '-' + String(mes).padStart(2, '0');

const $ = (id) => document.getElementById(id);
export const vista = Object.assign({ elegido: false }, mesActual());
let alCambiar = () => {};

export function configurar(opciones) {
  alCambiar = opciones.alCambiar;
  $('mes-anterior').addEventListener('click', () => mover(-1));
  $('mes-siguiente').addEventListener('click', () => mover(1));
}

/** Si no elegiste otro mes, sigue al calendario (la app puede quedar abierta de un mes a otro). */
export function alDia() {
  if (!vista.elegido) Object.assign(vista, mesActual());
  pintar();
}

export function reiniciar() {
  Object.assign(vista, mesActual(), { elegido: false });
  pintar();
}

export function irA(anio, mes) {
  const hoy = mesActual();
  Object.assign(vista, { anio: anio, mes: mes, elegido: anio !== hoy.anio || mes !== hoy.mes });
  pintar();
  alCambiar();
}

function mover(paso) {
  const n = vista.anio * 12 + (vista.mes - 1) + paso;
  irA(Math.floor(n / 12), (n % 12) + 1);
}

function pintar() {
  $('mes-texto').textContent = MESES[vista.mes - 1] + ' ' + vista.anio;
  $('mes-siguiente').disabled = vista.anio === mesActual().anio && vista.mes === 12;
}
