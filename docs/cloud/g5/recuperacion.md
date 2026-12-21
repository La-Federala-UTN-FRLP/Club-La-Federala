# G5.5 — Recuperación de staging

Proyecto `la-federala-staging-utn`, región `southamerica-east1`. Pruebas operativas del 29/11/2026, documentadas el mismo día. Base del repositorio: `0228d6a` (merge de #384).

Issues relacionados (verificados por título y criterios):

- **#285 (CL-04, cerrado):** "probar backup/restore básico en base descartable". La restauración de este documento es evidencia adicional.
- **#287 (CL-06, cerrado):** "políticas de recuperación verificadas" en Cloud Storage. Aporta la prueba de Soft Delete.
- **#292 (CL-11):** procedimiento de rollback del CD.
- **#316 (PR-04, abierto):** backups, restauración y monitoreo **productivos**, según el RPO y el RTO que se acuerden con el Club. La evidencia de staging contribuye, pero no lo cierra.
- **#268:** épica "Continuidad operativa".

## Arquitectura de recuperación

| Componente | Mecanismo | Configuración verificada |
|---|---|---|
| PostgreSQL (`federala-staging-db`) | Backups automáticos de Cloud SQL | PostgreSQL 17 Enterprise, `db-g1-small`, **zonal** (`southamerica-east1-c`), 20 GB SSD sin crecimiento automático, sin IP pública, protección contra eliminación. Backups STANDARD diarios desde las 06:00 UTC, **retención de 7**, ubicación de los backups **us**. **PITR no habilitado** |
| Archivos (`federala-staging-files-28822223940`) | Soft Delete de Cloud Storage | `SOUTHAMERICA-EAST1`, Public Access Prevention *enforced*, Uniform Bucket-Level Access, **Soft Delete de 7 días** (604800 s) desde el 24/11/2026 |
| API (`federala-staging-api`) | Revisiones de Cloud Run | Activa: `federala-staging-api-00005-ney` (100 %, digest `api@sha256:2549da04…`). Anteriores disponibles: `00002-rsq` y `00001-7b4` |
| Jobs | Imágenes por digest en Artifact Registry | migrate `migrate@sha256:a93e36c8…`; expirations `api@sha256:2549da04…` (mismo digest que la API) |
| Imágenes | Artifact Registry `federala-backend` | Tags con el SHA completo del commit (CD) y digests anteriores conservados |
| Frontend | Versiones de Firebase Hosting | Publicada: `fabe54c6d4015de3` (CD, 29/11 14:48 UTC). Anterior: `312691564072d9f7` (28/11 17:29 UTC) |
| Vencimientos | Cloud Scheduler `federala-staging-expirations-daily` | ENABLED, `0 9 * * *` (America/Argentina/Buenos_Aires). No se modificó durante las pruebas |

Backups disponibles el 29/11/2026, los siete AUTOMATED y SUCCESSFUL:

| Fecha | Backup ID |
|---|---|
| 29/11/2026 (terminó 07:15:03 UTC) | `1795932000000` |
| 28/11/2026 | `1795845600000` |
| 27/11/2026 | `1795759200000` |
| 26/11/2026 | `1795672800000` |
| 25/11/2026 | `1795586400000` |
| 24/11/2026 | `1795500000000` |
| 23/11/2026 | `1795413600000` |

## RPO y RTO

Los tiempos medidos son observaciones de una prueba, **no un SLA**. No se midió el RTO completo del sistema: la restauración de la base, la reconexión del backend, la verificación funcional y la coherencia con los archivos no se ejecutaron juntas.

| Indicador | Valor |
|---|---|
| RPO objetivo de PostgreSQL | **24 h**, condicionado a que el backup diario termine bien. Sin PITR, se pierde lo escrito entre el último backup exitoso y el incidente |
| Ventana de recuperación de PostgreSQL | 7 backups diarios |
| Ventana de recuperación de archivos | 7 días después del borrado (Soft Delete) |
| Restauración de un backup (Cloud SQL), medida | **361,77 s** |
| Provisionamiento de la instancia destino, medido | 224,96 s |
| Provisionamiento + restauración, medido | **586,74 s** (≈ 9,8 min) |
| Recuperación de un objeto GCS, medida | **10,29 s** |
| RTO de la API por revisión anterior | No medido; es un cambio de tráfico (ver [5](#5-volver-a-una-revisión-anterior-de-cloud-run)) |

## Evidencia de las pruebas (29/11/2026)

### Cloud SQL: restauración real en una instancia independiente

| Dato | Valor |
|---|---|
| Origen | `federala-staging-db` |
| Backup | `1795932000000` |
| Destino temporal | `federala-restore-test-20261129`: PostgreSQL 17, `db-g1-small`, `southamerica-east1-a`, IP privada, sin IP pública, independiente de la instancia operativa |
| Operación CREATE | `19d3f829-a9dd-4eea-bb82-951e00000030` |
| Operación de restauración (RESTORE_VOLUME) | `48225372-44cf-4311-8c2c-cc3600000030`: DONE, sin errores |
| Resultado | Instancia RUNNABLE con las bases `federala_staging` y `postgres` |
| Tiempos (medidos desde PowerShell) | Provisionamiento 224,96 s · restauración 361,77 s · total 586,74 s |

- **Qué demuestra:** que el backup se restaura, que la instancia queda disponible y que las bases están presentes.
- **Qué no demuestra:** la integridad lógica (no se ejecutaron consultas sobre las tablas recuperadas) ni la recuperación integral de la aplicación (el backend no se conectó a la instancia restaurada).
- La instancia operativa no se sobrescribió.

**Limpieza:** la eliminación la hizo la persona responsable. Verificado por lectura el 29/11/2026: `gcloud sql instances list --project=la-federala-staging-utn` devuelve solo `federala-staging-db` (RUNNABLE). La instancia temporal no existe.

### Cloud Storage: recuperación de un objeto por Soft Delete

| Dato | Valor |
|---|---|
| Objeto sintético | `recovery-tests/g55-d76e58d7-8c72-42b9-90f7-bfdf557bab89.txt` (71 bytes, sin datos reales) |
| Generación original | `1795965616994018` |
| SHA-256 original | `0A6EED75035F6DD71B29B0B523F4748BE3A99A52848E7CBF33D0538E3A93282C` |
| SHA-256 recuperado | `0A6EED75035F6DD71B29B0B523F4748BE3A99A52848E7CBF33D0538E3A93282C` |
| Procedimiento | Carga → generación → borrado → restauración por Soft Delete → descarga → comparación SHA-256 → borrado del objeto restaurado → limpieza local |
| Resultado | **PASS**, restauración en 10,29 s |

Las generaciones borradas quedan sujetas a Soft Delete hasta que vence la retención. Es el comportamiento esperado.

## Runbook

Los comandos usan `P=la-federala-staging-utn` y `R=southamerica-east1`. Los valores `<…>` se completan en el momento. **Ninguno de estos procedimientos se ejecutó sobre los recursos activos durante G5.5**, salvo la restauración en una instancia independiente y la recuperación de un objeto sintético.

### 1. Restaurar un backup de Cloud SQL en una instancia independiente

Nunca restaurar sobre `federala-staging-db` para una prueba: la restauración reemplaza los datos del destino.

```bash
gcloud sql backups list --instance=federala-staging-db --project=$P \
  --format="table(id,windowStartTime,endTime,status,type)"
DEST=federala-restore-<aaaammdd>
gcloud sql instances create $DEST --project=$P --region=$R --database-version=POSTGRES_17 \
  --edition=ENTERPRISE --tier=db-g1-small --network=projects/$P/global/networks/federala-staging-vpc --no-assign-ip
gcloud sql backups restore <BACKUP_ID> --restore-instance=$DEST --backup-instance=federala-staging-db --project=$P
```

La instancia destino genera costo mientras existe: borrarla al terminar ([11](#11-eliminar-recursos-temporales)).

### 2. Verificar el destino y la operación

```bash
gcloud sql operations list --instance=$DEST --project=$P --limit=5 --format="table(name,operationType,status,error)"
gcloud sql instances describe $DEST --project=$P --format="value(state,databaseVersion,ipAddresses)"
gcloud sql databases list --instance=$DEST --project=$P
```

Esperado: `RESTORE_VOLUME` en DONE sin error, instancia RUNNABLE, solo IP privada, y las bases `federala_staging` y `postgres`.

### 3. Verificar la integridad lógica (pendiente de ejecutar)

La instancia no tiene IP pública. Las consultas se ejecutan desde un entorno con acceso a la VPC (por ejemplo, Cloud SQL Auth Proxy en una VM de la VPC o un Job temporal) y con un usuario de solo lectura:

```sql
-- Migraciones: las 69 del repositorio, aplicadas y sin rollback
SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;
-- Volumen de las tablas principales, comparado con el origen al momento del backup
SELECT relname, n_live_tup FROM pg_stat_user_tables ORDER BY relname;
-- Referencias huérfanas (ejemplo: archivos sin lote)
SELECT count(*) FROM "Archivos" a LEFT JOIN "Lote" l ON l.id = a."idLoteAsociado" WHERE l.id IS NULL;
```

Los nombres de las tablas siguen los modelos Prisma (`Backend/prisma/schema.prisma`). Confirmarlos en la base antes de ejecutar.

### 4. Recuperar objetos de Cloud Storage por generación

Dentro de los 7 días posteriores al borrado:

```bash
B=gs://federala-staging-files-28822223940
gcloud storage ls --soft-deleted --long "$B/<prefijo>/**"        # muestra generación y fecha de borrado
gcloud storage restore "$B/<objeto>#<GENERACIÓN>"
gcloud storage cp "$B/<objeto>" ./recuperado && sha256sum ./recuperado   # comparar con el SHA-256 conocido; luego borrar la copia local
```

Pasados los 7 días, el objeto no se puede recuperar.

### 5. Volver a una revisión anterior de Cloud Run

Primero validar el esquema ([8](#8-validar-el-esquema-antes-de-un-rollback-de-código)). Después:

```bash
gcloud run services update-traffic federala-staging-api --project=$P --region=$R \
  --to-revisions=federala-staging-api-00002-rsq=100
gcloud run services describe federala-staging-api --project=$P --region=$R --format="value(status.traffic)"
```

- La revisión anterior es `00002-rsq`. Su imagen es el manifiesto `linux/amd64` `api@sha256:a6ed963f…`, que forma parte del índice OCI `api@sha256:81324d48…` publicado en G4 (verificado en Artifact Registry): es la misma imagen.
- **No tiene `GOOGLE_CLOUD_PROJECT` ni el logger estructurado**: volver a ella pierde los logs JSON y el request ID.
- Para volver a la revisión actual: `--to-revisions=federala-staging-api-00005-ney=100`.

### 6. Recuperar la imagen anterior de los Jobs

```bash
AR=$R-docker.pkg.dev/$P/federala-backend
gcloud run jobs update federala-staging-expirations --project=$P --region=$R \
  --image=$AR/api@sha256:632756ac9ed63cd659c9630acb7cdc485590b45965354599aae20b624cc3574b
gcloud run jobs update federala-staging-migrate --project=$P --region=$R \
  --image=$AR/migrate@sha256:bfefaeffac79154208b50c4f3d7316d914b43eea86cce222c7952d5c3cad67cf   # no ejecutar
```

Solo cambia la imagen: comando, identidad, secretos y Scheduler quedan igual. **No ejecutar el Job migrate con una imagen anterior**: `migrate deploy` no revierte migraciones.

### 7. Recuperar una versión anterior de Firebase Hosting

```bash
npx firebase-tools@15.37.0 hosting:clone la-federala-staging-utn:@312691564072d9f7 la-federala-staging-utn:live --project $P
```

La versión `312691564072d9f7` es anterior al CD (G4) y no se verificó con qué API se compiló. Antes de restaurarla, comprobar en su asset principal la URL de la API.

### 8. Validar el esquema antes de un rollback de código

Un rollback de código **no revierte el esquema**. El código anterior tiene que funcionar con las migraciones que ya se aplicaron:

```bash
git diff --name-only --diff-filter=A <commit-destino> <commit-desplegado> -- 'Backend/prisma/migrations/*/migration.sql'
```

- Si no hay migraciones nuevas, el rollback es compatible con el esquema.
- Si las hay, revisar que sean aditivas y que el código anterior las tolere. El detector de `check-migrations.sh` ayuda, pero no demuestra compatibilidad.
- `20261211130000_trazabilidad_planes_correccion_monto` (AI-063): una imagen anterior funciona sobre el esquema, pero no puede reemplazar planes (el trigger lo impide) ni aplica las reglas de D3.2A. No desactivar el trigger ni los CHECKs ni borrar columnas, tablas o correcciones para habilitarla. Estrategia y restricciones: AI-063, "Comprobaciones de cierre", punto 2; procedimiento: [8.1](#81-despliegue-coordinado-y-rollback-de-la-trazabilidad-financiera-ai-063).
- `20261215120000_identidad_usuarios` (D4.1): **incompatible**. Elimina `Inmobiliaria.userId`, que el backend anterior lee en el login y en cada request autenticado. No mover el tráfico a una imagen anterior sobre este esquema: corregir hacia adelante o recuperar antes un esquema compatible. Detalle: [identidad-y-acceso.md](../../architecture/identidad-y-acceso.md#despliegue-y-rollback).
- `20261216120000_sesiones` (D4.2A): el esquema es compatible (tabla nueva y dos valores de enum), pero **las contraseñas no**: una imagen anterior no puede verificar las cuentas que ya tengan un hash Argon2id. Además necesita `JWT_SECRET` y el frontend anterior. Corregir hacia adelante. Detalle: [identidad-y-acceso.md](../../architecture/identidad-y-acceso.md#transición-en-staging).
- `20261220120000_moneda_sena_reserva` (AI-080): **incompatible**. Agrega `Reserva.monedaSena` obligatoria: el backend anterior no puede crear reservas, y una vez registrada una seña en otra moneda que la reserva la interpretaría en la moneda de la reserva (la descontaría del monto, la sumaría a lo pagado y la mostraría con la moneda equivocada). Corregir hacia adelante. Procedimiento: [8.2](#82-despliegue-y-recuperación-de-la-moneda-de-la-seña-ai-080).
- Hoy no hay migraciones entre los commits de las imágenes anteriores (`6db0d42`, `b671914`, `a1f458e`) y `0228d6a`.

#### 8.1 Despliegue coordinado y rollback de la trazabilidad financiera (AI-063)

Este procedimiento aplica a `20261211130000_trazabilidad_planes_correccion_monto` y al backend que la acompaña: D3.2A, con la revisión del PR #434. Son pasos operativos sobre el CD existente: no agregan ni cambian infraestructura. Las consultas de detección 1 a 6 están en AI-063, "Limitaciones". Todas son de solo lectura.

**Por qué la transición es incompatible.** El CD sigue este orden:

1. aplica la migración (Job `migrate`);
2. despliega la API (sin tráfico → smoke → 100 %);
3. despliega los Jobs;
4. despliega Hosting.

Mientras tanto conviven versiones que no están hechas para funcionar juntas:

- **Esquema nuevo con la API anterior:**
  - no puede reemplazar planes (el trigger rechaza la versión sin origen, sin escrituras);
  - no aplica M3, así que acepta pagos y recargos sobre financiaciones en revisión. Con más de un plan vigente elige uno;
  - permite editar reservas consumidas;
  - recalcula `estadoCobro` contando solo el plan vigente.
- **API nueva con el frontend anterior:** en una venta con más de un plan vigente, la pantalla muestra saldo $0 y ofrece "Crear plan". El alta igual se rechaza con 409, sin escrituras.

**Antes de desplegar.**

1. Con la autorización correspondiente, correr las consultas 1 a 6 sobre una copia de los datos del entorno y guardar el resultado. Las ventas que aparezcan quedarán en revisión después del despliegue: M3 las bloquea. No se concilian automáticamente (#315).
2. Comprobar con el paso [8](#8-validar-el-esquema-antes-de-un-rollback-de-código) que las migraciones nuevas son solo las esperadas.
3. Elegir una ventana de baja actividad y avisar a los operadores.

**Durante la transición: restringir las escrituras afectadas.** La restricción va desde que arranca el Job `migrate` hasta que la API nueva tiene el 100 % del tráfico y Hosting está actualizado. En ese lapso no se debe:

- registrar pagos ni recargos;
- crear, corregir ni reemplazar planes;
- corregir montos;
- editar reservas consumidas.

La aplicación no tiene modo de mantenimiento, así que la restricción es operativa: se aplica avisando a los operadores. Las consultas siguen disponibles.

**Antes de habilitar las operaciones financieras.**

1. `prisma migrate status` al día. No ejecutar `migrate` desde otra imagen.
2. Comprobar que las protecciones existen:

   ```sql
   SELECT tgname FROM pg_trigger WHERE tgname = 'PlanPago_exigir_origen' AND NOT tgisinternal;      -- 1 fila
   SELECT conname FROM pg_constraint
   WHERE conname IN ('PlanPago_origen_version_check', 'PlanPago_motivo_requerido_check',
                     'CorreccionMontoVenta_versiones_check', 'CorreccionMontoVenta_montos_check'); -- 4 filas
   ```

3. Comprobar que T-10 está en el estado esperado. Mientras no se activen sus índices, esta consulta devuelve 0 filas:

   ```sql
   SELECT indexname FROM pg_indexes
   WHERE indexname IN ('PlanPago_ventaId_vigente_key', 'Reserva_loteId_vigente_key', 'Alquiler_loteId_activo_key');
   ```

4. Repetir las consultas 1 a 6 y compararlas con el resultado guardado. Una venta que no estaba antes es una diferencia que se revisa (#315).
5. Correr las verificaciones del paso [10](#10-verificar-el-sistema-después-de-una-recuperación).
6. En la pantalla de pagos, abrir una venta coherente: tiene que mostrar plan y saldo. Si las consultas listaron alguna venta, abrir una de ellas: tiene que mostrar el aviso de revisión, sin acciones.

Recién después de estos pasos se avisa a los operadores que pueden retomar las operaciones.

**Si hay que volver a un backend anterior incompatible.**

- **Preferir corregir hacia adelante:** publicar una imagen nueva con el arreglo, por el CD normal.
- **Si igual hay que volver** (pasos [5](#5-volver-a-una-revisión-anterior-de-cloud-run) y [6](#6-recuperar-la-imagen-anterior-de-los-jobs)):
  1. Validar el esquema (paso [8](#8-validar-el-esquema-antes-de-un-rollback-de-código)). No ejecutar el Job `migrate` con la imagen anterior.
  2. Antes de mover el tráfico, correr las consultas 1 a 6 y guardar el resultado.
  3. Mientras la imagen anterior esté activa:
     - no registrar pagos ni recargos en las ventas listadas;
     - no editar reservas consumidas;
     - no forzar reemplazos de planes, que esa imagen no puede crear.
  4. Al volver a la imagen nueva, repetir las validaciones del punto anterior y revisar las diferencias con el resultado guardado (#315).
- **Conservar el esquema y el historial:**
  - no revertir la migración ni ejecutar `migrate reset` o `db push`;
  - no desactivar ni borrar el trigger o los CHECKs;
  - no borrar columnas, tablas, correcciones, planes, cuotas ni pagos;
  - no restaurar un backup anterior a la migración sobre datos con correcciones sin conciliarlas antes.

#### 8.2 Despliegue y recuperación de la moneda de la seña (AI-080)

Estrategia aprobada en la revisión del PR #459 (alternativa A): la migración `20261220120000_moneda_sena_reserva` se conserva tal como está (columna, backfill con la moneda de cada reserva y `SET NOT NULL`), sin triggers ni columnas de compatibilidad, y la recuperación es **hacia adelante**. Figura en `.github/cd/migraciones-aprobadas.txt`. La aprobación no ejecuta nada: cada despliegue sigue el CD del entorno con su propia autorización.

**Aclaración sobre el SQL.** El comentario de la migración dice que, después de un rollback de la aplicación, "lecturas, ediciones y ventas" del backend anterior "siguen funcionando". Es incompleto: siguen respondiendo, pero con señas en otra moneda calculan mal (ver abajo). El archivo no se corrige para no cambiar su checksum: al aprobarse no se pudo confirmar, sin acceso a las bases, que no se hubiera aplicado fuera del CD (el CD no la desplegó en ningún entorno). Vale esta aclaración.

**Qué es incompatible.**

| Combinación | Efecto |
|---|---|
| Esquema nuevo + API anterior | No crea reservas (`monedaSena` es `NOT NULL` y esa API no la envía): error, sin escrituras. Lecturas, ediciones y ventas responden, pero sin conocer `monedaSena`. **Rectificar la moneda** de una reserva sin seña (AI-067) cambia `moneda` y deja `monedaSena` en la anterior: una seña registrada después por esa API queda guardada en la moneda anterior, y la API nueva la interpreta en esa moneda |
| Esquema nuevo + API anterior, con señas en otra moneda ya registradas | **Integridad financiera:** descuenta esas señas del monto, las suma a lo pagado y las controla contra el plan como si estuvieran en la moneda de la reserva; las pantallas las muestran con la moneda equivocada |
| API nueva + frontend anterior (hasta que se publica Hosting) | Las altas toman la moneda de la reserva para la seña. Una edición del importe de una seña en otra moneda se rechaza (409, sin cambios): el importe no se reinterpreta. La ficha anterior muestra la seña con la moneda de la oferta. La rectificación de moneda de la pantalla anterior no envía `monedaSena`: la reserva queda con la seña (sin importe) en la moneda anterior; cargarle una seña desde la pantalla anterior se rechaza (409) y la pantalla nueva muestra esa moneda hasta que se elija otra |
| Job de vencimientos con imagen anterior o nueva | Compatible: solo cambia el estado de reservas vencidas y no escribe `monedaSena` |

**Antes de desplegar.**

1. Comprobar con el paso [8](#8-validar-el-esquema-antes-de-un-rollback-de-código) y `check-migrations.sh` que las migraciones nuevas son las esperadas.
2. **Con datos reales:** tomar un backup bajo demanda de Cloud SQL inmediatamente antes (por ejemplo, `gcloud sql backups create --instance=<instancia> --description="antes de AI-080"`) y registrar su id. El backup sirve para investigar, no para volver atrás sobre datos nuevos (ver "Rollback").
3. Elegir una ventana de baja actividad y avisar a los operadores.

**Durante la ventana** (desde que arranca el Job `migrate` hasta que la API nueva tiene el 100 % y Hosting está publicado; en producción `migrate`, `deploy` y `hosting` son operaciones manuales separadas y la ventana dura lo que tarde la secuencia completa). La aplicación no tiene modo de mantenimiento: la restricción es operativa.

- no crear reservas (fallan con la API anterior);
- no rectificar la moneda de ninguna reserva (AI-067): ni la API anterior ni la pantalla anterior actualizan la moneda de la seña;
- no registrar ni editar señas, en ninguna moneda, hasta que Hosting esté actualizado;
- las consultas siguen disponibles.

Impedirlo técnicamente (por ejemplo, cortar el tráfico de la API durante la ventana) requeriría cambiar el CD o la infraestructura: no se incluyó y, si se quiere, se decide aparte. Lo que se haya hecho igual se detecta con la consulta de los pasos 2 y 4.

**Orden y verificación** (el del CD, sin cambios):

1. `migrate` y verificación del esquema, de solo lectura:

   ```sql
   SELECT is_nullable, column_default FROM information_schema.columns
   WHERE table_name = 'Reserva' AND column_name = 'monedaSena';                 -- NO, null
   SELECT count(*) FROM "Reserva" WHERE "monedaSena" <> "moneda";              -- 0 justo después del backfill
   ```

2. `deploy`: la revisión nueva se crea **sin tráfico**, pasa el smoke y recién entonces se promueve; después, el smoke del servicio y la actualización del Job de vencimientos. Si algo falla antes de promover, el tráfico sigue en la revisión anterior (ver la tabla de despliegue parcial del CD). Antes de promover, esta consulta de solo lectura debe seguir vacía (hasta ahí solo la API anterior recibió tráfico y no puede crear diferencias legítimas):

   ```sql
   SELECT "id", "moneda", "monedaSena", "sena", "updatedAt" FROM "Reserva" WHERE "monedaSena" <> "moneda";
   ```

   Si devuelve filas, se rectificó una moneda durante la ventana: con `sena` vacía o 0, la moneda de la seña se elige al cargar la seña en la pantalla nueva; con importe, la API anterior registró la seña pensando en la moneda de la oferta y quedó guardada en la anterior: revisarla con el operador antes de operar esa reserva.
3. `hosting`.
4. Repetir la consulta del paso 2: además de las del paso 2, solo puede haber filas de señas registradas en otra moneda después de promover la API nueva, o rectificaciones hechas desde la pantalla anterior (sin importe). Recién entonces avisar que se pueden crear reservas, rectificar monedas y registrar señas en otra moneda.

**Despliegue parcial.**

| Estado | Integridad | Qué hacer |
|---|---|---|
| `migrate` falló | El CD se detiene antes de la API. Revisar el estado de la migración (`prisma migrate status`) antes de reintentar | Corregir y volver a ejecutar `migrate` |
| `migrate` bien, la API nueva no llegó a promoverse | Se conserva: solo la API nueva registra señas en otra moneda y todavía no recibió tráfico. No se pueden crear reservas | Corregir hacia adelante y volver a ejecutar `deploy` |
| API nueva promovida, Hosting sin publicar | Se conserva: ver la fila "API nueva + frontend anterior" | Volver a ejecutar `hosting` |
| Job de vencimientos sin actualizar | Compatible en ambos sentidos | Seguir el procedimiento del CD para ese caso |

**Recuperación: hacia adelante.** Ante un error de la API nueva, publicar por el CD una imagen corregida del mismo esquema. No volver a la API anterior.

**Rollback de la aplicación: no es seguro.** Además de no poder crear reservas, la API anterior calcula mal las ventas cuya seña está en otra moneda. Si igual hubiera que hacerlo, primero medir el impacto con una consulta de solo lectura:

```sql
SELECT count(*) FROM "Reserva" WHERE "sena" > 0 AND "monedaSena" <> "moneda";
```

- con 0 filas no hay montos mal interpretables, pero las altas siguen fallando;
- con filas, cada una de esas reservas y sus ventas quedan con importes mal interpretados mientras la API anterior esté activa.

No revertir la migración, no quitar la restricción `NOT NULL` ni restaurar un backup anterior sobre datos nuevos: se perderían señas registradas después.

### 9. Recuperar la coherencia entre PostgreSQL, Cloud Storage y las referencias

Restaurar la base a un backup lo devuelve al momento de ese backup, pero los archivos de Cloud Storage no viajan con él. El modelo `Archivos` guarda la clave del objeto en `linkArchivo`.

1. **Referencias sin objeto** (archivos borrados después del backup): listar `linkArchivo` de la base restaurada, comprobar su existencia en el bucket y recuperar por generación lo que siga en Soft Delete ([4](#4-recuperar-objetos-de-cloud-storage-por-generación)).
2. **Objetos sin referencia** (subidos después del backup): listarlos y conservarlos aparte para revisión. No borrarlos automáticamente: pueden ser los únicos que quedan de datos cargados después del backup.
3. Registrar la diferencia. Lo que no se pueda recuperar es pérdida dentro del RPO.

Una recuperación de almacenamiento no equivale a una recuperación consistente de toda la aplicación.

### 10. Verificar el sistema después de una recuperación

- **API:** `/health` responde 200 con `X-Request-Id`, y `/api/lotes` sin sesión responde 401. Mismo procedimiento que el smoke test del CD (`.github/scripts/cd/smoke-backend.sh`, con ID token de audiencia `status.url`).
- **Hosting:** `index.html` y asset principal del build, y `/api` respondiendo a través del sitio (`.github/scripts/cd/verify-hosting.sh`).
- **Jobs:** imagen esperada y comando `node dist/jobs/runExpirations.js` sin cambios. No ejecutar vencimientos a mano sobre datos restaurados sin decidirlo.
- **Logs:** consultas de [observabilidad-finops.md](observabilidad-finops.md#consultas-de-logs-explorer-después-del-despliegue).
- **Funcional:** QA de G4 con usuarios reales (fuera de G5).

### 11. Eliminar recursos temporales

```bash
gcloud sql instances delete $DEST --project=$P            # si se activó la protección contra eliminación, quitarla primero en el destino
gcloud sql instances list --project=$P --format="value(name,state)"
```

- Confirmar que solo queda `federala-staging-db`.
- Borrar las copias locales de datos restaurados.
- Los objetos de prueba en Soft Delete expiran solos a los 7 días.
- Revisar el presupuesto (USD 50) si una instancia temporal quedó activa.

## Riesgos y decisiones

- **Sin PITR:** el RPO depende del backup diario. Habilitar PITR (con su costo) es una decisión para producción (#316).
- **Cloud SQL zonal, sin alta disponibilidad:** una caída de zona requiere restaurar en otra zona, que es el procedimiento probado.
- **Backups ubicados en `us`:** fuera de la región de la instancia. Revisar residencia de datos y latencia de restauración para producción.
- **Retención corta** (7 backups y 7 días de Soft Delete): un incidente detectado tarde puede quedar fuera de la ventana.
- **La recuperación de almacenamiento no es una recuperación de la aplicación:** ver [9](#9-recuperar-la-coherencia-entre-postgresql-cloud-storage-y-las-referencias).
- **El rollback de código no revierte migraciones:** ver [8](#8-validar-el-esquema-antes-de-un-rollback-de-código).
- **Costos:** una instancia restaurada `db-g1-small` cuesta mientras exista y debe borrarse al terminar.
- **Pendiente:** validación lógica completa de una base restaurada (consultas de [3](#3-verificar-la-integridad-lógica-pendiente-de-ejecutar) y reconexión controlada de un backend de prueba).

## Matriz final de G5

| Bloque | Implementado | Validado localmente | Validado remotamente | Pendiente de aceptación |
|---|---|---|---|---|
| **G5.1** Diagnóstico y baseline | Sí | — | — | — |
| **G5.2** CI (#291, PR #373) | Backend, Frontend y Docker CI | Sí (suites, negativos, `actionlint` y ShellCheck) | Sí: los tres CI en PR #373 y PR #384 | Required checks en `main` (decisión de G5.4/G4) |
| **G5.3** Observabilidad y FinOps (#293, #294 parcial; PR #383) | 5 políticas, dashboard, presupuesto, logger estructurado | Sí (tests del logger) | Logger desplegado en `00005-ney` con `GOOGLE_CLOUD_PROJECT`; registros JSON con `requestId` y severidad INFO/WARNING en Cloud Logging | Correlación exacta con Cloud Trace; Job fallido aislado; OpenTelemetry según rúbrica; escaneo de datos sensibles posterior al despliegue; revisión visual del dashboard; uptime (G4) |
| **G5.4** CD con WIF (#292, PR #384) | Workflow, scripts, escaneo, migraciones, despliegue | Sí (arnés de 68 casos, política y Docker real) | Sí: preflight [46273885379](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/46273885379) y deploy [46274101516](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/46274101516); revisión `00005-ney` | Ejecución real de un rollback (procedimiento disponible, no ejecutado); activar *Prevent self-review* en el Environment `staging` (existe con revisores y política de rama) |
| **G5.5** Recuperación (#285, #287; aporte a #316) | Backups, Soft Delete, revisiones, versiones de Hosting, runbook | — | Restauración real de Cloud SQL en instancia independiente; recuperación de un objeto GCS con SHA-256 idéntico; limpieza verificada | Integridad lógica de la base restaurada; RTO integral del sistema; criterios productivos de #316 (RPO/RTO acordados con el Club) |

G5 queda **implementado y con validación operativa en staging**. La aceptación integral depende de los pendientes de la última columna, trasladados a G4 (uptime, QA funcional, seguridad, *Prevent self-review*) y G6 (requisitos académicos: OpenTelemetry, evidencias finales).
