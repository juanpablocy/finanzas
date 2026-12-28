# Finanzas personales

App web instalable (PWA) para registrar gastos e ingresos desde el iPhone y ver un
dashboard. Los datos viven en un Google Sheets propio; un proyecto de Google Apps Script
hace de API.

- **App:** https://juanpablocy.github.io/finanzas/
- **Código:** https://github.com/juanpablocy/finanzas (público: no contiene URL del Web App, token ni datos)

```
iPhone (PWA)  ──fetch POST text/plain──▶  Apps Script (Web App)  ──▶  Google Sheets
   cola local offline                      valida token + IDs           Transacciones = fuente de verdad
```

## Estado

| Fase | Contenido | Estado |
|---|---|---|
| 1 | Sheets + API en Apps Script | ✅ Completada (probada contra el Sheets real) |
| 2 | PWA: registrar gasto/ingreso, publicada e instalada | ✅ Completada (confirmada en el iPhone, incluido el modo avión) |
| 3 | Resumen: disponible, ranking por categoría y tendencia del año | ✅ Completada |
| 4 | Editar/borrar, distribución, recurrentes, offline completo | Lista; falta probarla en el iPhone y activar el trigger |

## Estructura

```
apps-script/Code.gs          Backend completo (se pega en el editor de Apps Script)
apps-script/pruebas/         Pruebas automáticas del backend con un simulador (no tocan tu Sheets)
herramientas/probar-api.ps1  Prueba la API real de punta a punta (te pide el token oculto)
herramientas/servidor-local.py  Servidor local sin caché para desarrollo y pruebas
herramientas/generar-iconos.py  Regenera los íconos PNG (sin librerías externas)
docs/                        La PWA (GitHub Pages publica esta carpeta)
  index.html · css/app.css · js/*.js · sw.js · manifest.webmanifest · icons/
pruebas-pwa/                 Pruebas de punta a punta de la PWA contra el backend simulado
```

## La app (PWA)

- HTML, CSS y JavaScript sin frameworks ni compilación (módulos ES nativos).
- **Registrar:** monto con teclado propio → categoría → Guardar. Fecha (hoy por defecto) y contexto opcionales.
- **Resumen:** Disponible, Recibido y Gastado del mes; ranking por categoría; ingresos y gastos de los 12 meses
  (gráfico y tabla). El mes se cambia con las flechas o tocándolo en el gráfico. Antes de pedir los totales se envía
  lo pendiente. Guarda en el dispositivo una copia de los últimos 24 meses vistos, para mostrarla al instante y sin internet.
- **Movimientos:** lista del mes por día. Tocar uno lo abre en la pantalla de registro para corregirlo o borrarlo.
- **Distribución:** cuánto gastar, ahorrar e invertir en el mes (Resumen → Distribución del mes). Ahorrar e invertir se descuentan de Disponible.
- **Recurrentes:** Ajustes → Gastos recurrentes. La app solo edita la tabla de Config; quien los registra es el
  trigger diario de Apps Script (se activa una vez, ver Mantenimiento).
- **Conectar:** se pega la URL del Web App y el token (en cualquier orden, en un solo texto). Se guardan
  solo en el dispositivo (`localStorage`), nunca en el código.
- **Cola local:** todo (movimientos nuevos, ediciones, borrados, distribución y recurrentes) se guarda primero en el dispositivo y luego se envía. Si no hay internet,
  queda pendiente y se envía al abrir la app o cuando vuelve la conexión (iOS no permite enviar en segundo plano).
  Los rechazados por el servidor (por ejemplo, una categoría que ya no existe) se apartan en Ajustes para corregir, reintentar o descartar.
- **Service worker:** guarda la app en el dispositivo para que abra sin internet. Las llamadas a la API nunca pasan por él.
- **Diseño:** estilo "libro de cuentas": papel y tinta, líneas finas, números en serif, sin sombras.
  Modo oscuro automático. Gasto en bermellón, ingreso en verde. Los colores del gráfico (`--serie-*` en `app.css`)
  se verificaron con un simulador de daltonismo; si los cambias, vuelve a comprobarlos.

