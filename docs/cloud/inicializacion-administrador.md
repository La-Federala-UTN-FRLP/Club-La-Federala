# Inicialización del primer administrador

Procedimiento para crear la primera cuenta ADMINISTRADOR en una base que no tiene ningún administrador operativo (#403, D4.3C). El comando crea la cuenta **pendiente de activación** y emite un enlace de activación. El titular elige su propia contraseña desde `/activar`, igual que cualquier cuenta nueva: nadie más la conoce.

| Parte | Estado |
|---|---|
| Comando `src/scripts/inicializar-administrador` y sobre cifrado | **Implementado y probado en local**, sobre PostgreSQL 17 descartable |
| Cuenta de servicio `federala-prod-admin-bootstrap` | **Declarada en Terraform** (`infra/terraform/environments/prod/locals.tf`, D1), sin roles. Aprovisionada: incluida en los 68 recursos del último `apply` (evidencia del responsable). Falta comprobarla con la sección 5 |
| Job de Cloud Run y acceso temporal a `database-url-app` | **Diseñados en este documento,** fuera de Terraform. No se creó el Job ni se otorgó ningún permiso |
| Primer administrador | **No creado.** Las secciones de producción son operaciones futuras: ninguna verificación productiva de este documento se hizo |

Las reglas y la concurrencia están en [identidad-y-acceso.md](../architecture/identidad-y-acceso.md#implementado-en-d43c-backend-inicialización-del-primer-administrador). La decisión, en AI-081 de [AI-DECISIONS.md](../../AI-DECISIONS.md).

## 1. Cuándo corresponde

Solo cuando la base **no tiene ningún administrador operativo** (rol ADMINISTRADOR, estado ACTIVO y activado):

- producción, después de aplicar las migraciones y antes de que alguien pueda administrar cuentas;
- una base restaurada o nueva en la que todos los administradores quedaron inactivos.

No corresponde:

- **Si ya hay un administrador operativo.** Las cuentas nuevas, incluidos otros administradores, se crean desde Usuarios. El comando lo rechaza.
- **Para recuperar el acceso de un administrador activo.** Lo hace otro administrador con un enlace de recuperación. La recuperación general de administradores no es parte de este procedimiento.
- **En staging,** que tiene administradores operativos y su propio seed. Las guardas del comando no lo habilitan.

## 2. Qué hace el comando

```
node dist/scripts/inicializar-administrador/cli.js <comando> [opciones]
npm run admin:inicializar -- <comando> [opciones]          # en local, con ts-node
```

| Comando | Dónde | Qué hace |
|---|---|---|
| `verificar --target=… --expect-db=…` | Local o Job | Solo lectura y sin locks. Informa la cantidad de administradores operativos, pendientes e inactivos, y qué haría `inicializar` **en ese momento** |
| `inicializar --target=… --expect-db=…` | Local o Job | Crea la cuenta pendiente o reemite su enlace, y entrega el sobre cifrado |
| `keygen --out=<ruta>` | Solo local | Genera el par RSA de 3072 bits. Guarda la privada fuera del repositorio e imprime la pública |
| `abrir --key=… --sobre=… --origen=… --out=…` | Solo local | Abre el sobre y guarda el enlace en un archivo fuera del repositorio. No lo imprime |

`keygen` es compatible con el del seed de staging: mismo formato y mismo algoritmo.

**`verificar` no reserva nada ni garantiza el resultado de `inicializar`.** Entre las dos ejecuciones alguien puede activar la cuenta pendiente, o crear o reactivar un administrador desde Usuarios. `inicializar` vuelve a decidir desde cero con los locks tomados, y esa es la decisión que vale. Por eso puede responder `rechazado` aunque `verificar` haya dicho `CREAR`.

**Entrada** (variables de entorno; se rechaza cualquier otra `BOOTSTRAP_*`):

| Variable | Contenido |
|---|---|
| `BOOTSTRAP_ADMIN_EMAIL` | Email del titular. Se recorta y pasa a minúsculas, como en Usuarios (hasta 100 caracteres) |
| `BOOTSTRAP_ADMIN_NOMBRE` | Nombre visible, de 1 a 30 caracteres |
| `BOOTSTRAP_CONFIRMAR` | El mismo email, escrito otra vez |
| `BOOTSTRAP_PUBLIC_KEY` | Clave pública de `keygen`: RSA de 3072 a 8192 bits, base64 de DER SPKI |

- **Lo que no recibe:** el rol, que siempre es ADMINISTRADOR, ni contraseñas, hashes, tokens o claves privadas.
- **Ninguna de estas variables es secreta.** Aun así, no van como argumentos.

**Destino** (`--target` y `--expect-db`, obligatorios en `verificar` e `inicializar`):

- **`local`:** PostgreSQL en `localhost`, fuera de Cloud Run y sin parámetros de conexión salvo `schema`. La base tiene que estar marcada como descartable (`dev`, `qa`, `local`, `test` o `ci`) y no puede ser un servicio administrado detrás de un proxy.
- **`produccion`:** solo como ejecución del Job `federala-prod-admin-bootstrap` del proyecto `cclf-produccion`, verificado con el metadata server de GCP, y con una base remota.
- **En los dos:** `--expect-db` tiene que coincidir con `current_database()`.

**Salida.** Una línea JSON por evento:

| Evento | Código de salida | Contenido |
|---|---|---|
| `inicializado` | 0 | `resultado` (`CREADA` o `REEMITIDA`), `cuentaId`, `expiresAt`, `nombreCoincide`, `destino`, `base` y `sobre`. Sale solo después de confirmar la transacción |
| `rechazado` | 2 | `motivo` y un mensaje. No se escribió nada |
| `error` | 1 | Un mensaje sin datos sensibles |

El token y el enlace nunca se imprimen.

**Reglas:**

| Situación | Resultado |
|---|---|
| Hay un administrador operativo | `rechazado` `ADMINISTRADOR_OPERATIVO` |
| Hay más de un administrador pendiente | `rechazado` `PENDIENTES_MULTIPLES`: revisar la base a mano |
| Hay un administrador pendiente con otro email | `rechazado` `OTRO_PENDIENTE` |
| El email es de un administrador pendiente | `REEMITIDA`: mismo `cuentaId`, el enlace anterior queda revocado y el nombre no cambia (ver abajo) |
| El email es de otra cuenta (otro rol, inactiva o ya activa) | `rechazado` `EMAIL_DE_OTRA_CUENTA`: no cambia su rol ni la reactiva |
| Ninguna de las anteriores (los administradores inactivos no cuentan) | `CREADA` |

**Nombre distinto en una reemisión.** El comando reemite la cuenta pendiente tal como está: si `BOOTSTRAP_ADMIN_NOMBRE` no coincide con el nombre guardado, **no lo cambia** y lo informa con `nombreCoincide: false`. No es un error. Corregir el nombre por esta vía cambiaría una cuenta sin el lock y la auditoría de la administración. Una vez activa, la persona titular lo cambia en Mi cuenta. Si el nombre distinto revela que se está reemitiendo para otra persona, detener el procedimiento: el email identifica a la cuenta.

## 3. Precondiciones

- Migraciones aplicadas (Job `federala-prod-migrate`) y roles de PostgreSQL verificados ([infra/postgres](../../infra/postgres/README.md), fase B).
- La cuenta `federala-prod-admin-bootstrap` aplicada por Terraform y verificada sin permisos (sección 5). Declararla en el código no la crea.
- La API y el frontend de producción desplegados y accesibles (`https://cclf-produccion.web.app`): sin ellos no se puede usar el enlace.
- La imagen `api` publicada en `federala-backend` incluye `dist/scripts/inicializar-administrador/cli.js` (cualquier imagen construida desde un commit que tenga este comando).
- La persona titular está identificada, tiene un email personal del Club y está disponible para activar dentro de las 48 horas.
- **Autorización de una segunda persona del Club.** Es un control operativo, no técnico: el comando no lo exige ni lo comprueba. Antes de configurar el Job, esa persona confirma la identidad del titular, el email exacto y la ventana de ejecución. Su nombre y la hora quedan en la evidencia (sección 14). Sin esa autorización no se ejecuta.
- La persona que opera tiene PowerShell, `gcloud` autenticado y `npm ci` hecho en `Backend` (para `keygen` y `abrir`).

## 4. Ensayo local (se puede ejecutar ahora)

Sobre una PostgreSQL descartable, nunca sobre `federala_dev` si se quiere conservar su administrador: el comando se rechaza en cualquier base que ya tenga uno. El ejemplo usa el servicio `db-test` de `docker-compose.yml`, que guarda los datos en memoria.

```powershell
docker compose --profile test up -d db-test
$env:TEST_DATABASE_URL = 'postgresql://test:test@127.0.0.1:55432/fed_test?schema=public'
cd Backend
npm run test:integration:migrate

# Par de claves de ensayo, fuera del repositorio.
$EVID = "$HOME\federala-bootstrap-ensayo"; New-Item -ItemType Directory -Force $EVID | Out-Null
$KG = npm run --silent admin:inicializar -- keygen --out="$EVID\privada.pem" | Out-String | ConvertFrom-Json

$env:DATABASE_URL = $env:TEST_DATABASE_URL
$env:BOOTSTRAP_ADMIN_EMAIL = 'admin.ensayo@lafederala.test'
$env:BOOTSTRAP_ADMIN_NOMBRE = 'Administración (ensayo)'
$env:BOOTSTRAP_CONFIRMAR = 'admin.ensayo@lafederala.test'
$env:BOOTSTRAP_PUBLIC_KEY = $KG.publica

npm run --silent admin:inicializar -- verificar --target=local --expect-db=fed_test
$SALIDA = npm run --silent admin:inicializar -- inicializar --target=local --expect-db=fed_test | Out-String
[IO.File]::WriteAllText("$EVID\salida.json", $SALIDA, (New-Object Text.UTF8Encoding $false))   # UTF-8 sin BOM, no usar ">"
npm run --silent admin:inicializar -- abrir --key="$EVID\privada.pem" --sobre="$EVID\salida.json" --origen=http://localhost:5173 --out="$EVID\enlace.txt"

Remove-Item Env:BOOTSTRAP_*, Env:DATABASE_URL
```

Para completar el ensayo, levantá el backend y el frontend contra `fed_test`, abrí el enlace de `enlace.txt`, elegí una contraseña e iniciá sesión. Después borrá `$EVID` y eliminá solo el contenedor de prueba: `docker compose --profile test rm -sf db-test`. No uses `down`, que baja todos los servicios del proyecto.

**Las pruebas automáticas cubren lo mismo:**

```powershell
npx jest tests/unit/scripts/inicializar-administrador.test.ts tests/unit/architecture/inicializacion.guard.test.ts
npx jest -c jest.integration.config.js --runInBand tests/integration/inicializacion   # con TEST_DATABASE_URL
```

## 5. Producción: identidad y permisos

**Identidad: una cuenta de servicio exclusiva, `federala-prod-admin-bootstrap`, sin roles permanentes** (aprobada en D4.3C.7, AI-081). Está declarada en `local.service_accounts` de `infra/terraform/environments/prod/locals.tf`, junto a `federala-prod-pg-bootstrap` (D1). La crea `google_service_account.workload` y está incluida en los 68 recursos del último `apply` (evidencia del responsable). **Las comprobaciones de esta sección todavía no se registraron:** hacerlas antes de seguir.

| Qué | Dónde se declara | Vida |
|---|---|---|
| Cuenta de servicio | Terraform (`locals.tf`) | Permanente, sin roles: queda para una reemisión futura |
| Cloud Run Job `federala-prod-admin-bootstrap` | Fuera de Terraform (sección 6) | Desde la configuración hasta la limpieza (sección 14) |
| `secretAccessor` sobre `database-url-app` | Fuera de Terraform (sección 6) | Ídem |

**Lo que la cuenta no tiene ni debe recibir:** claves de cuenta de servicio, roles a nivel de proyecto, `roles/cloudsql.client`, Workload Identity Federation, permisos permanentes sobre secretos (no figura en `secret_accessors`) ni que el deployer actúe como ella (no figura en `deployer_act_as`). Tampoco accede nunca a `database-url-migrate`, `pg-bootstrap-admin` ni `jwt-secret`. El Job no se declara en Terraform: es temporal y su configuración incluye los datos del titular.

**Antes de la sección 6, comprobar la cuenta** (futuro, solo lectura):

```powershell
$P = 'cclf-produccion'; $SA = "federala-prod-admin-bootstrap@$P.iam.gserviceaccount.com"
gcloud iam service-accounts describe $SA --project=$P --format="value(email,disabled)"
gcloud iam service-accounts keys list --iam-account=$SA --project=$P --managed-by=user   # sin claves
gcloud projects get-iam-policy $P --flatten="bindings[].members" --filter="bindings.members:serviceAccount:$SA" --format="value(bindings.role)"   # vacío
gcloud secrets get-iam-policy database-url-app --project=$P --format=json   # todavía sin la cuenta
```

**Bootstrap de PostgreSQL y bootstrap de identidad son procedimientos separados.** `federala-prod-pg-bootstrap` ([infra/postgres](../../infra/postgres/README.md)) crea y verifica los roles de PostgreSQL conectándose como `postgres`. `federala-prod-admin-bootstrap` crea la primera cuenta de la aplicación conectándose como `federala_app`. Tienen identidades, Jobs, imágenes y permisos temporales distintos, y uno no reemplaza al otro.

| Alternativa descartada | Motivo |
|---|---|
| `federala-prod-pg-bootstrap` | Administra roles de PostgreSQL con la contraseña administrativa (`pg-bootstrap-admin`). Este comando necesita mucho menos (ver abajo). Compartirla mezclaría los permisos temporales de dos procedimientos y haría ambiguo en Cloud Audit Logs quién leyó qué secreto |
| `federala-prod-expirations` | Ya lee `database-url-app`, pero es la identidad de un proceso diario: en la auditoría de GCP una ejecución de inicialización no se distinguiría de un vencimiento |

**Lo que necesita la identidad del Job (mínimo):**

| Permiso | Sobre qué | Por qué | Vida |
|---|---|---|---|
| `roles/secretmanager.secretAccessor` | Solo el secreto `database-url-app` | `DATABASE_URL` como `federala_app`, que alcanza: `SELECT`, `INSERT` y `UPDATE` sobre `User`, `EnlaceAcceso` y `AuditoriaUsuario`, `pg_advisory_xact_lock` (disponible para cualquier rol) y lectura de `pg_roles` | Desde la configuración del Job hasta la limpieza |

- **No necesita `roles/cloudsql.client`:** se conecta por IP privada desde la VPC, sin el conector de Cloud SQL.
- **No necesita `roles/logging.logWriter`:** Cloud Run escribe la salida estándar en Cloud Logging por su cuenta.
- **No necesita** `pg-bootstrap-admin`, `database-url-migrate` ni ningún otro secreto.

**Lo que necesita la persona que opera:**

| Acción | Permiso |
|---|---|
| Crear, ejecutar y borrar el Job | `run.jobs.create`, `run.jobs.run` (y `runWithOverrides` para cambiar los argumentos), `run.jobs.delete` y `run.executions.get` en el proyecto. Por ejemplo, `roles/run.developer` |
| Asignar la identidad al Job | `iam.serviceAccounts.actAs` solo sobre `federala-prod-admin-bootstrap` (`roles/iam.serviceAccountUser` en esa cuenta) |
| Dar y retirar el acceso temporal al secreto | `secretmanager.secrets.getIamPolicy` y `setIamPolicy` solo sobre `database-url-app` |
| Leer la salida | Lectura de los logs del Job (`roles/logging.viewer`) |

Ninguno de estos permisos fue verificado en el proyecto. Antes de la ejecución, quien opera confirma que tiene exactamente estos, y no le pide permisos más amplios a nadie para "ahorrar pasos".

## 6. Producción: configuración del Job (futuro)

| Aspecto | Valor | Motivo |
|---|---|---|
| Nombre | `federala-prod-admin-bootstrap`, `southamerica-east1` | El nombre exacto que exigen las guardas de `target=produccion` |
| Imagen | `api@sha256:…` de `federala-backend`, la misma que corre `federala-prod-api` | Ya tiene el comando compilado. No se construye otra imagen |
| Comando | `node dist/scripts/inicializar-administrador/cli.js inicializar --target=produccion --expect-db=federala_production` | Los datos del titular no van como argumentos |
| Identidad | `federala-prod-admin-bootstrap` | Sección 5 |
| Red | Direct VPC egress en `federala-prod-vpc` / `federala-prod-subnet`, `private-ranges-only` | Igual que el Job de vencimientos |
| Ejecución | 1 tarea, paralelismo 1, `max-retries=0`, `task-timeout=120s`, 1 vCPU, 512 MiB | Un reintento automático reemitiría el enlace y revocaría el del sobre ya entregado |
| Variables | `NODE_ENV=production`, `DATABASE_URL` desde `database-url-app` (versión fijada) y las cuatro `BOOTSTRAP_*` | Ninguna `BOOTSTRAP_*` es secreta |

```powershell
# Futuro. Revisar cada valor antes de ejecutar; no se ejecutó.
$P = 'cclf-produccion'; $R = 'southamerica-east1'; $J = 'federala-prod-admin-bootstrap'
$SA = "federala-prod-admin-bootstrap@$P.iam.gserviceaccount.com"
$IMG = gcloud run services describe federala-prod-api --project=$P --region=$R --format="value(spec.template.spec.containers[0].image)"
if ($IMG -notmatch '^southamerica-east1-docker\.pkg\.dev/cclf-produccion/federala-backend/api@sha256:[a-f0-9]{64}$') { throw "Imagen inesperada: $IMG" }

gcloud secrets add-iam-policy-binding database-url-app --project=$P --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor

gcloud run jobs create $J --project=$P --region=$R --image=$IMG --service-account=$SA `
  --tasks=1 --parallelism=1 --max-retries=0 --task-timeout=120s --cpu=1 --memory=512Mi `
  --network=federala-prod-vpc --subnet=federala-prod-subnet --vpc-egress=private-ranges-only `
  --command=node --args="dist/scripts/inicializar-administrador/cli.js,verificar,--target=produccion,--expect-db=federala_production" `
  --set-secrets="DATABASE_URL=database-url-app:1" `
  --set-env-vars="NODE_ENV=production,BOOTSTRAP_ADMIN_EMAIL=$EMAIL,BOOTSTRAP_ADMIN_NOMBRE=$NOMBRE,BOOTSTRAP_CONFIRMAR=$EMAIL,BOOTSTRAP_PUBLIC_KEY=$PUB"
```

- **Acceso temporal, fuera de Terraform:** el `add-iam-policy-binding` es el único permiso que recibe la cuenta, y se retira en la sección 14. Los vínculos de Terraform sobre `database-url-app` son aditivos (`google_secret_manager_secret_iam_member`), así que un `plan` no muestra este vínculo ni un `apply` lo quita: si no se retira a mano, queda.
- **Primero `verificar`:** el Job se crea con ese comando. Una ejecución sin efectos confirma la red, la identidad, el secreto y el destino.
- **Valores con comas:** la clave pública (base64) no tiene comas. Si el nombre tiene, usá `--env-vars-file` con un YAML local fuera del repositorio.
- **Versión del secreto:** `database-url-app:1` es la versión que usan los recursos de Terraform. Si se rotó, fijá la vigente.

## 7. Producción: ejecución autorizada (futuro)

1. **Claves.** En el equipo de quien va a abrir el sobre, sin compartir la privada:

   ```powershell
   $EVID = "$HOME\federala-bootstrap-$(Get-Date -Format yyyyMMdd)"; New-Item -ItemType Directory -Force $EVID | Out-Null
   $KG = npm run --silent admin:inicializar -- keygen --out="$EVID\privada.pem" | Out-String | ConvertFrom-Json
   $PUB = $KG.publica
   ```

2. **Configurar el Job** (sección 6) con `$EMAIL`, `$NOMBRE` y `$PUB`.
3. **Verificar:**

   ```powershell
   gcloud run jobs execute $J --project=$P --region=$R --wait
   ```

   El evento `verificar` tiene que decir `administradoresOperativos: 0` y `accion: CREAR`, o `REEMITIR` si se está recuperando un enlace (sección 11).

   - **Si dice `RECHAZAR`,** se detiene el procedimiento. Con `ADMINISTRADOR_OPERATIVO`, ver la sección 13; con otro motivo, revisarlo antes de seguir.
   - **Un `verificar` correcto no reserva el estado:** `inicializar` vuelve a decidir con los locks (sección 2).
4. **Inicializar**, una sola ejecución y sin reintentos. Si falla o no se sabe cómo terminó, no se vuelve a ejecutar: seguí la sección 12.

   ```powershell
   gcloud run jobs execute $J --project=$P --region=$R --wait `
     --args="dist/scripts/inicializar-administrador/cli.js,inicializar,--target=produccion,--expect-db=federala_production"
   ```

## 8. Obtención de la salida cifrada (futuro)

```powershell
$EXEC = '<nombre de la ejecución de inicializar>'   # gcloud run jobs executions list --job=$J --project=$P --region=$R
$f = "resource.type=`"cloud_run_job`" AND resource.labels.job_name=`"$J`" AND labels.`"run.googleapis.com/execution_name`"=`"$EXEC`" AND jsonPayload.event=`"inicializado`""
if ($PSVersionTable.PSVersion.Major -lt 7) { $f = $f -replace '"', '\"' }
$L = @(gcloud logging read $f --project=$P --freshness=1d --format=json | Out-String | ConvertFrom-Json)
if ($L.Count -ne 1) { throw "Se esperaba 1 evento inicializado y hay $($L.Count)." }
[IO.File]::WriteAllText("$EVID\sobre.txt", $L[0].jsonPayload.sobre, (New-Object Text.UTF8Encoding $false))   # UTF-8 sin BOM, no usar ">"
```

- **Un solo sobre por ejecución.** Si hay otros eventos en el log, revisalos antes de seguir.
- **El sobre es información sensible aunque esté cifrado:** no se pega en tickets ni chats.
- **Retención:** el log lo conserva durante la retención del bucket `_Default` de Cloud Logging. Según la documentación de GCP son 30 días por defecto; **no se verificó la configuración de `cclf-produccion`**.
- **Quién puede leerlo:** cualquiera con lectura de los logs del proyecto puede copiarlo, pero no abrirlo sin la clave privada. Antes de ejecutar conviene revisar quién tiene ese acceso.
- **Vigencia:** el enlace vence a las 48 horas y queda revocado si se reemite, así que un sobre viejo deja de servir aunque alguien lo abra.

## 9. Apertura local y entrega segura

**Protección de los secretos.** El enlace descifrado vale como una credencial: quien lo tenga antes que la persona titular puede activar la cuenta y elegir la contraseña de un administrador.

| Qué | Dónde vive | Reglas |
|---|---|---|
| Clave privada | Solo en el equipo de quien abre el sobre, en `$EVID` | Nunca en el repositorio (el comando lo impide), en GCP, en el Job, en variables, en imágenes, en chats ni en una carpeta sincronizada (OneDrive, Google Drive). Se borra al terminar |
| Sobre (`sobre.txt`) | `$EVID` y Cloud Logging | Información sensible, aunque cifrada. Como evidencia se guarda su SHA-256, no el sobre |
| Enlace (`enlace.txt`) | Solo `$EVID`, con permisos restringidos | No se imprime, no se copia a tickets ni chats, y se borra en cuanto la persona titular confirma la recepción |

Elegí para `$EVID` un directorio local, fuera del repositorio y fuera de cualquier carpeta sincronizada.

```powershell
npm run --silent admin:inicializar -- abrir --key="$EVID\privada.pem" --sobre="$EVID\sobre.txt" --origen=https://cclf-produccion.web.app --out="$EVID\enlace.txt"
```

- **Qué valida `abrir`:** que el contenido sea un enlace de activación de administrador. Rechaza una clave que no corresponde o un sobre alterado.
- **El enlace:** se arma con el origen que se le indica (`/activar#token=…`), nunca con un destino que venga en el sobre. Lo guarda en `enlace.txt` con permisos restringidos y no lo imprime.
- **Si venció:** no lo guarda y termina con código 2. Seguí la sección 11.
- **Entrega:** el enlace se entrega solo a la persona titular, por un canal directo (en persona o por una llamada en la que se lee), nunca por un grupo, un ticket o un correo compartido.
- **Al confirmar la recepción:** borrá `enlace.txt`. No hace falta guardarlo: si se pierde, se reemite.

## 10. Activación y verificación

1. La persona titular abre el enlace, elige su contraseña (política vigente: 12 a 128 caracteres, sin contraseñas comunes) e inicia sesión.
2. **Verificación:** una ejecución más de `verificar` (sección 7, paso 3) tiene que mostrar `administradoresOperativos: 1`, `administradoresPendientes: 0` y `accion: RECHAZAR` con `ADMINISTRADOR_OPERATIVO`.
3. La persona titular entra a Usuarios y Mi cuenta. Desde ahí se crean las demás cuentas.

## 11. Enlace perdido o vencido

Mientras la cuenta siga pendiente, se reemite con el **mismo email**:

1. Generar un par de claves nuevo si la privada anterior no está disponible.
2. Configurar el Job y ejecutar `verificar`, que debe responder `REEMITIR`.
3. Ejecutar `inicializar`. El evento dice `REEMITIDA` con el mismo `cuentaId`. El enlace anterior queda revocado.

No se crea otra cuenta, y no se usa otro email para "empezar de nuevo": el comando lo rechaza (`OTRO_PENDIENTE`).

## 12. Resultado incierto

Por ejemplo, la ejecución falló o venció el tiempo, no aparece el evento `inicializado`, o no se sabe si se confirmó. **Nunca se repite `inicializar` a ciegas.** Primero se ejecuta `verificar`:

| `verificar` responde | Significa | Qué hacer |
|---|---|---|
| `CREAR` | La transacción no se confirmó: no hay cuenta | Repetir `inicializar` |
| `REEMITIR` | La cuenta quedó creada; el sobre pudo perderse | Buscar el evento de la ejecución anterior (sección 8). Si no está, repetir `inicializar`: se reemite y el enlace perdido queda revocado |
| `ADMINISTRADOR_OPERATIVO` | Alguien activó la cuenta | Confirmar con la persona titular. Si no fue ella, ver la sección 13 |

## 13. Administrador operativo inesperado

Si `verificar` o `inicializar` informan un administrador operativo que nadie esperaba, **detener el procedimiento e investigar.** No se corrige nada automáticamente ni a mano:

- no se desactiva la cuenta;
- no se ejecutan `UPDATE` ni `DELETE`;
- no se prueba con otro email;
- no se borran logs ni registros de auditoría.

El comando ya se rechaza en ese caso y no hay forma de forzarlo.

1. **Identificar la cuenta sin modificarla.** Con una consulta de solo lectura (por ejemplo, desde un Job temporal de `verify` o una sesión autorizada): `SELECT id, email, "createdAt", "activadoAt" FROM "User" WHERE role = 'ADMINISTRADOR' AND estado = 'ACTIVO'`, y su historial en `AuditoriaUsuario` (`CREACION`, `EMISION_ENLACE` y `ACTIVACION`, con `detalles.origen` y `emitidoPor`).
2. **Si la cuenta es legítima,** por ejemplo si se activó en una ejecución anterior, no hay nada que inicializar.
3. **Si no lo es,** tratarlo como incidente de seguridad y escalar al responsable del proyecto. Desactivarla o recuperar el acceso exige otro administrador o una intervención fuera de este procedimiento, que hoy no está definida.

## 14. Limpieza y evidencia

**Limpieza, en cuanto la cuenta esté activa:**

```powershell
# Futuro.
gcloud run jobs delete $J --project=$P --region=$R --quiet
gcloud secrets remove-iam-policy-binding database-url-app --project=$P --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor
Remove-Item "$EVID\privada.pem", "$EVID\enlace.txt", "$EVID\sobre.txt" -ErrorAction SilentlyContinue
```

**Comprobar la limpieza** (futuro, solo lectura):

```powershell
gcloud run jobs list --project=$P --region=$R --filter="metadata.name=$J" --format="value(metadata.name)"   # vacío
gcloud secrets get-iam-policy database-url-app --project=$P --format=json   # solo federala-prod-web y federala-prod-expirations
gcloud iam service-accounts keys list --iam-account=$SA --project=$P --managed-by=user   # sin claves
```

- **La cuenta de servicio no se borra:** queda declarada en Terraform y sin roles para una futura reemisión, igual que `federala-prod-pg-bootstrap`. Borrarla a mano haría que el próximo `plan` la vuelva a crear.
- **Los logs con el sobre** se borran solos al vencer su retención.

**Evidencia para conservar, sin secretos:**

- Fecha, quién ejecutó y quién autorizó.
- El commit y el digest de la imagen.
- Los nombres de las ejecuciones de `verificar` e `inicializar`, con su resultado (`CREADA` o `REEMITIDA`), `cuentaId` y `expiresAt`.
- El SHA-256 del sobre (`Get-FileHash "$EVID\sobre.txt"`), en lugar del sobre.
- La verificación final (sección 10) y la limpieza: Job borrado y vínculo IAM retirado.

**Nunca se registran** el enlace, el token, la clave privada ni el sobre completo.
