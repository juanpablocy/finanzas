<#
.SYNOPSIS
  Prueba la API de Finanzas (Web App de Apps Script) de punta a punta.

.DESCRIPTION
  Sin -Limpiar: hace ping, comprueba que un token falso es rechazado, te pide tu token
  (oculto: no se muestra en pantalla ni se guarda) y registra 3 movimientos de prueba,
  verifica que no se dupliquen y lee el mes actual.
  Con -Limpiar: borra esos 3 movimientos de prueba.
  Con -SoloPing: solo las pruebas que no necesitan token.

.EXAMPLE
  .\herramientas\probar-api.ps1 -Url "https://script.google.com/macros/s/XXXX/exec"
.EXAMPLE
  .\herramientas\probar-api.ps1 -Url "https://script.google.com/macros/s/XXXX/exec" -Limpiar
#>
param(
  [Parameter(Mandatory = $true)][string]$Url,
  [switch]$Limpiar,
  [switch]$SoloPing
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$IDS_PRUEBA = @('prueba-api-gasto-01', 'prueba-api-gasto-02', 'prueba-api-ingreso-01')

function Escribir-Ok($texto)    { Write-Host "  [OK]    $texto" -ForegroundColor Green }
function Escribir-Mal($texto)   { Write-Host "  [ERROR] $texto" -ForegroundColor Red }
function Escribir-Paso($texto)  { Write-Host ""; Write-Host $texto -ForegroundColor Cyan }

function Leer-Respuesta($respuesta) {
  $texto = [Text.Encoding]::UTF8.GetString($respuesta.RawContentStream.ToArray())
  try { return $texto | ConvertFrom-Json }
  catch { throw "Google no devolvió JSON. Probablemente la implementación no es pública o la URL es incorrecta. Inicio de la respuesta: $($texto.Substring(0, [Math]::Min(200, $texto.Length)))" }
}

function Invoke-Api($Token, $Accion, $Datos) {
  $cuerpo = @{ token = $Token; accion = $Accion; datos = $Datos } | ConvertTo-Json -Depth 10 -Compress
  $bytes = [Text.Encoding]::UTF8.GetBytes($cuerpo)
  $r = Invoke-WebRequest -Uri $Url -Method Post -Body $bytes -ContentType 'text/plain; charset=utf-8' -UseBasicParsing -MaximumRedirection 5
  return Leer-Respuesta $r
}

function Terminar($codigo) { Write-Host ""; exit $codigo }

if ($Url -notmatch '^https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec$') {
  Escribir-Mal "La URL no tiene la forma esperada: https://script.google.com/macros/s/.../exec"
  Terminar 1
}

# 1) Ping (GET, sin token)
Escribir-Paso "1. Ping (GET, sin token)"
try {
  $ping = Leer-Respuesta (Invoke-WebRequest -Uri ($Url + '?accion=ping') -UseBasicParsing -MaximumRedirection 5)
} catch {
  Escribir-Mal "No pude conectar: $($_.Exception.Message)"
  Terminar 1
}
if ($ping.ok) { Escribir-Ok "API activa (versión $($ping.version)); hoja accesible: $($ping.hojaAccesible); token configurado: $($ping.tokenConfigurado)" }
else { Escribir-Mal "El ping respondió con error '$($ping.error)': $($ping.mensaje)"; Terminar 1 }

# 2) Un token falso debe ser rechazado (prueba el POST sin revelar nada)
Escribir-Paso "2. Token falso (debe ser rechazado)"
$falso = Invoke-Api 'TOKEN-FALSO-0000' 'verificar' @{}
if (-not $falso.ok -and $falso.error -eq 'no_autorizado') { Escribir-Ok "Rechazado correctamente: $($falso.mensaje)" }
else { Escribir-Mal "Respuesta inesperada: $($falso | ConvertTo-Json -Compress)"; Terminar 1 }

if ($SoloPing) { Terminar 0 }

# 3) Token real, pedido de forma oculta
Escribir-Paso "3. Tu token"
$seguro = Read-Host -AsSecureString "  Pega tu token y presiona Enter (no se verá nada mientras lo pegas)"
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)
try { $TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }

