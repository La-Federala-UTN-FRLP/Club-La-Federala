# Stack de producción

Tareas T3-T7 (issues #314 y #418). Configuración raíz del entorno productivo en el proyecto `cclf-produccion`, región `southamerica-east1`.

| Etapa | Contenido | Estado |
|---|---|---|
| T3-T7 | Red, Cloud SQL, bucket, secretos, Artifact Registry, WIF e IAM | Aprovisionado. Al cierre de esa etapa el estado tenía 39 recursos, incluidas la API de Cloud Run y `federala-prod-pg-bootstrap` |
| T8-T9 | API de Cloud Scheduler y permisos IAM que no dependen de una imagen (`serviceAccountUser` del deployer y `serviceAccountTokenCreator` del agente de Scheduler) | Aprovisionado (AI-076) |
| T8-T9 | API, Job de migraciones, Job de vencimientos, Scheduler e IAM de esos recursos | Aprovisionado: incluido en los 68 recursos previos a T11.5 (evidencia del responsable). El Scheduler está pausado |
| T10 | Firebase Hosting: APIs `firebase` y `firebasehosting`, CORS del bucket y `roles/firebasehosting.admin` del deployer | Aprovisionado (AI-076). Frontend publicado el 25/12/2026 con la operación `hosting` de Production CD ([run 51833611122](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/51833611122)) |
| T11 | Canal email, dashboard, 10 políticas permanentes de alerta y uptime check | **Finalizada el 31/12/2026** (evidencia del responsable; AI-083 y AI-086). Todo aprovisionado y habilitado; uptime check operativo, con series de tres ubicaciones. Las políticas permanentes no se dispararon intencionalmente ([alcance de la validación](#configuradas-frente-a-probadas)) |
| T4 — Ampliación de IAM para la inicialización del administrador productivo (D4.4, #403) | Cuenta `federala-prod-admin-bootstrap`, sin roles ([primer administrador](#inicialización-del-primer-administrador)) | Aprovisionada: incluida en los 68 recursos previos a T11.5 (evidencia del responsable). El Job y el primer administrador siguen pendientes |

**No crea** Firebase ni Vertex AI. Los usuarios de PostgreSQL y las versiones de secretos siguen fuera de Terraform. Vertex permanece deshabilitado: no se habilita `aiplatform` ni se otorgan permisos de predicción.

## Separación de responsabilidades

| Capa | Quién la hace | Dónde |
|---|---|---|
| Infraestructura | Terraform | Este directorio |
| Roles y permisos de PostgreSQL | Bootstrap SQL versionado, ejecutado desde la VPC con un Job temporal | [`infra/postgres`](../../../postgres/README.md) |
| Valores de los secretos | Operador, por entrada segura | Procedimiento independiente ([secretos](#secret-manager)) |
| Imágenes y despliegue | CD de producción (`production-cd.yml`) | T8-T12 |

Terraform nunca recibe contraseñas ni valores de secretos: no aparecen en variables, outputs, planes ni estados.

## Diferencia con el bootstrap

| | Bootstrap (`infra/terraform/bootstrap`) | Producción (`infra/terraform/environments/prod`) |
|---|---|---|
| Administra | Solo el bucket del estado remoto | La infraestructura productiva |
| Estado | `bootstrap/default.tfstate` | `production/default.tfstate` |
| Frecuencia de cambios | Casi nunca | En cada etapa de infraestructura |

Los dos stacks tienen estados y bloqueos separados en el mismo bucket. Los prefijos no separan permisos: ver [el README del bootstrap](../../bootstrap/README.md#estados-independientes-en-el-mismo-bucket). Ninguna identidad de este stack recibe acceso al bucket de estado.

## Qué administra

| Archivo | Recurso | Nombre | Cantidad |
|---|---|---|---|
| `apis.tf` | `google_project_service.apis` | Ver [APIs](#apis) | 15 aplicadas: 11 en T3-T7, `cloudscheduler` en T8-T9, `firebase` y `firebasehosting` en T10, `monitoring` en T11 |
| `network.tf` | VPC, subred, rango PSA y conexión PSA | `federala-prod-vpc`, `federala-prod-subnet`, `federala-prod-psa-range` | 4 |
| `iam.tf` | Cuentas de servicio | `federala-prod-*` | 7, aplicadas (incluye `federala-prod-admin-bootstrap`) |
| `iam.tf` | Rol personalizado y su vínculo | `federalaUrlSigner` | 2 |
| `iam.tf` | `roles/firebasehosting.admin` del deployer, sobre el proyecto | `federala-prod-deployer` | 1, aplicado en T10 |
| `database.tf` | Instancia y base de datos | `federala-prod-db`, `federala_production` | 2 |
| `storage.tf` | Bucket y su vínculo IAM | `federala-prod-files-915515912600` | 2 |
| `secrets.tf` | Contenedores y vínculos IAM | `database-url-app`, `database-url-migrate`, `jwt-secret` | 3 + 3 (`jwt-secret` sin vínculos) |
| `registry.tf` | Repositorio y su vínculo IAM | `federala-backend` | 2 |
| `wif.tf` | Pool, provider y vínculo | `github-actions`, `federala-production` | 3 |
| `run.tf` | `serviceAccountUser` del deployer y `serviceAccountTokenCreator` del agente de Scheduler | Cuentas web, migrate, expirations y scheduler | 4, aplicados en T8-T9 |
| `monitoring.tf` | Canal email, dashboard y 9 políticas de alerta | `Federala Prod - *`, `La Federala - Producción` | 11 aplicados: canal, dashboard, 4 de Cloud SQL, 3 de la API, Job de vencimientos y Scheduler |
| `monitoring.tf` | Uptime check de la API y su política (la décima) | `Federala Prod - API health`, `Federala Prod - API - Uptime check` | 2, aplicados el 31/12/2026 (T11.5.D) |
| `run.tf` | Job de migraciones y su `run.developer` | `federala-prod-migrate` | 2, aplicados en T9 |
| `run.tf` | API, Job de vencimientos, Scheduler pausado e IAM de esos recursos | `federala-prod-api`, `federala-prod-expirations`, `federala-prod-expirations-daily` | 7, aplicados en T8-T9: API, Job, Scheduler y 4 vínculos IAM |

**Auditoría A3.3.2 (22/12/2026), según la evidencia del responsable:** el estado del bootstrap tiene **1 recurso** y el de producción **53**. Los 39 recursos y el plan de 5 incorporaciones (la API de Scheduler y 4 vínculos IAM) que figuraban aquí corresponden a la etapa T3-T7, antes de aplicar T8-T11.

**Último apply verificado (31/12/2026, T11.5.D, evidencia del responsable):** `2 added, 0 changed, 0 destroyed`. El estado de producción pasó de 68 a **70 recursos**, con **10 políticas permanentes habilitadas** y **1 uptime check operativo**. Todavía no se generó un plan posterior a ese `apply`.

## APIs

| API | Etapa | Por qué es necesaria |
|---|---|---|
| `compute.googleapis.com` | T3-T4 | VPC, subred y rango global. También la requieren Cloud SQL con IP privada y Direct VPC egress. |
| `servicenetworking.googleapis.com` | T3-T4 | Conexión de Private Service Access. |
| `iam.googleapis.com` | T3-T4 | Cuentas de servicio, rol personalizado y pool de WIF. |
| `cloudresourcemanager.googleapis.com` | T3-T4 | `google_service_networking_connection` obtiene el número de proyecto. La documentación de WIF también la exige. |
| `sqladmin.googleapis.com` | T5 | Cloud SQL. |
| `storage.googleapis.com` | T5 | Bucket de documentos. Ya estaba habilitada por el bucket de estado: el `apply` solo la incorpora al estado. |
| `secretmanager.googleapis.com` | T6 | Contenedores de secretos. |
| `artifactregistry.googleapis.com` | T7 | Repositorio de imágenes. |
| `iamcredentials.googleapis.com` | T5/T7 | `signBlob` para las URLs firmadas del backend, y suplantación del deployer desde WIF. |
| `sts.googleapis.com` | T7 | Intercambio del token OIDC de GitHub en WIF. |
| `run.googleapis.com` | Inicialización de PostgreSQL | Job temporal de bootstrap y, en T8, la API y los Jobs. |
| `cloudscheduler.googleapis.com` | T8-T9 | Scheduler del Job de vencimientos. |
| `monitoring.googleapis.com` | T11 | Canal, dashboard, alertas y uptime check. |

Todas con `disable_on_destroy = false`: quitarlas del código no las deshabilita. Si una API ya estaba habilitada, el `apply` la verifica y la incorpora al estado sin `import`. La Service Usage API es un requisito previo que este stack no administra.

No se habilitan `firebase*` ni `aiplatform`. Vertex queda fuera de este stack.

## Cloud SQL

| Aspecto | Valor |
|---|---|
| Instancia | `federala-prod-db`, PostgreSQL 17, edición **ENTERPRISE** explícita |
| Tier | `db-g1-small` (núcleo compartido), `ZONAL`, `activation_policy = ALWAYS`, zona elegida por Google |
| Disco | `PD_SSD`, 20 GB iniciales, crecimiento automático hasta 40 GB |
| Red | Sin IP pública. IP privada en `federala-prod-vpc`, rango `federala-prod-psa-range` |
| TLS | `ssl_mode = ENCRYPTED_ONLY`. TLS obligatorio, sin certificado de cliente |
| Conexión | `connector_enforcement = NOT_REQUIRED`: TCP directo desde Cloud Run por Direct VPC egress |
| Backups | Diarios a las **05:00 UTC (02:00 Argentina)**, 7 retenidos, guardados en `southamerica-east1` |
| PITR | Habilitado, 7 días de logs de transacciones |
| Mantenimiento | **Domingo 08:00 UTC (domingo 05:00 Argentina)**, `update_track = stable` |
| Protección | `deletion_protection`, `settings.deletion_protection_enabled` y `lifecycle.prevent_destroy` |
| Base | `federala_production` (UTF8, `en_US.UTF8`), con `prevent_destroy` |

Argentina usa UTC-3 todo el año. Las horas de los backups y del mantenimiento se configuran en UTC.

**Decisiones y riesgos aceptados:**

- **db-g1-small no tiene SLA.** Google indica que los tiers de núcleo compartido no están cubiertos por el SLA de Cloud SQL y no los recomienda para producción. Es un riesgo aceptado por costo. Si la carga o la disponibilidad lo exigen, el cambio a un tier dedicado se hace por Terraform, con reinicio.
- **Edición explícita.** En PostgreSQL 16 o superior la API asume Enterprise Plus, que no admite tiers compartidos.
- **`max_connections` efectivo: 50.** El máximo de la API queda en 2 instancias, con pool de 5: 10 conexiones de la API, más el Job de vencimientos, dentro del límite de 30 de `federala_app`.
- **Pool de la aplicación:** 5 conexiones de Prisma por instancia (`connection_limit=5` en `database-url-app`, versión 1).
- **PITR y backups no son alta disponibilidad.** Permiten recuperar datos creando una instancia nueva, pero una falla de la zona deja el servicio caído hasta restaurar. La alta disponibilidad (`REGIONAL`) agrega una instancia en espera, con su costo, y no está contratada.
- **El disco no se reduce.** Cloud SQL no achica el disco, ni de forma automática ni manual. Con crecimiento automático, el tamaño real puede superar los 20 GB; por eso `disk_size` está en `ignore_changes`. El límite de 40 GB acota el gasto.
- **Logs de transacciones:** se guardan en la ubicación de la instancia. Hay que observar el uso de disco durante las primeras semanas.
- **Backups en `southamerica-east1`.** Es una ubicación admitida para backups personalizados. Por defecto irían a la multirregión más cercana.
- **Riesgo de una sola región.** Instancia, backups automáticos, logs de PITR y secretos están todos en `southamerica-east1`. Ante una pérdida de la región no hay copia en otra ubicación desde la cual restaurar. Es un riesgo aceptado provisoriamente: la evaluación (backups en otra región o multirregión, exportaciones, costo, RPO/RTO acordados con el Club) corresponde a T14 y a #316 / #419, junto con el ensayo de restauración.
- **Usuarios de PostgreSQL:** no se crean con `google_sql_user`. Los usuarios creados por la API reciben `cloudsqlsuperuser` automáticamente, lo que contradice el mínimo privilegio. El usuario `postgres` queda sin contraseña hasta el bootstrap.

## Inicialización de PostgreSQL desde la VPC

Los scripts y el procedimiento están en [`infra/postgres`](../../../postgres/README.md):

- **`bootstrap.sql`:** crea `federala_migrate` (crea y es dueño de los objetos del esquema) y `federala_app` (CRUD, sin administrar el esquema ni acceder a `_prisma_migrations`), sin contraseñas ni atributos administrativos.
- **`verify-pre-prisma.sql` y `verify-post-prisma.sql`:** comprueban privilegios, TLS y `max_connections` antes y después de las migraciones.
- **Cloud Run Job temporal:** usa Direct VPC egress en `federala-prod-subnet` y `verify-ca` contra la IP privada. Se elimina al terminar, junto con la credencial administrativa temporal.

La inicialización de roles terminó correctamente: `federala_app` y `federala_migrate` existen, autenticaron con TLS y quedaron con límites de 30 y 3 conexiones. La verificación posterior a Prisma (`verify-post`) sigue pendiente. El Job administrativo temporal sigue existiendo fuera de Terraform hasta esa verificación y su limpieza, descripta en ese README.

## Inicialización del primer administrador

El runbook completo está en [docs/cloud/inicializacion-administrador.md](../../../../docs/cloud/inicializacion-administrador.md) (#403, AI-081). Este stack solo declara la identidad del Job.

| Pieza | Dónde | Estado |
|---|---|---|
| Cuenta `federala-prod-admin-bootstrap` | `locals.tf` (`service_accounts`), creada por `google_service_account.workload` | Aprovisionada: incluida en los 68 recursos previos a T11.5 (evidencia del responsable). Antes de usarla, comprobarla con la sección 5 del runbook |
| Cloud Run Job `federala-prod-admin-bootstrap` | Fuera de Terraform, lo crea el operador con `gcloud` | No creado. Se borra al terminar |
| `secretAccessor` de la cuenta sobre `database-url-app` | Fuera de Terraform, lo otorga el operador | No otorgado. Se retira al terminar |
| Primer administrador | Base `federala_production` | No creado |

**La cuenta no tiene permisos permanentes.** No figura en `secret_accessors` ni en `deployer_act_as` y ningún otro recurso la referencia: el único que recorre `local.service_accounts` es `google_service_account.workload`, más el output `service_account_emails`. Por eso declararla no agrega vínculos IAM. Tampoco tiene:

- claves de cuenta de servicio;
- roles a nivel de proyecto, `roles/cloudsql.client` (se conecta por IP privada, sin el conector) ni Workload Identity Federation;
- acceso a `database-url-migrate`, `pg-bootstrap-admin` ni `jwt-secret`.

**Acceso temporal.** Durante el procedimiento, el operador le da `roles/secretmanager.secretAccessor` solo sobre `database-url-app` y lo retira en la limpieza. Los vínculos de `secrets.tf` son aditivos (`google_secret_manager_secret_iam_member`): Terraform no muestra ni quita un vínculo creado fuera de este stack. Por eso el retiro es manual y se verifica con `gcloud secrets get-iam-policy database-url-app`, que al terminar debe listar solo `federala-prod-web` y `federala-prod-expirations`.

**Separada de `federala-prod-pg-bootstrap`.** Son dos procedimientos distintos, con identidades distintas:

| | `federala-prod-pg-bootstrap` | `federala-prod-admin-bootstrap` |
|---|---|---|
| Procedimiento | Roles de PostgreSQL ([infra/postgres](../../../postgres/README.md)) | Primera cuenta ADMINISTRADOR de la aplicación |
| Conecta como | `postgres`, con `pg-bootstrap-admin` | `federala_app`, con `database-url-app` |
| Acceso temporal | `pg-bootstrap-admin`; `database-url-app` y `database-url-migrate` en dos modos | Solo `database-url-app` |
| Imagen | Paquete propio de `infra/postgres` | La imagen `api` desplegada |

Compartir una identidad mezclaría los permisos temporales de los dos procedimientos y haría ambiguo, en Cloud Audit Logs, quién leyó cada secreto. Las dos cuentas quedan declaradas sin roles después de su limpieza, para una reverificación o una reemisión futura.

## Cloud Storage

| Aspecto | Valor |
|---|---|
| Bucket | `federala-prod-files-915515912600`, `southamerica-east1`, `STANDARD` |
| Acceso | Uniform bucket-level access y `public_access_prevention = enforced` |
| Recuperación | Soft delete de 7 días. Sin versionado: el backend nunca sobrescribe objetos (`ifGenerationMatch = 0`) |
| Cifrado | Administrado por Google |
| Protección | `force_destroy = false` y `prevent_destroy` |

**CORS pendiente.** La vista previa de documentos hace `fetch` de la URL firmada, así que el bucket necesita CORS `GET`/`HEAD` para el origen exacto del frontend productivo. Ese origen todavía no está definido y no se admiten comodines. Se agrega un bloque `cors` antes de habilitar las descargas desde el frontend productivo. Agregarlo no recrea el bucket.

**URLs firmadas.** El backend firma URLs V4 con `signBlob` de IAM Credentials, usando su propia identidad. `iam.serviceAccounts.signBlob` está admitido en roles personalizados, así que se creó `federalaUrlSigner`, con ese único permiso, concedido a `federala-prod-web` sobre su propia cuenta de servicio. Es más acotado que `roles/iam.serviceAccountTokenCreator`, que también permite emitir tokens.

## Secret Manager

| Secreto | Contenido previsto | Variables de entorno | Lo lee |
|---|---|---|---|
| `database-url-app` | URL de `federala_app`, con `sslmode=require` y `connection_limit=5` | `DATABASE_URL` | `federala-prod-web`, `federala-prod-expirations` |
| `database-url-migrate` | URL de `federala_migrate`, con `sslmode=require` | `DATABASE_URL` **y** `DIRECT_URL` | `federala-prod-migrate` |
| `jwt-secret` | Clave HS256 de la autenticación anterior | Ninguna | Nadie (sin consumidores) |

- Replicación `user_managed` en `southamerica-east1`. No puede cambiarse después de crear el secreto.
- `deletion_protection = true`: Terraform rechaza borrarlos.
- **Versión 1 ya cargada** en `database-url-app`, `database-url-migrate` y `jwt-secret`. Cloud Run fija esa versión, no `latest`.
- **`jwt-secret` queda temporalmente sin consumidores.** El backend actual autentica con sesiones opacas en PostgreSQL (cookie `__session`) y no lee `JWT_SECRET`. Se quitaron la variable de la API y el acceso de `federala-prod-web`; el contenedor y su versión 1 se conservan. Su baja (deshabilitar la versión y después quitar el contenedor de `locals.tf`, que tiene `deletion_protection`) queda para cuando no se considere volver a la autenticación anterior. El próximo `apply` con la API creada quita el vínculo IAM y la variable; antes de crearla, solo el vínculo.
- **`DIRECT_URL`:** el Job de migraciones toma `DATABASE_URL` y `DIRECT_URL` de `database-url-migrate:1`. Cloud Run admite el mismo secreto en las dos variables. No hay un cuarto secreto.
- El deployer **no** tiene acceso a los secretos: Cloud Run los resuelve con la identidad de cada servicio o Job.

### Rotación de secretos

Los consumidores fijan **versiones explícitas** (`database-url-app:1`, nunca `latest`). Rotar es agregar una versión nueva, mover cada consumidor a ella de forma deliberada, verificar y recién después retirar la anterior. Ningún consumidor cambia de valor sin un despliegue que se pueda observar y revertir.

| Consumidor | Dónde se fija la versión | Cómo se mueve |
|---|---|---|
| API `federala-prod-api` | `run.tf` (`version = "1"`) | Terraform. El `apply` crea una revisión nueva con la imagen vigente (la imagen está en `ignore_changes`). Es un cambio de plantilla: requiere quitar antes `template[0].revision` de `ignore_changes` ([Nombre de revisión de la API](#nombre-de-revisión-de-la-api)). **Esa revisión no recibe tráfico**: el CD fija el tráfico por revisión. Verificar esa revisión, incluida su conexión a PostgreSQL, **antes** de promover el tráfico con `gcloud run services update-traffic federala-prod-api --region=southamerica-east1 --to-revisions=<revisión nueva>=100` |
| Jobs `federala-prod-expirations` y `federala-prod-migrate` | `run.tf` | Terraform. Toma efecto en la próxima ejecución |
| Job temporal de `infra/postgres` | `--update-secrets=…:<N>` | En el comando de cada ejecución |

**Otros secretos** (claves sin estado compartido): cargar la versión nueva, mover los consumidores, verificar, **deshabilitar** la versión anterior (`gcloud secrets versions disable`, reversible) y destruirla solo después de un período de observación. Hoy no hay otro secreto en uso: `jwt-secret` no tiene consumidores.

**Credenciales de PostgreSQL** (`database-url-app`, `database-url-migrate`). La URL contiene la contraseña de un rol y PostgreSQL admite **una sola contraseña por rol**. Cambiarla invalida la anterior de inmediato para las conexiones nuevas: las abiertas siguen funcionando, pero una instancia que escala, un reinicio del pool o la próxima ejecución de un Job con la versión vieja fallan al autenticar. No hay transición con dos contraseñas válidas a la vez, así que el cambio se hace en una ventana controlada y corta:

1. **Preparar:** sin migraciones en curso y con el Scheduler pausado. Generar la contraseña nueva como en [infra/postgres/README.md](../../../postgres/README.md#1-generar-credenciales) y cargar la URL completa como versión nueva (`add_version`). Nadie la usa todavía.
2. **Cambiar la contraseña** del rol con el modo `set-passwords` del Job temporal, apuntando a la versión nueva (`--update-secrets=…:<N+1>`) y con el acceso temporal a los secretos del procedimiento original. Desde ese momento, las conexiones nuevas con la versión anterior fallan.
3. **Mover los consumidores** de inmediato: cambiar la versión en `run.tf` y quitar `template[0].revision` de `ignore_changes` ([motivo](#nombre-de-revisión-de-la-api)), `plan` (solo cambios de versión de secreto y el nombre de revisión de la API a `null`) y `apply`. Dejar ese cambio preparado y revisado antes del paso 2. El `apply` crea una revisión nueva de la API **sin tráfico**.
4. **Verificar la revisión nueva antes de promover el tráfico:** smoke contra esa revisión (`/health`, contrato de sesión y consulta a PostgreSQL). Solo si esa verificación pasa, pasar el tráfico al 100 % con `gcloud run services update-traffic`.
5. **Verificar el servicio ya promovido:** `check-logins` del Job temporal con la versión nueva, el smoke del CD contra la API (incluye la consulta a PostgreSQL) y, para `federala_migrate`, la próxima ejecución de `migrate`. Retirar el acceso temporal del Job.
6. **Retirar la versión anterior:** deshabilitarla cuando ninguna revisión con tráfico ni Job la referencie; destruirla después del período de observación. Las revisiones viejas de la API que la referencian dejan de poder arrancar: el rollback a esas revisiones ya no es posible.

Si el paso 3 o el 4 fallan, la recuperación es terminar de mover los consumidores a la versión nueva y verificar la revisión nueva antes de darle tráfico, no volver a la anterior: la contraseña vieja ya no es válida.

**Baja futura de `jwt-secret`.** Sin consumidores desde I1.2. Cuando no se considere volver a la autenticación anterior: deshabilitar la versión 1, observar, destruirla, y quitar el contenedor de `locals.tf` (requiere desactivar antes `deletion_protection` en un `apply` separado). No está hecho.

## Artifact Registry

- Repositorio `federala-backend`, `DOCKER`, `STANDARD_REPOSITORY`, en `southamerica-east1`. Alojará `api` y `migrate`: `southamerica-east1-docker.pkg.dev/cclf-produccion/federala-backend/{api,migrate}`.
- `immutable_tags = true`: un tag publicado no se puede mover ni borrar. Coincide con el CD, que publica con el SHA del commit y nunca mueve un tag.
- **Sin políticas de limpieza.** La retención futura debe conservar los digests que se usan para rollback (el preflight registra los de la API y los Jobs vigentes) y verificar antes cómo interactúan las políticas `KEEP` y `DELETE` con los tags inmutables. Conviene empezar en modo de prueba (`cleanup_policy_dry_run`).

## Workload Identity Federation

| Elemento | Valor |
|---|---|
| Pool | `github-actions` |
| Provider | `federala-production`, issuer `https://token.actions.githubusercontent.com` |
| Cuenta | `federala-prod-deployer` |
| Vínculo | `roles/iam.workloadIdentityUser` para `principalSet://…/workloadIdentityPools/github-actions/attribute.repository_id/967754173` |

La condición del provider exige, con IDs numéricos que no cambian si se renombra la organización o el repositorio:

- `repository_owner_id == '330195578'` y `repository_id == '967754173'` (La-Federala-UTN-FRLP/Club-La-Federala, mismos IDs que staging);
- `ref == 'refs/heads/main'`;
- `workflow_ref == 'La-Federala-UTN-FRLP/Club-La-Federala/.github/workflows/production-cd.yml@refs/heads/main'`;
- `event_name == 'workflow_dispatch'`;
- `environment == 'produccion-gcp'`.

Todos los campos de la condición están mapeados como atributos, como exige la documentación. Si un job no declara un environment, el token no trae ese claim, el mapeo falla y el intercambio se rechaza.

**Environment `produccion-gcp` (I1.4.1, PR #453).** Es exclusivo del despliegue en GCP: no se comparte con el environment de otras integraciones del repositorio (por ejemplo, Vercel), que tienen sus propias reglas y no deben poder satisfacer la condición de WIF ni quedar bloqueadas por ella.

- el workflow debe llamarse exactamente `production-cd.yml` y ejecutarse desde `main` por `workflow_dispatch`;
- **cada job que se autentica en Google Cloud** declara `environment: produccion-gcp`: `publish`, `migrate`, `deploy` y `hosting`. Los jobs sin credenciales (`guard`, CI, `build-hosting`) no lo declaran.

**Configuración manual en GitHub** (Settings → Environments → New environment `produccion-gcp`). No la administra Terraform:

| Regla | Valor |
|---|---|
| Required reviewers | Al menos un revisor del equipo de infraestructura |
| Prevent self-review | Activado: quien dispara el workflow no puede aprobarlo |
| Deployment branches and tags | *Selected branches and tags*, solo `main` |
| Allow administrators to bypass configured protection rules | Desactivado |
| Secrets y variables del environment | Ninguno: la autenticación es solo por WIF |

**Prevent self-review.** En la revisión del PR #455, SantiTalavera confirmó que el equipo activó *Prevent self-review* en GitHub. Este README registra esa confirmación del equipo; no afirma una verificación independiente de la configuración efectiva del environment.

Cambiar el nombre del environment exige cambiar a la vez `local.github.environment`, aplicar (actualiza la condición del provider en el mismo recurso) y actualizar `production-cd.yml`. Hasta aplicar, los tokens con el environment nuevo se rechazan; después, los del anterior.

Diferencia con staging: allí solo `publish` declara el environment. En producción la condición lo exige en todos los jobs con acceso a GCP.

## Matriz IAM

| Identidad | Recurso | Rol | Justificación |
|---|---|---|---|
| `federala-prod-web` | Bucket `federala-prod-files-915515912600` | `roles/storage.objectUser` | Subir, leer y borrar documentos |
| `federala-prod-web` | Cuenta `federala-prod-web` (sí misma) | `federalaUrlSigner` (solo `signBlob`) | Firmar URLs V4 sin clave |
| `federala-prod-web` | `database-url-app` | `roles/secretmanager.secretAccessor` | `DATABASE_URL` de la API |
| `federala-prod-expirations` | `database-url-app` | `roles/secretmanager.secretAccessor` | `DATABASE_URL` del Job de vencimientos |
| `federala-prod-migrate` | `database-url-migrate` | `roles/secretmanager.secretAccessor` | `DATABASE_URL` y `DIRECT_URL` de las migraciones |
| `federala-prod-deployer` | Repositorio `federala-backend` | `roles/artifactregistry.writer` | Publicar `api` y `migrate`, listar tags |
| `federala-prod-deployer` | Cuentas web, migrate y expirations | `roles/iam.serviceAccountUser` | Publicar revisiones con esas identidades |
| `federala-prod-deployer` | Servicio `federala-prod-api` | `roles/run.developer` y `roles/run.invoker` | Actualizar la imagen y hacer el smoke. Solo cuando el servicio existe |
| `federala-prod-deployer` | Jobs `federala-prod-migrate` y `federala-prod-expirations` | `roles/run.developer` | Actualizar la imagen y, en migrate, ejecutar el Job. Solo cuando cada Job existe |
| `federala-prod-scheduler` | Job `federala-prod-expirations` | `roles/run.invoker` | Disparar ese Job y ningún otro |
| Agente `service-915515912600@gcp-sa-cloudscheduler` | Cuenta `federala-prod-scheduler` | `roles/iam.serviceAccountTokenCreator` | Firmar el token con el que Scheduler llama al Job |
| Repositorio de GitHub (`principalSet`) | Cuenta `federala-prod-deployer` | `roles/iam.workloadIdentityUser` | CD sin claves, solo en el contexto de la condición |
| `federala-prod-pg-bootstrap` | Ninguno | Ninguno permanente | Acceso temporal fuera de Terraform ([infra/postgres](../../../postgres/README.md)) |
| `federala-prod-admin-bootstrap` | Ninguno | Ninguno permanente | Acceso temporal a `database-url-app` fuera de Terraform ([primer administrador](#inicialización-del-primer-administrador)) |

- Todos los vínculos son aditivos (`*_iam_member`): no reemplazan permisos existentes. No hay Owner, Editor ni roles administrativos del proyecto.
- **Se priorizan los permisos sobre cada recurso.** La excepción justificada es `roles/firebasehosting.admin` del deployer **sobre el proyecto** (`iam.tf`, T10): Firebase Hosting no admite IAM por sitio, y ese rol solo incluye permisos de Hosting. Cualquier otra excepción requiere la misma justificación.
- Firebase Hosting sigue para T12.

## Cloud Run, Jobs y Scheduler

Los tres digests viven en `locals.tf` (`migrate_image`, `api_image`, `frontend_origin`). Vacío significa que el recurso no está en el plan. No hay imagen de relleno.

| Recurso | Cuando se crea | Configuración |
|---|---|---|
| `federala-prod-migrate` | `migrate_image` es un digest `migrate@sha256` | 1 vCPU, 1 GiB, 1 tarea, 0 reintentos, 900 s, Direct VPC egress `private-ranges-only`, identidad `federala-prod-migrate`. Sin comando: usa el CMD de la imagen (`prisma migrate deploy`). `DATABASE_URL` y `DIRECT_URL` desde `database-url-migrate:1` |
| `federala-prod-api` | `api_image` es un digest `api@sha256` y `frontend_origin` es un origen `https` sin ruta | Gen2, 1 vCPU, 1 GiB, mínimo 0, máximo 2, concurrencia 10, timeout 60 s, startup CPU boost, CPU solo durante el request, identidad `federala-prod-web`, mismo egress. Ingress público. Invoker IAM deshabilitado, como staging: la aplicación autentica con la sesión (`__session`) guardada en PostgreSQL. `DATABASE_URL` desde `database-url-app:1`, `STORAGE_PROVIDER=gcs`, `GCS_BUCKET` del bucket de documentos, `NODE_ENV=production`, `GOOGLE_CLOUD_PROJECT` |
| `federala-prod-expirations` | Junto con la API | 1 vCPU, 512 MiB, 1 tarea, 0 reintentos, 600 s, mismo egress, identidad `federala-prod-expirations`, la misma imagen `api`, comando `node dist/jobs/runExpirations.js`, `DATABASE_URL` desde `database-url-app:1` |
| `federala-prod-expirations-daily` | Junto con la API | `0 9 * * *`, `America/Argentina/Buenos_Aires`, **pausado**. Cero reintentos, por los valores predeterminados de GCP ([política](#reintentos-del-scheduler)). Activarlo es cambiar `paused` a `false` en `run.tf` y aplicar, después de la comprobación obligatoria de esa sección |

Terraform crea cada recurso con el digest escrito en `locals.tf` y después ignora la imagen. En la API también ignora el tráfico y el nombre de revisión. GitHub Actions puede publicar digests nuevos sin que el próximo `apply` los revierta, siempre que el workflow solo actualice la imagen y el tráfico, como hace el CD de staging (`--update-env-vars`, sin reemplazar variables ni secretos). Borrar el digest de `locals.tf` no destruye el recurso: `prevent_destroy` y `deletion_protection` lo impiden.

### Convergencia con el CD y con GCP (T11.5.C)

El 30/12/2026, un plan productivo posterior a T11.5.A propuso 2 recursos a crear (los del uptime check) y **2 a modificar** ajenos a ese objetivo. T11.5.C.1 y T11.5.C.2 los analizaron en modo de solo lectura (evidencia del responsable):

| Recurso | Diferencia | Origen |
|---|---|---|
| `google_cloud_run_v2_service.api[0]` | `template[0].revision`: `federala-prod-api-00002-pun` → `null`. Misma imagen y 100 % del tráfico en esa revisión | El CD despliega con `gcloud run deploy --tag=candidate`, y con `--tag` gcloud fija el nombre de la revisión en la plantilla |
| `google_cloud_scheduler_job.expirations[0]` | `retry_config`: `[]` → un bloque con `retry_count = 0`. Mismo horario; sigue pausado | GCP no devuelve la configuración de reintentos y el provider no envía un `retry_count` en cero |

El resto de las diferencias inspeccionadas eran representaciones de valores vacíos y metadatos. Cloud SQL mostró `settings.version` de 15 a 21, sin modificaciones propuestas. Esto no autoriza a ignorar derivas futuras: cada una se analiza por separado.

T11.5.C.3 corrigió las dos en `run.tf` (PR #469, AI-086).

**Resultado (31/12/2026, evidencia del responsable).** El plan generado después del merge propuso **2 a crear, 0 a modificar y 0 a destruir**. T11.5.C.7 comparó las derivas administrativas: las 7 detectadas eran idénticas a las 7 ya inspeccionadas, sin derivas nuevas por revisar. Después del `apply`, la API siguió en `federala-prod-api-00002-pun` y el Scheduler, pausado.

Esto demuestra la corrección para **ese plan**, no para cualquier plan futuro. Siguen vigentes las limitaciones de las dos secciones siguientes: no se probó un cambio de plantilla de la API ni la detección de reintentos cargados por fuera.

| Responsable | Qué administra en la API |
|---|---|
| Terraform | Identidad, variables, secretos, red, ingress, recursos, escalado, concurrencia, timeouts, IAM y protecciones |
| GitHub Actions | Imagen, tráfico y nombre de revisión. También `client` y `client_version`, que escribe gcloud |

#### Nombre de revisión de la API

`template[0].revision` está en `ignore_changes`: sin eso, cada deploy del CD haría que el siguiente `apply` creara una revisión solo para borrar el nombre. Se ignora ese atributo y no `template` completo, para seguir detectando cambios de configuración.

**Limitación.** `ignore_changes` conserva el nombre actual también cuando cambia otra parte de la plantilla. El provider 8.12.0 envía la plantilla con ese nombre, y Cloud Run rechaza una configuración distinta con el nombre de una revisión existente: `409 Revision named ... with different configuration already exists` ([issue #13410](https://github.com/hashicorp/terraform-provider-google/issues/13410)). El plan no lo anticipa: el error aparece en el `apply`.

Todo cambio de la plantilla (variables, versiones de secretos, recursos, escalado por revisión, red, timeouts) necesita un plan específico:

1. En el mismo cambio, quitar `template[0].revision` de `ignore_changes`. No declarar un nombre fijo.
2. Revisar que el plan muestre solo el cambio buscado y `revision` a `null`. Así Cloud Run genera un nombre nuevo.
3. Aplicar sin un deploy del CD en curso. La revisión nueva no recibe tráfico: verificarla antes de promoverla, como en [Rotación de secretos](#rotación-de-secretos).
4. Volver a agregar `template[0].revision` a `ignore_changes` y confirmar con otro plan que no haya diferencias en la API.

Este procedimiento surge del código del provider y de los reportes del issue. No se probó en este proyecto y no garantiza que se eviten todos los conflictos 409.

#### Reintentos del Scheduler

**Política: cero reintentos.** Si un disparo falla, el siguiente intento es el del próximo horario programado. En GCP, `retryCount` y `maxRetryDuration` valen 0 por defecto, y con ambos en 0 [no hay reintentos](https://cloud.google.com/scheduler/docs/configuring/retry-jobs). Por eso `run.tf` no declara `retry_config`.

**Limitación.** Terraform ya no declara la política. Según el código del provider, un plan debería mostrar un `retry_config` cargado por fuera, porque el bloque no es `Computed`; no se probó. Pero el `apply` podría no corregirlo: sin el bloque, el provider no incluye `retryConfig` en la petición. No hay `ignore_changes` sobre `retry_config`.

**Comprobación obligatoria antes de activar el Scheduler** (solo lectura). Repetirla después del `apply` que lo active:

```bash
gcloud scheduler jobs describe federala-prod-expirations-daily \
  --project=cclf-produccion --location=southamerica-east1 \
  --format='yaml(state,schedule,timeZone,retryConfig)'
```

- `retryConfig.retryCount`: ausente o `0`.
- `retryConfig.maxRetryDuration`: ausente o `0s`.

Con cualquier otro valor, no activar: hay que corregirlo primero con autorización del responsable.

### Orden

1. `apply` con los tres valores vacíos: habilita Scheduler y los cuatro vínculos IAM que no dependen de una imagen.
2. Escribir solo `migrate_image`, aplicar y ejecutar el Job. Recién ahí corre Prisma.
3. `verify-post` con el Job administrativo temporal, que sigue fuera de Terraform.
4. Escribir `api_image` y `frontend_origin`, y aplicar. Eso crea la API, el Job de vencimientos y el Scheduler pausado.
5. El CD actualiza las imágenes ([`production-cd.yml`](#cd-de-producción-production-cdyml)). Este stack no se modifica para cada deploy.

Sin `frontend_origin` la API no se crea: en `production` el proceso exige `FRONTEND_URL` y el origen del frontend productivo todavía no está definido.

### CD de producción (`production-cd.yml`)

Cuatro operaciones manuales (`workflow_dispatch` desde `main`): `publish`, `migrate`, `deploy` y `hosting`. Cada job que se autentica con GCP declara `environment: produccion-gcp` y usa WIF con `federala-prod-deployer`. Hay una sola ejecución productiva a la vez. El workflow nunca crea servicios ni Jobs: si no existen, falla.

| Operación | Entrada | Qué hace |
|---|---|---|
| `publish` | — | Corre backend-ci, docker-ci y Trivy sobre el SHA de `main`, y publica `api` y `migrate` con tag = SHA completo (`<sha>-<run_id>` si el tag ya existe, porque los tags son inmutables). El resumen de la ejecución informa los digests |
| `migrate` | `image` = `…/federala-backend/migrate@sha256:…` | Actualiza solo la imagen de `federala-prod-migrate`, lo ejecuta y falla si la ejecución no termina bien |
| `deploy` | `image` = `…/federala-backend/api@sha256:…` y `migrations_verified` marcado | Comprueba la correspondencia con las migraciones. Despliega una revisión sin tráfico, ejecuta el smoke, la promueve al 100 %, vuelve a ejecutar el smoke y actualiza la imagen de `federala-prod-expirations`. El resumen informa la revisión anterior, para el rollback |
| `hosting` | — | Compila el frontend sin credenciales y lo publica en Firebase Hosting. Ver [Operación `hosting`](#operación-hosting-de-production-cdyml) |

**Smoke (`smoke-backend.sh`, compartido con staging).** Sin credenciales de la aplicación:

- `/health` 200 con `X-Request-Id` y `no-store`;
- contrato de sesión: `/api/lotes` sin cookie → 401; escritura sin cabecera CSRF → 403; logout con `Origin` del sitio → 204 (confirma `FRONTEND_URL`);
- **PostgreSQL (#416):** `/api/lotes` con una cookie `__session` aleatoria de formato válido (32 bytes en base64url, 43 caracteres). `authenticate` la busca en la tabla `Sesion` (`validarSesion`, `findUnique`); como no existe, se exige 401 `UNAUTHORIZED`. Si la base no responde, el error va al handler (500) y el smoke falla, igual que ante un corte de conexión. Es una lectura: no crea registros y la credencial no se imprime.

No prueba un login real.

El workflow rechaza un digest de otro repositorio o del tipo de imagen equivocado. El orden es `publish` → `migrate` (con el digest `migrate`) → `verify-post` → `deploy` (con el digest `api` del mismo commit).

**Correspondencia API/migraciones.** `deploy` lee los tags que `publish` les puso a las imágenes (`<sha>` o `<sha>-<run_id>`). Exige tres cosas:

- que la imagen `api` y la imagen vigente de `federala-prod-migrate` sean del mismo commit;
- que la última ejecución del Job haya usado esa imagen;
- que esa ejecución haya terminado bien.

Si no se cumplen, falla antes de tocar el servicio (`.github/scripts/cd/check-release-match.sh`). Las operaciones siguen siendo independientes: se puede volver a ejecutar `migrate`, `deploy` o `hosting` por separado.

**Despliegue parcial y recuperación.** Las migraciones nunca se revierten automáticamente.

| Falla | Estado | Qué hacer |
|---|---|---|
| Antes de promover (correspondencia, candidata o smoke de la candidata) | El tráfico sigue al 100 % en la revisión anterior. La candidata queda sin tráfico | Revisar el error y volver a ejecutar `deploy` |
| Smoke después de promover | El workflow devuelve automáticamente el tráfico a la revisión anterior. El Job de vencimientos no se tocó | Revisar los logs de la revisión nueva antes de reintentar |
| Job de vencimientos, después de promover y verificar la API | **Despliegue parcial:** la API nueva sirve el 100 %. El Job puede no haberse actualizado, o haberse actualizado y fallar la verificación posterior. El workflow queda fallido. El resumen distingue ambos casos y, si puede leerlos, informa el tráfico de la API, la imagen esperada, la imagen efectiva y el resultado de las comprobaciones de configuración | Ver [Fallo del Job de vencimientos tras promover la API](#fallo-del-job-de-vencimientos-tras-promover-la-api) |
| Rollback manual de la API | — | `gcloud run services update-traffic federala-prod-api --region=southamerica-east1 --to-revisions=<revisión anterior del resumen>=100` |

Volver a una API anterior sobre un esquema ya migrado solo es seguro si las migraciones fueron compatibles hacia atrás.

#### Fallo del Job de vencimientos tras promover la API

No hay reversión automática: la API queda promovida y las migraciones aplicadas. Revertir la API solo por este fallo dejaría una versión anterior sobre el esquema nuevo. El resumen lo arma `report-partial-expirations.sh` (solo lectura): no ejecuta el Job ni modifica el Scheduler.

1. **Leer el resumen** de la ejecución (sección "Despliegue parcial"). Distingue:
   - **fallo de actualización:** `gcloud run jobs update` no llegó a aplicarse; el Job suele conservar la imagen anterior;
   - **fallo de verificación posterior:** el update se ejecutó; la imagen puede haber cambiado y el comando, la identidad o los límites pueden no coincidir;
   - **estado indeterminado:** no se pudo leer el Job; no se puede afirmar cuál de los dos casos ocurrió.
2. **Verificar** tráfico, imagen y configuración, aunque el resumen ya los haya informado:
   ```bash
   gcloud run services describe federala-prod-api --region=southamerica-east1 --format='value(status.traffic)'
   gcloud run jobs describe federala-prod-expirations --region=southamerica-east1
   ```
   La imagen debe ser el digest `api` desplegado; el comando, `node dist/jobs/runExpirations.js`; la identidad, `federala-prod-expirations`.
3. **Recuperar** según el escenario:
   - **Actualización fallida** y el Job sigue con la imagen anterior: volver a ejecutar `deploy` con el mismo digest, o desde Cloud Shell `gcloud run jobs update federala-prod-expirations --region=southamerica-east1 --image=<digest api>` y verificar comando e identidad.
   - **Verificación fallida** con la imagen ya correcta: no repetir a ciegas el update de imagen. Restaurar comando, identidad o límites si cambiaron, y volver a verificar con `describe`.
   - **Estado indeterminado:** describir el servicio y el Job antes de cualquier cambio. Recién entonces decidir si hace falta actualizar la imagen o corregir la configuración.
4. **No ejecutar el Job** como prueba. El CD no modifica el Scheduler. Con el Scheduler pausado el Job no corre solo; si estuviera activo, pausarlo hasta recuperar, porque una imagen o configuración incorrecta podría no ser compatible con el esquema migrado.

**Instancias.** La API tiene `max_instance_count = 2` en la plantilla (por revisión) y además a nivel de servicio, como tope combinado de las revisiones con tráfico. En un deploy, el peor caso es 2 instancias de tráfico más 2 de la candidata, que da 20 conexiones de Prisma, más 5 del Job de vencimientos: queda dentro del límite de 30 de `federala_app`.

**IA.** El backend no tiene un flag para deshabilitar el resumen generativo. La configuración (`VERTEX_PROJECT`, `VERTEX_LOCATION`, `AI_SUMMARY_MODEL`) se valida solo cuando se pide un resumen. Como este stack no define `VERTEX_PROJECT` ni habilita Vertex AI, `POST /api/reportes/resumen` responde `502 AI_UNAVAILABLE` y registra un error de configuración. Los reportes tradicionales no dependen de esa configuración.

**Antes de la primera ejecución:** crear en GitHub el environment `produccion-gcp` con la [configuración manual](#workload-identity-federation) y aplicar Terraform con la condición actualizada. La condición de WIF rechaza cualquier token sin ese environment.

## Firebase Hosting (T10)

| Pieza | Estado |
|---|---|
| APIs `firebase.googleapis.com` y `firebasehosting.googleapis.com` | En `locals.tf` (Terraform) |
| Firebase en el proyecto y sitio `cclf-produccion` | **Hecho fuera de Terraform**, con Firebase CLI (ver abajo). `hashicorp/google` 8.12.0 no tiene `google_firebase_project` ni `google_firebase_hosting_site`, que solo existen en `google-beta`, y no se usa ese provider. URL: `https://cclf-produccion.web.app` |
| `roles/firebasehosting.admin` para `federala-prod-deployer` | En `iam.tf`, sobre el proyecto: Hosting no admite IAM por sitio |
| `frontend_origin = "https://cclf-produccion.web.app"` | En `locals.tf`. Es el `FRONTEND_URL` de la API (cuando se cree) y el origen CORS del bucket |
| CORS del bucket de documentos | `storage.tf`: solo `GET` desde ese origen, `Content-Type`, 3600 s, igual que staging. El bucket sigue privado (URLs firmadas) |
| Configuración de Hosting | `firebase.production.json` (raíz): sitio `cclf-produccion`, publica `frontend/dist`. Primero el rewrite `/api{,/**}` → Cloud Run `federala-prod-api` (`southamerica-east1`) y después el fallback SPA a `/index.html`. Mismo modelo que `firebase.json` de staging, sin headers propios |
| Build del frontend | `npm run build:hosting` (modo `hosting`: ignora los `.env` y valida los flags), con los mocks en `false`. La API no se configura: el frontend llama a `/api` en su propio origen |

### Arquitectura same-origin

```
navegador ──https://cclf-produccion.web.app──> Firebase Hosting
                                                 ├─ /api, /api/** ──> Cloud Run federala-prod-api (southamerica-east1)
                                                 └─ resto ──────────> /index.html (SPA)
```

- El navegador nunca ve la URL `run.app`: el bundle no la contiene y el build lo rechaza si aparece.
- La sesión viaja en la cookie `__session`, la única que Firebase Hosting reenvía a Cloud Run. Las escrituras exigen la cabecera CSRF y un `Origin` igual a `FRONTEND_URL`.
- El orden de los rewrites importa: gana el primero que coincide. `deploy-hosting.sh` rechaza la configuración si el de `/api` no es el primero o no apunta a `$SERVICE`/`$REGION`.
- Solo `web.app` funciona. `https://cclf-produccion.firebaseapp.com` sirve el mismo sitio, pero su `Origin` no coincide con `FRONTEND_URL` (escrituras rechazadas) ni con el CORS del bucket.
- La API sigue siendo pública en su URL `run.app` (ingress público, invoker IAM deshabilitado). El rewrite no la reemplaza como frontera de seguridad: la autenticación es de la aplicación.

### Incorporación de Firebase (hecha, una sola vez)

Se hizo con Firebase CLI y una cuenta con permisos de administración del proyecto. Queda registrada para reconstruir el entorno:

```bash
firebase projects:addfirebase cclf-produccion
# Comprobar el sitio antes de crearlo: al agregar Firebase puede existir ya un sitio con el ID del proyecto.
firebase hosting:sites:list --project cclf-produccion
# Solo si cclf-produccion no aparece en la lista:
firebase hosting:sites:create cclf-produccion --project cclf-produccion
```

Firebase exige el plan Blaze, que hoy está cubierto por la prueba gratuita de Google Cloud. No se crearon Auth, Firestore, Functions ni App Hosting.

### Operación `hosting` de `production-cd.yml`

No recibe inputs además de `operation`.

| Job | Credenciales | Qué hace |
|---|---|---|
| `frontend-ci` | Ninguna | El mismo workflow que corre en los PR |
| `build-hosting` | Ninguna | `.github/scripts/cd/build-hosting.sh`: `npm ci` y `npm run build:hosting` con los mocks en `false`. Rechaza un bundle que contenga `run.app` o `localhost:3000` y genera `SHA256SUMS`. Es el mismo procedimiento que el `build-web` de staging. Artefacto con retención de 1 día |
| `hosting` | `environment: produccion-gcp`, WIF | 1. Verifica `SHA256SUMS` del artefacto. 2. Comprueba que `federala-prod-api` exista y obtiene su URL: sin ella el rewrite no tendría destino y no se publica nada. 3. Lee la versión publicada (para el rollback). 4. **Antes de publicar**, `smoke-backend.sh` contra la URL `run.app` de la API, con `Origin` = `https://cclf-produccion.web.app`: `/health`, contrato de sesión y PostgreSQL. Si falla, no se publica. 5. `deploy-hosting.sh` con `FIREBASE_CONFIG=firebase.production.json`: vuelve a verificar los checksums y el rewrite, ejecuta `firebase deploy --only hosting --project cclf-produccion --config firebase.production.json`, comprueba que haya una versión nueva y ejecuta `verify-hosting.sh` |

`verify-hosting.sh` comprueba sobre `https://cclf-produccion.web.app`:

- que el index y el asset principal servidos sean los del build (sha256);
- que `/reportes` devuelva el index (rewrite SPA);
- que `/api/lotes` sin sesión responda 401 con `Cache-Control: no-store`;
- que una escritura sin cabecera CSRF responda 403 `CSRF_REJECTED`;
- que el logout con `Origin` y cabecera CSRF responda 204. Si falla, revisar `FRONTEND_URL` del servicio.

No prueba un login real ni el paso de la cookie: eso se comprueba a mano después del despliegue.

La comprobación previa valida la API; la posterior, el camino a través de Firebase (rewrite y cabeceras). Solo la segunda puede fallar con el sitio ya publicado: ver [Rollback](#rollback).

- **Protecciones:** mantiene las del resto del workflow (guard de origen, concurrencia `production-cd` y environment). El guard rechaza una imagen en `hosting`.
- **Staging:** `deploy-hosting.sh` y `verify-hosting.sh` son compartidos. Staging no define `FIREBASE_CONFIG` y usa `firebase.json`. Los tests de `cd-scripts.test.sh` cubren ese caso por defecto; la variante de producción no tiene test propio.

**Permisos.** El deployer solo recibe `roles/firebasehosting.admin`, más `roles/run.developer` sobre `federala-prod-api` (de `run.tf`), que alcanza para el `describe` previo.
- Staging además tiene `roles/serviceusage.apiKeysViewer`. No se otorga de forma preventiva: agregarlo solo si la primera publicación lo exige.
- El workflow consulta la API de Hosting con `x-goog-user-project`. Si esa llamada devuelve 403 por consumo de servicio, el permiso faltante es `serviceusage.services.use`.
- Si `firebase deploy` rechaza el rewrite a Cloud Run por permisos, revisar qué permiso de Cloud Run pide antes de ampliar roles.

### Rollback

Hosting y la API se revierten por separado.

- **Hosting:** el resumen del job informa la versión anterior. Se restaura desde la consola de Firebase (Hosting → historial de versiones → Revertir) o ejecutando `hosting` sobre un commit anterior de `main`. Cada versión de Hosting incluye su configuración, así que revertir restaura también sus rewrites.
- **Si `verify-hosting.sh` falla después de publicar:** la versión nueva ya está en vivo y no hay reversión automática. El step "Recuperación de Hosting" deja en el resumen la versión publicada y la anterior. Pasos:
  1. Revertir en la consola a la versión anterior del resumen (si es `ninguna`, no hay a cuál volver: corregir y publicar de nuevo).
  2. Comprobar a mano `https://cclf-produccion.web.app/` y `/api/lotes` (401).
  3. Revisar el error de `verify-hosting.sh`: un index o asset distinto apunta a la caché o a una publicación concurrente; un fallo de `/api` apunta al rewrite o a la API.
  4. Corregir y volver a ejecutar `hosting`.
- **API:** con `deploy` (reversión automática de tráfico si falla el smoke) o devolviendo el tráfico a la revisión anterior.
- **Compatibilidad:** frontend y API comparten el contrato de sesión (`__session`, CSRF). Antes de revertir uno solo, comprobar que la versión que queda del otro sea compatible.
- La primera publicación no tiene versión anterior (`ninguna`).

### Orden de despliegue

1. `apply`: APIs, CORS del bucket y el rol de Hosting del deployer.
2. Crear el environment `produccion-gcp` en GitHub y aplicar la condición de WIF.
3. `publish` → `migrate` → `verify-post`. Después, escribir `api_image` y aplicar: así se crean la API (con `FRONTEND_URL=https://cclf-produccion.web.app`) y el Job de vencimientos.
4. `deploy` cuando haya una versión nueva de la API.
5. `hosting`. Siempre después de que exista la API. Si un cambio afecta el contrato entre frontend y API, primero `deploy` y después `hosting`.

### Dependencias pendientes

- `federala-prod-api` debe existir antes de `hosting`.
- El environment `produccion-gcp` de GitHub.
- Primer administrador (#403): ver [Pendientes antes del Go-Live](#pendientes-antes-del-go-live).

## Cloud Monitoring (T11)

`monitoring.tf` define el canal email, un dashboard y las alertas, usando solo métricas de sistema de Google Cloud y el log de plataforma de Cloud Scheduler. No hay métricas personalizadas, métricas basadas en logs, sinks ni exportaciones. Habilita `monitoring.googleapis.com` en `local.services`.

### Recursos y dependencias

| Recurso | Se crea | Notas |
|---|---|---|
| Canal email `Federala Prod - Alertas por email` | Si `alert_email` no está vacío | La dirección va en `terraform.tfvars` (ignorado por Git). Sin canal, las políticas solo abren incidentes en la consola |
| Dashboard `La Federala - Producción` | Siempre | Se muestra vacío mientras los recursos no existan |
| 4 políticas de Cloud SQL | Siempre | La instancia ya existe |
| 3 políticas de la API, la del Job de vencimientos y la del Scheduler | Con `local.create_api` (`run.tf`) | Sin API, Job ni Scheduler, no se crean: no hay alertas sobre recursos inexistentes |
| Uptime check de la API y su política | Con `local.create_api` y `local.api_health_path` no vacío | Ruta `/health`. Aprovisionados el 31/12/2026 |

Todos están aprovisionados: canal, dashboard, uptime check y **10 políticas permanentes habilitadas**, sin políticas temporales (inventario del responsable, 31/12/2026).

### Ausencia de datos

Ninguna política define `evaluation_missing_data`. La falta de datos (sin tráfico, sin ejecuciones o un recurso todavía inexistente) no abre incidentes. No se garantiza que un incidente ya abierto se cierre en cuanto dejan de llegar datos: Monitoring puede mantenerlo abierto hasta recibir valores que no cumplan la condición o hasta su cierre automático (24 h en la política del Scheduler; el valor por defecto de Monitoring en las demás). Si la métrica desaparece, por ejemplo porque la API deja de recibir tráfico, el incidente se revisa y se cierra a mano.

### Umbrales iniciales

| Política | Métrica | Agregación | Condición | Severidad |
|---|---|---|---|---|
| Cloud SQL - CPU | `cloudsql.googleapis.com/database/cpu/utilization` (gauge, fracción 0-1) | Media por minuto | > 0,8 durante 10 min | WARNING |
| Cloud SQL - Conexiones | `cloudsql.googleapis.com/database/postgresql/num_backends` (gauge, por base) | Media por minuto, suma de todas las bases | Valor alineado > 34,5 durante 5 min | WARNING |
| Cloud SQL - Disco | `cloudsql.googleapis.com/database/disk/utilization` (gauge, fracción) | Media por minuto | > 0,8 durante 10 min | WARNING |
| Cloud SQL - Disco cerca del límite | `cloudsql.googleapis.com/database/disk/bytes_used` (gauge, bytes) | Media por minuto | > 80 % de `disk_autoresize_limit` (32 GiB) durante 10 min | ERROR |
| Cloud Run - HTTP 5xx | `run.googleapis.com/request_count` (delta, `response_code_class = 5xx`) | Suma en ventana de 5 min | > 5 | ERROR |
| Cloud Run - Latencia p95 | `run.googleapis.com/request_latencies` (delta, distribución, ms) | Percentil 95 en ventanas de 5 min | > 2000 ms durante 10 min | WARNING |
| Cloud Run - Memoria | `run.googleapis.com/container/memory/utilizations` (delta, distribución, fracción) | p99 por revisión, máximo entre revisiones | > 0,85 durante 5 min | WARNING |
| Job de vencimientos fallido | `run.googleapis.com/job/completed_execution_count` (delta, `result = failed`) | Suma en ventana de 5 min | > 0 | ERROR |
| Scheduler - Intento fallido | Log `AttemptFinished` con `severity >= ERROR` del job `federala-prod-expirations-daily` | Coincidencia de log; máximo 1 notificación cada 5 min; cierre automático a las 24 h | Cada intento fallido | ERROR |
| API - Uptime check | `monitoring.googleapis.com/uptime_check/check_passed` | `ALIGN_NEXT_OLDER` en 20 min; `REDUCE_COUNT_FALSE` por host | Más de 1 serie de checker en falso durante 60 s | CRITICAL |

Decisiones:

- **Conexiones.** El umbral no se compara con cada muestra, sino con la media por minuto (`ALIGN_MEAN`, 60 s) de cada base, sumada entre bases. Con muestras enteras de un minuto, `> 34,5` equivale en la práctica a `≥ 35`; si llegara más de una muestra por período, la media podría quedar por debajo de un pico real. `num_backends` informa una serie por base: la suma incluye `postgres` y `cloudsqladmin`, que también ocupan `max_connections` (50).
- **Disco.** `disk/utilization` se mide contra el tamaño aprovisionado en ese momento. Con crecimiento automático, el disco puede ampliarse y la utilización bajar, sin que eso avise del techo de 40 GB. Por eso se agrega una segunda política sobre los bytes usados frente a `disk_autoresize_limit`, que se toma de `database.tf`.
- **Latencia.** El p95 se calcula sobre ventanas de 5 minutos para que pocas solicitudes no produzcan picos aislados. Con mínimo 0 instancias, los arranques en frío entran en la medición. Si generan alertas sin falla real, subir el umbral o la ventana. El uptime check suma unas 3 solicitudes rápidas a `/health` cada 5 minutos: con poco tráfico pueden bajar el p95 y ocultar lentitud en otras rutas.
- **Job.** Solo se alerta el Job de vencimientos. El de migraciones lo ejecuta `production-cd.yml`, que ya falla de forma visible. Ambos aparecen en el dashboard.
- **Scheduler.** Mismo filtro de log que staging. El Scheduler está pausado, así que no hay intentos ni alertas hasta activarlo. La validación operativa de esa política queda pendiente de esa autorización.
- **Uptime.** La condición cuenta series de checkers en falso, no “regiones” como unidad. Con `SOUTH_AMERICA`, `USA_VIRGINIA` y `EUROPE`, la documentación vigente de Google describe un checker por cada una de esas regiones; `USA` sí agrupa tres. El 31/12/2026 se confirmaron tres series, una por región. El umbral `> 1` exige al menos dos series en falso.

### Dashboard

Tres filas de tres gráficos por componente:

- **Cloud Run:** solicitudes por clase, 5xx por código, latencia p50/p95/p99, CPU, memoria e instancias.
- **Cloud SQL:** CPU, memoria, conexiones por base, bytes usados frente a capacidad, utilización del disco y operaciones de lectura/escritura.
- **Jobs (vencimientos y migraciones):** ejecuciones por resultado, fallidas y en curso.

El gráfico "Jobs - Ejecuciones en curso" (`job/running_executions`) muestra cuántas ejecuciones están activas por Job. No es una métrica de duración: la duración de cada ejecución se consulta en su detalle en Cloud Run.

### Nombres de métricas

| Estado | Métricas |
|---|---|
| Usadas también en las políticas o el dashboard de staging | `request_count`, `request_latencies`, `container/instance_count`, `job/completed_execution_count`, `database/cpu/utilization`, `database/disk/utilization`, log `AttemptFinished` |
| Sin uso previo en este repositorio | `container/cpu/utilizations`, `container/memory/utilizations`, `job/running_executions`, `database/memory/utilization`, `database/disk/bytes_used`, `database/disk/quota`, `database/disk/read_ops_count`, `database/disk/write_ops_count`, `database/postgresql/num_backends`, `uptime_check/check_passed` |

Una revisión externa verificó todos los identificadores, de ambos grupos, contra el catálogo oficial de métricas de Google Cloud. En T11.1 el responsable comprobó la recepción de series de Cloud Run y Cloud SQL (CPU, memoria, latencia, solicitudes, conexiones y almacenamiento). La ausencia de series de errores o de Jobs sin ejecuciones recientes no es una falla del sistema de observabilidad. En T11.5.E (31/12/2026) comprobó también las de `uptime_check/check_passed`, desde tres ubicaciones. Un filtro o una agregación incorrectos no hacen fallar el `apply`: dejan un gráfico vacío o una política que nunca se dispara.

### Uptime check

El chequeo está **operativo** desde el 31/12/2026 (evidencia del responsable):

| Estado | Situación |
|---|---|
| Declarado en código | T11.5.A, PR #466. `google_monitoring_uptime_check_config.api` y `google_monitoring_alert_policy.uptime`, con `local.api_health_path = "/health"` |
| Aprovisionado en GCP | T11.5.D, 31/12/2026. Chequeo `projects/cclf-produccion/uptimeCheckConfigs/federala-prod-api-health-RADyFZI3AKM` y política `projects/cclf-produccion/alertPolicies/9576411766255191732` |
| Validado operativamente | T11.5.E, 31/12/2026. Configuración, vínculo entre política y chequeo, canal y recepción de series. La política no se disparó |

Series de `check_passed` recibidas en T11.5.E:

| Ubicación (`checker_location`) | Muestras | Último resultado |
|---|---|---|
| `usa-virginia` | 6 | `true` |
| `eur-belgium` | 6 | `true` |
| `sa-brazil-sao_paulo` | 6 | `true` |

Son 3 series y 18 muestras, sin series fallidas ni desactualizadas. La evidencia acredita el **último resultado** de cada ubicación, no el de las 18 muestras.

La política está habilitada, con severidad CRITICAL, y notifica al canal `projects/cclf-produccion/notificationChannels/9715376452248276212`. Su condición filtra por este chequeo.

`GET /health` es liveness público del backend (`Backend/src/app.ts`: `200 {"status":"ok"}`, `Cache-Control: no-store`). El responsable confirmó HTTP 200 contra la API productiva. El chequeo usa HTTPS, valida el certificado, método GET, acepta 2xx, timeout de 10 s y período de 300 s. El host sale de la URI de `federala-prod-api` (`federala-prod-api-kimxszfr5a-rj.a.run.app`), puerto 443. Regiones: `SOUTH_AMERICA`, `USA_VIRGINIA` y `EUROPE` (el mínimo de tres checkers según la documentación vigente). Con tres ubicaciones cada 5 minutos, la estimación teórica es de 25 920 solicitudes en 30 días.

**Qué no detecta.** `/health` no consulta la base ni otros servicios: si Cloud SQL se cae, sigue respondiendo 200 y este chequeo no avisa. Ese caso se ve en los errores 5xx de la API, si hay tráfico, y en el estado de la instancia.

Funcionamiento de la política:

- Período del chequeo 300 s y `alignment_period` 1200 s: la ventana de 20 min cubre varios ciclos y el desfase entre checkers. Es el patrón de las políticas de ejemplo de Google para `check_passed`.
- `ALIGN_NEXT_OLDER` conserva el último resultado booleano de cada serie.
- `REDUCE_COUNT_FALSE` cuenta series en falso, agrupadas por `project_id` y `host`.
- Umbral `COMPARISON_GT` 1: hacen falta al menos dos series en falso. Duración 60 s.
- Sin `evaluation_missing_data`: la ausencia de métricas no abre incidente. Si se recrea el chequeo, puede haber un intervalo sin series hasta el primer ciclo de checkers.
- Cada región seleccionada no equivale necesariamente a una única serie: la métrica se etiqueta por `checker_location`. Hoy hay una por región; volver a comprobarlo si cambian las regiones.
- **Tiempo de aviso estimado: entre 5 y 14 minutos** desde la caída. Son hasta 5 min para que fallen dos checkers, 1 min de duración, unos 2 min de demora de la métrica y hasta 5,5 min de cálculo de la alerta, más la entrega del correo. El cierre tarda un tiempo similar desde la recuperación. Es una estimación según la documentación de Google, sin medir.
- La alineación de 1200 s no retrasa el aviso: se usa el resultado más reciente de cada checker. Solo influye si un checker deja de informar, porque su último resultado cuenta hasta 20 minutos.
- Arranque en frío: con mínimo 0 instancias, un arranque de más de 10 s hace fallar ese chequeo. Para abrir un incidente tendría que afectar a dos checkers en la misma ronda.

### Configuradas frente a probadas

La validación de T11 tiene cinco niveles, que no son equivalentes:

| Nivel | Alcance |
|---|---|
| Recursos aprovisionados | Canal, dashboard, 10 políticas permanentes y uptime check |
| Métricas observadas | Series de Cloud Run y Cloud SQL (T11.1) y de `check_passed` (T11.5.E) |
| Configuraciones verificadas | Uptime check y su política: parámetros, vínculo entre ambos y canal (T11.5.E) |
| Mecanismos ensayados con recursos temporales | Umbral HTTP con respuestas 4xx (T11.3) y Job fallido (T11.4), con notificación por correo |
| Alertas permanentes no disparadas intencionalmente | Las 10 |

**Límites.** No se provocó una caída de la API, errores 5xx ni fallos de Cloud SQL, y no se disparó la política de uptime. El Job productivo de vencimientos no se ejecutó para ensayar alertas y el Scheduler sigue pausado. `/health` comprueba que el proceso responde, no la salud de sus dependencias. El cierre de T11 no equivale a la apertura operativa al Club, que no se considera completada.

| Prueba | Procedimiento | Estado |
|---|---|---|
| T11.1 Auditoría | Inventario de políticas, canal, dashboard y series de Cloud Run y Cloud SQL | Hecha el 25/12/2026 (evidencia del responsable) |
| T11.2 Canal email | Recepción efectiva de notificaciones de Cloud Monitoring en el correo de infraestructura del Club. No hizo falta provocar fallos en Cloud SQL | Hecha (evidencia del responsable) |
| T11.3 HTTP | Política temporal equivalente a HTTP 5xx, con `response_code_class = 4xx`. Ocho solicitudes sin autenticación a una ruta protegida, todas HTTP 401. Umbral de más de 5 en 5 min. Notificación a las 18:49, hora argentina. Política temporal eliminada. **No** se provocaron 5xx ni se disparó la política permanente HTTP 5xx | Hecha el 25/12/2026 (evidencia del responsable) |
| T11.4 Jobs | Job temporal `federala-prod-alerttest-fail`, cuenta `federala-prod-alerttest` sin roles, secretos ni Cloud SQL, comando `node -e "process.exit(1)"`, 1 tarea, 0 reintentos, 60 s, imagen productiva, sin Scheduler. Ejecución `federala-prod-alerttest-fail-l8bzq`, exit 1. Política temporal sobre `run.googleapis.com/job/completed_execution_count` con `result = failed`. Notificación a las 19:02, hora argentina. **No** se ejecutó `federala-prod-expirations` | Hecha el 25/12/2026 (evidencia del responsable) |
| T11.4.B Limpieza | Eliminados la política temporal de Jobs, el Job de prueba y la cuenta temporal. También se había eliminado la política temporal HTTP. Inventario posterior: 9 políticas permanentes, 0 temporales, Jobs `federala-prod-migrate` y `federala-prod-expirations`, sin identidad temporal residual | Hecha (evidencia del responsable) |
| Scheduler | Al activar el Scheduler, revisar el primer `AttemptFinished`. No se provoca un fallo en producción | Pendiente de autorización para activar el Scheduler |
| Cloud SQL, latencia, memoria | Sin prueba de disparo intencional: se comprueba que la métrica tenga series y que el umbral esté sobre la línea base | Series observadas en T11.1. Disparo no ensayado |
| T11.5.D Aprovisionamiento | `apply` del uptime check y su política: `2 added, 0 changed, 0 destroyed`. Después: API operativa, `/health` satisfactorio, revisión `federala-prod-api-00002-pun` sin cambios y Scheduler pausado | Hecha el 31/12/2026 (evidencia del responsable) |
| T11.5.E Uptime | Configuración del chequeo y de la política, canal, inventario (10 políticas permanentes, 1 uptime check, 0 temporales) y series de tres ubicaciones con último resultado satisfactorio. No se forzó una caída de la API | Hecha el 31/12/2026 (evidencia del responsable). Disparo no ensayado |

No se registran IDs de incidente: no fueron proporcionados. Las políticas temporales se borraron al terminar.

### Costos potenciales

| Elemento | Facturación |
|---|---|
| Métricas de sistema (Cloud Run, Cloud SQL, uptime) | Sin cargo |
| Dashboard y canal email | Sin cargo |
| Políticas de alerta | Hoy sin cargo. Google anunció que empezará a cobrar no antes del 1 de septiembre de 2027: USD 0,35 por mes por referencia a métrica, más USD 0,50 por millón de puntos devueltos. Son 8 referencias (4 de Cloud SQL, 3 de la API y la del Job de vencimientos), unos USD 2,80 por mes desde esa fecha, más los puntos. La política de uptime no suma: Google no cobra las que usan métricas de Uptime. La del Scheduler es una condición de log, sin referencia a métrica ni puntos |
| Uptime check (operativo) | 1 millón de ejecuciones gratis por proyecto; estimación teórica de 25 920 en 30 días con tres ubicaciones. Costo indirecto: cada chequeo es una solicitud a Cloud Run (puede despertar una instancia) y una entrada en el log de solicitudes |
| Logs | Se usan los que ya se ingieren (Scheduler y Cloud Run). No se agregan sinks ni retención extra |

La cantidad de solicitudes no es el costo efectivo, y el monitoreo no garantiza costo cero. Precios, consumo real, créditos y dimensionamiento de staging se revisan en B1.3.

El presupuesto de USD 55 ya existe fuera de este stack. No se duplica en Terraform.

## CI de infraestructura (`infra-ci.yml`, I1.4.2)

Corre en cada PR hacia `main` que toque `infra/**`, `.github/scripts/**`, `.github/workflows/**`, `firebase.json` o `firebase.production.json`, y a mano (`workflow_dispatch`). Un push nuevo al PR cancela la ejecución anterior. Permisos: solo `contents: read`. No usa GCP, Firebase, WIF, secretos ni environments.

| Job | Qué valida |
|---|---|
| `scripts` | `bash -n` de `.github/scripts/cd/*.sh`, sus tests e `infra/postgres/*.sh`; `trivy-policy.test.mjs` y `cd-scripts.test.sh` (binarios falsos, sin red). Exige que `jq` exista en el runner: no lo instala |
| `terraform` | Para `bootstrap` y `environments/prod`: `fmt -check`, `init -backend=false -lockfile=readonly` (no lee el estado remoto; usa el lock file versionado) y `validate`. Sin `plan` ni `apply` |
| `workflows` | `actionlint` sobre todos los workflows (con el shellcheck del runner) y la estructura de `firebase.json` y `firebase.production.json`: sitio, `public`, rewrite `/api` primero hacia el servicio de su entorno y fallback SPA al final |

**Lock files.** `.terraform.lock.hcl` de `bootstrap` y de `environments/prod` fijan `hashicorp/google` 8.12.0 con checksums para **Windows AMD64** (uso local) y **Linux AMD64** (runners de CI). Con `-lockfile=readonly`, el CI falla si el paquete de su plataforma no está en el lock file. Al actualizar el provider o agregar una plataforma, regenerarlos con `terraform providers lock -platform=windows_amd64 -platform=linux_amd64` en cada raíz; no editar los hashes a mano.

Terraform 1.17.3 y actionlint 1.7.12 se descargan con versión y checksum SHA-256 fijados en el workflow. Para actualizarlos, cambiar versión y checksum juntos, tomados de la fuente oficial (`terraform_<v>_SHA256SUMS`, `actionlint_<v>_checksums.txt`).

**Evidencia de Infra CI aprobado.** En el PR #455, SantiTalavera confirmó que Infra CI quedó en verde sobre `4d37c4e` ([run 50538068090](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/50538068090)): los jobs `scripts`, `terraform` (bootstrap y prod) y `workflows` terminaron en `success`. Esa ejecución cubre las **validaciones automáticas** del workflow (sintaxis Bash, tests de scripts con binarios falsos, `terraform fmt`/`validate` sin backend remoto, actionlint y la estructura de Firebase Hosting).

Quedan **pendientes las validaciones productivas**, que Infra CI no ejecuta: autenticación efectiva de GitHub Actions mediante WIF, primera ejecución de `publish` / `migrate` / `deploy` / `hosting`, smoke real contra la API productiva y recuperación operativa de un despliegue parcial. Un commit posterior de este PR debe volver a dejar Infra CI en verde; el run citado corresponde al commit revisado, no sustituye esa nueva ejecución.

## Dependencias entre recursos

| Recurso | Depende de | Cómo |
|---|---|---|
| Red, cuentas, bucket, secretos, repositorio, pool, rol personalizado | `google_project_service.apis` | `depends_on`: Terraform no puede inferir que necesitan su API habilitada |
| Subred, rango PSA | VPC | Referencia |
| Conexión PSA | VPC, rango PSA | Referencias |
| Instancia de Cloud SQL | APIs, conexión PSA | `depends_on`: la instancia solo referencia la red y el rango, pero la IP privada exige que la conexión exista antes |
| Instancia de Cloud SQL | VPC, rango PSA | Referencias (`private_network`, `allocated_ip_range`) |
| Base `federala_production` | Instancia | Referencia |
| Vínculos IAM | Recurso y cuenta de servicio | Referencias |
| Provider de WIF | Pool | Referencia |
| Vínculo de WIF | Pool, cuenta del deployer | Referencias |

## Procedimiento del próximo apply

El estado vigente, según el responsable, tiene **70 recursos** (31/12/2026).

**Antes del plan, verificar que `terraform.tfvars` tenga `alert_email` con la dirección del canal actual.** Ese archivo está fuera de Git y la variable tiene default vacío. Si falta, el plan destruye el canal, modifica las 10 políticas permanentes para dejarlas sin canal (0 a crear, 10 a modificar y 1 a destruir, por lectura del código): no aplicarlo.

```bash
cd infra/terraform/environments/prod
terraform fmt -check
terraform plan -out=prod.tfplan
```

**Plan esperado.** Depende del cambio que se quiera aplicar: definirlo antes de generar el plan. Sin cambios en el código se espera 0 a crear, 0 a modificar y 0 a destruir respecto de los 70 recursos, pero todavía no se generó un plan posterior al `apply` del 31/12/2026 que lo confirme. Si el plan propone algo fuera de lo previsto, no aplicarlo y revisar la diferencia. Los cambios en la plantilla de la API siguen [su propio procedimiento](#nombre-de-revisión-de-la-api).

**Antecedente (T11.5, 31/12/2026).** El último plan aplicado propuso 2 a crear, 0 a modificar y 0 a destruir: `google_monitoring_uptime_check_config.api[0]` y `google_monitoring_alert_policy.uptime[0]`. El anterior proponía además 2 modificaciones, corregidas en el PR #469 ([detalle](#convergencia-con-el-cd-y-con-gcp-t115c)).

**Si el `apply` termina parcialmente.** Los recursos ya creados quedan registrados en el estado y los demás no. Nunca hay que reaplicar el plan guardado. Antes de reintentar:

1. Revisar el error y qué se creó, con `terraform state list`.
2. Generar un plan nuevo (`terraform plan -out=prod.tfplan`). Debe proponer solo los recursos que faltan, sin modificaciones ni destrucciones inesperadas.
3. Aplicar ese plan nuevo.

Un caso conocido es un error de permisos justo después de habilitar una API, por la propagación de sus agentes de servicio. Se resuelve esperando unos minutos y siguiendo los mismos pasos.

**IDs que no se reutilizan de inmediato.** Si se borrara el pool o el provider de WIF, Google los conserva unos 30 días y su ID no puede reutilizarse mientras tanto. Un rol personalizado borrado tampoco libera su ID durante varias semanas.

## Requisitos previos

1. Terraform `>= 1.17.0` y ADC aisladas para este proyecto (ver [el README del bootstrap](../../bootstrap/README.md#autenticación-adc-aislada-por-proyecto)).
2. Permisos de la identidad que ejecuta Terraform, que este stack no otorga: habilitar servicios; administrar redes, Cloud SQL, buckets, secretos, repositorios, Cloud Run, Cloud Scheduler, roles personalizados, pools de WIF y políticas IAM de esos recursos y de las cuentas de servicio.

## Costos esperados

Este bloque **agrega costo recurrente desde el aprovisionamiento**, aunque todavía no haya tráfico:

| Componente | Cómo factura |
|---|---|
| Cloud SQL `db-g1-small` | Por hora, encendida todo el mes (`ALWAYS`). Es el costo fijo principal |
| Disco SSD de Cloud SQL | Por GB aprovisionado; con crecimiento automático, hasta 40 GB |
| Backups y logs de PITR | Por almacenamiento usado |
| Bucket de documentos | Por GB almacenado (incluidos los objetos en soft delete) y operaciones |
| Artifact Registry | Por GB de imágenes almacenadas |
| Secret Manager | Por versión activa y por accesos |
| VPC, PSA, WIF, IAM, roles y cuentas de servicio | Sin costo directo |

Cloud Run con mínimo 0 no reserva instancias. El Scheduler pausado no dispara el Job. El costo de esas piezas aparece cuando haya tráfico, cuando el Job de migraciones se ejecute o cuando se active el Scheduler. El uptime check ya genera tráfico constante hacia la API (estimación teórica: 25 920 solicitudes en 30 días) y es probable que casi siempre haya una instancia activa.

## Facturación y presupuestos (fuera de Terraform)

La facturación no la administra este stack ni ningún otro: no hay recursos `google_billing_*` y no se agregan. Lo que sigue se hizo por consola y se registra como evidencia operativa (AI-082). No incluye identificadores de cuentas de facturación ni datos de pago.

**Consolidación del 22/12/2026:**

- Staging (`la-federala-staging-utn`) y producción (`cclf-produccion`) **siguen siendo proyectos independientes**, con sus propios recursos, identidades y estados.
- Staging se trasladó a la cuenta de facturación del Club, que pasó a pago por uso.
- Se habilitó MFA en la cuenta administrativa de producción.
- Se retiraron los permisos temporales `billing.user` y `billing.viewer` que se usaron para el traslado.
- Continuidad de staging verificada después del traslado: Cloud SQL `RUNNABLE`, Cloud Run y sus Jobs en `Ready`, health check y Firebase Hosting con HTTP 200.

**Presupuestos mensuales:**

| Presupuesto | Alcance | Monto |
|---|---|---|
| Staging | Proyecto de staging | USD 50 |
| Producción | `cclf-produccion` | USD 55 |
| Global | Solo los dos proyectos | USD 105 |

- **Excluyen los créditos,** para ver el consumo bruto aunque haya créditos que lo cubran.
- **No son límites.** Un presupuesto solo avisa: GCP no corta servicios ni deja de facturar al superarlo.

## Pendientes antes del Go-Live

- Verificación posterior a Prisma (`verify-post`) y limpieza del Job administrativo temporal.
- Primer digest `migrate`, ejecución de Prisma y, después, digest `api` más el origen `frontend_origin`.
- Definir el origen del frontend productivo y agregar CORS al bucket.
- Crear el environment `produccion-gcp` compatible con la condición de WIF (I1.4.1).
- Firebase Hosting (T12).
- Política de retención de imágenes, compatible con el rollback y los tags inmutables.
- Probar una restauración de backup y un PITR en una instancia temporal.
- **Primer administrador (#403).** Sin él nadie puede iniciar sesión; es un bloqueante del Go-Live. El comando ya está en el backend (#460) y la identidad del Job está aprovisionada (T4, D4.4; evidencia del responsable). Falta seguir el [runbook](../../../../docs/cloud/inicializacion-administrador.md), con la API y el frontend desplegados.
- Aceptación formal del riesgo de `db-g1-small` sin SLA.
- **IA.** Desactivar el resumen generativo requiere un flag explícito en el backend, que hoy no existe. Mientras tanto queda inutilizable por falta de configuración (`502 AI_UNAVAILABLE`); ver la nota de IA del CD.
- **Rate limiting del login.** `LOGIN_CLIENT_IP_MODE` queda en `legacy`, el default del código y el de staging. Limitaciones actuales:
  - el límite por origen no actúa en Cloud Run: detrás de Firebase Hosting no hay una IP de cliente validada;
  - siguen activos el límite por cuenta (10 fallos en 15 minutos) y el general (60 fallos por minuto);
  - los contadores están en la memoria de cada instancia: se pierden al reiniciar y no se suman entre instancias ni revisiones.
- **Scheduler.** Sigue pausado; activarlo (`paused = false`) requiere autorización y la [comprobación previa de reintentos](#reintentos-del-scheduler). Mientras lo esté, no vencen reservas, promociones ni prioridades, y no se limpian las sesiones viejas (la validez de las sesiones no depende de esa limpieza). La alerta de intento fallido queda pendiente de validación operativa cuando se autorice esa activación.
- **Observabilidad (T11).** Finalizada. Las alertas permanentes no se dispararon intencionalmente ([límites](#configuradas-frente-a-probadas)); la del Scheduler se valida al activarlo.

## Riesgos y limitaciones

- **Borrar la conexión PSA:** con Cloud SQL usándola, no puede borrarse; Cloud SQL retiene recursos para restaurar instancias borradas. Eso también impide borrar la VPC.
- **Cambios destructivos:** cambiar el nombre de la VPC, la subred o la instancia, o el CIDR del rango PSA, recrea el recurso. La red privada de la instancia no puede quitarse una vez configurada.
- **Cuenta de servicio predeterminada de Compute Engine:** `915515912600-compute@developer.gserviceaccount.com` puede tener el rol Editor según la configuración del proyecto. Este stack no la usa ni la modifica. Revisarla es una tarea de hardening aparte.
- **Red `default`:** puede existir con sus reglas de firewall. Este stack no la administra.
- **Backups en una sola región:** ver [Cloud SQL](#cloud-sql). Pendiente de evaluación en T14 y #316 / #419.
- **Rotación de credenciales de PostgreSQL:** no admite dos contraseñas válidas a la vez; requiere la ventana controlada de [Rotación de secretos](#rotación-de-secretos).
