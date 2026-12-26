// Cliente de la API en Apps Script.
// POST con Content-Type text/plain: es una "petición simple", así que no hay preflight de CORS.
// fetch sigue solo la redirección de script.google.com a script.googleusercontent.com.

export class ErrorRed extends Error {}

export class ErrorApi extends Error {
  constructor(codigo, mensaje) {
    super(mensaje);
    this.codigo = codigo;
  }
}

const ESPERA_MAXIMA_MS = 30000;

function transporte() {
  // Solo en desarrollo local: las pruebas automáticas reemplazan la red por un backend simulado.
  if (location.hostname === '127.0.0.1' || location.hostname === 'localhost') {
    try {
      if (window.parent !== window && typeof window.parent.__apiSimulada === 'function') return window.parent.__apiSimulada;
    } catch (e) { /* otro origen: usar la red */ }
  }
  return (url, opciones) => fetch(url, opciones);
}

export async function llamar(conexion, accion, datos) {
  if (!conexion || !conexion.url || !conexion.token) {
    throw new ErrorApi('sin_conexion', 'La app no está conectada a tu Sheets.');
  }
  const control = new AbortController();
  const reloj = setTimeout(() => control.abort(), ESPERA_MAXIMA_MS);
  try {
    let respuesta;
    try {
      respuesta = await transporte()(conexion.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ token: conexion.token, accion: accion, datos: datos || {} }),
        redirect: 'follow',
        cache: 'no-store',
        signal: control.signal,
      });
    } catch (e) {
      if (e.name === 'AbortError') throw new ErrorRed('El servidor tardó demasiado en responder.');
      // El navegador no distingue "sin internet" de "Google rechazó la petición" (CORS).
      throw new ErrorRed(navigator.onLine === false
        ? 'Sin conexión a internet.'
        : 'No se pudo contactar a Google. Si tienes internet y esto se repite, revisa que la URL del Web App sea la correcta y que la implementación siga activa.');
    }
    let json;
    try {
      json = await respuesta.json();
    } catch (e) {
      if (e.name === 'AbortError') throw new ErrorRed('El servidor tardó demasiado en responder.');
      throw new ErrorApi('respuesta_invalida',
        'Google respondió algo inesperado (código ' + respuesta.status + '). Revisa que la implementación siga activa y sea pública.');
    }
    if (!json || json.ok !== true) {
      throw new ErrorApi((json && json.error) || 'error', (json && json.mensaje) || 'Error desconocido del servidor.');
    }
    return json;
  } finally {
    clearTimeout(reloj);
  }
}
