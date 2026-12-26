// Almacenamiento local del dispositivo (localStorage), con prefijo y JSON.
const PREFIJO = 'fin.v1.';

export function leer(clave, defecto) {
  try {
    const v = localStorage.getItem(PREFIJO + clave);
    return v == null ? defecto : JSON.parse(v);
  } catch (e) {
    return defecto;
  }
}

/** Lanza un error si el dispositivo no pudo guardar (por ejemplo, sin espacio). */
export function escribir(clave, valor) {
  localStorage.setItem(PREFIJO + clave, JSON.stringify(valor));
}

export function borrar(clave) {
  localStorage.removeItem(PREFIJO + clave);
}