## Datos en Google Sheets

| Hoja | Qué contiene | ¿Quién escribe? |
|---|---|---|
| Transacciones | ID, Fecha, Tipo, Categoría, Contexto, Monto, Origen, Creado | La app (y el trigger de recurrentes) |
| Config | Año (B1), categorías (A5↓), fuentes (C5↓), recurrentes (E:J), distribución (L:P) | Tú (año, categorías, fuentes) y la app (recurrentes, distribución) |
| Enero … Diciembre | Balance, distribución, ingresos por fuente, gasto por categoría, listas del mes | Nadie: son fórmulas. `setup()` las regenera |
| Resumen | 12 meses + indicadores del año | Nadie: son fórmulas |

**Definiciones**
- Balance = Ingresos − Gastos
- Libre / Disponible = Ingresos − Gastos − Ahorrar − Invertir
- Ahorrado / Invertido del año = suma de lo definido en la distribución de cada mes
- Tasa de ahorro = (Ahorrado + Invertido) ÷ Ingresos

## API (Web App)

- `GET ?accion=ping` → diagnóstico sin token: `{ ok, version, hojaAccesible, tokenConfigurado }`.
- `POST` con `Content-Type: text/plain` y cuerpo `{"token": "...", "accion": "...", "datos": {...}}`.
  Así el navegador no hace *preflight* de CORS. `fetch` sigue solo la redirección de Google.

| Acción | Datos | Respuesta |
|---|---|---|
| `verificar` | — | `{ ok }` si el token es correcto |
| `agregar` | `{ txs: [tx…] }` (máx. 200) | `resultados[]` con `estado`: `creado` · `duplicado` · `error` |
| `editar` | `{ tx }` | `estado: editado` o error `no_encontrado` |
| `borrar` | `{ id }` | `estado: borrado` o `no_existia` |
| `listarMes` | `{ anio, mes }` | `transacciones[]` (más reciente primero) |
| `dashboard` | `{ anio, mes }` | `resumen`, `ranking[]`, `serie[12]` |
| `getConfig` | — | año, categorías, fuentes, recurrentes, distribución |
| `setDistribucion` | `{ anio, mes, gastar, ahorrar, invertir }` | crea o reemplaza ese mes |
| `setRecurrentes` | `{ recurrentes: [{ id?, nombre, monto, categoria, dia, activo }] }` | reemplaza la tabla |

`tx = { id, fecha: "AAAA-MM-DD", tipo: "Gasto"|"Ingreso", categoria, contexto, monto, origen? }`

Errores: `{ ok: false, error: "codigo", mensaje: "explicación en español" }`.
Apps Script siempre responde HTTP 200, así que la app revisa `ok`.

**Seguridad**
- Toda acción POST exige el token, que está guardado en las Propiedades del script (nunca en el código).
- El token no va en la URL, solo en el cuerpo.
- Los textos que empiezan con `=`, `+`, `-` o `@` se guardan como texto, nunca como fórmula.
- **Idempotencia:** un ID ya registrado se ignora (`duplicado`). Por eso la cola offline puede reintentar sin miedo.

## Mantenimiento

### Actualizar el backend (cada vez que cambie `Code.gs`)
1. Copia el contenido de `apps-script/Code.gs`.
2. En el editor de Apps Script, abre `Código.gs`, selecciona todo (Ctrl+A) y pega (Ctrl+V). Guarda (Ctrl+S).
3. Si cambió la estructura de hojas, ejecuta `setup()`. Nunca borra Transacciones.
4. **Implementar → Gestionar implementaciones → ✏️ (Editar) → Versión: "Nueva versión" → Implementar.**
   Así la URL se mantiene. *No* uses "Nueva implementación", porque crea otra URL.

### Activar los gastos recurrentes (una sola vez)
1. En el editor de Apps Script, elige la función `instalarTrigger` y toca **Ejecutar**.
2. El "Registro de ejecución" debe decir "Listo: procesarRecurrentes() correrá todos los días entre las 6 y 7 a. m.".
3. En el menú izquierdo, **Activadores** (ícono de reloj) debe mostrar uno solo, de `procesarRecurrentes`.

