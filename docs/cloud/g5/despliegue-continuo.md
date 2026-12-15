# G5.4 — Despliegue continuo de staging (GitHub Actions + WIF)

Issue: #292 (CL-11). Workflow: [`.github/workflows/staging-cd.yml`](../../../.github/workflows/staging-cd.yml). Scripts: [`.github/scripts/cd/`](../../../.github/scripts/cd/).

Estado: **implementado y validado en staging**. PR #384 fusionado el 29/11/2026, con preflight y deploy reales exitosos (ver [Validación operativa](#validación-operativa-29112026)). El rollback está disponible como procedimiento, pero no se ejecutó.

## Arquitectura

```text
workflow_dispatch en main (modo preflight | deploy)
 └─ guard ─ origen permitido + tests de los scripts del CD
     ├─ backend-ci ─┐                       (mismos workflows que los PR, sobre el SHA exacto)
     ├─ frontend-ci ─ build-web ────────────┤ build de Hosting → artefacto + SHA256SUMS
     └─ docker-ci ── scan ──────────────────┤ imágenes validadas → artefacto → Trivy + política
                                            ▼
                         preflight (WIF, solo lectura) ── estado previo, migraciones nuevas
                                            ▼  (solo modo deploy)
          publish → migrate → deploy-api → update-expirations → deploy-hosting
          (digest)  (Job)    (sin tráfico → smoke → 100 %)  (mismo digest)  (Firebase)
                                            ▼
                         report (siempre) ── resultado por etapa, evidencia y rollback
```

- Solo los seis jobs que operan en Google Cloud tienen `id-token: write`: `preflight`, `publish`, `migrate`, `deploy-api`, `update-expirations` y `deploy-hosting`. El resto tiene `contents: read`.
- Ningún job compila ni escanea con credenciales cloud.
- Cada job falla ante cualquier error y las etapas siguientes no corren: es la condición por defecto de `needs`. Solo `report` corre siempre.

## Workload Identity Federation

| Elemento | Valor |
|---|---|
| Provider | `projects/28822223940/locations/global/workloadIdentityPools/github-actions/providers/federala-staging` (issuer `https://token.actions.githubusercontent.com`) |
| Cuenta | `federala-deployer-sa@la-federala-staging-utn.iam.gserviceaccount.com` |
| Condición | `repository_owner_id == '330195578'` ∧ `repository_id == '967754173'` ∧ `ref == 'refs/heads/main'` ∧ `workflow_ref == 'La-Federala-UTN-FRLP/Club-La-Federala/.github/workflows/staging-cd.yml@refs/heads/main'` ∧ `event_name == 'workflow_dispatch'` |
| Vínculo | El principal federado tiene `roles/iam.workloadIdentityUser` sobre el deployer, limitado al repository ID |

- **Sin claves.** `google-github-actions/auth` v3.0.0 intercambia el token OIDC del job por credenciales de corta duración. El archivo `gha-creds-*.json` que crea es una configuración `external_account`: describe cómo pedir el token, no contiene una clave privada.
- **Ciclo de vida del archivo.** Se borra al terminar el job. No forma parte de ningún contexto de build: las imágenes se construyen en Docker CI, sin credenciales. Los artefactos suben rutas explícitas de `$RUNNER_TEMP`.
- **Renovación.** Las credenciales `external_account` se renuevan solas mientras el job esté vivo. Cada job se autentica cerca de sus operaciones y el ID token del smoke test se genera inmediatamente antes de usarlo (vale 1 h).
- **ID token del smoke test.** `roles/iam.workloadIdentityUser` incluye `iam.serviceAccounts.getOpenIdToken` (verificado con `gcloud iam roles describe`), así que no hace falta `roles/iam.serviceAccountTokenCreator`.
- **El nombre del archivo, la rama y el evento son parte de la confianza.** Renombrar `staging-cd.yml` o ejecutarlo desde otra rama rompe la federación. El job `guard` repite esas condiciones para fallar antes de cualquier build.

## IAM del deployer

| Recurso | Rol | Uso en el CD |
|---|---|---|
| Artifact Registry `federala-backend` | `artifactregistry.writer` | Publicar `api` y `migrate`, listar tags |
| `federala-staging-api` | `run.developer`, `run.invoker` | Nueva revisión, tráfico, describir; invocar el smoke test |
| `federala-staging-migrate` y `federala-staging-expirations` | `run.developer` | Actualizar imagen, ejecutar migrate, describir y listar ejecuciones |
| `federala-web-sa`, `federala-migrate-sa`, `federala-expirations-sa` | `iam.serviceAccountUser` | Desplegar revisiones o Jobs que corren con esas identidades |
| Proyecto | `firebasehosting.admin`, `serviceusage.apiKeysViewer` | `firebase deploy --only hosting`, leer releases |