$v = Invoke-Api $TOKEN 'verificar' @{}
if ($v.ok) { Escribir-Ok $v.mensaje } else { Escribir-Mal "$($v.error): $($v.mensaje)"; Terminar 1 }

if ($Limpiar) {
  Escribir-Paso "4. Borrando los movimientos de prueba"
  foreach ($id in $IDS_PRUEBA) {
    $b = Invoke-Api $TOKEN 'borrar' @{ id = $id }
    if ($b.ok) { Escribir-Ok "$id -> $($b.estado)" } else { Escribir-Mal "$id -> $($b.error): $($b.mensaje)" }
  }
  Terminar 0
}

# 4) Escribir 3 movimientos de prueba
$hoy = (Get-Date).ToString('yyyy-MM-dd')
Escribir-Paso "4. Registrar 3 movimientos de prueba con fecha $hoy"
$txs = @(
  @{ id = $IDS_PRUEBA[0]; fecha = $hoy; tipo = 'Gasto'; categoria = 'Comida'; contexto = 'Prueba de API: café con ñ y tildes'; monto = 12.5 },
  @{ id = $IDS_PRUEBA[1]; fecha = $hoy; tipo = 'Gasto'; categoria = 'Transporte'; contexto = '=1+1 (prueba de seguridad: debe verse como texto)'; monto = 3.5 },
  @{ id = $IDS_PRUEBA[2]; fecha = $hoy; tipo = 'Ingreso'; categoria = 'Otros ingresos'; contexto = 'Prueba de API'; monto = 100 }
)
$a = Invoke-Api $TOKEN 'agregar' @{ txs = $txs }
if (-not $a.ok) { Escribir-Mal "$($a.error): $($a.mensaje)"; Terminar 1 }
foreach ($r in $a.resultados) {
  if ($r.estado -eq 'error') { Escribir-Mal "$($r.id) -> $($r.mensaje)" } else { Escribir-Ok "$($r.id) -> $($r.estado)" }
}

# 5) Reenviar el mismo gasto: no debe duplicarse
Escribir-Paso "5. Reenviar el mismo gasto (no debe duplicarse)"
$d = Invoke-Api $TOKEN 'agregar' @{ txs = @($txs[0]) }
if ($d.ok -and $d.resultados[0].estado -eq 'duplicado') { Escribir-Ok "Ignorado como duplicado" }
else { Escribir-Mal "Respuesta inesperada: $($d | ConvertTo-Json -Compress -Depth 5)" }

# 6) Leer el mes y el dashboard
Escribir-Paso "6. Leer el mes actual"
$ahora = Get-Date
$l = Invoke-Api $TOKEN 'listarMes' @{ anio = $ahora.Year; mes = $ahora.Month }
if ($l.ok) {
  $encontrados = @($l.transacciones | Where-Object { $IDS_PRUEBA -contains $_.id }).Count
  Escribir-Ok "El mes tiene $(@($l.transacciones).Count) movimientos; $encontrados de 3 son de esta prueba"
  $txt = ($l.transacciones | Where-Object { $_.id -eq $IDS_PRUEBA[0] }).contexto
  Escribir-Ok "Texto leído de vuelta: '$txt'"
} else { Escribir-Mal "$($l.error): $($l.mensaje)" }

$db = Invoke-Api $TOKEN 'dashboard' @{ anio = $ahora.Year; mes = $ahora.Month }
if ($db.ok) { Escribir-Ok ("Dashboard: ingresos S/ {0:N2} · gastos S/ {1:N2} · disponible S/ {2:N2}" -f $db.resumen.ingresos, $db.resumen.gastos, $db.resumen.disponible) }
else { Escribir-Mal "$($db.error): $($db.mensaje)" }

Write-Host ""
Write-Host "Listo. Los 3 movimientos de prueba quedaron en tu Sheets para revisarlos." -ForegroundColor Cyan
Write-Host "Cuando terminemos de revisar, bórralos con el mismo comando agregando -Limpiar" -ForegroundColor Cyan
Terminar 0
