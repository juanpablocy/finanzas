"""Servidor local para desarrollo y pruebas, sin caché (siempre sirve la última versión).

Uso (desde la carpeta del proyecto):  python herramientas/servidor-local.py
Luego abre:
  http://127.0.0.1:8765/docs/                    la app
  http://127.0.0.1:8765/pruebas-pwa/             pruebas de la app
  http://127.0.0.1:8765/apps-script/pruebas/     pruebas del backend
"""
import functools
import http.server
import os

PUERTO = 8765
RAIZ = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')


class SinCache(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.js': 'text/javascript',
        '.webmanifest': 'application/manifest+json',
        '.gs': 'text/plain; charset=utf-8',
    }

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


if __name__ == '__main__':
    manejador = functools.partial(SinCache, directory=RAIZ)
    with http.server.ThreadingHTTPServer(('127.0.0.1', PUERTO), manejador) as servidor:
        print(f'Sirviendo en http://127.0.0.1:{PUERTO}/  (Ctrl+C para detener)')
        servidor.serve_forever()