- **Sin lectura de Cloud Logging.** El deployer no la tiene, a propósito. La verificación de los logs estructurados la hace un operador con acceso de lectura (ver [Observabilidad](#observabilidad)). No se piden roles nuevos.
- **Fallas posibles de la primera ejecución por permisos:**
  - Listar ejecuciones de Jobs y describir revisiones debería estar incluido en `run.developer` sobre el recurso.
  - `firebase deploy` con credenciales `external_account` depende de que Firebase CLI acepte ADC federadas.

  Si alguna de estas falla, el CD se detiene en el preflight o en ese job, sin efectos posteriores. El permiso faltante se propone en la revisión con su comando, sin ejecutarlo.

## Contrato del workflow

- **Trigger:** solo `workflow_dispatch`. El input `mode` admite `preflight` (por defecto) o `deploy`. No se elige proyecto, imagen, rama ni recurso: todo está fijo en el workflow.
- **Quién puede ejecutarlo:** cualquier persona con permiso de escritura en el repositorio (GitHub Actions → *Staging CD* → *Run workflow*, rama `main`).
- **Protección de `main` hoy:** reglas de PR obligatorio, historial lineal, sin force-push ni borrado, y **sin status checks obligatorios**.
- **Puerta de despliegue:** la validación completa del SHA exacto (los tres CI) dentro de la misma ejecución, independientemente de la configuración de *branch protection*.
- **Modo `preflight`:** autentica por WIF y solo lee. No depende de los CI ni del escaneo, así que corre aunque el escaneo esté bloqueando. `publish` y todo lo posterior requieren `mode == deploy`, así que no se publican imágenes ni se modifican Cloud Run, Jobs, migraciones, Firebase ni IAM. El arnés verifica que el preflight no llama a ningún comando de actualización.
- **Punto de autorización — GitHub Environment `staging`:** el job `publish`, primera operación que modifica GCP, declara `environment: staging`. Los jobs siguientes dependen de él, así que una sola aprobación cubre el despliegue completo; `preflight` no la requiere. Hoy el environment **no existe** (hay `Preview` y `Production`, ajenos a este flujo). Si no se crea antes de la primera ejecución en modo `deploy`, GitHub lo crea **sin protección** y no hay espera. Configuración manual (*Settings → Environments → New environment: `staging`*):
  - **Deployment branches and tags:** *Selected branches and tags*, solo `main`.
  - **Required reviewers:** responsables técnicos autorizados a desplegar staging (hasta 6).
  - **Prevent self-review:** activado, para que quien lanza el workflow no pueda aprobarlo.
  - Sin secretos ni variables de environment: el CD no los usa.

  Esto no afecta la condición de WIF: no usa el claim `sub`, que con environment pasa a ser `repo:…:environment:staging`.
- **Concurrencia:** grupo global `staging-cd`, sin cancelar un despliegue en curso. Las ejecuciones nuevas esperan.
- **Actions** fijadas por SHA, verificadas en sus repositorios oficiales:

| Action | Versión | SHA |
|---|---|---|
| `actions/checkout` | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `actions/setup-node` | v7.1.0 | `949feb2413d6458794dcd2491c4babbbce0c15c1` |
| `actions/upload-artifact` | v7.0.2 | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |
| `actions/download-artifact` | v8.0.2 | `9000827ccba6bdab643e8b6fd33ac0654aef8333` |
| `google-github-actions/auth` | v3.0.0 | `7c6bc770dae815cd3e89ee6cdf493a5fab2cc093` |
| `google-github-actions/setup-gcloud` | v3.0.1 | `aa5489c8933f4cc7a4f7d45035b3b1440c9c10db` |

Herramientas: Google Cloud CLI 582.0.0, Firebase CLI 15.37.0 y Trivy 0.76.2 (imagen oficial fijada por digest).

## Validación del commit integrado

Esto resuelve el pendiente de G5.2: el CD invoca `backend-ci.yml`, `frontend-ci.yml` y `docker-ci.yml` con `workflow_call` sobre el mismo SHA que despliega. Los workflows siguen corriendo en los PR igual que antes, con sus filtros `paths`. Cuando los invoca el CD, su grupo de concurrencia es propio de esa ejecución.

- **Baseline de ESLint:** la comparación contra la rama base necesita el merge commit del PR y solo corre en `pull_request`. Fuera de un PR, un paso explícito exige `refs/heads/main` e informa que el baseline de `main` es la referencia. `lint:baseline` (sin errores nuevos) y `test:lint-baseline` corren igual. Probado: en `main` pasa con aviso; en otra rama falla.
- **Docker CI** recibe `export-images: true`. Después de todas sus validaciones (metadatos, contenido, migraciones descartables y reejecución, Job, smoke en `PORT=8080`) exporta **esas mismas imágenes**: `runtime.tar`, `migrate.tar` y `SHA256SUMS`. Además publica los IDs y checksums como salidas del workflow, que es un segundo canal, independiente del artefacto.

## Artefactos e imágenes

| Artefacto | Contenido | Retención | Verificación |
|---|---|---|---|
| `cd-images` | `runtime.tar`, `migrate.tar`, `SHA256SUMS` | 1 día | `scan` y `publish` comprueban `SHA256SUMS` y lo comparan con las salidas de Docker CI. `publish` exige que el ID cargado sea el validado |
| `hosting-dist` | `dist/` y `SHA256SUMS` | 1 día | `deploy-hosting` comprueba `SHA256SUMS`, que el bundle no contenga la URL de un backend y que el primer rewrite de `firebase.json` envíe `/api` al servicio |
| `trivy-reports` | JSON de Trivy de las dos imágenes | 30 días | — |
| `estado-previo` y `evidencia-despliegue` | Revisión, imágenes y versión de Hosting previas; resultado por etapa y digests | 90 días | Sin valores sensibles |

- Las imágenes **no se reconstruyen** después de validarse y escanearse: se publican las que exportó Docker CI.
- **Tags:** el SHA completo del commit (`api:<sha>`, `migrate:<sha>`). Si ya existe, por una reejecución del mismo commit, se usa `<sha>-<run_id>`: nunca se mueve un tag publicado.
- **Despliegue por digest** (`…/api@sha256:…`), nunca por tag ni `latest`. La API y el Job de vencimientos reciben el mismo digest `api`, y el Job de migraciones el digest `migrate` del mismo commit.

## Política de escaneo

Trivy escanea las dos imágenes exportadas, con la base de vulnerabilidades del día (su versión queda en el resumen de la ejecución). La política está en [`.github/scripts/trivy-policy.mjs`](../../../.github/scripts/trivy-policy.mjs) y tiene tests propios:

- **Bloquea** ante una vulnerabilidad **CRITICAL con fix** (en cualquier capa) o una **HIGH con fix en dependencias de la aplicación** (`app/node_modules`).
- **Informa sin bloquear** el resto: sin fix, del sistema operativo, o de herramientas de la imagen base como el npm de `node:24-bookworm-slim`. Todo queda en el resumen y en `trivy-reports`.
- **Excepciones:** [`.github/trivy/exceptions.json`](../../../.github/trivy/exceptions.json).
  - Cada una es individual: id + imagen + paquete + **versión instalada**.
  - Declara advisory, ruta de dependencias, justificación, condición de eliminación (`removeWhen`), responsable de aceptación (`acceptanceOwner`) y vencimiento.
  - Solo aplica con `approved: true`, `approvedBy` y antes de `expires`.
  - **Una vulnerabilidad nueva, otra versión del paquete o una excepción vencida vuelven a bloquear.**
- **Evaluaciones** (`assessments`): todo CRITICAL sin fix debe tener su aplicabilidad registrada. Si falta, el paso emite una advertencia visible, sin bloquear.
- Un archivo o un reporte inválido hace fallar el paso.

### Las tres vulnerabilidades del Prisma CLI: corregidas con overrides focalizados

El primer escaneo (2026-11-29, sobre `e94b6a9`) bloqueó la imagen `migrate` por tres vulnerabilidades HIGH con fix en dependencias transitivas del Prisma CLI. **Se decidió no aceptar excepciones y corregir la dependencia**, manteniendo Prisma 6.18.0, con `overrides` acotados al árbol de `@prisma/config` en `Backend/package.json`:

```json
"overrides": { "@prisma/config": { "effect": "3.22.1", "deepmerge-ts": "8.0.0" } }
```

El lockfile se actualizó con npm (10.9.2, la versión que lo venía generando, para no introducir cambios de metadatos). El diff solo toca `effect` (3.18.4 → 3.22.1) y `deepmerge-ts` (7.1.5 → 8.0.0); `effect` 3.22.1 tiene las mismas dependencias que 3.18.4.

| Advisory | Paquete (instalada → corregida) | Ruta | Condición de explotación | Aplicabilidad al Job migrate |
|---|---|---|---|---|
| CVE-2026-40345 / [GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) | `deepmerge-ts` 7.1.5 → 8.0.0 | `prisma@6.18.0 > @prisma/config > deepmerge-ts` | Mergear dos objetos con autorreferencias en la misma ruta (stack exhaustion) | `@prisma/config` lo usa solo como merger del cargador de `prisma.config.*` (c12, con dotenv, rc, giget, extend y package.json deshabilitados). El repo no tiene `prisma.config.*`. Explotarlo requiere controlar ese archivo. **No aplica** |
| CVE-2026-121707 / [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw) | `effect` 3.18.4 → 3.22.1 | `prisma > @prisma/config > effect` | Decodificar entrada no confiable con `Schema.TemplateLiteral` de dos o más spans (ReDoS) | `@prisma/config` no usa `TemplateLiteral` y el CLI procesa archivos del repo. **No aplica** |
| CVE-2026-32887 / [GHSA-38f7-945m-qr2g](https://github.com/advisories/GHSA-38f7-945m-qr2g) | `effect` 3.18.4 → 3.20.0 | `prisma > @prisma/config > effect` | Requests concurrentes con `AsyncLocalStorage` dentro de fibers de Effect (RPC) | `@prisma/config` no usa `AsyncLocalStorage` y el Job es un CLI one-shot. **No aplica** |

Aunque no aplicaban, la corrección elimina la necesidad de excepciones. Ninguno de los tres daba ejecución de código ni lectura de datos de Cloud SQL o de los secretos del Job; el peor caso era una falla o un timeout del propio Job.

**Compatibilidad de `deepmerge-ts` 8:** según las notas oficiales de la release 8.0.0, los cambios incompatibles son estos:

- los `Map` se combinan en profundidad;
- se renombraron tipos (solo TypeScript);
- `deepmergeInto` deja de mutar sus entradas.

`@prisma/config` 6.18 solo importa `deepmerge` como función de merge del cargador de `prisma.config.*` (c12), y el repositorio no tiene ese archivo: en el uso actual no se invoca. **Riesgo residual:** si en el futuro se agrega un `prisma.config.ts` con `Map` en la configuración, el merge se comportaría distinto.

`effect` sube de minor dentro de 3.x.

**Evaluación previa en sandbox** (copia de `package.json`, lockfile y `prisma/`, con PostgreSQL 17 descartable):

| Variante | effect / deepmerge-ts | `validate`, `generate`, `migrate deploy` (69) y `status` | `npm audit --omit=dev` sobre esos paquetes |
|---|---|---|---|
| Actual, Prisma 6.18.0 | 3.18.4 / 7.1.5 | OK | high |
| Prisma 6.19.3 | 3.21.0 / 7.1.5 | OK | high (corrige solo CVE-2026-32887) |
| Prisma 6.18.0 + `overrides` `effect@3.22.1`, `deepmerge-ts@8.0.0` | 3.22.1 / 8.0.0 | OK | sin hallazgos |
| Prisma 6.19.3 + los mismos `overrides` | 3.22.1 / 8.0.0 | OK | sin hallazgos |

**Validación de la corrección aplicada** (29/11/2026):

- **Dependencias:** `npm ci` limpio en Linux; `npm ls` muestra `deepmerge-ts@8.0.0` y `effect@3.22.1` (*overridden*), sin otras copias. `npm audit --omit=dev` sin hallazgos en `effect`, `deepmerge-ts`, `@prisma/config` y `prisma`.
- **Backend** (Linux, sin salida a Internet después de `npm ci`): `prisma generate` y `validate` OK, typecheck OK, build OK. `npm test`: 116/116 suites y 4214/4214 tests. `migrate deploy`: 69 migraciones. Integración: 4/4 suites y 21/21 tests.
- **Docker:** los pasos reales de `docker-ci.yml` sobre imágenes reconstruidas pasaron todos:
  - metadatos y contenido; Prisma CLI y cliente 6.18.0;
  - 69 migraciones aplicadas y reejecución sin pendientes;
  - Job de vencimientos;
  - `/health` en el puerto 8080 y cierre limpio con SIGTERM;
  - exportación para el CD.
- **Trivy** sobre esas imágenes exportadas, con la base del 2026-11-29 01:03 UTC:

| Imagen | Antes | Después | Bloqueantes antes → después |
|---|---|---|---|
| runtime | 288 | 288 | 0 → 0 |
| migrate | 291 | 288 | **3 → 0**. Los tres advisories ya no aparecen |

  Control: con la misma política y el mismo archivo de excepciones (vacío), el reporte de `migrate` anterior al override sigue bloqueando. El escaneo pasa por la corrección, no por un cambio de política.
- **Excepciones:** se eliminaron las tres. `exceptions.json` queda sin excepciones, con el mecanismo y sus tests intactos y con las evaluaciones de CRITICAL sin fix.

**Retirar los overrides** cuando una versión compatible de Prisma (o de `@prisma/config`) traiga `effect` 3.22.1 o posterior y `deepmerge-ts` 8.0.0 o posterior. Ese PR borra el bloque `overrides` y verifica con el mismo escaneo que los advisories no vuelven.

**Hallazgos residuales** (no corregidos por este cambio). Las imágenes **no** están libres de vulnerabilidades: 288 hallazgos en cada una, 0 bloqueantes según la política.

**CRITICAL sin fix:** CVE-2023-45853 (zlib, `zipOpenNewFileInZip4_64` de minizip) está evaluado en las dos imágenes y **no aplica**. `zlib1g` 1:1.2.13.dfsg-1 trae solo `libz.so` y no hay ningún paquete ni biblioteca minizip (verificado con `dpkg` y `find`). Debian lo marca `will_not_fix`.

Hallazgos con fix que no bloquean y deben revisarse antes de producción:

- HIGH de Debian, como `libpam` y `libzstd`: requieren reconstruir sobre una base actualizada;
- el npm de la imagen base;
- `uuid` en la aplicación.

## Migraciones

1. El **preflight** obtiene el commit de la imagen que usa hoy el Job migrate:
   1. toma su digest;
   2. busca los tags de ese digest en Artifact Registry;
   3. de cada tag extrae un hash de 12 a 40 caracteres, con prefijo opcional como `g4-`;
   4. lo resuelve en el historial completo.

   Después revisa las migraciones entre ese commit y el que se despliega (`check-migrations.sh`). Si no puede resolver el commit, se detiene: es fail-closed, no hay una vía alternativa que omita la revisión.

   Verificado con datos reales el 29/11/2026: el digest `migrate@sha256:bfefaeff…` tiene el tag `b671914a92f4`, que resuelve a `b671914a92f403aad1003a52265eef034a46faa3`, y `check-migrations.sh` informa "Migraciones nuevas: ninguna" hasta `HEAD`. La primera ejecución puede avanzar. Las imágenes que publique el CD llevan el SHA completo como tag.
2. **Se detiene si:**
   - se modificó, borró o renombró una migración existente;
   - una migración nueva contiene `DROP TABLE`, `COLUMN`, `SCHEMA` o `TYPE`; `TRUNCATE`; `DELETE FROM`; renombres; cambios de tipo; o `SET NOT NULL` sin figurar en [`.github/cd/migraciones-aprobadas.txt`](../../../.github/cd/migraciones-aprobadas.txt), que se edita y revisa en PR.

   Durante el despliegue, el backend anterior sigue sirviendo con el esquema nuevo: las migraciones deben ser compatibles con él. **El detector de SQL por patrones es una protección adicional, no una demostración de compatibilidad.** Una migración sin esos patrones puede ser incompatible igual (por ejemplo, un `CHECK` nuevo o un índice único). La compatibilidad la decide la revisión del SQL en el PR.
3. El job `migrate` actualiza **solo la imagen** del Job existente y verifica que no haya cambiado nada más. Después lo ejecuta con `--wait` y exige 1 tarea exitosa y 0 fallidas. Si falla, el CD se detiene antes de API, expirations y Hosting.
4. El Job ejecuta el CMD de la imagen, `prisma migrate deploy`. El CD no ejecuta `migrate dev`, `db push`, `reset` ni seeds, y no toca variables ni secretos del Job.
5. Al momento de escribir esto, no hay migraciones nuevas ni modificadas entre la imagen migrate desplegada (`b671914`) y `e94b6a9`.

**Un rollback de código no revierte el esquema.** El CD no hace rollback de la base. Los backups de Cloud SQL existen (habilitados, sin PITR), pero no se probó ninguna restauración: eso es G5.5.

## Despliegue

- **API (`deploy-api`):**
  1. `gcloud run deploy` crea una revisión **sin tráfico** con el tag `candidate`. Solo cambian la imagen (por digest) y `GOOGLE_CLOUD_PROJECT=la-federala-staging-utn`, con `--update-env-vars`, que no toca las demás variables ni las referencias a Secret Manager. El resto se hereda de la revisión actual: identidad, Direct VPC, ingress, IAM, escalado, CPU y memoria, concurrencia y timeouts. Nunca se usa `--allow-unauthenticated` ni `--no-invoker-iam-check`. Desde el 29/11/2026 el servicio tiene el Invoker IAM Check deshabilitado por decisión del coordinador ([acceso público](../g4/dataset-demo-staging.md#acceso-público-a-la-api-de-staging)): es una anotación del servicio y el CD la hereda sin modificarla.
  2. Se verifican la revisión Ready, el digest, la identidad, la variable y que el tráfico siga 100 % en la revisión anterior.
  3. Smoke test sobre la URL de la candidata.
  4. Promoción al 100 % y smoke test sobre la URL del servicio.
- **Job de vencimientos (`update-expirations`):** solo la imagen, con el mismo digest que la API. Verifica que comando, identidad, variables, reintentos y timeout no cambiaron. No lo ejecuta y no toca Cloud Scheduler.
- **Hosting (`deploy-hosting`):** publica el build de `build-web`, compilado con los tres flags en `false`, validados por el guard de `config/hosting.js`. El bundle no lleva la URL de la API: el navegador llama a `/api` y el rewrite de `firebase.json` lo envía a `federala-staging-api`. Usa `firebase deploy --only hosting --project la-federala-staging-utn` con ADC federadas. No usa `FIREBASE_TOKEN` ni toca otros productos de Firebase ni `firebase.json`.
  - **Permiso por confirmar:** la documentación de Firebase no dice qué permiso sobre Cloud Run necesita quien publica un rewrite. El deployer tiene `run.developer` sobre el servicio. Si la primera publicación falla por permisos, proponer el que falte en la revisión; no ampliarlos por adelantado.

## Smoke tests

**Backend:** la autenticación IAM de Cloud Run va en `X-Serverless-Authorization`, con el ID token del deployer, que nunca se imprime. No usa credenciales de la aplicación ni inicia sesión:

- `/health` responde 200 con `{"status":"ok"}`, `X-Request-Id` (UUID) y `Cache-Control: no-store`;
- `/api/lotes` **sin sesión** responde 401 con `{"success":false,"code":"UNAUTHORIZED"}` y `Cache-Control: no-store`;
- un logout sin cookie responde 403 `CSRF_REJECTED` si falta `X-CSRF-Protection`, y 204 con esa cabecera y el origen del sitio. Esto último falla, antes de promover la revisión, si `FRONTEND_URL` no es exactamente el sitio publicado.

Nada de esto prueba la conexión a PostgreSQL, los permisos de `federala_app` ni un login real. La verificación funcional con usuarios es de G4.

**Hosting:** contra `https://la-federala-staging-utn.web.app`:

- el `index.html` servido es idéntico (sha256) al del build;
- el asset JS principal responde 200 y es el del build;
- `/reportes` devuelve el mismo index (rewrite SPA);
- las comprobaciones de `/api` se repiten a través del sitio: prueban que el rewrite llega a Cloud Run y conserva `Origin` y la cabecera CSRF.

El paso de la cookie y el login se comprueban a mano: [qué falta comprobar](../../architecture/identidad-y-acceso.md#firebase-hosting-qué-falta-comprobar).

**Audiencia del ID token:** la documentación de Cloud Run sobre autenticación servicio a servicio indica que, al invocar una revisión por traffic tag, la audiencia sigue siendo la URL del servicio principal.

- El preflight lee `status.url` del servicio real (`https://federala-staging-api-mycbztjbea-rj.a.run.app`) y el token se emite con esa audiencia, también para la URL con tag de la candidata.
- El preflight verifica además que la URL fija del workflow (`…-28822223940.southamerica-east1.run.app`, la del smoke después de promover) figure entre las URLs del servicio (`run.googleapis.com/urls`).
- El token lo genera `google-github-actions/auth` con `token_format: id_token`, por impersonación: `roles/iam.workloadIdentityUser` alcanza y no hace falta TokenCreator. La action lo enmascara, se pasa solo por variable de entorno al script y nunca se imprime.
- Las credenciales de los demás pasos son `external_account` y se renuevan solas mientras el job esté vivo. El ID token dura 1 h y se emite justo antes del smoke.

**Tráfico y tag temporal:**

- La candidata se crea con `--no-traffic` y el script verifica que la revisión anterior conserva el 100 % antes del smoke.
- Si el smoke falla, no se promueve: el tráfico queda intacto y el tag `candidate` sigue en la revisión fallida, sin tráfico, para diagnóstico. El próximo despliegue lo reasigna y `report` deja el comando para quitarlo.
- Después de promover, `promote-api.sh` elimina el tag (`--remove-tags=candidate`) y verifica que el tráfico siga 100 % en la revisión nueva.

### Observabilidad

El resumen de la ejecución deja la consulta de Logs Explorer para la revisión nueva. Un operador con lectura de logs confirma:

- JSON con `severity`;
- `requestId` igual al header `X-Request-Id`;
- el campo `trace` del log de la app igual al del log de requests (requiere `GOOGLE_CLOUD_PROJECT`, que este despliegue configura);
- el escaneo de `__session`, `Bearer` y `password` sin coincidencias (consultas en [observabilidad-finops.md](observabilidad-finops.md)).

El uptime monitoring y la QA funcional dependen de G4.

## Fallos y estados parciales

| Falla | Qué quedó modificado | Qué hacer |
|---|---|---|
| Origen no permitido, CI, escaneo o build web | Nada | Corregir y volver a ejecutar |
| WIF o preflight | Nada (solo lectura) | Revisar el mensaje (identidad, recurso, rollout en curso, migraciones) |
| `publish` | Como mucho, imágenes nuevas en Artifact Registry (inocuas) | Volver a ejecutar |
| `migrate` | Imagen del Job migrate y, si llegó a correr, parte del esquema | No continuar. Revisar la ejecución. Restaurar la imagen anterior del Job si corresponde |
| `deploy-api` antes de promover (no Ready, smoke) | Revisión nueva sin tráfico, con tag `candidate` | Nada en el tráfico. Diagnosticar con la revisión |
| `deploy-api` después de promover | Tráfico en la revisión nueva | Rollback de tráfico |
| `update-expirations` | API nueva; Job con imagen anterior o nueva | Reintentar, o restaurar la imagen anterior del Job |
| `deploy-hosting` | API y Jobs nuevos; Hosting anterior o nuevo | Revisar la versión publicada. Hacer rollback de Hosting si quedó una versión defectuosa |

El job `report` corre siempre: muestra el resultado de cada etapa, qué recurso modifica cada una y los comandos de rollback con los valores previos reales.

## Rollback

Los valores `<…>` salen del artefacto `estado-previo` o del resumen de la ejecución. La base de datos no se revierte. Antes de volver a una revisión anterior hay que confirmar que es compatible con las migraciones aplicadas.

**Estos comandos no sirven siempre.** Con una versión previa a D4.2 (JWT), la API y Hosting solo funcionan si se revierten juntos, y quien ya tenga la contraseña restablecida no puede entrar. En ese caso se corrige hacia adelante: [Transición en staging](../../architecture/identidad-y-acceso.md#transición-en-staging).

```bash
P=la-federala-staging-utn; R=southamerica-east1
gcloud run services update-traffic federala-staging-api --project=$P --region=$R --to-revisions=<revision-anterior>=100
gcloud run jobs update federala-staging-expirations --project=$P --region=$R --image=<imagen-anterior-expirations>
gcloud run jobs update federala-staging-migrate --project=$P --region=$R --image=<imagen-anterior-migrate>   # no ejecutar
npx firebase-tools@15.37.0 hosting:clone la-federala-staging-utn:@<version-anterior> la-federala-staging-utn:live --project $P
```

Valores previos al primer despliegue del CD (29/11/2026), que son el destino de un rollback hoy:

- revisión `federala-staging-api-00002-rsq`. Su imagen es el manifiesto `linux/amd64` `api@sha256:a6ed963f…`, dentro del índice OCI `api@sha256:81324d48…` publicado en G4: es la misma imagen;
- migrate `migrate@sha256:bfefaeff…`;
- expirations `api@sha256:632756ac…`;
- Hosting versión `312691564072d9f7`.

**El rollback no se ejecutó.** El procedimiento detallado está en [recuperacion.md](recuperacion.md#runbook). No hay migraciones entre los commits de las imágenes anteriores y `0228d6a`, así que hoy volver a `00002-rsq` es compatible con el esquema.

## Ejecución

1. Revisar y mergear el PR.
2. Crear el Environment `staging` con la configuración de [Contrato del workflow](#contrato-del-workflow).
3. Ejecutar **Staging CD** en modo `preflight` desde `main`. Comprueba la federación real y el estado de staging, y no modifica nada. No depende del escaneo.
4. Ejecutar en modo `deploy` y aprobar en el environment. Guardar el enlace de la ejecución, la revisión desplegada y los digests como evidencia de #292.

## Validación local (2026-11-29)

- **`actionlint` 1.7.12 con ShellCheck 0.11.0:** los cuatro workflows sin hallazgos. ShellCheck en severidad `style` sobre los 13 scripts del CD y el arnés de tests, también sin hallazgos.
- **Estructura:**
  - único trigger, permisos por job e `id-token` solo en los seis jobs cloud;
  - concurrencia sin cancelación y SHA pins;
  - autenticación después del checkout;
  - cadena de `needs` y condición por defecto en los jobs que modifican staging;
  - `report` siempre;
  - sin `credentials_json`, secretos, `FIREBASE_TOKEN` ni comandos de migración peligrosos.
- **`.github/scripts/tests/cd-scripts.test.sh`:** 68 casos con binarios falsos, cada negativo con su mensaje esperado y los scripts sin bit de ejecución, como en el runner. Cubre:
  - control de origen (rama, evento, fork, workflow, SHA);
  - migraciones (aditiva, destructiva, aprobada, histórica modificada);
  - preflight (identidad, tráfico dividido, rollout o Job en curso, commit irresoluble, URL fuera del servicio, audiencia = `status.url`, sin llamadas de actualización);
  - publicación (checksum, imagen distinta de la validada, tag existente);
  - migrate (falla, tarea fallida, ejecución en curso, cambio de identidad);
  - API (no Ready, tráfico movido, cambio de identidad);
  - smoke (503, sin `X-Request-Id`, ruta protegida abierta, URL externa);
  - promoción (tráfico dividido, limpieza del tag `candidate` y tag que no se elimina), expirations y Hosting (build alterado, error de Firebase, versión sin cambios);
  - resumen con estado parcial.
- **`trivy-policy.test.mjs`:** 9 tests con fixtures, incluidos versión distinta, vulnerabilidad nueva, excepción vencida, evaluación de CRITICAL sin fix por imagen y archivo versionado sin aprobaciones. Sobre los reportes reales, la política dio runtime 0 bloqueantes (con el CRITICAL de zlib evaluado). Para migrate dio 3 bloqueantes antes del override y 0 después, con el archivo de excepciones vacío.
- **Resolución del commit de la imagen migrate inicial:** el bloque real de `preflight.sh`, con los tags leídos de Artifact Registry, resuelve `b671914`, y `check-migrations.sh` no encuentra migraciones nuevas.
- **Override de Prisma** (ver [Política de escaneo](#política-de-escaneo)):
  - sandbox con cuatro variantes;
  - con el override aplicado: `npm ci`, backend completo (116 suites, 4214 tests, 69 migraciones, integración 4/21);
  - Docker CI completo sobre imágenes reconstruidas;
  - Trivy: migrate pasa de 3 a 0 bloqueantes.
- **Docker real:** el paso de exportación y la verificación de `scan` aceptan los archivos íntegros y rechazan un `migrate.tar` alterado. La imagen cargada desde el artefacto tiene el ID validado.
## Validación operativa (29/11/2026)

**CI del PR #384** (head `4a07172`, fusionado como `0228d6a` el 29/11/2026 a las 14:21 UTC), las tres en *success*:

- [Backend CI 46269836128](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/46269836128)
- [Frontend CI 46269836133](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/46269836133)
- [Docker CI 46269836111](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/46269836111)

**Staging CD sobre `0228d6afc6e15515aa5ba5799c347ec347262e71`:**

| Ejecución | Resultado | Duración |
|---|---|---|
| [preflight 46273885379](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/46273885379) | success: autenticación WIF real y operaciones mutantes omitidas | 1 min 10 s (14:37:51 → 14:39:01 UTC) |
| [deploy 46274101516](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/46274101516) | success | 14:40:14 → 14:49:05 UTC |

Jobs del deploy, todos en *success*:

| Job | Duración |
|---|---|
| Origen permitido | 15 s |
| Frontend CI | 31 s |
| Backend CI | 68 s |
| Docker CI | 89 s |
| Build de Hosting | 22 s |
| Trivy | 32 s |
| Preflight | 28 s |
| Publicar imágenes (environment `staging`) | 108 s |
| Migraciones | 58 s |
| API | 61 s |
| Job de vencimientos | 25 s |
| Firebase Hosting | 37 s |
| Resumen | 7 s |

**Estado desplegado**, comprobado de forma independiente con `gcloud` y la API de Hosting (solo lectura):

- **API:** revisión `federala-staging-api-00005-ney` con el 100 % del tráfico, sin tag `candidate` residual, con `GOOGLE_CLOUD_PROJECT` configurada.
- **Digests:**
  - runtime `api@sha256:2549da0452fb006eeb7c84e284832e23d6aef0b1f1fe84adacab73517df059ef`, usado por la API **y** el Job de vencimientos;
  - migrate `migrate@sha256:a93e36c8f4b3f795e7d2349fd066efb213eac4d6bfcfbe46e957acf4b2137803`.

  Las dos imágenes llevan el SHA completo del commit como tag.
- **Migraciones:** ejecución `federala-staging-migrate-k7m2k` (29/11/2026, terminó 14:46:20 UTC), 1 de 1 tareas exitosa, lanzada por la identidad deployer.
- **Hosting:** versión `fabe54c6d4015de3` publicada a las 14:48:46 UTC, con el mensaje `CD 0228d6afc6e1 run 46274101516`. La anterior es `312691564072d9f7`.
- **Smoke tests independientes:** `/health` 200 con `{"status":"ok"}`; `/api/lotes` sin JWT 401; `X-Request-Id` presente; Firebase Hosting 200.

**Environment `staging`:** existe, con política de ramas y 5 revisores requeridos. *Prevent self-review* está **desactivado**, contra lo recomendado en [Contrato del workflow](#contrato-del-workflow). Queda como configuración pendiente.

**Rollback:** procedimiento disponible y documentado; **no ejecutado**.

## Limitaciones y pendientes

- **Vulnerabilidades:** sin bloqueantes ni excepciones. Quedan los hallazgos residuales que no bloquean (ver [Política de escaneo](#política-de-escaneo)) y los overrides de Prisma, hasta que una versión compatible traiga las dependencias corregidas. `deepmerge-ts` 8 cambia el merge de `Map`, lo que importaría solo si se agrega un `prisma.config.*`.
- **Primera ejecución real:** confirmó la federación, los permisos de lectura de ejecuciones y revisiones, y `firebase deploy` con ADC federadas.
- **Environment `staging`:** activar *Prevent self-review*.
- **Rollback:** ejecutar una vez el procedimiento sobre staging para medir su tiempo real (no forma parte de G5.5).
- Las migraciones destructivas requieren aprobación por archivo. El detector por patrones es una protección adicional: no demuestra compatibilidad ni reemplaza la revisión del SQL.
- **Sin rollback automático:** el CD no revierte tráfico, imágenes ni Hosting por sí solo, solo deja los comandos. La base de datos no se revierte. La prueba integral de recuperación es G5.5.
- Las imágenes base (`node:24-bookworm-slim`, `postgres:17-alpine`) van por tag. La base de vulnerabilidades de Trivy cambia a diario, así que un CD puede bloquearse por un hallazgo nuevo sin cambios de código.
- **G4:** acceso público, CORS, rate limiting, uptime check y QA funcional. **G5.4/G4:** probes de startup y liveness.
- Producción no tiene CD y no se despliega desde este workflow.

## Cumplimiento de #292

| Criterio | Estado |
|---|---|
| OIDC + WIF con identidad deployer y permisos mínimos | Implementado. Usa la federación y el IAM existentes, sin roles nuevos |
| Artefacto rastreable SHA/digest | Implementado: tag con el SHA completo, despliegue por digest, evidencia |
| Migraciones controladas | Implementado: revisión previa, Job existente, corte ante falla |
| Despliegue de web, Job y frontend | Implementado |
| Producción no se despliega automáticamente | Cumplido |
| Sin claves JSON | Cumplido |
| Smoke tests y rollback | Smoke ejecutados en el deploy real; rollback documentado, no ejecutado |
| Evidencia: ejecución, revisión desplegada y digest | Cumplido: [deploy 46274101516](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/46274101516), revisión `00005-ney`, digests registrados |
