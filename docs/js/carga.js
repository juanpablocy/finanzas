// Línea de estado al pie de Movimientos y Resumen: actualizando, actualizado a tal hora, o qué falló.
import { ErrorRed } from './api.js';
import { etiquetaFecha, isoLocal } from './formato.js';

/** e: { cargando, error, hora (ms de la copia que se muestra, o null), nota } */
export function pintarCarga(parrafo, boton, e) {
  const partes = [];
  if (e.cargando) {
    partes.push('Actualizando…');
  } else if (e.error) {
    partes.push(e.error instanceof ErrorRed && navigator.onLine === false ? 'Sin conexión a internet.' : e.error.message);
    if (e.hora) partes.push('Estás viendo los datos de ' + momento(e.hora) + '.');
  } else if (e.hora) {
    partes.push('Actualizado: ' + momento(e.hora) + '.');
  }
  if (!e.cargando && e.nota) partes.push(e.nota);
  parrafo.textContent = partes.join(' ');
  parrafo.classList.toggle('estado--error', !e.cargando && !!e.error);
  boton.disabled = e.cargando;
  boton.textContent = e.error ? 'Reintentar' : 'Actualizar';
}

function momento(ms) {
  const f = new Date(ms);
  const hora = String(f.getHours()).padStart(2, '0') + ':' + String(f.getMinutes()).padStart(2, '0');
  return etiquetaFecha(isoLocal(f)).toLowerCase() + ', ' + hora;
}