Para no esperar a la mañana siguiente, ejecuta `procesarRecurrentes` a mano: nunca duplica.
Si un recurrente falla (por ejemplo, su categoría ya no existe), Google envía un correo de aviso.

### Instalar en el iPhone
1. Abre https://juanpablocy.github.io/finanzas/ en **Safari**.
2. Toca **Compartir** (cuadrado con flecha; en iOS recientes puede estar dentro del menú ··· ) →
   **Agregar a inicio** (o "Añadir a pantalla de inicio") → **Agregar**.
3. Abre la app **desde el ícono** (no desde Safari: la app instalada tiene su propio almacenamiento)
   y pega la URL del Web App y el token en la pantalla Conectar.

Para pasar los datos al iPhone sin escribir la URL a mano: envíate **solo la URL** (por correo o chat a ti
mismo) y escribe el token a mano (20 caracteres sin letras confusas). Si te envías también el token,
borra ese mensaje después.

### Publicar un cambio de la app
1. **Sube `VERSION` en `docs/sw.js`** (por ejemplo, de 4.0.0 a 4.0.1). Si no lo haces, los iPhone siguen usando la versión guardada.
2. Haz el commit y `git push`. GitHub Pages publica en uno o dos minutos.
3. En el iPhone, cierra la app por completo y ábrela. La versión nueva se descarga en esa apertura y se usa
   desde la siguiente. En Ajustes → Versión se ve cuál tienes.

### Cambiar de año
Edita `Config!B1`. Todas las hojas de mes y Resumen se recalculan. Transacciones guarda todos los años.

### Agregar una categoría o fuente
Escríbela debajo de la lista en Config (columna A o C). Aparece en las hojas de mes y la API la acepta.
Si renombras una categoría, los movimientos antiguos conservan el nombre anterior.

### Token
- Ver el token: ejecuta `mostrarToken()` en el editor y mira el "Registro de ejecución".
- Cambiarlo (por ejemplo, si alguien lo vio): ejecuta `regenerarToken()` y vuelve a ingresarlo en la app.

### Pruebas
- **Servidor local** (sin caché, así siempre ves la última versión):
  ```powershell
  python herramientas/servidor-local.py
  ```
  - Backend con simulador: `http://127.0.0.1:8765/apps-script/pruebas/` → "29 de 29 pruebas OK"
  - App de punta a punta: `http://127.0.0.1:8765/pruebas-pwa/` → "42 de 42 pruebas OK"
  - Ver la app conectada al backend simulado: `http://127.0.0.1:8765/pruebas-pwa/?ver=1`
    (con `?ver=1&datos=1` aparece un año de movimientos inventados)
- **API real** (desde la carpeta del proyecto):
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\herramientas\probar-api.ps1 -Url "https://script.google.com/macros/s/…/exec"
  ```
  Agrega `-Limpiar` para borrar los 3 movimientos de prueba.

### Problemas conocidos
- La configuración regional queda en "México" (`es_MX`): Google Sheets no ofrece Perú. No cambia nada:
  los montos se ven como `S/ 1,234.50`.
- `setup()` solo borra hojas sobrantes si están totalmente vacías. Si queda una "Hoja 1", bórrala a mano.
- **"Service Spreadsheets failed while accessing document"** o fallos al autorizar: suele pasar con
  varias cuentas de Google abiertas en el mismo navegador. Haz los pasos de Apps Script en una
  ventana de incógnito con una sola cuenta. Después del cambio, vuelve a implementar con "Nueva versión".
- Apps Script tarda entre 1 y 3 segundos por petición (a veces más si llevaba rato sin usarse).
- El trigger de recurrentes corre una vez al día entre 6 y 7 a. m. (hora de Lima). El día 31 en un mes
  corto se registra el último día del mes. Si borras a mano un recurrente ya registrado, no vuelve a crearse ese mes.
