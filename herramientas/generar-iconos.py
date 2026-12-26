"""Genera los íconos PNG de la app sin librerías externas.

Diseño: fondo tinta con tres barras horizontales decrecientes (como el ranking de
gastos); la más corta en el color de acento.

Uso (desde la carpeta del proyecto):  python herramientas/generar-iconos.py
"""
import os
import struct
import zlib

TINTA = (25, 23, 20)
PAPEL = (243, 240, 232)
ACENTO = (224, 85, 45)

# Rectángulos en una cuadrícula de 1024 x 1024: (x0, y0, x1, y1, color)
BARRAS = [
    (262, 330, 762, 390, PAPEL),
    (262, 482, 662, 542, PAPEL),
    (262, 634, 542, 694, ACENTO),
]

SALIDAS = {
    'apple-touch-icon.png': 180,
    'icon-192.png': 192,
    'icon-512.png': 512,
    'icon-maskable-512.png': 512,
}

SUBMUESTRAS = 4  # suavizado de bordes


def color_en(x, y):
    for x0, y0, x1, y1, color in BARRAS:
        if x0 <= x < x1 and y0 <= y < y1:
            return color
    return TINTA


def dibujar(tam):
    filas = []
    escala = 1024 / tam
    n = SUBMUESTRAS
    for py in range(tam):
        fila = bytearray([0])  # filtro PNG "ninguno"
        for px in range(tam):
            r = g = b = 0
            for sy in range(n):
                for sx in range(n):
                    c = color_en((px + (sx + 0.5) / n) * escala, (py + (sy + 0.5) / n) * escala)
                    r += c[0]
                    g += c[1]
                    b += c[2]
            total = n * n
            fila += bytes((round(r / total), round(g / total), round(b / total)))
        filas.append(bytes(fila))
    return b''.join(filas)


def png(tam, datos):
    def bloque(tipo, contenido):
        return struct.pack('>I', len(contenido)) + tipo + contenido + struct.pack('>I', zlib.crc32(tipo + contenido) & 0xFFFFFFFF)
    cabecera = struct.pack('>IIBBBBB', tam, tam, 8, 2, 0, 0, 0)  # RGB, 8 bits
    return b'\x89PNG\r\n\x1a\n' + bloque(b'IHDR', cabecera) + bloque(b'IDAT', zlib.compress(datos, 9)) + bloque(b'IEND', b'')


def main():
    destino = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs', 'icons')
    os.makedirs(destino, exist_ok=True)
    cache = {}
    for nombre, tam in SALIDAS.items():
        if tam not in cache:
            cache[tam] = png(tam, dibujar(tam))
        with open(os.path.join(destino, nombre), 'wb') as f:
            f.write(cache[tam])
        print(f'{nombre}: {tam}x{tam}, {len(cache[tam])} bytes')


if __name__ == '__main__':
    main()
