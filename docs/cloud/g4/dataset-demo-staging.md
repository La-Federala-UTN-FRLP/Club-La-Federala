# Dataset de demostración y QA para staging

**Estado:** implementado y validado en local, sobre PostgreSQL 17 descartable con las migraciones del repositorio. **No se ejecutó contra staging.** Los comandos remotos de este documento los ejecuta el coordinador después de revisar y aprobar el cambio. Desde el 29/11/2026 la API de staging tiene acceso público persistente ([detalle](#acceso-público-a-la-api-de-staging)).

Código: [`Backend/src/scripts/staging-seed/`](../../../Backend/src/scripts/staging-seed/). Tests: [`Backend/tests/unit/scripts/`](../../../Backend/tests/unit/scripts/).

## Qué carga

Simula varios meses de operación comercial con datos ficticios. Las fechas se calculan desde el día de ejecución: lo vigente queda vigente y lo histórico queda en el pasado.

| Entidad | Cantidad | Detalle |
|---|---|---|
| Usuarios | 7 nuevos + el administrador existente | `demo.*@example.com`: 1 ADMINISTRADOR, 2 GESTOR, 1 TECNICO, 3 INMOBILIARIA |
| Inmobiliarias | 3 | Pampa Propiedades, Lobos Campo e Inversiones, Horizonte Verde (razón social con sufijo `(DEMO)`) |
| Personas | 84 | Clientes del Club y de cada inmobiliaria, 3 personas jurídicas, 20 miembros de grupos familiares y 2 bajas. Identificador tipo OTRO `DEMO-…` |
| Lotes | 309 | Todos los lotes del mapa salvo los preexistentes y `Lote24-12` (ver [Mapa](#mapa)) |
| Ventas | 20 | 5 escrituradas, 9 con boleto (3 con escritura pendiente), 4 iniciadas, 2 canceladas |
| Reservas | 25 | 6 consumidas por ventas, 5 activas, 2 en contraoferta, 2 aceptadas, 4 expiradas, 3 canceladas, 3 rechazadas (41 ofertas) |
| Prioridades | 15 | 4 activas de inmobiliarias, 2 activas del Club, 3 finalizadas, 4 expiradas, 2 canceladas |
| Promociones | 8 | 3 vigentes y 5 finalizadas |
| Planes de pago | 17 | Contado, anticipo + cuotas y cuotas fijas, en USD |
| Cuotas / pagos | 109 / 61 | Pagas, parciales, pendientes y 4 vencidas en 3 ventas |
| Alquileres | 8 | 3 activos y 5 finalizados, sobre lotes escriturados |
| Documentos | 30 | 10 boletos, 5 escrituras, 6 planos, 6 imágenes y 3 otros. PDF y PNG con la leyenda FICTICIO |

Escenarios cubiertos (A–P del pedido):

- venta escriturada y paga;
- venta financiada con cuotas pagas, parciales, pendientes y vencidas;
- escritura pendiente (una con plazo vencido);
- reservas activas, en contraoferta con historial, consumidas por ventas e históricas;
- prioridades de inmobiliarias y del Club, activas e históricas;
- promociones vigentes y finalizadas;
- obras en construcción con plano pendiente o rechazado;
- viviendas construidas con planos aprobados;
- alquileres activos e históricos;
- grupos familiares;
- tres carteras de inmobiliaria separadas, para QA de aislamiento.

## Reglas y mecanismos

- **Servicios reutilizados:** los planes de pago y los pagos se crean con `pago.service`. Así cuotas, saldos y estado de cobro se calculan con el código de la aplicación, y cada payload se valida con los schemas de la API.
- **Prisma directo, con justificación:**
  - reservas, prioridades, promociones y ventas se escriben con Prisma, replicando los efectos transaccionales de cada servicio;
  - motivo: esos servicios usan "ahora" (por ejemplo, `createPrioridad` exige una fecha de fin futura) y no permiten registrar estados históricos;
  - después de cargar, `verify` comprueba las reglas con las funciones del dominio.
- **Documentos:** se cargan por la API (`POST /api/files`), igual que desde la aplicación, y se verifican con su URL firmada. Así la metadata no puede apuntar a un objeto inexistente.
- **Marcadores demo:** toda fila creada tiene uno (correo, sufijo, prefijo `DEMO-`, `[DEMO]` o `DEMO_`). La preservación de datos existentes y la limpieza dependen de esos marcadores.
- **Preservación de datos existentes:**
  - nunca modifica filas sin marcador;
  - un `mapId` ocupado por un lote que no es demo se saltea, y ese lote no se usa en escenarios;
  - el administrador existente no se toca.
- **Idempotencia y reanudación:**
  - cada paso busca su clave natural antes de crear;
  - las ventas se crean en una transacción junto con su reserva;
  - los pagos se identifican por la referencia `DEMO-PAG-…`;
  - si una ejecución se corta, la siguiente completa solo lo que falta.
- **Guardas de destino:**
  - local: base en `localhost`, cuyo nombre debe coincidir con `--expect-db`;
  - staging: solo dentro de una ejecución del Job `federala-staging-expirations` del proyecto `la-federala-staging-utn`. El proyecto se verifica en el metadata server, y cualquier otro proyecto se rechaza.
- **Plan antes del apply:** el `apply` exige el hash del `plan` revisado. Si la base cambió entre el plan y el apply, se rechaza.
- **Credenciales:**
  - las contraseñas se generan durante el seed y salen en un sobre cifrado (RSA-OAEP-SHA256 + AES-256-GCM) con la clave pública del coordinador;
  - en los logs solo queda el sobre;
  - la clave privada nunca sale del equipo del coordinador.

## Mapa

La fuente canónica es `frontend/src/assets/Mapa La Federala - Interactivo.svg`, con 311 ids `Lote{n}-{fracción}` en las fracciones 3, 4, 6, 7, 8, 11, 14 y 15.

- [`mapa-lotes.ts`](../../../Backend/src/scripts/staging-seed/mapa-lotes.ts) se generó desde ese SVG, y un test verifica que coincidan.
- No se modifican la geometría ni los assets.
- **`Lote24-12` está excluido:**
  - está dentro del grupo "Fraccion 4", no existe un grupo "Fraccion 12" y tampoco existe `Lote24-4`;
  - probablemente sea un error de tipeo del SVG;
  - corregirlo es una decisión pendiente.
- Las medidas (frente, fondo, superficie) y los precios de lista son de demostración: el mapa no las define.
- No se crean ubicaciones de calle, porque no hay una fuente que asocie calle y número a cada lote.

## Acceso público a la API de staging

**Decisión del coordinador (29/11/2026):** el acceso HTTP público a `federala-staging-api` queda habilitado de forma **persistente**, con el Invoker IAM Check de Cloud Run deshabilitado (`gcloud run services update federala-staging-api --no-invoker-iam-check`). No es una ventana temporal: no hay cierre programado.

- **Motivo:** los usuarios se autentican con el JWT de la aplicación, no con identidades de Google. Con el IAM Check activo, el navegador recibía 403 de Google y el frontend mostraba `Failed to fetch`.
- **Se mantiene:** JWT, RBAC, rate limiting del login, CORS restringido a `https://la-federala-staging-utn.web.app` y el resto de las protecciones de la aplicación. No se agregaron bindings `allUsers`. Cloud SQL sigue privado y el bucket sigue privado (URLs firmadas).
- **Deuda técnica de seguridad:** el rate limiter del login funciona en modo `legacy` (`LOGIN_CLIENT_IP_MODE=legacy`, `LOGIN_OBSERVATION_ENABLED=off`). Detrás de Cloud Run puede compartir la cuota de intentos entre clientes. Diez intentos fallidos desde cualquier origen pueden bloquear el login de todos durante 15 minutos (por instancia). Es aceptable para staging con datos ficticios. No es apto para producción ni para exposición pública sostenida de datos reales.
- **Cambio de D4.2 (al desplegarse):** las sesiones opacas en cookie reemplazan al JWT, el navegador llega a la API a través de Hosting (`/api`) y el límite por origen deja de aplicarse en Cloud Run en modo `legacy`, así que los fallos de una persona ya no bloquean a las demás. Actúan el límite por cuenta y el general, también en memoria. Siguen pendientes la IP real del cliente y los contadores compartidos: [límites del login](../../architecture/identidad-y-acceso.md#límites-del-login).
- **El CD lo preserva:** el IAM Check es una anotación del servicio (`run.googleapis.com/invoker-iam-disabled`), no de la revisión. El Staging CD solo cambia la imagen, `GOOGLE_CLOUD_PROJECT` y el tráfico (`gcloud run deploy --no-traffic` y `update-traffic`), sin flags de IAM, así que la hereda. El smoke del CD sigue esperando `/health` 200 y `/api/lotes` 401 de la aplicación, que es lo que responde el servicio abierto.

Comprobación después de cada CD:

```powershell
$P = 'la-federala-staging-utn'; $R = 'southamerica-east1'
$U = 'https://federala-staging-api-28822223940.southamerica-east1.run.app'
(gcloud run services describe federala-staging-api --project=$P --region=$R --format="json(metadata.annotations)" | Out-String | ConvertFrom-Json).metadata.annotations.'run.googleapis.com/invoker-iam-disabled'
# Esperado: true
curl.exe -s -o NUL -w "%{http_code}`n" "$U/health"        # Esperado: 200
curl.exe -s "$U/api/lotes"                                 # Esperado: {"success":false,"code":"UNAUTHORIZED",...}
curl.exe -s -o NUL -D - -X OPTIONS -H "Origin: https://la-federala-staging-utn.web.app" -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: content-type,x-csrf-protection" "$U/api/auth/login"
# Esperado: 204 con Access-Control-Allow-Origin: https://la-federala-staging-utn.web.app
```

Cierre de emergencia (solo ante incidente: acceso a datos sin sesión, origen ajeno aceptado, 5xx sostenidos, costo anómalo o datos reales en staging):

```powershell
gcloud run services update federala-staging-api --project=la-federala-staging-utn --region=southamerica-east1 --invoker-iam-check --quiet
```

No hace falta mover el tráfico: la revisión que sirve es la del último CD.

## Procedimiento en staging (requiere aprobación)

El acceso a Cloud SQL privado se hace con una **ejecución del Job existente con argumentos sobreescritos**. Esa ejecución usa la imagen, la red, la identidad y el secreto de base del Job. No requiere recursos nuevos, cambios de IAM ni IP pública.

Contrato verificado con la ayuda de gcloud 582.0.0 (`gcloud run jobs execute --help`):

- `--args` y `--update-env-vars` crean **una ejecución** con esos valores, sin modificar el Job;
- `--update-env-vars` se combina con las variables existentes;
- `--wait` espera a que termine la ejecución.

`--args` reemplaza solo los argumentos, no el comando. Por eso el paso 1 comprueba que el Job tenga `command=node` y `args=dist/jobs/runExpirations.js`.

Requisitos:

- El cambio está integrado en `main` y el Staging CD lo desplegó: la imagen runtime incluye `dist/scripts/staging-seed`.
- El Job corre por Cloud Scheduler (`federala-staging-expirations-daily`) a las **09:00 (America/Argentina/Buenos_Aires)**. No ejecutar entre las 08:30 y las 09:30: la función `Invoke-Seed` lo rechaza.
- `plan` y `apply` se ejecutan el mismo día: el hash del plan incluye la fecha de referencia.
- PowerShell 5.1, gcloud autenticado como coordinador, GitHub CLI, y `npm ci` ejecutado en `Backend` (para `keygen`, `open` y documentos).
- El coordinador ejecuta todos los comandos. La clave privada y las credenciales no salen de su equipo.

### 0. Sesión

Desde la raíz del repositorio local, en `main` actualizado. Las funciones solo leen o ejecutan el Job con overrides; no cambian su configuración.

```powershell
git checkout main; git pull --ff-only
$P = 'la-federala-staging-utn'; $R = 'southamerica-east1'; $J = 'federala-staging-expirations'
$SVC = 'federala-staging-api'; $SQL = 'federala-staging-db'
$API = 'https://federala-staging-api-28822223940.southamerica-east1.run.app/api'
$EVID = "$HOME\federala-seed"; New-Item -ItemType Directory -Force $EVID | Out-Null
$PRIV = "$EVID\clave-seed-$(Get-Date -Format yyyyMMdd-HHmm).pem"
$UTF8 = New-Object System.Text.UTF8Encoding $false
cd Backend

function Invoke-Seed {
    param([Parameter(Mandatory)][string[]]$SeedArgs, [string]$EnvVars, [string]$Timeout)
    $ar = (Get-Date).ToUniversalTime().AddHours(-3)
    if (($ar.Hour -eq 8 -and $ar.Minute -ge 30) -or ($ar.Hour -eq 9 -and $ar.Minute -lt 30)) { throw 'Ventana de la corrida programada (09:00 ART): esperar a las 09:30.' }
    $enCurso = @((gcloud run jobs executions list --job=$J --project=$P --region=$R --limit=20 --format=json | Out-String | ConvertFrom-Json) | Where-Object { -not $_.status.completionTime })
    if ($enCurso.Count -gt 0) { throw "El Job tiene $($enCurso.Count) ejecución(es) en curso: esperar." }
    $cmd = @('dist/scripts/staging-seed/cli.js') + $SeedArgs
    $a = @('run', 'jobs', 'execute', $J, "--project=$P", "--region=$R", '--wait', ('--args=' + ($cmd -join ',')))
    if ($EnvVars) { $a += "--update-env-vars=$EnvVars" }
    if ($Timeout) { $a += "--task-timeout=$Timeout" }
    $desde = (Get-Date).ToUniversalTime().AddSeconds(-30)
    & gcloud @a
    $rc = $LASTEXITCODE
    $nuevas = @((gcloud run jobs executions list --job=$J --project=$P --region=$R --limit=10 --format=json | Out-String | ConvertFrom-Json) |
        Where-Object { ([datetime]$_.metadata.creationTimestamp).ToUniversalTime() -ge $desde })
    $mias = @($nuevas | Where-Object { (@(@($_.spec.template.spec.containers)[0].args) -join ' ') -ceq ($cmd -join ' ') })
    if ($mias.Count -eq 1) { $global:EXEC = $mias[0].metadata.name }
    elseif ($mias.Count -eq 0 -and $nuevas.Count -eq 1) { $global:EXEC = $nuevas[0].metadata.name; Write-Warning 'La ejecución no expone sus argumentos: se identificó por ser la única creada en este intervalo.' }
    else { throw "No se pudo identificar la ejecución: $($nuevas.Count) nueva(s), $($mias.Count) con estos argumentos. Revisar con: gcloud run jobs executions list --job=$J --project=$P --region=$R" }
    Write-Host "Ejecución: $global:EXEC (gcloud terminó con código $rc)"
}

function Get-SeedLog([Parameter(Mandatory)][string]$Evento, [string]$Exec = $global:EXEC) {
    $f = "resource.type=`"cloud_run_job`" AND resource.labels.job_name=`"$J`" AND labels.`"run.googleapis.com/execution_name`"=`"$Exec`" AND jsonPayload.seed=`"staging-seed`" AND jsonPayload.event=`"$Evento`""
    if ($PSVersionTable.PSVersion.Major -lt 7) { $f = $f -replace '"', '\"' }   # PowerShell 5.1 no escapa comillas hacia gcloud
    for ($i = 0; $i -lt 6; $i++) {
        $r = @((gcloud logging read $f --project=$P --freshness=2d --order=asc --format=json | Out-String | ConvertFrom-Json) | Where-Object { $_ })
        if ($r.Count -gt 0) { return $r }
        Start-Sleep -Seconds 10   # los logs pueden demorar unos segundos
    }
    throw "Sin línea '$Evento' en la ejecución $Exec. Si terminó con error: Get-SeedLog error"
}
function Save-Evid($obj, [string]$nombre) { [IO.File]::WriteAllText("$EVID\$nombre", ($obj | ConvertTo-Json -Depth 30), $UTF8) }
```

### 1. Despliegue vigente y Job

```powershell
$SHA = git rev-parse origin/main
gh run list --repo La-Federala-UTN-FRLP/Club-La-Federala --workflow=staging-cd.yml --branch=main --limit=5 --json headSha,conclusion,displayTitle,createdAt
# Esperado: un "Staging CD (deploy) <SHA>" con conclusion "success" y headSha igual a $SHA
$IMG_API = gcloud run services describe $SVC --project=$P --region=$R --format="value(spec.template.spec.containers[0].image)"
$IMG_JOB = gcloud run jobs describe $J --project=$P --region=$R --format="value(spec.template.spec.template.spec.containers[0].image)"
if ($IMG_API -ne $IMG_JOB) { throw 'El Job no usa la imagen de la API: el CD no terminó.' }
gcloud run jobs describe $J --project=$P --region=$R --format="value(spec.template.spec.template.spec.containers[0].command,spec.template.spec.template.spec.containers[0].args)"
# Esperado: node    dist/jobs/runExpirations.js
# Si command incluye dist/jobs/runExpirations.js, NO seguir: --args no reemplazaría el comando y se ejecutarían vencimientos.
```

### 2. Inventario (solo lectura): base, administrador preexistente y conteos

```powershell
Invoke-Seed @('inventory', '--target=staging')
$INV = (Get-SeedLog 'inventory')[0].jsonPayload; Save-Evid $INV "inventario-antes-$EXEC.json"
$DB = $INV.base; $DB                                   # Esperado: federala_staging
$INV.usuarios.administradores | Format-Table           # administrador preexistente (correo enmascarado); demo = False
$INV.conteos | Format-List                             # conteos previos por entidad
$INV.lotes | Select-Object total, conMapId, demo, mapIdsDelMapaSinLote | Format-List
$INV.demo | Format-List                                # Esperado en la primera carga: todo 0
```

El seed no toca al administrador preexistente ni a filas sin marcador demo. Si `demo` no es 0, ya hubo una carga: seguir igual (el plan va a mostrar "existe") y no repetir `apply` sin revisar el plan.

### 3. Backup ON_DEMAND previo

```powershell
$DESC = "pre-seed-demo-g4-$(Get-Date -Format yyyyMMdd-HHmm)"
gcloud sql backups create --instance=$SQL --project=$P --description=$DESC
$BK = @((gcloud sql backups list --instance=$SQL --project=$P --limit=10 --format=json | Out-String | ConvertFrom-Json) | Where-Object { $_.description -eq $DESC })
$BK | Select-Object id, type, status, windowStartTime, description | Format-List
if ($BK.Count -ne 1 -or $BK[0].status -ne 'SUCCESSFUL' -or $BK[0].type -ne 'ON_DEMAND') { throw 'Backup no verificado: no ejecutar apply.' }
$BACKUP_ID = $BK[0].id
```

Sin `SUCCESSFUL` no se sigue. La restauración está en [`../g5/recuperacion.md`](../g5/recuperacion.md).

### 4. Par de claves del sobre de credenciales

```powershell
$KG = npm run --silent seed:staging -- keygen --out="$PRIV" | Out-String | ConvertFrom-Json
$PUB = $KG.publica; "clave privada: $($KG.privada) | clave pública: $($PUB.Length) caracteres"
```

La clave privada queda en `$EVID`, fuera del repositorio (el CLI rechaza rutas dentro del repo). La pública viaja como variable de entorno **solo** en la ejecución del `apply`.

### 5. Plan (sin escrituras) y hash

```powershell
Invoke-Seed @('plan', '--target=staging', "--expect-db=$DB")
$PLAN = (Get-SeedLog 'plan')[0].jsonPayload; Save-Evid $PLAN "plan-$EXEC.json"
$PLAN.resumen | ConvertTo-Json -Depth 5
$PLAN.conflictos.Count                                  # Esperado: 0
$HASH = $PLAN.hash; $HASH
```

En la primera carga, cada fase debe mostrar `crear` y, en `lotes`, `existe` solo para los preexistentes. Con conflictos, `apply` no escribe nada: revisarlos antes de seguir.

### 6. Apply (con verify al final)

```powershell
Invoke-Seed @('apply', '--target=staging', "--expect-db=$DB", "--confirm=$HASH") -EnvVars "SEED_CREDENTIALS_PUBLIC_KEY=$PUB" -Timeout '900s'
$EXEC_APPLY = $EXEC
$FIN = (Get-SeedLog 'apply-fin')[0].jsonPayload; Save-Evid $FIN "apply-fin-$EXEC_APPLY.json"
$FIN.ok; $FIN.fallas; $FIN.metricas | ConvertTo-Json -Depth 5        # Esperado: True, sin fallas
```

Si `Get-SeedLog 'apply-fin'` falla, ver `Get-SeedLog error`. El apply es reanudable: con el sobre ya recuperado (paso 7), volver a ejecutar `plan` y `apply` completa solo lo que falta, sin sobre nuevo.

### 7. Recuperar las credenciales en privado

```powershell
$ENV_LOG = @(Get-SeedLog 'credentials-envelope' -Exec $EXEC_APPLY)
if ($ENV_LOG.Count -ne 1) { throw "Se esperaba 1 sobre y hay $($ENV_LOG.Count)." }
$SOBRE_FILE = "$EVID\sobre-$EXEC_APPLY.txt"
[IO.File]::WriteAllText($SOBRE_FILE, $ENV_LOG[0].jsonPayload.sobre, $UTF8)   # UTF-8 sin BOM, no usar ">"
npm run --silent seed:staging -- open --key="$PRIV" --sobre="$SOBRE_FILE"
```

- `open` muestra en la consola local los 7 usuarios: rol, correo, usuario y contraseña. Copiarlos a un gestor de contraseñas y compartirlos con el equipo por un canal privado. **No** pegarlos en Git, PR, issues, documentos versionados ni canales públicos. No guardarlos en un archivo de texto plano.
- En Cloud Logging solo queda el sobre cifrado; el seed nunca imprime contraseñas.
- **No usar `>` en PowerShell 5.1:** genera UTF-16LE y `open` falla con `is not valid JSON`. Reproducido el 29/11 con un sobre sintético; la escritura explícita UTF-8 sin BOM abre correctamente.
- Conservar la clave privada y el archivo del sobre en `$EVID` hasta confirmar el login de los 7 usuarios.

**Si el seed terminó bien pero no se recuperó el sobre:**

1. El sobre sigue en Cloud Logging durante la retención del log. Repetir el paso 7 con el nombre de la ejecución: `Get-SeedLog 'credentials-envelope' -Exec <ejecución del apply>` (se ve en `gcloud run jobs executions list --job=$J --project=$P --region=$R`).
2. Si se perdió la clave privada o el log ya no existe, **no repetir `apply` tal cual**: los usuarios ya existen y no se emitiría ningún sobre. Rotar solo las contraseñas de los 7 usuarios demo con un par de claves nuevo (paso 4) y un plan con rotación:
   ```powershell
   Invoke-Seed @('plan', '--target=staging', "--expect-db=$DB", '--rotate-passwords')
   $PLAN = (Get-SeedLog 'plan')[0].jsonPayload; $PLAN.resumen.usuarios; $HASH = $PLAN.hash   # Esperado: actualizar = 7; el resto "existe"
   Invoke-Seed @('apply', '--target=staging', "--expect-db=$DB", "--confirm=$HASH", '--rotate-passwords') -EnvVars "SEED_CREDENTIALS_PUBLIC_KEY=$PUB" -Timeout '900s'
   $EXEC_APPLY = $EXEC
   ```
   Luego, paso 7. La rotación no toca al administrador preexistente ni a otros datos. También cierra las sesiones abiertas de los 7 usuarios y revoca sus enlaces de acceso.

**Al desplegar D4.2A** las contraseñas guardadas con bcrypt dejan de servir. Correr esta misma rotación con la imagen nueva: conserva los usuarios y sus ids. El administrador preexistente se restablece aparte: [Transición desde JWT y bcrypt](../../architecture/identidad-y-acceso.md#transición-desde-jwt-y-bcrypt).

### 8. Verify

```powershell
Invoke-Seed @('verify', '--target=staging', "--expect-db=$DB")
$VER = (Get-SeedLog 'verify')[0].jsonPayload; Save-Evid $VER "verify-$EXEC.json"
$VER.ok; $VER.fallas; $VER.metricas | ConvertTo-Json -Depth 5        # Esperado: True, sin fallas
```

### 9. Documentos

Se cargan desde el equipo del coordinador por la API pública, con `demo.admin@example.com`. Con el acceso público ya no hace falta `DOCS_IAM_TOKEN`.

```powershell
$env:DOCS_ADMIN_EMAIL = 'demo.admin@example.com'
$S = Read-Host 'Contraseña de demo.admin' -AsSecureString
$env:DOCS_ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($S))
$DP = npm run --silent seed:staging:docs -- plan --api=$API | Out-String | ConvertFrom-Json
$DP.resumen                                             # Esperado en la primera carga: crear 30, existe 0, conflicto 0
npm run --silent seed:staging:docs -- apply --api=$API --confirm=$($DP.hash)
# Esperado: {"event":"apply","subidos":30,"verificados":30,"total":30}
Remove-Item Env:DOCS_ADMIN_PASSWORD, Env:DOCS_ADMIN_EMAIL; $S = $null
```

Cada documento se verifica descargando sus primeros bytes por la URL firmada contra GCS real.

### 10. Comprobación final

```powershell
Invoke-Seed @('inventory', '--target=staging')
$INV2 = (Get-SeedLog 'inventory')[0].jsonPayload; Save-Evid $INV2 "inventario-despues-$EXEC.json"
$INV2.demo | Format-List          # Esperado: usuarios 7, personas 84, reservas 25, ventas 20, archivos 30
$INV2.usuarios.administradores | Format-Table   # el administrador preexistente sigue igual
```

En el navegador, `https://la-federala-staging-utn.web.app`: iniciar sesión con un usuario de cada rol, recorrer el mapa, reservas, ventas, reportes y la vista previa de un documento (requiere el CORS del bucket, sección siguiente). Con `demo.inmo.*`, comprobar que cada inmobiliaria ve solo su cartera.

## CORS del bucket para la vista previa de documentos

La vista previa (`DocumentoVerCard`) hace `fetch` a la URL firmada de GCS, y el navegador lo bloquea si el bucket no tiene CORS para el origen de Hosting. Las imágenes (`<img>`) y la descarga por enlace no lo necesitan. La configuración permite solo `GET` desde `https://la-federala-staging-utn.web.app`:

```json
[{ "origin": ["https://la-federala-staging-utn.web.app"], "method": ["GET"], "responseHeader": ["Content-Type"], "maxAgeSeconds": 3600 }]
```

El archivo está fuera del repositorio, en `$HOME\federala-g4-ops\gcs-cors.json`. No cambia Public Access Prevention, Uniform Bucket-Level Access, IAM ni Soft Delete, y la URL firmada sigue siendo obligatoria.

```powershell
$B = 'gs://federala-staging-files-28822223940'
$ANTES = gcloud storage buckets describe $B --format=json | Out-String
[IO.File]::WriteAllText("$EVID\bucket-antes-$(Get-Date -Format yyyyMMdd-HHmm).json", $ANTES, $UTF8)
$BK0 = $ANTES | ConvertFrom-Json
"cors previo: $(@($BK0.cors_config | Where-Object { $_ }).Count) regla(s) | PAP $($BK0.public_access_prevention) | UBLA $($BK0.uniform_bucket_level_access)"
if (@($BK0.cors_config | Where-Object { $_ }).Count -gt 0) { throw 'El bucket ya tiene CORS: no sobrescribir; combinar a mano.' }
gcloud storage buckets update $B --cors-file="$HOME\federala-g4-ops\gcs-cors.json"
$BK1 = gcloud storage buckets describe $B --format=json | Out-String | ConvertFrom-Json
$BK1.cors_config | ConvertTo-Json -Depth 5
"PAP $($BK1.public_access_prevention) | UBLA $($BK1.uniform_bucket_level_access) | soft delete $($BK1.soft_delete_policy.retentionDurationSeconds) s"
# Esperado: CORS igual al archivo; PAP, UBLA y soft delete iguales a los previos
```

Rollback (el bucket no tenía CORS): `gcloud storage buckets update gs://federala-staging-files-28822223940 --clear-cors`.

## Limpieza selectiva

1. **Documentos:**
   ```powershell
   npm run seed:staging:docs -- cleanup-plan --api=$API
   npm run seed:staging:docs -- cleanup --api=$API --confirm=<hash>
   ```
   Purga por la API: borra objeto y metadata.
2. **Filas demo:**
   - `cleanup-plan`: muestra qué se borra y los bloqueos;
   - `cleanup --confirm=<hash>`: ejecuta el borrado.

   Ambos corren en el Job, igual que el plan y el apply.

La limpieza borra solo filas con marcador, en una transacción, y verifica que los conteos coincidan con el plan.

- **Se bloquea si un dato que no es demo depende del dataset:** por ejemplo, una reserva creada durante QA sobre un lote demo, un pago manual sobre una venta demo o un archivo pendiente de purga.
- **No se borran:** las fracciones creadas (pueden quedar compartidas) ni el administrador existente.

## Validación local (29/11/2026)

Entorno: PostgreSQL 17.12 en Docker, con las migraciones del repositorio (`prisma migrate deploy`). Antes de cargar se agregaron un administrador y un lote preexistentes que simulan los datos de G3.

| Comprobación | Resultado |
|---|---|
| Dry-run | Huella de las 17 tablas (conteo + md5) idéntica antes y después |
| Destinos no autorizados | Rechazados: staging desde localhost, base distinta, sin `--expect-db`, fecha inválida, `--confirm` incorrecto, clave privada dentro del repositorio |
| Apply sin clave pública | Rechazado antes de escribir (huella idéntica) |
| Primera ejecución | 0 fallas de `verify` |
| Segunda ejecución | Plan todo "existe", huella idéntica, sin sobre nuevo |
| Corte a los 6 s (mitad de las ventas) | La reanudación completó lo pendiente, sin duplicados de pagos ni de planes |
| Preexistentes | Administrador y lote intactos; el `mapId` ocupado no se usó |
| API real local | Login de los 7 roles; RBAC (TECNICO sin ventas, INMOBILIARIA sin reportes); INMO A ve solo sus reservas, clientes y documentos, no ve lotes NO_DISPONIBLE y recibe 403 sobre una reserva de B; reportes de inventario, ventas y cuotas vencidas (4); pagos y ofertas. Sonda 28/28 |
| Documentos | 30 subidos por la API a un GCS emulado; 30 filas ↔ 30 objetos sin huérfanos; aprobaciones de planos aplicadas; segunda pasada sin subidas |
| Limpieza | Bloqueada mientras había documentos; luego purga de 30 objetos y borrado de todas las filas demo; preexistentes intactos |
| CLI compilado | `node dist/scripts/staging-seed/cli.js verify` sin fallas |
| Alquileres con otra fecha de ejecución | Regresión: segunda corrida 4 días después sin duplicados ni dos ACTIVOS por lote; reanudación al día siguiente crea solo los faltantes; un ACTIVO ajeno se informa como conflicto y no se toca |
| Sobre de credenciales en PowerShell 5.1 | Con `>` el archivo queda UTF-16LE y `open` falla; con escritura UTF-8 sin BOM (paso 7) abre. Probado con un sobre y una salida de `gcloud logging read` sintéticos |

No se validó en local la verificación por URL firmada contra GCS real (`--verificar-objeto=no` solo se admite contra localhost).

## Limitaciones

- La base de staging no se inspeccionó: el inventario es el primer paso.
- La forma en que el Job separa `command` y `args` no está documentada en el repositorio: el paso 1 la verifica antes de cualquier override.
- El rate limiter del login en `legacy` es deuda técnica de seguridad con el acceso público (ver [Acceso público](#acceso-público-a-la-api-de-staging)).
- Los alquileres se identifican por lote e inquilino demo: si un QA finaliza el alquiler activo de un inquilino demo y crea otro con el mismo inquilino, el seed no lo recrea.
- El Job de vencimientos va a actuar sobre el dataset cuando venzan las fechas, igual que sobre datos reales.
- Los estados de lote derivados de operaciones no se recalculan si se editan datos a mano.
- Las fechas de pago son históricas; la fecha de creación de los pagos es la de ejecución.
- El sobre cifrado queda en Cloud Logging durante la retención del log. Sin la clave privada no se puede abrir.
- Si un QA modifica datos demo, `verify` lo va a informar como diferencia.
