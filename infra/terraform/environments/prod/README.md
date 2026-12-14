# Stack de producción

Tareas T3-T7 (issues #314 y #418). Configuración raíz del entorno productivo en el proyecto `cclf-produccion`, región `southamerica-east1`.

| Etapa | Contenido | Estado |
|---|---|---|
| T3-T4 | APIs base, red privada, Private Service Access y cuentas de servicio | Aprovisionado (13 recursos) |
| T5-T7 | Cloud SQL, bucket de documentos, contenedores de secretos, Artifact Registry, Workload Identity Federation e IAM asociado | Código listo, **sin aprovisionar** |

**No crea** Cloud Run, Jobs, Scheduler, Firebase ni Vertex AI (etapas T8-T12). Tampoco crea usuarios de PostgreSQL, contraseñas ni versiones de secretos.

## Separación de responsabilidades

| Capa | Quién la hace | Dónde |
|---|---|---|
| Infraestructura | Terraform | Este directorio |
| Roles y permisos de PostgreSQL | Bootstrap SQL versionado, ejecutado una vez desde la VPC | Bloque operativo posterior ([procedimiento](#inicialización-de-postgresql-desde-la-vpc)) |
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
| `apis.tf` | `google_project_service.apis` | Ver [APIs](#apis) | 10 |
| `network.tf` | VPC, subred, rango PSA y conexión PSA | `federala-prod-vpc`, `federala-prod-subnet`, `federala-prod-psa-range` | 4 |
| `iam.tf` | Cuentas de servicio | `federala-prod-*` | 5 |
| `iam.tf` | Rol personalizado y su vínculo | `federalaUrlSigner` | 2 |
| `database.tf` | Instancia y base de datos | `federala-prod-db`, `federala_production` | 2 |
| `storage.tf` | Bucket y su vínculo IAM | `federala-prod-files-915515912600` | 2 |
| `secrets.tf` | Contenedores y vínculos IAM | `database-url-app`, `database-url-migrate`, `jwt-secret` | 3 + 4 |
| `registry.tf` | Repositorio y su vínculo IAM | `federala-backend` | 2 |
| `wif.tf` | Pool, provider y vínculo | `github-actions`, `federala-production` | 3 |

Total: **37 recursos**. Los 13 de T3-T4 no cambian. El primer plan de T5-T7 debe proponer **24 a crear, 0 a modificar y 0 a destruir**.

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

Todas con `disable_on_destroy = false`: quitarlas del código no las deshabilita. Si una API ya estaba habilitada, el `apply` la verifica y la incorpora al estado sin `import`. La Service Usage API es un requisito previo que este stack no administra.

No se habilitan `run`, `cloudscheduler`, `firebase*` ni `aiplatform`: corresponden a etapas posteriores o están fuera del alcance.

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
- **`max_connections` hay que verificarlo.** Cloud SQL lo calcula según la memoria; para ~1,7 GB la tabla oficial indica 50, pero no nombra el tier. Se verifica después del aprovisionamiento.
- **Pool previsto:** 5 conexiones de Prisma por instancia del backend (`connection_limit=5` en `database-url-app`), más las del Job de vencimientos, las de migraciones y un margen administrativo. El número máximo de instancias de Cloud Run (T8) debe respetar ese presupuesto.
- **PITR y backups no son alta disponibilidad.** Permiten recuperar datos creando una instancia nueva, pero una falla de la zona deja el servicio caído hasta restaurar. La alta disponibilidad (`REGIONAL`) agrega una instancia en espera, con su costo, y no está contratada.
- **El disco no se reduce.** Cloud SQL no achica el disco, ni de forma automática ni manual. Con crecimiento automático, el tamaño real puede superar los 20 GB; por eso `disk_size` está en `ignore_changes`. El límite de 40 GB acota el gasto.
- **Logs de transacciones:** se guardan en la ubicación de la instancia. Hay que observar el uso de disco durante las primeras semanas.
- **Backups en `southamerica-east1`.** Es una ubicación admitida para backups personalizados. Por defecto irían a la multirregión más cercana.
- **Usuarios de PostgreSQL:** no se crean con `google_sql_user`. Los usuarios creados por la API reciben `cloudsqlsuperuser` automáticamente, lo que contradice el mínimo privilegio. El usuario `postgres` queda sin contraseña hasta el bootstrap.

## Inicialización de PostgreSQL desde la VPC

Este procedimiento no está implementado. Se hará como bloque operativo posterior, antes de la primera migración:

1. **SQL versionado** en el repositorio, que:
   - crea `federala_migrate`, dueño del esquema y con `CREATE` sobre `public`;
   - crea `federala_app`, con `SELECT, INSERT, UPDATE, DELETE` sobre las tablas, `USAGE, SELECT` sobre las secuencias, privilegios por defecto para las tablas futuras y sin acceso a `_prisma_migrations`.
2. **Credencial administrativa temporal** para `postgres`, cargada por entrada segura y revocada al terminar.
3. **Cloud Run Job temporal** con Direct VPC egress en `federala-prod-subnet`, que ejecuta ese SQL contra la IP privada con `sslmode=require` y se elimina después.
4. **Carga de los secretos** `database-url-app` y `database-url-migrate`, con las contraseñas generadas en ese paso.
5. **Primera migración** (`prisma migrate deploy`) con el Job de migraciones, en T8 o posterior.

La instancia no tiene IP pública, así que ningún paso puede hacerse desde una computadora sin pasar por la VPC.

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
| `jwt-secret` | Clave HS256 de 32 caracteres o más | `JWT_SECRET` | `federala-prod-web` |

- Replicación `user_managed` en `southamerica-east1`. No puede cambiarse después de crear el secreto.
- `deletion_protection = true`: Terraform rechaza borrarlos.
- **Solo se crean los contenedores.** Un procedimiento independiente cargará cada versión por entrada estándar, por ejemplo `gcloud secrets versions add <secreto> --data-file=-`, sin archivos ni historial de la terminal. Cloud Run fijará versiones concretas, no `latest`.
- **`DIRECT_URL`:** el Job de migraciones necesita `DATABASE_URL` y `DIRECT_URL` (`prisma migrate deploy` valida las dos). Las dos apuntan a la misma base con el mismo rol, así que se exponen desde el mismo secreto. No se crea un cuarto secreto. Si en T8 Cloud Run no admitiera el mismo secreto en dos variables, se evaluará entonces.
- El deployer **no** tiene acceso a los secretos: Cloud Run los resuelve con la identidad de cada servicio o Job.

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
- `environment == 'production'`.

Todos los campos de la condición están mapeados como atributos, como exige la documentación. Si un job no declara un environment, el token no trae ese claim, el mapeo falla y el intercambio se rechaza.

**Compatibilidad con T12.** `production-cd.yml` y el environment `production` de GitHub todavía no existen. Cuando se creen:

- el workflow debe llamarse exactamente `production-cd.yml` y ejecutarse desde `main` por `workflow_dispatch`;
- **cada job que se autentique en Google Cloud** debe declarar `environment: production`, también el preflight;
- el environment debe restringirse a `main`, con revisores obligatorios y *Prevent self-review*.

Diferencia con staging: allí solo `publish` declara el environment. En producción la condición lo exige en todos los jobs con acceso a GCP.

## Matriz IAM

| Identidad | Recurso | Rol | Justificación |
|---|---|---|---|
| `federala-prod-web` | Bucket `federala-prod-files-915515912600` | `roles/storage.objectUser` | Subir, leer y borrar documentos |
| `federala-prod-web` | Cuenta `federala-prod-web` (sí misma) | `federalaUrlSigner` (solo `signBlob`) | Firmar URLs V4 sin clave |
| `federala-prod-web` | `database-url-app`, `jwt-secret` | `roles/secretmanager.secretAccessor` | `DATABASE_URL` y `JWT_SECRET` de la API |
| `federala-prod-expirations` | `database-url-app` | `roles/secretmanager.secretAccessor` | `DATABASE_URL` del Job de vencimientos |
| `federala-prod-migrate` | `database-url-migrate` | `roles/secretmanager.secretAccessor` | `DATABASE_URL` y `DIRECT_URL` de las migraciones |
| `federala-prod-deployer` | Repositorio `federala-backend` | `roles/artifactregistry.writer` | Publicar `api` y `migrate`, listar tags |
| Repositorio de GitHub (`principalSet`) | Cuenta `federala-prod-deployer` | `roles/iam.workloadIdentityUser` | CD sin claves, solo en el contexto de la condición |

- Todos los vínculos son aditivos (`*_iam_member`): no reemplazan permisos existentes. No hay roles a nivel de proyecto, ni Owner, Editor o roles administrativos.
- `federala-prod-scheduler` no tiene roles todavía.
- Quedan para T8-T12, cuando existan los recursos:
  - `run.developer` y `run.invoker` del deployer;
  - `iam.serviceAccountUser` del deployer sobre web, migrate y expirations;
  - `run.invoker` del scheduler sobre el Job de vencimientos;
  - lo que requiera Firebase Hosting.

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

## Procedimiento previsto

> Esta entrega solo incluye el código de T5-T7. Ninguno de estos comandos se ejecutó.

```bash
cd infra/terraform/environments/prod
terraform init
terraform fmt -check
terraform validate
terraform plan -out=prod.tfplan
```

Antes de aplicar, revisar el plan:

- Debe proponer **24 recursos a crear, 0 a modificar y 0 a destruir**.
- Ningún recurso de T3-T4 debe cambiar.
- No debe haber versiones de secretos, usuarios de Cloud SQL ni vínculos a nivel de proyecto.
- La instancia debe mostrar `edition = ENTERPRISE`, `ipv4_enabled = false` y `ssl_mode = ENCRYPTED_ONLY`.

```bash
terraform apply prod.tfplan
rm prod.tfplan
```

La creación de Cloud SQL puede tardar varios minutos.

**Si el `apply` termina parcialmente.** Los recursos ya creados quedan registrados en el estado y los demás no. Nunca hay que reaplicar el plan guardado. Antes de reintentar:

1. Revisar el error y qué se creó, con `terraform state list`.
2. Generar un plan nuevo (`terraform plan -out=prod.tfplan`). Debe proponer solo los recursos que faltan, sin modificaciones ni destrucciones inesperadas.
3. Aplicar ese plan nuevo.

Un caso conocido es un error de permisos justo después de habilitar una API, por la propagación de sus agentes de servicio. Se resuelve esperando unos minutos y siguiendo los mismos pasos.

**IDs que no se reutilizan de inmediato.** Si se borrara el pool o el provider de WIF, Google los conserva unos 30 días y su ID no puede reutilizarse mientras tanto. Un rol personalizado borrado tampoco libera su ID durante varias semanas.

## Requisitos previos

1. Terraform `>= 1.17.0` y ADC aisladas para este proyecto (ver [el README del bootstrap](../../bootstrap/README.md#autenticación-adc-aislada-por-proyecto)).
2. Permisos de la identidad que ejecuta Terraform, que este stack no otorga: habilitar servicios; administrar redes, Cloud SQL, buckets, secretos, repositorios, roles personalizados, pools de WIF y políticas IAM de esos recursos y de las cuentas de servicio.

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

Antes del `apply`, estimar el total con la calculadora de precios de Google Cloud o con Billing y compararlo con el presupuesto de USD 55 mensuales, que excluye créditos. El tráfico de red, Cloud Run y Scheduler se suman en T8-T12.

## Pendientes antes del Go-Live

- Bootstrap SQL de los roles de PostgreSQL desde la VPC y carga de los secretos.
- Verificar `max_connections` y dimensionar el máximo de instancias de Cloud Run con 5 conexiones por instancia.
- Definir el origen del frontend productivo y agregar CORS al bucket.
- Crear `production-cd.yml` y el environment `production` compatibles con la condición de WIF (T12).
- Permisos de Cloud Run, Scheduler y Firebase (T8-T12).
- Política de retención de imágenes, compatible con el rollback y los tags inmutables.
- Probar una restauración de backup y un PITR en una instancia temporal.
- Procedimiento del primer administrador de la aplicación.
- Aceptación formal del riesgo de `db-g1-small` sin SLA.

## Riesgos y limitaciones

- **Borrar la conexión PSA:** con Cloud SQL usándola, no puede borrarse; Cloud SQL retiene recursos para restaurar instancias borradas. Eso también impide borrar la VPC.
- **Cambios destructivos:** cambiar el nombre de la VPC, la subred o la instancia, o el CIDR del rango PSA, recrea el recurso. La red privada de la instancia no puede quitarse una vez configurada.
- **Cuenta de servicio predeterminada de Compute Engine:** `915515912600-compute@developer.gserviceaccount.com` puede tener el rol Editor según la configuración del proyecto. Este stack no la usa ni la modifica. Revisarla es una tarea de hardening aparte.
- **Red `default`:** puede existir con sus reglas de firewall. Este stack no la administra.
