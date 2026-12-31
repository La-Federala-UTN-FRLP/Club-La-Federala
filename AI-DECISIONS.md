# AI Decisions

Registro técnico de usos relevantes de IA en decisiones de ingeniería de La Federala.

La IA asiste. La decisión final corresponde a validación humana; el PR y la revisión la integran formalmente al repositorio. Este archivo no guarda conversaciones completas: solo evidencia auditable de problemas, propuestas, validación humana y decisión adoptada.

Los identificadores son secuenciales (`AI-001`, `AI-002`, …) y no se vinculan a Issues ni Pull Requests.

## Criterio de registro

Registrar cuando la IA intervenga en arquitectura, Cloud, seguridad, diseño técnico, implementación o refactor relevante, debugging no trivial, infraestructura, CI/CD, datos, integración de IA en el producto, o un análisis que derive en una decisión importante.

No registrar correcciones ortográficas, formato Markdown, renombres triviales, autocompletados insignificantes ni explicaciones conceptuales que no terminen en una decisión.

## Entradas

### AI-001 — Estrategia de gobernanza del repositorio

**Fecha:** 2026-09-11  
**Área:** Desarrollo / Git / Gobernanza  
**Herramientas:** ChatGPT + Cursor

ChatGPT intervino en el análisis del problema, la comparación de alternativas y la definición y revisión de la estrategia. Cursor se usó para inspeccionar el repositorio, aplicar los cambios documentales acordados y validar coherencia local.

#### Problema

El repositorio venía con un flujo poco formalizado y ramas personales. Antes de Sprint 0 hacía falta dejar por escrito cómo se trabaja: ramas, `main`, PRs, commits, tablero, CI, documentación y registro de IA, alineado con el TPI Cloud 2026 y sin tocar todavía funcionalidad del producto.

#### Prompt / intención

Se pidió formalizar la gobernanza en documentación: GitHub Flow liviano con `main` como única rama estable, ramas cortas por cambio, PR obligatorio, revisión cruzada, Conventional Commits con scope, Knowledge Base en `docs/`, y un PR template propio de La Federala. Después se corrigió el tablero (GitHub Projects + WIP como requisito del TPI) y se pidió este registro obligatorio, con una primera entrada real sobre el trabajo en curso.

#### Propuesta generada por IA

Estructura de `CONTRIBUTING.md`, `docs/development/git-flow.md` y el PR template; convención de prefijos de rama; Squash & Merge; Issues opcionales; CI en transición (no exigir checks globales mientras el baseline esté en rojo); OpenAPI como contrato pendiente de reconciliación; `experiment/*` temporal; checkpoints futuros por tags sobre `main`. En un primer borrador, Projects/Kanban quedó documentado como no requerido.

#### Validación humana

Durante la validación humana se decidió no usar una rama permanente `develop` ni ramas personales. Al inicio se consideró que GitHub Projects aportaba poco; después se incorporó al comprobar que Projects + límites WIP son requisito explícito del TPI. Se mantuvieron Issues opcionales y sin número obligatorio en el nombre de rama. Se decidió no activar required checks de CI mientras el baseline técnico esté rojo. La documentación generada se revisó antes de proponerla a integración.

#### Decisión adoptada

Durante la validación humana se adoptó GitHub Flow liviano: `main` única rama estable, sin `develop`, ramas cortas, PR obligatorio, revisión cruzada y Squash & Merge. Commits con `tipo(scope): descripción`. GitHub Projects con Kanban Backlog / In Progress / Review / Done y WIP de una tarea principal In Progress por integrante. Issues opcionales. `docs/` es la Knowledge Base. OpenAPI no es contrato oficial hasta reconciliarlo. `experiment/*` es excepcional. Checkpoints futuros por tags sobre `main` validado. `AI-DECISIONS.md` es el registro obligatorio de usos relevantes de IA. La integración formal al repositorio queda a cargo del PR y de la revisión posterior.

> **SUPERSEDED (AI-013):** la OpenAPI (`Backend/documents/documentacionApi.yaml`) se reconcilió con la API real y es el contrato vigente, validado por test contra las rutas montadas.

#### Evidencia / archivos relacionados

- `CONTRIBUTING.md`
- `docs/development/git-flow.md`
- `.github/pull_request_template.md`
- `docs/00-introduccion.md`
- `README.md`
- `docs/architecture/overview.md`
- `.githooks/commit-msg`
- `AI-DECISIONS.md`

### AI-002 — Baseline de testing unitario del backend

**Fecha:** 2026-09-18
**Área:** Testing / Backend
**Herramientas:** Cursor

Cursor asistió en la auditoría, la migración de suites y la consolidación del harness. La decisión de alcance, deuda y siguiente trabajo la tomó validación humana (D1–D8 de la Issue #221).

#### Problema

La suite original del backend estaba mezclada con producción y no era un baseline usable:

- 8 suites, 136 tests, 112 PASS, 24 FAIL;
- tests dentro de `src/`;
- Jest acoplado a `src`;
- mocks Prisma dispersos;
- contratos legacy que no representaban el comportamiento actual.

#### Prompt / intención

Estabilizar testing unitario sin expandir a integration ni CI: separar `src` (producción) de `tests`, cubrir validations/domain/security/services con contratos de negocio, y dejar un harness Prisma mantenible.

#### Propuesta generada por IA

Adoptar Jest + ts-jest con raíz `Backend/tests/`; `tsconfig.json` para app/build y `tsconfig.test.json` para app + tests; factory Prisma por spec (no god-mock); scripts `test:validation`, `test:domain`, `test:service`, `test:unit`; assertions Prisma detalladas solo cuando protegen negocio o seguridad. Supertest/PostgreSQL real queda para una capa futura Integration/API.

#### Validación humana

Se confirmó que el alcance técnico de #221 está completo. Los bugs de producto detectados (incl. inconsistencia de `expireReservas`) van a Issues separados. Usuario y Venta se congelan como suites verdes válidas, sin reescritura. Se aprobó limpieza mínima (Jest `roots` solo en `tests/`). Después de #221 se priorizan P0 y luego Integration/API. No se configura CI todavía.

#### Decisión adoptada

Baseline de testing unitario del backend:

- Jest + ts-jest;
- tests solo en `Backend/tests/` (`validations`, `domain`, `security`, `services`, `support`);
- `src` = producción; `tests` = testing;
- `tsconfig.json` para aplicación/build; `tsconfig.test.json` incluye app + tests (typecheck distinto de Jest roots);
- factory Prisma por spec, mocks explícitos, tests orientados a comportamiento.

Resultado al cerrar #221: 13 suites, 389 tests, 389 PASS, 0 FAIL, typecheck PASS, build PASS, cero tests en `src/`.

Alternativas descartadas: mantener tests en `src`; migrar a Vitest; god-mock Prisma; cobertura porcentual como objetivo; mezclar integration/CI en #221.

Deuda conocida: Usuario/Venta verdes con harness más legacy; no todos los services tienen suite; controllers/routes/jobs e integration DB/API quedan fuera; coverage sin threshold; bugs de producto en Issues separados.

#### Evidencia / archivos relacionados

- `Backend/jest.config.js`
- `Backend/tsconfig.json`
- `Backend/tsconfig.test.json`
- `Backend/package.json`
- `Backend/tests/`
- `AI-DECISIONS.md`

### AI-003 — Aislamiento tenant y ownership en Ventas

**Fecha:** 2026-09-23
**Área:** Seguridad / Backend / Ventas
**Herramientas:** ChatGPT + Cursor

ChatGPT y Cursor intervinieron en la auditoría READ-ONLY del módulo Ventas, el diseño de regressions (RED primero), la implementación fail-closed en service y la auditoría final previa a commit/PR. La decisión de scope, contratos HTTP y deuda fuera de alcance correspondió a validación humana (Issue #232).

#### Problema

El módulo de Ventas tenía dos huecos de seguridad alcanzables por HTTP:

1. `GET /api/ventas/inmobiliaria/:id` permitía a una INMOBILIARIA consultar ventas de otro tenant modificando el ID de la URL (el service filtraba solo por el path, sin comparar con el actor).
2. `eliminarVenta` y `reactivarVenta` omitían ownership cuando una INMOBILIARIA no tenía `inmobiliariaId` (guard `role === INMOBILIARIA && inmobiliariaId != null`), provocando comportamiento fail-open en soft-delete y reactivación.

#### Prompt / intención

Corregir únicamente caminos cross-tenant alcanzables por HTTP; preservar ADMINISTRADOR/GESTOR; no ampliar roles en routes; no modificar lifecycle comercial de Venta; no tocar Pagos; aplicar regression-first (tests RED, luego fix); mantener routes como RBAC general y concentrar actor/tenant/ownership en service.

#### Propuesta generada por IA

- Transportar `req.user` desde el controller hacia `getVentasByInmobiliaria`.
- Agregar helpers privados locales en `venta.service.ts` (`forbidVenta`, `requireVentaActor`, `requireInmobiliariaContext`, `assertVentaOwnership`).
- Exigir actor en boundaries HTTP del service; exigir tenant si el actor es INMOBILIARIA; validar ownership por comparación estricta de `inmobiliariaId`.
- Usar 403 para foreign tenant, missing tenant y missing actor; mantener 404 para recurso inexistente y para listado vacío autorizado (contrato existente).
- No reescribir silenciosamente el `:id` del path; detectar mismatch y rechazar.
- Evitar abstracción multi-tenant compartida prematura con Reservas (helpers locales al dominio Venta).

#### Validación humana

Se limitó el scope a:

- `GET /api/ventas/inmobiliaria/:id`
- `PATCH /api/ventas/:id/eliminar`
- `PATCH /api/ventas/:id/reactivar`

Fuera de scope explícito: `GET /api/ventas`, `GET /api/ventas/:id`, create/update, Pagos, hard delete, lifecycle comercial, CORS, PII, Files, Cloud.

Fase 1: plumbing de actor + regressions RED sin implementar autorización. Fase 2: fix fail-closed. Auditoría final READ-ONLY antes de commit/PR.

#### Decisión adoptada

- Routes mantienen RBAC (sin cambios de roles).
- Controller transporta actor; service concentra actor, tenant y ownership.
- INMOBILIARIA solo opera sobre su tenant; foreign tenant → 403; missing tenant → 403; missing actor → 403.
- Venta Federala (`inmobiliariaId = null`) es ajena a INMO externa (`null !== tenantId`).
- ADMINISTRADOR/GESTOR conservan comportamiento previo (sin filtro tenant adicional en listado ni mutaciones).
- No se creó abstracción compartida entre Reserva y Venta.

#### Resultado

- `venta.service.test.ts` — 35 PASS
- `test:service` — 233 PASS
- `test:unit` — 465 PASS
- Jest global — 465 PASS
- typecheck — PASS
- build — PASS
- `git diff --check` — PASS (auditoría final, working tree local)

#### Evidencia / archivos relacionados

- `Backend/src/controllers/venta.controller.ts`
- `Backend/src/services/venta.service.ts`
- `Backend/tests/unit/services/venta.service.test.ts`
- `AI-DECISIONS.md`

### AI-004 — Política CORS fail-closed y allowlist exacta

**Fecha:** 2026-09-23
**Área:** Seguridad / Backend / Configuración
**Herramientas:** ChatGPT + Cursor

ChatGPT y Cursor intervinieron en la auditoría READ-ONLY de CORS, la extracción testeable de la allowlist, las regressions RED y el endurecimiento fail-closed. Las decisiones de contrato (`FRONTEND_URL` singular, localhost, deny limpio, scope) correspondieron a validación humana.

#### Problema

La política CORS en `app.ts` era fail-open:

- cualquier `Origin` terminaba en `callback(null, true)` (rama `else` permisiva);
- `FRONTEND_URL` era un string y se validaba con `String#indexOf` (matching de substring, no de lista);
- `http://localhost:5173` quedaba autorizado incondicionalmente;
- `credentials: true` estaba activo.

El backend autentica con JWT Bearer en `Authorization` y no usa cookies de sesión, así que no se clasificó como robo automático de sesión. Igual la allowlist estaba incorrectamente abierta y debía cerrarse antes de producción.

#### Prompt / intención

Endurecer CORS sin mezclar auth, frontend ni Cloud: fail-closed, matching exacto, preservar requests sin `Origin` y el DX local, extraer una función pura testeable, trabajar regression-first y evitar un framework de configuración.

#### Propuesta generada por IA

- Extraer `resolveCorsOrigin` pura (sin `process.env` interno).
- `FRONTEND_URL` singular; `trim` solo de la config; igualdad exacta (`===`).
- Localhost `http://localhost:5173` automático solo si `NODE_ENV !== 'production'`.
- Origin desconocido → `false`; `callback(null, false)` como deny limpio (no 500).
- Production sin `FRONTEND_URL`: el proceso arranca; allowlist browser vacía; sin Origin sigue permitido.
- Mantener `credentials: true` en este cambio.
- Dejar multi-origin y la validación global/fail-fast de env para un requisito futuro / #225.
- Tests unitarios de la función; sin capa HTTP Integration/API.

#### Validación humana

1. `FRONTEND_URL` es un origin, no CSV.
2. Sin Origin → permitido (curl, Postman, server-to-server, tooling).
3. Origin desconocido → deny sin `Error`/500.
4. Localhost automático solo fuera de `production`.
5. Production sin `FRONTEND_URL` no impide el boot y no autoriza browsers.
6. Puerto local oficial: `5173`.
7. Sin tests HTTP todavía; se testea la función pura.
8. Auth, frontend y Cloud fuera de scope.

Estrategia: auditoría READ-ONLY → extracción behavior-preserving → regressions RED → implementación GREEN → documentación.

#### Decisión adoptada

Política CORS fail-closed: un origin exacto, sin substring, sin CSV y sin regex. Localhost condicionado por entorno. Requests sin Origin permitidas. `credentials: true` se preserva. Inventario global de env pendiente de #225.

> **Actualización posterior (AI-012):** `credentials: true` se eliminó. La auth es Bearer-only y el API ya no anuncia `Access-Control-Allow-Credentials`. La allowlist de esta decisión no cambió.

#### Resultado

- `cors.origins.test.ts` — 11 PASS
- `test:unit` — 476 PASS
- Jest global — 476 PASS
- typecheck — PASS
- build — PASS
- `git diff --check` — PASS

#### Evidencia / archivos relacionados

- `Backend/src/app.ts`
- `Backend/src/config/cors.origins.ts`
- `Backend/tests/unit/security/cors.origins.test.ts`
- `Backend/.env.example`
- `docs/architecture/backend.md`
- `docs/architecture/overview.md`
- `docs/development/setup-local.md`
- `AI-DECISIONS.md`

### AI-005 — Contrato de arranque productivo del backend

**Fecha:** 2026-09-24
**Área:** Backend / Runtime / Cloud readiness
**Herramientas:** ChatGPT + Cursor

#### Problema

`npm start` ejecutaba `node dist/app.js`, pero `app.ts` solo compone y exporta Express: no llama `listen`. `npm run build` era únicamente `tsc`. Prisma Client se genera en `src/generated/prisma` (output custom); el JS compilado importa `../generated/prisma` desde `dist/` y espera `dist/generated/prisma`. `tsc` no copia el cliente, el runtime ni los binaries. Un checkout limpio con `npm ci && npm run build` no era reproducible sin un `prisma generate` previo en esa máquina.

#### Prompt / intención

Formalizar el contrato `npm ci && npm run build && npm start` como proceso Node compilado: `dist/server.js`, vivo, escuchando `PORT`, con Prisma resoluble y respuesta HTTP, sin `ts-node` / `ts-node-dev`. Docker, health, graceful shutdown, cron split y env/secrets quedaron fuera de este Issue.

#### Propuesta generada por IA

Auditoría READ-ONLY que confirmó el fallo (npm start exit 1, `MODULE_NOT_FOUND`, `dist/server.js` válido una vez copiado el cliente). Alternativas de entrypoint: `dist/server.js` vs `dist/app.js` vs mover `listen` a `app.ts`. Alternativas Prisma: generate+tsc insuficiente; copy a `dist/generated/prisma` (D1) vs migrar imports a `@prisma/client` (D2).

#### Validación humana

Se adoptó entrypoint `dist/server.js` y separación app/server. Se eligió D1 (mantener output custom y copiar el cliente al dist con un script Node cross-platform). No migrar imports a `@prisma/client` en este Issue. Docker, health, cron y env fuera de alcance.

#### Decisión adoptada

- `"start": "node dist/server.js"`
- `"build": "prisma generate && tsc && node scripts/copy-prisma-generated.cjs"`
- Copy con `fs.cpSync` desde `src/generated/prisma` hacia `dist/generated/prisma`
- Sin cambios en `app.ts`, `server.ts`, `schema.prisma`, Dockerfile ni compose

#### Resultado

- `test:unit` / `npm test -- --runInBand`: 16 suites, 476 PASS, 0 FAIL
- typecheck PASS
- build PASS (generate + tsc + copy)
- `npm start` con `ENABLE_CRON=false` y PORT libre: proceso vivo, `Server is running on port …`, sin `MODULE_NOT_FOUND`
- Smoke `GET /api/lotes` sin Authorization: HTTP 401, `Token no proporcionado`
- Clean copy sin `src/generated/prisma`: `npm ci` + `npm run build` PASS; `dist/generated/prisma` presente; `npm start` inicia y el smoke 401 se reproduce

#### Evidencia / archivos relacionados

- `Backend/package.json`
- `Backend/scripts/copy-prisma-generated.cjs`
- `Backend/README.md`
- `docs/architecture/backend.md`
- `docs/architecture/overview.md`
- `docs/development/setup-local.md`
- `AI-DECISIONS.md`

### AI-006 — Health y graceful shutdown del proceso web

**Fecha:** 2026-09-24
**Área:** Backend / Runtime / Operabilidad
**Herramientas:** ChatGPT + Cursor

#### Problema

El proceso productivo de #222 (`node dist/server.js`) arrancaba y escuchaba `PORT`, pero no tenía liveness HTTP, handlers `SIGTERM`/`SIGINT`, ni cleanup explícito. `app.listen` descartaba el `http.Server`. Había dos `PrismaClient` en el web process. El `ScheduledTask` de node-cron se descartaba. `GET /health` respondía 404.

#### Prompt / intención

Implementar liveness (`GET /health`) y graceful shutdown idempotente, unificando Prisma del proceso HTTP sobre el singleton, sin readiness, sin #224/#225 y sin tocar Docker/Cloud.

#### Propuesta generada por IA

Health: solo liveness vs liveness+readiness vs health con dependencias. Prisma: dos clients con cleanup separado vs singleton. Lifecycle: cierre inmediato vs graceful (stop cron → drain HTTP → `$disconnect`). Helper `serverLifecycle.ts` para testear shutdown sin importar `server.ts` (que hace `listen`).

#### Validación humana

- `GET /health`, body `{ "status": "ok" }`, sin dependencias, público, `Cache-Control: no-store`.
- Un único PrismaClient en el web process (`file.service` reutiliza `config/prisma.ts`).
- `SIGTERM`/`SIGINT`, stop cron, drain HTTP, disconnect Prisma, timeout 10 s.
- `process.exitCode = 0` en el camino feliz; `process.exit(1)` en timeout o fallo de disconnect.
- Sin readiness, sin env nuevas, sin cambiar `npm start`.

#### Decisión adoptada

- Ruta directa en `app.ts`.
- Shutdown extraído a `src/serverLifecycle.ts` (Jest no resuelve `server.lifecycle.ts` porque trata `.lifecycle` como extensión).
- Timer de 10 s con `unref()` para no retener el event loop tras un cierre exitoso.
- Tests: Supertest de health (env dummy de Supabase solo en test) y unitarios del lifecycle con mocks.

#### Resultado

- `npm run test:unit`: 18 suites, 486 PASS, 0 FAIL
- `npm test -- --runInBand`: 18 suites, 486 PASS, 0 FAIL
- typecheck PASS
- build PASS (`prisma generate` + `tsc` + copy)
- Smoke `GET /health`: HTTP 200, `{"status":"ok"}`, `Cache-Control: no-store`
- Smoke `GET /ready`: 404
- `process.emit('SIGTERM'|'SIGINT')` sobre el server compilado: logs de shutdown, Prisma disconnect, `exit_code: 0`; con cron, `Scheduler detenido`
- `process.kill(pid, 'SIGTERM')` desde otro proceso en Windows: terminación incondicional sin handlers (`exit 1`); POSIX no verificado en este host

#### Fuera de alcance

Readiness, #224, #225, Docker, Cloud, OpenAPI, ruido del logger en probes.

#### Evidencia / archivos relacionados

- `Backend/src/app.ts`
- `Backend/src/server.ts`
- `Backend/src/serverLifecycle.ts`
- `Backend/src/services/file.service.ts`
- `Backend/tests/unit/app/health.test.ts`
- `Backend/tests/unit/runtime/serverLifecycle.test.ts`
- `Backend/README.md`
- `docs/architecture/backend.md`
- `docs/architecture/overview.md`
- `docs/development/setup-local.md`
- `AI-DECISIONS.md`

### AI-007 — Separación de jobs periódicos del proceso web

**Fecha:** 2026-09-24
**Área:** Backend / Runtime / Jobs / Cloud readiness
**Herramientas:** ChatGPT + Cursor

#### Problema

El proceso web (`node dist/server.js`) importaba `node-cron`, programaba `runExpirations` cada hora (`0 * * * *`) y usaba `ENABLE_CRON` como workaround para no duplicar expiraciones. Cada instancia HTTP podía disparar el mismo trabajo. El runner CLI ya existía (`dist/jobs/runExpirations.js`) pero cerraba con `process.exit` sin `prisma.$disconnect()`.

#### Prompt / intención

Desacoplar el scheduler del proceso web: HTTP solamente; job one-shot compilado; lifecycle Prisma alineado con #223; sin locking, sin Docker, sin GCP y sin #225.

#### Propuesta generada por IA

Auditoría READ-ONLY: `node-cron` solo lo usaba `server.ts`; `runExpirations` ya era independiente de Express y no importaba Supabase; el script `jobs:expirations:prod` ya era el contrato compilado. Alternativas: cron in-process, endpoint HTTP invocado por scheduler, o CLI one-shot. Recomendación: CLI one-shot, eliminar `node-cron` y `ENABLE_CRON`, `$disconnect` + `exitCode` en el runner.

#### Validación humana

- Web HTTP-only: sin `node-cron`, sin `runExpirations`, sin `ENABLE_CRON`.
- Job: `node dist/jobs/runExpirations.js`, una ejecución, Prisma disconnect, `exitCode` 0/1.
- Sin `process.exit(0)` en el camino feliz.
- Sin locking / colas / SELECT FOR UPDATE.
- Cadencia horaria: no se redefine; queda expectativa de infra futura.
- Sin cambios de reglas en `expirePromotions` / `expireReservas` / `reserva.service`.

#### Decisión adoptada

- Web process = HTTP + health + graceful shutdown (#223 simplificado).
- Job process = CLI one-shot sobre el singleton Prisma existente.
- Eliminar dependencies `node-cron` y `@types/node-cron`.
- Eliminar `ENABLE_CRON`.
- Scheduler externo futuro (no implementado aquí); no endpoint HTTP de trigger.

#### Resultado

- `npm run test:unit`: 19 suites, 491 PASS, 0 FAIL
- `npm test -- --runInBand`: 19 suites, 491 PASS, 0 FAIL
- typecheck PASS
- build PASS (`prisma generate` + `tsc` + copy; `dist/jobs/runExpirations.js` presente)
- Smoke web `PORT=3041`: `GET /health` → 200 `{"status":"ok"}`, `Cache-Control: no-store`; sin logs `[CRON]`; proceso vivo
- Smoke shutdown `process.emit('SIGTERM')`: HTTP cerrado, Prisma desconectado, `exit_code: 0`; **no** aparece `Scheduler detenido`
- Smoke job fatal con `DATABASE_URL` dummy `127.0.0.1:1`: artefacto carga, Prisma resoluble, error fatal, proceso termina, `exit_code: 1`
- HAPPY PATH RUNTIME AGAINST DB: NOT VERIFIED (sin DB local/test aislada)

#### Fuera de alcance

#225 (dotenv/env/secrets), Docker, GCP/Cloud Scheduler, locking, reglas de `expirePromotions`.

#### Evidencia / archivos relacionados

- `Backend/src/server.ts`
- `Backend/src/serverLifecycle.ts`
- `Backend/src/jobs/runExpirations.ts`
- `Backend/package.json`
- `Backend/package-lock.json`
- `Backend/tests/unit/runtime/serverLifecycle.test.ts`
- `Backend/tests/unit/jobs/runExpirations.test.ts`
- `Backend/README.md`
- `docs/architecture/backend.md`
- `docs/architecture/overview.md`
- `docs/development/setup-local.md`
- `AI-DECISIONS.md`

### AI-008 — Contrato de configuración y secretos

**Fecha:** 2026-09-25
**Área:** Backend / Config / Runtime / Jobs
**Herramientas:** ChatGPT + Cursor

#### Problema

`process.env` disperso; `dotenv.config()` en `app.ts` después de imports estáticos (Supabase eager en `file.service`); JWT validado tarde; job sin carga consistente de `.env` local; `.env.example` incompleto.

#### Evidencia

Auditoría READ-ONLY #225: inventario de consumidores, orden de imports vs dotenv, contratos web/job/tooling, secretos vs config, tests `health.supabase-env` como parche.

#### Alternativas

- A: `process.env` directo en cada módulo.
- B: módulo único de config.
- C: contratos **WebEnv** + **JobEnv** separados (mínimo privilegio).

#### Validación humana

- Zod (sin nueva dependency).
- Fail-fast web antes de `listen`; fail-fast job antes de queries.
- Supabase required en WebEnv + cliente **lazy**.
- `loadLocalEnv` en entrypoints; `override: false`.
- `DIRECT_URL` solo tooling Prisma; frontend / Docker productivo / GCP fuera de scope.

#### Decisión adoptada

- `src/config/env.ts`, `loadEnv.ts`, `bootstrapWeb.ts`.
- `server.ts` importa bootstrap antes de `app`.
- `runExpirationsCli` valida JobEnv (`DATABASE_URL` únicamente).
- `.env.example` provider-neutral; Postman JWT literal sanitizado.
- Tests `tests/unit/config/env.test.ts`; eliminado `health.supabase-env.ts`.

#### Resultado

- `npm run test:unit`: 20 suites, **506** PASS, 0 FAIL (~4 s)
- `npm test -- --runInBand`: 20 suites, **506** PASS, 0 FAIL (~4 s)
- `npm run typecheck`: PASS
- `npm run build`: PASS (`prisma generate` + `tsc` + copy; requiere `DATABASE_URL`/`DIRECT_URL` en entorno o `.env` local por schema Prisma)
- Smoke web (env fake inyectada, `PORT=3042`): listen OK; `GET /health` → **200** `{"status":"ok"}`; logs sin secretos
- Smoke web inválida (`NODE_ENV=staging`): exit **1**; mensaje `NODE_ENV: Invalid option...`; sin listener
- Smoke job inválida: validación cubierta por tests unitarios; con `Backend/.env` local presente, `loadLocalEnv` puede proveer `DATABASE_URL` (comportamiento esperado en dev)
- Postman collection: JWT literal **sanitizado** (valor vacío + header `{{JWT_TOKEN}}`)

#### Fuera de alcance

GCP Secret Manager, Cloud Run, docker-compose productivo, CI dummy URLs, frontend `VITE_*`, rotación de credenciales históricas.

#### Evidencia / archivos relacionados

- `Backend/src/config/env.ts`
- `Backend/src/config/loadEnv.ts`
- `Backend/src/config/bootstrapWeb.ts`
- `Backend/src/server.ts`
- `Backend/src/app.ts`
- `Backend/src/services/file.service.ts`
- `Backend/src/jobs/runExpirations.ts`
- `Backend/.env.example`
- `Backend/tests/unit/config/env.test.ts`
- `Backend/tests/unit/app/health.test.ts`
- `Backend/README.md`
- `docs/architecture/backend.md`
- `docs/development/setup-local.md`
- `AI-DECISIONS.md`

### AI-009 — Contrato de validación de path params e IDs HTTP

**Fecha:** 2026-10-18
**Área:** Backend / Validación / Contratos HTTP
**Herramientas:** ChatGPT + Claude + Grok

#### Problema

`validateParams()` validaba y transformaba con Zod pero descartaba el output. Los controllers volvían a interpretar `req.params` mediante `parseInt`, `Number` o nuevos parses, pudiendo validar un ID y operar sobre otro. Ejemplo reproducido: `DELETE /api/lotes/1e2`; Zod validaba `100`, mientras `parseInt("1e2")` producía `1`. También coexistían varias políticas de IDs.

#### Prompt / intención

Auditar todas las rutas con `validateParams`, definir una política única de IDs HTTP y diseñar una migración gradual compatible con Express 5 sin modificar directamente `req.params` ni mezclar todavía queries.

#### Propuesta generada por IA

- Decimal positivo canónico dentro de int4.
- `positiveIntString` como política única.
- `req.validated.params` para conservar el output de Zod.
- Accessor tipado `validatedParams(req, schema)`.
- Comprobación de identidad del schema.
- Migración de las 62 rutas activas con `validateParams`.
- Eliminación de las conversiones redundantes posteriores.
- `validateQuery` fuera de scope.

#### Validación humana

- Se decidió separar params y queries en dos PRs.
- Se aceptó deliberadamente rechazar formatos como `007`, `+5`, `1e2` y `0x10`.
- Se decidió no mutar `req.params`.
- Claude implementó el cambio.
- Grok realizó una revisión READ-ONLY independiente/adversarial.
- La revisión confirmó 62/62 rutas sin discrepancias y ningún blocker funcional.

#### Decisión adoptada

- IDs de las rutas con `validateParams`: decimal positivo canónico, `1..2147483647`.
- Output de Zod en `req.validated.params`.
- Los controllers consumen `validatedParams`.
- `req.params` permanece raw.
- Los aliases de schemas comparten objetos comunes.
- `remap` eliminado.
- Queries quedan para un PR separado.

#### Resultado

- 62 rutas activas migradas; 61 handlers distintos.
- 35 suites, **1684** tests PASS.
- typecheck PASS.
- build PASS.
- `git diff --check` PASS.
- Revisión independiente: `READY WITH MINOR NOTES`, sin bloqueantes.

#### Evidencia / archivos relacionados

- `Backend/src/middlewares/validation.middleware.ts`
- `Backend/src/validations/params.validation.ts`
- Controllers migrados
- `Backend/tests/unit/middlewares/validation.middleware.test.ts`
- `Backend/tests/unit/routes/params.contract.routes.test.ts`
- `Backend/tests/unit/validations/params.validation.test.ts`
- `docs/architecture/backend.md`
- `AI-DECISIONS.md`

### AI-010 — Contrato de validación de query params

**Fecha:** 2026-10-28
**Área:** Backend / Validación / Contratos HTTP
**Herramientas:** ChatGPT + Claude + Grok

#### Problema

`validateQuery()` validaba con Zod pero intentaba conservar el resultado mutando `req.query` (`delete` + `Object.assign`). En Express 5 `req.query` es un getter que re-parsea la URL en cada acceso, así que la mutación no persistía (medido: el objeto devuelto cambia de identidad en cada lectura). Cada controller reinterpretaba la query cruda a su manera: DTO manual, casts, `Number(...)`, `=== 'true'` o pasar `req.query` entero al service.

Consecuencias reproducidas sobre la app real con los services mockeados:

- `GET /api/lotes` pasaba `req.query` crudo al service: los IDs llegaban como string y las claves que el schema no declaraba viajaban sin validar.
- `deudor` es leído por el service pero no estaba declarado en `queryLoteSchema`: `deudor=true` y `deudor=false` funcionaban solo por accidente, y `yes`, `1`, `0`, `""`, `TRUE` o repetido respondían `200` con todos los lotes, sin filtrar.
- Los IDs de query usaban `z.coerce.number()`: `1e2`, `007`, `0x10` y ` 12` se aceptaban, y `2147483648` (fuera de int4) pasaba Zod y llegaba al service.
- `GET /api/files/lote/:id` leía `includeDeleted` sin schema: `yes`, `1` o `TRUE` respondían `200` con `includeDeleted=false` en silencio.

#### Prompt / intención

Auditar todos los usos de `validateQuery` (9 endpoints), el flujo schema → controller → service y el consumo del frontend; luego extender a query la infraestructura de AI-009 (`req.validated`) para que la query validada sea la que usa el controller y la que se envía al service según el DTO permitido, sin tocar services ni expandir el alcance.

#### Propuesta generada por IA

- Reutilizar `validateSource` / `readValidated` con `'query'`: `req.validated.query` y `validatedQuery(req, schema)`, sin mutar `req.query` y sin un sistema paralelo.
- Declarar `deudor` en `queryLoteSchema` y entregar el resultado validado completo a `getAllLotes` (el service ya acepta boolean).
- Helper `booleanQuery` estricto (`"true"` / `"false"` en minúscula → boolean) en lugar de `z.coerce.boolean()` (que convierte `"false"` en `true`).
- IDs de query con `positiveIntString`, la misma política que los IDs de path.
- Mantener el DTO explícito en reservas, ventas y prioridades: sus schemas aceptan filtros que el service no usa y no deben llegar a él.
- Agregar `validateQuery` a `GET /files/lote/:id`.
- Guard estático que falla si algún controller vuelve a leer `req.query`.
- Prototipo del diseño y sondas de comportamiento fuera del repo antes de implementar.

#### Validación humana

- Las decisiones se cerraron antes de implementar: IDs de query con `positiveIntString` (actualizando solo los fixtures históricos que pasaban numbers a schemas de query), `booleanQuery` estricto, `validateQuery` en files/lote, migrar `filtrarPorEstado` sin eliminarla ni reordenar rutas, y dejar fuera los 17 filtros que los schemas aceptan y los services no usan.
- Se acotó el alcance: sin cambios en services, RBAC, frontend, CORS, Auth ni Prisma.
- ChatGPT participó en el análisis del scope y en las decisiones técnicas.
- Claude realizó la auditoría, la implementación y los tests de regresión.
- Grok realizó una revisión READ-ONLY independiente/adversarial.
- La revisión dio `READY WITH MINOR NOTES`, sin blockers funcionales; confirmó las 10 rutas y consideró correcto el endurecimiento de los IDs legacy.
- La decisión final de integración corresponde a validación humana.

#### Decisión adoptada

- `validateQuery(schema)` conserva el output de Zod en `req.validated.query`; los controllers lo leen con `validatedQuery(req, schema)` y el mismo schema que la ruta (si la ruta no validó query, o usó otro schema, lanza). `req.query` permanece crudo.
- Claves desconocidas: se descartan en silencio (sin `.strict()`, porque el frontend manda parámetros que el backend no declara). Query repetida: `400`.
- Booleanos de query: `booleanQuery`, solo `"true"` / `"false"` (`deudor`, `includeInactive`, `includeDeleted`).
- IDs de query que representan PKs reales, y campos históricos con semántica de identificador que siguen declarados en los schemas aunque sean filtros legacy no implementados (`vendedorId`): `positiveIntString` (`1..2147483647`, canónico); `1e2`, `007`, `0x10`, `+5`, `" 12"` y `2147483648` responden `400`. Los decimales de query (superficie, monto, seña) y los IDs de body no cambian.
- `deudor` se declara con `booleanQuery.optional()`. Antes: valores no booleanos respondían `200` sin filtro; ahora responden `400`.
- `GET /files/lote/:id` valida `includeDeleted` con `filesByLoteQuerySchema`.
- `GET /reservas/filtrarPorEstado` sigue inalcanzable (`/:id` la captura antes); solo su lectura de query migró a `validatedQuery`. Su eliminación queda para el saneamiento legacy.
- Ningún controller lee `req.query`; lo garantiza `tests/unit/architecture/controllers.query.guard.test.ts`.
- Deuda explícita (documentada en `docs/architecture/backend.md`): 17 filtros aceptados por los schemas y no usados por los services, `deudor` sin restricción por rol (`TECNICO`), `personas.limit` sin tope, y schemas sin uso (`queryInmobiliariaSchema`, `queryUsuarioSchema`).

#### Resultado

- RED previo a implementar: 95 tests fallaban en la corrida focalizada (middleware, rutas de lotes, listados, files, schemas y guard); p. ej. `deudor=true` llegaba al service como `"true"` y el guard señalaba exactamente los 7 controllers que leían `req.query`.
- 10 rutas con `validateQuery` (9 previas + files/lote) y 10 lecturas con `validatedQuery`; 7 controllers migrados.
- 39 suites, **1885** tests PASS.
- typecheck PASS.
- build PASS.
- `git diff --check` PASS.
- Revisión independiente: `READY WITH MINOR NOTES`, sin bloqueantes.

#### Evidencia / archivos relacionados

- `Backend/src/middlewares/validation.middleware.ts`
- `Backend/src/validations/query.validation.ts`
- `Backend/src/validations/lote.validation.ts`, `reserva.validation.ts`, `venta.validation.ts`, `prioridad.validation.ts`, `persona.validation.ts`, `filemeta.validation.ts`
- `Backend/src/routes/files.routes.ts`
- Controllers migrados (lote, reserva, venta, prioridad, inmobiliaria, persona, file)
- `Backend/tests/unit/middlewares/validation.middleware.test.ts`
- `Backend/tests/unit/routes/lotes.query.routes.test.ts`, `listado.query.routes.test.ts`, `files.params.routes.test.ts`, `personas.contracts.routes.test.ts`
- `Backend/tests/unit/validations/query.validation.test.ts`, `lote.validation.test.ts`, `reserva.validation.test.ts`, `venta.validation.test.ts`
- `Backend/tests/unit/controllers/reserva.filtrarPorEstado.controller.test.ts`
- `Backend/tests/unit/architecture/controllers.query.guard.test.ts`
- `docs/architecture/backend.md`
- `AI-DECISIONS.md`

### AI-011 — Consolidación de contratos HTTP y deuda legacy

**Fecha:** 2026-11-02
**Área:** Backend / Validación / Contratos HTTP
**Herramientas:** ChatGPT + Astra + Claude

#### Problema

Después de #252, #254 y #256 todavía quedaban excepciones legacy en el contrato HTTP del backend:

- Rutas muertas: `GET /reservas/filtrarPorEstado` era inalcanzable (`/:id` la capturaba antes) y `PUT /files/:id` no validaba nada y leía `req.params` en el controller.
- Params sin validar: `GET /personas/cuil/:cuil` era la última ruta con path params sin `validateParams`.
- Coerciones peligrosas de body: `z.coerce.number()` convertía `null`, `""`, `false` y `[]` en `0`, `true` en `1` y `"1e2"` o `"0x10"` en números; el multipart usaba `Number()` y `parseInt()` sobre strings ambiguos. Además, valores mayores a int4 en columnas `Int` terminaban en `500` de Prisma.
- Filtros declarados y no implementados: 17 filtros de query (lotes, reservas, ventas) que los schemas validaban y ningún service usaba.
- Updates vacíos: un `PUT` con `{}` o solo claves desconocidas pasaba la validación en la mayoría de los recursos.
- Schemas y código HTTP muerto: `user.validation.ts`, `queryUsuarioSchema`, `queryInmobiliariaSchema`, `fileMetadataSchema`, `identificadorSchema`, `updateFileController` y `getReservaByEstado`.
- Fracciones rota de punta a punta: `numero` se validaba como string pero Prisma lo define como `Int @unique`; el `PUT` escribía además un `updatedAt` que el modelo no tiene.
- Errores HTTP concretos incorrectos: una fracción inexistente respondía `500` y un número duplicado `400`; un campo multipart inesperado respondía `500`; restaurar o sustituir un archivo inexistente respondía `400` por detección de texto en el mensaje; los catches locales de Promociones devolvían `500` para `P2002` y `P2025` y exponían mensajes internos.

#### Prompt / intención

Cerrar el saneamiento de contratos HTTP en un solo Issue ejecutado por bloques con checkpoint humano entre cada uno: eliminar lo muerto en lugar de convertirlo en features, unificar la política de IDs y números de body, exigir al menos un campo en los updates parciales, reparar Fracciones y corregir los status concretos de Files y Promociones. Sin tocar RBAC, Auth, CORS, tenant ni el diseño global de errores.

#### Propuesta generada por IA

- Una auditoría global READ-ONLY inicial (Astra) y una implementación en cuatro bloques regression-first (Claude): primero el test que demuestra el bug (RED), después el cambio.
- `body.validation.ts` como política compartida del body JSON (`idDelBody`, `enteroPositivoDelBody`, `numeroDelBody`, `INT4_MAX`) y `tieneAlgunCampo` / `ACTUALIZAR_SIN_CAMPOS` para los updates.
- Eliminar los 17 filtros no implementados, los schemas HTTP muertos y las dos rutas legacy.
- Guards estáticos para que ninguna ruta con `:param` quede sin `validateParams` y ningún controller lea `req.params`.
- Una rama acotada de `MulterError` en el middleware de errores y `statusCode` explícito en `file.service` y `fraccion.service`.

#### Validación humana

- El alcance de cada bloque se definió antes de implementar y se aprobó bloque por bloque (1 a 4); los hallazgos intermedios (`precio: null`, `capacidad` entero, topes int4) se resolvieron con decisiones explícitas antes de cerrar el Bloque 2.
- Se decidió eliminar los filtros legacy en lugar de implementarlos, mantener el CUIL como string normalizado, normalizar `comxventa: null` a `0` de forma explícita y dejar fuera de este Issue todo lo que no fuera contrato HTTP.
- ChatGPT participó en la definición del alcance, la arquitectura y los checkpoints; Astra realizó la auditoría global READ-ONLY inicial; Claude realizó la implementación regression-first y las verificaciones.
- La revisión adversarial independiente queda como validación posterior, antes del PR.
- La decisión final de integración corresponde a validación humana.

#### Decisión adoptada

- **Rutas eliminadas:** `GET /reservas/filtrarPorEstado` y `PUT /files/:id` (con su controller, service y tipos).
- **Params:** toda ruta con `:param` usa `validateParams()` y su controller lee `validatedParams()`. El CUIL tiene su propio schema (`cuilParamsSchema`): sigue siendo `string`, sin guiones, puntos ni espacios, de 11 dígitos.
- **Body:** política compartida para IDs y números. Los IDs son number o string decimal canónico, entero positivo int4, con output `number`; los números generales aceptan solo notación decimal explícita y cada schema conserva su dominio. Los valores persistidos en columnas `Int` tienen tope int4 (`capacidad`, `numPartido`, número de lote, número de calle, cuotas, `maxPrioridadesActivas`, `Fraccion.numero`).
- **`comxventa`:** `null` pasa a `0` de forma explícita en el schema (antes ocurría por accidente con `z.coerce`).
- **Multipart:** `idLoteAsociado` y `ventaId` se validan como strings canónicos con `positiveIntString` antes del controller; el controller ya no usa `Number()` ni `parseInt()`.
- **Updates parciales:** `PUT` sigue siendo un update parcial, pero un body sin ningún campo válido (`{}` o solo claves desconocidas) responde `400`. No se usa `.strict()`: las claves desconocidas siguen descartándose.
- **Query:** se eliminan los 17 filtros no implementados en lugar de convertirlos en features. Los contratos reales quedan: `GET /lotes` (`estado`, `subestado`, `tipo`, `ocupacion`, `propietarioId`, `ubicacionId`, `deudor`), `GET /reservas` y `GET /ventas` (`estado`, `estadoOperativo`, `loteId`) y `GET /ventas/inmobiliaria/:id` (`estadoOperativo`, con schema propio).
- **Schemas muertos:** se eliminan `user.validation.ts`, `queryUsuarioSchema`, `queryInmobiliariaSchema`, `fileMetadataSchema` e `identificadorSchema`.
- **Fracciones:** `numero` es un entero positivo int4 con output `number`; ya no se escribe `updatedAt`; inexistente responde `404` y duplicado `409`.
- **Files y Multer:** un `MulterError` causado por input inválido responde `400` (`LIMIT_FILE_SIZE` conserva su contrato y los errores internos siguen en `500`). `restore` y `sustituir` de un archivo inexistente responden `404` con `statusCode` explícito desde el service, no por texto del mensaje.
- **Promociones:** `aplicar` y `quitar` delegan en el middleware de errores con `next(error)`. Ese middleware identifica `P2002` (`409`), `P2003` (`409`) y `P2025` (`404`) con `instanceof Prisma.PrismaClientKnownRequestError` del cliente generado en `src/generated/prisma`. Un error inesperado sigue en `500` genérico, sin el mensaje interno. La clase homónima de `@prisma/client/runtime/library` no es la que produce el runtime y no se usa para esta detección.
- **Fuera de alcance (PRs posteriores):** RBAC, `TECNICO`/deudor, CORS (#236), Auth/JWT/password, error handler global, 404 JSON global, tenant hardening, `take:10` / paginación, nullable general y Cloud.

#### Resultado

- RED previo a implementar, con causa registrada por bloque; por ejemplo, el Bloque 3 tuvo 2 suites y 48 tests fallando y el Bloque 4 tuvo 3 suites y 34 tests fallando (Fracciones, Files y Promociones).
- 50 suites, **2658** tests PASS; 0 omitidos, 0 enfocados, sin snapshots.
- typecheck PASS.
- build PASS.
- `git diff --check` PASS.
- Índice de Git vacío al cerrar la ejecución.

#### Evidencia / archivos relacionados

- `Backend/src/validations/body.validation.ts`, `params.validation.ts`, `fraccion.validation.ts`, `filemeta.validation.ts`, `lote.validation.ts`, `venta.validation.ts`, `reserva.validation.ts`, `inmobiliaria.validation.ts`, `persona.validation.ts`
- `Backend/src/routes/files.routes.ts`, `reserva.routes.ts`, `persona.routes.ts`, `ventas.routes.ts`
- `Backend/src/controllers/file.controller.ts`, `fraccion.controller.ts`, `promocion.controller.ts`, `persona.controller.ts`
- `Backend/src/services/fraccion.service.ts`, `file.service.ts`
- `Backend/src/middlewares/error.middleware.ts`
- `Backend/tests/unit/validations/body.validation.test.ts`
- `Backend/tests/unit/routes/body.empty.routes.test.ts`, `body.numbers.routes.test.ts`, `legacy.filters.routes.test.ts`, `reservas.legacy.routes.test.ts`, `fracciones.contracts.routes.test.ts`, `files.errors.routes.test.ts`, `promociones.errors.routes.test.ts`
- `Backend/tests/unit/architecture/routes.params.guard.test.ts`, `controllers.params.guard.test.ts`, `controllers.query.guard.test.ts`
- `Backend/documents/documentacionApi.yaml`
- `docs/architecture/backend.md`
- `AI-DECISIONS.md`

### AI-012 — Endurecimiento de autorización, aislamiento y configuración de seguridad

**Fecha:** 2026-11-07
**Área:** Seguridad / Backend / Frontend
**Herramientas:** ChatGPT + Claude + Grok

#### Problema

Una auditoría de seguridad posterior a #258 encontró superficies de autorización y configuración sin cerrar:

- **RBAC:** un `GESTOR` podía crear o promover usuarios `ADMINISTRADOR`, modificar administradores y eliminar usuarios; `INMOBILIARIA` podía eliminar y reactivar ventas; `TECNICO` podía filtrar lotes por `deudor` aunque el campo `deuda` se le oculta.
- **Tenant de Prioridades:** un usuario `INMOBILIARIA` sin `inmobiliariaId` caía en algunos casos en el camino de staff (por ejemplo, el listado sin filtro de tenant). Cancelar y finalizar validaban el estado antes que el ownership, y el status revelaba el estado de prioridades ajenas (oracle).
- **Identidad:** `authenticate` armaba `req.user` con los claims del JWT. Un usuario eliminado seguía entrando hasta el vencimiento del token, y un cambio de rol o de inmobiliaria no regía hasta un nuevo login.
- **Login:** sin rate limiting; con un email inexistente el login respondía sin hacer el trabajo de bcrypt (diferencia de tiempo trivial).
- **Files:** `TECNICO` podía leer, firmar URLs, subir y sustituir boletos, escrituras y otros documentos de venta, y el endpoint de aprobaciones le revelaba el tipo de un archivo con solo conocer su id. Los 500 de Files serializaban el objeto de error o el mensaje interno.
- **CORS:** `credentials: true` en el backend y `credentials: "include"` en el frontend, sin ninguna cookie que lo justificara.

#### Prompt / intención

Cerrar esas superficies en un único Issue ejecutado por bloques con checkpoint humano entre cada uno (1: RBAC/tenant, 2: identidad/login, 3: Files, 4: CORS Bearer-only, 5: documentación y auditoría final), regression-first (RED antes de cada cambio) y sin rediseñar Auth, sin migrar a cookies, sin cambiar la password policy y sin tocar el error handler global.

#### Propuesta generada por IA

- Releer la identidad desde la DB en cada request autenticado (`findAuthIdentity`, sin leer la password) y usar los claims solo para identificar al usuario.
- Comparar contra un hash bcrypt dummy cuando el email no existe.
- `express-rate-limit` solo en `POST /api/auth/login`, con keyGenerator explícito y sin cambiar el `trust proxy` global de Express.
- Reglas de privilegio de usuarios en el service (`assertPuedeAsignarRol`, `assertPuedeModificarUsuario`) y `authorize` más estricto en las rutas.
- Un helper de tenant para Prioridades (`requireTenantSiInmobiliaria`) aplicado en todas las operaciones, con el ownership antes que el estado.
- Fortalecer el helper central de Files (`canUserAccessArchivo`) con una lista blanca por tipo para `TECNICO`, en lugar de checks dispersos por controller.
- Un saneamiento local de errores en Files (`sendFileError`) en lugar de migrar al middleware global.

#### Validación humana

- El alcance de cada bloque se definió antes de implementar y se aprobó bloque por bloque.
- Para la IP del cliente en Render se evaluó la entrada izquierda de `X-Forwarded-For`, que es falsificable porque Cloudflare agrega entradas. Se eligió `CF-Connecting-IP` bajo `RENDER=true`.
- Se decidió que `OTRO` es documento de venta (lo exige el código: `ventaId` obligatorio y path `venta-{id}`) y se le deniega a `TECNICO`.
- Se mantuvo la convención `404` de Files para ocultar la existencia de archivos; el upload de un tipo no permitido responde `403`.
- ChatGPT participó en la definición del alcance, las decisiones funcionales y los checkpoints. Claude realizó la implementación regression-first y las verificaciones. Grok hizo la revisión adversarial del Bloque 1 y detectó el oracle de estado en cancelar/finalizar Prioridades, que se corrigió antes de cerrar ese bloque. Los Bloques 2 a 4 no tuvieron revisión adversarial independiente; queda como validación posterior, antes del PR.
- La decisión final de integración corresponde a validación humana.

#### Decisión adoptada

- **Identidad vigente:** el JWT prueba identidad; rol e inmobiliaria salen de la DB en cada request. `sub` inválido o usuario inexistente → `401`; un error de DB → `500`. Un cambio de rol o de tenant rige en el siguiente request.
- **Bearer-only:** token en `localStorage`, header `Authorization: Bearer`. Se eliminan `credentials: true` del CORS y los 8 `credentials: "include"` del frontend. No hay cookies ni protección CSRF basada en cookies. El código legacy de refresh del frontend (`/auth/refresh`, inexistente en el backend) queda pendiente de limpieza. **SUPERSEDED (AI-013):** el código de refresh y `/auth/me` del frontend se eliminó; un `401` limpia la sesión y redirige a `/login`.
- **Rate limiting de login:** 15 minutos, 10 intentos fallidos, `skipSuccessfulRequests`, `429` con `TOO_MANY_REQUESTS`, headers estándar `draft-8`. Store en memoria por proceso (válido con una instancia).
- **Client IP en Render:** `RENDER=true` → `CF-Connecting-IP` validado como IP única; si no, `req.ip` → `socket.remoteAddress` → key constante. `X-Forwarded-For` no se usa como key. Revalidar al migrar a Cloud Run.
- **Login timing:** bcrypt contra un hash dummy del mismo costo cuando el email no existe.
- **Escalada de GESTOR:** no puede asignar `ADMINISTRADOR`, no puede modificar administradores (`403`) y no puede eliminar usuarios (`DELETE /usuarios/:id` solo `ADMINISTRADOR`).
- **Ventas:** eliminar y reactivar son solo de `ADMINISTRADOR`/`GESTOR`. Reservas: `INMOBILIARIA` sigue operando sobre las propias.
- **TECNICO:** sin filtro `deudor` (`400`).
- **Tenant de Prioridades:** `INMOBILIARIA` sin `inmobiliariaId` → `403` en toda operación; ownership antes que estado.
- **Files fail-closed por tipo:** `TECNICO` accede solo a `PLANO` e `IMAGEN`; `BOLETO`, `ESCRITURA`, `OTRO` y cualquier tipo desconocido quedan denegados en listados, detalle, signed URL, upload, sustituir y aprobaciones. Los errores inesperados de Files responden `500` genérico sin serializar el error.
- **CORS sin credentials:** la allowlist de AI-004 no cambia. CORS se documenta como política del navegador, no como autorización del recurso.
- **Dependencia nueva:** `express-rate-limit` 8.7.3 (fuera del rango vulnerable 8.0.0–8.2.1); única dependencia productiva agregada.
- **Fuera de alcance (PR final pre-Cloud):** error handler global y 404 JSON, mappers Prisma, password policy, refresh/cookies, código frontend muerto, Dockerfile del backend, OpenAPI de auth/files/prioridades, paginación, nullable y Cloud. **SUPERSEDED (AI-013):** el error handler global, el 404 JSON, los mappers Prisma, el refresh del frontend, el Dockerfile productivo y la OpenAPI completa se resolvieron en AI-013. Siguen fuera: password policy, paginación, nullable y Cloud.

#### Resultado

- RED previo a implementar, con causa registrada por bloque; por ejemplo: rate limiting de login 8 tests HTTP fallando; Bloque 3 38 tests fallando (autorización por tipo de `TECNICO` y exposición de errores); Bloque 4 5 tests fallando (`Access-Control-Allow-Credentials: true`).
- 61 suites, **2933** tests PASS; 0 omitidos, 0 enfocados.
- typecheck PASS.
- build backend PASS.
- build frontend PASS.
- `git diff --check` PASS.
- Índice de Git vacío al cerrar la ejecución.

#### Evidencia / archivos relacionados

- `Backend/src/middlewares/auth.middleware.ts`, `loginRateLimit.middleware.ts`
- `Backend/src/services/authIdentity.service.ts`, `auth.service.ts`, `usuario.service.ts`, `prioridad.service.ts`, `lote.service.ts`, `file.service.ts`
- `Backend/src/controllers/usuario.controller.ts`, `file.controller.ts`
- `Backend/src/routes/auth.routes.ts`, `usuario.routes.ts`, `ventas.routes.ts`
- `Backend/src/utils/file.auth.utils.ts`
- `Backend/src/app.ts`
- `Backend/package.json`, `Backend/package-lock.json`
- `Backend/tests/support/http.ts`
- `Backend/tests/unit/security/auth.identity.test.ts`, `auth.test-registry.test.ts`, `login.dummy-hash.test.ts`, `login.rate-limit.test.ts`, `login.rate-limit.key.test.ts`, `usuarios.privilegios.authz.test.ts`, `lifecycle.inmobiliaria.authz.test.ts`, `lotes.deudor.authz.test.ts`, `prioridades.tenant.authz.test.ts`, `files.tipo.authz.test.ts`, `files.error-exposure.test.ts`, `file.auth.utils.test.ts`, `cors.origins.test.ts`
- `frontend/src/lib/http/http.js`, `lib/auth/api.js`, `lib/api/archivos.js`, `lib/api/ventas.js`, `lib/auth/rbac.ui.js`, `components/FilterBar/FilterBarLotes.jsx`, `components/FilterBar/utils/chips.js`, `components/Cards/Lotes/LoteVerCard.jsx`
- `Backend/documents/documentacionApi.yaml`
- `docs/architecture/backend.md`
- `AI-DECISIONS.md`

### AI-013 — Final Hardening pre-Cloud: contrato de errores, lifecycle, runtime y freeze de API

**Fecha:** 2026-11-13
**Área:** Backend / Frontend / API / Runtime
**Herramientas:** ChatGPT + Claude

#### Problema

Después de AI-012 quedaban abiertas, antes del checkpoint Cloud:

- **Errores:** catches locales (Persona, Fracción, Ubicación) respondían `500` con `error.message`; errores de dominio de Reservas sin status terminaban en `500`; el middleware global devolvía `err.message` también en los 5xx; los mappers de Prisma usaban la clase de `@prisma/client/runtime/library`, que no reconoce los errores del cliente generado; sin 404 JSON global ni límite explícito de body.
- **Lifecycle:** una inmobiliaria dada de baja seguía pudiendo loguearse y recibir operaciones nuevas; las prioridades vencidas no expiraban solas; aliases y hard deletes incoherentes en el contrato público.
- **Runtime:** sin imagen productiva (`npm run dev` en Docker), validación de env sin reglas para `JWT_SECRET`/`JWT_EXPIRES_IN`, logs de requests con query string y Prisma volcando mensajes crudos.
- **API:** la OpenAPI no estaba reconciliada con las rutas reales.
- **Correctness:** cancelar/finalizar una prioridad podían competir con su expiración; `DELETE /lotes` podía borrar a medias; el borrado definitivo de personas no contaba a los co-compradores.

#### Prompt / intención

Un único PR por bloques con checkpoint humano entre cada uno (0: RED; 1: errores y Prisma; 2: lifecycle, contratos muertos y listados; 3: runtime productivo y configuración; 4: freeze de API/OpenAPI; 5: correctness final, documentación e higiene), regression-first y sin iniciar Cloud. Las decisiones funcionales las tomó el equipo antes de implementar; la IA no eligió alternativas de negocio.

#### Propuesta generada por IA

- Contrato de error único en el middleware global y migración de los catches locales a `next(error)`.
- Mappers Prisma con la clase del cliente generado.
- Reglas D1 en un helper (`assertInmobiliariaAsignable`) y en la identidad (`findAuthIdentity`, login).
- Job de prioridades reutilizando la operación del endpoint manual.
- Dockerfile multi-stage y validación de env con la propia librería JWT.
- Guard de inventario OpenAPI vs rutas montadas, con seguridad y roles.
- Escritura condicionada (`WHERE estado = ACTIVA`) para las transiciones de prioridades.

#### Validación humana

- D1–D6 y "Ubicaciones B" se decidieron antes de implementar; cada bloque se aprobó por separado.
- Durante el Block 5 apareció una decisión nueva (cascada de `DELETE /lotes`, que borraba ventas, reservas y metadata de archivos). Se reportó sin elegirla; producto decidió hard delete solo de lotes sin asociaciones y `409` en el resto, sin baja lógica.
- La auditoría adversarial final reportó F1–F6. Producto definió el modelo familiar plano (F4). F1 no se reprodujo como fallo de build (`prisma generate` 6.18 no exige las URLs; sí `validate`/`migrate`); igual se blindó el stage `build`. Para F3 se evaluó cambiar la FK de `_VentaCompradores` a RESTRICT: se descartó con evidencia, porque `prisma migrate diff` la revierte a CASCADE (tabla implícita de Prisma). Queda pendiente repetir la auditoría adversarial.
- La decisión final de integración corresponde a validación humana.

#### Decisión adoptada

Decisiones del Final Hardening (vigentes; reemplazan lo marcado como SUPERSEDED en AI-001 y AI-012):

- **D1 — Inmobiliaria `ELIMINADO`:** no puede loguearse (`401` genérico) ni operar con un JWT previo, no participa en operaciones nuevas (`409` al asociarla) y no aparece en los listados operativos por defecto. Persiste para el historial y recupera el acceso al reactivarse.
- **D2 — Aliases y hard deletes:** se eliminan `DELETE /ventas/:id` y `DELETE /reservas/:id` (aliases de la baja lógica) y `DELETE /inmobiliarias/:id` (hard delete incompatible con D1). Se conservan los hard deletes con capacidad real del dominio: fracciones (guard de lotes), usuarios (única revocación), personas (guard de asociaciones, incluidos co-compradores), purge de archivos (ADMIN) y lotes (solo sin historia ni asociaciones: con ventas, reservas, ofertas, prioridades, promociones, alquileres o archivos responde `409` sin borrar nada).
- **D3 — Expiración de prioridades:** el job de expiraciones expira las prioridades vencidas con todo su lifecycle, incluida la restauración del lote. Cancelar, finalizar y expirar escriben condicionadas a que la prioridad siga `ACTIVA`: la transición que pierde una carrera no pisa el estado ni restaura el lote dos veces.
- **D4 — Contrato de errores:** `{ success: false, code, message, errors? }`, migración compatible. `error` de auth se mantiene como campo deprecated porque el frontend todavía lo lee.
- **D5 — Listados:** Usuarios y Ubicaciones sin `take: 10`; Personas sin truncar cuando no llega `limit`; Fracciones conserva su tope (dominio: máximo 8).
- **D6 — Decimal:** no se normaliza en este PR; la OpenAPI documenta string vs number. DTO de Decimal post-Cloud.
- **Ubicaciones B:** Ubicaciones es de solo lectura en el API; se eliminan `POST`, `PUT` y `DELETE /ubicaciones`. Las ubicaciones se crean y modifican dentro del lifecycle de Lote.
- **Runtime:** producción = `npm ci` → `npm run build` → `node dist/server.js` (imagen multi-stage, stage `runtime`); el job usa la misma imagen con `node dist/jobs/runExpirations.js`. `docker-compose.yml` es desarrollo (stage `deps`, `npm run dev`).
- **Configuración:** `JWT_SECRET` ≥ 32 caracteres en `production`; `JWT_EXPIRES_IN` con unidad; `FRONTEND_URL` requerido en `production`.
- **Freeze de API:** 78 operaciones `/api` + `GET /health`; la OpenAPI es el contrato y un test la compara con las rutas reales.
- **Deprecations, Cloud checkpoint y backlog post-Cloud:** registrados en `docs/architecture/freeze-pre-cloud.md`.
- **`npm audit`:** las 4 advertencias high del backend (cadena de Prisma CLI) se aceptan antes de Cloud porque su remediación requiere la migración mayor a Prisma 7.

Correcciones de la auditoría adversarial final:

- **F1 — Build Docker reproducible sin `.env`:** el stage `build` corre `prisma generate` con `DATABASE_URL`/`DIRECT_URL` dummy solo en ese comando; no son secretos y no quedan en `ENV`/`ARG` ni en la imagen final.
- **F2 — Una prioridad ACTIVA por lote:** índice único parcial `Prioridad_loteId_activa_key` (migración nueva, con precondición de datos explícita); el alta inserta y después marca el lote con un UPDATE condicionado; el cierre restaura con un único UPDATE condicionado a `CON_PRIORIDAD`. Venta y reserva finalizan la prioridad activa con escritura condicionada.
- **F3 — Borrado de persona vs co-compra concurrente:** `SELECT … FOR UPDATE` de la persona, conteo y DELETE en una transacción, compartida con el borrado de miembros familiares.
- **F4 — Grupo familiar plano:** un titular y N miembros directos; un miembro no puede ser titular, un titular con miembros no puede pasar a ser miembro, nadie es su propio jefe; borrar un titular con miembros → `409`. `PUT /personas` no modifica el jefe.
- **F5 — Detalle técnico:** el error de Supabase al purgar se loguea con `safeErrorForLog`; `CONFLICT_FK` ya no expone `field` (nombre interno de la constraint, sin consumidores).
- **F6 — Jest:** `--forceExit` no es necesario (`npx jest` termina solo y `--detectOpenHandles` no reporta handles); queda como nota un aviso intermitente de salida forzada de un worker, sin handles persistentes.

#### Resultado

- RED previo en el Block 0 para errores, 404, Reservas y Prisma; RED previo a cada corrección de los bloques siguientes.
- Correctness del Block 5 con tests deterministas (sin sleeps): carreras de prioridades (expire contra cancel y finalize en ambos órdenes, doble ejecución, sin doble restauración), `DELETE /lotes` (409 por cada asociación bloqueante, sin borrados parciales, carrera chequeo/DELETE resuelta por la FK) y guard de co-compradores en personas.
- Backend: 79 suites, **3119** tests PASS; 0 omitidos, 0 enfocados.
- Guard OpenAPI: 79 rutas reales = 79 operaciones documentadas; 0 faltantes, 0 obsoletas.
- typecheck PASS; build backend PASS; build frontend PASS; `git diff --check` PASS.
- `npm audit --omit=dev`: frontend 0; backend 4 high (cadena de Prisma CLI, requiere Prisma 7).
- Índice de Git vacío al cerrar la ejecución; sin commits ni push.

#### Evidencia / archivos relacionados

- `Backend/src/middlewares/error.middleware.ts`, `auth.middleware.ts`, `logger.middleware.ts`, `validation.middleware.ts`
- `Backend/src/utils/safeErrorLog.ts`, `inmobiliaria.utils.ts`
- `Backend/src/services/prioridad.service.ts`, `lote.service.ts`, `persona.service.ts`, `auth.service.ts`, `authIdentity.service.ts`
- `Backend/src/jobs/expirePrioridades.ts`, `runExpirations.ts`
- `Backend/src/config/env.ts`, `prisma.ts`
- `Backend/Dockerfile`, `docker-compose.yml`
- `Backend/documents/documentacionApi.yaml`, `Backend/tests/unit/openapi/openapi.contract.test.ts`
- `Backend/tests/unit/services/prioridad.transiciones.test.ts`, `persona.delete.test.ts`, `listados.d5.test.ts`, `lote.service.test.ts`
- `Backend/tests/unit/routes/d2.rutas-eliminadas.routes.test.ts`, `inmobiliaria-eliminada.asignacion.routes.test.ts`
- `frontend/src/lib/http/http.js`, `lib/auth/api.js`, `lib/auth/token.js`
- `docs/architecture/backend.md`, `docs/architecture/freeze-pre-cloud.md`

### AI-014 — Entorno QA local y verificación automática de permisos

**Fecha:** 2026-11-21
**Área:** QA / Testing / Seguridad
**Herramientas:** Claude Code

#### Problema

La Guía de QA funcional 2026 (341 casos) requería un ambiente para ejecutar casos destructivos y de permisos. El único `Backend/.env` disponible apunta a la base Supabase remota y compartida con el equipo, que no debe usarse para QA. Los seeds existentes no alcanzaban para los casos de la guía: faltaban cuentas por rol y una segunda inmobiliaria, reservas por estado y por tenant, pagos, archivos y datos vencidos para el job. Además, `seed:lrv` no es idempotente. Los casos de permisos, aislamiento y sesión se verificaban a mano.

#### Prompt / intención

Montar un entorno QA local y descartable (PostgreSQL 16 en Docker, migraciones, datos de prueba) sin tocar la base compartida ni el código congelado (`src/`, schema, migraciones, seeds existentes). Automatizar por HTTP los casos de permisos, aislamiento multi-tenant y sesión, con resultados por ID de caso para la planilla de QA, restaurando los datos modificados y sin registrar secretos.

#### Propuesta generada por IA

- Contenedor `federala-qa-db` (`postgres:16`, `127.0.0.1:5433`, volumen propio) sin modificar `docker-compose.yml`; `Backend/.env.qa` con secretos aleatorios y `Backend/.env.qa.example` sin secretos.
- `seed.qa.ts` idempotente por claves naturales, con guard que aborta si `DATABASE_URL` no es local, y modo `--base` que corre los seeds existentes después del guard (`seed:lrv` solo si falta la Fracción 3).
- `api-permisos.qa.ts`: `fetch` nativo, Prisma solo para IDs, verificación de no escritura y restauración; rate limit al final; CSV `ID;Estado;Ambiente;Hallazgo;Evidencia` y reporte Markdown.
- Storage desactivado (valores dummy de `SUPABASE_*`) para no escribir en el bucket compartido, cuyas rutas `lote-{id}` coinciden con los IDs locales.

#### Validación humana

- Se revisaron los resultados contra la Guía de QA funcional 2026: se corrigió el mapeo de ADM-07, ADM-16, GEN-10 y GEN-11 (la IA no tenía la guía) y se confirmaron ADM-05 y ACC-03.
- LOT-03: la IA lo dejaba sujeto a confirmación de producto; se reclasificó como FAIL P0 porque la guía lo define como Base E y expone datos personales y de otra inmobiliaria.
- Se validó desactivar Storage en QA para no pisar archivos del bucket compartido.
- Verificación manual en el navegador contra el entorno QA: el frontend apunta al backend QA (:3001); datos sembrados visibles; ACC-02, ACC-07 y ACC-10 coinciden con lo esperado; aislamiento de reservas A/B confirmado en pantalla; LOT-03 reproducido inspeccionando la respuesta de la API como Inmobiliaria A.
- Se revisó que la evidencia no contenga tokens ni contraseñas y que `Backend/.env.qa` no se versione.
- Se decidió separar el trabajo en 3 PRs para revisión independiente.

#### Decisión adoptada

Se adopta el entorno QA local descartable (`seed:qa`) y el chequeo automático (`qa:api`) como base para CCLF-28 y CCLF-29. LOT-03 se registra como bug P0 abierto, a corregir en un PR separado coordinado con el equipo.

#### Resultado

- 69 migraciones aplicadas; índice `Prioridad_loteId_activa_key` verificado.
- `seed:qa` corrido dos veces con conteos idénticos: 7 cuentas QA, 2 inmobiliarias, 10 personas, 29 lotes, 11 reservas, 4 prioridades, 5 ventas, 2 planes con 3 cuotas, 6 archivos (metadata). El job de expiraciones expiró 1 reserva, 1 promoción y 1 prioridad sembradas.
- `qa:api`: 38 casos, 106 subcasos; 37 PASS, 1 FAIL, 0 BLOCKED. FAIL P0 en LOT-03 (Base E): `GET /api/lotes` como INMOBILIARIA incluye lotes NO_DISPONIBLE, `deuda`, documentos de propietario e inquilino y la prioridad de otra inmobiliaria; `GET /api/lotes/:id` de un lote NO_DISPONIBLE responde 200. Restauración verificada.
- Backend: typecheck PASS; 82 suites, 3145 tests PASS; `git diff --check` PASS.

#### Evidencia / archivos relacionados

- `Backend/.env.qa.example`
- `Backend/package.json`
- `Backend/prisma/seeds/seed.qa.ts`
- `Backend/scripts/qa/api-permisos.qa.ts`
- `docs/qa/preparacion-entorno-qa.md`
- `docs/qa/resultados/api-permisos-2026-11-21.csv`, `docs/qa/resultados/api-permisos-2026-11-21.md`
- `AI-DECISIONS.md`


### AI-015 — Ejecutor independiente de migraciones Prisma en Cloud Run

**Fecha:** 2026-11-21  
**Área:** Cloud / Docker / PostgreSQL / Migraciones / Seguridad  
**Herramientas:** ChatGPT + Docker Desktop + Prisma CLI + Git Bash

#### Problema

La imagen productiva del backend excluye las dependencias de desarrollo, incluida Prisma CLI. El despliegue de staging requiere ejecutar las migraciones SQL mediante un proceso independiente de Express, sin exponer herramientas de administración del esquema en el runtime web.

#### Prompt / intención

Auditar la construcción Docker, las dependencias Prisma y el historial de migraciones. Preparar un ejecutor independiente compatible con Cloud Run Jobs, sin modificar la infraestructura de G1 ni conectarse a bases de datos reales durante las pruebas.

#### Propuesta generada por IA

Agregar una etapa `migrate` al Dockerfile reutilizando `deps`, con `USER node` y el comando `prisma migrate deploy`.

Mantener la etapa `runtime` separada, con sus dependencias de producción y el comando `node dist/server.js`.

#### Validación humana

Se ejecutaron y verificaron:

- Build de la etapa `deps` y Prisma CLI 6.18.0.
- Presencia del esquema Prisma y archivos SQL.
- Inspección del índice único parcial de prioridades activas por lote.
- Build de la etapa `migrate` y ejecución de Prisma como usuario `node`.
- Reconstrucción de `runtime`, conservando su usuario y comando.
- Smoke test HTTP del backend productivo con `/health`.
- `git diff --check` sin errores.

La auditoría de dependencias identificó vulnerabilidades pendientes. Se decidió no actualizar Prisma a una versión mayor dentro de este cambio.

#### Decisión adoptada

- Incorporar la etapa `migrate` sin modificar el runtime web.
- Ejecutar migraciones mediante Cloud Run Job independiente.
- Utilizar identidad y credenciales SQL específicas, Secret Manager y conectividad privada.
- No ejecutar migraciones ni seeds automáticamente durante el arranque de la API.
- Mantener Prisma 6.18.0.
- Posponer la ejecución real hasta disponer de PostgreSQL descartable y de la infraestructura G1.

#### Evidencia / archivos relacionados

- `Backend/Dockerfile`
- `Backend/package.json`
- `Backend/prisma/schema.prisma`
- `Backend/prisma/migrations/`
- Jira CCLF-18
- Validaciones locales Docker G2.4 y G2.5


### AI-016 — Router `/api/reportes` con permisos y validación de query

**Fecha:** 2026-11-22  
**Área:** Backend / API / Autorización / Validación / OpenAPI  
**Herramientas:** Claude Code (VS Code)

#### Problema

El módulo Reportes + IA (CCLF-38) necesitaba un punto de partida común antes de implementar cada reporte: rutas montadas, acceso restringido a staff, validación de filtros y contrato de respuesta fijo, para que las subtareas 38.2 a 38.5 completen la lógica sin rehacer rutas, permisos ni OpenAPI.

#### Prompt / intención

Implementar la subtarea 38.1 (CCLF-52) siguiendo las convenciones de los routers existentes: router `/api/reportes` con `authenticate` + `authorize(ADMINISTRADOR, GESTOR)`, 6 operaciones GET (inventario, ventas y cuotas vencidas, cada una en JSON y `.xlsx`), schemas Zod de query, controladores con la forma final del contrato y datos vacíos, servicios vacíos, `.xlsx` con 501, y tests de permisos y validación (REP-A3). Sin cálculos, sin frontend, sin `POST /api/reportes/resumen`, sin commits ni PR.

#### Propuesta generada por IA

- Aplicar los permisos en cada ruta con un arreglo compartido (`soloStaff`) en lugar de `router.use`: el guard de arquitectura prohíbe `router.use` en los archivos de rutas, y el test de paridad de OpenAPI lee `authenticate` y `x-roles` de la cadena de cada ruta.
- Validar `estado` y `subestado` con los enums de Prisma (`EstadoLote`, `SubestadoLote`), `moneda` con `Moneda` y `fraccion` como id con la política común (`positiveIntString`).
- Fechas `desde`/`hasta` en formato YYYY-MM-DD; rango máximo de 366 días contando ambos extremos; `periodoAnterior` como tramo de igual duración que termina el día anterior a `desde`.
- `corte` calculado como el día actual en America/Argentina/Buenos_Aires.
- Responder el 501 de las `.xlsx` desde el controller con `errorCodeForStatus(501)` (`INTERNAL_ERROR`), porque el proyecto no tiene `NOT_IMPLEMENTED` y `handleError` reemplaza el mensaje de todo status >= 500.
- Documentar las 6 operaciones mínimas en la OpenAPI y actualizar el conteo del freeze de 78 a 84 operaciones.

#### Validación humana

- El alcance, las restricciones y la forma del contrato de cada reporte los fijó la persona responsable de la tarea antes de la implementación (incluido el uso de los enums de Prisma y el criterio para el 501).
- Se revisó el código generado y se ajustó el comentario de `reportes.routes.ts`.
- Se ejecutaron `npm run typecheck` y `npx jest`: 83 suites y 3227 tests en verde. La línea base previa (82 suites, 3145 tests) también estaba verde.
- Para correr la suite en Windows se usó `PRISMA_QUERY_ENGINE_LIBRARY` apuntando al engine de Windows de `node_modules`, porque el cliente Prisma generado localmente solo trae engines de Linux. No se modificó código ni archivos versionados por ese motivo.
- La revisión cruzada queda a cargo del PR.

#### Decisión adoptada

- Router `/api/reportes` solo para ADMINISTRADOR y GESTOR, con permisos declarados en cada ruta.
- Contrato de respuesta fijado con datos vacíos; la lógica queda para 38.2 (inventario), 38.3 (ventas) y 38.4 (cuotas vencidas).
- Exportación `.xlsx` con 501 `INTERNAL_ERROR` y mensaje "Exportación pendiente (CCLF-56)" hasta 38.5. Un código propio `NOT_IMPLEMENTED` queda como posible mejora, sin adoptar.
- Ejemplos completos de la OpenAPI y `AI_UNAVAILABLE` quedan para 38.7 (CCLF-58).
- `POST /api/reportes/resumen` queda fuera de alcance (40.3).

#### Evidencia / archivos relacionados

- `Backend/src/routes/reportes.routes.ts`
- `Backend/src/controllers/reporte.controller.ts`
- `Backend/src/services/reporte.service.ts`
- `Backend/src/validations/reporte.validation.ts`
- `Backend/src/app.ts`
- `Backend/tests/unit/routes/reportes.permisos.routes.test.ts`
- `Backend/tests/unit/openapi/openapi.contract.test.ts`
- `Backend/documents/documentacionApi.yaml`
- `Backend/README.md`
- Jira CCLF-52
- `AI-DECISIONS.md`


### AI-017 — Reporte de inventario de lotes

**Fecha:** 2026-11-22  
**Área:** Backend / Reportes / Prisma / Tests  
**Herramientas:** Claude Code (VS Code)

#### Problema

`GET /api/reportes/inventario` respondía la forma del contrato con datos vacíos desde 38.1 (AI-016). Faltaba calcular la foto actual del inventario de lotes en venta (totales por estado, fracción y subestado, ofrecibles y filas), con los filtros ya validados, y tipar el contrato que hasta entonces usaba `unknown[]`. Además, el ejemplo de CCLF-37 no coincidía en todo con el schema de Prisma.

#### Prompt / intención

Implementar la subtarea 38.2 (CCLF-53) solo para el inventario: universo `LOTE_VENTA` sin lotes dados de baja, foto al momento de la consulta, filtros `fraccion`, `estado` y `subestado` aplicados por igual a totales y filas, ofrecible = `DISPONIBLE` o `EN_PROMOCION`, precio como string con 2 decimales o `null`, totales con `groupBy` y filas con un único `findMany` (sin N+1), orden fijo de filas y totales, e interfaces tipadas según el ejemplo de CCLF-37. Tests REP-A4 con conteo manual sobre un set controlado y un test de contrato HTTP con datos. Sin tocar ventas, cuotas vencidas, `.xlsx`, rutas, permisos ni frontend; sin commits ni PR.

#### Propuesta generada por IA

- Usar un solo `groupBy` por `[fraccionId, estado]` para obtener `porEstado`, `porFraccion` (cantidad y ofrecibles) y el total de ofrecibles; un `groupBy` por `subestado`; y un `findMany` que trae el número de fracción por relación. Las 3 consultas corren en paralelo con `Promise.all`, sin transacción.
- `Lote` no tiene baja lógica (`deleteLote` borra el registro), pero el enum `EstadoLote` conserva `ELIMINADO` y `OPERATIVO` de una migración anterior. Se excluye `ELIMINADO` del universo por precaución; `OPERATIVO` no se excluye y aparece en `porEstado` si existe.
- Ajustar el contrato al schema: `numero` como `number | null` (`Lote.numero` es `Int?`) en lugar del texto "F2-045"; `fraccion` como número de fracción y `fraccionId` agregado; `subestado` no nulo; `precio` sin moneda porque `Lote` no tiene ese campo.
- Mantener `enlace` como `/?lote=<id>` según CCLF-37, aunque el frontend todavía no maneja ese parámetro (existen `/?editLotId=<id>` y `/map?mapId=`).
- Ordenar filas por número de fracción, número de lote (sin número al final) e id; `porEstado` y `porSubestado` en el orden del enum; `porFraccion` por número de fracción.
- Testear con un fake del delegate `lote` que evalúa el `where`, el `groupBy` y el `orderBy` del service sobre un set fijo y falla ante cualquier forma de consulta no prevista, en vez de devolver resultados armados a mano.

#### Validación humana

- El alcance, las reglas del reporte y el formato del contrato los fijó la persona responsable de la tarea antes de la implementación.
- Se revisaron el código y las diferencias con CCLF-37 antes de aceptarlas.
- Se ejecutaron `npm run typecheck` y `npx jest`: 85 suites y 3250 tests en verde, con `PRISMA_QUERY_ENGINE_LIBRARY` apuntando al engine de Windows (igual que en AI-016, sin modificar archivos).
- Se corrió `npm run test:integration` contra una base PostgreSQL descartable: 2 suites y 18 tests en verde. Esas suites no cubren el inventario; la consulta contra PostgreSQL se valida con prueba manual del endpoint.
- La revisión cruzada queda a cargo del PR.

#### Decisión adoptada

- Inventario calculado en la base con 2 `groupBy` y 1 `findMany`, sin consultas por fila.
- Lotes en estado `ELIMINADO` fuera del inventario; `OPERATIVO` se informa tal cual.
- Contrato tipado (`InventarioPorEstado`, `InventarioPorFraccion`, `InventarioPorSubestado`, `InventarioFila`, `ReporteInventario`) con `numero: number | null`, `fraccionId` y `fraccion` numéricos, y `precio: string | null` sin moneda.
- Se acepta que totales y filas puedan diferir en un lote si hay una escritura concurrente, porque las consultas no corren en una transacción.
- Quedan pendientes: que el frontend maneje `/?lote=<id>` (39.2) o cambiar el enlace; un test de integración del inventario; los ejemplos completos de la OpenAPI (38.7, CCLF-58).

#### Evidencia / archivos relacionados

- `Backend/src/services/reporte.service.ts`
- `Backend/src/controllers/reporte.controller.ts`
- `Backend/tests/support/fakes/loteInventario.fake.ts`
- `Backend/tests/unit/services/reporte.inventario.service.test.ts`
- `Backend/tests/unit/routes/reportes.inventario.routes.test.ts`
- `Backend/tests/unit/routes/reportes.permisos.routes.test.ts`
- Jira CCLF-53
- `AI-DECISIONS.md`


### AI-018 — Pantalla base de Reportes (frontend) con cliente HTTP y datos simulados

**Fecha:** 2026-11-22
**Área:** Frontend / Reportes / RBAC / Cliente HTTP
**Herramientas:** Claude (claude.ai) para planificar las etapas y redactar los prompts;
Claude Code para ejecutar el código.

#### Problema

El módulo Reportes del frontend era un placeholder (`Reportes.jsx`, 58 líneas, con filtros y botones que solo
mostraban un toast). La subtarea 39.1 (CCLF-39) necesitaba la estructura de navegación (pestañas
Comercial / Cobranzas y selector de reporte), un cliente HTTP y el control de acceso correcto antes de
construir cada reporte (39.2 a 39.5). El backend (`/api/reportes`, AI-016) respondía solo el esqueleto
con datos vacíos, así que el frontend tenía que avanzar contra datos simulados que respetaran el contrato.
Además, el rol TECNICO veía el módulo en el menú aunque el backend ya le responde 403.

#### Prompt / intención

Trabajo en cinco etapas, cada una con aprobación humana y sin commits de la IA:

1. Exploración de solo lectura del frontend (rutas, RBAC, cliente HTTP, FilterBar, tablas, estados de
   pantalla, navegación a entidades) y del contrato del backend, con un informe de riesgos y preguntas.
2. Sacar `REPORTS_ACCESS` del rol TECNICO en `rbac.js`, sin tocar nada más.
3. Cliente `lib/api/reportes.js` con tres funciones (inventario, ventas, cuotas vencidas) según el contrato
   de CCLF-37, más un mock en archivo aparte detrás de `VITE_REPORTES_MOCK`.
4. Reemplazar el placeholder por pestañas y selector, con el reporte activo en `?reporte=`, y probar el
   circuito pantalla → cliente → mock.
5. Verificación final y esta entrada.

#### Propuesta generada por IA

- Informe de la etapa 1 (Claude Code): relevó el estado actual y recomendó no reutilizar `TablaBase`
  (columna de checkbox y de acciones fijas, sin estados de carga ni de error, paginado del lado cliente) ni
  `FilterBar` (el control de fechas trabaja con epoch-ms y es frágil para fechas de calendario de Buenos
  Aires; los campos obligatorios `desde`/`hasta`/`moneda` no encajan con un filtro pensado para ser
  opcional y limpiable). El mismo informe señaló que la forma de las filas no estaba definida **en lo que
  el código mostraba** (el service tipa `filas` como `unknown[]` y la OpenAPI como `object`).
- Etapa 2 (Claude Code): quitar `REPORTS_ACCESS` de TECNICO (una línea).
- Etapa 3 (Claude Code): adaptador con el patrón de `lib/api/pagos.js` (`http()`, lanza `Error` con
  `statusCode` y `response` si `!res.ok`, devuelve el `data` interno); mock con datos coherentes, filtros que
  recalculan totales, validaciones que devuelven el mismo 400 `VALIDATION_ERROR` del backend, retardo de
  400 ms y los casos borde pedidos. El mock se carga con `import()` dinámico solo si
  `VITE_REPORTES_MOCK === "true"`, y por defecto se usa la API real.
- Etapa 4 (Claude Code): `Tabs`/`Tab` de react-bootstrap controlado por `?reporte=`, la pestaña derivada del
  reporte, carga sin filtros (30 días y `moneda: "USD"` como valores por defecto) y conteo de filas.

#### Validación humana

- **Fila del inventario:** el informe de la etapa 1 (Claude Code) la marcó como no definida, a partir de lo
  que veía en el código. La persona, con acceso a la especificación CCLF-37 (un PDF que Claude Code no
  tiene), corrigió que sí estaba definida (`{ loteId, numero, fraccion, estado, subestado, precio, enlace }`,
  con `precio` como string decimal) y la dio para el mock. Esa era la forma del ejemplo de la V2 de CCLF-37;
  el contrato tipado de 38.2 agregó `fraccionId` y fijó `numero` como entero o null (ver el punto de la
  revisión cruzada).
- **TablaBase y FilterBar:** la persona aprobó el informe de la etapa 1 y, con él, la recomendación de no
  reutilizarlos para los reportes. Ninguno de los dos se construyó todavía (queda para 39.2 a 39.4).
- **Filas de `ventas` y `cuotas-vencidas`:** CCLF-37 solo define la forma de la fila de inventario. La
  persona propuso una forma propia para las otras dos filas (apoyada en el schema de Prisma y en las rutas
  reales de navegación del frontend) y se la indicó a Claude Code en el prompt de la etapa 3 sin distinguir
  con claridad qué parte venía del contrato y cuál era una propuesta a confirmar. Queda marcado como
  pendiente de validar con Agostina antes de que el backend implemente esas filas (38.3 y 38.4).
- **`/map`:** la IA (Claude Code, etapa 1) señaló que `rbac.ui.js` (línea 33) acopla `/map` a
  `REPORTS_ACCESS`. La persona decidió no tocarlo en esta tarea y dejarlo para otro ticket.
- **Pestañas:** Claude Code implementó primero las pestañas con el aspecto de las del Header (usando
  `tokens.css`), porque no había un patrón de pestañas reutilizable. La persona pidió luego cambiarlas a
  forma de píldora según el boceto de Agostina, usando solo tokens existentes (fondo
  `--color-header-bg` y texto claro en la activa, transparente y texto oscuro en la inactiva). Es un patrón
  acotado a esta pantalla; no se tocó el Header ni se unificó con el resto de la app.
- **Bug propio, autocorregido:** en la etapa 4, Claude Code vio en una captura que los colores de las
  pestañas salían invertidos. La causa: en `main.jsx`, `App` (y con él, `Reportes.css`) se importa antes que
  el CSS de Bootstrap, así que con la misma especificidad Bootstrap ganaba. Lo corrigió subiendo la
  especificidad (`.nav-tabs.reportes-tabs`) antes de reportar la etapa.
- **Defecto detectado en la verificación final, ya corregido:** al cambiar de pestaña, durante la transición
  de `Tabs` quedaban montados dos paneles por 100 a 200 ms; el panel viejo recibía el `reporte` nuevo, lo
  que producía un parpadeo del selector y una llamada duplicada. Se corrigió con `transition={false}`.
- **Comentario de `rbac.js`:** Claude Code agregó en la etapa 2 un comentario explicativo más largo
  (`// Cuenta (sin Reportes: el backend solo lo permite a ADMINISTRADOR y GESTOR)`). La persona pidió
  acortarlo a `// Cuenta`, siguiendo la convención breve del resto del archivo.
- **Revisión cruzada del PR:** Agostina detectó que la fila del mock de inventario no coincidía con el
  contrato real de 38.2: `numero` era un string compuesto en vez de entero o null, faltaba `fraccionId`, y
  `fraccion` se usaba a la vez como id y como número visible (en el mock no se notaba porque valían lo
  mismo). Se corrigió el mock con ids de fracción distintos del número visible (11, 12, 13), `porFraccion`
  con `fraccionId` y `ofrecibles`, filtro por `fraccionId` en los tres reportes, orden de filas de inventario
  igual al del backend, y `loteNumero` + `fraccion` en ventas y cuotas vencidas.
- **Lint:** `npm run lint` falla en el repositorio por deuda previa (114 errores y 50 warnings en 68
  archivos). Se verificó contra un export limpio de `HEAD` que el total es idéntico y que ninguno de los
  archivos de la tarea tiene problemas.
- **Pruebas:** el frontend no tiene infraestructura de tests. Se verificó a mano con el dev server y el mock
  activo (Chrome headless con la sesión simulada), y los totales del mock se contrastaron con sus filas con
  un script en Node que no se versionó. La ruta contra la API real y el build de producción no se
  verificaron.

#### Decisión adoptada

- `REPORTS_ACCESS` queda solo en ADMINISTRADOR y GESTOR, alineado con el backend. TECNICO no ve el ítem del
  menú y la URL directa a `/reportes` lo manda a `/403` (verificado en navegador).
- Cliente `lib/api/reportes.js`: tres funciones, los parámetros opcionales vacíos no se envían, los errores
  llegan a la UI como `Error` con `statusCode` y `response`. El default es la API real: el mock solo se
  activa con `VITE_REPORTES_MOCK=true` (documentada en `.env.example`) y se borra en la tarea 39.6 junto con
  su import dinámico.
- Pantalla `Reportes.jsx` con pestañas Comercial / Cobranzas, un único query param `?reporte=` (la pestaña
  se deriva de él; default `inventario`) y selector de reporte en Comercial. Por ahora solo muestra la
  cantidad de filas: el render de cada reporte, los filtros y los estados de carga y error con reintentar
  quedan para 39.2 a 39.5.
- Pestañas en forma de píldora, solo con tokens de `tokens.css`, acotadas a esta pantalla.
- **Pendientes que requieren corrección humana futura (de Agostina):**
  - La forma de las filas de `ventas` y `cuotas-vencidas` que usa el mock es una propuesta propia que falta
    confirmar contra lo que implemente el backend en 38.3 y 38.4.
  - El `enlace` del inventario (`/?lote=<id>`) no lo entiende el Dashboard del frontend: hoy solo abre un
    lote por `location.state` (`openLoteId`). Se va a resolver en 39.2.
  - Decisiones de forma del mock sin contrato, solo en ventas y cuotas vencidas: el orden de las filas es
    propio y, en cuotas vencidas, `tramos` trae siempre los tres tramos. En inventario, el orden y los buckets
    de `totales` (solo cantidades mayores a cero) ya coinciden con el backend (#338).
  - El mock no tiene lotes en estado `ELIMINADO`, así que no reproduce esa exclusión del backend.
  - Las ventas no tienen moneda en el schema (`otrasMonedas` queda siempre vacío); las cuotas sí, por plan.

#### Evidencia / archivos relacionados

- `frontend/src/lib/auth/rbac.js`
- `frontend/src/lib/api/reportes.js`
- `frontend/src/lib/api/reportes.mock.js`
- `frontend/src/pages/Reportes.jsx`
- `frontend/src/pages/Reportes.css`
- `frontend/.env.example`
- `Backend/documents/documentacionApi.yaml` (contrato de `/reportes`)
- Jira CCLF-39 (39.1), CCLF-37 (especificación) y CCLF-52 (backend, AI-016)

### AI-019 — Visibilidad de lotes para INMOBILIARIA (LOT-03)

**Fecha:** 2026-11-22
**Área:** Seguridad / Backend / Lotes
**Herramientas:** Claude Code

#### Problema

El chequeo automático de QA (AI-014, caso LOT-03, Base E, P0) mostró que la API de lotes le entregaba a INMOBILIARIA datos que la UI le oculta:

- `GET /api/lotes` incluía los lotes `NO_DISPONIBLE`, el campo `deuda`, `identificadorTipo`/`identificadorValor` del propietario y del inquilino, y la prioridad de otra inmobiliaria con su nombre;
- `GET /api/lotes/:id` de un lote `NO_DISPONIBLE` respondía 200.

La regla existía solo en el frontend (`frontend/src/lib/auth/rbac.js` y `rbac.ui.js`); `lote.service.ts` solo filtraba para TECNICO.

#### Prompt / intención

Corregir el bug en el backend, que es la barrera real, sin refactors (freeze pre-Cloud): aplicar a INMOBILIARIA reglas de visibilidad en todas las lecturas de lotes que puede hacer, reutilizando el patrón de TECNICO (`restrictedLoteFields`), sin cambiar rutas, roles ni el comportamiento de ADMINISTRADOR, GESTOR y TECNICO, y trabajando regression-first.

#### Propuesta generada por IA

- Revisión previa de los otros caminos de lectura de lotes: `/api/reportes` es solo staff; reservas, prioridades y personas embeben datos mínimos del lote (id, número, `mapId`, estado, precio) y acotados al tenant. No se encontraron otras filtraciones.
- `buildWhereFromQueryDTO`: para INMOBILIARIA, `NOT { estado: NO_DISPONIBLE }` en la consulta (también con `?estado`) y el filtro `deudor` rechazado con 400, igual que TECNICO.
- Helper local `stripFieldsForInmobiliaria`, junto a `stripFieldsForTecnico`: reutiliza `restrictedLoteFields` (deuda, ventas, reservas), quita los documentos de propietario e inquilino (también en `alquilerActivo` y `alquileres[]`) conservando nombre y razón social, y deja las prioridades ajenas o del Club solo con `id`.
- `getLoteById`: un lote `NO_DISPONIBLE` responde 404 con el mismo body que uno inexistente.
- `getPromocionActiva`: para INMOBILIARIA, un lote `NO_DISPONIBLE` responde `data: null`, porque esa ruta responde `200 null` para un lote inexistente; un 404 revelaría que el lote existe.
- El controller pasa `req.user.inmobiliariaId` al service (patrón de AI-003) para distinguir la prioridad propia.
- Tests nuevos escritos antes del fix (RED verificado localmente) y commits por tipo de cambio: fix, tests, OpenAPI y este registro.

#### Validación humana

- Se revisó que los 21 tests nuevos fallen con el código de `main` (11 RED por el motivo esperado) y pasen con el fix (21/21), y que ADMINISTRADOR, GESTOR y TECNICO no cambien (8 tests de control). `npm run typecheck` PASS y `npm test`: 86 suites, 3271 tests PASS, verificados localmente.
- Se verificó en el entorno QA local con `npm run qa:api`: LOT-03 pasa de FAIL a PASS (`GET /api/lotes/21` de un NO_DISPONIBLE → 404) y los otros 37 casos siguen en PASS (38 PASS · 0 FAIL).
- Verificación manual en el navegador: como ADMINISTRADOR el Lote 4-2 muestra "Deuda: Sí" y aparecen los lotes NO_DISPONIBLE; como INMOBILIARIA A el mismo lote muestra "Sin información" en Deuda y no aparecen lotes NO_DISPONIBLE.
- Se aceptó que `promociones/activa` responda `data: null` en lugar de 404 para un lote NO_DISPONIBLE, porque esa ruta ya responde `200 null` para un lote inexistente y un 404 revelaría su existencia.
- Hallazgos derivados (fuera de este PR): el detalle muestra la fila "Deuda" vacía a roles sin acceso (se corrige en un PR de frontend aparte) y el campo "Actualizado" de lotes nunca se completa (registrado para decisión del equipo).
- Las decisiones de visibilidad (404 en el detalle, campos ocultos, prioridad ajena solo con id) se proponen al equipo para su confirmación en el PR.

#### Decisión adoptada

Se corrige LOT-03 en el backend: para INMOBILIARIA se excluyen los lotes NO_DISPONIBLE (detalle → 404), se omiten `deuda`, documentos de personas, ventas y reservas, se oculta el titular de prioridades ajenas y se rechaza el filtro `deudor`. Las reglas viven en el service, igual que la de TECNICO. Las decisiones de visibilidad quedan sujetas a confirmación del equipo.

#### Resultado

- RED: `tests/unit/security/lotes.inmobiliaria.authz.test.ts`, 21 tests; 11 fallaban por el motivo esperado (la consulta no excluía `NO_DISPONIBLE`, el detalle respondía 200, aparecían `deuda`, `inmobiliariaId: 6` y `ownerType: "CCLF"`, `deudor` respondía 200) y 10 pasaban (8 controles de ADMINISTRADOR/GESTOR/TECNICO, nombre del propietario y prioridad propia).
- GREEN: 21/21 sin `test.failing`.
- Se actualizaron 4 aserciones de argumentos exactos en `lotes.query.routes.test.ts` y `d2.rutas-eliminadas.routes.test.ts` (el service recibe el `inmobiliariaId` del actor); el comportamiento probado no cambió.
- Backend: typecheck PASS; 86 suites, 3271 tests PASS; build PASS; `git diff --check` limpio.
- OpenAPI: solo descripciones; la paridad sigue en 84 operaciones `/api` + `GET /health`.
- `npm run qa:api` no se corrió: el entorno QA no estaba levantado.

#### Evidencia / archivos relacionados

- `Backend/src/services/lote.service.ts`
- `Backend/src/controllers/lote.controller.ts`
- `Backend/src/services/promocion.service.ts`
- `Backend/src/controllers/promocion.controller.ts`
- `Backend/tests/unit/security/lotes.inmobiliaria.authz.test.ts`
- `Backend/tests/unit/routes/lotes.query.routes.test.ts`, `Backend/tests/unit/routes/d2.rutas-eliminadas.routes.test.ts`
- `Backend/documents/documentacionApi.yaml`
- `docs/qa/resultados/api-permisos-2026-11-21.md`
- Jira CCLF-30 · bug LOT-03

### AI-020 — Reporte de ventas por período

**Fecha:** 2026-11-23  
**Área:** Backend / Reportes / Prisma / OpenAPI / Tests  
**Herramientas:** Claude Code (VS Code)

#### Problema

`GET /api/reportes/ventas` respondía la forma del contrato con tarjetas en cero desde 38.1 (AI-016). Faltaba contar las ventas iniciadas, escrituradas y canceladas, cada una por su propia fecha, contra un período anterior de igual duración, con montos en USD y las otras monedas aparte. CCLF-37 pide separar las monedas, pero `Venta` no tiene campo de moneda. Además, la revisión de 38.1 pidió tipar en la OpenAPI los elementos de los arrays, que usaban `items: { type: object }`.

#### Prompt / intención

Implementar la subtarea 38.3 (CCLF-54): iniciadas por fecha de alta, escrituradas por fecha real de escritura y canceladas por fecha de cancelación, cada una dentro de `[desde, hasta]` en días de Buenos Aires; período anterior con las mismas métricas; cantidad y monto en USD; otras monedas agrupadas aparte, sin convertir ni sumar; ventas eliminadas excluidas; sin cambiar rutas, roles ni validación. No inventar campos ni migraciones: si el schema no permite algo, registrarlo como limitación. Tests con un fake de Prisma que evalúe la query sobre un set fijo (como `loteInventario.fake.ts`), REP-A2, bordes del día, 366/367 días y permisos. Sin commits ni PR.

#### Propuesta generada por IA

- Tomar la moneda de una venta de su último plan de pagos (`PlanPago.moneda`, mayor `version`), y usar USD si no tiene plan. Se justifica porque el plan tiene que sumar `Venta.monto` (`pago.service.ts`) y el reemplazo de plan no permite cambiar la moneda. El alta de ventas muestra el monto en USD.
- Contar escriturada solo con estado `ESCRITURADO` y cancelada solo con `CANCELADA`, además de la fecha en el rango. Esos estados no tienen transiciones de salida, así que una fecha cargada en otro estado no es un hecho ocurrido. Iniciada cuenta por `fechaVenta` en cualquier estado.
- Hacer una sola consulta `findMany` que cubra los dos períodos (contiguos), con un `OR` por las 3 fechas y la moneda del último plan por relación (`orderBy version desc, take 1`), y clasificar en memoria. `groupBy` no admite agrupar por la moneda de una relación ni contar una venta en 3 tarjetas por fechas distintas. Montos sumados con `Prisma.Decimal`.
- Días de negocio con UTC-3 fijo (Argentina no tiene horario de verano desde 2009): rango `[desde 03:00Z, hasta+1 03:00Z)` en la base y `Intl` con `America/Argentina/Buenos_Aires` para formatear las fechas de las filas.
- `otrasMonedas`: una entrada por moneda distinta de USD con movimiento en alguno de los dos períodos, con la misma forma que una tarjeta pero `monto`/`montoAnterior`. Filas: las ventas que suman en alguna tarjeta del período elegido, por fecha de alta descendente, con `moneda` y `monto` en lugar de `montoUSD`.
- OpenAPI: schemas `VentaReporteFila`, `VentasOtraMoneda`, `TarjetaVentasOtraMoneda` y los 4 de inventario. Agregar un test que valide respuestas reales contra el schema (validador mínimo en el test, sin dependencias nuevas) y que falle ante claves no documentadas o arrays sin `items` tipados.
- Sumar un test de integración contra PostgreSQL, porque el fake no prueba que la base acepte la consulta.

#### Validación humana

- El alcance, las reglas y la consigna de no inventar campos los fijó la persona responsable de la tarea antes de la implementación.
- Se revisaron la regla de moneda por plan y las diferencias con CCLF-37 antes de aceptarlas.
- Se ejecutaron `npm run typecheck` (OK), `npx jest` (89 suites, 3314 tests en verde) y `npm run build` (OK), con `PRISMA_QUERY_ENGINE_LIBRARY` apuntando al engine de Windows, sin modificar archivos.
- Se corrió `npm run test:integration` contra PostgreSQL 16 descartable en Docker: 3 suites y 20 tests en verde, 2 de ellos del reporte de ventas.
- Se verificó que cada commit propuesto pase la suite por sí solo.
- La revisión cruzada queda a cargo del PR.

#### Decisión adoptada

- Moneda de la venta = moneda de su último plan de pagos; USD si no tiene plan. Queda como limitación hasta que `Venta` tenga moneda propia.
- Escrituradas y canceladas exigen fecha en el rango y estado coherente; iniciadas, solo la fecha de alta.
- Una consulta por reporte, sin N+1 y sin transacción.
- Contrato tipado (`TarjetaOtraMoneda`, `VentasOtraMoneda`, `VentaFila`, `ReporteVentas`) y arrays de ventas e inventario tipados en la OpenAPI. Los arrays de cuotas vencidas siguen genéricos hasta 38.4.
- Quedan pendientes: que el frontend (39.3) adopte `moneda`/`monto` y `fraccionId` en las filas en lugar de `montoUSD`; que `cancelActivesOnNoDisponible` cargue `fechaCancelacion` (hoy esas ventas no entran en "canceladas"); los ejemplos completos de la OpenAPI (38.7, CCLF-58).

#### Evidencia / archivos relacionados

- `Backend/src/services/reporte.service.ts`
- `Backend/src/controllers/reporte.controller.ts`
- `Backend/tests/support/fakes/ventaReporte.fake.ts`
- `Backend/tests/unit/services/reporte.ventas.service.test.ts`
- `Backend/tests/unit/routes/reportes.ventas.routes.test.ts`
- `Backend/tests/unit/routes/reportes.permisos.routes.test.ts`
- `Backend/tests/unit/openapi/reportes.openapi.contract.test.ts`
- `Backend/tests/integration/reportes.ventas.int.test.ts`
- `Backend/documents/documentacionApi.yaml`
- Jira CCLF-54 · Issue #321
- `AI-DECISIONS.md`

### AI-021 — Oráculos de existencia de lotes NO_DISPONIBLE

**Fecha:** 2026-11-23
**Área:** Seguridad / Backend
**Herramientas:** Claude Code

#### Problema

Después de AI-019 (#340), INMOBILIARIA ya no ve los lotes NO_DISPONIBLE en `/api/lotes`, pero la revisión de #340 encontró caminos que permitían deducir qué IDs existen y son NO_DISPONIBLE:

- `POST /api/reservas` y `POST /api/prioridades`: un lote inexistente respondía 404 "Lote no encontrado" y uno NO_DISPONIBLE, 400 por `assertLoteOperableFor` (`loteState.rules.ts`);
- `GET /api/files/lote/:idLoteAsociado`: un lote inexistente devolvía `[]` y uno NO_DISPONIBLE, sus PLANO e IMAGEN;
- `GET /api/files/:id` y `POST /api/files/:id/url`: un archivo inexistente respondía 404, pero un PLANO o IMAGEN de un lote NO_DISPONIBLE respondía 200 (la metadata incluye `idLoteAsociado`) o generaba la URL firmada.

#### Prompt / intención

Que esos caminos respondan a INMOBILIARIA exactamente lo mismo (status y body) para un lote NO_DISPONIBLE que para uno inexistente, sin cambiar ADMINISTRADOR, GESTOR ni TECNICO, sin tocar storage (Supabase/GCS; la migración #288 todavía no empezó) y sumando los tests no bloqueantes de la revisión de #340. En Files por ID, la regla va en la autorización de archivos y se revisan los demás endpoints con `:id` accesibles para INMOBILIARIA.

#### Propuesta generada por IA

- `createReserva` y `createPrioridad`: `if (!lote || (INMOBILIARIA && NO_DISPONIBLE))` con el mismo error de "lote no encontrado" que ya usa cada service (404 y mismo mensaje), antes de la regla de estado.
- `listByLote`: en la rama de INMOBILIARIA, si el lote es NO_DISPONIBLE devuelve `[]`, igual que un lote inexistente. Sin cambios de storage.
- Files por ID: `canUserAccessArchivo` (`file.auth.utils.ts`) recibe el estado del lote (`loteEstado`, opcional) y deniega a INMOBILIARIA los archivos de un lote NO_DISPONIBLE; `verifyArchivoAccess` (`file.controller.ts`) lo consulta solo para INMOBILIARIA. Al denegar, los dos endpoints ya responden el mismo 404 que un archivo inexistente (convención de AI-012), antes de tocar storage.
- Revisión de `files.routes.ts`: los demás endpoints con `:id` (restore, purge, aprobaciones, sustituir, delete) no admiten INMOBILIARIA en la ruta; no se tocaron.
- `stripFieldsForInmobiliaria` (AI-019): la prioridad propia exige también `ownerType === 'INMOBILIARIA'`, como `prioridad.service`.
- Sin cambios de rutas ni de OpenAPI: los controllers de reservas y prioridades ya transportan `req.user` y el 404 ya está documentado.

#### Validación humana

- Tests RED→GREEN: 4 fallaban antes del fix y pasan 18/18 después, con casos de control.
- Suite completa: 87 suites / 3292 tests OK; `npm run typecheck` y `npm run build` OK.
- `npm run qa:api`: 38 PASS / 0 FAIL.
- Verificación manual en navegador como INMO A: `GET /lotes/21` (NO_DISPONIBLE) y `GET /lotes/999999` (inexistente) devuelven el mismo 404 "Lote no encontrado"; `GET /files/lote/21` devuelve `[]`.
- Se incorporaron los tests sugeridos en la review del PR #340 (falla cerrada sin tenant, promoción activa, `ownerType`).
- Se decidió cerrar también el oráculo de Files por ID en este PR, después de verificar que la migración a GCS (#288) todavía no empezó.

#### Decisión adoptada

Para el rol INMOBILIARIA, un lote NO_DISPONIBLE se comporta como inexistente en todos los puntos de acceso: creación de reservas y prioridades (404), listado de archivos del lote (`[]`) y archivo por ID o URL firmada (404). La prioridad propia se reconoce solo si coinciden `inmobiliariaId` y `ownerType === 'INMOBILIARIA'`. Los roles ADMINISTRADOR, GESTOR y TECNICO no cambian.

#### Resultado

- RED (reservas, prioridades y listado): `tests/unit/security/lotes.no-disponible.oraculos.test.ts`, 10 tests; los 3 de INMOBILIARIA fallaban por el motivo esperado (reservas y prioridades respondían 400 donde un inexistente da 404; Files listaba 2 archivos donde un inexistente da `[]`) y los 7 controles de ADMINISTRADOR/GESTOR pasaban.
- RED (Files por ID): el mismo archivo pasó a 18 tests; 4 fallaban (`GET /api/files/:id` respondía 200 y `POST /api/files/:id/url` pasaba la autorización e intentaba firmar, para PLANO e IMAGEN de un lote NO_DISPONIBLE) y pasaban el control de un lote DISPONIBLE y los controles de ADMINISTRADOR/GESTOR/TECNICO.
- GREEN: 18/18.
- Revisión de #340 en `lotes.inmobiliaria.authz.test.ts`: 3 tests nuevos; falla cerrada sin tenant y promoción activa ya pasaban con el código de AI-019; el de `ownerType` fallaba (1 de 24) y pasó con el cambio (24/24).
- `files.tipo.authz.test.ts`: se agregó `lote.findUnique` al mock de Prisma, sin cambiar lo que prueba.
- Backend: typecheck PASS; 87 suites, 3292 tests PASS; paridad OpenAPI 84 operaciones `/api` + `GET /health`; build PASS; `git diff --check` limpio.
- `npm run qa:api` no se corrió: el entorno QA no estaba levantado.

#### Evidencia / archivos relacionados

- `Backend/src/services/reserva.service.ts`
- `Backend/src/services/prioridad.service.ts`
- `Backend/src/services/file.service.ts`
- `Backend/src/utils/file.auth.utils.ts`
- `Backend/src/controllers/file.controller.ts`
- `Backend/src/services/lote.service.ts`
- `Backend/tests/unit/security/lotes.no-disponible.oraculos.test.ts`
- `Backend/tests/unit/security/lotes.inmobiliaria.authz.test.ts`
- `Backend/tests/unit/security/files.tipo.authz.test.ts`
- Revisión de #340 · Refs #297

### AI-022 — Campos "Actualizado" y "Deuda" de lotes según el rol

**Fecha:** 2026-11-23
**Área:** Frontend / Lotes
**Herramientas:** Claude Code

#### Problema

QA (#297) encontró dos problemas en el detalle de lote (`LoteVerCard.jsx`):

- "Actualizado" se mostraba vacío o incorrecto para todos los roles: `lote.service.ts` nunca setea `updateAt`, y ningún requerimiento documentado pide el campo.
- "Deuda" aparecía como "Sin información" para INMOBILIARIA y TECNICO, porque desde AI-019 el backend ya no les envía `deuda`.

El líder del proyecto (Nico) decidió eliminar "Actualizado" del detalle para todos los roles y que la deuda la vean y editen solo ADMINISTRADOR y GESTOR, en toda la UI. Al aplicar esa regla aparecieron dos lugares más:

- Tabla de lotes: la columna "deuda" solo estaba en el preset de ADMINISTRADOR (faltaba GESTOR), y el selector de columnas se la ofrecía a INMOBILIARIA y TECNICO, que la veían vacía porque el backend no les envía `deuda`; una selección guardada en el navegador también podía mostrarla.
- Editor de lote (`LoteEditarCard.jsx`): mostraba el checkbox "Deuda" a TECNICO y mandaba `deuda` en el payload para todos los roles. Para TECNICO, el backend filtra el payload a `subestado`, `superficie` y `archivos`: con otros campos válidos el cambio de deuda se ignoraba en silencio, y con `deuda` como único campo respondía 403.

#### Prompt / intención

Aplicar la regla con cambios mínimos y solo de frontend, reutilizando el usuario que ya existe (`useAuth()`) y un único criterio de rol en `rbac.ui.js`, sin tocar backend, OpenAPI ni Prisma; contemplar las columnas guardadas en el navegador; no cambiar qué campos manda el editor más allá de no incluir `deuda`; y listar, sin modificarlos, otros lugares con `updateAt`/`updatedAt` o `deuda` de lotes y los campos no técnicos que el editor le muestra a TECNICO.

#### Propuesta generada por IA

- `lib/auth/rbac.ui.js`: nuevo helper `canSeeDeuda(user)` (ADMINISTRADOR o GESTOR con `hasRole`; sin usuario u otro rol, `false`), junto a `canUseDeudorFilter`, para no repetir la lista de roles en cada componente. No se reutilizó `canUseDeudorFilter` porque deduce INMOBILIARIA por permisos y devuelve `true` para un usuario sin rol (no falla cerrado); se dejó sin cambios.
- `LoteVerCard.jsx`: quitar la fila `["ACTUALIZADO", …]` y agregar la fila `["DEUDA", …]` solo si `canSeeDeuda(user)`.
- `Table/TablaLotes/presets/lotes.table.jsx`: agregar `'deuda'` al final del preset de `gestor`, en la misma posición relativa que en `admin` (después de `precio`). La definición de la columna es compartida, así que no cambia; los presets de `tecnico` e `inmobiliaria` quedan igual.
- `Table/TablaLotes/TablaLotes.jsx`: excluir la columna `deuda` del catálogo `ALL_SAFE` salvo que `canSeeDeuda(auth.user)` (el usuario que la tabla ya obtiene de `useAuth()`). El selector recibe `all={ALL_SAFE}` y las columnas guardadas en `localStorage` y las visibles se filtran contra `ALL_SAFE`, así que un solo cambio cubre el selector, la tabla y una selección guardada. Sin usuario, la columna no se ofrece.
- `Cards/Lotes/LoteEditarCard.jsx`: obtener `user` con `useAuth()`; el checkbox "Deuda" y `payload.deuda` quedan solo si `canSeeDeuda(user)`. El resto del payload no cambia.
- Un commit por cambio: dos sobre `LoteVerCard.jsx` (primero "Actualizado", después "Deuda"), uno para el preset, uno para el helper (antes de los que lo usan), uno para `TablaLotes.jsx` y uno para `LoteEditarCard.jsx`.
- Sin tests: el frontend no tiene infraestructura de tests (no hay script `test` ni archivos `*.test.*`) y no se creó.
- Otros usos relevados, sin cambios: `LoteSidePanel.jsx` (mapa) muestra "Deuda" solo si `deuda` es true, así que no aparece para INMOBILIARIA ni TECNICO, porque el backend no la envía; `LABELS` de `LoteEditarCard.jsx` conserva `"DEUDA"` porque solo calcula el ancho de las etiquetas. `updateAt`/`updatedAt` no se muestra en otros componentes de lotes (los demás usos son de inmobiliarias, reservas, ventas y prioridades).
- Campos no técnicos que el editor le muestra a TECNICO y que el backend descarta en silencio (para TECNICO solo acepta `subestado` y `superficie`), sin cambios, para decidir aparte: Número Partida, Tipo (y Nombre del Espacio Común y Capacidad), Estado, Precio, Propietario, Calle, Número, Ocupación e Inquilino.
- La tabla guarda en `localStorage` las columnas elegidas por cada usuario: un GESTOR con una selección guardada ve la nueva columna después de restablecer las columnas en el selector (o de limpiar el almacenamiento).

#### Validación humana

- Revisión del diff: cambios solo de frontend; la regla de visibilidad se centralizó en el helper `canSeeDeuda(user)` de `rbac.ui.js` (true solo para ADMINISTRADOR y GESTOR). Se descartó reutilizar `canUseDeudorFilter` porque devuelve true para cualquier rol que no sea INMOBILIARIA o TECNICO, incluso un usuario sin rol.
- `npm run build` OK. Lint de los archivos tocados: mismos hallazgos que en `main` (preexistentes), ninguno nuevo. El frontend no tiene tests automatizados.
- Verificación por API (base QA local): el backend no envía `deuda` a INMOBILIARIA (0/45 lotes) ni a TECNICO (0/47); `PUT /api/lotes/:id` con `deuda` como TECNICO → 403; desde el editor, el backend respondía 200 descartando la deuda en silencio.
- Prueba manual en navegador con las cuatro cuentas QA sobre `Lote2-4`: ADMINISTRADOR y GESTOR ven y editan la deuda en el detalle, la tabla, el selector de columnas y el editor; INMOBILIARIA y TECNICO no la ven en ningún lugar; "Actualizado" no aparece para ningún rol; el filtro "Deudor" ya estaba oculto para INMOBILIARIA y TECNICO.
- Se descartó corregir `updateAt` en el backend: no hay requerimiento que pida el campo y el freeze pre-Cloud solo admite bugs reales.
- Queda fuera del alcance, para otro PR: el editor le muestra a TECNICO campos no técnicos (precio, propietario, estado, etc.) que el backend descarta en silencio.

#### Decisión adoptada

Por decisión del líder del proyecto (Nico) y en línea con la Guía QA (LOT-04, LOT-10, LOT-27, LOT-33): la deuda la ven y la editan solo ADMINISTRADOR y GESTOR en toda la interfaz (detalle, tabla, selector de columnas y editor), y "Actualizado" se elimina del detalle de lote para todos los roles. La regla vive en un único helper (`canSeeDeuda`) para que la UI quede alineada con el backend.

#### Resultado

- `npm run build` PASS con cada uno de los cambios (detalle sin "Actualizado", "Deuda" condicionada, preset de GESTOR, selector de columnas y editor).
- `npx eslint` sobre los cinco archivos tocados: mismos hallazgos que en `main`, comparados regla por regla (`LoteVerCard.jsx` 1 error y 4 warnings; `lotes.table.jsx` 1; `TablaLotes.jsx` 4 errores y 3 warnings; `LoteEditarCard.jsx` 6 errores y 1 warning; `rbac.ui.js` sin cambios en sus hallazgos; todos preexistentes); los cambios no agregan ninguno. `npm run lint` global sigue con los errores preexistentes del baseline (lint masivo pendiente post-Cloud).
- Prueba manual por rol (qa.admin, qa.gestor, qa.inmo.a, qa.tecnico) en el detalle, la tabla, el selector de columnas y el editor: PENDIENTE.

#### Evidencia / archivos relacionados

- `frontend/src/components/Cards/Lotes/LoteVerCard.jsx`
- `frontend/src/components/Table/TablaLotes/presets/lotes.table.jsx`
- `frontend/src/components/Table/TablaLotes/TablaLotes.jsx`
- `frontend/src/components/Cards/Lotes/LoteEditarCard.jsx`
- `frontend/src/lib/auth/rbac.ui.js`
- Refs #297

### AI-023 — Node.js 24 LTS y exposición real de vulnerabilidades en las imágenes del backend

**Fecha:** 2026-11-23
**Área:** Cloud / Docker / Dependencias / Seguridad / Prisma
**Herramientas:** Claude Code (VS Code) + Docker Desktop + PostgreSQL 17 local descartable

#### Problema

Las imágenes `runtime` y `migrate` usaban `node:20-slim` (Node.js 20, fuera de soporte). `npm audit --omit=dev` informaba 4 high en la cadena de Prisma CLI y `npm audit` completo, 23 (1 critical en `handlebars`, vía `ts-jest`). No estaba claro qué llegaba realmente a cada imagen. AI-015 partía de que el runtime excluía Prisma CLI, pero la inspección mostró que `prisma`, `@prisma/config`, `effect`, `deepmerge-ts` y `typescript` estaban físicamente en `runtime`. `migrate` partía de `deps` y llevaba toda la toolchain de test, incluido `handlebars`.

#### Prompt / intención

Pasar las imágenes a Node.js 24 LTS con distribución Debian explícita. Determinar la exposición real inspeccionando las imágenes y no el reporte de npm. Corregir lo que admita cambios compatibles, priorizando runtime, después migraciones y después herramientas de desarrollo. Sin `npm audit fix --force`, sin Prisma 7, sin actualizaciones masivas, sin tocar GCP, credenciales ni migraciones históricas, y sin commits.

#### Propuesta generada por IA

- Base `node:24-bookworm-slim`: hoy tiene el mismo digest que `node:24-slim` (Node 24.22.3, Debian 12, OpenSSL 3.0). Fijar la distribución evita que un cambio del tag por defecto mueva la OpenSSL que usan los engines de Prisma.
- Causa de la presencia de Prisma CLI en el runtime: `prisma` es peer opcional de `@prisma/client`. El cálculo de flags de npm (arborist) no lo marca `dev`, así que `npm prune --omit=dev` lo conserva con todo su árbol. Se probó y se descartó `--omit=peer` (no quita nada) y borrar los paquetes antes de otro `prune` (npm los reinstala desde el lockfile).
- Nuevo stage `runtime-deps` con `npm prune --omit=dev --legacy-peer-deps`: quita exactamente el árbol de Prisma CLI (34 paquetes) más `typescript`, y nada más. Lleva una guarda de build que falla si Prisma CLI reaparece.
- `migrate` parte de `prod-deps` (dependencias de producción + Prisma CLI) en lugar de `deps`, sin toolchain de build/test, con archivos de root y una guarda `prisma --version` en el build.
- `package-lock.json`: `npm update` solo de los paquetes de desarrollo vulnerables, dentro de sus rangos (`handlebars`, `form-data`, `js-yaml`, `brace-expansion`, `minimatch`, `picomatch`, `diff`, `browserslist`, `baseline-browser-mapping`, `@babel/core`). `package.json` no cambia. El único cambio en producción es `hasown` 2.0.2 → 2.0.4, que exige `form-data@4.0.6`. Se descartó `npm audit fix` sin `--force` porque subía `prisma` a 6.19.3 con `@prisma/client` en 6.18.0 y arrastraba jest 30.5.
- No forzar `effect`/`deepmerge-ts` con `overrides`. `deepmerge-ts` exige un salto mayor, y una versión de `effect` no probada por Prisma no se justifica para un job efímero con entradas del repo.

#### Validación humana

- El alcance y las restricciones los fijó la persona responsable antes de la implementación.
- Pendiente: revisión del diff y de la evidencia en el PR, a cargo del equipo.

Validaciones que ejecutó la IA durante la sesión:

- Local (Node 24.13.0): `npm ci`, `npm run typecheck`, `npm run build`, `npx jest` (89 suites, 3314 tests) y `npm run test:integration` contra PostgreSQL 17.12 descartable (3 suites, 20 tests).
- Builds de `runtime` y `migrate` sobre Node 24.22.3, usuario `node`. Smoke del runtime: `/health` 200 con `no-store`, 404/401 del contrato, SIGTERM con cierre ordenado y exit 0, fail-fast de configuración y `bcrypt` nativo.
- Base PostgreSQL 17.12 nueva con roles equivalentes al laboratorio (`federala_migrate`/`federala_app`, sin superusuario). `migrate deploy` desde cero aplicó 69 de 69, la segunda ejecución no tuvo pendientes, `migrate status` dio al día y `migrate diff` contra `schema.prisma` no encontró diferencias. Esquema idéntico (`pg_dump --schema-only`) al del laboratorio migrado con Node 20. `federala_app` lee e inserta pero no crea tablas.
- Runtime contra esa base como `federala_app`: login, JWT y lecturas autenticadas, más el job de expiraciones (exit 0).
- Laboratorio `federala-pg17-lab`: `migrate status` y `migrate deploy` solo como prueba de idempotencia, sin migraciones pendientes.

#### Decisión adoptada

Pendiente de validación humana en el PR. Se propone:

- Node.js 24 LTS con `node:24-bookworm-slim` en todos los stages del backend.
- Runtime sin Prisma CLI y `migrate` sin toolchain de build/test.
- Aceptar `effect`/`deepmerge-ts` en `migrate` y los moderados de jest 30 hasta Prisma 7.

#### Evidencia / archivos relacionados

- `Backend/Dockerfile`
- `Backend/package-lock.json`
- `Backend/README.md`
- `docs/architecture/backend.md`
- `docs/architecture/freeze-pre-cloud.md`
- `docs/development/setup-local.md`
- `AI-DECISIONS.md`

### AI-024 — Vista de inventario de lotes (frontend) y apertura de un lote desde la URL

**Fecha:** 2026-11-23 (actualizada el 2026-11-24 con las correcciones de la revisión de la PR #346)  
**Área:** Frontend / Reportes / Lotes / Cliente HTTP  
**Herramientas:** Claude (claude.ai) para planificar las etapas y redactar los prompts; Claude Code para ejecutar el código.

#### Problema

La pestaña Inventario de Reportes (39.1, AI-018) solo mostraba la cantidad de filas que devolvía el cliente. La subtarea 39.2 (CCLF-60) pedía la pantalla completa: filtros de fracción, estado y subestado, tarjetas de ofrecibles y totales, y la tabla de lotes con un enlace a cada lote.

La fila y los totales ya estaban definidos por el backend de 38.2 (AI-017): `InventarioFila` trae `fraccionId` además del número visible de la fracción, `numero` entero o null, y `precio` decimal o null; `porFraccion` trae `fraccionId`, `fraccion`, `cantidad` y `ofrecibles`. El filtro `fraccion` de la API es el id, no el número visible, y el `enlace` de cada fila es `/?lote=<id>`, una URL que el frontend no sabía leer.

#### Prompt / intención

Trabajo en cinco etapas, cada una con aprobación humana y sin commits de la IA:

1. Exploración de solo lectura (LoteVerCard y cómo se monta, formateo de dinero y fechas, estilos de KPI, clases `tl-*`, normalización de estados, catálogo de fracciones) con un informe de riesgos.
2. Construir la vista de inventario sin tocar nada fuera de Reportes y del cliente.
3. Reemplazar la obtención de fracciones por el patrón de errores del resto de reportes, y agregar la lectura de `?lote=<id>` en el Dashboard.
4. Mover los ids del mock a un rango que no choque con la base real y verificar si el Dashboard pagina.
5. Verificación final y esta entrada.

#### Propuesta generada por IA

- `VistaInventario` como componente propio, montado desde `Reportes.jsx` con una propiedad opcional `Vista` en el mapa `REPORTES`: los reportes que todavía no la tienen (39.3 y 39.4) siguen mostrando el conteo de filas sin cambios.
- `TablaReportes`, tabla genérica y reutilizable para los tres reportes, con las clases `tl-*` de la tabla de lotes pero sin `TablaBase`, que impone columna de checkbox, columna de acciones, paginación del lado cliente y selector de columnas, y no tiene estados de carga ni de error. Como `.tl-tr` es un grid sin columnas propias, recibe `gridTemplateColumns` inline, igual que hace `TablaBase`.
- Formulario de filtros propio en lugar de `FilterBar`: la barra existente está pensada para filtros opcionales y limpiables, y su control de fechas trabaja con epoch-ms.
- `getFraccionesReporte()` para el catálogo del filtro, normalizado a `{ id, numero }`: se envía el id y se muestra el número.
- Soporte de `?lote=<id>` en `Dashboard.jsx`, por el mismo camino que ya usaba el flujo de `location.state` (`onVer`), con un ref para procesar cada valor una sola vez (`fetchAndMergeLote` modifica `allLotes` y volvería a disparar el efecto) y limpieza del parámetro con `replace` para que cerrar el modal o refrescar no lo reabra.
- `fmtFechaCalendario` en `lib/fechas.js`, que parte el string en lugar de usar `new Date`.
- Estilos de tarjeta propios en `Reportes.css`, inspirados en `.vp-summary-*` pero sin importar `venta-pagos.css` (que además redefine `.cclf-card`) y sin colores nuevos.

#### Validación humana

- El alcance y las decisiones de diseño las fijó la persona responsable antes de cada etapa: una vista por reporte enchufada con `Vista`, tabla propia en vez de `TablaBase`, filtros aplicados con botón y no en vivo, y qué archivos se podían tocar en cada paso.
- **Fracciones con el patrón de errores equivocado:** la IA resolvió el catálogo con `getAllFracciones()` de `lib/api/fracciones.js`, que atrapa todo y devuelve `{ success: true }` con lista vacía, de modo que un 403 o un 500 se habría visto como "no hay fracciones". La persona lo detectó y pidió reemplazarlo por una llamada directa con `http()` y el mismo patrón que el resto de `reportes.js` (lanzar un `Error` con `statusCode` y `response` si `!res.ok`).
- **Enlace "Ver lote" sin destino:** el informe de la etapa 1 señaló que el `/?lote=<id>` del contrato no lo leía nadie (el Dashboard solo abría un lote por `location.state`, y `/?editLotId=` estaba sin emisor). La persona decidió dejarlo sin funcionar en la etapa 2 y resolverlo en una etapa aparte, con un toast cuando el lote no existe.
- **Ids del mock que chocaban con la base real:** al verificar el enlace contra el backend local se vio que los `loteId` del mock (101-157) caían dentro del rango real (70-116), así que "Ver lote" abría un lote verdadero sin relación con el reporte simulado. La persona pidió moverlos a 9001 en adelante; se hizo con un desplazamiento constante que conserva el orden y la unicidad, y se verificó que ventas y cuotas sigan apuntando a los mismos lotes.
- **Fechas de calendario:** el informe de la etapa 1 comprobó que `new Date("2026-11-23").toLocaleDateString("es-AR")` muestra el 22 en Buenos Aires, porque el string se interpreta como medianoche UTC. La persona fijó que la fecha de corte se formatee partiendo el string.
- Decisiones menores de la IA que la persona aceptó: la moneda del precio queda fijada en USD con una constante, porque `Lote.precio` no tiene moneda en el schema; y el ancho de las columnas pasó a ser proporcional, porque con columnas fijas el sobrante se iba entero a la primera.
- Revisión visual de la pantalla con Claude (claude.ai) contra la V2 de CCLF-37 y el boceto: se corrigieron las tildes de los estados, el rótulo del botón ("Generar" en lugar de "Aplicar filtros") y se agregó la leyenda de la tarjeta de ofrecibles. La persona responsable aprobó los cambios.
- Revisión cruzada de la PR #346: se detectaron desvíos respecto de las notas de integración con 38.2 (comentario del issue de CCLF-60), que ni la IA ni la persona tenían a la vista al implementar: el lote sin número se mostraba como "Lote #<id>" (debía ser "Sin número"), el precio sin cargar como "—" (debía ser "Sin precio") y el valor de los estados desconocidos salía crudo. Además se corrigió un bug: Generar no volvía a consultar con los mismos filtros. Sobre el texto del lote, el equipo decidió mantener "Lote 3-2" (consistente con el resto de la app) en lugar del "F2-045" del ejemplo de la nota.

#### Decisión adoptada

- `Reportes.jsx` elige entre la vista propia del reporte y el conteo de filas según la propiedad `Vista`; las pestañas de ventas y cuotas quedaron sin cambios.
- `TablaReportes` queda como la tabla de los reportes, lista para 39.3 y 39.4; `TablaBase` sigue siendo la de las pantallas de gestión.
- El filtro de fracción envía `fraccionId` y muestra el número visible. En la base local son distintos (ids 7-14 para las fracciones 3, 4, 6, 7, 8, 11, 14 y 15), así que confundirlos no es hipotético.
- Un fallo al pedir las fracciones se muestra como aviso y deja el resto del reporte usable, en lugar de pasar por "no hay fracciones".
- `Dashboard.jsx` abre el lote de `?lote=<id>` y, si el id no es un entero positivo o no está entre los lotes cargados, avisa con el toast "El lote no existe o ya no está disponible". El flujo anterior por `location.state` quedó intacto.
- Si la carga de lotes falló, ese aviso no se emite: con `allLotes` vacío no se puede distinguir "no existe" de "no sé", y el toast de la carga ya lo dijo. En ese caso el `?lote=` se conserva en la URL, así que un refresco que sí cargue abre el lote.
- Los textos de la tabla los fija `etiquetas.js`: `etiquetaLote(fraccion, numero)` da "Lote 3-2" o "Sin número" (no el id interno) y `fmtPrecioUsd` da "USD 85.000,00" o "Sin precio" (no el guión de celda vacía). Un estado o subestado que no esté en el mapa se humaniza en vez de salir crudo.
- Generar dispara una consulta en cada clic, también con los mismos filtros, y queda deshabilitado mientras la consulta está en vuelo.
- El filtro de estado no ofrece `OPERATIVO`, por el mismo criterio que `ELIMINADO`: filtrar por él solo da listas vacías. La etiqueta se conserva por si alguna fila llega con ese valor.
- Los `loteId` del mock viven en 9001+, fuera del rango de la base. El mock completo se borra en 39.6.

#### Evidencia / archivos relacionados

Verificado:

- Con el mock: 24 filas, tarjetas y resúmenes que cuadran con las filas, filtro por cada fracción (ids 11, 12 y 13) con 8 filas cada una, filtros de estado y subestado combinados, estado vacío de la tabla, el lote sin número (9040) como "Sin número" y su precio como "Sin precio", el resto de los precios como "USD 92.000,00" y similares, y la fecha de corte en el día correcto.
- Contra el backend real en Docker: el reporte trae 46 filas y 16 ofrecibles; el filtro lista las 8 fracciones reales con sus ids; y el clic en "Ver lote" (`/?lote=70`) abre el modal "Lote 3-1", que es el mismo lote que muestra la fila.
- `?lote=`: un id real abre el modal; cerrar el modal y refrescar no lo reabren; la URL queda sin el parámetro y conserva los demás; un id inexistente y uno no numérico muestran el toast sin abrir nada.
- Con el endpoint de fracciones inalcanzable, la pantalla muestra el error y deshabilita ese filtro, en vez de una lista vacía silenciosa.
- Con el mock activo, "Ver lote" muestra el toast y no abre ningún lote.
- `npm run build` pasa y `npm run lint` queda en el total de siempre, sin problemas nuevos en los archivos de la tarea: 114 errores y 50 warnings de deuda previa cuando se escribió esta entrada, 113 y 50 después del merge de main del 2026-11-24.
- Se verificó que no hay lotes en estado OPERATIVO ni código que lo asigne; se quitó del filtro.
- Correcciones de la revisión (2026-11-24), con Chrome headless: dos clics seguidos en Generar sin cambiar filtros producen dos `GET /api/reportes/inventario` (contados en el servidor), y el botón queda deshabilitado mientras la consulta está en vuelo; con el endpoint de lotes respondiendo 500 y `?lote=70`, aparece un único aviso ("No pude cargar los lotes"), no se abre ninguna ficha y el parámetro queda en la URL; con el endpoint sano, `?lote=70` abre la ficha "Lote 3-1", el mismo texto que muestra la fila del reporte. Las funciones de `etiquetas.js` se probaron además una por una en Node, incluidos los casos límite (precio 0, número 0, `NUEVO_ESTADO` → "Nuevo estado").

No verificado:

- El frontend no tiene infraestructura de tests: toda la verificación fue manual, con un Chrome headless dirigido por scripts que no se versionaron.
- Las correcciones del 2026-11-24 no se probaron contra la base del equipo: el contenedor `grupo01_db` está vacío (sin migrar) y `grupo01_backend` apunta a Supabase, que la persona responsable pidió no consultar. Se usó un servidor local que devuelve el contrato de 38.2, así que lo verificado es el comportamiento del frontend ante ese contrato, no el contenido real de la base.
- No se probó la pantalla con los roles INMOBILIARIA ni TECNICO, que no tienen acceso a Reportes.
- Del camino de error de `/fracciones` se probaron el 401 (lo intercepta `http()` y manda a `/login`) y el fallo de red; no se probó un 403.

Riesgos y deuda:

- `GET /fracciones` tiene `limit = 10` por defecto en el backend y el controller no lo cambia (`fraccion.service.ts`): hoy hay 8 fracciones, pero a partir de la 11 el filtro quedaría incompleto.
- `location.state.openLoteId` en `Dashboard.jsx` quedó sin ningún emisor: es código muerto desde antes de esta tarea.
- El toast de `?lote=` también aparecería para INMOBILIARIA con un lote `NO_DISPONIBLE`, porque el backend lo excluye de su listado. En ese caso es el comportamiento deseado.
- La moneda del precio del inventario la fija el frontend (`fmtPrecioUsd`, en USD) hasta que el schema tenga moneda en `Lote`.
- El precio se ve distinto según la pantalla: el reporte muestra "USD 85.000,00" y la ficha del lote, "US$ 85.000", porque esa usa `fmtMonto` de `pagoUtils.js`, compartida con pagos y ventas. Unificarlas es un cambio transversal, fuera de esta tarea.
- El mapa de variantes de color del subestado está replicado en `Insignias.jsx` porque `SubstatusBadge` no lo exporta: si cambian los colores allí, hay que actualizar ambos.
- El botón "Generar" se ve con el azul de Bootstrap (`.btn-primary` pisa la regla propia) y no con `--color-action-primary`; queda para 39.5, junto con los estados de pantalla.

Archivos:

- `frontend/src/components/Reportes/VistaInventario.jsx`
- `frontend/src/components/Reportes/TablaReportes.jsx`
- `frontend/src/lib/fechas.js`
- `frontend/src/lib/api/reportes.js`
- `frontend/src/lib/api/reportes.mock.js`
- `frontend/src/pages/Reportes.jsx`
- `frontend/src/pages/Reportes.css`
- `frontend/src/pages/Dashboard.jsx`
- Jira CCLF-60 (39.2), CCLF-53 (backend, AI-017) y CCLF-59 (pantalla base, AI-018)
- `AI-DECISIONS.md`
- `frontend/src/components/Reportes/etiquetas.js`
- `frontend/src/components/Reportes/Insignias.jsx`

### AI-025 — Reporte de cuotas vencidas

**Fecha:** 2026-11-24  
**Área:** Backend / Reportes / Pagos / OpenAPI  
**Herramientas:** Claude Code para relevar la especificación y el código, implementar y correr las validaciones.

#### Problema

`GET /api/reportes/cuotas-vencidas` existía desde 38.1 (CCLF-52) pero devolvía la forma del contrato con datos vacíos. La subtarea 38.4 (CCLF-55) pedía el reporte de la pestaña Cobranzas según CCLF-37: cuotas de planes VIGENTE con saldo > 0 y vencimiento anterior al corte (Buenos Aires), excluyendo ventas canceladas y eliminadas, con tramos de atraso 1–30, 31–60 y más de 60, ARS y USD siempre separados, y el caso de aceptación REP-A1.

CCLF-37 define el endpoint, los parámetros (`moneda` obligatoria, `fraccion` opcional) y la respuesta `{ corte, moneda, saldoVencido, cuotas, ventas, tramos[], filas[] }`, pero no la forma de cada tramo ni de cada fila.

#### Prompt / intención

Implementar 38.4 en la rama ya creada, sin commits, migraciones ni cambios al schema, con estas condiciones:

1. Verificar la rama y que tuviera 38.1, 38.2 y 38.3 de `main`; frenar si faltaba algo.
2. Leer CCLF-37 y avisar antes de inventar un endpoint o un campo que no estuviera definido.
3. Seguir las convenciones de 38.1–38.3: `authenticate` + `authorize` por ruta, validación Zod, corte en hora de Argentina, montos como string decimal y estructura de tests.
4. Antes de programar, explicar cómo se calcularía el saldo de una cuota y qué campos se usarían.
5. Editar solo los tests nuevos o los que fallaran por el cambio.

#### Propuesta generada por IA

- **Saldo:** usar el campo `CuotaPlanPago.saldoPendiente`, que el service de pagos ya mantiene como `montoTotalExigible − montoPagado` en cada pago y recargo, en lugar de recalcularlo desde `PagoRegistrado`. Así incluye los recargos (CCLF-37: "saldo con recargos: se incluye") y un pago parcial entra por lo que falta. Totales en `Prisma.Decimal`, devueltos con `toFixed(2)`.
- **Universo en una sola consulta:** `cuotaPlanPago.findMany` con `saldoPendiente > 0`, `planPago.estadoPlan = VIGENTE`, `planPago.moneda`, `venta.estadoOperativo = OPERATIVO`, `venta.estado ≠ CANCELADA` y, si viene, `venta.lote.fraccionId`.
- **Día de vencimiento en UTC, no en Buenos Aires:** `fechaVencimiento` es una fecha sin hora guardada como instante; el frontend la manda a las 12:00Z (`fromDateInputToISO`) y la API con `YYYY-MM-DD` la guarda a las 00:00Z. Pasarla a Buenos Aires correría al día anterior las de 00:00Z, y una cuota que vence hoy aparecería vencida. La condición queda `fechaVencimiento < <corte>T00:00:00Z`, con el corte calculado con `fechaCorte()` como en 38.2 y 38.3.
- **Tramos:** `diasAtraso` = días entre el vencimiento y el corte (mínimo 1); `1-30`, `31-60` y `+60`, siempre los tres y en orden.
- **Forma de tramos y filas:** la que ya esperaba el cliente del frontend (`frontend/src/lib/api/reportes.js`, CCLF-59), incluido el enlace `/ventas/:id/pagos`, para que la vista 39.4 no tuviera que adaptarse.
- **Tests:** un fake de Prisma para `cuotaPlanPago` que evalúa `where`, `select` y `orderBy` y falla ante cualquier otra forma de consulta; tests de service, de rutas, de contrato OpenAPI y de integración contra PostgreSQL. Para fijar el corte, `fijarAhora` finge solo el reloj de `Date` y no los timers, para no frenar supertest.

#### Validación humana

- La persona responsable fijó las reglas del reporte, los casos mínimos de test y los límites de la tarea antes de empezar.
- Revisó el criterio de saldo y de fecha de corte que la IA presentó antes de programar, y aprobó las decisiones del informe final: usar `saldoPendiente`, tomar el día de vencimiento en UTC, adoptar la forma de tramos y filas del cliente del frontend y excluir también los planes CANCELADO.
- **Recargo en la fila:** la IA señaló que la fila no separa cuánto del saldo es recargo, aunque CCLF-37 dice que "se aclara en la tabla". La persona decidió no agregar un campo como `montoRecargo` por ahora.
- **Moneda inválida:** la IA verificó que no puede darse, porque `PlanPago.moneda` es un enum obligatorio ARS/USD; no hizo falta una regla adicional.
- Corrió el test de integración contra un PostgreSQL descartable en Docker y pasó.
- Probó el endpoint en Postman contra el backend. Una primera consulta devolvió saldo 0; con el diagnóstico propuesto (distinguir el stub anterior, que devuelve `tramos: []`, del código nuevo, y revisar moneda, estado de la venta y del plan) la persona confirmó que el reporte devuelve las cuotas vencidas.
- La revisión cruzada queda a cargo del PR.

#### Decisión adoptada

- `getReporteCuotasVencidas` en `reporte.service.ts` con el universo, el saldo, el corte y los tramos descriptos arriba. Filas ordenadas de la más atrasada a la menos atrasada (a igual atraso, por `cuotaId`).
- Fila: `cuotaId`, `ventaId`, `ventaNumero`, `loteId`, `loteNumero`, `fraccion`, `numeroCuota`, `cantidadCuotas`, `fechaVencimiento`, `diasAtraso`, `tramo`, `saldoPendiente` y `enlace`. A diferencia de inventario y ventas, no trae `fraccionId`.
- Se excluyen las cuotas de planes REEMPLAZADO y CANCELADO.
- OpenAPI con los schemas `TramoCuotasVencidas`, `TramoAtraso` y `CuotaVencidaFila`, en lugar de los `{ type: object }` genéricos.
- Sin campo de recargo en la fila.

#### Evidencia / archivos relacionados

Verificado:

- REP-A1: quedan afuera la cuota que vence hoy (guardada a las 00:00Z y a las 12:00Z), la pagada, la del plan reemplazado y la de la venta cancelada; ARS y USD se informan por separado.
- Venta eliminada, plan CANCELADO, pago parcial, precisión Decimal con montos grandes, bordes de 1, 30, 31, 60 y 61 días, corte a las 02:59 y 03:00 UTC, filtro por fracción.
- 400 (moneda faltante, desconocida, en minúscula o repetida; fracción inválida), 401 (sin token o con token inválido), 403 (INMOBILIARIA y TECNICO) y 500 sin detalle.
- La respuesta real cumple el schema de la OpenAPI.
- `npm run typecheck` y `npm run build` pasan; `npm test -- --runInBand` pasa completo (93 suites, 3388 tests).
- `npm run test:integration -- reportes.cuotasVencidas` pasa contra PostgreSQL descartable.
- Consulta manual en Postman contra el backend.

No verificado:

- La exportación `cuotas-vencidas.xlsx`, que sigue respondiendo 501 hasta 38.5 (CCLF-56).

Riesgos y deuda:

- `npm test` en paralelo tiene timeouts intermitentes (5 s) en suites ajenas al reporte (`files.params`, `params.contract`, `personas.contracts`, `login.rate-limit`); en serie pasan todas.
- `estaCuotaVencida` del módulo de pagos compara días con la hora local del servidor (UTC en Cloud Run), no con la de Buenos Aires: entre las 21:00 y las 24:00 de Argentina, la pantalla de pagos y este reporte pueden no coincidir en si una cuota está vencida.
- Un vencimiento guardado entre las 21:00 y las 24:00 de Argentina (00:00–02:59Z del día siguiente) se toma como del día siguiente; los caminos actuales de alta guardan 00:00Z o 12:00Z.
- El contrato del test de OpenAPI de cuotas duplica el validador de `reportes.openapi.contract.test.ts`, para no modificar un test existente.

Archivos:

- `Backend/src/services/reporte.service.ts`
- `Backend/src/controllers/reporte.controller.ts`
- `Backend/documents/documentacionApi.yaml`
- `Backend/tests/support/fakes/cuotaVencida.fake.ts`
- `Backend/tests/unit/services/reporte.cuotasVencidas.service.test.ts`
- `Backend/tests/unit/routes/reportes.cuotasVencidas.routes.test.ts`
- `Backend/tests/unit/openapi/reportes.cuotasVencidas.openapi.contract.test.ts`
- `Backend/tests/integration/reportes.cuotasVencidas.int.test.ts`
- `Backend/tests/unit/routes/reportes.permisos.routes.test.ts`
- Jira CCLF-55 (38.4), CCLF-37 (especificación) y CCLF-59 (cliente del frontend, AI-018)
- `AI-DECISIONS.md`

### AI-026 — Exportación a Excel de los reportes

**Fecha:** 2026-11-24  
**Área:** Backend / Reportes / OpenAPI / Dependencias  
**Herramientas:** Claude Code para relevar la especificación y el código, implementar y correr las validaciones.

#### Problema

Las rutas `inventario.xlsx`, `ventas.xlsx` y `cuotas-vencidas.xlsx` existían desde 38.1 (CCLF-52), con permisos y validación, pero respondían 501. La subtarea 38.5 (CCLF-56) pedía generar el archivo con ExcelJS y cumplir REP-A5: el `.xlsx` tiene que traer las mismas filas que la vista JSON con los mismos filtros.

CCLF-37 fija las rutas, el `Content-Type`, la librería, el formato `"USD" #,##0.00`, las fechas como fecha de Excel y "una hoja con la fecha de corte y los filtros". No define nombres de archivo, nombres de hoja, columnas ni cómo mostrar los totales.

#### Prompt / intención

Implementar 38.5 en la rama ya creada, sin commits, migraciones ni cambios al schema, con estas condiciones:

1. Verificar la rama y que tuviera 38.2, 38.3 y 38.4 mergeadas; frenar si faltaba algo.
2. Usar los mismos services y la misma validación que los endpoints JSON, sin duplicar consultas ni reglas.
3. Responder los errores (400, 401, 403, 500) en JSON, nunca como archivo.
4. Sumar solo `exceljs`, en `dependencies`, y revisar que el lockfile quede coherente.
5. No exponer datos que el JSON no expone.
6. Proponer, y avisar en el informe, lo que la especificación no define.
7. Editar solo los tests nuevos o los que fallaran por el cambio.

#### Propuesta generada por IA

- **Módulo aparte:** `reporte.excel.ts` arma el libro a partir del objeto `data` que devuelve el service del JSON. No consulta la base ni recalcula nada, así REP-A5 se cumple por construcción.
- **Controller:** valida con el mismo schema, llama al mismo service y arma el libro completo antes de escribir headers. Si algo falla, el error sigue el camino normal (`next` → JSON) y nunca sale un archivo a medias.
- **Nombre de archivo:** `reporte-<tipo>[_<parámetros>]_corte-<YYYY-MM-DD>.xlsx`, solo con `[A-Za-z0-9._-]`. Va entre comillas en `Content-Disposition`; si un nombre no cumple, el controller responde 500 en lugar de mandar un header roto.
- **Hojas:**
  - Datos: encabezados en castellano, en negrita, con la fila congelada y autofiltro.
  - Totales: en bloques, con USD y ARS por separado.
  - Parámetros: fecha de corte, fecha y hora de generación en hora de Buenos Aires, cada filtro ("Todos" o "Todas" sin filtro) y la cantidad de filas exportadas.
- **Formatos de celda:**
  - Los montos son números con el formato de su moneda; en ventas, cada fila usa el de la suya.
  - Las fechas se arman desde el día calendario `YYYY-MM-DD` a las 00:00 UTC, que es como ExcelJS las serializa, así no se corre el día.
  - Los estados se muestran con las etiquetas del frontend.
  - Los nulos quedan como celda vacía.
- **Columnas que quedan afuera:** `enlace`, porque es una ruta del frontend, y `fraccionId`/`loteId`, porque son ids internos. Se mantienen los ids de lote, venta y cuota que ya devuelve el JSON.
- **Fracción en Parámetros:** se muestra el número visible y no el id. Para eso se agregó `fraccionDelFiltro`, una consulta que solo corre si se filtró por fracción. Una fracción inexistente se muestra como "Inexistente (id X)".
- **CORS:** se agregó `exposedHeaders: ['Content-Disposition']` para que el frontend pueda leer el nombre del archivo.
- **OpenAPI:** respuesta 200 binaria compartida (`ReporteXlsx`); se quitó `ExportacionPendiente`, que el test de paridad no admite sin uso.

#### Validación humana

- La persona responsable fijó las reglas, los casos de test y los límites de la tarea antes de empezar.
- Revisó el informe final: archivos, rutas, nombres de archivo, columnas, resultados de los comandos y los puntos no definidos por CCLF-37.
- No incluir usuario ni rol en la hoja Parámetros, porque la especificación no lo pide y así el archivo no lleva el email de quien lo descarga.
- Probó los tres endpoints `.xlsx` en Postman contra el backend y los tres archivos se descargaron bien.
- La revisión cruzada queda a cargo del PR.

#### Decisión adoptada

- `GET /api/reportes/inventario.xlsx` → `reporte-inventario_corte-<corte>.xlsx`, con las hojas Inventario, Totales y Parámetros.
- `GET /api/reportes/ventas.xlsx` → `reporte-ventas_<desde>_a_<hasta>_corte-<corte>.xlsx`, con las hojas Ventas, Totales y Parámetros. Parámetros incluye el período anterior.
- `GET /api/reportes/cuotas-vencidas.xlsx` → `reporte-cuotas-vencidas_<moneda>_corte-<corte>.xlsx`, con las hojas Cuotas vencidas, Totales y Parámetros. Totales trae siempre los 3 tramos.
- Mismos permisos (ADMINISTRADOR y GESTOR), parámetros y errores que el JSON.
- `exceljs` 4.4.0 en `dependencies`.

#### Evidencia / archivos relacionados

Verificado:

- REP-A5: para cada reporte, el `.xlsx` leído con ExcelJS trae las mismas filas, en el mismo orden, que el JSON con los mismos filtros (varios juegos de filtros por reporte).
- Formatos: montos numéricos con formato USD o ARS, fechas en el día correcto sin corrimiento, nulos vacíos y etiquetas de estado.
- Totales iguales a los del JSON. La hoja Parámetros trae el corte, la generación en hora de Buenos Aires, los filtros y la cantidad de filas.
- Headers `Content-Type`, `Content-Disposition` y `Cache-Control: no-store`. Casos vacíos (archivo válido solo con encabezados) y fracción inexistente.
- 400, 401 y 403 en JSON y sin adjunto; error de base → 500 en JSON. GESTOR descarga los tres reportes.
- `npm ls --all` sin errores: el lockfile suma 156 paquetes y solo sube `es-object-atoms` (transitiva) de 1.1.1 a 1.1.2.
- `npm run typecheck` y `npm run build` pasan.
- `npm test`: la primera corrida en paralelo tuvo 12 fallos intermitentes por timeouts en suites ajenas. En serie (`--runInBand`) y en una segunda corrida en paralelo pasa completo (94 suites, 3430 tests).
- Descarga manual de los tres `.xlsx` en Postman contra el backend.

No verificado:

- La apertura de los archivos en Excel o LibreOffice: los tests los leen con ExcelJS.
- La descarga desde el frontend.

Riesgos y deuda:

- Excel no guarda zona horaria: la hora de generación se escribe como hora de reloj de Buenos Aires, y la fila de Parámetros lo aclara.
- Los montos pasan de string decimal a número de Excel (doble precisión). Para dos decimales alcanza, pero no es exacto en montos muy grandes.
- Las etiquetas de estado están copiadas de `frontend/src/components/Reportes/etiquetas.js`: si cambian allí, hay que actualizar ambos.
- Persisten los timeouts intermitentes de `npm test` en paralelo, ya señalados en AI-025.

Archivos:

- `Backend/src/services/reporte.excel.ts`
- `Backend/src/services/reporte.service.ts`
- `Backend/src/controllers/reporte.controller.ts`
- `Backend/src/app.ts`
- `Backend/documents/documentacionApi.yaml`
- `Backend/package.json`
- `Backend/package-lock.json`
- `Backend/tests/unit/routes/reportes.excel.routes.test.ts`
- `Backend/tests/unit/routes/reportes.permisos.routes.test.ts`
- Jira CCLF-56 (38.5), CCLF-37 (especificación) y CCLF-53, CCLF-54 y CCLF-55 (reportes JSON, AI-017, AI-020 y AI-025)
- `AI-DECISIONS.md`

### AI-027 — Adaptación de Files a Google Cloud Storage

**Fecha:** 2026-11-24
**Área:** Backend / Files / Storage / Cloud
**Herramientas:** ChatGPT y Claude Code en el análisis, el diseño, la implementación y la revisión.

#### Problema

Files estaba acoplado a Supabase Storage. `file.service.ts` subía, firmaba y borraba con `@supabase/supabase-js`, y el proceso web no arrancaba sin `SUPABASE_URL` y `SUPABASE_SERVICE_KEY`. Staging en Google Cloud (`la-federala-staging-utn`, bucket `federala-staging-files-28822223940`) no debía quedar atado a Supabase de forma provisional. Render sí debe seguir usando Supabase. GitHub #288 / CCLF-21 / CL-07.

#### Prompt / intención

Auditar el módulo en solo lectura y, con el diseño aprobado, implementarlo sin migraciones Prisma, sin cambiar OpenAPI, JWT ni RBAC, sin claves JSON y sin operar recursos de GCP. Conservar Render cuando `STORAGE_PROVIDER` no está. Después de la revisión de seguridad, corregir la clasificación de 404 en la purga, impedir que un `statusCode` del SDK salga como error HTTP de dominio y limitar la compensación del upload al fallo de metadata.

#### Propuesta generada por IA

Se compararon estas alternativas:

- Un `if` dentro de `file.service.ts`. Menos archivos, pero el dominio queda atado a dos SDK.
- Un adaptador de tres operaciones, elegido al arrancar. Es la opción adoptada.
- Dejar solo GCS. Rompe Render y el entorno local.
- Una columna Prisma `storageProvider`. No hace falta: cada despliegue tiene un solo bucket y `linkArchivo` ya es la ruta interna.
- URLs firmadas de escritura para que el navegador suba directo. Cambia el modelo de autorización.
- Un puerto hexagonal con contenedor de inyección. Desproporcionado para tres llamadas.

La propuesta adoptada:

- Interfaz `putObject`, `getSignedReadUrl` y `deleteObject`. Rutas, UUID, metadata y RBAC siguen en `file.service.ts`.
- `STORAGE_PROVIDER`: ausente o vacío equivale a `supabase`. `gcs` exige `GCS_BUCKET` y no exige credenciales de Supabase. El job de vencimientos no lee storage.
- GCS con Application Default Credentials, sin clave JSON y sin `GOOGLE_APPLICATION_CREDENTIALS`. Subida no resumible, `ifGenerationMatch: 0`, sin ACL, contenido `application/octet-stream`. URL firmada V4 de lectura, 3600 segundos.
- Sin migración Prisma.
- Compensación best-effort: si el objeto se sube y falla la metadata, o si falla la transacción de una sustitución, se intenta borrar solo el objeto nuevo. No hay transacción distribuida.
- Dos sustituciones del mismo id: `updateMany` condicionado a `id` y `estadoOperativo = OPERATIVO`. Una sola crea la fila nueva. La otra responde el 400 ya existente y compensa su objeto.
- Purga: si el objeto se borra o se confirma que no existe, se borra la fila (204). Un error real de storage conserva la metadata. Esto corrige el comportamiento anterior, que borraba la fila aunque Supabase fallara.
- Correcciones posteriores a la revisión de seguridad: no usar `ignoreNotFound` de GCS, porque un 404 también es "el bucket no existe"; distinguir objeto ausente y bucket ausente por el mensaje estable de cada SDK; un 404 ambiguo falla y conserva la fila; `asStorageError` no copia `statusCode` del SDK; el 409 de path duplicado sigue siendo el de `StorageConflictError`; la compensación no corre si la metadata ya se guardó y después falla el envío de la respuesta.

#### Validación humana

- La auditoría de solo lectura se revisó antes de implementar. El equipo aprobó la arquitectura de adaptadores, el default `supabase`, la ausencia de migración y el alcance de las compensaciones.
- La implementación completa se revisó en una revisión cruzada. El cambio de arquitectura fue aprobado, con la observación de que faltaba esta entrada.
- La persona responsable fijó las restricciones: no desplegar, no tocar IAM desde el código, no cambiar contratos HTTP de negocio y no presentar CL-07 como probado contra el bucket real.

#### Decisión adoptada

Quedó implementado en `feat/CCLF-21-gcs-files-adapter`, pendiente de integrar por PR:

- Adaptadores `SupabaseStorageProvider` y `GcsStorageProvider`, elegidos por `STORAGE_PROVIDER`.
- Render sin la variable sigue en Supabase. Staging puede arrancar con `gcs` y `GCS_BUCKET`.
- Compensación best-effort, sustitución condicionada y purga que conserva la fila ante un error real, un bucket inexistente o un 404 ambiguo.
- Errores inesperados del SDK normalizados como `StorageOperationError`, sin convertir su status en respuesta pública. El 409 de negocio se mantiene.

No está desplegado. No se ejecutó ninguna operación contra el bucket de GCS.

#### Evidencia / archivos relacionados

Verificado en la implementación, con los resultados informados al cierre:

- `npm test`: 96 suites, 3449 tests aprobados.
- `npm run typecheck` y `npm run build` correctos.
- `git diff --check` correcto.
- Tests de ambos adaptadores, de compensación, de sustitución concurrente, de purga (objeto ausente, bucket ausente, 404 ambiguo, permisos y metadata conservada) y HTTP (403 y 404 técnico del proveedor en 500 sin el mensaje interno; 409 de negocio intacto).
- Revisión cruzada favorable, con la observación documental que cubre esta entrada.

No verificado:

- Habilitar `iamcredentials.googleapis.com` y conceder `iam.serviceAccounts.signBlob` a `federala-web-sa` sobre sí misma. Sin eso, la URL firmada en Cloud Run no puede emitirse.
- Despliegue del servicio en Cloud Run con `STORAGE_PROVIDER=gcs`.
- Pruebas reales de subida, firma, sustitución y purga contra `federala-staging-files-28822223940`.
- CORS `GET`/`HEAD` del bucket para el origen real del frontend. La vista previa hace `fetch` de la URL firmada.
- El caso en que la compensación también falla: el objeto nuevo puede quedar huérfano. No hay job de reconciliación.

Archivos:

- `Backend/src/storage/object-storage.ts`
- `Backend/src/storage/supabase-storage.provider.ts`
- `Backend/src/storage/gcs-storage.provider.ts`
- `Backend/src/storage/index.ts`
- `Backend/src/services/file.service.ts`
- `Backend/src/controllers/file.controller.ts`
- `Backend/src/config/env.ts`
- `Backend/src/utils/safeErrorLog.ts`
- `Backend/tests/unit/storage/storage.providers.test.ts`
- `Backend/tests/unit/services/file.storage.test.ts`
- `Backend/tests/unit/security/files.storage-errors.routes.test.ts`
- `docs/architecture/backend.md`
- GitHub #288, CCLF-21 / CL-07
- `AI-DECISIONS.md`

### AI-028 — Vista de ventas por período (frontend) y estilo de la pantalla de Reportes

**Fecha:** 2026-11-24  
**Área:** Frontend / Reportes / Estilos  
**Herramientas:** Claude Code para relevar el contrato y el código, implementar y verificar en el navegador.

#### Problema

La subtarea 39.3 (CCLF-61) pedía la vista "Ventas por período", que hasta ahora era un marcador de
posición: la pantalla de Reportes cargaba el reporte con los últimos 30 días y mostraba solo la
cantidad de filas.

El reporte del backend (38.3, CCLF-54) ya estaba en main, pero el mock del frontend había quedado
desalineado: emitía `montoUSD` en cada fila, sin `moneda` ni `fraccionId`, y con `otrasMonedas`
siempre vacío. Con ese mock no se podía construir ni probar la vista.

CCLF-37 V4 no sirve como referencia para la fila de ventas: no la especifica y todavía dice
`montoUSD`.

#### Prompt / intención

Hacer 39.3 en etapas, cada una con su informe y sin commits:

1. Relevamiento de solo lectura del contrato, del mock, del cliente HTTP y de la pantalla.
2. Alinear el mock de ventas con el backend ya mergeado.
3. Crear los componentes compartidos (tarjeta de filtros, tarjeta de KPI, tarjeta de tabla) sin
   tocar la vista de inventario.
4. La vista de ventas.
5. y 5b. Acercar el estilo de la pantalla al boceto.

Condiciones: no consultar Supabase ni levantar el backend (se verifica con el mock y con un
servidor local que sirve sus datos por HTTP), mantener el baseline de lint (113 errores y 50
warnings) y reportar en lugar de aproximar lo que no se pudiera cumplir.

#### Propuesta generada por IA

- **Mock:** alinearlo contra `reporte.service.ts` y no contra la especificación. Derivar la moneda
  de cada venta de su plan en `PLANES` (USD si no tiene plan), emitir `moneda`, `monto` y
  `fraccionId` en la fila, separar las tarjetas por moneda y llenar `otrasMonedas`. Exigir el
  estado además de la fecha en escrituradas y canceladas, como hace el backend. Sumar dos ventas
  en ARS y una sin plan, con sus planes sin cuotas impagas para no alterar el reporte de cuotas
  vencidas.
- **Componentes:** `FiltrosReporte`, `TarjetaKpi` y `TarjetaTabla` como archivos nuevos todavía sin
  consumidores, y `periodo.js` con `validarPeriodo`, que repite las reglas del validador del
  backend para deshabilitar "Generar" antes de gastar un 400.
- **Vista:** `aplicados` arranca en `null` y no se consulta nada hasta pulsar Generar; un objeto
  nuevo en cada clic, para que dos clics con los mismos filtros sean dos consultas; una fila por
  venta; tarjetas en USD y las otras monedas en un aviso aparte.
- **Verificación:** instancias propias de Vite en puertos que no pisan los del equipo, Chrome
  headless por CDP y un servidor local que importa el mock y lo sirve por HTTP, para poder contar
  los requests y leer sus parámetros.

#### Validación humana

- **Alinear el mock contra el código y no contra la especificación.** La persona responsable
  aceptó esa propuesta sabiendo que CCLF-37 V4 sigue diciendo `montoUSD` y no define la fila de
  ventas: la especificación quedó desactualizada respecto del contrato implementado.
- **Dos errores de redacción en los prompts, detectados por la IA.** El de la etapa 3 pedía a la
  vez "las mismas clases que hoy" y "prefijo `reporte-`", que no pueden cumplirse juntas; se
  resolvió con la misma estructura de marcado y clases nuevas, de modo que el estilo del boceto no
  tocara la vista de inventario. El de la etapa 4 pedía el ámbar de la variante `warn` de
  `TablaLotes.css`, que define el texto en `#FBBF24` sobre fondo claro: la IA avisó que es
  ilegible en un párrafo y se usó la paleta `warn` de `StatusBadge.jsx` de Ventas, que ya está en
  el código y tiene el texto oscuro.
- **Mayúsculas de las insignias.** `.tl-badge` fuerza `text-transform: uppercase`, que corresponde
  a un estado de una o dos palabras, y el rótulo "+3 vs. anterior" se veía "+3 VS. ANTERIOR".
  Primero se acotó una regla a la cabecera de la tarjeta; después las pastillas de diferencia
  pasaron a clases propias.
- **Color de ESCRITURADO.** El prompt pedía verde. La IA avisó de que la tabla de Ventas lo muestra
  en violeta y que reserva el verde para FINALIZADA. Se decidió usar violeta, apartándose del
  boceto, para que el mismo estado no tenga dos colores en la aplicación.
- **Cambio de criterio sobre la fidelidad al boceto.** El criterio inicial era mover solo la
  disposición, sin tocar tokens. Al ver el resultado, la persona pidió acercar el estilo, y se
  revirtieron dos recortes previos: el selector de reporte pasó de un `<select>` a chips, y se
  adoptaron los colores y el radio de 20px del boceto como variables locales de `.reportes-panel`,
  sin tocar `tokens.css`. El fondo `#f3f5f2` se aplica con `.app-content:has(.reportes-panel)`, de
  modo que no se filtra a otras rutas; se midió en `/`, `/ventas` y `/map`.
- **Dos cambios no pedidos, reportados por la IA y aceptados:** `flex: 1 1 auto` en `.app-content`,
  porque sin eso el fondo cortaba a mitad de pantalla en un reporte corto, y el título de la
  pantalla de `<h5>` a `<h1>`.
- **Decisiones de producto contra el boceto:**
  - Una fila por venta con sus tres fechas, en lugar de una fila por evento: el boceto obligaría a
    duplicar en la interfaz las reglas de conteo que ya tiene el backend.
  - "N ventas" en lugar de "Mostrando X de Y": ninguna lista del contrato está paginada, así que X
    siempre sería igual a Y.
  - El período viene precargado con los últimos 30 días, pero no se consulta nada hasta pulsar
    Generar.
  - La interfaz no calcula cifras. La única excepción es la diferencia entera de cantidades del
    rótulo "+N vs. anterior", que son dos números que el backend informa por separado.
- **Un diagnóstico equivocado, corregido con el código.** Ante una captura con "ARS 18.000,00" en
  el reporte y "US$ 18.000" en la ficha de la venta, se sospechó que el backend rotulaba mal la
  moneda. La verificación contra `pago.service.ts` —el total del plan tiene que coincidir con
  `Venta.monto` menos la seña, sin conversión— mostró que `Venta.monto` está en la moneda del plan
  y que el reporte es correcto: la inconsistencia está en `VentaVerCard`, que muestra "US$" fijo.

#### Decisión adoptada

- `reportes.mock.js` emite la fila del contrato de 38.3 (`moneda`, `monto` y `fraccionId`, sin
  `montoUSD`), las tarjetas solo con las ventas en USD y el resto en `otrasMonedas`; escrituradas
  y canceladas exigen el estado además de la fecha.
- `VistaVentas.jsx`: filtros con período obligatorio, tres tarjetas comparadas contra el período
  anterior, aviso de otras monedas y tabla de una fila por venta. No consulta hasta Generar y cada
  clic es una consulta.
- Componentes compartidos `FiltrosReporte`, `TarjetaKpi` y `TarjetaTabla`, y `periodo.js` con
  `validarPeriodo` y `MAX_DIAS_PERIODO`.
- `fmtMontoMoneda` en `etiquetas.js` para los montos en la moneda que informa el backend;
  `fmtPrecioUsd` pasa a usarlo sin cambiar lo que ve el inventario.
- `VARIANTE_ESTADO_VENTA` con `violet` para ESCRITURADO.
- Estilo de la pantalla: chips en lugar del `<select>`, breadcrumb y título, variables locales con
  los valores del boceto y fondo condicionado por `:has()`.
- El inventario comparte las clases de la tarjeta de filtros, pero sigue con su propio formulario.

#### Evidencia / archivos relacionados

Verificado:

- Mock: `getCuotasVencidas` y `getInventario` devuelven exactamente lo mismo que antes del cambio
  (comparación del JSON completo); los conteos de las tarjetas coinciden con los que el script
  recalcula sobre las filas, por moneda; la regla del estado se probó sobre copias parcheadas del
  mock, fuera del repositorio.
- Funciones puras en Node: `fmtMontoMoneda`, `fmtPrecioUsd` (los mismos resultados que la
  implementación anterior en 15 casos), `validarPeriodo`, `etiquetaEstadoVenta` y las fechas.
- En Chrome headless: 0 requests al abrir la vista, 1 al pulsar Generar y 2 en el segundo clic;
  tarjetas 6 / 2 / 2 con sus montos; aviso de ARS; 9 filas; `fraccion=12` en el request; período
  inválido sin consultar; el error del endpoint se muestra y no queda el spinner.
- Estilo: valores del boceto medidos con `getComputedStyle`, y el fondo medido en `/`, `/ventas` y
  `/map` para confirmar que no se filtra.
- El inventario sigue filtrando igual y mandando el id de la fracción y el valor del enum.
- `npm run lint` queda en el baseline (113 errores y 50 warnings) y `npm run build` pasa.

No verificado:

- Nada se probó contra el backend real: toda la verificación usó el mock, directamente o servido
  por HTTP desde un servidor local.
- El frontend no tiene infraestructura de tests: los scripts de verificación no se versionaron.

Riesgos y deuda:

- Las tarjetas principales informan solo USD y la tabla trae todas las monedas. Si una vista no
  mostrara `otrasMonedas`, la diferencia se leería como un error.
- El reporte muestra "Escriturada" donde la tabla de Ventas muestra FINALIZADA, que no está en el
  enum y no se puede derivar de la fila.
- El formato "USD 18.000,00" difiere del "US$" de la ficha de la venta, que usa `fmtMonto` de
  `pagoUtils.js`.
- Las cancelaciones pueden estar subcontadas, porque `cancelActivesOnNoDisponible` no setea
  `fechaCancelacion` (ya señalado en AI-020).
- El inventario no usa `FiltrosReporte` —solo comparte sus clases— y su tabla no está dentro de
  `TarjetaTabla`.
- Del boceto quedaron sin hacer la barra apilada por fracción, las cinco tarjetas con puntos, la
  hora del corte y la columna Superficie: el contrato no trae esos datos.

Archivos:

- `frontend/src/components/Reportes/VistaVentas.jsx`
- `frontend/src/components/Reportes/FiltrosReporte.jsx`
- `frontend/src/components/Reportes/TarjetaKpi.jsx`
- `frontend/src/components/Reportes/TarjetaTabla.jsx`
- `frontend/src/components/Reportes/periodo.js`
- `frontend/src/components/Reportes/etiquetas.js`
- `frontend/src/components/Reportes/Insignias.jsx`
- `frontend/src/components/Reportes/VistaInventario.jsx`
- `frontend/src/lib/api/reportes.mock.js`
- `frontend/src/lib/api/reportes.js`
- `frontend/src/lib/fechas.js`
- `frontend/src/pages/Reportes.jsx`
- `frontend/src/pages/Reportes.css`
- Jira CCLF-61 (39.3), CCLF-37 (especificación) y CCLF-54 (38.3, AI-020)
- `AI-DECISIONS.md`

### AI-029 — Editor de lote: el técnico edita solo subestado y superficie y no borra imágenes guardadas

**Fecha:** 2026-11-24
**Área:** Frontend / Lotes
**Herramientas:** Claude Code

#### Problema

QA (#297, caso LOT-27) encontró que el editor de lote (`LoteEditarCard.jsx`) deja al rol TECNICO modificar campos que no son técnicos: Número Partida, Tipo (y, en espacios comunes, Nombre y Capacidad), Estado, Precio, Propietario, Calle, Número, Ocupación e Inquilino, además de la Descripción. `lote.service.ts` (`updatedLote`) filtra para TECNICO a `subestado`, `superficie` y `archivos`: descarta el resto y responde 200, y solo responde 403 si no queda ningún campo permitido ("Como TECNICO, solo puedes modificar los campos: subestado, superficie y archivos (planos)"). La pantalla mostraba cambios que no se guardaban.

Del código se deduce un segundo efecto: para guardar un lote VENDIDO el editor exige una venta asociada, y esa búsqueda usa `GET /api/ventas`, que TECNICO no puede consultar (403, solo ADMINISTRADOR y GESTOR). La venta quedaba siempre en `null` y el chequeo corre con `form.estado` aunque el payload no lleve estado, así que un TECNICO no podía guardar ni el subestado ni la superficie de un lote VENDIDO (error "No se puede establecer el estado VENDIDO sin una venta registrada"). Este efecto no se reprodujo en ejecución: queda como punto de la prueba manual.

La regla aplicable es la de la Guía QA (LOT-27) y el Manual Maestro (§10.2 y §16.4): el TECNICO edita solo campos técnicos y no puede alterar precio ni propietario. El requisito original del Seminario Integrador 2025 es más estricto ("Técnico: solo podrá consultar lotes y espacios comunes y modificar el estado del plano interno del lote"); se sigue la regla vigente del backend.

En una primera versión los campos no editables quedaron con un estilo de solo lectura inconsistente: los inputs se veían grises, pero los desplegables (Tipo, Estado, Calle, Ocupación) y los buscadores de persona (Propietario, Inquilino) se veían blancos aunque estuvieran deshabilitados. El trigger de `NiceSelect` trae `background: #fff` propio, que tapa el gris del contenedor, y `PersonaSearchSelect` dibuja su propio contenedor, que no recibía la clase `is-readonly`.

QA (#297) encontró además un problema con las imágenes en el mismo editor. El TECNICO puede subir imágenes, porque `file.auth.utils.ts` le permite gestionar PLANO e IMAGEN. Pero el uploader también le deja marcar para borrar imágenes ya guardadas, y `DELETE /api/files/:id` (`files.routes.ts`) es solo para ADMINISTRADOR y GESTOR. El editor ignoraba el error de cada borrado (un `catch` por archivo dentro de `Promise.allSettled`), así que el borrado fallaba sin aviso: la imagen desaparecía de la pantalla y volvía al reabrir el lote. Por la misma razón, un error de borrado para Admin o Gestor tampoco se informaba.

#### Prompt / intención

Alinear el editor con la regla del backend actual: Subestado y Superficie editables para TECNICO, el resto de los campos visible pero deshabilitado con un estilo de solo lectura uniforme, y un payload con solo esos dos campos. Solo frontend: sin tocar backend, OpenAPI ni Prisma. ADMINISTRADOR y GESTOR quedan exactamente igual, los planos siguen por su flujo propio (botón "Planos") y no se crea infraestructura de tests.

Para las imágenes: el TECNICO puede subirlas pero no borrarlas. Ocultarle la acción de borrar con un helper explícito de `rbac.ui.js` y, para ADMINISTRADOR y GESTOR, informar un error de borrado en vez de ignorarlo, con un cambio mínimo y sin rediseñar el uploader. La subida de imágenes queda igual para todos los roles que hoy pueden.

#### Propuesta generada por IA

- `lib/auth/rbac.ui.js`: helper `canEditLoteComercial(user)` junto a `canSeeDeuda`, con roles explícitos (ADMINISTRADOR y GESTOR) y `false` para cualquier otro caso, incluido un usuario sin rol.
- `Cards/Lotes/LoteEditarCard.jsx`, cuando `canEditLoteComercial(user)` es falso:
  - Nº Partida, Tipo, Nombre y Capacidad, Estado, Precio, Propietario, Calle, Número, Ocupación, Inquilino y Descripción quedan visibles y deshabilitados, todos con el mismo estilo de solo lectura: fondo gris (`is-readonly`, el que el editor ya usa en la fila "ID") y cursor `not-allowed`, incluidos los desplegables y los buscadores de persona. Subestado y Superficie quedan editables y blancos.
  - `buildPayload` devuelve solo `subestado` y `superficie`.
  - Se omiten las tres validaciones que dependen de campos que ya no se envían: inquilino obligatorio si ocupación es Alquilado, no alquilar un lote NO DISPONIBLE y no pasar a VENDIDO sin venta registrada.
  - No se busca la venta asociada, porque solo alimenta esa última validación y para TECNICO siempre devolvía 403.
  - Para ADMINISTRADOR y GESTOR cada condición nueva se evalúa como verdadera y el comportamiento no cambia.
- Descripción: no estaba entre los campos reportados, pero el backend también la descarta para TECNICO, así que recibe el mismo tratamiento.
- Estilo de solo lectura unificado (`Cards/Base/cards.css` y `Cards/Lotes/PersonaSearchSelect.jsx`): una regla de CSS acotada a `.cclf-card .field-value.is-readonly` hace transparente el trigger de `NiceSelect` (toma el gris del contenedor) y pone cursor `not-allowed` en sus controles deshabilitados; `PersonaSearchSelect` marca su contenedor como `is-readonly is-locked` cuando recibe `disabled` (el editor de lote es hoy el único que se lo pasa). Los campos no se ocultan, solo se deshabilitan. El único campo que sigue sin mostrarse a TECNICO es la deuda, por la regla de AI-022. Los campos bloqueados se ven además "apagados", como los botones deshabilitados de documentos (`.lote-doc-button:disabled`), con la clase `is-locked`: valor en gris claro (`#9ca3af`, el de las opciones deshabilitadas de `NiceSelect`), etiqueta con `opacity: 0.55` y cursor `not-allowed`. La opacidad no se aplica al campo completo para no desvanecer su fondo gris, y la etiqueta se atenúa con `:has()` (Chrome y Edge 105+, Safari 15.4+, Firefox 121+). El estilo no cambia para ADMINISTRADOR y GESTOR, porque sus contenedores no llevan `is-readonly` ni `is-locked`, ni para la fila ID.
- Borrado de imágenes:
  - `lib/auth/rbac.ui.js`: helper `canDeleteArchivo(user)` con los mismos roles que `DELETE /api/files/:id` (ADMINISTRADOR y GESTOR) y `false` para cualquier otro caso. Es un helper aparte de `canEditLoteComercial` porque refleja otra regla del backend, aunque hoy coincidan los roles.
  - `Cards/Lotes/LoteImageUploader.jsx`: prop nueva `canDelete`, `true` por defecto, así que `LoteCrearCard.jsx` no cambia. Con `false` se oculta la papelera de las imágenes ya guardadas. Las imágenes recién elegidas y todavía no subidas conservan la papelera, porque quitarlas no llama al backend y le permite al TECNICO deshacer una subida antes de guardar.
  - `LoteEditarCard.jsx`: pasa `canDelete={canDeleteArchivo(user)}` y revisa el resultado de `Promise.allSettled`. Si algún borrado falla, lo registra en consola y muestra "Se actualizaron datos del lote, pero no se pudieron borrar algunas imágenes", con el mismo formato que el aviso que ya existía para los errores de subida. Se quitó el `try/catch` que lo envolvía, que nunca se ejecutaba porque `allSettled` no rechaza.
- No se modificó el botón "Planos".

#### Validación humana

- Revisión del diff: cambios solo de frontend; la regla se centralizó en el helper `canEditLoteComercial(user)` de `rbac.ui.js` (true solo para ADMINISTRADOR y GESTOR, false por defecto). Admin y Gestor sin cambios.
- `npm run build` OK; lint de los archivos tocados igual que en `main`; `git diff --check` limpio. El frontend no tiene tests automatizados.
- Prueba manual con qa.tecnico, qa.admin y qa.gestor sobre `Lote3-1` y sobre un lote VENDIDO: el técnico solo edita Subestado y Superficie y el cambio se guarda; la Deuda sigue oculta; en el lote VENDIDO el técnico guarda sin el error de venta; Admin y Gestor mantienen el editor completo y el chequeo de venta registrada.
- Ajustes de UX decididos durante la prueba manual: primero se evaluó ocultar los campos no editables, pero se decidió mantenerlos visibles para que el técnico tenga el contexto del lote. Como algunos campos deshabilitados (Calle, Ocupación) se veían igual que los editables, se unificó el estilo de solo lectura (fondo gris, texto y etiqueta atenuados, cursor bloqueado), igual que los botones deshabilitados de documentos, para que el técnico identifique a simple vista qué puede modificar.
- Se aceptaron las decisiones propuestas por la IA: deshabilitar también Descripción (el backend la descarta) y omitir para TECNICO las validaciones y la consulta de venta que dependían de campos que ya no se envían.
- Se verificó en `file.auth.utils.ts` que el TECNICO puede gestionar archivos PLANO e IMAGEN (no BOLETO, ESCRITURA ni OTRO), por lo que la carga de imágenes se mantiene. Los botones Escritura, Boleto y Planos del editor están deshabilitados para todos los roles desde antes (LOT-42, decisión abierta) y no se tocaron.
- Se sumó al mismo cambio el borrado de imágenes: el técnico ya no ve la acción de borrar en las imágenes guardadas, y para Admin y Gestor un error de borrado se informa. Se eligió un helper explícito (`canDeleteArchivo`, false por defecto) en lugar de reutilizar `canEditLoteComercial`, para que cada regla del backend tenga su propio punto de control. El borrado de imágenes no se pudo probar en el entorno QA local: el storage está desactivado a propósito (`.env.qa` con valores de Supabase ficticios), así que subir imágenes responde 500 y las imágenes del seed no tienen URL firmada y el editor no las muestra. En QA solo se comprobó que una imagen nueva se puede quitar antes de guardar. El resto se validó por revisión de código, build y lint, y queda por probar en un entorno con storage.

#### Decisión adoptada

En el editor de lote, el TECNICO solo modifica Subestado y Superficie; el resto de los campos se muestran en solo lectura con un estilo visual atenuado y uniforme, y el payload envía únicamente esos dos campos. Así la UI queda alineada con la regla vigente del backend, la Guía QA (LOT-27), el Manual Maestro (§10.2 y §16.4) y el requisito original ("modificar el estado del plano interno del lote"). ADMINISTRADOR y GESTOR no cambian. El TECNICO puede subir imágenes al lote, pero no borrar las ya guardadas, igual que en el backend. Para Admin y Gestor, un error al borrar una imagen ahora se informa.

#### Resultado

- `npm run build` PASS.
- `npx eslint` sobre `LoteEditarCard.jsx` (6 errores y 1 warning), `PersonaSearchSelect.jsx` (1 hallazgo), `rbac.ui.js` (1 error) y `LoteImageUploader.jsx` (sin hallazgos): mismos hallazgos que en `main`, comparados regla por regla, todos preexistentes; los cambios no agregan ninguno. `git diff --check` limpio.
- El frontend no tiene tests automatizados. Prueba manual de los campos con qa.tecnico, qa.admin y qa.gestor (incluido un lote VENDIDO con qa.tecnico): OK, ver Validación humana.
- Borrado de imágenes: no verificable en el entorno QA local (storage desactivado; ver Validación humana). Validado por revisión de código, build y lint. Falta probarlo en un entorno con storage: con TECNICO, las imágenes guardadas no muestran papelera, una imagen nueva sin guardar sí se puede quitar y la subida funciona; con ADMINISTRADOR y GESTOR, la papelera se ve en todas las imágenes y el borrado sigue funcionando.

#### Evidencia / archivos relacionados

- `frontend/src/lib/auth/rbac.ui.js`
- `frontend/src/components/Cards/Lotes/LoteEditarCard.jsx`
- `frontend/src/components/Cards/Lotes/LoteImageUploader.jsx`
- `frontend/src/components/Cards/Lotes/PersonaSearchSelect.jsx`
- `frontend/src/components/Cards/Base/cards.css`
- `Backend/src/services/lote.service.ts` (`updatedLote`, regla de TECNICO; sin cambios)
- `Backend/src/routes/files.routes.ts` (`DELETE /api/files/:id`, solo ADMINISTRADOR y GESTOR; sin cambios)
- `Backend/src/utils/file.auth.utils.ts` (TECNICO gestiona PLANO e IMAGEN; sin cambios)
- Refs #297 (LOT-27)
- `AI-DECISIONS.md`

### AI-030 — Menú lateral por rol, lista de inmobiliarias tras crear y datos reales en "Mi Cuenta"

**Fecha:** 2026-11-25
**Área:** Frontend / Navegación, Inmobiliarias y Cuenta
**Herramientas:** Claude Code

#### Problema

QA manual (#296, 25/11, base QA local) encontró tres errores de pantalla:

- **Menú lateral:** el TECNICO veía "Prioridades", pero al entrar la ruta lo mandaba a /403. `Sidebar.jsx` mostraba ese módulo siempre (`key === 'prioridades' || …`), aunque el rol no tuviera `PRIORITY_ACCESS`. El TECNICO no tiene ese permiso en `rbac.js`, y el Manual Maestro (§10.2) no le asigna prioridades.
- **Inmobiliarias:** al crear una inmobiliaria como ADMINISTRADOR, el alta se hacía bien en la API, pero la lista no se actualizaba hasta recargar la página. Al editar sí se actualizaba.
- **Mi Cuenta:** el modal del ícono de perfil mostraba para cualquier usuario los datos ficticios de `mockUser` (`lib/data.js`): "María González", un email y un teléfono de ejemplo, "Miembro desde 2023-01-15" y una "Actividad reciente" de 2024. Las pestañas "Mis Reservas" (dos reservas inventadas) y "Configuraciones" (tres tarjetas de texto fijo, sin ninguna acción) también eran de ejemplo. El avatar apuntaba a `/placeholder.svg`, que no existe en el frontend, así que se veía como imagen rota.

#### Prompt / intención

Corregir los tres errores con cambios mínimos y solo de frontend, sin tocar backend, OpenAPI ni Prisma y sin rediseñar las pantallas:

- Que el menú muestre solo las secciones a las que el rol puede entrar, alineado con las rutas protegidas de `App.jsx`, y verificar que ningún otro rol vea una sección que le dé 403.
- Que una inmobiliaria recién creada aparezca en la lista sin recargar.
- Que "Mi Cuenta" muestre los datos reales de la sesión (`useAuth` / `lf_user`) y oculte lo que no tenga fuente real, sin inventar datos.

#### Propuesta generada por IA

- **Menú lateral** (`components/sidebar/Sidebar.jsx`): se quita la excepción de "Prioridades" y el menú muestra solo los módulos que devuelve `visibleModulesForUser(user)`. Ese mapa (`MODULES` de `rbac.ui.js`) usa el mismo permiso que la ruta de cada módulo en `App.jsx` (Prioridades, Reservas, Ventas, Inmobiliarias, Personas y Reportes). Las pastillas del header (`ModulePills.jsx`) ya filtraban por permiso. Con el cambio, el TECNICO ve solo Personas; INMOBILIARIA, GESTOR y ADMINISTRADOR ven lo mismo que antes.
- **Inmobiliarias:**
  - `pages/Inmobiliarias.jsx`: `handleCreated` agrega a la lista la inmobiliaria que devuelve `InmobiliariaCrearCard` (sin duplicarla si ya está), igual que `handleSave` al editar.
  - `lib/api/inmobiliarias.js`: `apiCreate` no desenvolvía la respuesta. El backend responde `{ data: { inmobiliaria, message } }` y la función le pasaba a `fromApi` el envoltorio, así que el objeto creado llegaba sin `id` y `handleCreated` no lo agregaba. Se desenvuelve con `data?.data?.inmobiliaria ?? data?.data ?? data`, igual que `apiGetById` y `apiUpdate`. Se prefirió esta corrección a volver a pedir la lista a la API: corrige la causa en una línea, sigue el patrón de las funciones vecinas y no agrega una llamada. `createInmobiliaria` solo se usa en `InmobiliariaCrearCard`.
- **Mi Cuenta:**
  - `components/Layout.jsx` le pasa al modal el usuario de `useAuth()` en lugar de `mockUser`.
  - `components/User.jsx`, en la pestaña "Mi Perfil", muestra el nombre de usuario, el rol en texto legible, el nombre de la inmobiliaria (solo para INMOBILIARIA), el email y "Miembro desde" con la fecha de alta en formato es-AR (si no hay fecha, la línea se oculta). Son los campos que ya trae el login del backend (`username`, `role`, `email`, `createdAt`, `inmobiliariaNombre`).
  - Se ocultan el teléfono, la "Actividad reciente" y las pestañas "Mis Reservas" y "Configuraciones". Un estado vacío en "Mis Reservas" habría sido engañoso para una inmobiliaria que sí tiene reservas, que ya se ven en el módulo Reservas.
  - El avatar roto se reemplaza por el ícono `bi-person-circle` de bootstrap-icons, que ya está cargado.
  - Se elimina `mockUser` de `lib/data.js`: `Layout.jsx` era su único uso.

#### Validación humana

- Hallazgos detectados en QA manual el 25/11 sobre la base QA local, con las cuentas qa.admin, qa.gestor, qa.inmo.a y qa.tecnico.
- Revisión del diff: cambios solo de frontend, sin backend, OpenAPI ni Prisma.
- `npm run build` OK; lint de los archivos tocados igual que en `main`; `git diff --check` limpio. El frontend no tiene tests automatizados.
- Menú lateral: el técnico ya no ve "Prioridades" (antes lo veía y la ruta lo mandaba a /403); la inmobiliaria, el gestor y el administrador ven los mismos módulos que antes.
- Inmobiliarias: la primera corrección propuesta por la IA no funcionó en la prueba manual (la lista seguía sin actualizarse). Con la pista de que la API devuelve `idInmobiliaria` y envuelve la respuesta, se encontró la causa real en `apiCreate`, que no desenvolvía `data.inmobiliaria` como sí lo hacen `apiGetById` y `apiUpdate`. Tras la corrección, una inmobiliaria creada como administrador aparece en la lista sin recargar.
- Mi Cuenta: se verificó con las cuatro cuentas que muestra el usuario, rol, email y fecha de alta reales, y para INMOBILIARIA también el nombre de su inmobiliaria. Ya no aparecen los datos ficticios (María González, teléfono y actividad reciente de ejemplo) ni la imagen de avatar rota.
- Se descartó implementar una "Actividad reciente" real: requiere registrar las acciones de cada usuario en el backend (tabla, servicios y endpoint nuevos), lo que no corresponde durante el freeze pre-Cloud. Queda como mejora para después de la entrega.
- Se corrigió además el nivel de los encabezados de AI-021, AI-022 y AI-029, observado en la review del PR anterior.

#### Decisión adoptada

El menú lateral muestra solo los módulos a los que el rol puede entrar, con el mismo permiso que su ruta. Al crear una inmobiliaria, la lista se actualiza sin recargar. "Mi Cuenta" muestra únicamente los datos reales de la sesión del usuario (usuario, rol, inmobiliaria, email y fecha de alta) y se ocultan las secciones sin fuente real (teléfono, actividad reciente, "Mis Reservas" y "Configuraciones").

#### Resultado

- `npm run build` PASS.
- `npx eslint` sobre `Sidebar.jsx` (1 warning), `Inmobiliarias.jsx` (4 errores y 1 warning), `Layout.jsx` (3 errores), `User.jsx`, `data.js` e `inmobiliarias.js` (sin hallazgos): mismos hallazgos que en `main`, comparados regla por regla, todos preexistentes; los cambios no agregan ninguno. `git diff --check` limpio.
- El frontend no tiene tests automatizados; la verificación por rol es manual (ver Validación humana).

#### Evidencia / archivos relacionados

- `frontend/src/components/sidebar/Sidebar.jsx`
- `frontend/src/pages/Inmobiliarias.jsx`
- `frontend/src/lib/api/inmobiliarias.js`
- `frontend/src/components/Layout.jsx`
- `frontend/src/components/User.jsx`
- `frontend/src/lib/data.js`
- `frontend/src/lib/auth/rbac.js` y `frontend/src/lib/auth/rbac.ui.js` (permisos por rol y `MODULES`; sin cambios)
- `frontend/src/App.jsx` (rutas protegidas con `RequireRole`; sin cambios)
- `Backend/src/services/inmobiliaria.service.ts` (`createInmobiliaria` responde `{ inmobiliaria, message }`; sin cambios)
- `Backend/src/services/auth.service.ts` (datos del usuario que devuelve el login; sin cambios)
- Refs #296
- `AI-DECISIONS.md`

### AI-031 — Vista de cuotas vencidas (frontend) con saldo, antigüedad de la deuda y tabla

**Fecha:** 2026-11-25  
**Área:** Frontend / Reportes / Cobranzas  
**Herramientas:** Claude Code

#### Problema

La subtarea 39.4 (CCLF-62) pedía la vista "Cuotas vencidas" de la pestaña Cobranzas. Hasta ahora
era un marcador de posición: la pantalla de Reportes (39.1) la resolvía con `ConteoFilas`, que
pedía el reporte con la moneda fija en USD y mostraba solo la cantidad de filas.

El endpoint `GET /api/reportes/cuotas-vencidas` ya estaba en main con el contrato de CCLF-37 V4.
Recibe `moneda` (obligatoria, ARS o USD) y `fraccion` (opcional, el id) y responde `corte`,
`moneda`, `saldoVencido`, `cuotas`, `ventas`, `tramos` (siempre los tres, en el orden "1-30",
"31-60" y "+60") y `filas`, que no trae `fraccionId`, no está paginada y viene ordenada por
`diasAtraso` descendente y, a igual atraso, por `cuotaId`.

La moneda de una cuota es la de su plan de pago (`PlanPago.moneda`). El backend filtra por esa
moneda y no convierte: ARS y USD nunca se suman. La moneda de la venta es la de su plan de pago: `Venta.monto` está en esa moneda, y el alta del plan exige que su total sea el monto menos la seña, sin conversión. El "US$" fijo que muestran `VentaVerCard` y otras tarjetas de venta es un defecto de la interfaz, ya señalado en la revisión de #353.

El mockup (`Main.dc.html`) muestra "Mostrando 6 de 11", como si la lista estuviera recortada, pero
el backend devuelve todas las filas. De ahí salen, en cambio, los textos y los colores de la
antigüedad de la deuda: "1 a 30 días" (#ebb648), "31 a 60 días" (#d9822b) y "Más de 60 días"
(#a8321e).

#### Prompt / intención

Construir la vista en tres etapas chicas, con revisión humana entre una y otra:

1. Lectura del repositorio y del contrato, sin escribir nada.
2. Solo `etiquetas.js`, con los helpers de formato.
3. La vista, la insignia, el cableado en `Reportes.jsx` y el CSS.

Una cuarta etapa para esta entrada.

Reglas fijas de las cuatro: la interfaz no recalcula las cifras del backend; las fechas se
formatean solo con `fmtFechaCalendario`; el `enlace` de cada fila se usa tal cual viene; todo se
formatea con la moneda de la respuesta y no con la del borrador de filtros; no se tocan backend,
OpenAPI ni Prisma; y Claude Code no hace `git add`, `commit` ni `push`.

#### Propuesta generada por IA

- **`etiquetas.js`:** `ETIQUETA_TRAMO`, `etiquetaTramo`, `plural`, `etiquetaDiasAtraso`,
  `etiquetaCuotaDePlan`, `CLASE_TRAMO` y `sufijoTramo`, más el helper privado `sinDato`. Los dos
  mapas se consultan con `Object.hasOwn`, para que una clave del prototipo como "toString" no se
  cuele como etiqueta ni como sufijo de clase. Solo inserciones.
- **`VistaCuotasVencidas.jsx` (nuevo):** `SelectorMoneda`, local al archivo, como `radiogroup` con
  roving tabindex y navegación por flechas; `TarjetaAntiguedad` con una barra de tres segmentos
  cuyo ancho es un `flex-grow` proporcional al saldo del tramo, que es escala de dibujo y no una
  cifra informada, y donde un tramo en cero no dibuja segmento pero sí figura en la leyenda;
  tarjeta oscura "Saldo vencido" con la leyenda "N cuotas en M ventas"; y la tabla, con la columna
  "Saldo (incluye recargos)" y la acción "Ver pagos".
- **`Insignias.jsx`:** `InsigniaTramo`, con clases propias `reporte-insignia--tramo-*`, porque
  `.tl-badge` fuerza mayúsculas y su variante `warn` es ilegible.
- **`Reportes.jsx`:** monta la vista y elimina `ConteoFilas` y los imports que quedan sin uso.
  **`Reportes.css`:** clases nuevas con prefijo `reporte-`.

#### Validación humana

- La etapa de lectura verificó el contrato contra el servicio ya mergeado. El mockup
  (`Main.dc.html`) no está en el repositorio y Claude Code no pudo leerlo; los textos de los
  tramos se confrontaron contra el mockup desde el chat de planificación y coincidieron
  exactamente.
- **Contradicción en el prompt.** Pedía a la vez mostrar "—" para un lote sin número y reutilizar
  el helper de lote. Claude Code avisó de que son incompatibles, porque `etiquetaLote` devuelve
  "Sin número" a propósito, y eligió el helper, de modo que las tres vistas de Reportes digan lo
  mismo. Se aceptó.
- Se descartó replicar el "Mostrando 6 de 11" del mockup. El encabezado de la tabla dice "N
  cuotas, de mayor a menor atraso", porque el backend no pagina.
- **Contraste de la insignia del tramo medio.** El color del texto no estaba fijado. Con blanco
  sobre #d9822b el contraste es 2,93:1 y no pasa, así que se ajustó el color del texto, no el del
  fondo, a #1f2a24, que da 5,07:1. Los cuatro estados de la insignia superan 4,5:1.
- Claude Code limpió en `Reportes.jsx` más de lo que listaba el prompt: `useEffect`, `useState`,
  `Alert`, el import de `getInventario` y la propiedad `cargar`. Se revisó el diff completo y se
  aceptó, porque inventario y ventas ya tienen su vista propia y nadie llamaba a `cargar`.
- Se revisaron los informes de cada etapa antes de habilitar la siguiente. Los commits los hace la
  persona.

#### Decisión adoptada

La vista de cuotas vencidas queda como tercera vista de Reportes, para ADMINISTRADOR y GESTOR, con
la moneda como filtro obligatorio que no convierte, la antigüedad de la deuda por tramos y la tabla
completa. El saldo incluye los recargos sin desglosar y así se rotula.

#### Resultado

Contra el mock (`VITE_REPORTES_MOCK=true`):

- 0 requests al abrir la pestaña y 1 por cada "Generar".
- USD 17.026,65 en 15 cuotas y 7 ventas; ARS 4.557.200,00 en 12 cuotas y 3 ventas. La pantalla
  coincide con la salida del mock celda por celda.
- `fraccion` viaja como id; un tramo en cero no dibuja segmento pero conserva su línea en la
  leyenda; con `loteNumero` en null la fila dice "Sin número"; "Ver pagos" navega al `enlace` de la
  fila; el radiogroup se opera con el teclado; la consola queda sin errores.

Contra el backend real el 25/11/2026, con corte del 25/11/2026 y ventas de QA:

- USD 213.833,34 en 6 cuotas y 2 ventas, todas en "Más de 60 días".
- ARS 130.842,66 en 11 cuotas y 3 ventas: 1 en "1 a 30 días", 1 en "31 a 60 días" y 9 en "Más de 60
  días".
- En los dos casos la suma de las filas coincide con el saldo vencido, y la de los tramos con el
  total. La request fue `GET /api/reportes/cuotas-vencidas?moneda=ARS`, con 200.

`npm run build` pasa y `npx eslint src` queda en 163 problemas (113 errores y 50 warnings), igual
que la base, sin hallazgos nuevos en los archivos tocados. El frontend no tiene tests
automatizados: la verificación es manual.

Pendientes conocidos, que esta tarea no resuelve:

- A 768 px la pantalla de Reportes completa desborda en horizontal, y ya lo hacía antes de esta
  tarea. Viene del `.container` de Bootstrap de `Reportes.jsx` y afecta a las tres pestañas; cuotas
  vencidas es la que menos se pasa.
- El estado vacío (`cuotas: 0`) no se pudo verificar: ningún dato del mock ni de QA lo produce.
- El filtro por fracción no se probó contra la API real en esta corrida.

#### Evidencia / archivos relacionados

- `frontend/src/components/Reportes/VistaCuotasVencidas.jsx`
- `frontend/src/components/Reportes/Insignias.jsx`
- `frontend/src/components/Reportes/etiquetas.js`
- `frontend/src/pages/Reportes.jsx`
- `frontend/src/pages/Reportes.css`
- `Backend/src/services/reporte.service.ts` (`whereCuotasVencidas`; sin cambios)
- Tarea 39.4 del refinamiento de Reportes + IA (CCLF-38/39/40) y especificación CCLF-37 V4;
  AI-025 (reporte de cuotas vencidas) y AI-026 (exportación a Excel).
- Mockup interactivo `Main.dc.html` (boceto de Agos; solo disposición)
- `AI-DECISIONS.md`

### AI-032 — Permisos del frontend alineados con el backend (matriz RBAC)

**Fecha:** 2026-11-25
**Área:** Frontend / Permisos por rol (Reservas, Lotes, Prioridades y Personas)
**Herramientas:** Claude Code

#### Problema

La matriz RBAC (`docs/architecture/matriz-rbac.md`) comparó lo que acepta el backend con lo que muestra el frontend a cada rol y encontró diferencias. El equipo decidió corregir cinco en el frontend:

- **D1:** INMOBILIARIA veía "Editar Reserva", pero `PUT /reservas/:id` acepta solo ADMINISTRADOR y GESTOR: al guardar, la API respondía 403.
- **D3:** GESTOR veía "Eliminar Lote", pero `DELETE /lotes/:id` acepta solo ADMINISTRADOR.
- **D4:** `POST /lotes` acepta ADMINISTRADOR y GESTOR, pero "+ Agregar Lote" aparecía solo si el rol contenía "admin" (`TablaLotes.jsx`): GESTOR no lo veía.
- **D5:** eliminar y reactivar prioridad los acepta el backend para ADMINISTRADOR, GESTOR e INMOBILIARIA, pero el frontend solo los mostraba a ADMINISTRADOR (`PRIORITY_DELETE`). Decisión del equipo: los ven ADMINISTRADOR y GESTOR; INMOBILIARIA no.
- **D6:** el detalle de persona llamaba a `GET /personas/:id` también para INMOBILIARIA, pero esa ruta acepta solo ADMINISTRADOR, GESTOR y TECNICO. La API respondía 403, el error se registraba con `console.error` y el detalle se mostraba con los datos de la fila de la lista (`PersonaVerCard.jsx`).

#### Prompt / intención

Implementar las cinco decisiones (D1, D3, D4, D5 y D6) con cambios mínimos y solo de frontend, sin tocar backend, OpenAPI ni Prisma. Revisar dónde se usa cada permiso de `rbac.js` antes de quitarlo o agregarlo, para no cambiar otra pantalla sin querer.

#### Propuesta generada por IA

- **Permisos por rol** (`lib/auth/rbac.js`):
  - INMOBILIARIA pierde `RES_EDIT` (D1).
  - GESTOR pierde `LOT_DELETE` (D3) y gana `PRIORITY_DELETE` (D5).
  - Se actualizan los comentarios de esos roles.
- **Acciones del tablero** (`lib/auth/rbac.ui.js`): nueva acción `crearLote` con `LOT_CREATE` (D4). Se corrige el comentario de `eliminarLote` a "Solo Admin".
- **"+ Agregar Lote"** (`components/Table/TablaLotes/TablaLotes.jsx`): el botón usa `can('crear')`, que llama a `canDashboardAction(user, 'crearLote')`, en lugar de `role.includes('admin')` (D4). `LoteCrearCard` no tiene condiciones por rol y el backend acepta a GESTOR en lo que llama (`GET /fracciones` y la subida de imágenes).
- **"Editar Reserva" en el detalle** (D1): la IA encontró que el botón aparecía también en el detalle de la reserva (`ReservaVerCard.jsx`), sin depender de ningún permiso. Si solo se quitaba `RES_EDIT`, INMOBILIARIA lo seguía viendo:
  - En Reservas, donde abría el editor y al guardar la API respondía 403.
  - En el tablero, desde un lote reservado, donde redirigía a `/reservas`.

  Se propuso:
  - Que el botón del detalle se muestre solo si se le pasa `onEdit`.
  - Que `pages/Reservas.jsx` y `pages/Dashboard.jsx` le pasen `onEdit` solo con `RES_EDIT`.

  `PersonaVerCard` y `LoteSidePanel` ya lo ocultaban con `fromSidePanel`.
- **Detalle de persona para INMOBILIARIA** (`components/Cards/Personas/PersonaVerCard.jsx`, D6): el detalle no llama a `GET /personas/:id` y usa solo los datos de la lista (la fila recibida o, si llega solo el id, la búsqueda en `personas`). Ya no hay 403 ni `console.error`. ADMINISTRADOR, GESTOR y TECNICO siguen pidiendo el detalle a la API. Los demás usos de `getPersona` (editar, desactivar, reactivar y borrado definitivo) son acciones de ADMINISTRADOR y GESTOR, a las que INMOBILIARIA no llega.
- **Usos de cada permiso** (revisados antes del cambio):
  - `RES_EDIT`: solo Editar Reserva (`TablaReservas.jsx`, `Reservas.jsx`).
  - `LOT_DELETE`: solo Eliminar Lote (`TablaLotes.jsx`).
  - `LOT_CREATE`: no se usaba en ningún lado.
  - `PRIORITY_DELETE`: solo Eliminar y Reactivar Prioridad (`TablaPrioridades.jsx`).
- Las ramas de INMOBILIARIA en `ReservaEditarCard.jsx` quedan sin uso, pero no se tocan para que el cambio sea mínimo.

#### Validación humana

- Las decisiones D1, D3, D4, D5 y D6 las tomó el equipo a partir de la matriz RBAC (`docs/architecture/matriz-rbac.md`), mediante una encuesta en el grupo.
- Revisión del diff: cambios solo de frontend, sin backend, OpenAPI ni Prisma. Antes de aplicar se revisó dónde se usa cada permiso, para no cambiar otras pantallas sin querer.
- Se aceptó el ajuste propuesto por la IA para D1: el botón "Editar Reserva" también aparecía dentro del detalle de la reserva y en el tablero, sin depender de ningún permiso; ahora solo se muestra con `RES_EDIT`.
- `npm run build` OK; lint de los archivos tocados igual que en `main`; `git diff --check` limpio.
- Prueba manual en la base QA con qa.admin, qa.gestor y qa.inmo.a: la inmobiliaria ya no ve "Editar Reserva" (ni en la tabla ni en el detalle) ni eliminar prioridad; el gestor ve "+ Agregar Lote" y eliminar prioridad, y ya no ve "Eliminar Lote"; el administrador no cambia. La inmobiliaria sigue creando reservas, viendo ofertas y editando sus prioridades.
- D6: prueba manual con qa.inmo.a: el detalle de persona se muestra completo con los datos de la lista, sin pedido a GET /personas/:id ni errores en la consola; con qa.admin el pedido sigue respondiendo 200.

#### Decisión adoptada

El frontend muestra cada acción solo a los roles que el backend acepta: INMOBILIARIA no edita reservas, GESTOR crea lotes pero no los elimina, ADMINISTRADOR y GESTOR eliminan y reactivan prioridades, y para INMOBILIARIA el detalle de persona usa los datos de la lista. Las demás diferencias de la matriz se resuelven manteniendo el comportamiento actual del frontend, como figura en matriz-rbac.md.

#### Resultado

- `npm run build` PASS.
- `npx eslint` sobre `rbac.js`, `rbac.ui.js`, `ReservaVerCard.jsx`, `Reservas.jsx`, `Dashboard.jsx`, `TablaLotes.jsx` y `PersonaVerCard.jsx`: mismos hallazgos que en `main`, comparados regla por regla, todos preexistentes. Los cambios no agregan ninguno. `git diff --check` limpio.
- El frontend no tiene tests automatizados. La verificación por rol es manual, con qa.admin, qa.gestor y qa.inmo.a.

#### Evidencia / archivos relacionados

- `frontend/src/lib/auth/rbac.js`
- `frontend/src/lib/auth/rbac.ui.js`
- `frontend/src/components/Table/TablaLotes/TablaLotes.jsx`
- `frontend/src/components/Cards/Reservas/ReservaVerCard.jsx`
- `frontend/src/pages/Reservas.jsx`
- `frontend/src/pages/Dashboard.jsx`
- `frontend/src/components/Cards/Personas/PersonaVerCard.jsx`
- `frontend/src/components/Table/TablaReservas/TablaReservas.jsx` y `frontend/src/components/Table/TablaPrioridades/TablaPrioridades.jsx` (usan los permisos; sin cambios)
- `Backend/src/routes/reserva.routes.ts`, `lote.routes.ts`, `prioridad.routes.ts` y `persona.routes.ts` (roles que acepta el backend; sin cambios)
- `docs/architecture/matriz-rbac.md` (casos D1, D3, D4, D5 y D6; decisión de cada diferencia)
- `docs/qa/resultados/matriz-rbac.csv` (filas actualizadas al nuevo estado del frontend)
- `docs/architecture/backend.md` (regla de reservas coherente con D2)
- Closes #360
- `AI-DECISIONS.md`

### AI-033 — Contrato OpenAPI del módulo Reportes y código de error AI_UNAVAILABLE

**Fecha:** 2026-11-25
**Área:** Docs / OpenAPI (Reportes)
**Herramientas:** Claude Code

#### Problema

Las 6 operaciones de `/api/reportes` ya estaban en `documentacionApi.yaml` (CCLF-52 a CCLF-56) y el test de paridad pasaba, pero el contrato estaba incompleto para quien consume la API:

- Sin ejemplos de respuesta.
- Parámetros sin descripción, límites ni ejemplos, repetidos en cada operación.
- Errores 400 genéricos, con ejemplos de otros módulos.
- Sin el código `AI_UNAVAILABLE` que pide la especificación CCLF-37 (V4).

#### Prompt / intención

Completar el contrato de las 6 operaciones siguiendo el estilo del YAML, con los nombres de campo exactos del backend, y agregar `AI_UNAVAILABLE` al contrato de errores. Sin tocar código de negocio. Si el código y la especificación V4 no coinciden, documentar lo que hace el código y anotar la diferencia.

#### Propuesta generada por IA

- **Parámetros reutilizables** en `components/parameters` (`ReporteFraccion`, `ReporteEstadoLote`, `ReporteSubestadoLote`, `ReporteDesde`, `ReporteHasta`, `ReporteMoneda`), cada uno compartido por el reporte JSON y su exportación. Incluyen formato `YYYY-MM-DD`, `desde` <= `hasta`, máximo de 366 días y enums.
- **Ejemplos 200** para los 3 reportes JSON, con datos ficticios coherentes entre sí (totales que cuadran con las filas, orden real del backend, ARS en `otrasMonedas` y nunca sumado a las tarjetas en USD). Para las 3 exportaciones, ejemplos del header `Content-Disposition` con el nombre real de cada archivo.
- **Errores 400 por reporte** (`ReporteInventarioBadRequest`, `ReporteVentasBadRequest`, `ReporteCuotasVencidasBadRequest`), con los mensajes reales que devuelve la validación Zod.
- **`AI_UNAVAILABLE`** en el enum `ErrorCode`, con descripción, y un ejemplo de body en `components/examples/AiUnavailable` con el formato de error común. No se agregó a ninguna operación: ninguna de las 6 usa IA y el resumen con IA (`POST /reportes/resumen`) no está implementado. Una respuesta en `components/responses` sin uso habría hecho fallar el test de componentes huérfanos.
- **Método para verificar:** los ejemplos se armaron a partir de respuestas reales, capturadas con los fakes de test. Se validaron contra los schemas con el mismo validador estricto de los tests de contrato, y los 400 se compararon con la respuesta real de cada URL. Los tests temporales usados para eso se borraron.

#### Validación humana

- Status HTTP de `AI_UNAVAILABLE`: la especificación V4 (vigente) dice 502 y el pedido de la tarea 38.7 decía 503. Se adopta 502, que es el contrato vigente. El YAML todavía no lo fija: se documenta junto con `POST /reportes/resumen` (40.3). El frontend decide por `code`, no por el status. Decisión tomada en la revisión cruzada, a confirmar por la autora.
- Revisión del diff del YAML: hecha en la PR por Agus (revisión cruzada). Se verificaron a mano los ejemplos contra las reglas de cálculo (totales, tramos, orden, ARS fuera de las tarjetas USD) y los campos nulos del schema.

#### Decisión adoptada

El contrato documenta lo que hace el código hoy: 6 operaciones, sin el resumen con IA. `AI_UNAVAILABLE` queda reservado en el contrato común de errores, sin status ni operación hasta que se implemente el resumen.

#### Resultado

- Test de paridad y tests de contrato de la OpenAPI: 108/108 PASS, igual que en `main`.
- Suite unitaria del backend: 97 suites, 3491 tests PASS.
- `swagger-cli validate`: los mismos errores que en `main`, todos preexistentes y ajenos a Reportes; ninguno nuevo. `git diff --check` limpio.

#### Evidencia / archivos relacionados

- `Backend/documents/documentacionApi.yaml`
- `Backend/src/routes/reportes.routes.ts`, `Backend/src/validations/reporte.validation.ts` y `Backend/src/services/reporte.service.ts` (fuente de verdad; sin cambios)
- `Backend/tests/unit/openapi/` (paridad y contrato; sin cambios)
- Especificación y contratos de Reportes + IA (CCLF-37), V4
- `AI-DECISIONS.md`

### AI-034 — Reservas del cliente para la inmobiliaria en el detalle de persona

**Fecha:** 2026-11-25
**Área:** Backend y Frontend / Personas / Autorización por tenant
**Herramientas:** Claude Code

#### Problema

QA (#298) encontró que INMOBILIARIA, en Personas → "Ver persona" de un cliente suyo (en la base QA, ClienteA QA), veía "Reservas (8)" y, al abrir la sección, "Sin reservas":

- La cantidad salía de `_count`, que en el listado (`GET /personas`, view `MIS_CLIENTES`) contaba las reservas y las ventas del cliente con **todas** las inmobiliarias: un dato de actividad ajena.
- La lista llegaba vacía porque el listado de INMOBILIARIA no incluía la relación `Reserva` (`toPersona` devolvía `reservas: []`). Desde D6 (AI-032), el detalle de INMOBILIARIA usa los datos de la lista y no llama a `GET /personas/:id`.
- Para ADMINISTRADOR, `GET /personas/:id` devolvía las 8 reservas.

Decisión del equipo: INMOBILIARIA ve en el detalle de su cliente solo las reservas que el cliente hizo con su inmobiliaria, con la cantidad correcta. ADMINISTRADOR, GESTOR y TECNICO no cambian.

Bug QA 17: en el mismo detalle, INMOBILIARIA veía las secciones Propietario e Inquilino (lotes propios y alquilados) siempre en 0, porque "Mis clientes" no incluye propietarios ni inquilinos. Decisión del equipo: ocultarlas para INMOBILIARIA en el frontend. La sección Reservas se mantiene (Ventas ya no se mostraba, porque INMOBILIARIA no tiene `SALE_VIEW`), y ADMINISTRADOR, GESTOR y TECNICO no cambian.

#### Prompt / intención

Corregir el listado de personas para INMOBILIARIA con un cambio mínimo en el backend:
- Incluir las reservas del cliente filtradas por la inmobiliaria del usuario.
- Contar solo las reservas y ventas de esa inmobiliaria.

No cambiar la respuesta para los otros roles ni el contrato OpenAPI. Agregar un test de regresión.

Para el bug QA 17, con un cambio solo de frontend: no dibujar Propietario ni Inquilino en el detalle de persona para INMOBILIARIA, usando el chequeo de rol que ya tiene `PersonaVerCard.jsx`.

#### Propuesta generada por IA

- **Backend** (`Backend/src/services/persona.service.ts`, `getAllPersonas`, rama de INMOBILIARIA):
  - `_count.Reserva` y `_count.Venta` cuentan solo las de `inmobiliariaId` del usuario.
  - El listado incluye `Reserva` filtrada por la misma inmobiliaria, con el formato del detalle (`id`, `numero`, `createdAt`, `loteId`; las 10 más recientes).
  - Las cantidades de lotes propios y alquileres no cambian. Las ramas de ADMINISTRADOR, GESTOR y TECNICO no se tocan.
  - También se filtra la cantidad de ventas porque se expone y es el mismo dato ajeno, aunque INMOBILIARIA no tiene acceso al módulo Ventas.
- **OpenAPI:** sin cambios. El schema `Persona` no declara `_count` ni `reservas`, y la respuesta ya traía las dos claves; solo cambia su contenido para INMOBILIARIA. Se mantienen las 84 operaciones más `/health` y la paridad.
- **Frontend, reservas (bug QA 16):** sin cambios de código. `lib/api/personas.js` ya pasa `_count` y `reservas` como llegan, y `PersonaVerCard.jsx` usa `_count.Reserva` para la cantidad y `reservas` para la lista. "Ver Reserva" llama a `GET /reservas/:id`, que acepta las reservas propias de INMOBILIARIA.
- **Frontend, Propietario e Inquilino (bug QA 17):** en `PersonaVerCard.jsx`, `accordionsConfig` arma las cuatro secciones de "Asociaciones" y, si `isInmobiliaria` (el chequeo que ya usa el componente), quita Propietario e Inquilino, que no se dibujan. De lo que queda, Ventas tampoco se dibuja, porque `AssociationAccordion` no muestra una sección sin permiso e INMOBILIARIA no tiene `SALE_VIEW`. En pantalla, INMOBILIARIA ve solo Reservas. ADMINISTRADOR, GESTOR y TECNICO siguen viendo las cuatro. La columna opcional "Lotes" de la tabla de personas no se toca, porque no aparece para INMOBILIARIA.
- **Test** (`Backend/tests/unit/services/persona.reservas-inmobiliaria.test.ts`, Prisma mockeado):
  - INMOBILIARIA A filtra la lista y el conteo de reservas y ventas por su inmobiliaria.
  - INMOBILIARIA B usa su propio id.
  - La respuesta trae esas reservas con su cantidad.
  - La consulta de ADMINISTRADOR no cambia.

  El test verifica la consulta que recibe Prisma; el filtrado en la base lo hace Prisma. Se descartó un test de integración contra PostgreSQL para esta entrega.
- **Docs** (`docs/architecture/matriz-rbac.md` y su CSV):
  - Fila "Asociaciones en el detalle de persona" en "Campos visibles por rol" (INMOBILIARIA ve los datos de la persona y Reservas con su inmobiliaria, sin Propietario, Inquilino ni Ventas), fila "Ver persona" actualizada y referencias de línea corregidas.
  - Columna "Decisión" de D2, D7 y D8: "Ninguna: se mantiene el frontend; el backend conserva el permiso" (D2 y D7) y "Ninguna: fuera del alcance de esta entrega (funcionalidad nueva)" (D8). D7 se cierra después en la AI-036.
  - Listado de fracciones: "Alta de lote" corregido a ADMIN y GESTOR, alineado con D4.

#### Validación humana

Se probó en el entorno QA local. Con qa.inmo.a, el detalle de ClienteA muestra solo la sección Reservas; Reservas indica 7 y lista las reservas hechas con su inmobiliaria, coincidiendo con el listado. Ya no aparecen Propietario ni Inquilino. Con qa.admin, la misma persona muestra las cuatro secciones con los totales de todas las inmobiliarias, sin cambios. Se verificó que el test unitario nuevo falla sin el filtro por inmobiliaria y pasa con el cambio. Lint sin problemas nuevos, build, typecheck y tests del backend en verde.

#### Decisión adoptada

Se mantiene el filtro en el backend: para INMOBILIARIA, el detalle de una persona trae solo las reservas que esa persona hizo con su inmobiliaria, con un contador coherente con el listado (bug QA 16); el mismo filtro se aplica al conteo de ventas. ADMINISTRADOR y GESTOR siguen viendo todas. Además, el equipo decidió ocultar en el frontend las secciones Propietario e Inquilino para INMOBILIARIA (bug QA 17): "Mis clientes" no incluye propietarios ni inquilinos, por lo que esas secciones siempre aparecían en 0 y no aportaban información. En pantalla, la inmobiliaria ve solo la sección Reservas; Ventas no se muestra porque no tiene permiso para ver ventas.

#### Resultado

- Backend: `npm run typecheck` OK, `npm test` PASS (98 suites, 3496 tests, incluida la paridad OpenAPI) y `npm run build` OK.
- El test nuevo falla con el `persona.service.ts` anterior (3 de 5 casos: los que verifican la consulta de INMOBILIARIA) y pasa con el cambio.
- Frontend: `npm run build` OK. `npm run lint`: el único archivo tocado (`PersonaVerCard.jsx`) tiene los mismos hallazgos que en `main`, comparados regla por regla.
- `git diff --check` limpio. El CSV de la matriz conserva 83 filas y 10 columnas.

#### Evidencia / archivos relacionados

- `Backend/src/services/persona.service.ts` (`getAllPersonas`, rama de INMOBILIARIA)
- `Backend/tests/unit/services/persona.reservas-inmobiliaria.test.ts`
- `Backend/documents/documentacionApi.yaml` (schema `Persona`; sin cambios)
- `frontend/src/components/Cards/Personas/PersonaVerCard.jsx` (secciones de "Asociaciones" por rol, bug QA 17)
- `frontend/src/lib/api/personas.js` (pasa `_count` y `reservas`; sin cambios)
- `docs/architecture/matriz-rbac.md` y `docs/qa/resultados/matriz-rbac.csv`
- Refs #298
- `AI-DECISIONS.md`

### AI-035 — Estados de pantalla y exportación a Excel en los tres reportes (frontend)

**Fecha:** 2026-11-26  
**Área:** Frontend / Reportes (tarea 39.5)  
**Herramientas:** Claude Code (implementación) y Claude (planificación, revisión y verificación en el navegador)  

#### Problema

Los tres reportes (Inventario, Ventas por período y Cuotas vencidas) mostraban datos, pero no resolvían los estados que pide la especificación (CCLF-37, V4) ni permitían exportar:

- Sin mensaje de error ni forma de reintentar.
- Sin estado vacío con los filtros visibles.
- Sin marca de resultado desactualizado cuando se cambia un filtro sin volver a generar.
- Sin exportación a Excel: el submenú "Descargar Reporte" estaba deshabilitado.
- Cada vista repetía su propio código de carga y de filtros.

La exportación tenía que cumplir REP-A5: el archivo debe tener las mismas filas y totales que la pantalla, con los mismos filtros, corte y permisos.

#### Prompt / intención

Trabajo en etapas chicas: lectura del código sin escribir, hooks y componentes compartidos, migración de Ventas y Cuotas vencidas con la exportación, ajustes de interacción, migración del Inventario y esta entrada. Después de cada etapa la IA se detenía y reportaba (`git diff --stat`, fragmentos del código, lint y build), y una persona aprobaba antes de la siguiente. La IA tenía prohibido hacer `git add`, `git commit` y `git push`.

Reglas dadas: respetar el contrato de CCLF-37; la pantalla nunca recalcula cifras que calculó el backend; exportar siempre los filtros aplicados y no los que se están editando; usar solo tokens de color existentes; dejar el lint con el mismo número de problemas.

#### Propuesta generada por IA

- `useReporte`: un hook con el filtro en edición, el filtro aplicado, los datos, la carga, el error, la marca de desactualizado y las acciones `generar` y `reintentar`. Lo usan los tres reportes.
- `useCatalogoFracciones` para el selector de fracciones, que estaba repetido.
- `IndicadorCarga`, `ErrorReporte` (mensaje y botón "Reintentar") y `ResultadoReporte` (atenúa el resultado anterior mientras se vuelve a generar).
- `exportarReporte` en `lib/api/reportes.js`: descarga el `.xlsx`, muestra el mensaje del backend si responde un error en JSON, valida el tipo de contenido y toma el nombre del archivo de `Content-Disposition`.
- `useExportarReporte`, `BotonExportar` y `descargarBlob`: botón con cuatro estados, que exporta siempre los filtros aplicados.
- Se quitó el ítem deshabilitado "Descargar Reporte" del menú lateral.
- El Inventario pasó al mismo esquema: carga al entrar y comparte filtros, estados y exportación.

#### Validación humana

- El Inventario no se postergó: era el único reporte que quedaba sin estados ni exportación y habría dejado tres pantallas con comportamientos distintos.
- "Exportar a Excel" queda deshabilitado mientras la pantalla está cargando, para no exportar con datos viejos.
- Se verificó en el código de react-bootstrap que el toast ya declara `role="alert"`; por eso no se agregó otro anuncio accesible para el error de exportación.
- Se midió en el navegador que el hover de Bootstrap pisaba el color del botón "Generar reporte" (rgb(11,94,215)). Se corrigió con una regla explícita y se volvió a medir.
- Doble clic: la protección solo cubría la petición en vuelo, y como el backend responde rápido un doble clic descargaba dos archivos. Se agregó una traba mínima de 1 segundo. Verificado el 26/11 con dos clics separados por 150 ms: una petición y una descarga. Un segundo clic pasado ese segundo es una exportación nueva, y se decidió dejarlo así.
- Con `VITE_REPORTES_MOCK=true` el botón de exportar queda deshabilitado ("No disponible con datos simulados"): no se simula una exportación. Sin la variable, el cliente usa la API real, así que el mock no puede llegar a staging por olvido.
- Se quitó "Descargar Reporte" del menú en lugar de reemplazarlo: la exportación vive dentro de cada reporte.
- Al quitar ese ítem, el menú flotante de Reportes quedó corrido hacia arriba: `SidebarItem.jsx` centraba el menú suponiendo una altura fija de 200 px, y con una sola opción mide 104 px. Se pasó a medir la altura real del menú. Es un defecto previo que afectaba a todos los módulos con pocas opciones.
- La migración de Ventas y Cuotas dejó el botón "Generar reporte" del Inventario sin alineación a la derecha. Se detectó al migrar el Inventario y quedó corregido con la migración.
- El Inventario conserva su `TarjetaKpi` local y las clases `reportes-kpi*`, que duplican a `reporte-kpi*`. No se migraron para no ampliar el cambio; queda como deuda.

#### Decisión adoptada

Los tres reportes comparten el mismo hook y los mismos estados. La exportación usa siempre los filtros aplicados, el mismo endpoint y los mismos permisos que la vista. La pantalla muestra lo que devuelve el backend, sin recalcular. El único color nuevo es el del ícono de Excel (`--reporte-excel-icono`).

#### Resultado

Verificado en el navegador con el backend real:
- El Inventario carga al entrar (47 lotes, 17 ofrecibles). Con Fracción 3: 39 lotes y 16 ofrecibles.
- La marca de desactualizado aparece al cambiar un filtro y desaparece al generar (Ventas e Inventario).
- Contrastes medidos: aviso 8,43, "Exportar a Excel" 14,84, "Generar reporte" 7,89.
- Doble clic: una petición y una descarga.
- Menú flotante del sidebar centrado con su ícono en los 6 módulos (de 1 a 4 opciones, de 104 a 234 px de alto): diferencia de 0 px.

REP-A5 (archivo contra pantalla):
- Ventas por período (27/10 al 25/11): el archivo tiene las mismas filas y totales que la pantalla. Con el filtro de fracción, el archivo registra `Filtro: Fracción 3` en la hoja Parámetros.
- Cuotas vencidas en USD: 6 filas, saldo 213.833,34, 2 ventas.
- Cuotas vencidas en ARS: 11 cuotas en 3 ventas, saldo 130.842,66, tramos 272,00 / 272,00 / 130.298,66; igual a la pantalla.
- Inventario sin filtro: 47 filas, 17 ofrecibles, y los totales por estado, fracción y subestado suman 47.
- Inventario con Fracción 3: 39 filas, todas de esa fracción, 16 ofrecibles, totales por estado y subestado que suman 39, y `Filtro: Fracción 3` en la hoja Parámetros; coincide con la pantalla.
- Los nombres de archivo salen con el formato del contrato en los tres reportes.

Lint con el mismo número de problemas que antes (163: 113 errores y 50 advertencias) y build correcto.

No verificado:
- El error con "Reintentar" con el backend caído.
- La atenuación del resultado anterior al volver a generar (el backend responde demasiado rápido para verla).
- El comportamiento a 768 px.
- Lotes sin número o sin precio con datos reales: la base actual no tiene ninguno, solo hay ejemplos del contrato.
- El menú flotante en una ventana baja, donde entra en juego el límite contra el borde del viewport.

Observado, fuera del alcance: la venta 37593 figura como "Cancelada" sin fecha de cancelación, por eso el reporte la cuenta como iniciada y no como cancelada (origen probable: `cancelActivesOnNoDisponible`). También hay un lote "Disponible" con precio 0 en la base.

#### Evidencia / archivos relacionados

- `frontend/src/components/Reportes/` (`useReporte.js`, `useCatalogoFracciones.js`, `EstadosReporte.jsx`, `useExportarReporte.js`, `BotonExportar.jsx`, `FiltrosReporte.jsx`, `VistaInventario.jsx`, `VistaVentas.jsx`, `VistaCuotasVencidas.jsx`)
- `frontend/src/lib/api/reportes.js` y `frontend/src/lib/descargas.js`
- `frontend/src/pages/Reportes.css`
- `frontend/src/components/sidebar/Sidebar.jsx` y `frontend/src/components/sidebar/SidebarItem.jsx`
- Especificación y contratos de Reportes + IA (CCLF-37), V4
- `AI-DECISIONS.md`

### AI-036 — Backend alineado con el frontend: grupo familiar, jefe de familia por PUT y edición de lote del técnico

**Fecha:** 2026-11-26
**Área:** Backend / Personas y Lotes / Autorización y validación
**Herramientas:** Claude Code

#### Problema

Tres diferencias entre lo que acepta el backend y lo que ya muestra el frontend:

- **D7 (matriz RBAC):** `GET /personas/:id/grupo-familiar` aceptaba ADMINISTRADOR, GESTOR y TECNICO. El frontend solo muestra el grupo familiar a ADMINISTRADOR y GESTOR, y D7 había quedado resuelta solo en el frontend: TECNICO seguía pudiendo leer datos personales del grupo familiar llamando a la API.
- **Bug QA 14:** `PUT /personas/:id` aceptaba `jefeDeFamiliaId`, respondía 200 ("se actualizó con éxito") y lo ignoraba. Quien lo enviaba creía haber cambiado el grupo familiar, que se gestiona solo con `/personas/:id/grupo-familiar/miembros`.
- **Bugs QA 7 y 8:** `PUT /lotes/:id` como TECNICO aceptaba el body completo, aplicaba solo `subestado` y `superficie` y respondía 200 descartando el resto en silencio. Solo daba 403 si no venía ningún campo permitido (por ejemplo, `deuda` sola).

#### Prompt / intención

Alinear el backend con lo que ya muestra el frontend con tres cambios mínimos, solo en `Backend/` y docs:
- Sacar a TECNICO de la ruta del grupo familiar.
- Rechazar `jefeDeFamiliaId` en `PUT /personas/:id` con 400 y un mensaje claro.
- Responder 403 si TECNICO manda en `PUT /lotes/:id` algún campo fuera de su whitelist.

ADMINISTRADOR y GESTOR sin cambios, sin tocar reservas, prioridades ni ventas (D2, D5 y D8), manteniendo la paridad OpenAPI y el aislamiento multi-tenant. Antes de editar, verificar que el frontend no mande nada que el cambio vaya a rechazar.

#### Propuesta generada por IA

- **Verificación previa en el frontend** (ninguna pantalla se rompe):
  - El PUT de persona (`frontend/src/lib/api/personas.js`) nunca manda `jefeDeFamiliaId`, y es el único que llama a `PUT /personas/:id`.
  - `LoteEditarCard.jsx` manda como TECNICO solo `subestado` y `superficie`, y `lib/api/lotes.js` pasa el payload sin agregar campos.
  - Desde D7 el frontend no muestra el grupo familiar a TECNICO.
- **D7** (`Backend/src/routes/persona.routes.ts`): la ruta pasa a `authorize('ADMINISTRADOR', 'GESTOR')`. En OpenAPI, el `x-roles` de `obtenerGrupoFamiliar` pasa a `[ADMINISTRADOR, GESTOR]` (el test de paridad compara `x-roles` con los roles de cada ruta).
- **Bug QA 14** (`Backend/src/validations/persona.validation.ts`):
  - En `updatePersonaSchema`, `jefeDeFamiliaId` pasa a `z.undefined({ error: MENSAJE_JEFE_POR_PUT }).optional()`. Si no viene, el update sigue igual. Con cualquier valor (número, string o `null`) responde el 400 estándar (`VALIDATION_ERROR`) con `field: "jefeDeFamiliaId"` y un mensaje que remite a `/personas/:id/grupo-familiar/miembros`.
  - La IA había propuesto `z.undefined()` sin `.optional()`; los tests mostraron que en Zod 4 eso rechaza también los PUT que no traen el campo, y se corrigió.
  - Se quitó la copia del campo en el controller y `jefeDeFamiliaId` del DTO de update del service, que ya no lo usaba.
  - En OpenAPI se sacó `jefeDeFamiliaId` de `PersonaActualizar` y la descripción del PUT dice que enviarlo responde 400.
- **Bugs QA 7 y 8** (`Backend/src/services/lote.service.ts`, `updatedLote`):
  - Si TECNICO manda algún campo fuera de `subestado`, `superficie` y `archivos`, responde 403 con el mensaje de siempre y la lista de campos no permitidos. Con solo campos permitidos responde 200 como antes.
  - Alcance: las claves que el schema de lote no declara las descarta Zod antes del service (regla general de body de `backend.md`), así que el 403 aplica a los campos del schema (`precio`, `deuda`, `estado`, `tipo`, `propietarioId`, etc.). Se decidió no rechazar claves desconocidas para TECNICO.
  - OpenAPI: la descripción de `actualizarLote` dice que TECNICO recibe 403 si envía otro campo del schema.
- **Tests:**
  - `personas.contracts.routes.test.ts`: grupo familiar 200 para ADMINISTRADOR y GESTOR y 403 para TECNICO e INMOBILIARIA. `PUT /personas/:id` con `jefeDeFamiliaId` (5, "5", null) responde 400 sin llegar al service. Un PUT normal responde 200.
  - `lote.service.test.ts`: TECNICO con `subestado` y `superficie` responde 200. El payload mixto, antes "descarta en silencio", ahora es 403 nombrando los campos, sin consultar ni actualizar. Con `deuda`, `precio`, `estado`, `tipo` o `propietarioId` junto a `subestado`, 403. ADMINISTRADOR y GESTOR siguen aplicando el payload completo.
  - `body.ids.adoption.test.ts`: `persona.update jefeDeFamiliaId` sale de la política de IDs y pasa a un test propio que exige 400 con cualquier valor.
  - `persona.familia.test.ts`: el test de "se ignora" queda como defensa en profundidad (si el campo llegara al service, no se aplica).
- **Docs:**
  - `docs/architecture/backend.md` (modelo plano del grupo familiar): `PUT /personas/:id` con `jefeDeFamiliaId` responde 400.
  - `docs/architecture/matriz-rbac.md`: fila "Ver grupo familiar" (TECNICO No, coincide por D7), decisión de D7, filas "Editar lote" (403 del técnico) y "Editar persona" (400 por `jefeDeFamiliaId`), y referencias de línea corridas por estos cambios. Se aplicó después del merge del PR del bug QA 16, para no generar conflictos.
  - CSV regenerado desde la matriz.

#### Validación humana

Se probó en el entorno QA local. Con qa.admin: editar persona desde la pantalla guarda bien; PUT /personas/:id con jefeDeFamiliaId responde 400 con mensaje que remite a grupo familiar; el grupo familiar de un propietario responde 200. Con qa.gestor: grupo familiar 200, editar precio de lote 200, editar persona 200 y jefeDeFamiliaId 400. Con qa.tecnico: editar subestado y superficie desde el editor de lote guarda bien; un PUT con un campo fuera de la whitelist (precio) responde 403 nombrando el campo; GET /personas/:id/grupo-familiar responde 403. npm run qa:api contra la base QA local: PASS 38, FAIL 0. Typecheck, tests (incluida la paridad OpenAPI) y build en verde.

#### Decisión adoptada

El backend acepta solo lo que la pantalla ofrece en estos tres casos: TECNICO no accede al grupo familiar (D7 = B); PUT /personas/:id rechaza jefeDeFamiliaId con 400 porque el grupo familiar se gestiona por su propia ruta (bug QA 14); y TECNICO recibe 403 si al editar un lote manda campos fuera de subestado, superficie y archivos, en lugar de un 200 que los descartaba en silencio (bugs QA 7 y 8). ADMINISTRADOR y GESTOR no cambian. Las diferencias D2, D5 y D8 se mantienen como están en la matriz.

#### Resultado

- Backend: `npm run typecheck` OK, `npm test` PASS (97 suites, 3511 tests, incluida la paridad OpenAPI) y `npm run build` OK.
- Con el código anterior de las rutas, la validación y el service de lotes, los tests de estos tres archivos fallan (16 casos) y con el cambio pasan.
- OpenAPI: mismo número de operaciones. Solo cambian `x-roles` de `obtenerGrupoFamiliar`, el schema `PersonaActualizar` y dos descripciones.
- `npm run qa:api` contra la base QA local: PASS 38, FAIL 0.
- Matriz: CSV regenerado (83 filas, 10 columnas, BOM), coincide fila por fila con el `.md`. `git diff --check` limpio.

#### Evidencia / archivos relacionados

- `Backend/src/routes/persona.routes.ts` (`GET /:id/grupo-familiar`)
- `Backend/src/validations/persona.validation.ts` (`updatePersonaSchema`, `MENSAJE_JEFE_POR_PUT`)
- `Backend/src/controllers/persona.controller.ts` y `Backend/src/services/persona.service.ts` (DTO de update)
- `Backend/src/services/lote.service.ts` (`updatedLote`, whitelist de TECNICO)
- `Backend/documents/documentacionApi.yaml`
- `Backend/tests/unit/routes/personas.contracts.routes.test.ts`
- `Backend/tests/unit/services/lote.service.test.ts`
- `Backend/tests/unit/services/persona.familia.test.ts`
- `Backend/tests/unit/validations/body.ids.adoption.test.ts`
- `docs/architecture/backend.md`
- `docs/architecture/matriz-rbac.md` y `docs/qa/resultados/matriz-rbac.csv` (D7, "Editar lote" y "Editar persona")
- `docs/qa/resultados/api-permisos-2026-11-26.md` (corrida de `qa:api`)
- `frontend/src/lib/api/personas.js`, `frontend/src/components/Cards/Lotes/LoteEditarCard.jsx` y `frontend/src/lib/api/lotes.js` (revisados; sin cambios)
- `AI-DECISIONS.md`


### AI-037 — Reservas y promociones concurrentes sobre el mismo lote y precio promocional menor al actual

**Fecha:** 2026-11-26
**Área:** Backend / Reservas y Promociones / Concurrencia y validación
**Herramientas:** Claude Code

#### Problema

Dos bugs de QA en la creación de reservas y la aplicación de promociones:

- **Bug QA 18 (P1, RES-30):** dos `POST /api/reservas` enviados en paralelo sobre el mismo lote DISPONIBLE, con clientes distintos, creaban dos reservas ACTIVA (reproducido en los lotes 12 y 14 de la base QA). En secuencia la segunda sí se rechazaba. `createReserva` validaba el estado del lote y la reserva vigente fuera de la transacción, y marcaba el lote RESERVADO después del commit: los dos requests pasaban la validación y los dos insertaban.
- **Bug QA 20 (LOT-34):** `POST /api/lotes/:id/promociones/aplicar` aceptaba un `precioPromocional` mayor o igual al precio actual del lote. El equipo decidió que debe ser estrictamente menor.

#### Prompt / intención

Cambio mínimo y sin migración:
- Bug QA 18: una sola reserva vigente por lote aunque lleguen dos altas a la vez; la otra responde 409 sin dejar datos parciales. Usar el patrón que ya usa `prioridad.service` (update condicionado del estado del lote dentro de la transacción, verificando `count`), o un lock de la fila. Si hiciera falta un índice único parcial, proponerlo y frenar.
- Bug QA 20: `precioPromocional >= precio actual` responde 400 con un mensaje claro.
- Sin tocar el índice `Prioridad_loteId_activa_key` ni otras reglas de reservas (prioridades, tenant, estados del lote, restauración), con aislamiento multi-tenant intacto y paridad OpenAPI.

En la revisión del plan se sumó la misma protección para dos promociones aplicadas en paralelo sobre el mismo lote.

#### Propuesta generada por IA

- **Bug QA 18** (`Backend/src/services/reserva.service.ts`, `createReserva`):
  - El primer paso de la transacción es `tx.lote.updateMany({ where: { id: loteId, estado: estadoOriginalLote }, data: { estado: RESERVADO } })`. Si `count !== 1`, responde 409 ("El lote ya no está disponible para reservar: otra operación lo modificó. Volvé a intentarlo.") y la transacción se revierte sin crear reserva ni oferta.
  - Por qué alcanza: en Postgres (READ COMMITTED) el segundo UPDATE espera el lock de la fila del lote hasta que el primero confirma; después vuelve a evaluar el `WHERE` con el lote ya RESERVADO, afecta 0 filas y responde 409. Si la primera transacción falla (por ejemplo, número de reserva duplicado), se revierte entera y la segunda puede avanzar.
  - Se quitó el `updateLoteState(..., RESERVADO)` que corría después del commit: el lote se marca dentro de la transacción, así que tampoco puede quedar una reserva creada con el lote sin marcar.
  - Sin cambios: las validaciones previas (estado del lote, reserva vigente, prioridad, tenant, cliente), `loteEstadoAlCrear`, la restauración, `cancelPrioridadActivaOnReserva` y el índice de prioridades. La transacción solo bloquea la fila del lote, así que no se cruza con el cierre de prioridades (prioridad → lote).
  - No hizo falta un índice único parcial ni una migración: la barrera es el estado del lote.
- **Bug QA 20** (`Backend/src/services/promocion.service.ts`, `aplicarPromocion`): después de validar que el lote tenga precio, si `precioPromocional >= precio` responde 400 "El precio promocional debe ser menor al precio actual del lote". Se compara con `Prisma.Decimal`, el mismo tipo de la columna (`Decimal(12,2)`), en lugar de pasar a `Number`.
- **Promociones en paralelo** (mismo archivo): el `tx.lote.update` pasa a ser el primer paso de la transacción como `tx.lote.updateMany({ where: { id, estado: DISPONIBLE }, data: { estado: EN_PROMOCION, precio } })`. Si `count !== 1`, responde 409 sin crear la promoción.
- **OpenAPI** (`Backend/documents/documentacionApi.yaml`): solo cambian las descripciones de `crearReserva` (409 si dos altas compiten por el mismo lote) y `aplicarPromocion` (400 por precio y 409 por cambio de estado en paralelo). Las dos operaciones ya declaraban 400 y 409. Mismo número de operaciones.
- **Tests:**
  - `reserva.service.test.ts`: el lote se marca RESERVADO con el `updateMany` condicionado al estado validado (DISPONIBLE y CON_PRIORIDAD) y antes de crear la reserva. Con `count: 0` responde 409 sin crear reserva ni oferta y sin cancelar la prioridad.
  - `promocion.service.test.ts` (nuevo): precio menor se aplica y el lote queda EN_PROMOCION con ese precio; igual y mayor responden 400 sin abrir la transacción; el lote se marca antes de crear la promoción; con `count: 0` responde 409 sin crear la promoción.
  - `tests/support/mocks/prisma.ts` e `inmobiliaria-eliminada.asignacion.routes.test.ts`: los mocks de la transacción de reservas suman `lote.updateMany`.

#### Observaciones

- **CONTRAOFERTA:** `assertReservaUnicaVigente` sigue mirando solo ACTIVA y ACEPTADA. No se cambió esa regla. Con este cambio la barrera efectiva es el estado del lote (una reserva vigente lo deja RESERVADO), así que tampoco entra una reserva nueva mientras otra esté en CONTRAOFERTA.
- **Decimales del precio promocional:** el schema acepta más de dos decimales. Un valor como `999.999` pasa como menor que `1000`, pero la columna lo guarda redondeado a `1000.00`. Se deja como está.

#### Validación humana

Se probó en el entorno QA local (seed:qa, build completo sin errores). Con qa.admin: dos y tres POST /api/reservas en paralelo sobre el mismo lote DISPONIBLE dejan una sola reserva ACTIVA; las demás responden 409 con el mensaje de concurrencia y no dejan reservas ni ofertas huérfanas. Una reserva normal pasa el lote a RESERVADO y al cancelarla vuelve a DISPONIBLE; sobre un lote CON_PRIORIDAD del Club, la prioridad queda FINALIZADA y el lote RESERVADO. Promociones: precio igual o mayor al actual → 400 con mensaje claro; menor → 201 y el lote queda EN_PROMOCION con ese precio; dos aplicaciones en paralelo → una 201 y otra 409. Typecheck, tests (incluida la paridad OpenAPI) y build en verde.

#### Decisión adoptada

Una sola reserva vigente por lote, garantizada dentro de la transacción con un update condicionado del estado del lote (mismo patrón que prioridades, sin migración): la segunda alta concurrente responde 409 sin crear nada. El precio promocional debe ser menor al precio actual del lote (decisión del equipo), y la aplicación de promociones usa la misma protección contra concurrencia. CONTRAOFERTA y precios con más de dos decimales quedan como observaciones, sin cambios.

#### Resultado

- Backend: `npm run typecheck` OK y `npm test` PASS (99 suites, 3522 tests, incluida la paridad OpenAPI).
- `npm run build`: `tsc` compila OK. En esta máquina el paso `copy-prisma-generated.cjs` falló con EPERM al borrar `dist/generated/prisma/query_engine-windows.dll.node`, que tenía abierto otro proceso de node; la compilación se verificó también con `tsc --outDir` a una carpeta temporal.
- Con el código anterior de `reserva.service.ts` y `promocion.service.ts`, los tests nuevos y actualizados fallan (8 casos) y con el cambio pasan.
- OpenAPI: mismo número de operaciones; solo cambian dos descripciones.

#### Evidencia / archivos relacionados

- `Backend/src/services/reserva.service.ts` (`createReserva`)
- `Backend/src/services/promocion.service.ts` (`aplicarPromocion`)
- `Backend/src/services/prioridad.service.ts` (`createPrioridad`, patrón de referencia; sin cambios)
- `Backend/documents/documentacionApi.yaml`
- `Backend/tests/unit/services/reserva.service.test.ts`
- `Backend/tests/unit/services/promocion.service.test.ts`
- `Backend/tests/unit/routes/inmobiliaria-eliminada.asignacion.routes.test.ts`
- `Backend/tests/support/mocks/prisma.ts`
- `AI-DECISIONS.md`


### AI-038 — Ventas y pagos concurrentes, lote con venta en curso y reglas de venta con reserva y venta cancelada

**Fecha:** 2026-11-26
**Área:** Backend / Ventas, Pagos y Lotes / Concurrencia y validación
**Herramientas:** Claude Code

#### Problema

Tres bugs y dos decisiones del QA de Ventas y Pagos (Refs #300):

- **Bug QA 22 (P0, PAG-30):** dos `POST /api/ventas/:ventaId/pagos` en paralelo sobre la misma cuota se registraban ambos, pero `montoPagado` y el saldo de la cuota descontaban uno solo (lost update). Reproducido en main: dos pagos de 3000 sobre saldo 6500 dejaban la cuota con `montoPagado` 7000 y pagos por 10000. `registrarPagoEnVenta` leía la cuota fuera de la transacción y escribía el nuevo `montoPagado` calculado sobre esa lectura. `aplicarRecargoManualEnVenta` tenía el mismo patrón sobre la misma fila.
- **Bug QA 23 (P1, VEN-23):** dos o tres `POST /api/ventas` en paralelo sobre el mismo lote creaban todas las ventas. `createVenta` validaba el estado del lote fuera de la transacción y lo marcaba VENDIDO con un `update` sin condición.
- **Bug QA 24 (P1, LOT-28):** `PUT /api/lotes/:id` con estado "No Disponible" sobre un lote con una venta en curso (INICIADA o CON_BOLETO, operativa) se aceptaba, y `cancelActivesOnNoDisponible` cancelaba esa venta sin `fechaCancelacion` ni `motivoCancelacion`.
- **VEN-06 (decisión del equipo):** si el lote tiene una reserva vigente, la venta debe incluir entre sus compradores al cliente de la reserva. Hoy solo se logueaba un warning.
- **PAG-28 (decisión del equipo):** no se deben registrar pagos ni recargos sobre una venta CANCELADA. Hoy solo se rechazaba la venta eliminada.

#### Prompt / intención

Cambios mínimos y sin migraciones (si hiciera falta una migración, un índice u otra regla de negocio, proponerlo y frenar):
- Bug QA 22: pagos concurrentes serializados, con un lock de la fila de la cuota (`SELECT … FOR UPDATE`) o un update condicionado sobre el saldo; el segundo pago ve el saldo actualizado y, si lo supera, responde 409. `montoPagado`, saldo, resumen y `estadoCobro` siempre consistentes con la suma de pagos.
- Bug QA 23: una sola venta por lote; las demás 409 sin datos parciales, con el patrón de update condicionado del estado del lote dentro de la transacción (`count === 1`).
- Bug QA 24: 409 al pasar a "No Disponible" un lote con venta en curso, sin bloquear otros cambios de estado ni lotes con venta ESCRITURADO o CANCELADA; si `cancelActivesOnNoDisponible` cancela algo, con fecha y motivo.
- VEN-06: 400 si falta el cliente de la reserva entre los compradores.
- PAG-28: 409 "No se pueden registrar pagos ni recargos sobre una venta cancelada", conservando los pagos registrados.

Sin cambiar el resto de las reglas de ventas, pagos, planes ni reservas, con permisos sin cambios, aislamiento multi-tenant intacto y paridad OpenAPI. En la revisión del plan se sumaron el lock en `aplicarRecargoManualEnVenta` y la relectura del estado de la venta dentro de la transacción (carrera cancelar venta / registrar pago).

#### Propuesta generada por IA

- **Bug QA 22** (`Backend/src/services/pago.service.ts`):
  - Nuevo helper `bloquearCuotaYVenta`, primer paso de la transacción de un pago y de un recargo: `SELECT "id" FROM "public"."CuotaPlanPago" WHERE "id" = … FOR UPDATE`, después `SELECT "estado", "estadoOperativo" FROM "public"."Venta" WHERE "id" = … FOR UPDATE`, y relectura de la cuota con `tx.cuotaPlanPago.findUnique`.
  - Con la cuota releída se vuelven a validar el saldo y el estado PAGA (409) y, en el pago, que el monto no supere el saldo (409); en el recargo, que la cuota siga vencida. `montoPagado`, saldo, estado de la cuota, resumen y `estadoCobro` (y en el recargo, `montoRecargoManual` y `montoTotalExigible`) se calculan con esos valores.
  - Opción elegida: lock de la fila y no update condicionado. Con el lock, el segundo pago espera al primero y ve el saldo ya descontado: si entra en el saldo se registra, y si lo supera responde 409. Un update condicionado sobre `montoPagado` haría fallar siempre al segundo aunque entrara en el saldo.
  - Orden de locks: cuota → venta. La cancelación o la baja de una venta solo bloquean la fila de la venta, así que no se forma un ciclo.
  - Las validaciones previas a la transacción se mantienen, para fallar rápido sin abrirla.
- **PAG-28** (mismo archivo): `assertVentaAdmitePagos` rechaza la venta eliminada (409, como antes) y la CANCELADA (409 "No se pueden registrar pagos ni recargos sobre una venta cancelada"), antes de buscar el plan y otra vez dentro de la transacción, sobre el estado leído con lock. Si una cancelación confirma antes, el pago o el recargo responde 409; si llega después, espera a que el pago termine. Los pagos ya registrados no se tocan.
- **Bug QA 23** (`Backend/src/services/venta.service.ts`, `createVenta`): el primer paso de la transacción es `tx.lote.updateMany({ where: { id: loteId, estado: estadoLeído }, data: { estado: VENDIDO } })`. Si `count !== 1`, responde 409 ("El lote ya no está disponible para vender: otra operación lo modificó. Volvé a intentarlo.") sin crear la venta ni tocar prioridad o reserva. Reemplaza al `tx.lote.update` sin condición. También cubre una venta que corre en paralelo con el pase del lote a No Disponible.
- **VEN-06** (mismo archivo): el `console.warn` pasa a ser un 400 "La venta debe incluir entre sus compradores al cliente de la reserva vigente del lote (clienteId: X)". Se usa la misma reserva vigente que ya buscaba el código (ACTIVA o ACEPTADA, operativa, no consumida). El cliente puede ser comprador principal o co-comprador.
- **Bug QA 24:**
  - `Backend/src/services/lote.service.ts` (`updatedLote`): justo después del 404 del lote y antes de cualquier escritura (alquiler, ubicación, lote), si el lote pasa a NO_DISPONIBLE y antes no lo estaba, busca una venta INICIADA o CON_BOLETO operativa; si existe, responde 409 "El lote tiene una venta en curso; para retirarlo, cancelá primero la venta desde Ventas". No consulta ventas en otros cambios de estado, ni bloquea lotes cuya venta esté ESCRITURADO, CANCELADA o dada de baja.
  - `Backend/src/domain/loteState/loteState.effects.ts` (`cancelActivesOnNoDisponible`): las ventas que cancela (ahora solo pueden ser ventas en curso dadas de baja) quedan con `fechaCancelacion` y el motivo "Lote pasado a No Disponible". Reservas y prioridades, sin cambios.
- **OpenAPI** (`Backend/documents/documentacionApi.yaml`): solo cambian las descripciones de `actualizarLote`, `crearVenta`, `registrarPago` y `aplicarRecargo`. Las cuatro ya declaraban 400 y 409. Mismo número de operaciones.
- **Tests:**
  - `pago.service.test.ts` (nuevo): locks de cuota y venta (en ese orden) antes de escribir; pago válido actualiza cuota, resumen y `estadoCobro`; el segundo pago calcula sobre la cuota releída (sin lost update); con el saldo actualizado superado, o la cuota ya paga, 409 sin escrituras; venta CANCELADA 409 sin abrir la transacción; venta cancelada o eliminada mientras se registraba el pago, 409 sin escrituras; lo mismo para el recargo.
  - `venta.service.test.ts`: lote marcado VENDIDO condicionado al estado leído y antes de crear la venta; con `count: 0`, 409 sin crear venta ni tocar prioridad o reserva; el test "no bloquea" del cliente de la reserva pasa a 400 sin transacción; el cliente de la reserva como co-comprador sigue funcionando.
  - `lote.service.test.ts`: con venta en curso, 409 sin escribir ni cancelar; sin venta en curso (venta ESCRITURADO o CANCELADA), el pase a No Disponible sigue como antes; otro cambio de estado no consulta ventas.
  - `loteState.effects.test.ts` (nuevo): fecha y motivo en las ventas canceladas; reservas y prioridades como antes.
  - `tests/support/mocks/prisma.ts`: el mock de lotes suma `venta.findFirst`.
- **Tests de integración:** se revisó `Backend/tests/integration`. Las ventas se crean directo con `prisma.venta.create` (no por `createVenta`), ninguno registra pagos por la API ni pasa un lote a No Disponible, así que no hubo que ajustar ninguno. El script `qa:api` tampoco crea ventas ni registra pagos.

#### Observaciones

- **Reemplazo de plan en paralelo con un pago:** queda como está. `reemplazarPlanPagoVigente` no toma el lock de las cuotas, así que un reemplazo de plan y un pago sobre una cuota del plan anterior no se serializan.

#### Validación humana

Se probó en el entorno QA local (seed:qa, build completo). Con qa.admin: dos pagos en paralelo sobre la misma cuota se aplican ambos y montoPagado coincide con la suma de pagos (antes se perdía uno); pago y recargo en paralelo quedan consistentes; tres pagos que superan el saldo → dos 201 y uno 409, sin sobrecobro. Tres ventas en paralelo sobre el mismo lote → una 201 y dos 409. Pasar a No Disponible un lote con venta INICIADA → 409 y la venta queda intacta; con venta ESCRITURADO se permite. Venta de un lote reservado sin el cliente de la reserva → 400; con el cliente como co-comprador → 201. Pago y recargo sobre venta CANCELADA → 409, conservando los pagos previos. Flujo normal (venta, plan, pago, cancelación con lote devuelto a DISPONIBLE) sin cambios. En pantalla, el formulario de crear plan regenera el cronograma con confirmación al cambiar la cantidad de cuotas. Typecheck, tests (incluida la paridad OpenAPI) y build en verde.

#### Decisión adoptada

Pagos y recargos sobre una misma cuota se serializan con lock de fila (SELECT ... FOR UPDATE) y relectura dentro de la transacción; la venta también se bloquea y relee para no registrar pagos sobre una venta que se canceló en paralelo. Las ventas usan el update condicionado del estado del lote (mismo patrón que reservas). Un lote con venta en curso no puede pasar a No Disponible desde la edición del lote: la venta se cancela desde Ventas, con fecha y motivo. Por decisión del equipo, la venta de un lote con reserva vigente debe incluir al cliente de la reserva, y no se registran pagos ni recargos sobre ventas canceladas. El reemplazo de plan en paralelo con un pago queda como observación.

#### Resultado

- Backend: `npm run typecheck` OK, `npm test` PASS (101 suites, 3543 tests, incluida la paridad OpenAPI) y `npm run build` OK.
- Con el código anterior de `pago.service.ts`, `venta.service.ts`, `lote.service.ts` y `loteState.effects.ts`, los tests nuevos y actualizados fallan (18 casos) y con el cambio pasan.
- OpenAPI: mismo número de operaciones; solo cambian cuatro descripciones.

#### Evidencia / archivos relacionados

- `Backend/src/services/pago.service.ts` (`registrarPagoEnVenta`, `aplicarRecargoManualEnVenta`, `bloquearCuotaYVenta`, `assertVentaAdmitePagos`)
- `Backend/src/services/venta.service.ts` (`createVenta`)
- `Backend/src/services/lote.service.ts` (`updatedLote`)
- `Backend/src/domain/loteState/loteState.effects.ts` (`cancelActivesOnNoDisponible`)
- `Backend/documents/documentacionApi.yaml`
- `Backend/tests/unit/services/pago.service.test.ts`
- `Backend/tests/unit/services/venta.service.test.ts`
- `Backend/tests/unit/services/lote.service.test.ts`
- `Backend/tests/unit/domain/loteState.effects.test.ts`
- `Backend/tests/support/mocks/prisma.ts`
- `Backend/tests/integration/` y `Backend/scripts/qa/api-permisos.qa.ts` (revisados; sin cambios)
- `AI-DECISIONS.md`


### AI-039 — Servicio aiSummary: Gemini en Vertex AI con @google/genai (40.2, CCLF-66)

**Fecha:** 2026-11-26
**Área:** Backend / Reportes + IA / Integración con Vertex AI
**Herramientas:** Claude Code

#### Problema

El resumen con IA de Reportes (CCLF-37, V4) necesita un servicio que llame a Gemini Flash-Lite en Vertex AI con los agregados de los 3 reportes y devuelva un JSON con `texto`, `puntos[]` y `datosFaltantes[]`. La 40.1 verificó que `gemini-3.5-flash-lite` no está disponible en `southamerica-east1` (404) y sí en `global`. El código no tenía el error `AI_UNAVAILABLE`: la 38.7 (AI-033) lo agregó solo al contrato OpenAPI, y el middleware convertía cualquier 5xx en `INTERNAL_ERROR`.

#### Prompt / intención

Tarea 40.2: servicio `aiSummary` con cliente inyectable, autenticación por ADC (sin API key), configuración por entorno validada al usarla (sin romper el arranque), `responseSchema` equivalente a la salida, temperatura 0,2, 600 tokens de salida y timeout de 15 s. Cualquier falla termina en `AI_UNAVAILABLE` (502) con mensaje genérico; el detalle técnico va solo al log, nunca la entrada ni la salida. Fuera de alcance (40.3): endpoint, armado de la entrada, validación del contenido, límite diario y logging de tokens y latencia.

#### Propuesta generada por IA

- **SDK:** `@google/genai` 3.2.0 con `new GoogleGenAI({ vertexai: true, project, location })`. `@google-cloud/vertexai` está deprecado. Se verificó en la documentación oficial (README de js-genai, referencia typedoc y guía de SDKs de Vertex AI) y en los tipos del paquete instalado: `systemInstruction`, `temperature`, `maxOutputTokens`, `responseMimeType`, `responseSchema` y `abortSignal` van en `config`; `ApiError` (con `status`) y el enum `Type` se exportan desde la raíz; el paquete trae build CommonJS (`require`). Se eligió 3.2.0 porque es la última versión con más de dos semanas publicada.
- **Location `global`** por defecto (`VERTEX_LOCATION`) en lugar de `southamerica-east1`: el modelo no está disponible ahí (verificado en la 40.1). La V4 pide la región más cercana disponible, documentada; `global` es el endpoint donde el modelo responde.
- **Configuración** (`src/config/aiSummary.config.ts`): `VERTEX_PROJECT` (obligatoria al usar la IA, sin valor por defecto ni hardcodeo), `VERTEX_LOCATION` (default `global`) y `AI_SUMMARY_MODEL` (default `gemini-3.5-flash-lite`). No entra en `parseWebEnv`: se valida al pedir un resumen, y si falta responde `AI_UNAVAILABLE` sin crear el cliente. Los mensajes nombran la variable, nunca el valor. Agregadas a `.env.example` con valores ficticios.
- **Servicio** (`src/services/aiSummary.service.ts`): `createAiSummaryService({ client, config, logger })` para tests y `generarResumen(entrada)` para la app, que arma el cliente de Vertex AI una sola vez desde el entorno. Tipos `ResumenEntrada` y `ResumenSalida` según la V4. Devuelve `{ resumen, modelo, versionModelo, tokens }`: `resumen` es el objeto JSON parseado sin validar contra `ResumenSalida`, y `tokens` sale de `usageMetadata` (entrada, salida, razonamiento y total).
- **Timeout:** `AbortController` propio con un plazo total de 15 s, pasado como `config.abortSignal`, más un `Promise.race` para que el plazo se cumpla aunque el cliente ignore la señal. No se usa `httpOptions.timeout`, porque el SDK lo aplica por intento. El SDK no reintenta si no se le pasan `retryOptions`, así que no hay reintentos.
- **Errores:** `AiUnavailableError` (`src/services/aiSummary.errors.ts`, status 502, code `AI_UNAVAILABLE`, mensaje del ejemplo `AiUnavailable` de la OpenAPI). Está en un archivo aparte para que el middleware no cargue el SDK. El log registra el motivo (`config`, `timeout`, `permisos`, `cuota`, `api`, `red`, `respuesta_vacia`, `json_invalido` o `json_no_objeto`), el modelo, el `finishReason`, los tokens y el error del SDK en forma segura (`safeErrorForLog`). Ante JSON inválido no se loguea el mensaje del `SyntaxError`, porque cita un fragmento del texto generado.
- **Middleware de errores** (cambio compartido, avisado): `AiUnavailableError` responde 502 con `code: AI_UNAVAILABLE` y su mensaje público, sin volver a loguear. Cualquier otro 5xx sigue siendo `INTERNAL_ERROR` genérico.

#### Validación humana

Revisión del diff y una llamada real a Vertex AI con ADC y datos ficticios (ejemplo de entrada de la V4), corrida por la autora con un script manual local, fuera de los tests y de este cambio: el servicio respondió correctamente con el JSON del resumen, el modelo y los tokens.

#### Decisión adoptada

`@google/genai` con `vertexai: true` y ADC, location `global`, parámetros de la V4 como constantes con nombre y cliente inyectable. El servicio solo garantiza que la salida sea un objeto JSON: validar el schema y que cada número del texto esté en la entrada queda para la 40.3, junto con el endpoint, el límite de 20 por día y el logging de tokens y latencia.

#### Resultado

- Backend: `npm run typecheck` OK y `env -u NODE_ENV npm test -- --runInBand` PASS (101 suites, 3558 tests, incluida la paridad OpenAPI). En paralelo (sin `--runInBand`), 4 suites ajenas a la IA fallaron por timeout de carga en esta máquina y pasaron al correrlas solas.
- `npm run build`: falló en `prisma generate` con EPERM al renombrar `src/generated/prisma/libquery_engine-debian-openssl-3.0.x.so.node` (archivo bloqueado en Windows/OneDrive, como en AI-037; sin procesos node abiertos). `tsc -p tsconfig.json` compila OK a una carpeta temporal y `require('@google/genai')` carga en CommonJS.
- Tests nuevos con el cliente mockeado y sin red: respuesta válida, parámetros enviados, timeout con timers simulados, errores del SDK (401, 403, 404, 429 y de red), texto vacío, JSON roto o que no es objeto, y log sin entrada ni salida.

#### Evidencia / archivos relacionados

- `Backend/src/services/aiSummary.service.ts`
- `Backend/src/services/aiSummary.errors.ts`
- `Backend/src/config/aiSummary.config.ts`
- `Backend/src/middlewares/error.middleware.ts`
- `Backend/tests/unit/services/aiSummary.service.test.ts`
- `Backend/tests/unit/config/aiSummary.config.test.ts`
- `Backend/tests/unit/middlewares/error.middleware.test.ts`
- `Backend/.env.example`
- `Backend/package.json`, `Backend/package-lock.json`
- `AI-DECISIONS.md`


### AI-040 — Ajustes de la revisión de la PR #368: prioridad atómica con la reserva, precio en el update de la promoción y 2 decimales

**Fecha:** 2026-11-26
**Área:** Backend / Reservas y Promociones / Concurrencia y validación
**Herramientas:** Claude Code

#### Problema

Ajustes no bloqueantes pedidos en la revisión de la PR #368 (AI-037), Refs #299:

- **Prioridad fuera de la transacción:** en `createReserva`, `cancelPrioridadActivaOnReserva` corría después del commit y con el prisma global. Si fallaba, quedaba la reserva creada con la prioridad del lote todavía ACTIVA.
- **Precio leído fuera de la transacción:** en `aplicarPromocion`, el precio promocional se comparaba contra el precio leído antes de la transacción, y el `updateMany` condicionado solo exigía el estado DISPONIBLE. Una edición de precio en paralelo podía dejar aplicada una promoción que ya no era menor al precio vigente.
- **Decimales de más:** `precioPromocional` aceptaba cualquier cantidad de decimales. La columna es `Decimal(12,2)`, así que 999.995 se guardaba redondeado a 1000.00, que además ya no es menor a un precio actual de 1000.

#### Prompt / intención

Cambios mínimos y sin migraciones, sin tocar otras reglas de reservas, prioridades ni promociones, con paridad OpenAPI:
1. Pasarle `tx` a `cancelPrioridadActivaOnReserva` y llamarla dentro de la transacción de `createReserva`.
2. Sumar `precio: lote.precio` al where del `updateMany` de `aplicarPromocion`, para que una edición de precio en paralelo responda 409 con el mensaje de concurrencia existente.
3. Limitar `precioPromocional` a 2 decimales en el schema de validación, con un 400 claro.

#### Propuesta generada por IA

- **Reservas** (`Backend/src/domain/loteState/loteState.effects.ts`, `Backend/src/services/reserva.service.ts`):
  - `cancelPrioridadActivaOnReserva(loteId, tx: Prisma.TransactionClient)` hace el `updateMany` con el `tx` recibido. El parámetro es obligatorio porque `createReserva` es el único llamador. La escritura condicionada (`estado: ACTIVA` → FINALIZADA) no cambia.
  - En `createReserva` la llamada pasa a ser el paso 4 de la transacción, después de crear la reserva y la oferta inicial, y solo si el lote estaba CON_PRIORIDAD. Se borra el bloque posterior al commit. Si la finalización falla, se revierten el lote RESERVADO, la reserva y la oferta.
- **Promociones, precio en el where** (`Backend/src/services/promocion.service.ts`): el where pasa a `{ id: loteId, estado: DISPONIBLE, precio: lote.precio }`. Si el precio cambió entre la lectura y el update, `count` es 0 y responde el 409 que ya existía ("El lote ya no está disponible para aplicar la promoción: otra operación lo modificó. Volvé a intentarlo.").
- **Promociones, 2 decimales** (`Backend/src/validations/promocion.validation.ts`): `aplicarPromocionSchema` suma un `refine` sobre el número ya parseado, `Math.abs(Math.round(v * 100) - v * 100) < 1e-6`, con el mensaje "El precio promocional puede tener hasta 2 decimales". La tolerancia cubre la representación binaria (`0.07 * 100` da `7.000000000000001`). Se aplica a number y a string decimal, porque `numeroDelBody` entrega number en ambos casos.
- **OpenAPI** (`Backend/documents/documentacionApi.yaml`): solo cambia la descripción de `aplicarPromocion` (hasta 2 decimales → 400; cambio de estado o de precio en paralelo → 409). No se toca el schema compartido `NumeroEntrada`. Mismo número de operaciones.
- **Tests:**
  - `reserva.service.test.ts`: con lote CON_PRIORIDAD, la prioridad se finaliza con `txMock`, dentro de la transacción y después de crear la oferta; si la finalización falla, el error sale del callback de la transacción (rollback).
  - `loteState.effects.test.ts`: `cancelPrioridadActivaOnReserva` usa el `updateMany` del `tx` recibido y no el del prisma global.
  - `promocion.service.test.ts`: el where del `updateMany` incluye el precio leído; con `count: 0` (precio editado en paralelo), 409 con el mensaje de concurrencia y sin crear la promoción.
  - `promocion.validation.test.ts` (nuevo): 3 decimales (999.995, "999.995", 100.001, 0.015) → error en `precioPromocional` con el mensaje; hasta 2 decimales (999.99, "999.99", 100.5, 800, 0.07, 0.01) → OK.
  - `promociones.errors.routes.test.ts`: `POST /api/lotes/:id/promociones/aplicar` con 999.995 → 400 sin llamar al service.
  - `body.numbers.adoption.test.ts`: 999.995 y "999.995" se suman al dominio inválido de `precioPromocional`.

#### Observaciones

- Para correr la verificación hubo que hacer `npm install` en `Backend`: la dependencia `@google/genai` que trajo main (AI-039, #370) no estaba instalada localmente. No cambió `package.json` ni `package-lock.json`.

#### Validación humana

Se probó en el entorno QA local (seed:qa, build completo). Con qa.admin: reservar un lote con prioridad del Club deja el lote RESERVADO y la prioridad FINALIZADA en la misma transacción. Aplicar una promoción con 3 decimales (999.995) responde 400 con el mensaje de decimales; con 2 decimales se aplica. Editar el precio del lote y aplicar una promoción en paralelo: la edición se guarda y la promoción responde 409 con el mensaje de concurrencia, sin quedar calculada sobre el precio anterior. Typecheck, tests (incluida la paridad OpenAPI) y build en verde.

#### Decisión adoptada

Se aplican los tres ajustes de la revisión de la PR #368 (AI-037): la finalización de la prioridad del Club pasa a la misma transacción que la reserva; el update condicionado de la promoción exige también el precio leído, y el precio promocional admite hasta dos decimales. No cambian otras reglas de reservas, prioridades ni promociones.

#### Resultado

- Backend: `npm run typecheck` OK, `env -u NODE_ENV npm test` PASS (104 suites, 3595 tests, incluida la paridad OpenAPI) y `npm run build` OK.
- Con el código anterior de `loteState.effects.ts`, `reserva.service.ts`, `promocion.service.ts` y `promocion.validation.ts`, los tests nuevos y actualizados fallan (12 casos) y con el cambio pasan.
- OpenAPI: mismo número de operaciones; solo cambia la descripción de `aplicarPromocion`.

#### Evidencia / archivos relacionados

- AI-037 y revisión de la PR #368
- `Backend/src/domain/loteState/loteState.effects.ts` (`cancelPrioridadActivaOnReserva`)
- `Backend/src/services/reserva.service.ts` (`createReserva`)
- `Backend/src/services/promocion.service.ts` (`aplicarPromocion`)
- `Backend/src/validations/promocion.validation.ts` (`aplicarPromocionSchema`)
- `Backend/documents/documentacionApi.yaml`
- `Backend/tests/unit/services/reserva.service.test.ts`
- `Backend/tests/unit/domain/loteState.effects.test.ts`
- `Backend/tests/unit/services/promocion.service.test.ts`
- `Backend/tests/unit/validations/promocion.validation.test.ts`
- `Backend/tests/unit/routes/promociones.errors.routes.test.ts`
- `Backend/tests/unit/validations/body.numbers.adoption.test.ts`
- `AI-DECISIONS.md`


### AI-041 — Reportes sobre la API real: baja del mock, timeout del cliente y aviso de fracciones truncadas (39.6)

**Fecha:** 2026-11-26
**Área:** Frontend / Reportes / Integración con la API
**Herramientas:** Claude Code (implementación) y Claude en chat (planificación, revisión de reportes y verificación en el navegador)

#### Problema

- La pantalla de Reportes tenía un mock temporal (`VITE_REPORTES_MOCK`, `reportes.mock.js` de 525 líneas) que había que eliminar en la 39.6.
- Antes de borrarlo había que comprobar que su forma coincidiera con la respuesta real del backend.
- El cliente HTTP no tenía timeout: contra la API real, una consulta lenta dejaba el spinner indefinidamente.
- `GET /fracciones` devuelve como máximo 10 fracciones (límite fijo en el backend, `getAllFracciones(limit = 10)`, sin parámetro para pedir más) e informa `total`; el frontend lo descartaba y un selector incompleto no avisaba nada.

#### Prompt / intención

- Trabajo en etapas, con reporte al final de cada una: (1) lectura y comparación sin escribir; (2) borrado del mock; (3) timeout y aviso de fracciones; (3b) corrección de dos mensajes; (4) verificación en el navegador contra la API real, hecha por el chat de planificación; (5) esta entrada.
- Restricciones dadas: no tocar `frontend/src/lib/http/http.js` ni `errors.js` (compartidos por todos los módulos), no tocar el backend, no tocar `.env.local`.

#### Propuesta generada por IA

- Etapa 1 (solo lectura): comparó campo por campo las tres respuestas del mock contra el servicio, los schemas Zod y la OpenAPI del backend, con ruta:línea. Conclusión: ninguna diferencia de forma (número y precio nulos, montos string, enlaces, filas de ventas con `fraccionId` y de cuotas sin `fraccionId` coinciden). Detectó: límite de 10 fracciones, ausencia de timeout, `parseApiError` que no muestra `errors[]` de un 400 `VALIDATION_ERROR`, y que los seeds del repo no crean ningún plan en ARS.
- Etapa 2: borró `reportes.mock.js`, `USE_MOCK`, `REPORTES_EN_MOCK` y `MOTIVO_MOCK`, quitó el parámetro `mockFn` de `getReporte` y las tres líneas de `VITE_REPORTES_MOCK` de `.env.example`. Lint sin cambios.
- Etapa 3: en `reportes.js` agregó un `AbortController` con plazo (`conPlazo`): 30 s para consultas y 60 s para exportación, que cubre también la lectura del cuerpo, y `jsonSeguro` para que un abort durante `res.json()` no se confunda con una respuesta vacía. `getFraccionesReporte()` pasó a devolver `{ fracciones, total }`; `useCatalogoFracciones` expone `truncado`; componente nuevo `AvisoFraccionesTruncadas`, usado en las tres vistas. Alternativas que descartó para llevar el total: colgarlo como propiedad del array y hacer una segunda request.
- Verificó con ejecución real que `parseApiError` deja pasar los mensajes de timeout sin reescribirlos.
- Confirmó que `useReporte` ya descarta respuestas viejas (patrón `cancelado`), así que el timeout no introduce una condición de carrera.

#### Validación humana

- Los dos mensajes de timeout iniciales decían "acotá el período" aun en Inventario, Cuotas vencidas y el catálogo de fracciones, que no tienen período. El texto salía del prompt de planificación, no de Claude Code. Se corrigió en la etapa 3b: "La consulta tardó demasiado. Probá de nuevo." y "La carga de fracciones tardó demasiado." (sin "Probá de nuevo" porque la vista lo muestra seguido de "Podés consultar … sin filtrar por fracción").
- El reporte de la etapa 2 no incluyó la salida del grep de cierre que se había pedido; se corrió en esta etapa (ver Resultado).
- Decisión de no ampliar el alcance: no se modificó el backend (límite de `/fracciones`), ni `errors.js` (detalle de 400), ni `http.js` (timeout global).
- Decisión de no agregar un aviso extra en Ventas por período sobre las tarjetas solo en USD: el recuadro "Otras monedas, informadas aparte" ya lo dice.

#### Decisión adoptada

El mock se elimina; Reportes usa siempre la API real. Timeout de 30 s (consultas) y 60 s (exportación), solo dentro de `lib/api/reportes.js`. Un aviso en pantalla cuando el backend informa más fracciones que las listadas, en lugar de tocar el límite del backend. La exportación a Excel con resultado vacío queda habilitada: genera un archivo que documenta la consulta y que no hubo filas.

#### Resultado

Verificado en el navegador (sesión de administrador, backend real en localhost:3000/api):
- Inventario: 47 lotes, 17 ofrecibles, cargó con la API real.
- `GET /fracciones` en la base local devolvió 8 fracciones (3, 4, 6, 7, 8, 11, 14, 15) y `total` 8: sin aviso. (Los seeds del repo crean solo 3.)
- Aviso de fracciones: con el total forzado a 12 en la respuesta, apareció "El selector muestra 8 de 12 fracciones. Las demás no se pueden filtrar desde esta pantalla." en Inventario, Ventas y Cuotas vencidas, con el mismo estilo de advertencia.
- Timeout con backend pausado (`docker pause` del contenedor del backend, hecho por la autora): `GET /reportes/cuotas-vencidas?moneda=USD` salió con `signal`, quedó sin respuesta y el navegador lo abortó con `AbortError` a los 30.002 ms. La pantalla mostró "La consulta tardó demasiado. Probá de nuevo." con el botón Reintentar. Antes se había probado también con un fetch colgado simulado (abort a los 30,08 s). Reintentar con el backend respondiendo: Cuotas vencidas USD → USD 213.833,34, 6 cuotas en 2 ventas, una sola request con 200 (mismas cifras que AI-035).
- Al cambiar la fracción sin regenerar apareció el aviso de que los filtros cambiaron.
- Estado vacío: Cuotas vencidas USD con Fracción 4 → USD 0,00, 0 cuotas en 0 ventas, "No hay registros para estos filtros", con Exportar habilitado. Ventas 01/01/2020–31/01/2020 → tarjetas en 0 y "0 ventas".
- Excel del vacío (`reporte-cuotas-vencidas_USD_corte-2026-11-26.xlsx`): hoja "Cuotas vencidas" solo con encabezados; "Totales" con saldo 0, 0 cuotas, 0 ventas y los tres tramos en 0; "Parámetros" con moneda USD, fracción 4 y "Filas exportadas: 0".
- Observación en Ventas 28/01/2026–26/11/2026: las tarjetas muestran 0 escrituras firmadas porque cuentan solo ventas en USD; la escriturada VEN-72-001 es en ARS (ARS 20.000,00) y figura en el recuadro "Otras monedas" y en la tabla. Es el comportamiento del contrato (ARS y USD nunca se suman).
- Lint: 163 problemas (`npx eslint src`, 113 errores y 50 advertencias) y 164 problemas (`npm run lint`, 114 errores y 50 advertencias), igual que la referencia anterior. Build (`npm run build`) correcto.
- Grep de cierre de la etapa 2 (`grep -rniI "REPORTES_MOCK\|REPORTES_EN_MOCK\|reportes\.mock\|USE_MOCK\|MOTIVO_MOCK\|simulad\|39\.6" frontend/src frontend/.env.example`): tres coincidencias, ninguna resto del mock — `Botones.jsx:31` es un comentario CSS ("borde interior simulado") sin relación con datos simulados; `RoleSwitcher.jsx:3` y `:9` son `VITE_AUTH_USE_MOCK`, del selector de rol en desarrollo, no de Reportes; `AvisoFraccionesTruncadas.jsx:2` menciona "39.6" a propósito, en un comentario que identifica la tarea.
- Las consultas aparecen duplicadas en desarrollo (por ejemplo /fracciones y /reportes/inventario al cambiar de pestaña): es React.StrictMode, que en desarrollo monta y desmonta cada componente dos veces a propósito; confirmado en `frontend/src/main.jsx`, que envuelve `<App />` en `<React.StrictMode>`. No ocurre en el build de producción.

No verificado:
- La consola del navegador: el registro empezó a capturar recién al final de la sesión, así que no hay una revisión completa de errores desde la carga.
- La exportación con resultado vacío se verificó leyendo el archivo; no se verificó la exportación de resultados vacíos de Inventario ni de Ventas.
- Con datos reales: lotes sin `numero` o sin `precio` (el frontend los maneja, pero la base local no los tiene).

Limitaciones conocidas:
- `GET /fracciones` devuelve como máximo 10 y trae todos los lotes de cada fracción (`include: { lotes: true }`) aunque el frontend solo use `id` y `numero`.
- `parseApiError` no muestra el detalle `errors[]` de un 400 `VALIDATION_ERROR`; los selects y `validarPeriodo` hacen improbable que ocurra.
- `http()` no tiene timeout; se resolvió solo dentro de `lib/api/reportes.js`.
- Los seeds del repo no crean ningún plan de pago en ARS (el único `PlanPago` sembrado es en USD): sin esos datos, un staging sembrado solo con los scripts no puede mostrar cuotas en ARS ni la sección de otras monedas en Ventas. Los registros en ARS usados en AI-035 no salen de ningún script de seed del repo.
- Antes de una demo conviene calentar el backend (primer pedido tras un arranque en frío).

#### Evidencia / archivos relacionados

- `frontend/src/lib/api/reportes.js`
- `frontend/src/lib/api/reportes.mock.js` (eliminado)
- `frontend/src/components/Reportes/useExportarReporte.js`
- `frontend/src/components/Reportes/useCatalogoFracciones.js`
- `frontend/src/components/Reportes/AvisoFraccionesTruncadas.jsx` (nuevo)
- `frontend/src/components/Reportes/VistaInventario.jsx`
- `frontend/src/components/Reportes/VistaVentas.jsx`
- `frontend/src/components/Reportes/VistaCuotasVencidas.jsx`
- `frontend/.env.example`
- AI-035
- `AI-DECISIONS.md`

### AI-042 — Política JWT y minimización del logger para preparar G4

**Fecha:** 2026-11-27
**Área:** Backend / seguridad / G4
**Herramientas:** Codex, Orca, Git, Jest y TypeScript

#### Problema

La preparación de staging necesitaba contrastar las rutas montadas con autenticación y reducir datos de entrada retenidos por el logger, sin confundir pruebas locales con seguridad operativa de Cloud Run.

#### Prompt / intención

Auditar JWT, RBAC, tenant, CORS y rate limiting; implementar correcciones acotadas en una rama independiente, preservar cambios al actualizar main y preparar una propuesta revisable sin publicar ni desplegar.

#### Propuesta generada por IA

Explicitar HS256 en emisión y verificación, exigir exp finito, registrar plantillas de ruta y probar las fronteras HTTP con fixtures sintéticos. Mantener la identidad y autorización vigentes desde DB; documentar por separado las limitaciones de IP y del store en memoria.

**Actualización P1 (2026-11-27):** preparar un helper puro exclusivo del login con modo explícito
`legacy|cloud-run-direct`, `legacy` predeterminado, candidato derecho XFF condicionado a H1 y
bucket constante `unverified` separado. Clasificar XFF duplicados como ambiguos, no cambiar
globalmente `trust proxy` y retirar IP/subred/key del log del limiter. Las solicitudes legítimas
clasificadas `unverified` impiden aprobar la activación; sin H1, el candidato puede ser manipulable.

**Actualización P2 (2026-11-27):** observador shadow exclusivo del login, desactivado por defecto,
igualdad completa en memoria contra egreso independiente precargado por operador y capacidad opaca
de un solo uso por caso. No aceptar esperado/compromiso/match del cliente ni inventar protocolo
criptográfico. Ocho campos categóricos, cupo y caducidad absoluta; no alterar limiter/extractor.

#### Validación humana

**Estado histórico de preparación T1, antes de integrar #375:** El coordinador autorizó auditoría, correcciones y commits locales. No aprobó todavía el código, C1, C3 ni exposición pública. C2 se aprobó por separado para reutilizar Firebase existente. La revisión cruzada de T1 queda propuesta para Nicolas, con contraste QA de Justina.

**Actualización P1 (2026-11-27):** el coordinador autorizó implementación, pruebas y commits locales;
revisó el patch favorablemente con observaciones y autorizó ajustes documentales/de verificación.
Esto no acredita H1 ni aprueba C1, publicación, despliegue, instrumentación o activación. La PR #375
fue integrada por el equipo en `16a278b60556bb027b90d76556656686224bb063`; el estado histórico
anterior de T1 no se traslada al nuevo experimento, cuya revisión/publicación siguen pendientes.

**Actualización P2 (2026-11-27):** PR #377 integrada en `4e1338ec6b5f425db8460a376327851c18d92211`.
El coordinador autorizó solo desarrollo y pruebas locales de observación, no push, PR, merge,
despliegue, configuración remota, fase O ni activación. H1 sigue siendo hipótesis; una coincidencia
local no acredita ingreso real. Revisión humana de publicación/despliegue permanece pendiente.

#### Decisión adoptada

**Estado histórico de preparación T1, antes de integrar #375:** Preparado en fix/g4-security sobre el canónico 7f5597b, con implementación revisable en 7ec446c. La aceptación JWT se endurece; se preservan rutas y roles, sin prometer compatibilidad con tokens fuera de la nueva política. Se corrigió la descripción de localhost explícito en FRONTEND_URL, sin cambiar CORS runtime.
Build, typecheck y 103 suites/3789 pruebas locales pasaron. No se ejecutó QA staging. C1 permanece bloqueado por identidad IP/topología, alcance operativo del rate limit y evidencia de plataforma. No se cambió trust proxy, IAM ni infraestructura. El código todavía no está integrado ni aprobado humanamente.

**Actualización P1 (2026-11-27):** implementación local `13ce4e700a0a0a87b00ba63a1cbd5e2d6446a67d`
en `fix/g4-login-client-ip`, desde `058a648a5d8d0f4456b43fdfaeab35e0a0449735`; documentación
en `7f0b8a60491297bad6ea24d7a0891ecf53611182`. Build/typecheck en Node v24.22.3 PASS;
105 suites/3837 pruebas PASS, 0 fallidas y 0 omitidas, con 82 focalizadas incluidas y L01–L21 locales.
No se observaron regresiones en esa selección; no hubo invocaciones ni modificaciones de staging.
Se conserva la política de 10 fallos/15min, MemoryStore y 429. H1 sigue sin acreditarse, el fallback
no acredita identidad y el estado en memoria no es persistente ni agregado entre procesos/revisiones.
No se acepta por inferencia ese riesgo operativo. C1 BLOQUEADO, C3 pendiente y T5 no iniciado.
Este seguimiento amplía AI-042 sin crear/reservar numeración nueva; PR #373/G5 no se modifica.

**Actualización P2 (2026-11-27):** implementado localmente desde `4e1338ec6b5f425db8460a376327851c18d92211`
en `feat/g4-login-ip-observer`, commit local `5c26092e8e51ec08ab6e285d7da4c839a7231eca`, sin nuevas dependencias ni recursos. Build/typecheck Node v24.22.3 PASS;
regresión 108 suites/4026 PASS, 0 FAIL y 0 SKIPPED, incluyendo 271 focalizadas P1/P2 y 189 nuevas P2.
La revisión detectó y corrigió un falso reconocimiento IPv4-mapped; 23 nuevas regresiones con
oráculos independientes reprodujeron 16 fallos antes de corregir /96. Los 4003 PASS previos son
históricos, no prueba de corrección. Seguridad ejecutó independientemente 189 P2 PASS.
QA verificó ese commit y los resultados post-fix, cerró el defecto y confirmó el mapeo de los
21 requisitos actuales sin repetir tests; no identificó otro bloqueante de implementación.
La revisión de agentes no constituye aprobación humana de integración ni de H1/campaña.
Se conserva legacy y la política de 10 fallos/15min. Capacidades/cupos solo por proceso, sink no
durable, posible retención de configuración y operador/harness de confianza son límites explícitos.
Sin eventos con IP/key/token/selector/hash; logging administrado de Run es frontera independiente.
No hubo validaciones remotas. H1 NO acreditada, C1 BLOQUEADO, C3 pendiente y T5 no iniciado.
Los riesgos de campaña, privacidad/retención, SHA/digest, IAM, costos y rollback no se aceptan por
inferencia. Este seguimiento conserva numeración y registros G5; no se crea otra decisión duplicada.

#### Evidencia / archivos relacionados

- Rama fix/g4-security; commit de implementación/verificación 7ec446cc3fdbe762786f8f2bdea0dd2b6cb3a365.
- Backend/src/middlewares/auth.middleware.ts, logger.middleware.ts; Backend/src/services/auth.service.ts.
- Pruebas JWT, rutas montadas, CORS, logger y fixtures; docs/cloud/g4/t1-security.md, propuestos en la rama T1.
- Refs #290 y #302; no se cierran por esta preparación.
- Seguimiento P1: Backend/src/utils/loginClientIp.ts, loginRateLimit.middleware.ts, config/env.ts y pruebas asociadas.
- docs/cloud/g4/c1-login-ip-experiment.md y docs/cloud/g4/ai/C1-IP.md; revisión previa a publicación, no prueba de ingreso real.
- P2: Backend/src/config/loginObservation.ts, middlewares/loginObservation.middleware.ts, routes/auth.routes.ts y pruebas de config/seguridad/HTTP.
- docs/cloud/g4/p2-observation-local.md y p2-observation-design.md; protocolo O propuesto, no ejecutado.


### AI-043 — Preparación Hosting y transporte HTTP del frontend para G4

**Fecha:** 2026-11-27
**Área:** Frontend / build / integración G4
**Herramientas:** Codex, Orca, Git, Vite, Node test runner, ESLint y npm audit

#### Problema

El frontend requería una configuración de Hosting reproducible y transporte coherente para JSON, multipart y descargas, preservando las llamadas de Reportes reales incorporadas en main.

#### Prompt / intención

Actualizar la preparación sobre main vigente, incorporar solo el sitio verificado, corregir observaciones, clasificar lint/audit y preparar commits/PR sin generar publicación con una API no aprobada.

#### Propuesta generada por IA

Configurar dist/fallback SPA y build:hosting con guardas, normalizar la base API y reutilizar HTTP autenticado para multipart y emisión de URLs firmadas. Mantener la descarga de almacenamiento fuera del transporte Bearer de API.

#### Validación humana

El coordinador autorizó correcciones/commits locales y aprobó reutilizar el sitio la-federala-staging-utn; mantuvo pendientes el contrato de acceso API, C1 y C3. No autorizó deploy, nueva app Firebase, clave Browser en el frontend ni PR/push. Revisión humana propuesta para Nicolas.

#### Decisión adoptada

Preparado en chore/g4-frontend-preparation sobre 7f5597b, con implementación verificada en 0630260. firebase.json fija únicamente el sitio existente, frontend/dist y fallback a index.html, sin rewrite de API ni endpoint inventado.
Nueve pruebas y build ordinario pasaron; build:hosting sin base API falló como guard esperado. Lint global conserva 112 errores/50 advertencias preexistentes y cero mensajes nuevos frente al canónico; audit reportó 15 paquetes de desarrollo afectados y cero al omitir desarrollo. No se aplicó audit fix ni se alteró el lockfile. Estos resultados no certifican cadena de suministro, navegación real ni QA staging. El código sigue pendiente de revisión e integración.

#### Evidencia / archivos relacionados

- Rama chore/g4-frontend-preparation; commit de implementación/verificación 0630260bd34df2083c0d86526279fcb2008f4d94.
- firebase.json; frontend/config/hosting.js, vite.config.js, src/lib/http/http.js, src/lib/api/archivos.js y tests/preparation.test.mjs.
- docs/cloud/g4/t2-frontend.md, propuesto en T2; evidencia detallada de lint/audit privada.
- Refs #290; sin cierre ni publicación.

### AI-044 — Asociación Firebase, inventario C2 y reutilización del sitio existente

**Fecha:** 2026-11-27
**Área:** Cloud / arquitectura G4 / gobernanza
**Herramientas:** Codex, Google Cloud SDK, APIs REST de control, Cloud Audit Logs, documentación oficial y GitHub CLI

#### Problema

Firebase no podía inventariarse con sus APIs deshabilitadas. La asociación posterior podía generar efectos automáticos adicionales y no tenía una reversión completa; debía distinguirse de autorización de despliegue.

#### Prompt / intención

Preparar checkpoints humanos, habilitar únicamente las dos APIs inicialmente autorizadas, realizar intentos únicos de asociación cuando se autorizaron y auditar en lectura el resultado final completado por el responsable desde consola.

#### Propuesta generada por IA

Capturar baselines sanitizados y operaciones, comparar IAM/APIs/claves/labels/billing, evaluar la creación implícita del sitio y separar los controles C1/C2/C3. Preferir la arquitectura original Hosting → API HTTPS Cloud Run con JWT/RBAC → PostgreSQL privado, condicionada por seguridad.

#### Validación humana

El responsable autorizó las dos APIs, luego los efectos automáticos de asociación, incluido eventual sitio implícito, y aceptó la falta de reversión completa. Dos solicitudes REST autorizadas separadamente fueron rechazadas por términos; no hubo reintentos automáticos.
El responsable completó después la asociación en Firebase Console con Analytics desactivado. El coordinador validó C2 y aprobó reutilizar proyecto/sitio la-federala-staging-utn, mantener billing y Blaze y no crear sitios/apps innecesarios. No aprobó exposición Run, despliegue, C1/C3 ni cambios manuales de IAM.

#### Decisión adoptada

Auditoría independiente confirmó FirebaseProject ACTIVE y mismos ID/número/billing; APIs 57→67, cuenta Admin SDK nueva, dos vinculaciones administradas, Browser key con restricciones por API y labels. El sitio DEFAULT_SITE coincide con el preferido y tiene solo live, sin versiones/releases/apps/dominios personalizados; no se encontró vínculo Analytics. No se habilitaron las dos APIs de la previsión documental que siguieron DISABLED.
Reutilización del sitio aprobada humanamente; revisión de alcance de roles y restricciones de la clave pendiente, sin remediación automática ni uso de valores de claves. T3 actualizó el inventario sin nuevas llamadas Cloud. La propuesta de desactivar Invoker IAM check solo tras C1/C3 y autorización de exposición sigue pendiente; no se adoptó ni implementó como acceso actual.

#### Evidencia / archivos relacionados

- docs/cloud/g4/t3-platform.md; auditorías sanitizadas y metadatos detallados bajo custodia privada del coordinador.
- Rama docs/g4-platform-proposal; entrega T3 99b42ce06c091928b05eda584db97cc28454abed, anterior a esta consolidación.
- Proyecto la-federala-staging-utn, número 28822223940. Auditoría de asociación finalizada el 27/11/2026 18:24 UTC.
- Refs #290; asociación y sitio vacío no cumplen login, navegación ni recarga SPA.

### AI-045 — Matriz QA de G4 alineada con contratos vigentes

**Fecha:** 2026-11-27
**Área:** QA / contratos / documentación G4
**Herramientas:** Codex, Orca, GitHub CLI en lectura y validación documental Python

#### Problema

La preparación de #302 debía distinguir escenarios futuros de pruebas ejecutadas, corregir discrepancias documentales y reflejar las reglas comerciales y Reportes reales del main vigente.

#### Prompt / intención

Actualizar matriz/escenarios y dependencias, corregir la fila RBAC de sustitución de archivos y preparar commits revisables sin fixtures ni ejecución sobre staging.

#### Propuesta generada por IA

Conservar 52 casos parametrizados por rol/tenant, separar UI/API/transporte/persistencia, incorporar variantes concurrentes y definir evidencia/autorización por caso. Resolver DOC-06 según servicio/OpenAPI y REP-03 según el contrato de XLSX vacío.

#### Validación humana

El coordinador autorizó correcciones documentales y commits locales, incluida la fila RBAC, sin cambiar permisos/runtime ni ejecutar QA. Propuso revisión de Justina y coordinación de Santiago. #302 y sus cinco bloqueadores abiertos no fueron cerrados por esta preparación.

#### Decisión adoptada

Preparado en docs/g4-qa-matrix sobre 7f5597b, con entrega aed01a0. Se corrigió sustitución a BOLETO/ESCRITURA/OTRO/PLANO, TECNICO solo PLANO, sin permitir IMAGEN por inferencia. Se documentó XLSX vacío válido y variantes actuales de reservas/promociones/ventas/pagos/lotes y Reportes 39.6.
Validación documental pasó: 52 IDs, 10 columnas completas y 49 enlaces. Todos los casos siguen PREPARADO / NO EJECUTADO, con cero PASS funcionales. C1/C3, autorizaciones y ejecución integrada siguen pendientes. No se ejecutaron scripts de aplicación ni se modificaron datos o infraestructura. La observación upstream reemplazo-plan/pago no se declara corregida.

#### Evidencia / archivos relacionados

- Rama docs/g4-qa-matrix; entrega documental aed01a0fc7d9e9d5213c82f7ba8fcccdc876c95d.
- docs/qa/g4/matriz-g4.md, escenarios-g4.md y docs/architecture/matriz-rbac.md, propuestos en T4.
- Refs #290 y #302; evidencia documental privada, sin inferir cumplimiento staging.


#### Seguimiento local T4 final — 28/11/2026

Recuperación selectiva de la preparación histórica 4f274f083099e86186bcd653a4d70182880259a4 (base 52a1d3), preservada sin modificaciones. Nueva rama exclusiva test/g4-qa-preparation inicialmente sobre f6fea9415c6cb100b4e9abe1f0cb8bb80b097c1c; al integrarse #378, coordinación autorizó respaldar 3150091539fd41caa1096dd7c3cf7b475ab34d5f en backup/g4-t4-preparation-3150091 y rebasar solo el commit documental sobre main 6db0d42114af9fa515858f1155cb93d40898fb17, confirmado en GitHub; T1/T2 y P1/P2 integrados. Se conservan los 52 IDs, se agregan clasificación/criticidad/automatización y estados separados, variante 429, JWT HS256/exp finito y transporte ya integrado. Se porta solo la corrección RBAC establecida por código/OpenAPI, sin cambios runtime ni nuevos permisos.

Documentos: docs/qa/g4/matriz-g4.md, escenarios-g4.md y auditoria-preparacion.md. La auditoría enlaza automatización existente parcial y gaps; no se agregan tests espejo ni fixtures ejecutables. Validación local exclusivamente documental; aplicación/build/typecheck/suites SKIP por docs-only. 52 PREPARADO / NO EJECUTADO; staging BLOQUEADO C1/C3, cero PASS funcionales. C2 completo, C4 ejecución pendiente; O y T5 fuera del alcance. #373 sigue externo/OPEN, sin importar código. #378 ya integrado: delta contractual/servicio/ruta/limiter y tests inspeccionados; 7 variantes adicionales de resumen ligadas a los IDs previos y contadas aparte, todas P/NE, sin IA real ni staging. AI-046 preservado íntegro y sin duplicar IDs.

La instrucción de coordinación autoriza preparación/commits/borrador local, no aprobación técnica humana ni publicación. Justina propuesta como revisora distinta del autor; sin asignación/review solicitado. Refs #302 y #290; sin cierre, push, PR, merge, despliegue ni cambios Projects. Se conserva íntegro el registro histórico de AI-045 y las demás entradas, incluida AI-042; este seguimiento no atribuye aprobación humana al nuevo diff.

### AI-046 — Endpoint POST /api/reportes/resumen: entrada, validación de cifras, límite diario y log (40.3, CCLF-37)

**Fecha:** 2026-11-27
**Área:** Backend / Reportes + IA / OpenAPI
**Herramientas:** Claude Code

#### Problema

La 40.2 (AI-039, #370) dejó el servicio `aiSummary`, que llama a Gemini y solo garantiza un objeto JSON. Faltaba el "Resumen para la reunión" de la V4: el endpoint, el armado de la entrada con los 3 reportes, la validación del esquema y de que cada cifra de la salida esté en la entrada, el límite de 20 resúmenes por usuario por día, el log de tokens y latencia, y el status del 502 `AI_UNAVAILABLE` en la OpenAPI (AI-033 lo dejó pendiente para esta tarea).

#### Prompt / intención

Tarea 40.3: `POST /api/reportes/resumen` con body Zod estricto `{ desde, hasta, fraccion?, moneda }`, entrada solo con agregados (sin filas ni datos personales), validación de la salida (esquema, cifras, sin porcentajes ni emails) con 502 si falla, límite de 20 por usuario por día de Buenos Aires sin depender de la IP (AI-042, #377), una línea de log JSON por resumen sin contenido y la operación en la OpenAPI. Tests sin red con el cliente de `@google/genai` mockeado y los fakes de Prisma (REP-A6 y REP-A7). Sin tocar el frontend, `trust proxy` ni el rate limit del login.

#### Propuesta generada por IA

- **Body** (`bodyResumenSchema`): `z.strictObject` con las reglas del período de ventas (las dos reglas pasaron a `conReglasDePeriodo`, compartida con `queryReporteVentasSchema`, sin cambiar sus mensajes), `fraccion` con `idDelBody` y `moneda` con `z.enum(Moneda)`. Una clave desconocida da 400 `VALIDATION_ERROR` con `field: ''`.
- **Entrada** (`armarEntradaResumen`): los 3 services en paralelo con los filtros del body. `corte` y `periodo` salen de ventas. `porFraccion` suma `saldoPendiente` de las filas de cuotas vencidas por número visible de fracción, en `Prisma.Decimal`, con 2 decimales y claves en orden numérico.
- **Validación de la salida** (`reporteResumen.salida.ts`): esquema Zod (`texto` y `detalle` no vacíos, `tema` del enum, `enlace` que matchea `^/reportes([/?#]…)?$` sin `//`, `\`, `..` ni espacios, `datosFaltantes[]` de strings). Las cifras se revisan en `texto`, `puntos[].detalle` y `datosFaltantes[]`. Primero se reconocen las fechas completas (`2026-11-20`, `20/11/2026`), que tienen que ser fechas de la entrada. Después cada número se normaliza a su forma canónica sin ceros sobrantes (`255000.00` = `255.000,00` = `255000`) y se compara con el conjunto de números de la entrada (valores, montos, claves de `porFraccion` y partes de fechas). Rechaza `%`, "por ciento" y emails. El resultado da solo el motivo (`esquema`, `email`, `porcentaje` o `cifras`) y la cantidad de cifras rechazadas, nunca cuáles.
- **Límite diario** (`resumenDailyLimit.middleware.ts`): store en memoria con key `req.user.id` y el día de `fechaCorte` (Buenos Aires). Va después de `validate`, así un 400 no consume cupo. Reserva el cupo antes de seguir, así dos pedidos simultáneos no pasan el límite. Si fallan los reportes antes de llamar a la IA, el controller lo devuelve con `liberarCupoResumen`. Al superar el límite responde 429 `TOO_MANY_REQUESTS` con `Retry-After` en segundos hasta las 00:00 de Argentina. Tiene `reset()` para los tests.
- **Log** (`reporteResumen.service.ts`): una línea JSON por resumen (`severity`, `message: '[AI_SUMMARY] resumen'`, `resultado`, `motivo`, `cifrasRechazadas`, `rol`, `modelo`, `versionModelo`, `tokens`, `latenciaMs`, `latenciaIaMs`), en `console.log` (INFO) o `console.error` (ERROR). Logger, reloj, generador y armado de la entrada se inyectan. Si la IA falla, el motivo técnico ya lo registra `aiSummary` (40.2) y no se duplica. Una falla inesperada de la IA que no sea `AiUnavailableError` también responde 502.
- **OpenAPI**: operación `resumenReportes` con `x-roles`, `security`, `requestBody` (`ReporteResumenRequest`), 200 (`ReporteResumenResponse`, con un ejemplo que pasa la validación de cifras con la entrada de la V4), 400 (`ReporteResumenBadRequest`), 401, 403, 413, 429 (`ReporteResumenTooManyRequests` con `Retry-After`), 500 y 502 con el ejemplo `AiUnavailable`. Se actualizaron las descripciones de `ErrorCode` y de `AiUnavailable`. Conteo de operaciones de 84 a 85 en `openapi.contract.test.ts` y `mounted-routes.auth.test.ts`.

#### Validación humana

La autora revisó el diff antes de commitear y está de acuerdo con las decisiones adoptadas (key por usuario, store en memoria, día de Buenos Aires, qué cuenta para el cupo y reglas de cifras). Queda pendiente la revisión cruzada en la PR.

#### Decisión adoptada

- **Key por usuario, no por IP:** la identidad por IP no está validada en Cloud Run (AI-042, C1 bloqueado) y el resumen siempre tiene `req.user`. No se tocó `trust proxy` ni `loginRateLimit.middleware.ts`.
- **Store en memoria:** misma limitación que el login (AI-042). Se pierde al reiniciar y no se comparte entre instancias ni revisiones: con N instancias, el máximo real es 20 × N. Alcanza para acotar costo y abuso en el uso previsto; un store compartido queda fuera de alcance.
- **Día de Buenos Aires:** el cupo se reinicia a las 00:00 de Argentina (`fechaCorte`), el mismo día de corte de los reportes. Solo se guardan los contadores del día en curso.
- **Qué cuenta para el cupo:** cada pedido que llega a la IA, salga bien o mal (también un 502 por salida inválida o por timeout). No cuentan el 400 del body, el 401, el 403 ni un 500 de los reportes antes de llamar a la IA.
- **Reglas de cifras:** fechas completas contra las fechas de la entrada. Números en los dos formatos, comparados en forma canónica. Un número con un solo separador y 3 dígitos después (`7.200`, `1,500`) es ambiguo y se acepta si cualquiera de las dos lecturas está en la entrada. **Se aceptan día, mes y año sueltos** de las fechas de la entrada ("del 1 al 20 de noviembre de 2026"), porque es como se escribe un período en una oración. Costo asumido: un número inventado que coincida con uno de esos (por ejemplo 20) pasa. Sin porcentajes ni emails.

#### Resultado

- Backend, Node v22.16.0: `npm run build` OK (`prisma generate`, `tsc` y copia del cliente; sin el EPERM de AI-037/AI-039) y `npm run typecheck` OK.
- `npx jest` en paralelo: 111 suites y 3966 tests PASS, sin fallos preexistentes ni timeouts. No hizo falta `--runInBand`.
- Tests nuevos: 100 en 3 suites. La suite HTTP del resumen (33 tests) pasó en 4 corridas, incluida la suite completa y el caso de timeout con `setTimeout` simulado.
- Paridad OpenAPI y contratos de reportes PASS con 85 operaciones.
- Prueba manual local de la autora desde Postman contra Vertex AI real (ADC): el endpoint respondió correctamente. REP-A6 y REP-A7 en staging con datos sintéticos siguen pendientes.

#### Evidencia / archivos relacionados

- `Backend/src/validations/reporte.validation.ts`
- `Backend/src/services/reporteResumen.service.ts`, `Backend/src/services/reporteResumen.salida.ts`
- `Backend/src/middlewares/resumenDailyLimit.middleware.ts`
- `Backend/src/controllers/reporte.controller.ts`, `Backend/src/routes/reportes.routes.ts`
- `Backend/documents/documentacionApi.yaml`
- `Backend/tests/unit/routes/reportes.resumen.routes.test.ts` (REP-A6, REP-A7, permisos, body y límite)
- `Backend/tests/unit/services/reporteResumen.salida.test.ts`, `Backend/tests/unit/services/reporteResumen.service.test.ts`
- `Backend/tests/unit/openapi/openapi.contract.test.ts`, `Backend/tests/unit/security/mounted-routes.auth.test.ts`
- `AI-DECISIONS.md`

### AI-047 — Panel "Resumen para la reunión" en la pantalla de Reportes (40.4)

**Fecha:** 2026-11-28
**Área:** Frontend / Reportes + IA
**Herramientas:** Claude Code (implementación por etapas) y Claude (planificación de etapas, redacción de prompts y revisión de cada reporte)

#### Problema

El endpoint `POST /api/reportes/resumen` (40.3, AI-046) ya estaba en `main`, pero la pantalla de Reportes no lo consumía. Faltaba el panel que pide los filtros, llama al endpoint y muestra el resumen con sus temas, los datos faltantes y el aviso de que lo generó una IA, sin romper los tres reportes que ya funcionan.

#### Prompt / intención

Tarea 40.4 dividida en etapas chicas, cada una con archivos permitidos, contrato (CCLF-37 V4) y criterio de terminado, y con `git add`, `commit` y `push` prohibidos para Claude Code. La etapa 1 fue solo lectura. Después: panel base (2), cliente `getResumen`, formulario y estados (3), ubicación y diseño de la pantalla (4, 4b, 5 y 5b) y ajuste de las tarjetas KPI (5c y 5d). Cada reporte se revisó contra el código y se verificó en el navegador antes de habilitar la etapa siguiente.

#### Propuesta generada por IA

- **Cliente** (`lib/api/reportes.js`): `getResumen` con el patrón B (lanza en `!res.ok`, mensajes del backend intactos para 429 y 502) y un timeout propio de 45 s.
- **Panel** (`PanelResumen.jsx`): `useReporte` con `getResumen` de fetcher, formulario `FiltrosReporte` con el texto del botón configurable, estados de carga, error y reintento, y resultado con "En pocas palabras", "Temas sugeridos para tratar", "Datos que faltan" y pie con modelo y fecha de corte.
- **Ubicación inicial:** un Offcanvas (panel lateral que se abre con un botón).
- **Enlaces de los temas:** usar el campo `enlace` que devuelve el modelo.

#### Corrección humana

- **Ubicación:** la propuesta inicial del Offcanvas se descartó. La autora pidió que el resumen estuviera siempre a la vista al costado del reporte, como en el boceto, y no escondido tras un botón ni al final de la página (donde obligaba a scrollear todo el inventario). Se reemplazó por una columna lateral fija desde 992 px, apilada debajo de esa medida, con un botón "Ocultar resumen" y el panel sticky.
- **Parámetros del resumen:** la autora pidió que al generar desaparezcan los filtros y quede solo el resumen. Se agregó el estado colapsado con una línea de filtros aplicados y "Cambiar filtros".
- **Fallas detectadas en las pruebas manuales de la autora**, y corregidas: en Cobranzas el resumen saltaba a la izquierda y el botón de ocultar dejaba de funcionar (la regla `display` perdía contra otra de igual especificidad), y el valor de "Saldo vencido" se cortaba contra el borde.
- **Errores de las propuestas de la IA, corregidos al revisar:** el breakpoint de 1280 px nunca se activaba en la pantalla de la autora (se usó 992 px), y un `flex` mal elegido dejaba al reporte en 204 px de ancho.

#### Decisión adoptada

- **Enlaces derivados del tema, no del modelo:** se midieron 3 ejecuciones reales y el modelo devolvió siempre `enlace: "/reportes"`, sin apuntar a un reporte concreto. El frontend ignora ese campo y arma el destino con una constante por `tema` (Inventario, Comercial y Cobranzas hacia `?reporte=inventario|ventas|cuotas-vencidas`). Un tema desconocido no genera enlace. Así la navegación no depende de lo que escriba el modelo.
- **Filtros propios del panel:** el panel tiene su propio período, moneda y fracción (por defecto, últimos 30 días y USD), independientes de los de las pestañas. Los enlaces llevan a la vista sin trasladar filtros, porque las vistas todavía no leen filtros desde la URL.
- **Timeout de 45 s:** el endpoint corre 3 reportes y luego Gemini, y la IA tiene su propio límite de 15 s en el backend. En la prueba local el total fue de 4,9 s (Gemini 4,0 s). El tope del cliente deja margen sin colgar la pantalla.
- **Tarjetas KPI con fuente fluida:** `clamp(20px, 10cqi, 34px)` sobre un `container-type` en la tarjeta, porque con el panel abierto el reporte se angosta. Entran los montos medidos hasta `ARS 2.138.333.400,34`.
- **Catálogo de fracciones duplicado:** el panel pide el catálogo de fracciones por su cuenta, aunque la vista del reporte activo ya lo pida; `useCatalogoFracciones` no tiene caché, así que con el panel abierto hay dos `GET /fracciones`. Se aceptó la llamada duplicada para no refactorizar el estado de la pantalla a ocho días de la entrega.
- **Transparencia hacia el usuario:** el pie dice "Generado con {modelo} · Datos al {corte}" y "Resumen generado por IA. Verificá las cifras en los reportes."

#### Resultado

- `npm run lint`: 162 problemas (112 errores y 50 advertencias), igual que la línea base de `main`; sin problemas nuevos. El frontend no tiene tests automatizados, así que la verificación fue manual.
- Manual en Chrome (`localhost:5173`) contra el backend local con Vertex AI real por ADC: el resumen se genera y se muestra; la columna lateral, el botón de ocultar y el reflujo funcionan en Inventario, Ventas y Cuotas vencidas a 1234 px; las tarjetas KPI no se cortan con los valores de prueba (hasta 10 dígitos enteros).
- Medido en una prueba local: 683 tokens de entrada y 386 de salida.

#### Limitaciones

- Un saldo vencido de 11 o más dígitos enteros sigue cortándose en la tarjeta KPI, con o sin panel.
- No hay tests automatizados del frontend.
- Los errores 429 y 502 no se forzaron manualmente en la interfaz; sus mensajes llegan desde el backend.
- El modelo que devuelve el backend es el alias (`versionModelo` coincide con el alias); fijar la versión exacta con `AI_SUMMARY_MODEL` queda para el ADR de 40.6.
- Pendientes de 40.5: evaluación de 3 sets con 10 ejecuciones, y REP-A6 y REP-A7 en staging.

#### Evidencia / archivos relacionados

- `frontend/src/lib/api/reportes.js`
- `frontend/src/components/Reportes/PanelResumen.jsx`
- `frontend/src/components/Reportes/FiltrosReporte.jsx`
- `frontend/src/pages/Reportes.jsx`, `frontend/src/pages/Reportes.css`
- `AI-DECISIONS.md`


### AI-048 — Estado de QA local al 27/11 y regresión sobre main

**Fecha:** 2026-11-27
**Área:** QA / documentación
**Herramientas:** Claude (chat) para consolidar el registro de QA (Excel), correr la regresión en el navegador y armar el prompt; Claude Code para redactar el documento.

#### Problema

Falta un registro versionado del estado de QA local antes de staging.

#### Prompt / intención

Documentar el estado de QA funcional en local al 27/11 (métricas del registro por módulo, regresión por API y en el navegador, bugs y pendientes de staging) y dejar listo un PR que cierre los issues #299 y #300 y referencie, sin cerrarlos, los issues #301 y #302. Solo documentación, con el formato de los documentos de QA existentes.

#### Propuesta generada por IA

Documento de estado con métricas, bugs y pendientes de staging (`docs/qa/estado-qa-local-2026-11-27.md`):
- Registro de la guía (341 casos): 187 PASS, 0 FAIL y 154 sin ejecutar, con el detalle por módulo.
- Regresión del 27/11: `qa:api` 38/38 PASS con restauración OK, y prueba en el navegador de acceso, archivos y reportes.
- Bugs: 28 registrados; 23 corregidos o validados, 3 descartados por decisión del equipo y 2 abiertos (bug 13 y bug 28, ambos P3).
- Pendiente en staging: casos con storage real (#301), recorridos E2E-01 a E2E-16 (#302) y cuatro observaciones a verificar.
- Base de código verificada con el reflog: `main` local pasó a `4e1338e` (incluye #375, #376 y #377) a las 20:38 del 27/11, antes de la corrida de `qa:api` (resultados generados a las 20:54).

#### Validación humana

Justina comparó los números con el Excel de QA y con la corrida de `qa:api` del 27/11 (38/38), y aprobó los re-tests de los bugs 8, 10, 12 y 16. Confirmó que el backend QA se reinició después del pull, así que la corrida incluye la #377.

#### Decisión adoptada

Se versiona el estado de QA local en un documento con métricas, bugs y pendientes. El PR cierra los issues 299 y 300, y los issues 301 y 302 quedan abiertos hasta verificar con storage real y los recorridos E2E en staging.

#### Evidencia / archivos relacionados

- `docs/qa/estado-qa-local-2026-11-27.md`
- `docs/qa/resultados/api-permisos-2026-11-27.md` y `docs/qa/resultados/api-permisos-2026-11-27.csv`
- `docs/qa/preparacion-entorno-qa.md`
- `AI-DECISIONS.md`

### AI-049 — Integración continua con GitHub Actions: backend, frontend e imágenes Docker

**Fecha:** 2026-11-26
**Área:** CI/CD / Backend / Testing / Seguridad
**Herramientas:** Claude Code (VS Code) + Docker Desktop

#### Problema

El repositorio no tenía workflows: las validaciones del backend dependían de que cada integrante las corriera a mano antes del PR, y los tests de integración (constraints, locks y carreras sobre PostgreSQL real) casi nunca se ejecutaban. Con varias líneas de trabajo en paralelo (frontend, reportes, QA), hacía falta un control automático en cada PR sin tocar la infraestructura de GCP.

#### Prompt / intención

Implementar G5.2: un workflow que valide los PRs hacia `main` con `npm ci`, `typecheck`, `build`, `npm test` y `test:integration` sobre PostgreSQL 17 descartable, aplicando las migraciones existentes con `prisma migrate deploy`. Sin despliegues, sin GCP, sin secretos, sin `pull_request_target`, permisos mínimos, sin actions de terceros innecesarias y sin modificar `package.json`, el lockfile ni el código de negocio. Tomar como referencia el CI de MAPS sin replicar su complejidad. Sin commits ni PR.

#### Propuesta generada por IA

- Un solo job en `ubuntu-24.04` con Node 24 (`actions/setup-node@v7`, cache npm) y un service `postgres:17-alpine` con health check `pg_isready`. Del CI de MAPS se tomaron el health check entre comillas, `timeout-minutes` y el cache por `cache-dependency-path`. Se agregaron `permissions: contents: read`, `concurrency` por PR y `persist-credentials: false`.
- Orden: `npm ci` → `typecheck` → `build` → `npm test` → `prisma migrate deploy` → `test:integration`. Los pasos sin base fallan primero. Las migraciones van justo antes de la integración y reciben `DATABASE_URL`/`DIRECT_URL` solo en su step. `tests/integration/setup.ts` ya deriva ambas de `TEST_DATABASE_URL`.
- Filtro `paths` (`Backend/**` y el workflow) para no correr en PRs de frontend o documentación.
- Un único usuario dueño de la base descartable, porque los tests de integración usan `TRUNCATE`. No se reproducen los roles de staging.
- Actions oficiales por tag de major, sin fijarlas por SHA, para mantener la simplicidad.
- Alinear `docs/development/setup-local.md` a `postgres:17-alpine` y documentar el CI en `docs/development/ci-backend.md`.

#### Validación humana

- El alcance y las restricciones los fijó la persona responsable antes de la implementación.
- Pendiente: revisión del workflow y primera ejecución real en un PR hacia `main`.

Validaciones que ejecutó la IA durante la sesión:

- Host (Windows, Node 24.13.0) sobre `f44c287`: `npm ci`, `typecheck` y `build` OK; `npm test` con 99 suites y 3522 tests en verde.
- Parseo del YAML con chequeos estructurales: trigger, permisos, concurrency, PostgreSQL 17, health check, Node 24, solo actions oficiales y sin secretos ni GCP.
- `actionlint` no se pudo correr: la descarga de su imagen Docker fue bloqueada por la política de permisos de la sesión.
- Emulación del job en contenedores limpios (`git archive` del commit, `node:24-bookworm-slim` y `postgres:17-alpine` con el mismo health check), ejecutando los `run` extraídos del YAML:
  - Con los 8 CPUs de la VM (7 workers de Jest), varias suites vencieron el timeout por defecto de 5 s por saturación (885 % de CPU).
  - Limitado a 4 CPUs, como el runner (`--cpuset-cpus`, 3 workers): `npm ci`, `typecheck` y `build` OK; `npm test` con 98 de 99 suites (3521 de 3522 tests). Falló por timeout `files.errors.routes.test.ts` › `LIMIT_FILE_SIZE`, que sube 20 MB en memoria; el mismo archivo aislado pasó (9 de 9).
  - En otra corrida limpia: `prisma migrate deploy` aplicó las 69 migraciones desde cero y `test:integration` pasó 4 suites y 21 tests.
- No se modificaron tests: el riesgo de timeout queda documentado para contrastarlo con la primera ejecución real en GitHub.

#### Decisión adoptada

Pendiente de validación humana en el PR. Se propone el workflow `Backend CI`, no obligatorio para merge hasta comprobar ejecuciones estables en GitHub.

#### Seguimiento B2 — 2026-11-28

- Primera ejecución real: el workflow original pasó en GitHub sobre `2d289ba` ([run 46054271291](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/46054271291)). Fue antes de integrar main `6cc1887`.
- Al integrar main, `npm run typecheck` falló con TS2550 en `tests/unit/routes/reportes.resumen.routes.test.ts` (`.at(-1)` con target ES2020). `npm test` no lo detectaba porque ts-jest transpila sin chequear tipos (`isolatedModules`). Se reemplazó por indexado con `length - 1`, que mantiene la semántica y las aserciones, sin cambiar el target ni el código de negocio.
- El issue #291 pide Prisma generate y validate explícitos. Se agregaron como pasos visibles: el `postinstall` de `@prisma/client` oculta su salida y no corta `npm ci` si falla. `validate` usa la URL ficticia del runner. El `prisma generate` que repite `npm run build` se conserva porque es el contrato del build. Se agregó `CHECKPOINT_DISABLE=1` para que Prisma CLI no consulte su servicio de versiones.
- Los cambios de JWT, observación de IP y Vertex AI que trajo main no agregan variables al CI. Los tests mockean `@google/genai`, `@google-cloud/storage` y `@supabase/supabase-js`, y toda la secuencia corrió en una red Docker sin salida a Internet.
- Validación local: Windows con 114 suites y 4155 tests en verde. En Linux con 4 CPUs y sin egress, migraciones (69) e integración (4 suites, 21 tests) OK. En cada corrida unitaria un test distinto venció el timeout de 5 s y pasó aislado; se atribuye a la contención de CPU local (el runner corrió la suite en 12 s). No se modificaron timeouts ni workers.
- Pendiente: la ejecución remota del workflow actualizado y la revisión humana.

#### Seguimiento B3 — 2026-11-28

- Se agregó `Frontend CI` (`.github/workflows/frontend-ci.yml`) para el criterio de #291 "frontend lint/build según baseline acordado sin lint masivo". Es un workflow aparte del backend, con concurrencia propia y la misma base de seguridad. Pasos: `npm ci`, ESLint sin errores nuevos, `test:preparation`, `build`, comprobación de que el guard de Hosting rechaza un build sin URL, `build:hosting` con `https://api.example.invalid/api` y verificación del bundle.
- El lint global sigue con 112 errores y 50 warnings heredados de main. Se tomó como criterio la práctica ya usada en los PRs y en G4/T2 (sin hallazgos nuevos respecto de `main`, comparando por archivo, regla y mensaje) y se automatizó con `frontend/scripts/lint-baseline.js` y `frontend/eslint-baseline.json`, sin dependencias nuevas. Se descartaron:
  - las supresiones nativas de ESLint: cuentan por archivo y regla, y en la prueba un error nuevo pasó al corregir otro del mismo archivo y regla;
  - el lint solo de archivos modificados: falla por la deuda previa de esos archivos;
  - el `continue-on-error`: oculta el resultado.
- Las pruebas sintéticas del baseline cubrieron 11 casos: error nuevo, compensado en el mismo archivo o en otro, mensaje repetido, `--prune`, sintaxis, configuración rota y baseline inválido. Todos dieron el resultado esperado y los cambios se revirtieron.
- Validación local: Windows y Linux (`--network none` después de `npm ci`, checkout LF). Los `run` del workflow pasaron todos, `test:preparation` dio 9 de 9 y un `.env.local` plantado no llegó al bundle de Hosting. Se borró el `frontend/dist` local para no dejar un artefacto publicable con la API ficticia. Ese `dist` era preexistente y estaba ignorado por Git, así que se reemplazó al hacer el primer build.
- Pendiente: la ejecución remota y la revisión humana del mecanismo de baseline.

#### Seguimiento B4 — 2026-11-28

- Se agregó `Docker CI` (`.github/workflows/docker-ci.yml`) para el criterio "build backend y Docker" de #291. Construye los targets reales de `Backend/Dockerfile`: `runtime` (servicio web y Job de vencimientos, que reutiliza la imagen con otro comando) y `migrate`. Usa `--platform linux/amd64`, la plataforma de las imágenes de staging, con el Docker del runner, sin actions extra, sin login, sin push y sin OIDC.
- Valida metadatos (usuario `node`, CMD, sin ENV sensibles, sin las URLs dummy del build en el historial) y contenido: Node 24, cliente Prisma, sin Prisma CLI en runtime según AI-023, mismas migraciones que el repositorio y sin archivos sensibles por nombre. Las migraciones se aplican con la imagen sobre PostgreSQL 17 en una red `--internal`, con reejecución sin pendientes ni duplicados. El Job corre con la imagen runtime contra esa base. El servidor arranca con `--network none` y configuración de producción ficticia, y se comprueban `/health` y el cierre con SIGTERM. Limpieza con `if: always()`.
- No se modificó el Dockerfile: no se encontró ningún defecto contra el contrato vigente. Las imágenes miden 167,5 MB (runtime) y 211,0 MB (migrate); el build en frío local tarda 263 s y 150 s.
- Al revisar los propios checks se corrigieron dos `[ cond ] && echo` que bajo `-e` no fallaban, y un `order by 1 collate "C"` inválido. Pruebas negativas con imágenes derivadas (root, `.env`, Prisma CLI, credenciales ADC): las cuatro detectadas.
- Pendiente: la ejecución remota y la revisión humana. Publicación, WIF, escaneo de vulnerabilidades y despliegue corresponden a G5.4.

#### Seguimiento B5 — 2026-11-28 (auditoría)

- Título actualizado para reflejar el alcance real. Antes: "Integración continua del backend con GitHub Actions". El contenido anterior se conserva.
- Revisión independiente de los tres workflows, con evidencia: `actionlint` 1.7.12 y ShellCheck 0.11.0 (imagen oficial `rhysd/actionlint`), revisión manual de los scripts, pruebas negativas y regresión completa. Correcciones:
  - **P1, heredado de main:** `tests/integration/setup.ts` protegía la base con una lista de proveedores prohibidos. Aceptaba IPs de Cloud SQL, redes privadas, `?host=/cloudsql/...` y la base de desarrollo local, todas destinos donde los tests ejecutan `TRUNCATE`. Ahora se exige loopback, un nombre de base con `test`/`ci` y solo el parámetro `schema`, con 27 tests sin conexión.
  - Actions fijadas por SHA, verificados en los repositorios oficiales: `actions/checkout` v7.0.1 y `actions/setup-node` v7.1.0, los mismos commits que el tag `v7`.
  - Docker CI: hallazgo SC2034 de ShellCheck; smoke test con `PORT=8080` como Cloud Run (antes usaba el 3000 por defecto y no probaba el contrato); versión de Prisma CLI igual a la del cliente; migraciones de la imagen distintas de cero.
  - Baseline ESLint: validación estricta del archivo (con un `count` inválido aceptaba errores nuevos), directivas sin regla clasificadas por severidad, comparación automática contra el baseline de la rama base (sin romper el PR que lo introduce) y 12 tests versionados.
- La investigación de los timeouts de Linux no encontró defectos de los tests (5 corridas sin fallos, tests a más de 3 s del límite, sin handles abiertos ni presión de memoria). No se cambiaron timeouts ni workers.
- Inventario de vulnerabilidades (`npm audit` y Trivy 0.76.2) clasificado en `ci-docker.md` y `ci-frontend.md`. Ninguna bloquea el PR.
- Pendiente para B6: colisión de IDs con PRs abiertos (#381 usa AI-047, #382 usa AI-048), alcance del PR #373 (la revisión pedía aclarar que solo cubría el backend), ejecución remota y revisión humana.

#### Seguimiento B6.1 — 2026-11-28

- Numeración: esta entrada pasó a **AI-049**. Antes fue AI-039, que chocaba con la de Vertex AI, y AI-047, que chocaba con #381. AI-048 lo usa #382. AI-049 no aparece en main ni en los PRs abiertos al 2026-11-28. El contenido y los seguimientos B2 a B5 se conservan.
- Alcance: la coordinación aprobó mantener en el PR #373 los tres workflows (backend, frontend y Docker), sin dividirlo. Título y descripción del PR se actualizan para la nueva revisión.
- Riesgos residuales, sin aceptación formal del equipo todavía:
  - **Antes de activar checks obligatorios y el CD (G5.4):** los filtros `paths` dejan los checks en Pending (opción B+C en `git-flow.md`); el commit integrado en `main` no se valida; escaneo de imágenes con política, base actualizada y npm fuera del runtime.
  - **Antes de la exposición pública (G4):** evaluar el fix compatible de Vite y su cadena de build (servidor de desarrollo expuesto por compose).
  - **Deuda posterior:** `effect` y `deepmerge-ts` del Prisma CLI (alternativas a Prisma 7 en `ci-docker.md`); `uuid` transitivo; imágenes por tag sin digest; protección del mecanismo de baseline por revisión humana (CODEOWNERS recomendado); hallazgos de Debian sin fix publicado (el CRITICAL de zlib está `will_not_fix` y su aplicabilidad a la app sigue sin evaluar).
  - Los timeouts de Linux observados en B2 no se repitieron en 5 corridas de B5; queda observarlos en el runner.
  - Ejecución remota de los tres workflows, pendiente.

#### Evidencia / archivos relacionados

- `.github/workflows/backend-ci.yml`
- `docs/development/ci-backend.md`
- `docs/development/git-flow.md`
- `docs/development/setup-local.md`
- `docs/00-introduccion.md`
- `Backend/tests/unit/routes/reportes.resumen.routes.test.ts` (B2)
- `.github/workflows/frontend-ci.yml`, `docs/development/ci-frontend.md`, `frontend/scripts/lint-baseline.js`, `frontend/eslint-baseline.json`, `frontend/package.json`, `frontend/README.md`, `CONTRIBUTING.md` (B3)
- `.github/workflows/docker-ci.yml`, `docs/development/ci-docker.md` (B4)
- `Backend/tests/integration/setup.ts`, `Backend/tests/integration/support/testDatabaseUrl.ts`, `Backend/tests/unit/integration-guard/testDatabaseUrl.test.ts`, `frontend/scripts/lint-baseline-lib.js`, `frontend/tests/lint-baseline.test.mjs` (B5)
- `AI-DECISIONS.md`

### AI-050 — Observabilidad y FinOps de staging: alertas, dashboard, presupuesto y revisión de logs

**Fecha:** 2026-11-29
**Área:** Cloud / Observabilidad / FinOps / Seguridad de logs
**Herramientas:** Claude Code (VS Code) + Google Cloud CLI (solo lectura)

#### Problema

G5.3 (#293) exige logs sanitizados con request ID, métricas, alertas de disponibilidad, 5xx y fallo de Job, health monitoring y tracing, y #294 pide presupuesto y estimación de costos. La infraestructura de monitoreo ya estaba creada y verificada (28/11/2026), pero faltaba consolidarla de forma reproducible, contrastarla con el código y con los criterios, y definir las pruebas pendientes sin provocar fallos en el backend ni en los Jobs reales.

#### Prompt / intención

Consolidar G5.3 sin repetir la auditoría de 116 comprobaciones. Recuperar por lectura las cinco políticas, el dashboard y el presupuesto; revisar logger, sanitización, errores, Jobs, `/health` y tracing; documentar diagnóstico, costos, limitaciones y pruebas pendientes. Sin crear, modificar ni eliminar recursos de GCP, sin IAM, despliegues ni operaciones de Git.

#### Propuesta generada por IA

- `docs/cloud/g5/observabilidad-finops.md`: arquitectura, recursos, dashboard, las cinco políticas con sus filtros, umbrales y ventanas reales, presupuesto, diagnóstico por alerta, revisión de logs y tracing, costos, brechas y pruebas pendientes.
- `docs/cloud/g5/config/`: definiciones JSON de las cinco políticas, el dashboard y el presupuesto, sin IDs, etags ni metadatos de creación, con el canal y el número de proyecto como placeholders y sin correos.
- Brechas frente a #293: el logger HTTP es texto plano sin request ID ni `trace` (0 de 115 líneas de la app en 7 días); no hay OpenTelemetry (solo el tracing nativo de Cloud Run: 1 traza muestreada en 7 días); no hay uptime check de `/health`. Se propone el cambio mínimo del logger (JSON con `severity`, `httpRequest` y `logging.googleapis.com/trace`, sin dependencias) y se deja OpenTelemetry sujeto a confirmar la rúbrica, que no está en el repositorio.
- Pruebas pendientes con el método más seguro:
  - fallo de Job: ejecutar `federala-staging-expirations` reemplazando solo los argumentos por `node -e process.exit(1)`, sin tocar la base;
  - error controlado: política temporal 4xx más 3 requests sin token, y eliminarla después;
  - repetir el escaneo de logs después de la QA de G4.

#### Validación humana

- La infraestructura, la prueba de notificación y la auditoría de 116 comprobaciones las realizó y verificó la persona responsable antes de esta consolidación.
- Pendiente: revisión del documento y autorización de las pruebas en GCP.

Validaciones que ejecutó la IA (solo lectura, 28–29/11/2026):

- Las cinco políticas, el dashboard (7 gráficos), el presupuesto (USD 50; 80 % y 100 % real, 100 % proyectado; sin créditos) y el canal (email, habilitado) coinciden con lo informado. A1 dispara con > 2, es decir 3 o más 5xx en 5 minutos. A2 no declara umbral: dispara con > 0.
- Descriptor de `run.googleapis.com/job/completed_execution_count`: la etiqueta `result` existe, pero el descriptor no enumera sus valores. Las series de 7 días solo muestran `succeeded` (9 `expirations` y 2 `migrate`). La documentación oficial no pudo consultarse: el valor `failed` sigue sin confirmar.
- Logs de Cloud Run de 7 días: 591 entradas, 0 coincidencias de JWT, `Bearer`, `password` y firmas de GCS, con controles positivos que validan la búsqueda. Sin respuestas 5xx. El log de requests de la plataforma guarda URL con query string e IP del cliente.
- Tests de logging, errores y Jobs: 5 suites con 40 tests aprobados.
- Servicio en el puerto 8080 con startup probe TCP por defecto y sin liveness probe. Cloud SQL `db-g1-small` zonal, 20 GB SSD sin crecimiento automático, PITR no habilitado.

#### Decisión adoptada

Pendiente de revisión humana. Se propone cerrar G5.3 cuando estén: las pruebas autorizadas de fallo de Job y de error controlado; el logger estructurado con request ID (o una decisión explícita de aceptarlo como pendiente); y la definición del alcance de tracing según la rúbrica.

#### Seguimiento — logging estructurado (2026-11-29, rama local)

- Con autorización de la coordinación se implementó el logger estructurado mínimo, **sin dependencias nuevas y sin desplegar**:
  - `src/utils/structuredLog.ts`;
  - el logger HTTP;
  - los logs de error del handler global y de Files.
- Cada request recibe un UUID (`crypto.randomUUID()`) generado por la app, que se devuelve en `X-Request-Id` y se repite en los logs de error de esa request. No se acepta un ID del cliente.
- La línea JSON lleva `severity`, `message`, `requestId`, `http` (método, plantilla, status, duración) y, si hay un `traceparent` o `X-Cloud-Trace-Context` válido y `GOOGLE_CLOUD_PROJECT` configurado, `logging.googleapis.com/trace`, `spanId` y `trace_sampled`.
- Se mantienen las protecciones de AI-042: solo plantilla de ruta, sin query string, parámetros, headers, cookies, cuerpos ni IP, y errores por `safeErrorForLog`.
- No se usa el campo `httpRequest`, para no duplicar el log de requests de Cloud Run.
- Es correlación con la traza nativa de Cloud Run, **no OpenTelemetry**.
- `GOOGLE_CLOUD_PROJECT` no está configurada en el servicio: agregarla es parte del despliegue de G5.4. Sin ella, el log sale con request ID y sin correlación.
- Las páginas oficiales de Cloud Run y Cloud Trace sobre logging estructurado no pudieron consultarse desde la sesión (permisos de red). La implementación sigue el contrato conocido de los campos especiales y debe contrastarse en la verificación de G5.4.
- Validación local: typecheck OK; tests nuevos y actualizados del logger y de `structuredLog` (formato, unicidad del ID, severidad, sanitización, trazas válidas e inválidas, sin GCP, correlación con el handler de errores); `npm test` con 116 suites y 4214 tests; build OK.
- La prueba de Job fallido pasa a un **Job temporal e independiente** (imagen propia con `node -e "process.exit(1)"`, cuenta de servicio sin roles, sin secretos ni Cloud SQL, 0 reintentos, 60 s), con limpieza documentada. Ya no se propone ejecutar el Job real con argumentos modificados.
- Pendientes por etapa:
  - **G5.4:** desplegar, verificar en Cloud Run y diagnosticar un error controlado.
  - **G4:** uptime check, seguridad, CORS, rate limiting y PII en query strings.
  - **G5.4/G4:** probes.
  - **G6:** requisitos académicos y OpenTelemetry según la rúbrica.

#### Evidencia / archivos relacionados

- `docs/cloud/g5/observabilidad-finops.md`
- `Backend/src/utils/structuredLog.ts`, `Backend/src/middlewares/logger.middleware.ts`, `Backend/src/middlewares/error.middleware.ts`, `Backend/src/controllers/file.controller.ts`
- `Backend/tests/unit/middlewares/logger.middleware.test.ts`, `Backend/tests/unit/utils/structuredLog.test.ts`, `Backend/tests/unit/middlewares/error.middleware.test.ts`, `Backend/tests/unit/security/f5.error-detail.test.ts`
- `docs/cloud/g5/config/alert-policies/*.json`, `docs/cloud/g5/config/dashboard-staging-overview.json`, `docs/cloud/g5/config/budget-staging.json`
- `docs/00-introduccion.md`
- `AI-DECISIONS.md`

### AI-051 — CD de staging con GitHub Actions y Workload Identity Federation

**Fecha:** 2026-11-29
**Área:** Cloud / CI/CD / Seguridad / Supply chain
**Herramientas:** Claude Code (VS Code) + Google Cloud CLI y API de GitHub (solo lectura) + Docker local

#### Problema

#292 pide desplegar staging (API, Jobs y frontend) desde GitHub Actions con WIF, sin claves, con artefactos rastreables por SHA y digest, migraciones controladas, smoke tests y rollback. Además quedaba un pendiente de G5.2: validar el commit integrado en `main` antes de desplegarlo. La federación y el IAM del deployer ya estaban configurados y no debían ampliarse.

#### Prompt / intención

Implementar `.github/workflows/staging-cd.yml` con el nombre que exige la condición de WIF:

- validar el SHA exacto reutilizando los CI;
- construir, escanear y publicar por digest sin reconstruir;
- registrar el estado previo;
- migrar con el Job existente y desplegar la API sin abrir el acceso;
- actualizar el Job de vencimientos y Hosting;
- smoke tests y rollback documentado.

Sin commits, sin ejecutar nada en GCP más allá de lecturas, sin roles nuevos ni cambios de dependencias.

#### Propuesta generada por IA

- **DAG** `guard → {backend, frontend, docker}-ci (workflow_call) → scan / build-web → preflight → publish → migrate → deploy-api → update-expirations → deploy-hosting → report`. `id-token: write` solo en los seis jobs que operan en GCP, concurrencia `staging-cd` sin cancelación y modo `preflight` de solo lectura para probar la federación.
- **Reutilización de los CI.** Los tres workflows de CI agregan `workflow_call`, sin cambiar sus triggers de PR. La comparación del baseline de ESLint queda limitada a `pull_request`, con un paso explícito para `main`. Docker CI exporta las imágenes ya validadas, con IDs y checksums por un segundo canal (salidas del workflow).
- **Escaneo.** Trivy 0.76.2, fijado por digest, más una política testeada: bloquea CRITICAL con fix y HIGH con fix en `app/node_modules`. Las excepciones son individuales y requieren `approved: true` y `approvedBy`.
- **Lógica en scripts** (`.github/scripts/cd/`), con un arnés de 63 casos con binarios falsos:
  - preflight;
  - revisión de migraciones contra el commit de la imagen migrate desplegada, que se detiene ante migraciones históricas modificadas o destructivas no aprobadas;
  - tags inmutables por SHA;
  - revisión sin tráfico, con smoke por `X-Serverless-Authorization` y promoción;
  - Job de vencimientos con el mismo digest;
  - Hosting con verificación del index servido por sha256;
  - resumen con estado parcial y comandos de rollback.

#### Validación humana

- La infraestructura de WIF, IAM y recursos la configuró y verificó la persona responsable (CD1).
- Pendiente: revisión del PR, **aprobación o rechazo de las tres excepciones de Trivy** y primera ejecución real.

Validaciones que ejecutó la IA (29/11/2026):

- **Lecturas de verificación:**
  - SHAs de las seis actions en sus repositorios oficiales (commits verificados, `node24`);
  - `roles/iam.workloadIdentityUser` incluye `getOpenIdToken`, así que no hace falta TokenCreator;
  - el deployer no tiene lectura de logs;
  - los tags de las imágenes desplegadas resuelven a commits de `main`;
  - sin migraciones nuevas desde la imagen migrate desplegada;
  - release vigente de Hosting `312691564072d9f7`;
  - `main` exige PR pero no status checks;
  - no existe el environment `staging`.
- **Estática y tests:** `actionlint` 1.7.12 y ShellCheck 0.11.0 sin hallazgos; validación estructural del DAG y de los permisos; arnés de 63 casos; tests de la política (7); cadena de integridad del artefacto con Docker real.
- **Escaneo real** sobre `e94b6a9`: runtime 0 bloqueantes; migrate 3 (`deepmerge-ts` y `effect` del Prisma CLI). Prisma 6.19.3 corrige solo uno.
- **Defectos propios encontrados y corregidos durante la implementación:**
  - el tag se verificaba después del push;
  - un `read <<<"$(...)"` que no propagaba la falla;
  - `fail` escribía en stdout y el motivo se perdía dentro de `$(...)`;
  - scripts sin bit de ejecución en Git.

#### Decisión adoptada

Pendiente de revisión humana. Mientras las excepciones de `.github/trivy/exceptions.json` no se aprueben, o no se corrija la dependencia, el modo `deploy` se detiene en el escaneo.

#### Seguimiento — resolución de bloqueos (2026-11-29)

- **Vulnerabilidades de `migrate`** (advisories oficiales de GitHub):
  - GHSA-ggr8-5vv4-36mx (`deepmerge-ts` 7.1.5);
  - GHSA-7589-6fvf-x4pw y GHSA-38f7-945m-qr2g (`effect` 3.18.4).

  Las tres llegan por `prisma > @prisma/config`. Revisando su código: `@prisma/config` usa `deepmerge-ts` solo como merger del cargador de `prisma.config.*` (inexistente en el repo) y no usa `Schema.TemplateLiteral` ni `AsyncLocalStorage`. **No aplican** al Job migrate, y el peor caso sería la falla del propio Job, sin acceso a datos ni secretos.
- **Corrección compatible:** en un sandbox, Prisma 6.18.0 con `overrides` `effect@3.22.1` y `deepmerge-ts@8.0.0` pasa `validate`, `generate`, `migrate deploy` (69 migraciones) y `status`, con `npm audit` limpio en esos paquetes. Prisma 6.19.3 solo corrige uno. Se recomienda el override en un PR propio; no se aplicó.
- **Política más estricta:**
  - las excepciones exigen versión exacta, condición de eliminación y responsable de aceptación, y siguen con `approved: false`;
  - una versión distinta, una vulnerabilidad nueva o una excepción vencida vuelven a bloquear;
  - los CRITICAL sin fix requieren evaluación registrada (advertencia si falta). CVE-2023-45853 de zlib no aplica: la imagen no tiene minizip.
- **Audiencia del ID token:** sale de `status.url` del servicio, leída en el preflight. El preflight también verifica que la URL fija del workflow pertenezca al servicio.
- **Tag `candidate`:** se elimina después de promover. Si el smoke falla, queda en la revisión sin tráfico y `report` deja el comando para quitarlo.
- **Autorización:** `environment: staging` en `publish`, la primera operación que modifica GCP. Hay una sola aprobación y `preflight` no la requiere. El environment debe crearse a mano con revisores, solo `main` y *prevent self-review*.
- **Commit de la imagen migrate inicial:** se resuelve con datos reales (`b671914`), sin migraciones nuevas hasta `HEAD`.
- **Validaciones:** `actionlint` y ShellCheck sin hallazgos, arnés de 68 casos y 9 tests de la política.

#### Seguimiento — corrección de las vulnerabilidades de migrate (2026-11-29)

- **Decisión del equipo:** no aceptar excepciones temporales. Se aplicaron `overrides` acotados al árbol de `@prisma/config`, manteniendo Prisma 6.18.0:
  - `effect` 3.18.4 → 3.22.1 (GHSA-7589-6fvf-x4pw / CVE-2026-121707 y GHSA-38f7-945m-qr2g / CVE-2026-32887);
  - `deepmerge-ts` 7.1.5 → 8.0.0 (GHSA-ggr8-5vv4-36mx / CVE-2026-40345).
- **Lockfile:** se actualizó con npm 10.9.2 para que el diff tocara solo esos dos paquetes; npm 11.6.2 agregaba marcas `peer` ajenas al cambio.
- **Compatibilidad:** `deepmerge-ts` 8 cambia el merge de `Map` y renombra tipos, pero `@prisma/config` solo lo usa al cargar `prisma.config.*`, que el repo no tiene. `effect` es un minor dentro de 3.x.
- **Validado:**
  - `npm ci` limpio y `npm ls` con las versiones corregidas; `npm audit --omit=dev` sin hallazgos en esos paquetes;
  - backend: generate, validate, typecheck, build, 116 suites y 4214 tests, 69 migraciones, integración 4/21;
  - Docker CI completo sobre imágenes reconstruidas;
  - Trivy: migrate de 291 a 288 hallazgos y de 3 a 0 bloqueantes; runtime sin cambios (288, 0).
- **Control:** el reporte anterior sigue bloqueando con la misma política. Pasa por la corrección, no porque la regla cambió.
- **Excepciones:** se eliminaron las tres; se conservan el mecanismo, sus tests y la evaluación del CRITICAL de zlib (no aplica, sin minizip).
- **Retiro de los overrides:** cuando una versión compatible de Prisma traiga las dependencias corregidas.
- **Residual:** las imágenes conservan 288 hallazgos no bloqueantes (SO, npm de la imagen base, `uuid`); no están libres de vulnerabilidades.

#### Evidencia / archivos relacionados

- `.github/workflows/staging-cd.yml`; `.github/workflows/{backend,frontend,docker}-ci.yml` (`workflow_call`)
- `.github/scripts/cd/*.sh`, `.github/scripts/trivy-policy.mjs`, `.github/scripts/tests/`
- `.github/trivy/exceptions.json`, `.github/cd/migraciones-aprobadas.txt`
- `Backend/package.json`, `Backend/package-lock.json` (overrides de `effect` y `deepmerge-ts`)
- `docs/cloud/g5/despliegue-continuo.md`, `docs/development/ci-{backend,frontend,docker}.md`, `docs/00-introduccion.md`
- `AI-DECISIONS.md`

### AI-052 — Recuperación de staging y consolidación final de G5

**Fecha:** 2026-11-29
**Área:** Cloud / Recuperación / Documentación
**Herramientas:** Claude Code (VS Code) + Google Cloud CLI y API de GitHub (solo lectura)

#### Problema

#285 (backup y restore básico), #287 (recuperación de Cloud Storage) y #292 (rollback) necesitaban evidencia y un procedimiento escrito. Las pruebas operativas (restauración de Cloud SQL en una instancia temporal, recuperación de un objeto de GCS por generación y primera ejecución del CD) las hizo la persona responsable. Faltaba documentarlas sin exagerar su alcance, verificar la limpieza y cerrar G5 con una matriz que separe lo implementado de lo validado y de lo pendiente de aceptación.

#### Prompt / intención

Crear `docs/cloud/g5/recuperacion.md` (arquitectura de recuperación, evidencias, RPO/RTO medidos, runbook y matriz final de G5) y actualizar la documentación de CD, observabilidad, el índice y este registro. Solo lecturas en GCP y GitHub, sin modificar código, workflows ni infraestructura, sin nuevas pruebas, sin rollback sobre recursos activos y sin operaciones de Git.

#### Propuesta generada por IA

- **Documento de recuperación** con:
  - la configuración real de backups (7 retenidos, sin PITR) y de Soft Delete de GCS (7 días);
  - las revisiones de Cloud Run, digests de Jobs y versiones de Hosting disponibles para volver atrás;
  - los tiempos medidos como mediciones de una prueba, no como SLA. Restauración 361.77 s, aprovisionamiento 224.96 s, total 586.74 s, GCS 10.29 s. No se midió el RTO completo del sistema;
  - un runbook de 11 pasos. La verificación de integridad lógica posterior a la restauración queda pendiente.
- **Correcciones encontradas al verificar:**
  - la revisión `00002-rsq` muestra el digest `a6ed963f`, mientras que el valor de referencia era `81324d48`. En Artifact Registry, `81324d48` es un índice OCI que contiene `a6ed963f` (linux/amd64) y una atestación: es la misma imagen;
  - el hash de verificación del runbook pasó de `gcloud storage hash` a `cp` más `sha256sum`, para comparar el mismo SHA-256 registrado en la evidencia.
- **Compatibilidad del rollback:** no hay migraciones agregadas desde los commits de las imágenes anteriores, así que volver a `00002-rsq` no requiere revertir el esquema. Esa revisión no tiene el logger estructurado ni `GOOGLE_CLOUD_PROJECT`.
- **Observabilidad:** el logger quedó desplegado en `00005-ney` y Cloud Logging devolvió registros estructurados con `requestId`. No se verificó la coincidencia exacta de los dos request IDs observados con esos registros ni la correlación con Cloud Trace.
- **Matriz final de G5:** columnas Implementado / Validado localmente / Validado remotamente / Pendiente de aceptación. Los pendientes integrales pasan a G4 y G6.

#### Validación humana

- La restauración de Cloud SQL, la recuperación de GCS y la primera ejecución del CD las ejecutó y registró la persona responsable.
- Pendiente: revisión del PR y aceptación académica de G5.

Validaciones que ejecutó la IA (solo lectura, 29/11/2026):

- La instancia temporal `federala-restore-test-20261129` ya no existe; solo queda `federala-staging-db`.
- Estado de Cloud Run, Jobs y Hosting; corridas de CD 46273885379 (preflight) y 46274101516 (deploy).
- Environment `staging`: existe con revisores y política de rama, pero **Prevent self-review está desactivado**.
- Issues relacionados por título y criterios: #285, #287, #292, #316 y la épica #268.
- `git diff --check` y revisión de enlaces y anchors de los documentos modificados.

#### Decisión adoptada

G5 queda implementado y con validación operativa en staging. La aceptación integral queda pendiente. Entre lo que falta:

- activar Prevent self-review;
- ejecutar un rollback real;
- verificar la integridad lógica de una restauración;
- confirmar la correlación con Cloud Trace;
- probar el disparo individual de las alertas;
- uptime check y monitoreo de disponibilidad (G4).

#### Evidencia / archivos relacionados

- `docs/cloud/g5/recuperacion.md` (nuevo)
- `docs/cloud/g5/despliegue-continuo.md`, `docs/cloud/g5/observabilidad-finops.md`, `docs/00-introduccion.md`
- `AI-DECISIONS.md`

### AI-053 — Dataset de demostración y QA para staging

**Fecha:** 2026-11-29
**Área:** Backend / Datos / QA / Seguridad
**Herramientas:** Claude Code (VS Code) + Cursor + Docker local (PostgreSQL 17) + Google Cloud CLI (solo lectura y ayuda local)

#### Problema

Staging está desplegado, pero no tiene datos para usar ni demostrar los módulos, ni para el QA de G4. `seed.qa.ts` solo admite una base local, Cloud SQL es privado y las imágenes no incluyen los seeds.

#### Prompt / intención

Preparar un dataset ficticio y coherente de varios meses de operación comercial, con una herramienta separada de los seeds existentes: dry-run, guardas de destino, idempotencia, preservación de datos, limpieza selectiva y documentos reales en GCS. Sin ejecutar nada contra staging y sin cambiar IAM ni infraestructura.

#### Propuesta generada por IA

- Herramienta en `Backend/src/scripts/staging-seed/`, incluida en la imagen runtime, que en staging se ejecuta como override de argumentos del Job `federala-staging-expirations` (misma imagen, red y secreto).
- Lotes tomados de los ids del SVG del mapa, sin modificarlo. `Lote24-12` queda excluido por inconsistente.
- Planes de pago y pagos mediante `pago.service`. Reservas, prioridades, promociones y ventas con Prisma, porque los servicios usan la fecha actual y no permiten estados históricos; `verify` comprueba las reglas después.
- Documentos por `POST /api/files` desde el equipo del coordinador, con PDF y PNG generados sin dependencias nuevas y marcados como ficticios.
- Contraseñas generadas al ejecutar y emitidas solo en un sobre cifrado con la clave pública del coordinador.
- Guardas: local solo en `localhost`; staging solo dentro de ese Job y del proyecto de staging. `apply` exige el hash del plan revisado.

#### Validación humana

- El coordinador consideró suficiente el seed probado localmente y pidió integrarlo para cargar staging.
- Pendiente: revisión del PR por otra persona y ejecución en staging.

Validaciones que ejecutó la IA (29/11/2026, local):

- typecheck de aplicación y tests; 22 tests del seed; suites de arquitectura, runtime y OpenAPI;
- PostgreSQL 17 descartable con las migraciones: dry-run sin escrituras, primera y segunda ejecución, reanudación tras un corte, preservación de un administrador y un lote preexistentes, rechazos de destino;
- API local con los 7 usuarios: RBAC y aislamiento entre inmobiliarias;
- documentos contra un GCS emulado: correspondencia entre metadata y objetos, y limpieza.

No se validó contra staging ni la URL firmada contra GCS real.

Continuación en Cursor (29/11/2026):

- Defecto corregido antes de integrar: los alquileres se identificaban por `fechaInicio`, relativa al día de ejecución; una segunda corrida en otro día los duplicaba y dejaba dos ACTIVOS por lote. Ahora se identifican por lote e inquilino demo, y un ACTIVO ajeno se informa como conflicto. Regresión con dos fechas de ejecución y reanudación (25/25 tests del seed).
- Runbook: backup ON_DEMAND previo, recuperación del sobre compatible con PowerShell 5.1 (la redirección `>` genera UTF-16LE; reproducido y corregido con un sobre sintético), identificación inequívoca de cada ejecución del Job, verificación de `command`/`args` antes del override y CORS del bucket.

#### Decisión adoptada

Integrar la herramienta. La carga en staging la ejecuta el coordinador después del merge y del CD, con inventario, backup y plan revisado.

Acceso desde el navegador (C1): el coordinador decidió el 29/11/2026 deshabilitar de forma persistente el Invoker IAM Check de la API de staging, manteniendo JWT, RBAC, rate limiting y CORS. El rate limiter en `legacy` queda registrado como deuda técnica de seguridad (cuota compartida entre clientes detrás de Cloud Run). No es una configuración apta para producción.

#### Evidencia / archivos relacionados

- `Backend/src/scripts/staging-seed/`, `Backend/tests/unit/scripts/`, `Backend/package.json`
- `docs/cloud/g4/dataset-demo-staging.md`, `docs/cloud/g5/despliegue-continuo.md`, `docs/00-introduccion.md`
- `AI-DECISIONS.md`

### AI-054 — QA funcional en staging al 29/11: archivos con GCS real, roles, recorridos E2E y concurrencia

**Fecha:** 2026-11-29
**Área:** QA / staging / documentación
**Herramientas:** Claude (chat) con el navegador para ejecutar las pruebas contra Hosting y la API, y consolidar el registro Excel; Claude Code para redactar el documento.

#### Problema

Falta registrar la QA funcional ejecutada en staging antes de la defensa.

#### Prompt / intención

Documentar la QA en staging del 29/11 (archivos con GCS real, roles, aislamiento, recorridos E2E y concurrencia) con el formato del estado de QA local del 27/11, y dejar listo un PR que cierre el issue #301 y aporte evidencia a #302. Solo documentación, sin credenciales, emails de usuarios demo ni URLs firmadas.

#### Propuesta generada por IA

Documento con smoke, roles, archivos GCS, recorridos E2E, concurrencia y hallazgos (`docs/qa/estado-qa-staging-2026-11-29.md`):
- Smoke de la API y CORS desde Hosting.
- Lo verificado por rol con los 5 usuarios demo, incluido el aislamiento entre inmobiliarias.
- Archivos con GCS real: subida, URL firmada, sustitución, ciclo eliminar → restaurar → purgar y permisos; DOC-05 en FAIL (bug 29).
- Recorrido E2E sobre el lote 15-41, con las cifras de la venta 21 separadas en dos etapas (al terminar el recorrido y después de la prueba de concurrencia).
- Concurrencia: re-test de los bugs 18, 22, 23 y 24.
- Bug 30 (P2, con riesgo residual documentado) y bugs P3 13, 28 y 29, observaciones, casos no ejecutados y datos de prueba creados en staging.

#### Validación humana

Justina hizo los logins de los 5 roles, aprobó las pruebas con escritura (autorizadas por Nico) y verificó en el Excel 0 P0 y 0 P1 abiertos. Tras la revisión del PR, se reclasificó el bug 30 a P2 con su riesgo residual documentado y se dejó abierta la 302; los bugs P3 quedan registrados.

#### Decisión adoptada

Se cierra 301; 302 queda abierta con evidencia parcial. El bug 30 pasa a P2 con riesgo residual documentado.

#### Evidencia / archivos relacionados

- `docs/qa/estado-qa-staging-2026-11-29.md`
- `docs/qa/estado-qa-local-2026-11-27.md`
- `AI-DECISIONS.md`

### AI-055 — Layout del resumen en Reportes: de flex con max-width a CSS Grid (fix)

**Fecha:** 2026-11-29
**Área:** Frontend / Reportes
**Herramientas:** Claude Code y Claude

#### Problema

En Cobranzas, con la ventana a 1400 px o más, el panel "Resumen para la reunión" bajaba a la izquierda, los filtros pasaban a la derecha y las pestañas se desalineaban. En Comercial no ocurría. En la máquina de la autora (ventana de ~1234 px) se veía bien, por eso no se detectó antes de verlo en staging.

#### Prompt / intención

Etapa de diagnóstico de solo lectura y luego una etapa de corrección. Se pidió causa raíz, comparación de ambas pestañas y comportamiento por ancho antes de proponer nada, y que el arreglo no dependiera de un umbral.

#### Propuesta generada por IA

- Propuesta original (AI-047, etapa 5b): `flex: 1 1 100%` + `max-width: calc(100% - ancho del resumen - gap)` en `.tab-content` para forzar renglón propio.
- Diagnóstico (Claude Code): flexbox arma los renglones con el tamaño hipotético ya recortado por `max-width`, así que el reporte compartía renglón con las pestañas y los chips cuando la tarjeta (clamp(320px, 30%, 400px)) superaba el ancho de esa fila (382 px en Cobranzas, 617 px en Comercial). Pasa desde ~1400 px.
- Corrección: CSS Grid con colocación explícita de cada hijo (columnas `auto minmax(0, 1fr) var(--resumen-ancho)`), solo desde 992 px y con el resumen visible.

#### Corrección humana

- El arreglo de la etapa 5b se había validado en un solo ancho (1234 px), donde sobraban 47 px de margen, y funcionaba por casualidad. El error de diseño era de la propuesta original y se detectó porque otros integrantes lo veían roto en staging con la ventana maximizada.
- Se rechazó la alternativa de forzar un salto de renglón con un pseudo-elemento: no elimina la dependencia del `max-width` y suma un `row-gap` de más.
- La verificación final la hizo Claude (con Claude in Chrome sobre el navegador de la autora), midiendo posiciones y tamaños del DOM a 7 anchos de ventana emulados con iframes (1000 a 1920) en Comercial y Cobranzas, con el resumen visible y oculto, y por debajo de 992 px.

#### Decisión adoptada

- Grid solo bajo `@media (min-width: 992px)` y `.reportes-pantalla--con-resumen`. Por debajo de 992 px y con el resumen oculto se mantiene el modo flex anterior.
- Se eliminó el `max-width` de `.tab-content`: en grid el 100% se resuelve contra el área de la grilla y habría descontado el ancho del resumen dos veces.

#### Resultado

- `npm run lint`: 162 problemas, igual que la línea base. `npm run build` OK.
- Medición automatizada en Chrome (hecha por Claude, no por Claude Code): lado a lado y alineado arriba en Comercial y Cobranzas a 1000, 1100, 1234, 1399, 1400, 1600 y 1920 px; sticky correcto con el inventario completo; apilado correcto a 800 y 420 px.
- No se reprodujo el fallo antes del arreglo en una sesión de medición; la causa se explica por el algoritmo de flexbox y por las capturas de otros integrantes.

#### Limitaciones

- Hay scroll horizontal por debajo de 992 px, sin determinar si es previo a este cambio.
- No hay tests automatizados del frontend para el layout.

#### Evidencia / archivos relacionados

- `frontend/src/pages/Reportes.css`
- `AI-DECISIONS.md`

### AI-056 — Paginación en el cliente de las tablas de Reportes y estilo IA de los botones del resumen

**Fecha:** 2026-11-30
**Área:** Frontend / Reportes
**Herramientas:** Claude Code

#### Problema

Las tablas de detalle de Reportes mostraban todas las filas de una vez: con "Todas las fracciones", Inventario de lotes trae unos 300 lotes en una sola tabla. Además, los botones "Resumen para la reunión" / "Ocultar resumen" y "Generar resumen" no se distinguían como funciones de IA, y "Generar resumen" no mostraba que estaba trabajando mientras se generaba el resumen.

#### Prompt / intención

Se pidió primero leer la página de Reportes y proponer un plan antes de tocar código. Las condiciones fueron: evaluar si paginar en el cliente o en el servidor sin cambiar contratos de API sin consultar; 25 filas por defecto con selector de 10, 25 o 50; Anterior / Siguiente y "Mostrando X–Y de N"; volver a la página 1 al cambiar filtros o generar de nuevo; totales y exportación con todos los datos; estilo IA centralizado en un componente reutilizable, con la paleta del club, WCAG AA y `prefers-reduced-motion`; no tocar el layout del panel de resumen ni la lógica o los endpoints del resumen.

#### Propuesta generada por IA

- **Paginación en el cliente:** los endpoints devuelven la lista filtrada completa, no aceptan `page` ni `limit` y calculan los totales sobre esa lista, así que paginar en el servidor exigía cambiar contratos.
- **`usePaginacion` + `Paginacion`:** se integran en `TablaReportes`, que recibe la lista completa y dibuja solo la página visible.
- **Vuelta a la página 1:** la señal es `datos`, que es un objeto nuevo en cada consulta, y el reinicio se hace durante el render y no en un efecto. La barra va fuera de `.tl-table` porque la tabla de Cuotas vencidas tiene scroll horizontal propio.
- **`AiButton`:** ícono `Sparkles` de lucide-react y degradado `--color-action-back` → `--color-action-highlight`. Tiene dos tonos según el fondo: claro en el encabezado y oscuro sobre la tarjeta verde del resumen. Incluye estados de hover, focus, disabled y carga ("Generando…" con spinner, deshabilitado).
- **`FiltrosReporte`:** suma `variante="ai"` para que solo el panel de resumen cambie de botón.
- **Tests:** el frontend no tenía runner de tests de componentes. Se propusieron dos opciones: (A) agregar vitest, jsdom y Testing Library, o (B) usar `node --test` con render a string, sin probar interacción.

#### Validación humana

- Se aprobó el plan antes de implementar y se eligió la opción A para los tests.
- Se decidió no incluir en este cambio el paso de tests de componentes en el CI del frontend que había propuesto la IA.
- Los commits los rehizo la autora. La IA los había creado sin que se lo pidieran y se deshicieron con `git reset`. La configuración de vitest quedó dentro del commit de tests, porque sola no pasaba `npm test`.

#### Decisión adoptada

- Paginación en el cliente, sin cambios en la API. Los KPIs siguen usando la respuesta completa y la exportación a Excel sigue pidiéndose al backend con los filtros aplicados.
- `AiButton` como único lugar del estilo IA. Los tres reportes conservan su botón primario "Generar reporte".
- vitest + Testing Library como runner de tests de componentes (`npm test`), separado de los tests `node --test` existentes.

#### Resultado

- `npm test`: 20 tests OK. Para comprobar que los tests detectan fallas, se quitó a propósito la vuelta a la página 1 y fallaron los 3 tests que la cubren.
- `npm run lint:baseline`: sin errores nuevos (112, igual que el baseline). `npm run build`, `test:preparation` y `test:lint-baseline`: OK.

#### Limitaciones

- La revisión visual en el navegador (botones IA y barra de paginación en los tres reportes) no formó parte de las validaciones automáticas.
- Si algún reporte llega a miles de filas, habría que reevaluar la paginación en el servidor, lo que implica cambiar el contrato.
- Los tests de componentes no corren en el CI.

#### Evidencia / archivos relacionados

- `frontend/src/components/Reportes/usePaginacion.js`, `Paginacion.jsx`, `Paginacion.css`
- `frontend/src/components/Reportes/TablaReportes.jsx`, `TarjetaTabla.jsx`, `VistaInventario.jsx`, `VistaVentas.jsx`, `VistaCuotasVencidas.jsx`
- `frontend/src/components/Reportes/AiButton.jsx`, `AiButton.css`, `FiltrosReporte.jsx`, `PanelResumen.jsx`
- `frontend/src/pages/Reportes.jsx`, `frontend/src/pages/Reportes.css`
- `frontend/src/components/Reportes/TablaReportes.test.jsx`, `AiButton.test.jsx`, `VistaInventario.test.jsx`
- `frontend/vitest.config.js`, `frontend/src/test/setup.js`, `frontend/package.json`, `frontend/package-lock.json`
- `AI-DECISIONS.md`


### AI-057 — Guardas de seeds de desarrollo, base de integración descartable y PostgreSQL 17 local

**Fecha:** 2026-12-09
**Área:** Backend / Datos / CI / Entorno local
**Herramientas:** Claude Code (Cursor) + Docker Desktop (PostgreSQL 17.12 local descartable)

#### Problema

Antes de empezar las correcciones comerciales y financieras hacía falta un entorno de desarrollo y pruebas seguro (#390, #391 y #392):

- Los seeds heredados `seed:core`, `seed:personas` y `seed:lrv` no tenían guarda de destino. Sin variables cargaban `Backend/.env`, que apunta a la base compartida del equipo. `SEED_RESET=1` borraba usuarios, personas, lotes, reservas y ventas, y `seed:core` creaba cuentas con contraseñas fijas versionadas.
- `seed:qa` y `qa:api` validaban solo el hostname: `?host=/cloudsql/...` con `localhost` pasaba la guarda, y `qa:api` no verificaba el nombre de la base.
- La base de integración y el CI ya usaban PostgreSQL 17, pero las migraciones locales dependían de un comando bash sin validar la URL, y el `TRUNCATE` no verificaba la conexión efectiva.
- `docker-compose.yml` usaba `postgres:14-alpine` y la guía QA `postgres:16`. Cloud SQL de staging es PostgreSQL 17.

#### Prompt / intención

Implementar el bloque D1 (#390, #391 y #392) sin otra auditoría general. Guardas fail-closed que no dependan de `NODE_ENV` ni se puedan desactivar con una variable genérica. Validar el destino efectivo antes de escribir y reutilizar la infraestructura existente. Conservar el seed de staging y su sobre cifrado de credenciales. Alinear PostgreSQL 17 sin reutilizar, borrar ni migrar volúmenes existentes. Sin cambios de reglas de negocio, autenticación, RBAC, GCP ni workflows productivos. Sin commits.

#### Propuesta generada por IA

- **`Backend/scripts/guards/localDatabase.ts`**, compartido por los seeds, `qa:api` y la integración. Tiene dos capas:
  - URL, sin conectarse: loopback, solo el parámetro `schema` y nombre de base marcado (`dev|qa|local|test|ci` para seeds, `test|ci` para integración).
  - Conexión, antes de escribir: `current_database()` debe ser la base autorizada y el servidor no debe tener roles o parámetros de servicios administrados. Eso cubre un Cloud SQL Auth Proxy en `127.0.0.1`.
- **Autorización explícita por ejecución:** `SEED_EXPECT_DB` en los seeds base y `QA_DB_NAME` en `seed:qa` y `qa:api`, que debe coincidir con la base de la URL. `DIRECT_URL` debe apuntar al mismo servidor y base. Se rechazan `NODE_ENV=production` y Cloud Run. Los mensajes no incluyen URL, credenciales ni host remoto.
- **`seed:core`:** contraseñas aleatorias en cada ejecución, que no se imprimen. Al correrlo de nuevo se reemplazan también en bases locales ya cargadas. Se conservan los IDs fijos que usa `seed:lrv`.
- **Integración:** `resetDb` verifica la conexión una vez por proceso. `npm run test:integration:migrate` valida `TEST_DATABASE_URL` y verifica la conexión efectiva antes de pasársela a `prisma migrate deploy`; también lo usa el CI. Se agrega la suite `infra.int.test.ts` (PostgreSQL 17, migraciones completas, reset y guardas contra la base real).
- **Compose:** `db` pasa a `postgres:17-alpine` con un volumen nuevo, `postgres17_data`. El volumen de PostgreSQL 14 deja de declararse, así que `down -v` no lo borra. Se agrega el servicio `db-test` (perfil `test`, `tmpfs`, `127.0.0.1:55432`). La base QA pasa a `postgres:17` con contenedor y volumen nuevos.
- No se eliminó ningún seed: los tres heredados los usa `seed:qa -- --base`.

#### Validación humana

Pendiente: revisión del PR.

#### Decisión adoptada

Pendiente de la revisión del PR.

#### Limitaciones

- La detección de servicios administrados se basa en roles y parámetros conocidos. Un PostgreSQL autogestionado remoto expuesto por túnel en loopback y con un nombre de base marcado no se distinguiría. Para ese caso queda la autorización explícita por nombre de base.
- Los emails de las cuentas de `seed:core` siguen siendo direcciones `@gmail.com` heredadas. Cambiarlas afecta a `seed:qa` y a las bases QA existentes, y queda fuera de este bloque.
- El CI actualizado solo se valida al ejecutarse en el PR.

#### Evidencia / archivos relacionados

- `Backend/scripts/guards/localDatabase.ts`, `Backend/scripts/test-db/migrate.ts`, `Backend/package.json`
- `Backend/prisma/seeds/seed.users_inmobiliarias.ts`, `seed-personas.ts`, `seed.lotes_reservas_ventas.ts`, `seed.qa.ts`, `Backend/scripts/qa/api-permisos.qa.ts`
- `Backend/tests/integration/support/testDatabaseUrl.ts`, `support/db.ts`, `infra.int.test.ts`, `Backend/tests/unit/scripts/localDatabase.guard.test.ts`
- `docker-compose.yml`, `.github/workflows/backend-ci.yml`, `Backend/.env.qa.example`
- `docs/development/setup-local.md`, `docs/development/ci-backend.md`, `docs/qa/preparacion-entorno-qa.md`


### AI-058 — Ciclo comercial de las promociones: cierre sin pisar operaciones posteriores (#393)

**Fecha:** 2026-12-10
**Área:** Backend / Promociones / Reservas / Prioridades / Ventas / Concurrencia
**Herramientas:** Claude Code (Cursor) + Docker Desktop (PostgreSQL 17 descartable)

#### Problema

El job de expiración (`expirePromotions`) y `quitarPromocion` restauraban `estadoAnterior` y `precioAnterior` del lote con un `update` incondicional. Un lote en promoción se puede reservar, vender o dar en prioridad, retirar (No Disponible) o editar de precio. Cuando la promoción vencía o se quitaba después de cualquiera de esas operaciones, el lote volvía a Disponible con el precio anterior y se pisaba la operación. El job además trabajaba sobre una lista leída antes de la transacción, así que podía cerrar una promoción que otra operación ya había cerrado y restaurar el lote de una promoción posterior. Por otro lado, al terminar una reserva o una prioridad el lote volvía a En Promoción según el estado guardado al crearla (`loteEstadoAlCrear`), aunque la promoción ya hubiera vencido o se hubiera quitado.

#### Prompt / intención

Resolver #393 (hallazgo A3-001, regla R-03): reproducir el defecto sobre PostgreSQL real, corregir expiración y quitar de forma atómica y protegida frente a concurrencia, e implementar las reglas R-03.1 a R-03.6 definidas por el equipo, reutilizando transacciones, locks y escrituras condicionadas, sin implementar completos #394, #395 ni #396 y sin tocar montos, autenticación ni RBAC.

#### Propuesta generada por IA

- **Reglas puras** (`src/domain/promocion/promocionCierre.rules.ts`):
  - `decidirCierrePromocion`: el estado vuelve al anterior solo si el lote sigue `EN_PROMOCION`; el precio de lista vuelve solo si el lote conserva el precio promocional, en cualquier estado. Siempre cierra.
  - `promocionVigente`: activa y (`fin` nulo o `fin > ahora`), la misma semántica del job (`fin <= ahora` vence).
  - `estadoLoteAlLiberar`: `EN_PROMOCION` si hay promoción vigente; si no, `DISPONIBLE`.
- **Cierre común** (`promocion.service`): todos los caminos bloquean la fila del lote con `SELECT … FOR UPDATE`, releen las promociones bajo el lock y escriben con `updateMany` condicionados (`activa: true` en la promoción; estado y precio leídos en el lote).
  - `cerrarPromocion`: expiración (`expirePromocionesVencidas`, usada por el job) y quitar. Una promoción que ya no está activa no se toca.
  - `cerrarPromocionesActivasDelLote`: crear venta (consumo, R-03.3), dentro de la transacción de la venta y después de marcar el lote VENDIDO.
  - `liberarLoteDeVentaCancelada`: cancelar venta (R-03.4). Solo corre si esa transacción pasó la venta a CANCELADA (la fila de la venta se bloquea y se relee) y solo actúa si la venta sigue siendo la dueña del lote: lote VENDIDO y ninguna otra venta en curso o escriturada. Entonces lo pasa a Disponible y cierra una promoción heredada activa. Reintentar la cancelación o cancelar una venta anterior no libera el lote ni cierra la promoción de una operación posterior.
  - `liberarLoteDeOperacion`: fin de reserva y fin de prioridad (R-03.1, R-03.2). Solo actúa si la operación que termina sigue siendo la dueña del estado del lote: lote `RESERVADO`/`CON_PRIORIDAD` y ninguna otra reserva vigente (ACTIVA, ACEPTADA, CONTRAOFERTA) u otra prioridad ACTIVA. Si es la dueña, cierra en el momento una promoción activa vencida que el job todavía no procesó y deja el lote `EN_PROMOCION` o `DISPONIBLE` según haya promoción vigente.
  - El lote se bloquea con `FOR NO KEY UPDATE`: la misma fuerza que el `UPDATE` que reemplaza (no cambia claves), así no choca con los `KEY SHARE` que toman las FK de otras tablas al insertar.
- **Reservas** (#394, parcial y justificado): `restoreLoteAfterReservaEnd` deja de escribir el lote sin condición y deja de usar `loteEstadoAlCrear`; ahora solo libera un lote que sigue `RESERVADO`. Se eliminan `computeRestoreStateFromReserva` y `computeRestoreStateFromPrioridad`, que restauraban En Promoción desde el estado guardado.
- **Ventas** (#395, protección mínima): la cancelación pasa venta, lote y promoción heredada a una sola transacción, con los efectos sobre el lote condicionados a la transición real y a que la venta sea la dueña del lote (ver `liberarLoteDeVentaCancelada`). Sin esa guarda, `cerrarPromocionesActivasDelLote` habría cerrado la promoción de una operación posterior al reintentar la cancelación: defecto introducido por la primera versión de este cambio y corregido antes del commit. Liberar el lote al reintentar la cancelación era un defecto previo (#395), cubierto por la misma guarda.
- **Orden de locks** (contrastado con los servicios relacionados):

  | Camino | Orden |
  |---|---|
  | aplicar promoción | lote → promoción (insert) |
  | expirar / quitar | lote → promoción |
  | crear reserva | lote → reserva (insert) → prioridad (cancelar la activa) |
  | crear venta | lote → promoción → venta (insert) → prioridad → reserva |
  | fin de reserva | reserva → lote → promoción |
  | fin de prioridad | prioridad → lote → promoción |
  | cancelar venta | venta → lote → promoción |

  La promoción solo se bloquea con el lote ya tomado, y ningún camino toma la promoción antes que otra fila; ningún camino toma el lote antes que una venta existente. Por eso los caminos nuevos (venta → lote y la promoción al final) no forman ciclos. Los cruces lote → prioridad/reserva (crear reserva, crear venta) contra prioridad/reserva → lote (fin de prioridad y de reserva) existían antes con el mismo orden y no los introduce este cambio; ante un cruce, PostgreSQL aborta una de las transacciones (error de deadlock) sin dejar estados a medias.
- **Frontend:** "Ver/Quitar promoción" se habilita también en lotes reservados o con prioridad que tienen una promoción activa (dato `promocionActiva` que ya trae el listado). La tarjeta distingue "cargando" de "sin promoción activa" y el texto de confirmación aclara que la reserva o prioridad no se modifica.
- **Sin migraciones ni índices.**

#### Validación humana

Reglas R-03.1 a R-03.6 e invariante económico definidos por el equipo. La primera propuesta (promoción vencida pendiente mientras el lote tuviera una operación posterior y 409 al quitar) se descartó por esa definición. Revisión del PR pendiente.

#### Decisión adoptada

- Reservar o dar prioridad no consume ni congela la promoción. Al terminar, En Promoción solo con promoción activa y vigente; si no, Disponible con precio de lista.
- Vender consume y cierra la promoción en la misma transacción; queda como historial.
- Cancelar una venta no reactiva la promoción.
- Expirar y quitar cierran siempre y definitivamente; reservados, con prioridad, vendidos y no disponibles conservan su estado. Quitar se permite con reserva o prioridad, sin 409.
- Cerrar una promoción puede restaurar el precio de lista, pero nunca modifica montos registrados (venta, seña, ofertas, planes, cuotas).

#### Limitaciones

- **Día de fin (R-06, #348):** no se decidió si el día de fin está incluido; se reutiliza la semántica del job (`fin <= ahora` vence).
- **Fuera de alcance, registrado:**
  - #394: la reactivación de una reserva a ACTIVA sigue escribiendo Reservado sin condición.
  - #395: la cancelación de venta sigue pasando el lote a Disponible sin condición.
  - #396: el editor genérico de lotes sigue permitiendo cambiar estado y precio libremente (por ejemplo, poner En Promoción sin promoción).
- **Pendiente de conciliación previa a producción (#315):** promociones activas sobre lotes vendidos antes de este cambio, cuando vender no consumía la promoción. Las que tienen fecha de fin se cierran al vencer; cualquiera se cierra al quitarla o al cancelar la venta. Las que no tienen fecha de fin quedan activas mientras la venta siga vigente. Este PR no ejecuta conciliación, no crea migraciones de datos ni toca bases remotas. Consulta de detección, de solo lectura y no ejecutada: `SELECT p."id", p."loteId", p."fin" FROM "Promocion" p JOIN "Lote" l ON l."id" = p."loteId" WHERE p."activa" AND l."estado" = 'VENDIDO' ORDER BY (p."fin" IS NULL) DESC, p."id";`
- **Venta y expiración en paralelo:** si la expiración gana el lock, la venta ve el lote en un estado distinto del validado y responde 409 ("Volvé a intentarlo"), el comportamiento previo ante cambios concurrentes.

#### Evidencia / archivos relacionados

- Antes de la primera corrección, `tests/integration/promociones.cierre.int.test.ts` tenía 9 de 15 casos en rojo. Con las reglas definitivas, 43 casos sobre PostgreSQL 17: reservas, prioridades, ventas, expiración y finalización; operaciones anteriores contra posteriores (reintento de cancelación de venta con promoción o venta posterior, venta anterior en curso, fin tardío de una reserva anterior; 5 de ellos en rojo antes de la guarda); y concurrencia real sin sleeps (expiración contra reserva y contra venta, quitar contra venta, fin de reserva o de prioridad mientras la promoción expira, cancelación de venta mientras la promoción expira, cancelaciones simultáneas, reintentos del job, edición de precio, promoción posterior).
- Frontend: `TablaLotes.promocion.test.jsx` y `PromocionCard.test.jsx` (Vitest + Testing Library), verificados también desactivando cada cambio.
- `Backend/src/domain/promocion/promocionCierre.rules.ts`, `Backend/src/services/promocion.service.ts`, `Backend/src/services/reserva.service.ts`, `Backend/src/services/prioridad.service.ts`, `Backend/src/services/venta.service.ts`, `Backend/src/domain/loteState/loteState.rules.ts`, `Backend/src/jobs/expirePromotions.ts`
- `Backend/tests/unit/domain/promocionCierre.rules.test.ts`, `Backend/tests/integration/promociones.cierre.int.test.ts` y los tests de reservas, prioridades y ventas adaptados
- `frontend/src/components/Table/TablaLotes/TablaLotes.jsx`, `frontend/src/components/Cards/Lotes/PromocionCard.jsx` y sus tests
- `Backend/documents/documentacionApi.yaml`, `docs/domain/reglas-negocio.md` (RN-005)


### AI-059 — Integridad comercial de reservas y ventas: transiciones condicionadas y lote como punto de serialización (#394, #395, #397, #356)

**Fecha:** 2026-12-10
**Área:** Backend / Reservas, Ventas, Prioridades y Lotes / Concurrencia
**Herramientas:** Claude Code (Cursor) + Docker Desktop (PostgreSQL 17 descartable)

#### Problema

Sobre la base de AI-058 (#393), que ya liberaba el lote según la promoción vigente, con escritura condicionada y control de la operación dueña del lote:

- **#394:** las transiciones de una reserva (cancelar, rechazar, expirar, reactivar, ofertar, aceptar) se validaban sobre una lectura previa y se escribían sin condición. Una transición concurrente pisaba otra ya confirmada (expiración sobre una cancelación o una aceptación), y la reactivación marcaba el lote Reservado sin condición, aunque mientras tanto se hubiera vendido o reservado.
- **#395:** una reserva consumida por una venta cancelada seguía contando como vigente (`assertReservaUnicaVigente`, la reactivación y el control de AI-058), así que el lote liberado no admitía nuevas reservas. La cancelación repetida reescribía la fecha y el motivo originales, y un cambio de estado concurrente (escriturar mientras se cancelaba) se pisaba.
- **Deadlocks reales:** crear una venta (lote → reserva/prioridad) contra terminar la reserva o cerrar la prioridad (reserva/prioridad → lote), y crear una reserva sobre un lote con prioridad (lote → prioridad) contra cancelar esa prioridad.
- **#397:** `PUT /ventas/:id` aceptaba `loteId` y trasladaba la venta a otro lote sin tocar el estado de ninguno de los dos.
- **#356:** ya estaba resuelto lo principal (AI-038, bug QA 24: fecha y motivo al cancelar). Faltaba que no reescribiera fechas ya registradas y que el pase a No Disponible fuera atómico con sus cancelaciones: una venta que confirmaba mientras tanto quedaba sobre un lote retirado.

#### Prompt / intención

Completar #394 y #395 sin rehacer lo de D2.1, resolver #397 y #356, reproducir cada defecto con pruebas sobre PostgreSQL real antes de corregirlo, y establecer un orden de bloqueos coherente sin rediseñar la concurrencia ni tomar decisiones de negocio pendientes.

#### Propuesta generada por IA

- **El lote como punto de serialización** (`src/services/loteLock.ts`, `bloquearLote`, `FOR NO KEY UPDATE`): toda transición comercial bloquea primero la fila del lote y después las de la reserva, la venta, la prioridad o la promoción. Los `loteId` leídos antes del lock no cambian después de crearse (reserva y prioridad ya lo impedían; venta, desde #397).
- **Reservas (#394):**
  - `updateReserva`: con el lote bloqueado, `updateMany` condicionado al estado validado y a `ventaId: null`; con 0 filas, 409 sin tocar el lote. La reactivación revalida bajo el lock que no haya otra reserva vigente ni prioridad activa y marca el lote Reservado solo si sigue Disponible o En Promoción (`ocuparLoteAlReactivar`).
  - `createOfertaReserva`: mismo patrón; la oferta se registra solo si la transición confirma.
  - `createVenta`: la reserva se consume con un `updateMany` condicionado al estado validado y a `ventaId: null`; si cambió (por ejemplo, a Contraoferta), la venta entera se revierte con 409.
  - La liberación del lote sigue siendo `liberarLoteDeOperacion` (AI-058), sin duplicarla.
- **Reserva consumida (#395, R-02):** `whereReservaOcupaLote` (Activa, Contraoferta, Aceptada y `ventaId: null`) es el criterio único de reserva vigente: `assertReservaUnicaVigente`, reactivación y `liberarLoteDeOperacion`. Es el criterio que ya usaban `createVenta` y el job de expiración. La reserva consumida conserva estado, montos y vínculo con la venta.
- **Ventas (#395):** todo cambio de estado corre en una transacción con la venta bloqueada; si cambió desde la lectura previa, la transición se revalida desde el estado vigente. La cancelación bloquea primero el lote; si la venta ya estaba cancelada, no reescribe estado, fecha ni motivo y no repite efectos. Pagos y planes no se tocan.
- **Prioridades:** el cierre (cancelar, finalizar, expirar) y el alta bloquean primero el lote. Antes, `createPrioridad` insertaba la prioridad y después marcaba el lote: su primer lock era el KEY SHARE que la FK toma sobre el lote, compatible con el FOR NO KEY UPDATE comercial, así que no se serializaba con las demás operaciones. No se produjo deadlock, pero el alta perdía siempre aunque llegara primera al lote (probado contra crear reserva, crear venta, No Disponible y expiración de promoción). El índice único parcial se conserva.
- **R-04:** `createVenta`, con el lote bloqueado y antes de cualquier escritura, responde 409 si hay una reserva vigente (`whereReservaOcupaLote`) en CONTRAOFERTA: no crea la venta, no consume la reserva, no cierra promociones ni toca precios o prioridades.
- **Frontend (R-02):** `fromApi` conserva `ventaId` y deriva `consumida`. El badge de estado de la tabla muestra el estado original con el sufijo "con venta"; el editor solo ofrece el estado actual y explica por qué, y la tarjeta de ofertas no ofrece acciones (helper `reservaEstados.js`). No hay estado nuevo ni cambios en filtros o listados.
- **#397:** `updateVentaSchema` declara `loteId` solo para rechazarlo con 400 ("El lote de una venta no se puede modificar"); el servicio lo rechaza también y `loteId` sale de la lista de campos escribibles. El frontend nunca lo enviaba; se quitó del adaptador.
- **#356:** `cancelActivesOnNoDisponible` recibe la transacción de `updatedLote` y conserva fecha y motivo ya registrados. El pase a No Disponible bloquea el lote, revalida la venta en curso operativa y cancela las operaciones en la misma transacción que el cambio de estado.
- **Frontend:** `createOferta` lanzaba éxito ante un 4xx (`httpJson` no lanza): ahora propaga el mensaje del backend. Las demás pantallas ya mostraban `message`.
- **Orden de bloqueos final:**

  | Camino | Antes | Ahora |
  |---|---|---|
  | crear reserva | lote → reserva → prioridad | sin cambios |
  | crear venta | lote → promoción → venta → prioridad → reserva | lote → (control R-04) → promoción → venta → prioridad → reserva |
  | crear prioridad | prioridad (FK: KEY SHARE del lote) → lote | lote → prioridad |
  | fin, reactivación u oferta de reserva | reserva → lote → promoción | lote → reserva → promoción |
  | cierre de prioridad | prioridad → lote → promoción | lote → prioridad → promoción |
  | cancelar venta | venta → lote → promoción | lote → venta → promoción |
  | otro cambio de estado de venta | sin lock | venta |
  | pase a No Disponible | sin transacción | lote → ventas, reservas, prioridades |
  | pago o recargo (AI-038, sin cambios) | cuota → venta | cuota → venta |

  Sobre un mismo lote todas las operaciones comerciales se serializan en el lote, así que no pueden esperarse en cruz. Pagos no bloquean el lote; la cancelación toma la venta después del lote y ningún camino toma el lote teniendo la venta.

- **Sin migraciones ni índices.** Un índice único parcial de "una reserva vigente por lote" depende de R-02 (estado de la reserva consumida) y de datos históricos; la barrera efectiva sigue siendo el lote bloqueado más la escritura condicionada.

#### Validación humana

El equipo aprobó R-02 y R-04. Revisión del PR pendiente.

#### Decisión adoptada

- **R-02:** la reserva consumida conserva su estado original y su vínculo con la venta aunque la venta se cancele; no pasa a Cancelada ni a un estado nuevo. Se reconoce por el vínculo con la venta y no ocupa el lote, no bloquea operaciones posteriores, no se reactiva, renegocia ni vuelve a consumir.
- **R-04:** no se concreta una venta mientras el lote tenga una reserva vigente en Contraoferta (409); la negociación se resuelve primero con las operaciones existentes.
- Criterio único de vigencia comercial `whereReservaOcupaLote` y el lote como primer bloqueo de toda transición comercial (tabla de arriba).

#### Limitaciones

- **Fuera de alcance:** #396 (editor genérico de lotes, incluido el resto de sus transiciones de estado), #398 (alquileres), #399 (pagos y planes, que bloquean cuota → venta sin pasar por el lote), #348 (fechas).
- **Restricciones de base:** no se agregan índices únicos parciales ni migraciones. La evaluación de "una reserva vigente por lote" en la base queda para después, considerando los datos heredados.
- **Datos heredados:** las reservas Contraoferta sobre lotes ya vendidos, por ventas directas anteriores a R-04, quedan como están; la expiración automática las cierra sin tocar el lote vendido. No se ejecutó ninguna conciliación.
- Si PostgreSQL detectara un deadlock fuera de los caminos revisados, aborta una transacción sin estados a medias.

#### Evidencia / archivos relacionados

- `tests/integration/reservas.ventas.integridad.int.test.ts` (39 casos, PostgreSQL 17; los 17 del cierre cubren R-02, R-04 y `createPrioridad` frente a los demás caminos, en los dos órdenes de llegada). Antes de alinear `createPrioridad`, el alta perdía en los cuatro casos en que llegaba primera; R-04 tenía 3 casos en rojo. Antes de la corrección, 16 en rojo, con tres deadlocks reales reproducidos de forma determinista (venta contra expiración de reserva, venta contra cancelación de reserva, crear reserva contra cancelar prioridad). Algunos rojos se debían al propio test y se corrigieron (ventas en curso dadas de baja simuladas con escritura directa; carrera con contraoferta sobre el lock de la reserva).
- Backend: `src/services/loteLock.ts` (nuevo), `reserva.service.ts`, `venta.service.ts`, `prioridad.service.ts`, `promocion.service.ts`, `lote.service.ts`, `src/domain/loteState/loteState.rules.ts`, `loteState.effects.ts`, `src/validations/venta.validation.ts`, `documents/documentacionApi.yaml`.
- Frontend: `src/lib/api/reservas.js` (+ `reservas.ofertas.test.js`), `src/lib/api/ventas.js` (+ `ventas.conflicto.test.js`), `src/components/Cards/Reservas/reservaEstados.js` (+ test), `ReservaEditarCard.jsx`, `OfertasReservaCard.jsx`, `TablaReservas.jsx`, `cells/StatusBadge.jsx`.
- `docs/domain/reglas-negocio.md` (RN-001, RN-002).


### AI-060 — Integridad del editor de lotes y de los alquileres activos; evaluación de restricciones (#396, #398, R-01, T-10)

**Fecha:** 2026-12-10
**Área:** Backend / Lotes y Alquileres / Concurrencia; Frontend / Editor de lotes
**Herramientas:** Claude Code (Cursor) + Docker Desktop (PostgreSQL 17 descartable)
                                      
- **#396:** el editor de lotes mandaba todo el formulario al guardar (estado, precio, ocupación…) con los valores del momento de abrirlo, y `updatedLote` lo escribía sin validar contra el estado vigente. Reproducido con servicios reales: si otra operación reservaba, vendía, promocionaba o daba prioridad al lote mientras el formulario estaba abierto, corregir la descripción lo dejaba Disponible y pisaba precio y operación. El backend además aceptaba Reservado o En Promoción por API, y Vendido sin venta.
- **#398:** los alquileres se gestionan desde `updatedLote` (ocupación). El alta leía el alquiler activo y creaba otro fuera de transacción. Reproducido: dos altas concurrentes dejaban dos alquileres ACTIVO; si el resto de la edición fallaba, el alquiler quedaba creado igual. Una finalización con datos viejos terminaba el alquiler posterior.

#### Prompt / intención

Completar #396 y #398 reutilizando el protocolo de D2.1/D2.2 (lote como primer bloqueo, `whereReservaOcupaLote`, liberaciones condicionadas), recuperar R-01 sin inventar reglas y evaluar restricciones de PostgreSQL (T-10) sin migraciones no aprobadas.

#### Propuesta generada por IA

- **R-01 recuperada** (fuentes: editor de lotes del frontend, `ESTADOS_EDITABLES_LOTE` y `ESTADOS_DERIVADOS` con los mensajes "se gestiona desde el módulo…"; AI-029, que registra que guardar Vendido exige una venta asociada; AI-038, pase a No Disponible): se asignan manualmente Disponible, No Disponible y Vendido; Reservado, En Promoción y Con Prioridad resultan de su operación. La capacidad de marcar Vendido existe solo con una venta registrada: no hay evidencia de ventas externas cargadas por el editor, y el editor ya la bloqueaba.
- **Backend (`updatedLote`):** una transacción con el lote bloqueado (`bloquearLote`, FOR NO KEY UPDATE) decide y escribe estado, alquiler, ubicación, efectos de No Disponible y el lote. Las lecturas previas quedan solo para fallar rápido.
  - `evaluarTransicionManualLote` (regla pura, `loteState.rules.ts`) con las operaciones vigentes leídas bajo el lock: 400 para los estados derivados; 409 para Vendido sin venta y para Disponible con venta (`whereVentaOcupaLote`, R-05), reserva vigente (`whereReservaOcupaLote`), prioridad activa o la promoción activa de un lote En Promoción, con el mensaje de la operación que corresponde usar.
  - Control optimista localizado: `estadoEsperado`, `precioEsperado` y `alquilerActivoEsperadoId` (no se escriben; obligatorios con su cambio desde el cierre, ver Decisión adoptada) deben coincidir con los vigentes; si no, 409 sin escribir. Sin columnas de versión ni ETags.
  - Las ediciones descriptivas no requieren operaciones adicionales y se conservan aunque el lote haya cambiado comercialmente.
- **Frontend (`lotePayload.js`):** el editor manda solo los campos modificados respecto de la referencia que inicializó el formulario (con normalización de números, valores vacíos y cambios deshechos) y, para estado, precio y ocupación, el valor esperado de esa misma referencia (ver "Correcciones de la revisión"). Sin cambios no llama al backend. Los mensajes de conflicto del backend se muestran tal cual.
- **Alquileres (`sincronizarAlquiler`):** dentro de la misma transacción. Alquilado con el mismo inquilino no hace nada; con otro, finaliza el activo y crea uno nuevo (comportamiento existente); No alquilado finaliza el activo y repetirlo no tiene efectos. Con datos heredados de varios activos responde 409 sin tocarlos (corregido en el cierre: la primera versión los finalizaba). No hay reactivación ni cambio de lote de un alquiler: no existen esas capacidades.
- **Orden de bloqueos de `updatedLote`:** lote → persona inquilina (FOR SHARE, solo al alquilar; ver "Correcciones de la revisión") → alquiler → ubicación → ventas, reservas y prioridades canceladas (No Disponible) → lote. El resto de los caminos (AI-058, AI-059) no cambia; todos toman el lote primero.

#### Evaluación T-10 (sin migraciones)

| Invariante | Predicado | Protección actual | Recomendación |
|---|---|---|---|
| Una reserva vigente por lote | `"estado" IN ('ACTIVA','ACEPTADA','CONTRAOFERTA') AND "ventaId" IS NULL` (igual a `whereReservaOcupaLote`) | Lote bloqueado + escritura condicionada (AI-037, AI-059) | Preparada; diferir hasta correr la detección sobre datos reales (#315): reservas en Contraoferta sobre lotes vendidos antes de R-04 pueden duplicar |
| Una venta que ocupa el lote | `"estado" IN ('INICIADA','CON_BOLETO','ESCRITURADO')` (todas las bajas lógicas incluidas, como `whereVentaOcupaLote`) | Lote bloqueado + `updateMany` condicionado (bug QA 23) | Diferir: depende de confirmar que no hay reventas cargadas tras una escritura dada de baja |
| Una prioridad activa por lote | `"estado" = 'ACTIVA'` | Índice existente `Prioridad_loteId_activa_key` | Conservar sin cambios; sigue coherente |
| Un alquiler activo por lote | `"estado" = 'ACTIVO'` | Lote bloqueado (este cambio) | Preparada; implementar con aprobación, tras la detección (la carrera anterior pudo dejar duplicados) |
| Una promoción activa por lote | `"activa"` (sin condiciones temporales) | Lote condicionado en `aplicarPromocion` (AI-037) y cierres bajo lock (AI-058) | Diferir: baja prioridad; las promociones heredadas sobre lotes vendidos (#315) son una por lote |

Los cuatro índices nuevos se crearon y revirtieron (`BEGIN … ROLLBACK`) sobre la base descartable para validar los predicados. Consultas de detección, de solo lectura y no ejecutadas sobre datos reales:

```sql
SELECT "loteId", count(*) FROM "Reserva" WHERE "estado" IN ('ACTIVA','ACEPTADA','CONTRAOFERTA') AND "ventaId" IS NULL GROUP BY "loteId" HAVING count(*) > 1;
SELECT "loteId", count(*) FROM "Venta" WHERE "estado" IN ('INICIADA','CON_BOLETO','ESCRITURADO') GROUP BY "loteId" HAVING count(*) > 1;
SELECT "loteId", count(*) FROM "Alquiler" WHERE "estado" = 'ACTIVO' GROUP BY "loteId" HAVING count(*) > 1;
SELECT "loteId", count(*) FROM "Promocion" WHERE "activa" GROUP BY "loteId" HAVING count(*) > 1;
```

Una migración seguiría el patrón de `20261113120000_prioridad_una_activa_por_lote`: abortar si la detección encuentra filas, sin corregir datos.

#### Validación humana

El equipo aprobó las decisiones de R-01 y T-10 y, en el cierre, conservar el rechazo del cambio de inquilino en lotes No Disponibles (ver Decisión adoptada). La revisión del PR #426 confirmó el backend, las pruebas unitarias, las 169 de integración y el build del frontend, y pidió dos correcciones y tres ajustes menores, resueltos en "Correcciones de la revisión". Pendiente la nueva revisión.

#### Decisión adoptada

- **Habilitar un lote No Disponible:** vuelve a En Promoción si tiene una promoción activa y vigente (sin extender su fin); una activa vencida se finaliza en ese momento, aunque el job no haya corrido, y el lote vuelve a Disponible; una promoción quitada no se recupera; el precio editado después no se pisa. Implementado con `estadoAlHabilitarLote` (`promocion.service`), que reutiliza el cierre de D2.1 dentro de la transacción de `updatedLote`.
- **Disponibilidad y ocupación son independientes:** pasar a No Disponible conserva el alquiler y el inquilino; en un lote No Disponible el existente se puede finalizar, pero no se crea uno nuevo ni se cambia de inquilino (implica finalizar y crear: 400, sin modificar el alquiler vigente ni el historial). El editor habilita finalizar y no ofrece alquilar ni cambiar de inquilino en ese caso.
- **Alta habitual:** `POST /lotes` solo admite Disponible o No Disponible (schema y servicio, 400 antes de cualquier escritura). Los consumidores revisados son el alta del frontend (se quitó Vendido) y el modal heredado de `Layout`, que no envía estado; seeds y scripts escriben con Prisma directamente y no usan el endpoint.
- **Restricciones T-10:** se aprueban funcionalmente dos índices únicos parciales (reservas vigentes y alquileres activos); se conserva el de prioridades y se difieren los de ventas y promociones. **La aprobación funcional no es su aplicación sobre entornos reales:** el SQL está en `Backend/migraciones-pendientes/`, fuera de `prisma/migrations` (que el CD aplica solo), con el procedimiento de activación en su README.
- **Inconsistencias heredadas sin conciliación automática:** varios alquileres activos en un lote → 409 a cualquier cambio de ocupación, sin elegir ni finalizar ninguno.
- **Valores esperados obligatorios** con el cambio comercial que acompañan (`estadoEsperado` con `estado`, `precioEsperado` con `precio`, `alquilerActivoEsperadoId` con `ocupacion`): omitirlo responde 400, porque no equivale a "sin alquiler" ni a "sin cambios". null es un valor (sin precio, sin alquiler activo). Así, dos altas concurrentes que vieron el lote sin alquiler no se convierten en un cambio de inquilino, y quien vio el lote sin alquiler no finaliza ni reemplaza uno creado después. El único consumidor real (el editor) ya los enviaba; el cambio de inquilino se conserva informando el alquiler vigente.

#### Restricciones T-10: SQL definitivo y validación

- `migraciones-pendientes/20261210120000_reserva_vigente_unica_por_lote/migration.sql`: precondición (`RAISE EXCEPTION` si algún lote tiene más de una reserva ACTIVA, ACEPTADA o CONTRAOFERTA sin venta) y `CREATE UNIQUE INDEX "Reserva_loteId_vigente_key" ON "public"."Reserva"("loteId") WHERE "estado" IN ('ACTIVA','ACEPTADA','CONTRAOFERTA') AND "ventaId" IS NULL`.
- `migraciones-pendientes/20261210120100_alquiler_activo_unico_por_lote/migration.sql`: precondición y `CREATE UNIQUE INDEX "Alquiler_loteId_activo_key" ON "public"."Alquiler"("loteId") WHERE "estado" = 'ACTIVO'`.
- Ninguna borra, concilia ni cambia estados. Si entra un duplicado entre la comprobación y la creación, `CREATE UNIQUE INDEX` también falla: la migración no queda a medias. La creación toma un lock SHARE sobre la tabla durante la construcción (milisegundos con el volumen esperado); conviene una ventana de baja actividad. `CONCURRENTLY` no se usa porque no admite el bloque transaccional ni la comprobación previa.
- Validado sobre PostgreSQL 17 descartable (`restricciones.pendientes.int.test.ts`): permite historial (finalizadas y consumidas; alquileres finalizados), impide duplicados vigentes, consumir y cancelar permite una reserva nueva, finalizar permite alquilar de nuevo, la detección encuentra duplicados y la migración falla sin modificar los datos, y los servicios traducen la violación del índice a 409 sin escrituras parciales. También se aplicaron con `psql -f` y se revirtieron. `tests/unit/architecture/restricciones.pendientes.test.ts` ata el predicado de reservas a `ESTADOS_RESERVA_OCUPA_LOTE` y verifica que no estén activadas.

#### Correcciones de la revisión (PR #426)

Ambos defectos se reprodujeron antes de corregirlos: con el componente real y con servicios reales sobre PostgreSQL 17.

- **Referencia inicial del editor (bloqueante).**
  - *Causa:* `LoteEditarCard` inicializaba el formulario solo al cambiar `[detalle?.id, open]`, pero armaba el payload contra `buildInitialForm(detalle)` del `detalle` del momento. El Dashboard abre el editor con la fila del listado y después `fetchAndMergeLote` fusiona el detalle fresco con la misma id. La referencia pasaba a ser el dato fresco y el formulario seguía mostrando el viejo.
  - *Efecto reproducido:* en un lote No Disponible habilitado por otro operador, editar solo la descripción enviaba `estado: "No Disponible"` con `estadoEsperado: "Disponible"`. El backend lo aceptaba, porque el esperado era el vigente. Lo mismo pasaba con el precio y con la ocupación: si el lote se había alquilado, se enviaba la finalización del alquiler nuevo con su id correcto. De 17 escenarios del componente, 11 quedaron en rojo.
  - *Solución:* la estrategia B. La sesión de edición guarda una referencia (`crearReferencia`): el lote que inicializó el formulario y sus valores iniciales. El payload toma de ella los campos modificados, los valores esperados, el alquiler activo y la ubicación.
    - Al abrir o cambiar de lote, formulario y referencia se inicializan juntos.
    - Si llega un detalle fresco del mismo lote y el usuario no modificó nada, se adoptan los dos juntos. El formulario muestra el dato fresco y un cambio intencional posterior informa ese valor como esperado.
    - Si el usuario ya modificó algo, se conservan su formulario y la referencia sobre la que editó. Un cambio comercial hecho sobre datos viejos lo rechaza el backend con 409.
    - Nunca se actualiza la referencia sola. Restablecer y Cancelar reinician los dos desde el detalle vigente.
    - Se descartó la estrategia A, conservar la referencia toda la sesión: dejaría en pantalla el dato de la fila durante toda la edición y haría fallar cambios comerciales legítimos sobre un dato que ya había llegado.
- **Respuesta del PUT sin `alquilerActivo` (bloqueante).**
  - *Causa:* `updatedLote` devolvía el `tx.lote.update` sin los alquileres. El editor convertía la ausencia en `alquilerActivo: null`. Al reabrirlo sin recargar, finalizar el alquiler enviaba `alquilerActivoEsperadoId: null` y recibía un 409 falso.
  - *Solución:*
    - Una sola regla de selección para listado, detalle y respuesta: `INCLUDE_ALQUILER_ACTIVO` y `conOcupacion`. Se agregó `orderBy: { id: 'asc' }` para que el caso heredado sea determinista, sin elegir ni conciliar.
    - La respuesta lee el alquiler en el mismo UPDATE, después de `sincronizarAlquiler`, así que es el estado resultante de la transacción.
    - En el editor, si una respuesta no informa la ocupación, se conserva lo último conocido en lugar de suponer "sin alquiler".
- **Expectativas de pruebas (menor).** El `test.each` del formulario viejo aprobaba con cualquier status, porque omitía los esperados (400). Ahora hay tres casos explícitos con verificación de lo persistido:
  - esperados omitidos → 400 que nombra los campos;
  - presentes pero desactualizados → 409;
  - coincidentes → evaluación normal.

  El caso de atomicidad del alquiler también dejó de aceptar cualquier error.
- **`updateLoteState` (menor).** No tenía consumidores: ningún servicio, controlador, ruta, script ni frontend lo usaba. Solo aparecía en su propio test y en dos mocks; `reserva.service` ni siquiera importa `lote.service`, así que esas aserciones nunca podían fallar. Se eliminó con sus tests. Las aserciones de reservas pasaron a comprobar que el lote no se escribe en la transacción donde eso es lo esperado.
- **Persona inquilina en la transacción (menor).** La validación previa podía quedar vieja mientras la edición esperaba el lote. Se reprodujeron tres carreras:
  - una baja lógica concurrente dejaba un alquiler activo con inquilino ELIMINADO;
  - un borrado definitivo terminaba en un error de FK genérico;
  - una baja que confirmaba después del alta dejaba a la persona ELIMINADO con alquiler activo, porque `eliminarPersona` comprobaba y actualizaba sin lock.

  Mover la consulta a la transacción no alcanzaba. La solución tiene dos partes:
  - `revalidarInquilino` relee la persona con FOR SHARE dentro de la transacción del lote, solo al alquilar o cambiar de inquilino. Aplica las mismas reglas: existe (404) y está operativa (400).
  - `eliminarPersona` decide la comprobación de alquileres activos y la baja con la persona bloqueada (FOR NO KEY UPDATE). Las dos operaciones se excluyen: la que llega segunda ve el resultado de la primera. El borrado definitivo ya bloqueaba la persona FOR UPDATE.

  Orden de bloqueos: lote → persona. La baja y el borrado de personas no bloquean lotes, así que no hay inversión. No se agregaron reglas sobre personas.

#### Limitaciones

- **Activación pendiente** de las dos restricciones: detección sobre datos reales, conciliación (#315), verificación de la versión desplegada en staging y traslado a `prisma/migrations` con un timestamp posterior a la última aplicada (ver README).
- **Pendientes de migración de datos históricos (#315):** el alta habitual no es el procedimiento de importación. La migración deberá revisar lotes con ventas anteriores al sistema, ventas históricas incompletas, reservas anteriores, alquileres vigentes e históricos (incluidos varios activos en un mismo lote), inquilinos sin alquiler asociado (`Lote.inquilinoId` legado: ya no se escribe y los listados lo muestran si no hay alquiler activo), promociones y prioridades anteriores, y estados comerciales sin operación relacionada. No se inventan operaciones para justificar estados heredados.
- `ModalGestionLote` (heredado, abierto con `?editLotId`) manda el lote crudo con `estado` en formato de base, que la validación rechaza; no puede sobrescribir datos y no se modificó.
- **Fuera de alcance:** #399 (pagos y planes).

#### Evidencia / archivos relacionados

- PR #426: `frontend/src/components/Cards/Lotes/LoteEditarCard.referencia.test.jsx` (17 escenarios del componente real; 11 en rojo antes de corregir) y, en `lotes.alquileres.integridad.int.test.ts`, la respuesta del PUT (7), la persona inquilina con el lote bloqueado (4, 3 carreras en rojo antes de corregir) y las expectativas 400/409/coincidentes del formulario viejo; unitarios de `revalidarInquilino` en `lote.service.test.ts`.
- `tests/integration/lotes.alquileres.integridad.int.test.ts` (54 casos en el cierre, 73 tras la revisión, PostgreSQL 17) y `tests/integration/restricciones.pendientes.int.test.ts` (7 casos). Antes de la corrección, 23 en rojo: los defectos reales (formulario viejo que pisa estado y precio en los cuatro casos, estados derivados y Vendido aceptados, dos altas concurrentes con dos alquileres activos, alquiler creado aunque la edición falle) y los casos de valores esperados, que todavía no existían.
- Backend: `src/services/lote.service.ts`, `src/services/persona.service.ts` (PR #426: `eliminarPersona` con la persona bloqueada), `src/domain/loteState/loteState.rules.ts`, `src/services/promocion.service.ts` (`whereVentaOcupaLote`), `src/validations/lote.validation.ts`, `documents/documentacionApi.yaml`; tests unitarios de reglas y del servicio de lotes.
- Frontend: `src/components/Cards/Lotes/lotePayload.js` (+ test), `LoteEditarCard.jsx`, `LoteCrearCard.jsx`, `src/lib/validations/loteCreate.schema.js` (+ test), `src/lib/api/lotes.update.test.js`.
- `Backend/migraciones-pendientes/` (SQL candidato y README).
- `docs/domain/reglas-negocio.md` (RN-006, RN-007).                                      

### AI-061 — Integridad y concurrencia financiera: la venta como punto de serialización de pagos y planes (#399)

**Fecha:** 2026-12-10
**Área:** Backend / Pagos y planes de financiación / Concurrencia; Frontend / Pagos de la venta

#### Problema
AI-038 dejó como observación que el reemplazo de plan y el registro de un pago no se serializaban. La rama sale de `main` (24eba9e, con D2.1 y D2.2) y no incluye D2.3 (AI-060), que no toca pagos ni planes. Sobre el código vigente:

- **Pago:** validaba plan vigente, pertenencia de la cuota y primera cuota pendiente **antes** de la transacción. Dentro, bloqueaba cuota → venta (`FOR UPDATE`) y releía solo la cuota y el estado de la venta, no el plan. Imputaba el pago al plan leído antes.
- **Reemplazo:** no bloqueaba nada. Calculaba el saldo real (Σ exigible − Σ pagos del plan) dentro de la transacción, pero sin lock: un pago podía confirmar entre ese cálculo y el commit. La versión nueva salía de la lectura previa.
- **Alta del plan inicial:** comprobaba la ausencia de plan vigente y el monto de la venta fuera de la transacción.

Reproducido con services reales sobre PostgreSQL 17 antes de corregir (7 escenarios en rojo, 9 garantías existentes en verde):

| Escenario | Antes | Causa |
|---|---|---|
| B: reemplazo confirma mientras el pago espera | el pago se imputa al plan Reemplazado | el plan no se relee bajo lock |
| A: pago confirma mientras el reemplazo está en curso | el plan nuevo refinancia el saldo sin ese pago | saldo calculado sin lock sobre los pagos |
| recargo mientras se reemplaza el plan | el recargo se aplica a una cuota del plan Reemplazado | ídem B |
| C: dos reemplazos simultáneos | el segundo cae en P2002 (`ventaId, version`): 409 genérico "Violación de unicidad" | sin serialización ni relectura |
| reemplazo preparado sobre un plan ya reemplazado (v2 con pagos) | reemplaza v2 en silencio si la suma coincide | no identifica el plan que se quería reemplazar |
| D: dos altas simultáneas del plan inicial | P2002, 409 genérico | ídem C |
| alta con el monto de la venta editado en paralelo | plan por $9.000 sobre una venta de $9.500 | monto leído antes de la transacción |

Datos persistidos en A y en B (venta de $9.000, plan 3 × $3.000, pago previo de $1.000, pago concurrente de $500): pagos por $1.500 imputados al plan v1 Reemplazado y plan v2 por $8.000. La deuda total quedó en $9.500: $500 cobrados dos veces.

No hubo deadlocks. Las garantías de AI-038 seguían funcionando: dos pagos sobre la misma cuota, límite del saldo, pago contra cancelación en los dos órdenes, ventas distintas sin espera y atomicidad ante fallos.

#### Prompt / intención

Resolver #399 completo: pagos sobre cuotas válidas, reemplazos sobre información vigente, ningún pago omitido ni imputado a un plan reemplazado, historial conservado, atomicidad y conflictos controlados, sin deadlocks con el protocolo comercial de D2. Reproducir antes de corregir, no redefinir reglas financieras y exponer las decisiones pendientes.

#### Propuesta generada por IA

- **La venta como punto de serialización financiero** (`src/services/ventaLock.ts`, `bloquearVenta`, `FOR NO KEY UPDATE`). Pago, recargo, alta y reemplazo de plan bloquean primero la venta y releen bajo el lock lo que deciden: estado de la venta, plan vigente, cuota, saldo y pagos.
  - `FOR NO KEY UPDATE` serializa con los cambios de estado de la venta y entre operaciones financieras, y no bloquea los KEY SHARE de las FK que la referencian (archivos, reservas consumidas, planes y pagos de la propia transacción).
  - Los cambios de estado de `venta.service` usan el mismo helper; es el mismo lock que ya tomaban.
- **Pago y recargo:**
  - `releerCuotaDelPlanVigente` reemplaza a `bloquearCuotaYVenta`. Si la cuota ya no pertenece al plan vigente, responde 409 ("El plan de pagos fue reemplazado mientras se registraba el pago…") sin registrar nada. No traslada el pago y la cuota anterior no cambia.
  - Bajo el lock se revalidan la primera cuota pendiente y el saldo. El pago se imputa al plan releído.
  - Sin lock explícito de la cuota: todas sus escrituras pasan por la venta.
- **Reemplazo:**
  - El body exige `planVigenteEsperadoId` (el plan que el operador estaba viendo). Si no es el vigente, 409 antes de abrir la transacción.
  - Bajo el lock se relee el plan vigente (otro reemplazo confirmó antes → 409) y se recalcula el saldo real. Si difiere de la lectura previa (pago o recargo concurrente), 409: el cronograma se armó sobre un saldo que ya no existe.
  - El plan anterior se cierra con `updateMany` condicionado a `esVigente`, como defensa.
- **Alta del plan inicial:** bajo el lock se revalidan la ausencia de plan vigente (409 claro en lugar de P2002) y que monto − seña siga siendo el saldo a planificar (409 si cambió).
- **Semántica preservada:** la fórmula del saldo real, el plan inicial sobre venta − seña, la regla "reemplazo solo con pagos", la moneda fija, el cálculo de `estadoCobro` y las validaciones de cuotas no cambian. Se verificó con Decimal exacto, sin tolerancias, que Σ pagos + saldo del plan vigente = monto de la venta, gane quien gane.
- **Frontend:**
  - El formulario de reemplazo envía `planVigenteEsperadoId` (helper `planReemplazoPayload.js`).
  - Los cuatro conflictos nuevos tienen mensaje propio en `pagoErrorMapper`.
  - Al cerrar un formulario de pagos (por ejemplo, después de un 409) la página vuelve a leer el contexto con el `fetchContext` existente, sin reintentar la operación.
  - Los errores HTTP ya se propagaban y el éxito solo se mostraba tras un 2xx.
- **OpenAPI:** descripciones de `registrarPago`, `aplicarRecargo`, `crearPlanPago`, `reemplazarPlanPago` y, en el cierre, `actualizarVenta`; `PlanPagoReemplazar.planVigenteEsperadoId` obligatorio. Mismo número de operaciones.
- **Orden de bloqueos:**

  | Camino | Antes | Ahora |
  |---|---|---|
  | registrar pago | cuota → venta | venta → (plan, cuota) → escritura de cuota y venta |
  | aplicar recargo | cuota → venta | venta → (plan, cuota) → escritura de cuota y venta |
  | reemplazar plan | sin lock (plan → venta por las escrituras) | venta → plan anterior → plan y cuotas nuevos |
  | alta del plan inicial | sin lock | venta → plan y cuotas |
  | cancelar venta (AI-059, sin cambios) | lote → venta → promoción | lote → venta → promoción |
  | otro cambio de estado de venta (sin cambios) | venta | venta |
  | cambio de monto de venta (cierre) | sin lock | venta → lectura del plan vigente |
  | pase a No Disponible (sin cambios) | lote → ventas | lote → ventas |

  Ningún camino financiero bloquea el lote ni toma la venta teniendo una cuota, así que no se forma un ciclo con lote → venta.

- **Restricción de base:** `migraciones-pendientes/20261210130000_plan_vigente_unico_por_venta/` (ver "Cierre funcional").
  - Índice: `CREATE UNIQUE INDEX "PlanPago_ventaId_vigente_key" ON "PlanPago"("ventaId") WHERE "esVigente" = true`.
  - `@@unique([ventaId, version])` impide versiones repetidas, no dos planes vigentes con versiones distintas. Con los services corregidos no se reprodujo un doble vigente: el índice es una defensa frente a escrituras que no pasan por ellos.
  - Detección de solo lectura: `SELECT "ventaId", count(*) FROM "PlanPago" WHERE "esVigente" GROUP BY "ventaId" HAVING count(*) > 1`.
  - Demostrado sobre la base descartable:
    - bloquea el segundo vigente y admite el historial;
    - falla sin modificar datos si hay duplicados;
    - no interfiere con alta, pago y reemplazo.

    También se aplicó el archivo completo con `psql` y se eliminó.

#### Cierre funcional (segunda pasada)

Decisiones aprobadas por el equipo después de la primera pasada, implementadas en esta rama:

1. **Venta cancelada:** no admite alta ni reemplazo de plan. `assertVentaAdmitePlanes` (`pago.shared.ts`) responde 409 en la prelectura y otra vez bajo el lock de la venta, así que una cancelación que confirma antes gana en los dos órdenes. No se cierran planes existentes, no se tocan saldos históricos y la venta eliminada sigue con su propio 409.
2. **Monto con plan vigente:** `updateVenta` toma el lock de la venta también cuando el body trae `monto`, y `validarCambioDeMonto` decide bajo ese lock:
   - un monto igual (comparación Decimal) se descarta del update;
   - un monto distinto con plan vigente, con o sin pagos y aunque esté saldado, responde 409 sin aplicar ningún campo del request;
   - las cuotas no se ajustan;
   - no se agrega un camino venta → lote: el lote solo se bloquea, como antes, al cancelar.

   En el frontend, `tienePlanVigente` (`ventaState.js`) usa el `planPagos` filtrado por `esVigente` que el backend ya incluye en listado y detalle (`VENTA_INCLUDE`), sin consultas nuevas. `VentaEditarCard` deshabilita el campo con una explicación y no envía el monto. El 409 se muestra en el campo: antes `errors.monto` no se renderizaba.
3. **`estadoCobro` manual:** se mantiene por pedido explícito del cliente; no es deuda técnica. Se documentó en RN-008 qué representa y cómo convive con el recálculo. Hechos verificados en el código:
   - Valores PENDIENTE, EN_CURSO y PAGO_COMPLETO.
   - Escritura manual por `PUT /ventas/:id` (ADMINISTRADOR, GESTOR), desde el selector "Estado de cobro" de `VentaEditarCard`. `puedeEditarEstadoCobro` lo oculta en canceladas; el backend no restringe. `createVenta` usa el valor enviado o PENDIENTE.
   - Recálculo solo en tres operaciones, con `determinarEstadoCobro(pagado, saldo)`: PAGO_COMPLETO si saldo ≤ 0, PENDIENTE si pagado ≤ 0, si no EN_CURSO.
     - `registrarPagoEnVenta` y `aplicarRecargoManualEnVenta` usan Σ `montoPagado` y Σ `saldoPendiente` de las cuotas del plan vigente.
     - `reemplazarPlanPagoVigente` usa Σ de todos los pagos de la venta y Σ saldo del plan nuevo.
   - No recalculan: el alta del plan inicial, la cancelación y el resto de `updateVenta`.
   - El valor manual se sobrescribe en la próxima operación que lo recalcula. No modifica cuotas, pagos ni saldo.
   - ESCRITURADO + PAGO_COMPLETO es "venta finalizada" (`isVentaFinalizada`) y habilita la baja lógica (`assertVentaEliminable`). La pantalla lo usa para badges, filtros y la lógica de baja.

   No se agregó un flag de override ni estados nuevos.
4. **Índice aprobado, pendiente de activación:** el SQL sigue en `migraciones-pendientes/` y no en `prisma/migrations`.
   - `conConflictoDeUnicidad` traduce un P2002 del alta o del reemplazo a 409 con mensaje claro, sin escrituras parciales.
   - Una prueba de integración nueva fuerza la carrera contra una inserción directa con el índice aplicado.
   - La activación sigue seis pasos: detección, conciliación (#315), verificar la versión desplegada, incorporar a la cadena de Prisma, despliegue coordinado y verificación.
   - Mientras D2.3 no estaba en `main`, los pasos vivían en un `ACTIVACION.md` junto al SQL, para no crear un conflicto add/add con el README de D2.3. Con #426 y #431 en `main`, se consolidaron en `migraciones-pendientes/README.md` junto con los índices de reservas y alquileres, y `ACTIVACION.md` se eliminó (revisión del PR #431).

**Formulario de reemplazo desactualizado sobre el mismo plan:** el caso es un formulario abierto con saldo $8.000, mientras otro operador registra $500 sobre ese plan. No hace falta un campo nuevo.
- La prevalidación del reemplazo vuelve a correr la validación Zod de la suma con el saldo real que calcula el backend. El formulario se rechaza con 409 ("La suma de las cuotas (8000.00) no coincide con el monto esperado (7500.00)") sin escrituras.
- Si el pago confirma entre la prevalidación y el lock, el saldo bajo lock difiere de la lectura previa y también responde 409.
- El frontend traduce el mensaje a "no coincide con el saldo pendiente actual… cerrá el formulario para ver el saldo actualizado". Al cerrar, la página relee el contexto.
- Es distinto de la tolerancia de #401, que se trata en "Limitaciones".

#### Validación humana

Las cuatro decisiones del cierre funcional fueron aprobadas por el equipo. La activación del índice queda sujeta a la coordinación descrita en `migraciones-pendientes/README.md`. El resto de la implementación queda sujeto a la revisión del PR.

#### Decisión adoptada

- La venta es el primer bloqueo de toda operación financiera y de los cambios de monto (tabla de arriba).
- El reemplazo identifica el plan sobre el que se armó.
- Las ventas canceladas no admiten planes nuevos.
- El monto queda congelado mientras haya plan vigente.
- `estadoCobro` sigue editable a mano y queda documentado.
- El índice de plan vigente único queda aprobado y pendiente de activación.

Se conservan las demás reglas de pagos, saldos y planes. No se registra como aprobada ninguna otra interpretación financiera.

#### Limitaciones

- **Pendientes para D3.2 (sin decisión ni implementación en esta rama):**
  - **R-08:**
    - planes heredados con la seña incluida (I8 2A), con base distinta entre frontend (`resumen.saldoPendienteTotal`) y backend (Σ exigible − Σ pagos del plan);
    - modificación de reservas ya consumidas por una venta;
    - cómo corregir legítimamente un monto mal cargado cuando ya hay plan vigente.
  - **R-14 / #400:** corrección de un plan sin pagos. Hoy el reemplazo exige pagos y no existe otro camino.
  - **Recálculo de `estadoCobro`:** un recargo sobre el plan nuevo antes de su primer pago lo calcula solo con los pagos de ese plan y puede pasarlo a PENDIENTE aunque la venta tenga pagos anteriores. El reemplazo, en cambio, cuenta todos los pagos de la venta. Identificado por inspección, no reproducido.
  - **#401, precisión decimal:** los montos se operan como `number` con `roundMoney2` y la suma de cuotas tolera 0,01. Una diferencia de saldo de hasta 0,01, por ejemplo un pago concurrente de 0,01, puede pasar la validación con cuotas que suman 0,01 más que el saldo real. Bajo el lock el saldo se compara exacto contra la prelectura, lo que cubre el caso concurrente posterior a la prevalidación. No se migró a Decimal.
  - **#315, datos financieros heredados:** conciliación de ventas con más de un plan vigente antes de activar el índice, y de planes heredados inconsistentes.
- **Lecturas:** `getPagosContextByVentaId` arma el contexto con varias consultas fuera de una transacción. Durante una operación concurrente puede mostrar una foto mixta: la pantalla se actualiza después y el backend revalida todo bajo lock.
- **Escrituras por fuera de los services** (scripts, cargas manuales) no toman el lock de la venta. El índice, cuando se active, cubre el doble vigente. No se propone una FK compuesta pago ↔ cuota ↔ plan.
- **Detección del plan en el editor de ventas:** si la venta llegara sin `planPagos`, el campo no se bloquea en pantalla. El backend sigue rechazando con 409 y el mensaje se muestra en el campo.
- **Compatibilidad del contrato:** un cliente que no envíe `planVigenteEsperadoId` recibe 400 en el reemplazo. Frontend y backend se despliegan por separado, así que una pestaña abierta con el frontend anterior debe recargarse.
- **Integración con D2.3 (AI-060):** se integra aparte. Puede haber conflictos textuales al final de este archivo, en `docs/domain/reglas-negocio.md` (RN-008 después de RN-007) y en `documentacionApi.yaml`, en zonas distintas. Resuelto tras el merge de ambos PR: el índice de esta rama se incorporó al README común de `migraciones-pendientes/`.

#### Evidencia / archivos relacionados

- `Backend/tests/integration/pagos.concurrencia.int.test.ts` (32 casos):
  - primera pasada: escenarios A–D, recargo con reemplazo, solicitud desactualizada, alta contra edición de monto, pagos concurrentes, cancelación en los dos órdenes, ventas distintas y atomicidad con un trigger que hace fallar la escritura de cuotas. Antes de la corrección: 7 en rojo;
  - cierre: formulario desactualizado sobre el mismo plan, planes sobre venta cancelada, cancelación contra alta y contra reemplazo en los dos órdenes, monto sin plan, monto con plan (sin pagos, parcial, saldado), mismo monto con otros campos, alta contra monto, reemplazo contra monto en los dos órdenes, y `estadoCobro` manual sobrescrito por el siguiente pago.
- `Backend/tests/integration/planes.restriccion.pendiente.int.test.ts` (6 casos, incluida la carrera contra una inserción directa con el índice aplicado).
- Tests unitarios:
  - `Backend/tests/unit/services/pago.service.test.ts` (protocolo actualizado);
  - `pago.planes.service.test.ts` (nuevo: venta cancelada y P2002 → 409);
  - `venta.service.test.ts` (monto con plan vigente);
  - contratos en `body.ids.adoption`, `body.numbers.adoption` y `params.contract.routes`.
- Backend:
  - `src/services/ventaLock.ts` (nuevo), `pago.shared.ts`, `pago.service.ts`, `pagoPlanReemplazo.service.ts`, `venta.service.ts`;
  - `src/validations/pago.validation.ts`;
  - `documents/documentacionApi.yaml`;
  - `migraciones-pendientes/20261210130000_plan_vigente_unico_por_venta/migration.sql` y `migraciones-pendientes/README.md` (procedimiento común de activación).
- `Backend/tests/unit/architecture/restricciones.pendientes.test.ts` (índice, predicado, coherencia con el modelo y que no esté activo).
- Frontend:
  - `src/components/Pagos/planReemplazoPayload.js` (+ test), `PlanCrearForm.jsx`;
  - `src/pages/VentaPagosPage.jsx` (+ test);
  - `src/utils/pagoErrorMapper.js` (+ test), `ventaErrorMapper.js`, `ventaState.js` (+ test `ventaState.planVigente.test.js`);
  - `src/components/Cards/Ventas/VentaEditarCard.jsx` (+ test `VentaEditarCard.monto.test.jsx`), `Cards/Base/cards.css` (`.fieldHint`).
- `docs/domain/reglas-negocio.md` (RN-008).
- Validación local con Node v22.23.4 (no Node 24, sin CI):
  - backend: 122 suites y 4335 tests; OpenAPI y rutas 32 suites y 1696 tests; typecheck y build OK;
  - integración: 9 suites y 146/146 en tres corridas completas;
  - frontend: 13 archivos y 62/62, build OK, ESLint sin errores nuevos (112 de 112 en la línea base), `test:lint-baseline` y `test:preparation` OK.


### AI-062 — Copropietarios de lote: relación M:N con propietario principal obligatorio (#427)

**Fecha:** 2026-12-11
**Área:** Backend / Lotes, Personas / Prisma; Frontend / Lotes, Personas; Seed de staging
**Herramientas:** Claude Code (Opus 5.5)

#### Problema

Un lote solo admitía un propietario (`propietarioId`). Los lotes en condominio se cargaban con un titular y los demás quedaban en la descripción, sin vínculo con la Persona: no aparecían en los filtros, en la ficha de la persona ni en el guard de borrado. La migración de datos (CCLF-MIG-001, D7) necesita dónde cargar los cotitulares.

La rama sale de `main` (d840535), que ya incluye D2.3 (#426, AI-060: lote bloqueado en `updatedLote` y editor con payload diferencial) y D3.1 (#431, AI-061).

#### Prompt / intención

Implementar #427 replicando el patrón `Venta.compradores` (`_VentaCompradores`): relación M:N `copropietarios`, `propietarioId` obligatorio como principal, validación de `copropietarioIds`, alta y edición en la misma transacción integradas al protocolo de lock de D2.3, lectura con ocultamiento para inmobiliaria, filtros y búsqueda, guard de borrado de Persona, ficha de la persona, frontend (selector múltiple, ficha, tabla), OpenAPI, seed y tests. Sin commits ni bases remotas; integración contra PostgreSQL local descartable.

#### Propuesta generada por IA

- **Modelo:** `Lote.copropietarios Persona[] @relation("LoteCopropietarios")` / `Persona.lotesCopropiedad`. Migración `20261211122916_lote_copropietarios` (tabla implícita `_LoteCopropietarios`, FKs con `ON DELETE CASCADE`, igual que `_VentaCompradores`). No hay datos que migrar.
- **Validación:** `copropietarioIds` opcional, `idDelBody` por elemento, sin duplicados y sin el `propietarioId` del body (400).
- **Alta:** transacción con `bloquearCopropietarios` (`FOR KEY SHARE` en orden de id; 404 `Copropietario no encontrado (personaId: X)`) y `connect`.
- **Edición:** `prepararCopropietarios` corre después de `bloquearLote` y `assertSinCambiosDesdeElFormulario` (orden lote → personas), relee principal y copropietarios vigentes y valida el estado final. Si vienen `copropietarioIds`, los bloquea y aplica `set`; si no vienen, no los toca. TECNICO recibe 403 (fuera de la whitelist).
- **Principal que era copropietario:** se rechaza con 400 si la edición no envía la lista sin él. Alternativa descartada: quitarlo automáticamente, porque el servidor reescribiría un conjunto que el cliente no envió (Venta tampoco modifica sus compradores implícitamente).
- **Lectura:** `copropietarios` con los mismos campos que `propietario`, ordenados por id, en getAll, getById, create y update; inmobiliaria sin documento (`sinDocumento`).
- **Filtros:** `?propietarioId=` pasa a `OR [propietarioId, copropietarios.some]`; la búsqueda de texto del frontend recorre principal y copropietarios.
- **Persona:** el borrado definitivo cuenta `lotesCopropiedad` (409); la ficha devuelve `lotesCopropiedad`; `esPropietario`, la vista Propietarios y el grupo familiar consideran la copropiedad; Clientes y Mis clientes la excluyen. La baja lógica no se bloquea, igual que para el principal.
- **Frontend:** `CompradoresMultiSelect` parametrizable (textos), reutilizado en alta y edición excluyendo al principal; `lotePayload.js` envía `copropietarioIds` solo si el conjunto cambió; ficha con la lista; tabla "Nombre + N"; ficha de persona con el rol; `mensajeErrorApi` muestra los mensajes de validación del 400.
- **Seed de staging:** un lote escriturado con principal DEMO-B01 y copropietario DEMO-B02; verify y cleanup los contemplan.

#### Validación humana

Pendiente de revisión de la PR. La regla de cambio de principal y la de baja lógica quedan propuestas en RN-009 para confirmar.

#### Decisión adoptada

Relación M:N con principal obligatorio y reemplazo explícito del conjunto (RN-009). Revisados sin cambios: reportes, exportaciones y matriz de permisos no usan `propietarioId`; `venta.service` sigue mostrando solo `lote.propietario` (el principal).

Para D7 de CCLF-MIG-001: cargar los cotitulares como Personas y enviarlos en `copropietarioIds` (o `connect` a `copropietarios`), con el titular elegido en `propietarioId` y sin repetirlo en la lista; dejar de anotar "Cotitulares: …" en la descripción.

#### Evidencia / archivos relacionados

- Backend:
  - `prisma/schema.prisma`, `prisma/migrations/20261211122916_lote_copropietarios/`;
  - `src/validations/lote.validation.ts`, `src/services/lote.service.ts`, `src/services/persona.service.ts`, `src/types/interfacesCCLF.d.ts`;
  - `documents/documentacionApi.yaml`;
  - `src/scripts/staging-seed/` (`estadoFinal.ts`, `seed.ts`, `verify.ts`, `cleanup.ts`).
- Tests backend: `tests/unit/services/lote.copropietarios.test.ts` y `persona.copropiedad.test.ts` (nuevos); `tests/integration/lotes.copropietarios.int.test.ts` (nuevo, 16 casos, con carreras contra el borrado definitivo); actualizados `lote.service.test.ts`, `persona.delete.test.ts`, `lote.validation.test.ts`, `body.ids.adoption.test.ts`, `staging-seed.dataset.test.ts`.
- Frontend: `Cards/Lotes/` (`LoteCrearCard`, `LoteEditarCard`, `LoteVerCard`, `lotePayload.js`), `Cards/Ventas/CompradoresMultiSelect.jsx`, `Table/TablaLotes/`, `Table/TablaPersonas/`, `Cards/Personas/` (`PersonaVerCard`, diálogos de baja), `pages/Personas.jsx`, `lib/api/lotes.js` y `personas.js`, `utils/applyLoteFilters.js`, `utils/search/fields/loteSearchFields.js`; tests `LoteEditarCard.copropietarios.test.jsx`, `copropietarios.lotes.test.js`, `PersonaVerCard.copropiedad.test.jsx`, `lotePayload.test.js`.
- `docs/domain/reglas-negocio.md` (RN-009).
- Validación local:
  - backend: typecheck OK; 125 suites y 4419 tests (la primera corrida tuvo 4 fallos en 3 suites que no se reprodujeron en las tres siguientes); OpenAPI y rutas 32 suites y 1700 tests; `tsc` y copia de Prisma OK (`npm run build` falla en `prisma generate` por EPERM del motor bloqueado por el contenedor local);
  - integración (PostgreSQL 17 descartable): 12 suites y 242/242;
  - seed de staging sobre la base local: apply, verify, re-plan idempotente y cleanup-plan sin bloqueos;
  - frontend: 20 archivos y 126/126, build OK, ESLint sin errores nuevos (111 de 112 en la línea base), `test:lint-baseline` y `test:preparation` OK.

#### Corrección en revisión: titularidad frente a formularios desactualizados (PR #433)

**Problema.** `prepararCopropietarios` releía principal y copropietarios con el lote bloqueado, pero `copropietarioIds` reemplazaba el conjunto (`set`) sin comprobar que la titularidad vigente fuera la que vio el operador. El bloqueo serializa, no detecta datos viejos: con Ana principal y Bruno copropietario, A agrega a Carlos y B, desde el formulario anterior, agrega a Daniela; quedaba Ana; Bruno, Daniela y Carlos desaparecía en silencio. Lo mismo al quitar copropietarios (un formulario viejo reincorporaba a quien otro había quitado, o borraba a quien otro había agregado) y al cambiar el principal entre la consulta y el guardado.

**Decisión.** Extender los valores esperados de D2.3 (#396, AI-060) a la titularidad, sin columna de versión ni ETag:
- `propietarioEsperadoId` (ID, no nullable) y `copropietarioIdsEsperados` (lista de IDs sin repetidos; `[]` = sin copropietarios; el orden no importa). No se escriben.
- Obligatorios los dos con `propietarioId` o `copropietarioIds`: la titularidad es el principal y el conjunto juntos. Omitidos → 400 (mismo control que los demás esperados, antes de abrir la transacción).
- Con el lote bloqueado y antes de cualquier escritura, si no coinciden con los vigentes → 409 (`loteCambioError`), sin aplicar nada de la edición (descripción, estado, precio, alquiler). Si coinciden, siguen las validaciones existentes (principal entre los copropietarios → 400, persona inexistente → 404) y el protocolo de locks no cambia: lote → personas (`FOR KEY SHARE`).
- Sin reintentos automáticos ni reglas nuevas de transferencia: el backend no agrega ni quita al principal anterior.
- Frontend: `lotePayload.js` envía los esperados solo con un cambio de titularidad, tomados de la referencia de la sesión (#426), no de una prop más nueva; si el lote no informó sus copropietarios, no envía titularidad y el editor deshabilita principal y copropietarios. `LoteEditarCard` advierte que el principal anterior deja de ser titular salvo que se lo agregue, y ante un 409 muestra el mensaje, no informa éxito, no reintenta y recarga el detalle para que «Restablecer» muestre los datos vigentes. `updateLote` informa el `statusCode`.

**Evidencia.**
- Backend: `src/services/lote.service.ts` (`assertTitularidadSinCambios`, `prepararCopropietarios`, faltantes de `updatedLote`), `src/validations/lote.validation.ts`, `documents/documentacionApi.yaml` (`LoteActualizar`, 400 y 409 de `PUT /lotes/{id}`).
- Tests backend: `tests/integration/lotes.titularidad.int.test.ts` (nuevo: solicitudes desactualizadas y ediciones concurrentes coordinadas con `retenerLock` + `esperarBloqueados`, sin sleeps); actualizados `lotes.copropietarios.int.test.ts`, `lotes.alquileres.integridad.int.test.ts`, `lote.copropietarios.test.ts`, `lote.service.test.ts`, `lote.validation.test.ts`, `body.ids.adoption.test.ts`, `lotes.update.routes.test.ts`, `openapi.contract.test.ts`.
- Frontend: `lotePayload.js`, `LoteEditarCard.jsx`, `lib/api/lotes.js`; tests `LoteEditarCard.titularidad.test.jsx` (nuevo), `LoteEditarCard.copropietarios.test.jsx`, `lotePayload.test.js`, `lotes.update.test.js`; `LoteEditarCard.referencia.test.jsx` sin cambios.
- RN-009 actualizada (titularidad vista y principal anterior).
- Validación local (Node 22.23.4): backend typecheck y build OK, unitarios 125 suites y 4454/4454 (rutas y OpenAPI: 32 suites y 1704/1704); frontend 21 archivos y 140/140, build OK, ESLint sin errores nuevos (111 de 112 en la línea base), `test:lint-baseline` y `test:preparation` OK; `git diff --check` OK. Reproducción previa sobre el `lote.service.ts` de a58e5f3 (PostgreSQL 17 descartable, contrato anterior): las cinco ediciones desactualizadas o concurrentes se aceptaban (Carlos perdido, una de dos altas concurrentes perdida, Bruno reincorporado, todos quitados, principal pisado). Con la corrección, integración sobre PostgreSQL 17.12 descartable: 13 suites y 267/267 (`lotes.titularidad.int.test.ts`: 25 casos); los archivos de lotes, copropietarios y borrado de personas, 121/121 en tres corridas consecutivas.

**Consumidor heredado `Layout.jsx` / `ModalGestionLote` (revisado, sin cambios; pendiente D5).** `guardarLote` envía el lote completo (`updateLote(lote.id, lote)`), pero ninguna interacción de la UI abre ese modal en modo edición:
- `LotInfo` («Editar lote») solo se muestra con `handleViewDetail` de Layout, y esa función solo se pasa como `onViewDetail` a `SidePanel.jsx`, que no se importa en ningún lado, y como `onOpenDocument` a `LoteVerCard`, que nunca lo invoca.
- `?editLotId=` solo lo genera `SidePanel.jsx`. Un `/map?editLotId=N` escrito a mano sí abriría el modal.
- Del contexto del `Outlet` (`abrirModalEditar`, `handleStatusChange`, `handleSubStatusChange`), `Map.jsx` solo usa `allLots`.

Aun por ese camino manual, nuestro contrato no introduce una regresión: el payload es la fila de `getAllLotes` adaptada por `fromApi`, y `updateLoteSchema` ya la rechazaba con 400 antes de llegar al service, por `estado`, `tipo` y `subestado` con valores Prisma, `descripcion` null e IDs null. Esos campos existían antes de #433. Tampoco puede cambiar la titularidad: no envía `copropietarioIds`, y «owner» es un texto de presentación que Zod descarta. Quedan para D5: eliminar o reescribir `ModalGestionLote`, `LotInfo` y `SidePanel.jsx`. También queda, como pendiente independiente, `handleStatusChange` y `handleSubStatusChange`, que envían `status` y `subStatus` (claves que Zod descarta: 400 por update vacío) y no tienen consumidores.


### AI-063 — Coherencia financiera: corrección versionada y trazable de planes, corrección de monto, reservas consumidas y financiaciones que requieren revisión (#400, R-08, R-14, #315)

**Fecha:** 2026-12-11
**Área:** Backend / Pagos, planes y reservas; Frontend / Pagos de la venta y editor de reservas

#### Problema

Pendientes de D3.2 registrados en AI-061 ("Limitaciones"): #400 / R-14 (plan sin pagos), R-08 (seña, cliente y monto después del consumo o del plan), diferencias de saldo entre el resumen y el reemplazo, y el recálculo de `estadoCobro` con planes reemplazados. La rama sale de `main` (d840535, con D2.3 y D3.1). D3.1.1 (consolidación de restricciones pendientes) tiene su propio PR y no se incluye.

Reproducido con services reales sobre PostgreSQL 17 antes de corregir (primera etapa, 9 de 11 casos en rojo):

| Escenario | Antes | Causa |
|---|---|---|
| Reemplazar un plan sin pagos | 409 "…hasta entonces puede editarse el plan directamente"; la pantalla agregaba "podés ajustar el plan de otra forma" | el mensaje de I6 (db0faec) suponía una edición directa que nunca existió: no hay ruta de edición, descarte ni anulación de planes |
| Venta de $10.000, pagos por $4.000 en v1, reemplazo por $6.000 (EN_CURSO) y recargo de $200 sobre v2 sin pagos | la venta pasa a PENDIENTE | pago y recargo contaban solo los pagos del plan vigente; el reemplazo, todos los de la venta |
| Escenario 2 de "Ejemplos numéricos" (v2 de $10.000 con seña de $1.000) | el resumen muestra saldo $9.000; el reemplazo usa $10.000 | la regla del plan heredado con seña incluida (412166c, I8) se aplicaba a cualquier versión cuyo total coincidiera con el monto de la venta |
| Plan inicial heredado sobre el monto bruto (datos construidos) | la pantalla ofrecía reemplazar por $7.000 (saldo − seña); el servidor exige $8.000 y responde 409 | el formulario usaba `resumen.saldoPendienteTotal`, no el saldo que valida el servidor |
| Seña o cliente de una reserva consumida editados por `PUT /reservas/:id` | se aplicaban, también con plan y pagos y en ventas canceladas; con seña de $1.000 → $2.000 el planificado pasaba de $10.000 a $11.000 sin tocar el plan | `updateReserva` solo restringía el estado; la edición sin cambio de estado no tomaba ningún lock |

#### Reglas recuperadas

Grado: **A** decisión aprobada, **D** comportamiento documentado, **C** observado en el código.

- **Monto de la venta.** Con reserva, igual a la oferta (ACTIVA: inicial; ACEPTADA: `ofertaActual`) con tolerancia 0,01 (C, I8 b4ecb0d, `montoVentaEsperadoDesdeReserva`). Sin plan vigente se edita; con plan vigente no cambia (A, AI-061).
- **Seña.** `Reserva.sena`, opcional, leída de la reserva consumida cada vez: no se copia a la venta (C). El contexto la muestra como pago previo con la fecha de la reserva (C, 412166c). Suma al pagado del resumen y se descuenta del plan inicial (C). No es un `PagoRegistrado` y no interviene en `estadoCobro` (C).
- **Plan inicial.** Cubre venta − seña (C, 412166c; D, RN-008); 400 si la seña supera la venta. Bajo el lock de la venta se revalidan monto y seña (A, AI-061).
- **Reemplazo.** Refinancia Σ exigible − Σ pagos del plan vigente; historial intacto (C, I6; D, RN-008). La exigencia de pagos venía de I6, que daba por supuesta la edición directa del plan sin pagos (C).
- **Cuotas y recargos.** Exigible = original + recargo; saldo = exigible − pagado, nunca negativo; recargo solo sobre cuota vencida con saldo y solo manual (C, I5). Pagos solo sobre la primera cuota con saldo y sin superarlo (C).
- **Venta cancelada.** Sin pagos, recargos, alta ni reemplazo; conserva todo (A, PAG-28 y AI-061).
- **`estadoCobro`.** Editable a mano por pedido del cliente (A, AI-061). Se recalcula solo en pago, recargo y reemplazo (C). ESCRITURADO + PAGO_COMPLETO = venta finalizada, habilita la baja (C).
- **Reserva consumida (R-02).** Conserva estado, vínculo, ofertas, seña e importes, también si la venta se cancela (A, AI-059; D, RN-002).
- **Trazabilidad existente.** `PlanPago` guarda versión, `createdAt`, `createdBy` (email del usuario autenticado: `req.user`, nunca el body), `updateAt` (solo cambia al reemplazarlo: es la fecha de reemplazo), cuotas con `recargoAplicadoBy`/`fechaAplicacionRecargo`, y pagos con `registradoBy`. El plan anterior de una versión es la versión − 1 (`@@unique([ventaId, version])`). No hay tipo de operación, motivo, monto anterior de la venta ni un mecanismo general de auditoría (C).
- **R-13 (anulación de pagos).** No hay ruta ni servicio para anular, eliminar o revertir un pago (C).

#### Modelo económico

| Concepto | Persistencia / fuente | Fórmula | Se determina / cambia | Consumidores |
|---|---|---|---|---|
| Precio del lote | `Lote.precio` | — | editor de lotes, promociones | alta de reserva y venta |
| Oferta aceptada | `Reserva.ofertaInicial`, `ofertaActual` | — | negociación (bloqueada al consumir) | `createVenta` |
| Seña | `Reserva.sena` | — | alta y `PUT` de la reserva mientras no esté consumida | contexto, alta del plan |
| Monto de venta | `Venta.monto` (Decimal) | = oferta (con reserva) mientras no se corrija | alta; `PUT` sin plan vigente; corrección de monto (M2) | plan inicial, contexto, reporte de ventas |
| Corrección de monto | `CorreccionMontoVenta` | monto anterior y nuevo, seña considerada, moneda, versiones | solo se agrega | base de la financiación, historial |
| Saldo a planificar | calculado (`planificacion.saldoAPlanificar`) | venta − seña | en cada lectura | formulario de alta |
| Importe del plan | `PlanPago.montoTotalPlanificado` | alta: venta − seña; reemplazo o corrección: saldo real; corrección de monto: monto nuevo − seña | al crear la versión; no cambia | resumen, detección |
| Origen y motivo de la versión | `PlanPago.origen`, `PlanPago.motivo` | — | al crear la versión; no cambian | historial, base de la financiación |
| Cuota | `CuotaPlanPago.*` | exigible = original + recargo; saldo = exigible − pagado | pago y recargo, solo del plan vigente | cronograma, reporte de cuotas vencidas (solo plan VIGENTE) |
| Pagos | `PagoRegistrado.monto` (con `planPagoId`, `cuotaId`) | — | solo se agregan | historial, estado de cobro |
| Saldo del plan vigente | calculado | Σ saldo de sus cuotas | — | `resumen.saldoPendienteTotal` (salvo plan heredado v1) |
| Saldo a refinanciar | calculado | Σ exigible − Σ pagos del plan vigente | — | reemplazo/corrección, `planificacion.saldoReemplazo` |
| Base de la financiación | calculado (`evaluarBaseFinanciacion`) | coherente si hay a lo sumo un plan vigente, las versiones son 1..n sin saltos, \|plan v1 + seña − monto inicial\| ≤ 0,01, las correcciones de monto encadenan y cada versión conserva el saldo de la anterior (M3) | — | pago, recargo, reemplazo y corrección de monto (409); `planificacion.requiereRevision`, `causaRevision` |
| Total pagado (resumen) | calculado | Σ pagos de la venta + seña | — | pantalla |
| Monto planificado (resumen) | calculado | total pagado + saldo pendiente | — | pantalla |
| Estado de cobro | `Venta.estadoCobro` | Pago completo si saldo vigente = 0; Pendiente si Σ pagos = 0; si no, En curso | pago, recargo, reemplazo/corrección, corrección de monto, edición manual | tabla, ficha, finalización y baja |

#### Ejemplos numéricos (reconstruibles en `finanzas.coherencia.int.test.ts`, escala 1:1000)

La devolución anterior resumía en una sola secuencia dos escenarios distintos; no hay inconsistencia, pero así no se podía reconstruir. Son estos:

- **Escenario 1 (test "venta con seña").** Venta $10.000, seña $1.000 → plan v1 $9.000 en 2 cuotas de $4.500. Pago de $2.000 sobre la cuota 1. Pagado del resumen $3.000 (2.000 + seña), saldo $7.000 (9.000 − 2.000), planificado $10.000. El reemplazo refinancia $7.000.
- **Escenario 2 (test "reemplazo que coincide con el monto").** Misma venta y plan v1 $9.000, cuotas vencidas. Orden: pago de $500 sobre la cuota 1 (saldo de la cuota $4.000); recargo de $1.500 sobre la cuota 1 (exigible $6.000, saldo $5.500); la cuota 2 sigue en $4.500. Saldo a refinanciar = Σ exigible (6.000 + 4.500) − Σ pagos (500) = $10.000 → plan v2 de $10.000. Pagado $1.500 (500 + seña), saldo $10.000, planificado $11.500 = venta + recargo. Antes de la corrección, el resumen mostraba $9.000 porque descontaba la seña de v2.
- **Caso A.** Venta $10.000, seña $1.000, v1 $9.000 sin pagos → corrección a 3 cuotas: v1 Reemplazado (cuotas intactas), v2 vigente $9.000, deuda exigible $9.000, pagos $0, estado de cobro Pendiente.
- **Caso B.** v1 $9.000 sin pagos, recargo $300 → v2 $9.300; corregir por $9.000 se rechaza (409, sin escrituras). El recargo queda en la cuota histórica; el resumen y el reporte de cuotas vencidas cuentan solo v2 ($9.300, una vez).
- **Caso C/E.** v1 $9.000, pagos $3.000 → v2 $6.000; v2 sin pagos → v3 $6.000. Los $3.000 quedan en v1; la seña no se descuenta otra vez.
- **Caso G.** Plan heredado v1 $10.000 con seña $1.000 y $2.000 pagados: resumen $7.000, cuotas $8.000, `requiereRevision`; el reemplazo por cualquiera de los dos importes responde 409 sin escrituras.

#### Validación humana

Las cuatro decisiones planteadas en la primera etapa fueron aprobadas por el equipo (2026-12-11):

1. **R-14:** reemplazar un plan vigente aunque no tenga pagos, mediante una versión nueva; el original queda como historial (id, cuotas, importes, vencimientos, recargos y pagos) y deja de estar vigente.
2. **Corrección de monto:** operación explícita, inicialmente solo sin pagos ni recargos en toda la financiación y sobre datos coherentes; nuevo plan = monto nuevo − seña; trazable (monto anterior y nuevo, seña, moneda, planes, motivo, fecha, usuario).
3. **Reserva consumida:** no se modifican sus condiciones históricas (seña, cliente, oferta, fecha, vínculo, estado), aunque no haya plan y aunque la venta se cancele.
4. **#315:** los planes inconsistentes se identifican y se revisan uno por uno; no se corrigen automáticamente.

En la etapa siguiente se aprobaron M1 (esquema de trazabilidad), M2 (corrección de monto) y M3 (bloqueo de operaciones sobre financiaciones en revisión), con precisiones (2026-12-11). Ver "Trazabilidad, corrección de monto y revisión".

#### Decisión adoptada (implementada)

- **Corrección versionada (R-14, #400).** `reemplazarPlanPagoVigente` ya no exige pagos. Es el mismo endpoint y la misma transacción: lock de la venta, `planVigenteEsperadoId`, saldo recalculado bajo lock, validación de cuotas contra ese saldo, moneda del plan, cierre condicionado del anterior antes de crear el nuevo (compatible con `PlanPago_ventaId_vigente_key`). Sin estados nuevos: REEMPLAZADO describe la operación. Los recargos forman parte del saldo; una corrección que los omita no suma el saldo y se rechaza.
- **Nombre de la acción.** "Corregir plan" si la venta no tiene ningún pago registrado (todas las versiones; la seña no cuenta); "Reemplazar plan" si tiene alguno, porque cambia las condiciones de una deuda en curso. El formulario muestra versión, saldo real, pagos ya registrados, recargos incluidos y que el plan actual queda como historial y solo las cuotas nuevas quedan vigentes. El historial de versiones muestra quién y cuándo registró cada versión y cuándo se reemplazó.
- **Base de la financiación (#315).** `evaluarBaseFinanciacion` (`pago.shared.ts`): coherente si el plan v1 cierra con monto − seña (tolerancia existente de 0,01, `MONTO_VENTA_RESERVA_TOLERANCIA`). Si no, el reemplazo responde 409 `MENSAJE_FINANCIACION_REQUIERE_REVISION` sin escrituras; se evalúa antes y otra vez con la venta bloqueada. El contexto expone `planificacion.requiereRevision` y `montoPlanInicial`; la pantalla deja de depender de comparar dos saldos (que coinciden, por ejemplo, cuando la seña se editó después del plan). Planes de reemplazo o con recargos no se marcan: la regla mira v1 y las correcciones de monto registradas. Con M3 la misma regla bloquea también pagos, recargos y corrección de monto.
- **Reserva consumida.** `updateReserva` rechaza con 409 (`MENSAJE_RESERVA_CONSUMIDA_PROTEGIDA`) todo cambio efectivo de seña, cliente, fecha de reserva o plazo, sin aplicar ningún campo del pedido; el estado conserva el 400 de D2.2; lote e inmobiliaria ya se rechazaban. El mismo valor reenviado se quita del update. Toda edición toma el lock del lote y relee la reserva antes de decidir; `createVenta` (que bloquea el lote antes de consumir) consume además condicionado al cliente validado por VEN-06. El número de reserva sigue editable (identificador interno, no interviene en importes, cliente ni venta). El plazo se protege: es la condición comercial acordada y el job de expiración ya no lo usa una vez consumida.
- **Editor de reservas.** Con la reserva consumida, seña, fechas y estado se muestran en solo lectura con la explicación, y el pedido solo lleva el número. Se corrigió además que el editor reenviara siempre fechas e inmobiliaria sin cambios (comparaba un `Date` con texto): un formulario abierto antes del consumo ya no provoca un 409 por campos que el usuario no tocó.
- **Estado de cobro.** La corrección usa el recálculo del reemplazo (`calcularEstadoCobroVenta`): sin pagos queda Pendiente; con pagos anteriores, En curso. No se tocó la edición manual ni la relación Escriturado + Pago completo.
- **Reportes.** Cuotas vencidas filtra `estadoPlan = VIGENTE`; el reporte de ventas suma `Venta.monto` y toma la moneda de la última versión; `VENTA_INCLUDE` solo trae el plan vigente. Nada suma importes de planes reemplazados (evidencia en los casos B). Sin cambios.
- **Permisos.** Sin cambios de RBAC: alta, reemplazo/corrección, corrección de monto (ruta nueva con el mismo `authorize` que el reemplazo), pagos, recargos y edición de ventas siguen en ADMINISTRADOR y GESTOR; la edición de reservas, como antes (INMOBILIARIA solo sus reservas y sin fechas).

#### Trazabilidad, corrección de monto y revisión (M1–M3, implementado)

Las tres decisiones propuestas en la etapa anterior se aprobaron (2026-12-11) con precisiones; quedan implementadas así.

**M1 — Origen y motivo de cada versión.**

- `PlanPago.origen` (enum `OrigenPlanPago`: `INICIAL`, `CORRECCION`, `REFINANCIACION`, `CORRECCION_MONTO`) y `PlanPago.motivo` (`Text`), ambos nullable por el historial. El backend fija `INICIAL` en el alta; el reemplazo exige `origen` (`CORRECCION` o `REFINANCIACION`; rechaza `INICIAL` y `CORRECCION_MONTO`) y `motivo` (recortado, 1 a 500 caracteres). Con pagos registrados en cualquier versión, `CORRECCION` se rechaza con 409 (`MENSAJE_CORRECCION_CON_PAGOS`) dentro de la transacción; el contexto informa `planificacion.origenesReemplazo`. Ningún endpoint edita origen ni motivo.
- `createdBy` sigue saliendo de `req.user` (email; texto, no FK: sobrevive a la baja del usuario). `updateAt` no es `@updatedAt`: solo lo escribe el cierre de la versión (`estadoPlan = REEMPLAZADO`) y ningún otro camino actualiza un plan, así que es la fecha de reemplazo. No se agregaron fechas.
- Base de datos: CHECK `PlanPago_origen_version_check` (`INICIAL` si y solo si `version = 1`, o null), CHECK `PlanPago_motivo_requerido_check` (motivo con algún carácter que no sea espacio en blanco, salvo `INICIAL` o null) y trigger `BEFORE INSERT` `PlanPago_exigir_origen`: una versión 1 sin origen se registra `INICIAL`; una versión > 1 sin origen se rechaza. Así un backend anterior (ventana de despliegue o rollback de aplicación) no puede crear versiones sin trazabilidad.
- Historial: versión, origen, fecha y responsable, motivo, importe, vigencia y fecha de reemplazo. `origen` null → "Operación histórica — motivo no registrado".

**`CorreccionMontoVenta`.** `ventaId`, `montoAnterior`, `montoNuevo`, `senaConsiderada` (Decimal(12,2)), `moneda`, `versionAnterior`, `versionNueva`. Motivo, responsable y fecha no se copian: son los de la versión nueva (relación estable por `(ventaId, versionNueva)`). Integridad en la base: FKs compuestas a `PlanPago(ventaId, version)` para las dos versiones (misma venta), `versionNueva = versionAnterior + 1`, `UNIQUE (ventaId, versionNueva)`, montos (`montoAnterior > 0`, `senaConsiderada ≥ 0`, `montoNuevo ≠ montoAnterior`, `montoNuevo > senaConsiderada`) y todas las FKs `RESTRICT`: no hay borrado en cascada del historial (un plan con corrección no se puede borrar). No hay endpoint para editarla ni eliminarla. La limpieza de staging se niega a operar si hay correcciones sobre ventas demo (no se agregó capacidad de borrado).

**Migración `20261211130000_trazabilidad_planes_correccion_monto`.** Aditiva, en la cadena normal, sin tocar migraciones anteriores ni activar T-10. Backfill único: `origen = INICIAL` donde `version = 1` (verificable: la versión 1 solo la crea el alta); las demás quedan null. Validada sobre PostgreSQL 17 descartable: desde vacía (cadena completa) y sobre datos representativos de la cadena anterior (venta con seña, v1 reemplazado con pago, v2 vigente; venta directa en USD): checksums de ventas, reservas, planes, cuotas y pagos idénticos antes y después, v1 → `INICIAL`, v2 null, `migrate diff` sin diferencias con el esquema, y el backend nuevo lee ese historial y registra un pago sobre la v2 sin origen.

- **Compatibilidad de despliegue.** El job de migración corre antes del deploy de la API: durante la ventana el backend anterior crea planes iniciales (el trigger les pone `INICIAL`) y registra pagos, pero su reemplazo falla en la base (sin escrituras) hasta que llega el backend nuevo. Un frontend anterior recibe 400 con "si no ves esa opción, actualizá la página".
- **Rollback.** Volver a la imagen anterior es estructuralmente compatible, pero no funcionalmente: el trigger impide crear versiones sin trazabilidad (también bloquea las refinanciaciones legítimas), y el backend anterior no tiene ninguna otra regla de D3.2A (reservas consumidas, M3, `estadoCobro`). El detalle, la estrategia operativa y las restricciones para Cloud están en "Comprobaciones de cierre", punto 2. El rollback de esquema no está previsto: borrar la tabla, las columnas o las correcciones, o desactivar el trigger o los CHECKs, no es un procedimiento de vuelta atrás.

**M2 — Corrección de monto** (`POST /ventas/:ventaId/pagos/plan/corregir-monto`, `pagoCorreccionMonto.service.ts`). Roles ADMINISTRADOR y GESTOR: los mismos del reemplazo y del alta del plan, que ya podían modificar la financiación; no se amplió ningún rol. Cuerpo: `montoEsperado`, `planVigenteEsperadoId`, `montoNuevo` (≤ 2 decimales), `motivo` y el cronograma. Una transacción, en este orden: lock de la venta → relectura → elegibilidad (INICIADA, no eliminada; plan vigente; sin pagos registrados en la venta; sin recargos en ninguna versión; sin boleto ni escritura `OPERATIVO` cargados) → monto y plan esperados (comparación exacta en `Decimal`; si no, 409 desactualizada) → base coherente (M3) → monto nuevo ≠ actual y capital = monto nuevo − seña > 0 (400) → cronograma por el capital en la moneda del plan → `Venta.monto` → cierre condicionado del plan vigente y versión nueva `CORRECCION_MONTO` → registro de la corrección → `estadoCobro`. Orden de locks: venta → plan/cuotas, como el resto. `PUT /ventas` sigue rechazando cambiar el monto con plan vigente; `createVenta` no cambió.

- **Documentos.** Una venta INICIADA puede tener archivos de boleto o escritura cargados (el estado comercial y los archivos no están acoplados). Si existe uno operativo, la corrección se rechaza: el monto ya puede figurar en un documento contractual. El registro de esos documentos toma el lock de la venta ("Comprobaciones de cierre", punto 3).
- **Estado de cobro.** La corrección recalcula como el reemplazo; sin pagos queda Pendiente, también si se había fijado a mano otro valor (verificado en `correccionMonto.concurrencia`). La edición manual no cambió.
- **Reportes.** El de ventas suma `Venta.monto` (ya corregido; caso D lo verifica con `filas[].monto`); cuotas vencidas, solo el plan vigente.

**M3 — Financiación que requiere revisión.** Regla única `evaluarBaseFinanciacion` (`pago.shared.ts`): monto inicial = `montoAnterior` de la primera corrección registrada o, si no hay, el monto actual; v1 + seña debe coincidir con él (tolerancia existente 0,01, sin tolerancias nuevas), y cada corrección debe encadenar (monto anterior = monto vigente hasta ella, seña considerada = seña de la reserva, moneda de los dos planes, origen `CORRECCION_MONTO` del plan nuevo, importes de los dos planes = monto − seña) y la última debe coincidir con el monto actual; un plan `CORRECCION_MONTO` sin registro también marca revisión; y cada versión que no es una corrección de monto registrada debe financiar el saldo de la anterior ("Comprobaciones de cierre", punto 4). Causas: `MULTIPLES_PLANES_VIGENTES`, `CADENA_FINANCIACION_INCOMPLETA` (las dos agregadas en la revisión del PR #434), `PLAN_INICIAL_NO_COINCIDE`, `CORRECCION_MONTO_INCONSISTENTE` y `REEMPLAZO_NO_CONSERVA_SALDO`. Con revisión, pago, recargo, reemplazo y corrección de monto responden 409 `MENSAJE_FINANCIACION_REQUIERE_REVISION` sin escrituras, comprobado otra vez con la venta bloqueada (pago y recargo en `releerCuotaDelPlanVigente`). La consulta sigue; no cancela ni cambia `estadoCobro`. La pantalla muestra la causa, oculta registrar pago, recargo, corregir/reemplazar y corregir monto, y rotula el saldo como "sin confirmar". Esto reemplaza la decisión pendiente de la etapa anterior (opciones i–iii): se aplicó (iii).

- **Falsos positivos.** Las correcciones de monto legítimas (aumento, reducción, dos consecutivas, seguidas de pagos, recargos o refinanciación) no marcan revisión; tampoco los planes históricos sin origen que cierran. Los 12 casos de la sección 9 están en `finanzas.trazabilidad.int.test.ts`, con variantes rotas de cada eslabón; la conservación entre versiones agrega controles con recargos trasladados, reemplazos sucesivos y corrección de monto previa.

#### Comprobaciones de cierre (D3.2A)

Seis comprobaciones focalizadas antes del commit, sin auditoría general. M1, M2 y M3 no se rediscutieron.

**1. Restricciones de trazabilidad en PostgreSQL.**

| Combinación | Resultado | Lo garantiza |
|---|---|---|
| Versión 1 sin origen | se registra `INICIAL` | trigger `PlanPago_exigir_origen` |
| Versión 1 con `INICIAL` | permitida | — |
| Versión 1 con `CORRECCION`, `REFINANCIACION` o `CORRECCION_MONTO` | rechazada | `PlanPago_origen_version_check` |
| Versión > 1 con `INICIAL` | rechazada | `PlanPago_origen_version_check` |
| Versión > 1 sin origen (alta) | rechazada | trigger |
| `CORRECCION`, `REFINANCIACION` o `CORRECCION_MONTO` sin motivo, vacío o solo con espacios en blanco | rechazada, también al actualizarla | `PlanPago_motivo_requerido_check` |
| Plan histórico sin origen ni motivo | se lee y se puede cerrar | ambos CHECKs admiten `origen IS NULL`; el trigger solo actúa en altas |

- **Defecto corregido:** el CHECK usaba `length(btrim(motivo)) > 0`, y `btrim` sin segundo argumento solo quita espacios: un motivo de tabulaciones o saltos de línea pasaba la base (la API lo rechazaba). Ahora exige `motivo ~ '[^[:space:]]'`. La migración no se aplicó fuera de bases descartables ni está en main, así que se corrigió en el mismo archivo.
- **Base de datos:** origen obligatorio en versiones nuevas, coherencia origen/versión, motivo no en blanco, integridad de `CorreccionMontoVenta` (FKs compuestas, versiones consecutivas, unicidad, montos, RESTRICT).
- **Solo aplicación:** origen permitido según pagos (CORRECCION solo sin pagos), largo máximo del motivo (500), que un plan `CORRECCION_MONTO` tenga su registro (lo detecta M3 y la consulta 3 para #315), inmutabilidad de origen y motivo y que el responsable sea el usuario autenticado.
- **Sin edición posterior:** los únicos caminos que escriben `PlanPago` son el alta (`createPlanPagoInicial`), el cierre condicionado del reemplazo (solo `estadoPlan`, `esVigente`, `updateAt`) y la creación de la versión nueva; ningún endpoint recibe origen o motivo salvo esa creación. La base no impide un `UPDATE` directo de origen o motivo válidos; no se agregó otro trigger.

**2. Compatibilidad de despliegue y rollback.** "Backend anterior" es `main` (d840535): no tiene ninguna regla de D3.2A, tampoco las de la primera etapa.

- **Compatibilidad estructural:** total. Las columnas nuevas son nullable, el enum y la tabla no los lee, y su alta inicial queda `INICIAL` por el trigger.
- **Compatibilidad funcional:** parcial. Con el esquema nuevo, el backend anterior:
  - no puede reemplazar planes, tampoco refinanciar con pagos: inserta versiones sin origen y el trigger las rechaza, sin escrituras. Es una pérdida de funcionalidad, no una vía sin trazabilidad;
  - permite editar seña, cliente, fecha y plazo de reservas consumidas (R-08);
  - permite pagos y recargos sobre financiaciones en revisión (M3);
  - recalcula `estadoCobro` contando solo los pagos del plan vigente (error corregido en AI-063);
  - no muestra correcciones de monto, orígenes ni motivos, aunque los conserva;
  - no puede cambiar el monto de una venta con plan vigente (`PUT /ventas`, ya protegido en main), así que no deshace una corrección;
  - su limpieza de staging, que borra planes y ventas demo, falla por las FKs RESTRICT si hay correcciones: no borra historial.
- **Rollback antes de usar lo nuevo** (sin versiones nuevas con origen ni correcciones): el esquema queda y los datos son los mismos que vería main, con dos restricciones: no hay reemplazos y vuelven R-08, la falta de M3 y el error de `estadoCobro`.
- **Rollback después de correcciones reales:** las correcciones y las versiones quedan; el backend anterior opera sobre la versión vigente (que financia el monto corregido) sin saber que hubo corrección. Una seña editada en esa ventana rompe la cadena y el backend nuevo, al volver, marca la venta en revisión (bloquea y la consulta 3 la lista): se detecta, pero el dato ya cambió.
- **Estrategia operativa** (procedimiento completo en `docs/cloud/g5/recuperacion.md`, §8.1)**:** preferir corregir hacia adelante (imagen nueva) antes que volver a la anterior. Si hay que volver: no ejecutar el Job de migraciones con una imagen anterior (ya documentado en `docs/cloud/g5/recuperacion.md`, §6 y §8), no editar reservas consumidas ni registrar pagos o recargos en ventas que listan las consultas para #315 mientras dure, y al redesplegar ejecutar esas consultas (de solo lectura) para revisar lo que cambió en la ventana.
- **Restricciones para el frente Cloud:** solo `prisma migrate deploy`; nunca `migrate reset`, `db push` ni borrado de columnas, tablas o correcciones como vuelta atrás; no desactivar ni borrar el trigger o los CHECKs para habilitar una imagen anterior; no restaurar una copia de la base anterior a la migración sobre datos con correcciones sin conciliarlas antes.

**3. Concurrencia con documentos contractuales.** Un boleto o una escritura quedan operativos cuando se registra la fila de `archivos` (alta en `saveFileMetadata` o restauración en `restoreFileById`), no al subir el objeto al storage, que ocurre antes y no decide nada.

- **Defecto reproducido:** esos caminos no tomaban el lock de la venta y el FK de `archivos` solo toma `KEY SHARE`, compatible con el `FOR NO KEY UPDATE` de la corrección. Con la corrección ya validada (sin documentos) y esperando para cerrar el plan, el documento se registraba y confirmaba primero, y la corrección confirmaba igual (`orden = ['documento', 'correccion']`).
- **Corrección localizada:** el alta y la restauración de un BOLETO o ESCRITURA con venta toman `bloquearVenta` en una transacción corta antes de escribir la fila (`conVentaBloqueadaSiContractual`, `file.service.ts`). Solo bloquean la venta: el orden lote → venta → plan/cuotas no cambia. La sustitución no lo necesita: reemplaza un documento ya operativo en una transacción, y con él la corrección ya se rechaza. Los demás tipos de archivo no cambian.
- **Resultado:** documento registrado o restaurado antes → la corrección, que relee con la venta bloqueada, se rechaza; documento que llega durante una corrección → queda registrado después de ella; corrección antes → el documento se registra (no se agregó ninguna regla contractual nueva).

**4. Consistencia de refinanciaciones históricas.** El caso planteado (venta $10.000, seña $1.000, v1 $9.000, pagos $3.000, v2 $7.000 sin recargos) **no** lo detectaba la regla anterior, que solo miraba v1 y las correcciones de monto.

- **Evidencia disponible y fiable:** desde el primer reemplazo (I6, db0faec) la versión nueva se guarda con `montoTotalPlanificado` = Σ `montoTotalExigible` de las cuotas de la anterior − Σ pagos con su `planPagoId` (misma función hasta hoy); `planPagoId` es obligatorio desde la creación del módulo; planes, cuotas y pagos no se borran (RESTRICT) y un plan reemplazado no recibe pagos ni recargos. El seed QA cumple la regla (v1 $30.000 sin pagos → v2 $30.000).
- **Regla incorporada a `evaluarBaseFinanciacion`:** para cada versión k+1 que no es una corrección de monto registrada (corrección de cuotas, refinanciación o versión histórica sin origen), importe(k+1) = Σ exigible(k) − Σ pagos(k), con la tolerancia existente. Si no, causa `REEMPLAZO_NO_CONSERVA_SALDO` y M3 (409 sin escrituras). Los recargos de k cuentan una sola vez (en su exigible); los de k+1 no intervienen. No suma planes como deuda. Las transiciones de corrección de monto las sigue validando la cadena. Una versión faltante ya no se omite: es la causa `CADENA_FINANCIACION_INCOMPLETA` (revisión del PR #434).
- **Qué detecta:** una refinanciación por más o por menos que el saldo sin recargos que lo expliquen, y un pago imputado al plan anterior después de reemplazarlo (carrera previa a #399). Las dos dejan la deuda vigente sin respaldo en el historial.
- **Consistencia de la base, no conciliación:** la regla comprueba que la deuda vigente surge del historial; no reconstruye ni corrige el historial ni decide quién tiene razón. Los casos se revisan uno por uno (#315, consulta 4).

**5. Evidencia de migración.** La validación anterior sobre datos usaba checksums parciales (Venta: 5 columnas; Reserva: 4; PlanPago: 11; cuotas y pagos completas). Como la migración cambió (punto 1), se repitió:

- **Desde vacía:** la cadena completa se aplica (`test:integration:migrate`).
- **Sobre el estado anterior:** cadena sin la migración nueva y esquema de main, datos representativos (venta con seña, v1 reemplazado con pago y recargo, v2 vigente de $8.200; venta directa en USD), y md5 de **todas las filas con todas las columnas previas** de las 18 tablas de la app (207 columnas, lista tomada de `information_schema` antes de migrar). Después de migrar, los 18 checksums son idénticos.
- **Columnas nuevas:** `origen` = `INICIAL` solo en las versiones 1 (2 filas), null en la v2; `motivo` null en todas; `CorreccionMontoVenta` vacía. Es la única modificación prevista (backfill); no toca columnas existentes.
- **Protecciones:** los 4 CHECKs, la función y el trigger existen después de `migrate deploy`; `migrate status` al día; `migrate diff` contra el schema no los ve (Prisma 6 no modela CHECKs ni triggers), así que un `migrate dev` no propone borrarlos. El pipeline solo ejecuta `migrate deploy` (`run-migrations.sh`), y el guard `migrations.guard.test.ts` falla si una migración posterior los elimina o desactiva. El backend nuevo evaluó coherente el historial migrado, incluida la v2 de $8.200 (= 9.000 + 200 de recargo − 1.000 pagados).

**6. Identidad histórica del responsable.** `PlanPago.createdBy` guarda el email del usuario autenticado al crear la versión: `req.user.email`, que `authIdentity` relee de la base en cada request (no viene del cuerpo ni del token sin verificar). Es texto sin FK, como `registradoBy` (pagos) y `recargoAplicadoBy` (recargos): sobrevive a la baja del usuario (`deleteUser` es un borrado físico) y a un cambio de su email, y conserva el email que tenía al operar. No se guarda otro dato personal. Limitación: el email es único solo entre los usuarios actuales; si se libera y otro usuario lo toma, el texto histórico no distingue a las dos personas. Resolverlo requiere decidir una identidad estable de usuarios (fuera de alcance; no se modificó el módulo de usuarios). Para comparar: `archivos.uploadedBy` sí es FK al email (se pierde al borrar el usuario y se actualiza al cambiarlo).

#### Limitaciones

- **Detección para #315 (solo lectura, probada sobre la base descartable; no se consultaron datos reales).** Toman las correcciones de monto registradas como evidencia: el monto inicial es el anterior a la primera corrección.

  ```sql
  -- 1. Plan inicial cargado sobre el monto bruto con la seña aparte (también si ya fue reemplazado)
  SELECT v."id" AS "ventaId", p."id" AS "planId"
  FROM "PlanPago" p
  JOIN "Venta" v ON v."id" = p."ventaId"
  JOIN "Reserva" r ON r."ventaId" = v."id"
  LEFT JOIN LATERAL (
      SELECT c."montoAnterior" FROM "CorreccionMontoVenta" c WHERE c."ventaId" = v."id" ORDER BY c."versionNueva" LIMIT 1
  ) primera ON true
  WHERE p."version" = 1 AND r."sena" > 0
    AND abs(p."montoTotalPlanificado" - coalesce(primera."montoAnterior", v."monto")) <= 0.01;

  -- 2. Plan inicial que no cierra con monto inicial − seña (seña o monto editados después, u otros datos heredados)
  SELECT v."id" AS "ventaId", p."id" AS "planId"
  FROM "PlanPago" p
  JOIN "Venta" v ON v."id" = p."ventaId"
  LEFT JOIN "Reserva" r ON r."ventaId" = v."id"
  LEFT JOIN LATERAL (
      SELECT c."montoAnterior" FROM "CorreccionMontoVenta" c WHERE c."ventaId" = v."id" ORDER BY c."versionNueva" LIMIT 1
  ) primera ON true
  WHERE p."version" = 1
    AND abs(p."montoTotalPlanificado" + coalesce(r."sena", 0) - coalesce(primera."montoAnterior", v."monto")) > 0.01
    AND NOT (coalesce(r."sena", 0) > 0 AND abs(p."montoTotalPlanificado" - coalesce(primera."montoAnterior", v."monto")) <= 0.01);

  -- 3. Corrección de monto que no encaja con la anterior, la seña, sus planes o el monto actual
  WITH c AS (
      SELECT c.*,
             lag(c."montoNuevo") OVER (PARTITION BY c."ventaId" ORDER BY c."versionNueva") AS "montoPrevio",
             row_number() OVER (PARTITION BY c."ventaId" ORDER BY c."versionNueva" DESC) AS "desdeElFinal"
      FROM "CorreccionMontoVenta" c
  )
  SELECT c."ventaId" FROM c
  JOIN "Venta" v ON v."id" = c."ventaId"
  LEFT JOIN "Reserva" r ON r."ventaId" = c."ventaId"
  JOIN "PlanPago" pa ON pa."ventaId" = c."ventaId" AND pa."version" = c."versionAnterior"
  JOIN "PlanPago" pn ON pn."ventaId" = c."ventaId" AND pn."version" = c."versionNueva"
  WHERE (c."montoPrevio" IS NOT NULL AND abs(c."montoAnterior" - c."montoPrevio") > 0.01)
     OR abs(c."senaConsiderada" - greatest(coalesce(r."sena", 0), 0)) > 0.01
     OR c."moneda" <> pa."moneda" OR c."moneda" <> pn."moneda"
     OR pn."origen" IS DISTINCT FROM 'CORRECCION_MONTO'
     OR abs(pa."montoTotalPlanificado" - (c."montoAnterior" - c."senaConsiderada")) > 0.01
     OR abs(pn."montoTotalPlanificado" - (c."montoNuevo" - c."senaConsiderada")) > 0.01
     OR (c."desdeElFinal" = 1 AND abs(c."montoNuevo" - v."monto") > 0.01)
  UNION
  SELECT p."ventaId" FROM "PlanPago" p
  WHERE p."origen" = 'CORRECCION_MONTO'
    AND NOT EXISTS (SELECT 1 FROM "CorreccionMontoVenta" c WHERE c."ventaId" = p."ventaId" AND c."versionNueva" = p."version");

  -- 4. Versión que no es corrección de monto y no financia el saldo de la anterior (Σ exigible − Σ pagos)
  WITH saldo AS (
      SELECT p."id", p."ventaId", p."version", p."montoTotalPlanificado",
             coalesce((SELECT sum(c."montoTotalExigible") FROM "CuotaPlanPago" c WHERE c."planPagoId" = p."id"), 0)
           - coalesce((SELECT sum(g."monto") FROM "PagoRegistrado" g WHERE g."planPagoId" = p."id"), 0) AS "saldo"
      FROM "PlanPago" p
  )
  SELECT n."ventaId", n."id" AS "planId"
  FROM saldo n
  JOIN saldo a ON a."ventaId" = n."ventaId" AND a."version" = n."version" - 1
  WHERE NOT EXISTS (SELECT 1 FROM "CorreccionMontoVenta" c WHERE c."ventaId" = n."ventaId" AND c."versionNueva" = n."version")
    AND abs(n."montoTotalPlanificado" - a."saldo") > 0.01;

  -- 5. Cadena de versiones incompleta: falta la versión 1 o hay un salto (revisión del PR #434)
  SELECT "ventaId" FROM "PlanPago"
  GROUP BY "ventaId"
  HAVING min("version") <> 1 OR max("version") <> count(*)
  ORDER BY 1;

  -- 6. Más de un plan vigente en la misma venta (revisión del PR #434; misma condición que el índice T-10)
  SELECT "ventaId", count(*)::int AS "vigentes" FROM "PlanPago"
  WHERE "esVigente"
  GROUP BY "ventaId"
  HAVING count(*) > 1
  ORDER BY 1;
  ```

  Entre las seis cubren los casos que marca `requiereRevision`. La 5 y la 6 son las de `finanzas.revision.int.test.ts`.
- **Fuera de alcance (sin cambios):** anulación de pagos (R-13), devoluciones, condonación de recargos, liquidación de canceladas, corrección de monto con pagos o recargos o en CON_BOLETO/ESCRITURADO, modificación de señas o clientes consumidos, eliminación de planes, cuotas o correcciones, conciliación automática.
- **#401:** no se cambiaron tolerancias, redondeos ni tipos. La corrección de monto compara montos esperados en `Decimal` exacto; la base usa la tolerancia existente.
- **Ventana de despliegue y rollback de aplicación:** el backend anterior no aplica M3 ni protege las reservas consumidas; su reemplazo queda bloqueado por la base ("Comprobaciones de cierre", punto 2). Procedimiento: `docs/cloud/g5/recuperacion.md`, §8.1.
- **Responsable:** el email histórico no distingue a dos usuarios que usaron el mismo email en momentos distintos (punto 6).
- **Inmutabilidad de origen y motivo:** garantizada por la aplicación (ningún endpoint los edita), no por la base (punto 1).
- **Lectura del contexto:** desde la revisión del PR #434, `getPagosContextByVentaId` lee todo en una transacción `REPEATABLE READ` de solo lectura (una única instantánea, sin locks).
- **#420** no se da por completo; R-14 queda implementado con origen y motivo.
- **T-10:** `PlanPago_ventaId_vigente_key` sigue en `migraciones-pendientes`; solo se aplicó en la base descartable para las pruebas de concurrencia.

#### Integración sobre main (#433)

- **Base.** Rebase sobre `0f493bc` (main con #433, copropietarios). Único conflicto textual: esta entrada y la de copropietarios usaban el mismo número. Copropietarios conserva AI-062 y esta pasa a AI-063, con sus referencias en código, tests, OpenAPI, RN-002, RN-008 y recuperación. Los demás archivos tocados por ambos desarrollos (`schema.prisma`, `documentacionApi.yaml`, `cleanup.ts`, `verify.ts`, `openapi.contract.test.ts`, `body.ids.adoption.test.ts`, `reglas-negocio.md`) combinan los dos cambios sin pérdidas: las líneas agregadas y quitadas respecto de cada base son las originales.
- **Migración.** Renombrada de `20261211120000_…` a `20261211130000_trazabilidad_planes_correccion_monto` para quedar después de `20261211122916_lote_copropietarios`, la última de main. Solo se había aplicado en bases descartables. El SQL no cambia (solo el comentario de la primera línea) y las dos migraciones no comparten tablas.
- **Instalación desde cero:** la cadena completa crea `_LoteCopropietarios`, `origen` y `motivo`, `CorreccionMontoVenta`, los cuatro CHECK, el trigger y las FK. `prisma migrate diff` contra `schema.prisma`: sin diferencias. Las tres restricciones T-10 siguen fuera de la cadena (#432 no está en main).
- **Actualización desde main:** base con la cadena de main y datos representativos (lotes con principal y copropietarios, reserva consumida y activa, ventas, plan reemplazado y vigente, cuotas, recargo y pagos). Al aplicar solo esta migración, las columnas y filas previas de las 18 tablas quedan idénticas, `_LoteCopropietarios` incluida; el único cambio es `origen = INICIAL` en las versiones 1. Después, la base rechaza una versión nueva sin origen (trigger) y una refinanciación con motivo en blanco (CHECK), y permite cerrar la versión histórica sin origen.
- **Seed de staging (local, base descartable):** apply sin conflictos y `verify` OK; un segundo plan informa todo como existente y un segundo apply no cambia nada. Se conserva el lote demo con copropietario y los planes del dataset nacen INICIAL. Con una corrección de monto real sobre una venta demo, `verify` sigue OK, `cleanup-plan` queda bloqueado y `cleanup` se niega; un borrado directo de los planes choca con la FK RESTRICT.
- **Concurrencia:** los caminos financieros (pago, recargo, reemplazo, corrección de monto, alta y restauración de boleto o escritura) bloquean solo la venta. Titularidad y alquileres siguen Lote → Persona, y la cancelación de la venta, Lote → Venta. No hay camino Venta → Lote. No apareció ninguna interacción nueva entre los dos desarrollos: no hubo ajustes de código.
- **Validación conjunta** (Node v22.23.4; no Node 24, sin CI): `prisma validate` y `generate` OK; typecheck y build OK; backend 127 suites y 4517 tests (OpenAPI, rutas y arquitectura: 38 suites y 1798); integración PostgreSQL 17, 17 suites y 349/349 en una corrida (incluye copropietarios, titularidad, borrado de personas, alquileres, D2, D3.1 y reportes); frontend 24 archivos y 186/186, build OK, ESLint sin errores nuevos (111 de 112 en la línea base), `test:lint-baseline` 12/12 y `test:preparation` 9/9.

#### Revisión del PR #434 (Request Changes)

Se resolvieron solo las cinco observaciones de la revisión; M1–M3 no se rediscutieron y no se hizo otra auditoría. La migración `20261211130000_trazabilidad_planes_correccion_monto` no cambió y no se agregaron migraciones. Reproducción antes de corregir, con los services reales sobre PostgreSQL 17 descartable: `finanzas.revision.int.test.ts`, 7 de 13 casos en rojo. Los otros 6 son controles: casos legítimos, consultas de detección e índice T-10 ausente.

**1. Cadenas de financiación incompletas (defecto confirmado).**

- **Reproducido:**
  - Sin la versión 1 (v2 vigente sola), `evaluarBaseFinanciacion` respondía coherente y se aceptaban pago, recargo y corrección de monto.
  - Con un salto (v1 y v3), se aceptaban pago y recargo.
  - El alta de plan sobre un historial sin v1 creaba una versión 1 nueva: completaba la cadena con un dato que no constaba.
- **Causa:** la regla tomaba la falta de v1 como "nada que comparar", y la conservación de saldo omitía la comparación cuando faltaba la versión anterior.
- **Solución:**
  - Nueva causa `CADENA_FINANCIACION_INCOMPLETA` cuando la venta tiene planes y sus versiones no son exactamente 1..n.
  - Es la misma regla de M3: bloquea pago, recargo, reemplazo o corrección del plan y corrección de monto, también con la venta bloqueada.
  - El alta inicial evalúa la base con la venta bloqueada y responde 409 sin escrituras: no crea la versión que falta.
  - Una venta sin planes sigue siendo coherente, así que su alta no cambia.
  - Una versión sin origen ni motivo no es causa de revisión: un historial completo anterior a la trazabilidad sigue operando.
  - No se infieren ni se crean versiones.
- **Detección:** consulta 5.

**2. Más de un plan vigente (defecto confirmado).**

- **Reproducido** sin activar el índice T-10, con dos planes `esVigente` en la misma venta insertados directamente:
  - el contexto elegía uno (`findFirst`), mostraba su saldo como confirmado y `requiereRevision: false`;
  - un pago sobre ese plan se registraba;
  - sobre el otro, la operación respondía "La cuota indicada no pertenece al plan vigente";
  - los dos seguían vigentes.
- **Causa:** las lecturas del plan vigente suponían una unicidad que solo garantizará el índice pendiente.
- **Solución:**
  - Nueva causa `MULTIPLES_PLANES_VIGENTES`, la primera que se evalúa.
  - Las operaciones leen el plan vigente con `planVigenteUnico` (`pago.shared.ts`), que lee hasta dos y, si hay más de uno, lanza el 409 de M3. Lo usan:
    - pago y recargo, antes del lock y con la venta bloqueada;
    - el reemplazo, antes y bajo lock;
    - la corrección de monto, bajo lock;
    - el alta, bajo lock, además del control de plan vigente existente.
  - No se elige la versión más alta, no se desactivan ni se borran planes y los vigentes no se suman como deuda.
  - El contexto no elige un plan: `planVigente` es null, `cuotas` queda vacía, y `resumen.saldoPendienteTotal` y `montoTotalPlanificado` son null. El historial trae todas las versiones con su `esVigente`, junto con `requiereRevision` y la causa.
  - La pantalla muestra la revisión con "No determinable" en saldo y planificado. No ofrece "Crear plan" ni operaciones y permite consultar cada versión ("marcada vigente") sin acciones de cobro.
  - El índice sigue fuera de la cadena de Prisma.
- **Detección:** consulta 6, con la misma condición que la detección de `ACTIVACION.md`.

**3. Consistencia de `getPagosContextByVentaId` (defecto confirmado).**

- **Reproducido** con coordinación determinística, sin sleeps: `tests/integration/support/pausa.ts` detiene la lectura después de una consulta dada hasta que el test la libera.
  - Con una corrección de monto confirmada en medio de la lectura, el contexto mezclaba el monto anterior con la v2 y la corrección, e informaba un `CORRECCION_MONTO_INCONSISTENTE` que no existía.
  - Con un reemplazo, la v1 aparecía como vigente y a la vez como reemplazada en el historial, y la v2 no aparecía.
- **Causa:** unas diez consultas independientes en READ COMMITTED, cada una con su propia instantánea.
- **Solución:**
  - La lectura completa corre en una transacción localizada `REPEATABLE READ` y `READ ONLY`, con el cliente de la transacción en todas las consultas (`armarContextoPagos`).
  - No toma locks y no cambia el aislamiento global de Prisma.
  - Los guards bajo lock de las escrituras no cambian.
  - Una transacción de solo lectura no produce errores de serialización.
- **Evidencia:** en los dos casos la lectura devuelve exactamente el contexto previo a la escritura, y la lectura siguiente es coherente. Con READ COMMITTED (mutación) los dos casos fallan.

**4. Despliegue y rollback.**

- El procedimiento está en `docs/cloud/g5/recuperacion.md`, §8.1:
  - despliegue coordinado de esquema y aplicación;
  - restricción de escrituras financieras mientras dura una transición incompatible;
  - validaciones antes de habilitar las operaciones financieras (las seis consultas de detección, el trigger, los CHECKs y T-10);
  - procedimiento si se restaura un backend anterior incompatible;
  - conservación del esquema y del historial, y preferencia por corregir hacia adelante.
- No hay un modo de mantenimiento en la aplicación, así que la restricción es operativa.
- Ventana nueva de esta revisión: entre el despliegue de la API y el de Hosting, el frontend anterior muestra saldo $0 y "Crear plan" en una venta con más de un plan vigente. El alta igual se rechaza con 409, sin escrituras. Si la consulta 6 devuelve 0 filas, no hay impacto.

**5. #432.**

- No se integró: está abierto y no se accedió a su worktree. AI-063 y RN-008 se mantienen.
- Si #432 mueve o reemplaza `Backend/migraciones-pendientes/20261210130000_plan_vigente_unico_por_venta/ACTIVACION.md`, hay que actualizar estas referencias:
  - RN-008, "Restricción de base" (`docs/domain/reglas-negocio.md`);
  - AI-061, en los pasos de activación, la validación y los archivos relacionados;
  - esta sección y la consulta 6;
  - `docs/cloud/g5/recuperacion.md`, §8.1.
- Además, el paso de activación que verifica la versión del backend tiene que exigir también una versión con `planVigenteUnico` (esta revisión). Así, mientras se concilian los casos, las ventas con más de un vigente quedan bloqueadas por M3 y no expuestas a un pago sobre uno de ellos.

**Limitaciones de la revisión.**

- El reporte de cuotas vencidas (filtra `estadoPlan = VIGENTE`) lista las cuotas de los dos planes de una venta con más de un vigente. Es de solo lectura y no forma parte de las observaciones.
- Una cadena incompleta sin ningún plan vigente muestra el saldo calculado sin plan (venta − pagos − seña) rotulado "sin confirmar".
- No se consultaron datos reales ni se hizo conciliación. Los casos que listen las consultas 5 y 6 se revisan uno por uno (#315).

**Validación de la revisión** (Node v22.23.4; no se ejecutó con Node 24 ni en CI):

- **Backend:** `prisma validate` y `generate` OK, typecheck de la app y de los tests OK, build OK. Unit: 127 suites y 4525 tests, incluidos OpenAPI, rutas y arquitectura; los tests de `pago.service` y `pago.planes` cubren varios vigentes antes y bajo lock y la cadena sin v1.
- **Integración** sobre PostgreSQL 17.12 descartable recreada desde vacía con la cadena completa: 18 suites y 362/362. Incluye `finanzas.revision.int.test.ts` (13):
  - cadena sin v1 y con salto, con rechazo atómico de las cuatro operaciones (contenido de la venta sin cambios);
  - alta que no completa la cadena;
  - venta sin planes y cadena completa sin origen, que siguen operando;
  - dos vigentes: contexto sin plan elegido, M3 sobre cada uno y alta en 409;
  - lecturas concurrentes con corrección de monto y con reemplazo;
  - consultas 5 y 6, e índices T-10 ausentes.
- **Base después de la corrida:** sin índices T-10 activos ni registrados en `_prisma_migrations`; trigger y 4 CHECK presentes. La migración y `migraciones-pendientes` no cambiaron.
- **Frontend:** 24 archivos y 192/192. `VentaPagosPage.test.jsx` cubre varios vigentes (sin saldo, sin operaciones, versiones consultables), la cadena incompleta con y sin plan vigente, y la venta sin planes que sigue ofreciendo el alta. Con la página anterior, 4 de esos casos fallan. `pagoErrorMapper.test.js` cubre el mensaje nuevo y el anterior (ventana de despliegue). Build OK; ESLint sin errores nuevos (111 frente a 112 en la línea base); `test:lint-baseline` 12/12 y `test:preparation` 9/9.
- `git diff --check` sin observaciones.
- **Archivos:**
  - backend: `pago.shared.ts`, `pago.service.ts`, `pagoPlanReemplazo.service.ts`, `pagoCorreccionMonto.service.ts`, `documentacionApi.yaml`, `tests/integration/finanzas.revision.int.test.ts`, `tests/integration/support/pausa.ts` y tests unitarios de `pago.service` y `pago.planes`;
  - frontend: `VentaPagosPage.jsx`, `pagoErrorMapper.js` y sus tests;
  - documentación: AI-063, RN-008 y `docs/cloud/g5/recuperacion.md`.

#### Evidencia / archivos relacionados

- Integración (PostgreSQL 17 descartable, base recreada desde vacía con la cadena completa):
  - `finanzas.trazabilidad.int.test.ts` (37): casos A–L del pedido (origen y motivo, CORRECCION con pagos, corrección de monto con aumento, reducción, reserva intacta y reporte de ventas, elegibilidad por estado, eliminada, sin plan, documentos, desactualizada, igual, capital, revisión en las cuatro operaciones, rollback completo ante falla en cuotas o registro), los 12 casos de la sección 9 con variantes rotas, detección para #315, barreras de la base (matriz completa de origen y motivo, incluidos motivos de tabulaciones y saltos de línea; versiones consecutivas, FKs, unicidad, plan con corrección no borrable), conservación del saldo entre versiones (v2 de $7.000 sobre saldo de $6.000, pago imputado al plan anterior, controles sin falsos positivos) y responsable conservado tras cambiar el email o eliminar el usuario. Sin la regla de conservación, los 2 casos inconsistentes pasan como coherentes.
  - `correccionMonto.concurrencia.int.test.ts` (16, con `PlanPago_ventaId_vigente_key` aplicado y retirado en cada test): corrección de monto contra otra corrección, pago, recargo, reemplazo, cancelación y paso a Con boleto, cambio de monto por `PUT` y edición ordinaria del estado de cobro, en los dos órdenes; y contra el registro y la restauración de boleto o escritura (antes, durante y después). El caso "durante" falló antes de coordinar el registro con el lock de la venta.
  - Migración sobre el estado anterior con checksums de las 207 columnas previas de las 18 tablas (punto 5); `migrations.guard.test.ts` protege los CHECKs y el trigger.
  - `finanzas.coherencia.int.test.ts`, `correcciones.concurrencia.int.test.ts`, `pagos.concurrencia.int.test.ts`, `planes.restriccion.pendiente.int.test.ts` y los de reportes, adaptados a origen y motivo.
  - Mutación: sin el encadenamiento de correcciones, sin M3 en pago y recargo y sin la regla CORRECCION con pagos, 16 de 32 casos de `finanzas.trazabilidad` en rojo; verdes al restaurar.
- Unit: `pago.trazabilidad.validation.test.ts` (25), `pagos.correccionMonto.routes.test.ts` (RBAC: 401, 403 para INMOBILIARIA y TECNICO, 201 para ADMINISTRADOR y GESTOR con el responsable del token aunque el cuerpo traiga otro), `pago.planes.service.test.ts`, `pago.service.test.ts` (revisión en pago y recargo), contratos de rutas, OpenAPI e ids/números en el cuerpo.
- Frontend: `PlanCrearForm.correccionMonto.test.jsx` (componente real: textos, payload con monto y plan esperados, validaciones locales, 409 sin reintento), `PlanCrearForm.correccion.test.jsx` (origen y motivo), `VentaPagosPage.test.jsx` (bloqueo por revisión con causa y saldos sin confirmar, corregir monto con datos fijados al abrir, historial con origen, motivo, corrección y operación histórica), `planReemplazoPayload.test.js`, `pagoErrorMapper.test.js`. Quitar el bloqueo por revisión de la página deja 4 casos en rojo.
- Backend: `prisma/schema.prisma`, migración `20261211130000_trazabilidad_planes_correccion_monto`, `pago.shared.ts`, `pago.service.ts`, `pagoPlanReemplazo.service.ts`, `pagoCorreccionMonto.service.ts`, `pago.validation.ts`, `pago.controller.ts`, `ventas.routes.ts`, `reserva.service.ts`, `venta.service.ts`, scripts de staging (`cleanup`, `verify`), `seed.qa.ts`, `documents/documentacionApi.yaml`. Frontend: `VentaPagosPage.jsx`, `PlanCrearForm.jsx`, `planReemplazoPayload.js`, `lib/api/pagos.js`, `pagoErrorMapper.js`, `ReservaEditarCard.jsx`. Docs: RN-002 y RN-008.
- Validación local con Node v22.23.4 (no Node 24, sin CI), después de las comprobaciones de cierre: `prisma validate` y `generate` OK; backend 125 suites y 4431 tests (incluye OpenAPI, rutas, `migrations.guard` y `files.tipo.authz`, que comprueba el lock en el registro de boleto y escritura), typecheck de app y tests y build OK; integración 15 suites y 308/308 en dos corridas completas sobre la base recreada desde vacía con la migración corregida; frontend 20 archivos y 150/150, build OK, ESLint sin errores nuevos (111 frente a 112 en la línea base), `test:lint-baseline` (12) y `test:preparation` (9) OK; `git diff --check` sin observaciones.

### AI-064 — Precisión monetaria: aritmética exacta, importes de dos decimales y comparaciones al centavo (#401)

**Fecha:** 2026-12-14
**Área:** Backend / Pagos, planes, M3 y validación de importes; Frontend / Alta y reemplazo de planes; Documentación

#### Problema

#401 (auditoría A1-011, depende de T-11; ninguno de los dos está en el repositorio): los pagos calculan con números de JavaScript y los reportes con decimales exactos. La rama sale de `main` (2f04ebb, con #432 y #434). Reglas recuperadas: los importes se persisten en `Decimal(12,2)`; la tolerancia de 0,01 era grado C (observada en el código, AI-063; nunca aprobada como regla de negocio) y AI-061 ("Limitaciones") la dejó pendiente; `montoNuevo` y el precio promocional ya rechazaban más de dos decimales.

Reproducido con services reales y los schemas Zod de las rutas sobre PostgreSQL 17 (base descartable), con los cronogramas que arma el generador del frontend:

| Escenario | Antes | Causa |
|---|---|---|
| Cuota de 33.333,33 (100.000 en 3): pagos de 0,02 y 33.333,31 | pagado 33.333,33, saldo 0,00, pero PAGO_PARCIAL y sin fecha de pago completo; el contexto cuenta 0 pagas y 3 pendientes | `33333.33 − (0.02 + 33333.31)` = 7e-12 > 0 en `registrarPagoEnVenta` |
| Idem 142,86 (1.000 en 7) con 0,01 + 142,85; 166,65 con 10,01 + 156,64; venta de 0,78 con 0,70 + 0,08 | idem; en la de 0,78 la venta queda PAGO_COMPLETO con la cuota PAGO_PARCIAL | idem |
| Cuota de 1.000 vencida: pago de 0,03, recargo de 57,15, pago de 1.057,12 | idem | el mismo cálculo después del recargo |
| Pago de 0,004 / 0,005 / 9.999,995 sobre una cuota de 10.000 | pago registrado por 0,00 (PAGO_PARCIAL con pagado 0); por 0,01 sin bajar el saldo (pagado + saldo = 10.000,01); por 10.000,00 con la cuota PAGO_PARCIAL | la API admitía más de dos decimales: la base redondea el importe y la cuota se calculaba con el valor sin redondear |
| Recargo de 0,005 | recargo persistido de 0,01 | idem |

Sin defecto (comprobado): pagos de 9.999,98 y 9.999,99 (saldo exacto, completables), 10.000,00 (PAGA), 10.000,01 (409); secuencias de pagos parciales con centavos sobre 10.000; recargos sucesivos con centavos; dos refinanciaciones con seña, pagos y recargos con centavos (Σ pagos + seña + saldo = venta + recargos, exacto, M3 coherente); corrección de monto con centavos; saldo del reemplazo (`roundMoney2` sobre sumas Decimal de la base); reportes frente a la pantalla con los mismos datos (mismo saldo vencido y cantidad de cuotas: los reportes suman los saldos persistidos en Decimal, la pantalla los mismos valores con `roundMoney2`; la única diferencia es de presentación, string con 2 decimales frente a number). Ninguna combinación produjo saldos negativos ni cuotas imposibles de completar.

#### Prompt / intención

Resolver #401 con una solución localizada: reproducir antes de corregir, corregir los defectos técnicos inequívocos y presentar como decisiones los cambios de política (G1 a G3). Aprobadas las tres, cerrar #401 con comparaciones exactas al centavo en backend y frontend, sin tolerancia alternativa, sin excepciones para datos anteriores y sin cambios de esquema. Sin auditoría general, sin refactorizar el módulo financiero, sin tocar los protocolos de bloqueo ni activar T-10.

#### Propuesta generada por IA

- **Aritmética exacta en las reglas de dominio** (`pagoState.rules.ts`): `sumarImportes`, `calcularMontoTotalExigible`, `calcularSaldoPendiente` y `calcularMontoFinanciado` operan en centavos enteros y devuelven el `number` exacto de dos decimales; `igualesImportes` compara al centavo y `montoEsperadoCuotas` da el capital que deben sumar las cuotas según el tipo de financiación. Contratos `number` sin cambios; exactas en todo el rango de `Decimal(12,2)`.
- **Pago y recargo** (`pago.service.ts`): el pagado, el saldo y el recargo acumulado de la cuota, y los totales del resumen de la respuesta, usan esas operaciones. La regla no cambia: el pago que completa el saldo deja la cuota PAGA; el que no, PAGO_PARCIAL con el saldo exacto; el que lo supera, 409.
- **Importes de dos decimales** (`pago.validation.ts`): `dineroPositivo` y `dinero` rechazan más de dos decimales (400, "El monto admite hasta dos decimales"). Alcanza a pago, recargo, cuotas, total y anticipo del plan, reemplazo y corrección de monto.
- **Sin tolerancia (G1):** se eliminan `MONTO_VENTA_RESERVA_TOLERANCIA` y todas las comparaciones con 0,01. Son exactas al centavo: la suma de las cuotas frente al capital esperado (schema Zod; el mensaje indica cuánto sobra o falta), el plan inicial frente a venta − seña (alta y revalidación bajo lock), el monto de la venta frente a la oferta de la reserva, la clasificación del plan heredado en el contexto, y M3 (`igualMonto` con `Decimal.equals`) para plan inicial, correcciones de monto y conservación del saldo entre versiones. El reemplazo ya comparaba el saldo exacto; con la suma de cuotas exacta, el reemplazo desactualizado de AI-061 (saldo 999,99, cuotas por 1.000,00) se rechaza.
- **M3: capital de las cuotas frente al importe del plan:** nueva causa `CUOTAS_NO_COINCIDEN_CON_PLAN`. Para cada versión, Σ `montoOriginal` de sus cuotas debe ser igual a su importe nominal (`montoEsperadoCuotas`); se compara el capital, no el exigible, así que los recargos (conceptos adicionales) no producen falsos positivos. Se evalúa después de las causas existentes, que conservan su prioridad. El mensaje genérico de revisión la menciona; la pantalla muestra la causa y reconoce el mensaje anterior.
- **Frontend** (`importes.js`, `planPagoCreate.schema.js`, `PlanCrearForm.jsx`, `cronogramaGenerator.js`): las mismas operaciones en centavos; el schema y el envío comparan exacto (sin `TOLERANCIA_MONTO`) y el mensaje dice cuánto suman las cuotas, cuánto deben sumar y cuánto sobra o falta, en la moneda del plan. El generador conserva el reparto automático con el resto en la última cuota; si el reparto generado no cuadra (G3), no carga el cronograma y distingue el capital que no alcanza para un centavo por cuota del límite del reparto automático. El backend sigue siendo la autoridad. Diseño de la pantalla sin cambios.
- **`verify.ts` (staging):** usa las mismas operaciones exactas y comprueba además que las cuotas de cada plan sumen su importe.
- **Sin cambios:** esquema, migraciones, protocolos de bloqueo, índices T-10, reportes, contratos de respuesta (salvo el valor nuevo de `causaRevision`), seeds (ya eran exactos).

#### Inventario de cálculos (resumen)

| Cálculo | Dónde | Antes | Ahora |
|---|---|---|---|
| Pagado, saldo y estado de la cuota al pagar | `registrarPagoEnVenta` | `number`, defecto reproducido | exacto en centavos |
| Recargo acumulado, exigible y saldo | `aplicarRecargoManualEnVenta` | `number`, defecto reproducido | exacto en centavos |
| Importes de entrada | `pago.validation.ts` | sin escala, defecto reproducido | dos decimales (400) |
| Σ cuotas frente al esperado | `createPlanPagoSchema`, `planPagoCreate.schema.js`, `PlanCrearForm` | tolerancia 0,01 | exacto |
| Plan inicial frente a venta − seña | `createPlanPagoInicial` (y bajo lock) | tolerancia 0,01 | exacto |
| Monto de la venta frente a la oferta | `createVenta` | tolerancia 0,01 | exacto |
| Coherencia de la base (M3) | `evaluarBaseFinanciacion` | Decimal, tolerancia 0,01 | `Decimal.equals`; nueva causa de cuotas |
| Clasificación del plan heredado | `armarContextoPagos` | tolerancia 0,01 | exacto |
| Saldo del reemplazo, revalidación bajo lock | `calcularSaldoPendienteRealPlan` | exacto | sin cambios |
| Corrección de monto | `corregirMontoVenta` | Decimal | sin cambios |
| Resumen del contexto, estado de cobro, reportes | `armarContextoPagos`, `calcularEstadoCobroVenta`, `reporte.service.ts` | redondeo de presentación / Decimal | sin cambios (redondeo legítimo) |
| Distribución de cuotas | `cronogramaGenerator.js` | resto en la última | sin cambios; explicación cuando no hay reparto válido (G3) |

#### Decisiones G1 a G3 (aprobadas)

- **G1 — Tolerancia de un centavo: eliminada.** La tolerancia no era una regla de negocio aprobada: se pensó para el error de representación, pero aceptaba diferencias económicas reales de 0,01 de forma arbitraria (la diferencia de dos `number` de exactamente un centavo da 0,00999… o 0,01000…01 según la magnitud; en una muestra de 0,02 a 100.000, ~45 % se aceptaban). Se adopta la igualdad exacta al centavo antes de operar en producción. En un plan de 1.000: 999,99 se rechaza, 1.000,00 se acepta, 1.000,01 se rechaza, igual a cualquier escala. No se introduce una tolerancia alternativa; el error de representación se elimina comparando centavos enteros.
- **G2 — Datos históricos: sin excepciones ni corrección automática.** La Federala todavía no opera con datos financieros reales: los existentes son ficticios, así que no hay compatibilidad que preservar. Sin columnas, fechas de corte, versiones de política monetaria ni excepciones para datos anteriores; sin scripts de reparación ni actualizaciones masivas. Una base ficticia con diferencias de un centavo queda en revisión (M3) y se rehace o concilia como cualquier otra. Las consultas de abajo siguen disponibles para detectarlas. Los historiales sin origen ni motivo siguen siendo coherentes si son económicamente consistentes.
- **G3 — Capitales menores que el redondeo del generador: sin extender el generador.** El reparto automático (cuota base redondeada, resto en la última) falla con capital < n·(n−1)/200 (por ejemplo, 0,10 en 6 cuotas o 1,00 en 120), aunque exista un reparto válido de al menos un centavo por cuota: es un límite del algoritmo, no del capital. La pantalla distingue dos casos: si el capital tiene menos centavos que cuotas, el reparto es imposible y pide menos cuotas; si no, informa que no se pudo generar una distribución automática válida y sugiere menos cuotas o ajustar los importes si el tipo de plan lo permite. Se mantienen las validaciones contra cuotas negativas, nulas o inconsistentes; sin mínimos comerciales nuevos.

#### Datos históricos (#315)

Consultas de solo lectura (5 y 6 adaptadas al criterio exacto: cualquier diferencia distinta de cero). Validadas en la base descartable: 0 filas sobre el seed de staging; una diferencia de un centavo en el plan inicial (dentro de una transacción revertida) aparece en la 4 y la 5.

```sql
-- 1) Cuotas pagadas por completo que quedaron en PAGO_PARCIAL.
SELECT c.id, c."planPagoId", c."numeroCuota" FROM "CuotaPlanPago" c
WHERE c."saldoPendiente" = 0 AND c."montoPagado" >= c."montoTotalExigible" AND c."estadoCuota" <> 'PAGA';
-- 2) Pagos registrados por 0,00.
SELECT p.id, p."ventaId", p."cuotaId" FROM "PagoRegistrado" p WHERE p.monto <= 0;
-- 3) Cuotas con pagado ≠ Σ pagos o saldo ≠ exigible − pagado.
SELECT c.id FROM "CuotaPlanPago" c LEFT JOIN "PagoRegistrado" p ON p."cuotaId" = c.id GROUP BY c.id
HAVING c."montoPagado" <> coalesce(sum(p.monto), 0) OR c."saldoPendiente" <> greatest(c."montoTotalExigible" - c."montoPagado", 0);
-- 4) Planes cuyas cuotas no suman el importe esperado (M3: CUOTAS_NO_COINCIDEN_CON_PLAN).
SELECT p."ventaId", p.version FROM "PlanPago" p JOIN "CuotaPlanPago" c ON c."planPagoId" = p.id GROUP BY p.id
HAVING sum(c."montoOriginal") <> CASE WHEN p."tipoFinanciacion" IN ('CUOTAS_FIJAS', 'PERSONALIZADO')
  THEN p."montoTotalPlanificado" - p."montoAnticipo" ELSE p."montoTotalPlanificado" END;
-- 5) Plan inicial distinto de venta − seña, sin correcciones de monto (M3: PLAN_INICIAL_NO_COINCIDE).
SELECT v.id FROM "Venta" v JOIN "PlanPago" p ON p."ventaId" = v.id AND p.version = 1 LEFT JOIN "Reserva" r ON r."ventaId" = v.id
WHERE NOT EXISTS (SELECT 1 FROM "CorreccionMontoVenta" k WHERE k."ventaId" = v.id)
  AND p."montoTotalPlanificado" + greatest(coalesce(r.sena, 0), 0) <> v.monto;
-- 6) Versión (no corrección de monto) que no refinancia exactamente el saldo anterior (M3: REEMPLAZO_NO_CONSERVA_SALDO).
WITH saldo AS (SELECT p."ventaId", p.version,
    (SELECT coalesce(sum(c."montoTotalExigible"), 0) FROM "CuotaPlanPago" c WHERE c."planPagoId" = p.id)
  - (SELECT coalesce(sum(g.monto), 0) FROM "PagoRegistrado" g WHERE g."planPagoId" = p.id) AS saldo FROM "PlanPago" p)
SELECT n."ventaId", n.version FROM "PlanPago" n JOIN saldo s ON s."ventaId" = n."ventaId" AND s.version = n.version - 1
WHERE n.version > 1 AND n.origen IS DISTINCT FROM 'CORRECCION_MONTO' AND n."montoTotalPlanificado" <> s.saldo;
```

#### Validación humana

Aprobadas la implementación y las decisiones G1 a G3, con la aclaración de que no hay datos financieros reales (D3.2B, cierre de #401). Pendiente: revisión del PR.

#### Decisión adoptada

- Pagado, exigible y saldo de la cuota se calculan exactos en centavos; la regla de estado no cambia.
- Los importes de pagos, recargos y planes admiten hasta dos decimales, como los guarda la base.
- Toda comparación de importes es exacta al centavo, sin tolerancia, en backend y frontend; el redondeo solo interviene al repartir el capital en cuotas y al presentar.
- M3 comprueba además que las cuotas de cada versión sumen su importe nominal (sin recargos).
- Sin cambios de esquema, sin corrección automática de datos y sin excepciones para datos anteriores.

Compatibilidad con D3.2A: versiones, origen y motivo, corrección de monto, reservas consumidas, plan vigente único, atomicidad, locks y recálculo de `estadoCobro` sin cambios. M3 es más estricta (exacta y con la causa nueva), lo que puede pasar a revisión financiaciones ficticias con diferencias de un centavo; no hay datos reales afectados. No se activan las restricciones T-10.

#### Evidencia / archivos relacionados

- `Backend/tests/integration/finanzas.precision.int.test.ts` (25): pagos que completan la cuota con centavos (5 en rojo antes de la aritmética exacta), pagos parciales y excedente (409), recargos con centavos, dos refinanciaciones con seña; igualdad exacta y ±0,01 en plan inicial, cuotas y venta desde reserva a distintas escalas; reemplazo desactualizado por un centavo (409 sin escrituras); corrección de monto con centavos; M3 con diferencias de un centavo (plan inicial, corrección, conservación, cuotas frente al plan) y sin falsos positivos con recargos; historial sin origen ni motivo coherente. Con la tolerancia de 0,01 restaurada en M3 y en el schema, 8 de los 25 fallan.
- `Backend/tests/unit/domain/pagoState.rules.test.ts`, `Backend/tests/unit/validations/pago.precision.validation.test.ts` (mismos casos que el frontend); mocks de M3 adaptados en `pago.service.test.ts` y `pago.planes.service.test.ts`; mensaje actualizado en `pagos.concurrencia.int.test.ts`.
- Frontend: `planPagoCreate.schema.test.js`, `cronogramaGenerator.test.js`, `PlanCrearForm.precision.test.jsx`; causa nueva en `VentaPagosPage.test.jsx` y `pagoErrorMapper.test.js`.
- Backend: `pagoState.rules.ts`, `pago.service.ts`, `pago.shared.ts`, `pago.validation.ts`, `venta.service.ts`, `reservaMontoVenta.utils.ts`, `scripts/staging-seed/verify.ts`, `documents/documentacionApi.yaml`. Frontend: `utils/importes.js`, `lib/validations/planPagoCreate.schema.js`, `components/Pagos/PlanCrearForm.jsx`, `utils/cronogramaGenerator.js`, `pages/VentaPagosPage.jsx`, `utils/pagoErrorMapper.js`. Docs: RN-008.
- Validación local con Node v22.23.4 (no Node 24, sin CI), PostgreSQL 17.12 descartable en loopback, sin cambios de esquema (no se repitieron pruebas de migración): typecheck de app y tests y build del backend OK; unit 128 suites y 4564/4564 (incluye OpenAPI); integración 19 suites y 387/387; seed de staging aplicado en la base descartable con `verify` sin fallas; frontend 27 archivos y 220/220, build OK, línea base de lint 12/12; `git diff --check` sin observaciones.


### AI-065 — Resumen de IA: oración de inventario determinista y composición de ofrecibles

**Fecha:** 2026-12-14
**Área:** Backend / Resumen con IA de Reportes (entrada al modelo, prompt y armado de la respuesta); Documentación
**Herramientas:** Claude Code

#### Problema

El panel "Resumen para la reunión" (AI-047) mostró en una auditoría la frase "271 ofrecibles, de los cuales 268 disponibles y 20 vendidos". Las tres cifras eran correctas y estaban en la entrada; lo falso era la relación: los vendidos no son ofrecibles ni un subconjunto de ellos. La regla de negocio es que ofrecible = lote en estado DISPONIBLE o EN_PROMOCION (`ESTADOS_OFRECIBLES`, `reporte.service.ts`); RESERVADO, VENDIDO y los demás estados quedan afuera. Se verificó que el cálculo de `ofrecibles` del reporte respeta esa regla: el defecto no estaba en el dato sino en cómo se lo presentaba.

La causa era doble:

| Capa | Qué fallaba | Evidencia |
|---|---|---|
| Entrada al modelo | `ofrecibles` y `porEstado` viajaban como campos hermanos, sin declarar la relación entre ellos ni el total de lotes: el modelo tenía que deducirla | `aiSummary.service.ts` (`ResumenEntrada.inventario`) y `reporteResumen.service.ts` (`armarEntradaResumen`) |
| Validación de salida | la regla fijada en AI-046 ("cada número del texto presente en la entrada") verifica cifras sueltas, una por una, y no la relación entre ellas: con 271, 268 y 20 todas en la entrada, `cifrasRechazadas` daba 0 y la salida pasaba | `reporteResumen.salida.ts` (`validarSalidaResumen`, `contarCifrasAjenas`) |

#### Prompt / intención

Corregir el resumen sin cambiar el contrato del endpoint ni el frontend: que la cifra del inventario deje de depender de que el modelo acierte la relación, y que la entrada y el prompt le impidan inventar una composición que la entrada no indica.

#### Propuesta generada por IA

Dos etapas sobre `fix/resumen-ia-ofrecibles`:

1. La entrada declara la semántica: `inventario.ofreciblesDefinicion` (derivado de `ESTADOS_OFRECIBLES`, sin duplicar la lista) y `inventario.total` (suma de `porEstado`; el reporte omite los estados en 0 y su universo ya excluye ELIMINADO). El system instruction suma dos reglas: que ofrecibles son únicamente los estados de `ofreciblesDefinicion`, y que no se presente una cifra como parte de otra ("de los cuales", "entre ellos", "incluyendo") salvo que la entrada indique esa relación.
2. El backend redacta la oración del inventario (`oracionInventario`, pura y determinista) y la antepone al `texto` validado del modelo, después de la validación de salida. Al modelo se le baja `texto` a 3-5 oraciones y se le indica que no describa el inventario.

#### Validación humana

Revisado el cálculo de `ofrecibles` contra la regla de negocio antes de aceptar la propuesta: coincide, así que el arreglo va en la presentación y no en el agregado. Verificado que el contrato no cambia: `data` sigue con exactamente `texto`, `puntos`, `datosFaltantes`, `modelo` y `corte`, los mismos códigos HTTP y la misma semántica del cupo diario; `frontend/src/components/Reportes/` no se tocó.

`oracionInventario` se probó con la entrada canónica, con `porEstado` sin RESERVADO ni VENDIDO, con uno solo de los dos, con `ofrecibles` en 0, con el inventario vacío, con los singulares (1 ofrecible, 1 reservado, 1 vendido, total 1) y con separador de miles; se comprueba además que la frase no contiene ningún nombre del enum ni "de los cuales", y que la misma entrada da siempre la misma frase. El caso 271/268/20 quedó como test: la salida final presenta reservados y vendidos como cantidades hermanas, no como parte de los ofrecibles. `npx tsc --noEmit` sin errores y toda la suite unitaria del backend en verde, incluidos los tests de contrato de la OpenAPI.

Queda anotado como limitación que agregar `total` a la entrada amplía el conjunto de cifras que el validador acepta, y que la regla de AI-046 sigue sin cubrir relaciones entre cifras en `puntos[].detalle`: eso se trata aparte.

#### Decisión adoptada

Se adopta la propuesta en sus dos etapas. La oración del inventario la escribe el backend y el modelo redacta solo el resto; la entrada le declara al modelo qué compone los ofrecibles y cuántos lotes hay en total.

Alternativas descartadas:

- **Solo cambiar el prompt.** Deja la garantía en manos de un modelo: sigue siendo probabilístico y la cifra más sensible del resumen quedaría dependiendo de que acierte en cada pedido.
- **Devolver el inventario en un campo nuevo de la respuesta.** Cambia el contrato del endpoint y obliga a tocar el frontend para mostrarlo; anteponerlo a `texto` logra lo mismo sin cambiar ni el esquema ni el panel, que ya pinta `texto` en un solo párrafo.

La OpenAPI cambia solo en prosa (descripción del endpoint y del campo `texto`) y en el `example` de la respuesta, que ahora arranca con la forma determinista y ya no presenta una cifra como parte de otra en ningún `puntos[].detalle`. Ningún cambio en `required`, `type`, `enum` ni en el esquema.

Como red secundaria se agregó `presentaSubconjuntoFalso` (`reporteResumen.salida.ts`), que rechaza con motivo `relacion` la salida que presenta vendidos o reservados como parte de los ofrecibles. Cubre lo que la oración determinista no alcanza: sobre todo `puntos[].detalle`, donde el modelo sigue redactando libremente. La regla es angosta a propósito —pide una cifra presentada como ofrecibles, un conector de subconjunto ("de los cuales", "de las cuales", "de los que", "entre ellos", "entre los cuales", "incluyendo", "incluidos") y después "vendid" o "reservad", los tres dentro de una misma oración— porque un falso positivo no degrada el resumen sino que lo cancela: devuelve 502 y consume uno de los 20 pedidos diarios. Por eso "Hay 271 ofrecibles y 20 vendidos." (cifras hermanas) y "271 ofrecibles, de los cuales 268 disponibles." (subconjunto real) no la disparan. Queda asumido que no detecta todas las formas de escribir la relación falsa: no es la garantía, es una malla fina sobre un caso conocido. Está contenida en una sola función exportada y en una sola línea de `validarSalidaResumen`, así que si en staging resulta ruidosa se puede retirar sin tocar el resto del validador.

Referencias: AI-039 (servicio aiSummary sobre Vertex AI), AI-046 (endpoint, armado de la entrada, validación de cifras y límite diario) y AI-047 (panel del resumen en Reportes).

#### Evidencia / archivos relacionados

- `Backend/src/services/aiSummary.service.ts` — `ResumenEntrada.inventario` con `ofreciblesDefinicion` y `total`; reglas nuevas del system instruction; descripción de `texto` en el `responseSchema`.
- `Backend/src/services/reporteResumen.service.ts` — `ofreciblesDefinicion()`, `totalLotes()`, `oracionInventario()` y el armado de la respuesta.
- `Backend/src/services/reporte.service.ts` — `ESTADOS_OFRECIBLES`, origen único de la definición.
- `Backend/src/services/reporteResumen.salida.ts` — `presentaSubconjuntoFalso` y el motivo `relacion`.
- `Backend/tests/unit/services/reporteResumen.service.test.ts` — tests de `oracionInventario`, de la definición y del total.
- `Backend/tests/unit/services/reporteResumen.salida.test.ts` — tests del chequeo de relación, con los casos que no debe disparar.
- `Backend/tests/unit/services/aiSummary.service.test.ts` — reglas del system instruction.
- `Backend/tests/unit/routes/reportes.resumen.routes.test.ts` — entrada enviada al modelo y respuesta del endpoint de punta a punta.
- `Backend/documents/documentacionApi.yaml` — descripción y `example` de `POST /reportes/resumen`.

### AI-066 — Correcciones menores del diagnóstico v1.0 (#413)

**Fecha** 2026-12-14

**Área** Listado de inmobiliarias, archivos y mantenimiento

**Herramienta** Codex

#### Problema y decisión

El conteo de inmobiliarias abarcaba todos los estados y el adaptador leía el total de un
nivel incorrecto de la respuesta. Se toma el total del conjunto completo devuelto por el
servicio y se usa `estadoOperativo` en los consumidores. La interfaz aplica búsqueda y
filtros adicionales antes de paginar. La búsqueda aplicada se conserva al cambiar
de estado y la tabla vuelve a una página válida si el conjunto se achica.

La subida de archivos valida el lote antes de escribir el objeto. La FK sigue
protegiendo el registro si el lote se borra durante la subida. En ese caso se traduce
solo la FK del lote a `404` y se compensa el objeto escrito con el mecanismo vigente.

Se conserva el catálogo según la decisión D5 y el mapa canónico. Se retiran componentes
y funciones sin consumidores y el conteo descartado del listado de lotes. El endpoint
heredado de reservas por inmobiliaria conserva su contrato específico.

#### Validación

Codex contrastó el diagnóstico con el código vigente y reprodujo los defectos con
regresiones de servicio, interfaz y HTTP sobre PostgreSQL 17 descartable con almacenamiento
simulado. La revisión humana queda pendiente. Véase la [evidencia de #413](docs/qa/issue-413-correcciones-menores.md).

## Plantilla para entradas nuevas

Copiar el bloque siguiente y completar. No inventar decisiones sin evidencia.

```markdown
### AI-XXX — Título breve

**Fecha:** YYYY-MM-DD
**Área:**
**Herramientas:**

#### Problema

#### Prompt / intención

#### Propuesta generada por IA

#### Validación humana

#### Decisión adoptada

#### Evidencia / archivos relacionados
```

### AI-067 — Vencimientos con el día de Buenos Aires y monto de la venta en la moneda de su plan (#348, #355)

> **Reemplazada en parte por AI-071 (#430).** El plan ya no hereda obligatoriamente la moneda de la venta: tiene moneda propia, elegida en el alta, y la causa M3 `MONEDA_PLAN_NO_COINCIDE_CON_VENTA` se reemplaza por `MONEDA_PLANES_DISTINTAS`. Sigue vigente el resto de esta entrada: vencimientos, `Venta.moneda` y `Reserva.moneda` como monedas pactadas, rectificaciones y migración. Se conserva tal como se registró.

**Fecha:** 2026-12-14
**Área:** Backend / Pagos, reportes y ventas; Frontend / Pagos y ventas
**Herramientas:** Claude Code (Cursor)

#### Problema

- **#348.** `estaCuotaVencida` (`pagoState.rules.ts`) comparaba días con `setHours(0, 0, 0, 0)`, es decir, con la zona del proceso. Cloud Run corre en UTC: entre las 21:00 y las 24:00 de Argentina una cuota que vence hoy aparecía vencida en pagos (marca, contador del resumen) y el recargo por mora se aceptaba, mientras el reporte de cuotas vencidas (CCLF-55, AI-025) la dejaba afuera. Además, con el proceso en hora de Argentina, una cuota guardada a las 00:00Z (API con "YYYY-MM-DD") aparecía vencida durante todo su propio día. La pantalla de pagos mostraba ese vencimiento con `toLocaleDateString`, que en Argentina lo corre al día anterior.
- **#355.** La ficha de la venta mostraba el monto en USD fijo y sin centavos, el listado en ARS fijo y sin centavos, y la edición con el rótulo "USD" fijo. El reporte de ventas y la pantalla de pagos usan la moneda del plan. La API de ventas solo informaba el id del plan vigente, sin su moneda.

Reproducido antes de corregir:

| Caso | Antes | Después |
|---|---|---|
| Vence 14/12 (00:00Z o 12:00Z), proceso en UTC, 14/12 21:30 y 23:30 de Argentina | vencida en pagos, no en el reporte; recargo aceptado | no vencida en los dos; recargo 409 |
| Vence 14/12 00:00Z, proceso en hora de Argentina, 14/12 20:30 | vencida | no vencida |
| 15/12 00:30 de Argentina | vencida | vencida (sin cambio) |
| Ficha de una venta con plan en ARS de 18.000 | US$ 18.000 | $ 18.000,00 |
| Listado de una venta con plan en USD de 18.000 | $ 18.000 | US$ 18.000,00 |
| Monto 18.000,50 en ficha o listado | 18.001 | 18.000,50 |
| Edición de una venta con plan en ARS | rótulo USD | rótulo ARS |
| Vencimiento 14/12 00:00Z en pantalla de pagos (navegador en Argentina) | 13/12/2026 | 14/12/2026 |

Integración con services reales (`pagos.vencimiento.int.test.ts`, proceso en UTC): con la regla anterior fallaban sus 3 tests; `ventas.moneda.int.test.ts` fallaba 3 de 3 con el `include` anterior.

#### Prompt / intención

D3.3: resolver #348 y #355 con cambios localizados, sin auditoría general, sin migraciones ni campo de moneda en `Venta`, sin conversiones ni cotizaciones, sin repetir ni modificar la política monetaria de #401 (PR aparte, no mergeado al empezar) y sin activar T-10. Presentar como pendiente toda ambigüedad funcional sobre monedas. Sin commits ni PR.

#### Propuesta generada por IA

- **Fechas.** Distinguir instantes reales ("ahora", `createdAt`, `fechaPago`) de fechas calendario guardadas como instante (`fechaVencimiento`). Nuevo módulo puro `domain/fechaNegocio/fechaNegocio.rules.ts` con `ZONA_NEGOCIO`, `diaNegocio(instante)` (día de Buenos Aires con `Intl` y zona explícita) y `diaCalendario(fecha)` (parte de fecha en UTC, la convención de AI-025 y de `pago.validation`). `estaCuotaVencida` compara `diaCalendario(vencimiento) < diaNegocio(ahora)` y conserva la condición de saldo. El reporte toma `fechaCorte`, `diaNegocio`, `diaVencimiento` y `ZONA_NEGOCIO` del mismo módulo, sin cambiar sus exports. Los llamadores (contexto de pagos, registro de pago, recargo, contexto de reemplazo) no cambian. Sin desplazamiento fijo de tres horas en la regla, sin tocar `TZ` global ni agregar dependencias. En el frontend, `fmtFechaVencimiento` (`lib/fechas.js`) muestra el día guardado en las tres pantallas de pagos que muestran vencimientos.
- **Monedas.** La fuente autoritativa es `PlanPago.moneda` del plan vigente: `Venta` no tiene moneda, el plan debe cubrir el monto sin conversión, el reemplazo rechaza otra moneda y la corrección de monto la copia. Ningún camino deja planes en CANCELADO, así que el plan vigente y el último plan coinciden fuera de las financiaciones que requieren revisión. Exponer `moneda` en `planPagos` (solo vigentes) de la respuesta de ventas, documentarlo en la OpenAPI y agregar `monedaDeVenta` en el frontend: devuelve la moneda si todos los planes vigentes la comparten y null en otro caso (sin plan, o varios vigentes de monedas distintas). Ficha y listado con `fmtMonto` (formato de pagos, dos decimales); la edición rotula la moneda del plan.

#### Validación humana

- El alcance, la regla de vencimiento y las pruebas exigidas (14/12 a las 20:30, 21:30, 23:30 y 15/12 a las 00:30, proceso en UTC, cambio de mes y de año, pagos frente al reporte, recargos, cuotas pagas y parciales, PostgreSQL 17) los fijó la persona responsable en la consigna de D3.3.
- La persona fijó que la moneda del plan se usa cuando está determinada y que las decisiones de la sección siguiente requieren su aprobación antes de cambiar reglas.
- La revisión cruzada queda a cargo del PR.

#### Decisión adoptada

- **Regla de vencimiento (aprobada en la consigna):** una cuota con saldo está vencida cuando su fecha calendario de vencimiento es anterior al día actual de Buenos Aires; la que vence hoy no está vencida durante ese día. Una sola implementación para pagos, recargos y reporte. Registrada en RN-008.
- **Moneda determinada:** ficha, listado y edición de la venta muestran la moneda del plan vigente, sin conversión, con dos decimales. Con varios planes vigentes de monedas distintas no se elige una: el importe va sin símbolo (y sin rótulo en la edición).
- **Venta sin plan, sin cambio de regla:** alta, ficha y edición siguen en USD (convención de AI-020, `MONEDA_VENTA_SIN_PLAN`, también la del reporte de ventas); la pantalla de pagos sigue sin moneda ("se define al crear el plan"). El listado, que la mostraba en ARS sin respaldo en ninguna regla, ahora muestra el importe sin símbolo para no afirmar una moneda.
- **Pendientes para aprobación (sin cambios en esta entrega):**
  1. *Moneda de una venta sin plan.* Hoy: USD en alta, ficha, edición y reporte; sin moneda en pagos y listado. Alternativas: (a) USD hasta que exista el plan, en todas las pantallas; (b) "a definir" en todas y que el reporte las informe aparte; (c) elegir la moneda en el alta, lo que requiere persistirla en `Venta` (migración). Recomendación: (a) a corto plazo, porque coincide con el alta y el reporte, y (c) si el Club opera ventas en pesos desde el inicio.
  2. *Elegir ARS después de un alta rotulada en USD.* El plan puede crearse en ARS sobre un monto cargado como USD, y el número no se convierte (US$ 18.000 pasa a ser $ 18.000). Alternativas: advertirlo al crear el plan; exigir que coincida con la moneda del alta (requiere persistirla); dejarlo como está. Recomendación: advertencia en el alta del plan, sin bloquear.
  3. *Moneda de la reserva y de la seña.* `Reserva.sena`, las ofertas y `Lote.precio` no tienen moneda; el plan inicial resta la seña del monto sin conversión, así que hoy se asume la moneda del plan. Recomendación: confirmar que la seña se pacta en la moneda de la operación.
  4. *Precio del lote y moneda de la financiación.* El precio de lista se muestra en USD por convención del frontend (AI-024; `Lote.precio` no tiene moneda) y la venta desde la reserva hereda la oferta como monto; no hay regla que relacione ese precio con un plan en ARS. Recomendación: documentar que el precio de lista es en USD y que una venta en ARS se pacta aparte.
  5. *Filtro de monto del listado.* Compara importes de distintas monedas como un solo número y su rótulo dice USD. Alternativas: filtrar también por moneda; rotularlo sin moneda; quitar el rango. Recomendación: agregar el filtro por moneda junto al rango.
  6. *Persistir la moneda en `Venta`.* Solo hace falta si se adopta 1(c) o 2 con bloqueo; requiere migración y backfill desde el plan.
- **Fuera de alcance, informado:** las reservas vencen con `fechaFinReserva <= ahora` y el frontend guarda el fin a las 12:00Z (09:00 de Argentina del último día); las prioridades lo guardan a las 23:59:59Z (20:59 de Argentina); la promoción no tiene decidido si su día de fin se incluye (R-06). Son instantes, no fechas calendario, y sus reglas de expiración no cambian sin aprobación.

#### Evidencia / archivos relacionados

Verificado:

- Backend (Node 22.23.4): `npm run typecheck` OK; `TZ=UTC npx jest --runInBand` 128 suites y 4558 tests OK; suites afectadas también con la zona de la máquina (America/Buenos_Aires), 24 suites y 638 tests OK; `npm run build` OK.
- Integración contra PostgreSQL 17.12 descartable (`db-test`, migraciones existentes aplicadas a la base vacía, sin migraciones nuevas): `TZ=UTC npm run test:integration` 20 suites y 368 tests OK, con `pagos.vencimiento` y `ventas.moneda` nuevos.
- Frontend: `vitest run` 26 archivos y 215 tests OK, incluidos los dos archivos nuevos (23 tests); `npm run lint:baseline` sin errores nuevos (111 frente a 112 del baseline, que no se poda en esta entrega); `npm run build` OK.
- Pruebas nuevas: `pagoState.rules.test.ts` (cada caso con el proceso en UTC, Buenos Aires, Tokio y Los Ángeles), `fechaNegocio.rules.test.ts` (pagos y reporte deciden igual sobre una grilla de vencimientos e instantes), `fechas.vencimiento.test.js`, `VentaMoneda.test.jsx` (ficha, listado y edición en ARS, USD, sin plan, ambigua y con centavos).

No verificado:

- Recorrido manual en el navegador.

Integración con `main` (a652f0e: #435/AI-064 precisión monetaria, #438/AI-065 resumen de IA, #440 auditoría de infraestructura, #439 errores de ventas y UX): la rama avanzó por fast-forward desde 2f04ebb y esta entrega se reaplicó encima sin conflictos ni marcadores. No se toca la aritmética de importes, M3 (`CUOTAS_NO_COINCIDEN_CON_PLAN`), `mapNumeroDuplicado` ni el resumen de IA. Archivos compartidos: `pagoState.rules.ts` (las funciones de #435 quedan intactas; esta entrega agrega un import y cambia solo `estaCuotaVencida`), `pagoState.rules.test.ts` (casos nuevos al final), `venta.service.ts` (`moneda` en el `include` del plan vigente, junto a la traducción de P2002 de #439), `VentaPagosPage.jsx` (solo el formato del vencimiento), `documentacionApi.yaml` (schema `Venta`), `reglas-negocio.md` (bullets al final de RN-008) y este archivo. Después de integrar: `npm run typecheck` OK; 30 suites unitarias dirigidas (precisión, vencimientos, pagos, ventas y número duplicado, reportes, resumen de IA, OpenAPI) con 864 tests OK; 8 suites de integración en PostgreSQL 17 (precisión, vencimientos, monedas, M3, coherencia, concurrencia de pagos, reportes) con 96 tests OK; frontend, 21 archivos dirigidos y 147 tests OK, lint sin errores nuevos. Esta entrada es AI-067: AI-064 y AI-065 ya estaban en `main`, y AI-066 lo usa el PR #441 (correcciones menores de #413), abierto al cerrar esta entrega.

Archivos:

- `Backend/src/domain/fechaNegocio/fechaNegocio.rules.ts` (nuevo)
- `Backend/src/domain/pagoState/pagoState.rules.ts`
- `Backend/src/services/reporte.service.ts`
- `Backend/src/services/venta.service.ts`
- `Backend/documents/documentacionApi.yaml`
- `Backend/tests/unit/domain/pagoState.rules.test.ts`, `Backend/tests/unit/domain/fechaNegocio.rules.test.ts`
- `Backend/tests/integration/pagos.vencimiento.int.test.ts`, `Backend/tests/integration/ventas.moneda.int.test.ts`
- `frontend/src/lib/fechas.js`, `frontend/src/lib/fechas.vencimiento.test.js`
- `frontend/src/pages/VentaPagosPage.jsx`, `frontend/src/components/Pagos/PagoRegistrarCard.jsx`, `frontend/src/components/Pagos/RecargoAplicarCard.jsx`
- `frontend/src/utils/ventaState.js`
- `frontend/src/components/Cards/Ventas/VentaVerCard.jsx`, `VentaEditarCard.jsx`, `VentaMoneda.test.jsx`
- `frontend/src/components/Table/TablaVentas/utils/formatters.jsx`, `presets/ventas.table.jsx`
- `docs/domain/reglas-negocio.md` (RN-008)
- Issues #348 y #355 · CCLF-37 (V4), CCLF-54 (AI-020), CCLF-55 (AI-025)

#### Fase B — Modelo comercial de monedas (aprobado)

Integrado sobre `a652f0e` (fase A aprobada). Las decisiones funcionales B1 a B8 las aprobó la persona responsable; esta fase resuelve los pendientes 1 a 6 de arriba.

**Modelo.**

- `Reserva.moneda` y `Venta.moneda` (enum `Moneda` existente, `NOT NULL DEFAULT 'USD'`). `Venta.moneda` es la fuente autoritativa: el reporte de ventas, el resumen de IA, la ficha, el listado y la edición la leen; `MONEDA_VENTA_SIN_PLAN` se elimina. Lotes y promociones siguen en USD.
- Reserva: oferta inicial, contraofertas y seña en su moneda. Venta directa: ARS o USD, USD por defecto. Venta desde la reserva: hereda su moneda (otra moneda es 400), y el consumo de la reserva se condiciona también a la moneda y a las ofertas leídas.
- Plan: hereda `Venta.moneda`. `moneda` deja de ser obligatoria en el alta del plan; si llega distinta, 409. Reemplazo y corrección de monto ya copiaban la moneda del plan, que ahora coincide con la venta.
- M3: `evaluarBaseFinanciacion` y `assertFinanciacionSinRevision` reciben la moneda de la venta (que `bloquearVenta` ya devuelve) y agregan la causa `MONEDA_PLAN_NO_COINCIDE_CON_VENTA`. Bloquea pagos y recargos igual que las demás causas.

**Rectificaciones (antes de compromisos).**

- Venta: solo directa, sin ningún plan y sin BOLETO ni ESCRITURA operativos. Moneda y monto van juntos (sin monto, 400). Con reserva, plan o documento, 409 con el motivo. Bajo `bloquearVenta`, el mismo lock del alta del plan y de `saveFileMetadata` para documentos contractuales.
- Reserva: sin seña, sin venta, no eliminada y con una sola `OfertaReserva`. Moneda y oferta nueva van juntas; actualiza `ofertaInicial`, `ofertaActual` y el registro "Oferta Inicial". Bajo el lock del lote (`bloquearLote`), el mismo de la venta que la consume. La moneda reenviada sin cambio funciona como moneda esperada: si otra rectificación la cambió entretanto, 409.
- **Regla conservadora a confirmar:** una reserva con contraofertas (más de una oferta registrada) no se rectifica, aunque no tenga seña. Las decisiones aprobadas no dicen qué hacer con la historia de negociación en la moneda anterior, y reescribirla reinterpretaría importes. Alternativa si el Club lo pide: permitirla y dejar la historia como está.

**Migración `20261214120000_moneda_reserva_venta`.**

Es aditiva y determinista:

1. Si alguna venta tiene planes en más de una moneda, se detiene con `RAISE EXCEPTION` y lista sus ids, antes de cualquier cambio. No elige una moneda.
2. Agrega las columnas con USD por defecto.
3. `Venta.moneda` toma la moneda de sus planes (única, por el paso 1).
4. `Reserva.moneda` toma la de la venta que la consumió.
5. Las ventas sin plan y las reservas libres quedan en USD, la convención vigente desde AI-020.

No modifica importes ni borra registros.

**Despliegue y vuelta atrás.** La versión anterior del backend es compatible con el esquema, pero no con las reglas:

- *Compatibilidad estructural.* El backend anterior arranca y opera sobre el esquema nuevo: ignora las dos columnas, que tienen valor por defecto, y sus altas quedan en USD.
- *Sin compatibilidad funcional.* El backend anterior no aplica las reglas monetarias. Crea planes en cualquier moneda sin heredar la de la venta, no protege la moneda de reservas y ventas, y muestra o informa en USD algunas ventas en ARS sin plan. Un plan creado así en otra moneda queda en revisión M3 (`MONEDA_PLAN_NO_COINCIDE_CON_VENTA`) cuando vuelve el backend nuevo. No se corrige solo.
- *Las columnas no se eliminan.* `Reserva.moneda` y `Venta.moneda` guardan la moneda pactada de cada operación, que no se reconstruye desde otros datos (una venta ARS sin plan, por ejemplo). Quitarlas o revertir el backfill pierde información económica.
- *Ante un rollback de la aplicación:*
  - conservar el esquema y el historial;
  - restringir operativamente las escrituras que el backend anterior haría incompatibles: altas de planes, correcciones y refinanciaciones de ventas en ARS, y cambios de moneda;
  - preferir una corrección hacia adelante.

No se agregan mecanismos de rollback ni cambios de infraestructura. El procedimiento general de rollback de la aplicación sigue siendo el de `docs/cloud/g5/recuperacion.md`.

**Frontend.**

- Reserva y venta directa: selector de moneda junto al importe. Cambiar de moneda vacía el importe para pedirlo de nuevo.
- Moneda heredada (venta desde reserva, venta con plan, plan nuevo): de solo lectura.
- Importes con dos decimales.
- Filtro de ventas por moneda. El rango de monto se aplica sobre una sola moneda: la elegida, o USD si se eligen varias o ninguna.

**Reportes e IA.** Agregados por `Venta.moneda`: USD en `ventas` y cada otra moneda en `ventasOtrasMonedas`, con la instrucción de informarlas por separado y no sumar entre monedas. La oración determinista del inventario (#438) y el contrato público del resumen no cambian.

**Seeds.** Staging: R09 (reserva ARS sin seña), V16 (venta ARS con plan de 12 cuotas en ARS) y V18 (venta ARS sin plan). `verify.ts` comprueba que la reserva consumida y los planes coincidan con la moneda de la venta. QA: moneda explícita, USD.

**Pendiente con el Club.** No hay regla para pagos ni señas recibidos físicamente en otra moneda que la pactada (por ejemplo, una seña en pesos de una reserva en dólares). Hoy se registran en la moneda pactada, sin conversión ni cotización. Si el Club los necesita, hace falta una decisión sobre cotización y registro (fuera de alcance: sin conversiones, cotizaciones ni pagos multimoneda).

**Verificado (fase B).**

- Backend: `tsc` (src y tests) OK; `TZ=UTC npx jest` 130 suites y 4634 tests OK; `npm run build` OK; `prisma migrate diff` contra la base migrada, vacío.
- Integración PostgreSQL 17 (`TZ=UTC`): 22 suites y 415 tests OK. Incluye la nueva `monedas.modelo.int.test.ts` (22 tests: herencia, rectificaciones y rechazos, los 3 pares de concurrencia en ambos órdenes, M3, reporte, backfill y aborto de la migración ante una contradicción).
- Frontend: `vitest run` 34 archivos y 262 tests OK; `npm run lint:baseline` sin errores nuevos; `npm run build` OK.
- No verificado: recorrido manual en el navegador, migración sobre una copia de staging, Vertex AI real (solo mocks).

### AI-068 — Partida inmobiliaria del lote: campo propio, separado del número de partido (#429)

**Fecha:** 2026-12-14
**Área:** Backend / Lotes, Reportes / Prisma; Frontend / Lotes; OpenAPI
**Herramientas:** Claude Code (Opus 5.5)

#### Problema

`Lote.numPartido` (`Int @default(62)`) es el número de **partido** (PDO), pero el frontend lo rotulaba como partida en el alta, el editor, la ficha y la tabla: todos los lotes mostraban "62" como partida. La partida inmobiliaria de ARBA no tenía dónde guardarse. La decisión D1 de la migración de datos (CCLF-MIG-001, #315) la escribía en la descripción como "Partida ARBA <número>", lo que impedía buscarla o mostrarla como dato propio.

#### Prompt / intención

Implementar #429 siguiendo los patrones existentes: campo `partida` opcional y sin default, sin tocar `numPartido`; validación, alta, edición, búsqueda y reporte; rótulos corregidos en el frontend; OpenAPI y tests. Sin commits y sin escribir en la base compartida. En una segunda vuelta se pidió que "N° de Partido" arranque en 62 en el alta, editable en ese momento o después. Al revisar esta entrada, la responsable pidió que no se repita la combinación de partido y partida.

#### Propuesta generada por IA

- **Modelo:** `Lote.partida String?`. Migración `20261214130000_agregar_partida_a_lote`: agrega una columna `TEXT` nullable, sin datos que migrar, y el índice único `(numPartido, partida)`.
- **Validación:** texto recortado, hasta 30 caracteres, solo dígitos, guion y barra (`^[\d/-]*$`). Vacío o `null` se guardan como `null`, para poder borrarla. Un número JSON se rechaza (400): ya perdió los ceros a la izquierda.
- **Unicidad:** `@@unique([numPartido, partida])`. El choque, al crear o al editar cualquiera de los dos datos, responde 409 con "Ya existe otro lote con esa partida en el mismo partido.", y el formulario lo muestra en el campo de la partida.
- **Búsqueda:** `GET /lotes?partida=` por texto contenido (vacío: 400), combinable con los demás filtros. La búsqueda de texto del tablero y la del mapa, que corren en el frontend, también la incluyen.
- **Reporte de inventario:** `partida` en cada fila del JSON y columna "N.º de partida" en el Excel, como texto y vacía si no se cargó. La tabla en pantalla no cambia.
- **Frontend:** `numPartido` pasa a "N° de Partido" y la partida es un campo opcional aparte en el alta, el editor y la ficha. `getNumPartida` devuelve la partida (vacía si no hay), nunca el partido. El editor envía la partida solo si cambió, y solo en ese caso la valida: una ya guardada con otro formato no impide editar el resto del lote.
- **Default de partido:** el alta precarga 62, el mismo default del backend. El `.default(62)` del schema del formulario nunca se aplicaba, porque el campo arrancaba vacío, y el usuario tenía que tipearlo.

#### Validación humana

La responsable del issue confirmó dos puntos: que las inmobiliarias vean la partida y que "N° de Partido" arranque en 62 y sea editable. Además corrigió la propuesta inicial de la IA, que no verificaba unicidad: la regla es sobre el par partido + partida, no sobre la partida sola.

#### Decisión adoptada

- **Texto y no entero:** conserva ceros a la izquierda, guiones y barras.
- **Máximo de 30 caracteres:** una partida con partido y dígito verificador (`062-012345-6`) ocupa unos 12; 30 deja margen para otras formas de escribirla sin admitir texto libre. Es una regla de validación: la columna no tiene límite.
- **Única dentro del partido:** 62/234567 y 55/234567 pueden coexistir; dos lotes 62/234567, no. La garantiza la base, también ante dos altas simultáneas. Los lotes sin partida no chocan entre sí.
- **Se compara el texto exacto:** `0234567`, `234567` y `23-4567` cuentan como partidas distintas. No se normaliza ni se exige un formato: el issue pide validar solo largo y caracteres.
- **Permisos:** la ven todos los roles que ven el lote, incluida INMOBILIARIA. La editan ADMINISTRADOR y GESTOR; TECNICO recibe 403, igual que con los demás campos fuera de subestado y superficie.

Alternativas descartadas: reutilizar o renombrar `numPartido` (es un dato distinto y obligatorio), hacer única la partida sola (rechazaría partidas válidas de otro partido) y dejar la partida en la descripción (D1).

Pendiente: el repositorio no tiene script ni plantilla de carga de lotes. D1 de CCLF-MIG-001 tiene que actualizarse para que la carga escriba en `partida` y no en la descripción.

#### Evidencia / archivos relacionados

- Backend: `prisma/schema.prisma`, `prisma/migrations/20261214130000_agregar_partida_a_lote/`, `src/validations/lote.validation.ts`, `src/services/lote.service.ts`, `src/services/reporte.service.ts`, `src/services/reporte.excel.ts`, `src/types/interfacesCCLF.d.ts`, `documents/documentacionApi.yaml`.
- Frontend: `Cards/Lotes/` (`LoteCrearCard`, `LoteEditarCard`, `LoteVerCard`, `lotePayload.js`), `Table/TablaLotes/utils/getters.js`, `lib/api/lotes.js`, `lib/validations/loteCreate.schema.js`, `utils/applyLoteFilters.js`, `utils/search/fields/loteSearchFields.js`.
- Tests nuevos: `Backend/tests/integration/lotes.partida.int.test.ts` y `frontend/src/components/Cards/Lotes/partida.lotes.test.jsx`. Actualizados: validación, service, rutas, reporte de inventario, contrato OpenAPI y `lotePayload.test.js`.
- `docs/architecture/backend.md` (filtros de `GET /lotes`).
- Validación local, después de rebasar sobre `main` con #441 y #442:
  - backend: typecheck OK; 130 suites y 4681 tests unitarios, incluido el contrato OpenAPI;
  - integración (PostgreSQL 17 descartable, migraciones aplicadas desde cero): 24 suites y 427/427;
  - frontend: 37 archivos y 301/301, build OK, ESLint sin errores nuevos;
  - API levantada sobre una base QA descartable: login, edición de la partida y búsqueda por partida (antes de agregar la unicidad).


### AI-069 — Seguridad documental (#408, T-09, R-12, C-09)

#### Contexto

En `128c18ac` el validador de multipart considera MIME, extensión y tamaño por separado. La emisión de URLs concede 3600 segundos y calcula el vencimiento al volver del proveedor. La purga puede entrar directamente sobre un documento activo y su borrado del objeto antecede al borrado de la fila.

#### Decisiones y alcance de la revisión

- **D1.** Exigir la correspondencia MIME, extensión y firma inicial en subida y sustitución, con 20 MB como máximo. PDF exige `%PDF-` en el byte cero. JPEG acepta `.jpg` y `.jpeg`. WebP también valida el tamaño RIFF y el primer chunk identificador. La firma es una comprobación inicial. C-09 queda documentada con los riesgos de archivos malformados y contenido activo.
- **D2.** Vigencia de 300 s para BOLETO, ESCRITURA y OTRO, y de 900 s para PLANO e IMAGEN. Se preserva la transferencia directa y se pide otra firma bajo demanda. El visor usa el Blob que ya descargó. La política acota la exposición residual a la vigencia de las firmas ya emitidas, incluso tras la baja o el cierre de sesión. T-09 se satisface en su alcance documental. Las cabeceras generales y CSP siguen en #409.
- **D3.** Propuesta R-12 implementada para revisión. Purga solo de `ELIMINADO` por ADMINISTRADOR. Un operativo devuelve 409. Restauración y purga comparten el lock de fila. Restaurar un contractual mantiene el orden Venta → Archivo. Restaurar exige confirmar presencia del objeto. El reintento de purga admite una ausencia inequívoca del objeto.

D1 y D2 son decisiones técnicas adoptadas para esta implementación local. R-12 requiere aceptación formal. El control implementado para C-09 deja pendiente cualquier aceptación global del riesgo residual por el Club.

#### Alternativas y límites

Se evitó una dependencia de detección externa, la ampliación de vigencia para todos los documentos y la intermediación de los binarios en la API. El prechequeo de estado sin lock deja una carrera. Un lock en memoria no coordina instancias. La transacción local con comprobación de presencia cubre borrados confirmados y fallos de persistencia posteriores. Un borrado remoto de resultado indeterminado puede completarse después de una restauración y dejar la fila `OPERATIVO` sin objeto. Esta decisión de integridad debe evaluarse antes del go-live. Las alternativas pendientes son una intención durable de purga con reconciliación y la restauración hacia una clave de almacenamiento nueva. [Secuencia del fallo](docs/qa/issue-408-seguridad-documental.md#riesgo-residual-de-purga)

#### Evidencia

[Matriz de resolución, casos de concurrencia y resultados de validación](docs/qa/issue-408-seguridad-documental.md).
### AI-070 — D4.1: identidad, ciclo de vida y administración de usuarios (#402, #403)

**Fecha:** 2026-12-15
**Área:** Backend / Usuarios, Autenticación, Inmobiliarias / Prisma; OpenAPI
**Herramientas:** Claude Code (Opus 5.5)

#### Problema

Cada inmobiliaria admitía un solo usuario (`Inmobiliaria.userId`, única), esa asociación se editaba desde inmobiliarias sin validar el rol, los usuarios se borraban físicamente y nada impedía quedarse sin administradores. Es la primera etapa del rediseño de autenticación: JWT y bcrypt siguen hasta que existan las sesiones nuevas.

#### Prompt / intención

Implementar D4.1 con las decisiones ya aprobadas: varios usuarios por inmobiliaria, estados de cuenta, política de administración por rol, protección atómica del último administrador, auditoría mínima y migración que detecte inconsistencias sin corregirlas en silencio. Sin commits, sin bases remotas y sin adelantar etapas. Durante el trabajo se agregó una aclaración vinculante: la representación comercial es siempre de la inmobiliaria, nunca de la cuenta.

#### Propuesta generada por IA

- **Modelo:** `User.inmobiliariaId` como única fuente, `User.estado`, `User.activadoAt`, contraseña opcional y `AuditoriaUsuario`. Dos `CHECK` en la base garantizan la coherencia entre rol e inmobiliaria y entre estado y activación.
- **Último administrador:** un lock transaccional de PostgreSQL común a toda la administración de cuentas. Después de tomarlo se releen el rol del actor, el de la cuenta objetivo y los administradores restantes.
- **Migración:** se detiene antes de cambiar nada e informa los ids inconsistentes.
- **API:** `DELETE /usuarios/:id` se reemplaza por `PATCH /usuarios/:id/desactivar` y `/reactivar`. `/inmobiliarias` rechaza `userId`.

#### Validación humana

El responsable definió de antemano el modelo, los estados, la política de roles y el alcance, y aclaró que todas las cuentas de una inmobiliaria comparten permisos y registros. Los puntos que la IA resolvió por su cuenta (abajo) quedan para su revisión en el PR.

#### Decisión adoptada

Definido por el responsable: ver "Decisiones generales aprobadas" en `docs/architecture/identidad-y-acceso.md`.

Resuelto en la implementación:

- **`activadoAt` además del estado:** sin ese dato, una cuenta inactiva no permite saber si vuelve a `ACTIVO` o a pendiente.
- **`username` deja de ser único:** ninguna función lo usa como identificador.
- **Asignar una contraseña no activa una cuenta pendiente (`409`):** sería una activación sin su mecanismo.
- **Un GESTOR no edita su propia cuenta** desde la administración, porque es una cuenta `GESTOR`.
- **Al dejar de ser INMOBILIARIA, la cuenta se desvincula sola.** Para pasar a serlo hay que informar la inmobiliaria en la misma edición.
- **El cambio de contraseña no se audita:** no está entre los eventos pedidos.

Alternativas descartadas: contar administradores y después actualizar, o bloquear solo la fila del usuario (dos bajas cruzadas tocan filas distintas); transacciones `SERIALIZABLE` (obligan a reintentar); corregir en la migración los roles o asociaciones inconsistentes.

Pendiente: #402 y #403 siguen abiertos. Faltan la pantalla de Usuarios, los enlaces de activación y recuperación, las sesiones opacas y el comando para crear el primer administrador. Un token emitido antes de desactivar una cuenta vuelve a servir si se la reactiva antes de su vencimiento.

#### Evidencia / archivos relacionados

- Backend: `prisma/schema.prisma`, `prisma/migrations/20261215120000_identidad_usuarios/`, `src/services/usuario.service.ts`, `src/services/usuarioLock.ts`, `src/services/authIdentity.service.ts`, `src/services/auth.service.ts`, `src/routes/usuario.routes.ts`, `documents/documentacionApi.yaml`, seeds y `scripts/qa/api-permisos.qa.ts`.
- Documentación: `docs/architecture/identidad-y-acceso.md` (incluye despliegue y rollback) y RN-010. Migración declarada en `.github/cd/migraciones-aprobadas.txt`.
- Tests nuevos: `tests/integration/usuarios.administracion.int.test.ts` (reglas por HTTP, incluido el caso de dos cuentas de una inmobiliaria), `usuarios.concurrencia.int.test.ts` e `identidad.migracion.int.test.ts`.
- Validación local (PostgreSQL 17 descartable): 27 suites y 456/456 de integración; 130 suites unitarias, dos de ellas actualizadas al contrato nuevo y repetidas; typecheck, build y `prisma validate` OK; seeds base y QA ejecutados dos veces sin duplicados; dataset demo aplicado, verificado, replanificado sin cambios y limpiado; `qa:api` 38/38.

### AI-071 — D4.2A: sesiones opacas y Argon2id en el backend (#404, #406, #407)

**Fecha:** 2026-12-15
**Área:** Backend / Autenticación, Sesiones, Seguridad / Prisma; OpenAPI
**Herramientas:** Claude Code (Opus 5.5)

#### Problema

El JWT no se podía revocar: desactivar una cuenta y reactivarla antes del vencimiento hacía valer otra vez un token viejo, y cambiar la contraseña o cerrar sesión no invalidaba nada. El token vivía en `localStorage`, al alcance de cualquier script de la página. El límite de intentos del login usaba la IP del socket, que en Cloud Run es la del proxy: diez fallos de una persona bloqueaban a todo el Club.

#### Prompt / intención

Reemplazar JWT y bcrypt por sesiones opacas persistidas en PostgreSQL y Argon2id, con las decisiones de arquitectura ya aprobadas y sin compatibilidad permanente. Solo backend: React y Firebase Hosting quedan para D4.2B, en la misma rama. Sin Redis, MFA, correo ni recursos nuevos de GCP; sin commits, bases remotas ni despliegues.

#### Propuesta generada por IA

- **Sesión:** tabla `Sesion` con el SHA-256 de una credencial de 256 bits. Sin caché: cada request consulta PostgreSQL.
- **Carrera entre login y revocación:** Argon2id corre sin locks; después, una transacción corta bloquea y relee la cuenta y exige que nada de lo verificado haya cambiado.
- **CSRF:** `Origin` autorizado más una cabecera propia en todo request que modifica estado, sin segunda cookie.
- **Límites del login:** por cuenta, por origen confiable, general y de capacidad de Argon2id, en memoria.

#### Validación humana

El responsable definió de antemano el modelo de sesión, los plazos, la cookie, los parámetros de Argon2id, los eventos que revocan y el alcance. Los puntos que la IA resolvió por su cuenta (abajo) quedan para su revisión en el PR.

#### Decisión adoptada

Definido por el responsable: sesiones en PostgreSQL, cookie `__session`, 12 horas absolutas y 30 minutos de inactividad, Argon2id con 19 MiB, 2 iteraciones y 1 hilo, revocación transaccional y retención de 30 días.

Resuelto en la implementación:

- **Librería `argon2`:** Node 22, admitido en local, no trae Argon2 propio.
- **Iniciar sesión cierra la sesión anterior del mismo navegador,** que de otro modo quedaría abierta sin que nadie la pueda usar ni cerrar.
- **Dos operaciones Argon2id a la vez y diez en espera;** el resto recibe `429`.
- **Valores de los límites:** 10 fallos por cuenta y 50 por origen cada 15 minutos, 60 generales por minuto.
- **En Cloud Run no se aplica el límite por origen** hasta validar de dónde sale la IP del cliente detrás de Firebase Hosting.
- **El cambio de contraseña ahora se audita,** sin detalles. Cambia lo resuelto en AI-070.
- **Contraseñas de 6 a 128 caracteres,** de forma transitoria hasta acordar la política con el Club.

Alternativas descartadas: caché de sesiones en memoria (demora la revocación); retener el lock de la cuenta durante Argon2id (ocupa conexiones mientras se calcula); token CSRF en una segunda cookie (Firebase Hosting solo reenvía `__session`); volver a calcular el hash bcrypt al iniciar sesión (es la compatibilidad que se pidió evitar).

Riesgos aceptados: los contadores son por proceso; quien conozca un email puede bloquearle el login 15 minutos; la medición de Argon2id es local y no representa a Cloud Run.

El frontend anterior no funciona con este backend: se despliega junto con D4.2B (AI-072).

#### Evidencia / archivos relacionados

- Backend: `prisma/migrations/20261216120000_sesiones/`, `src/services/sesion.service.ts`, `password.service.ts`, `auth.service.ts` y `usuarioLock.ts`, `src/middlewares/auth.middleware.ts`, `csrf.middleware.ts` y `loginRateLimit.middleware.ts`, `src/utils/sessionCookie.ts` y `loginLimits.ts`, `documents/documentacionApi.yaml`.
- Documentación: `docs/architecture/identidad-y-acceso.md` (contrato para React, medición, despliegue y restablecimiento de credenciales).
- Tests nuevos: `tests/integration/sesiones.int.test.ts` y `sesiones.concurrencia.int.test.ts`; `tests/unit/security/csrf.test.ts`, `session.cookie.test.ts`, `login.limites.test.ts` y `auth.jwt-rechazado.test.ts`; `tests/unit/services/password.service.test.ts`.
- Validación local dirigida (PostgreSQL 17 descartable): 134 suites unitarias del backend y 4789/4789 tests; 88/88 de integración en sesiones, usuarios, identidad y archivos, con las suites de concurrencia repetidas tres veces; typecheck y build OK; seeds base y QA ejecutados dos veces; dataset demo aplicado y rotado sin cambiar ids; `qa:api` 38/38; imagen productiva con Node 24 calcula y verifica Argon2id. No se corrieron las suites del frontend, el resto de la integración ni pruebas contra staging.

### AI-072 — D4.2B: integración del frontend con las sesiones y API en el mismo origen (#404, #406, #407)

**Fecha:** 2026-12-15
**Área:** Frontend / Autenticación y transporte; Firebase Hosting, Docker Compose, CI/CD
**Herramientas:** Claude Code (Opus 5.5)

#### Problema

El backend de D4.2A identifica al usuario con una cookie del mismo origen. El frontend guardaba un JWT y el usuario en `localStorage`, llamaba a Cloud Run por su URL y cerraba la sesión solo en el navegador. Además, una respuesta atrasada de una cuenta podía llegar cuando ya había entrado otra.

#### Prompt / intención

Completar D4.2 en la misma rama para entregar un único PR: transporte, sesión, rutas, desarrollo local, Hosting, CI/CD, pruebas y documentación. Conservar la apariencia y la seguridad documental de #444, sin dependencias, servicios ni contratos nuevos, y sin desplegar.

#### Propuesta generada por IA

- **Sesión local como objeto:** cada cambio crea uno nuevo y cada solicitud compara el suyo al volver. No hay eventos globales ni contadores.
- **Identidad solo desde el backend:** nada en `localStorage`. La falla de red al comprobar la sesión es un estado propio, con reintento.
- **Remontar la aplicación al cambiar de cuenta,** en lugar de limpiar cada pantalla.
- **`BroadcastChannel`** con dos mensajes sin datos para coordinar pestañas.
- **Smoke del CD sin credenciales:** un logout sin cookie confirma el control CSRF y que el origen del sitio esté autorizado.

#### Validación humana

El responsable definió el contrato, los estados, el tratamiento de cada error, el mismo origen y los límites de alcance. Los puntos que la IA resolvió por su cuenta (abajo) quedan para su revisión en el PR.

#### Decisión adoptada

Resuelto en la implementación:

- **Señal de actividad:** con una interacción y más de 5 minutos sin solicitudes se envía un `HEAD /personas?limit=1`, una lectura que ya existía y admiten los cuatro roles. Evita un endpoint nuevo.
- **La URL de la API deja de configurarse.** Se quitaron `VITE_API_BASE_URL` y las variables relacionadas. `API_PROXY_TARGET` reemplaza a `VITE_PROXI_TARGET`, que no estaba documentada.
- **Puerto 5173 fijo en desarrollo:** es el origen que autoriza el backend.
- **Rewrite sin `pinTag`:** Hosting sigue a la revisión que tenga el tráfico, como ya hace el CD.

Alternativas descartadas: un latido periódico (mantendría viva la sesión de quien se fue); sincronizar por `localStorage` (deja rastros y no hace falta); reenviar una escritura después de volver a entrar (podría duplicar operaciones o ejecutarlas con otra cuenta).

Riesgos aceptados: si la sesión vence, se pierde lo escrito en un formulario; Hosting corta a los 60 segundos.

Pendiente: comprobar el rewrite, la cookie y los permisos del deployer en staging. Hasta entonces no se puede cerrar #407.

#### Evidencia / archivos relacionados

- Frontend: `src/lib/auth/session.js`, `api.js` y `activity.js`, `src/lib/http/http.js`, `src/app/providers/AuthProvider.jsx`, `src/app/routes/ProtectedRoute.jsx`, `src/components/EstadoSesion.jsx`, `vite.config.js`.
- Infraestructura: `firebase.json`, `docker-compose.yml`, `.github/workflows/frontend-ci.yml` y `staging-cd.yml`, `.github/scripts/cd/`.
- Documentación: `docs/architecture/identidad-y-acceso.md` (mismo origen, sesión en el navegador y transición en staging).
- Tests nuevos: `AuthProvider.test.jsx`, `http.test.js` y `activity.test.js`.
- Validación local: 41 archivos y 356/356 tests del frontend; preparación 9/9; baseline de ESLint sin errores nuevos; builds genérico y de Hosting, sin URL de backend en el bundle; backend con 134 suites unitarias y 4789/4789 tests, typecheck, build y `prisma validate`; integración completa sobre PostgreSQL 17, 30 suites y 511/511 tests; seeds base y QA, y `qa:api` 38/38; tests de los scripts del CD 76/76; imágenes de runtime y de migraciones construidas, con las migraciones aplicadas, el arranque en modo producción y la comprobación de sesión del smoke. Recorrido en Chrome con login real a través del proxy de Vite, 26/26 comprobaciones: ingreso, recarga, dos pestañas, 403, sesión cerrada desde el servidor, backend caído, logout fallido y documentos, con el almacenamiento simulado. No se hizo ninguna prueba en staging.

### AI-073 — D4.3A: activación y recuperación de cuentas con enlaces (#402, #405)

**Fecha:** 2026-12-15
**Área:** Backend / Identidad y acceso, Seguridad / Prisma; OpenAPI
**Herramientas:** Claude Code (Opus 5.5)

#### Problema

Una cuenta nueva solo se podía usar si quien la creaba le fijaba la contraseña, y la única forma de recuperar el acceso era que un administrador eligiera otra. En los dos casos el operador conocía la contraseña de otra persona. Una cuenta creada sin contraseña quedaba pendiente, sin forma de activarse.

#### Prompt / intención

Implementar el ciclo de vida de las credenciales en el backend: enlaces de un solo uso, activación, recuperación asistida, revocación, auditoría y limpieza, sobre la arquitectura de D4.1 y D4.2. Sin pantallas, correo, cambio de la propia contraseña ni alta del primer administrador.

#### Propuesta generada por IA

- **Un modelo, `EnlaceAcceso`,** con el hash de una credencial de 256 bits. El estado se deduce de las fechas.
- **Un índice único parcial** garantiza en la base un solo enlace abierto por cuenta y tipo.
- **Usar un enlace no toma el lock global de administración:** se ordena con el resto por la fila de la cuenta, con Argon2id fuera de la transacción.
- **Un único error público** para cualquier enlace que no sirve.

#### Validación humana

El responsable definió de antemano los dos flujos, los plazos, las causas de revocación, la matriz de permisos, los endpoints de referencia y el alcance. Los puntos que la IA resolvió por su cuenta (abajo) quedan para su revisión en el PR.

#### Decisión adoptada

Definido por el responsable: activación de 48 horas, recuperación de 30 minutos, uso único, ninguna sesión automática, cierre de todas las sesiones al recuperar y retención de 30 días.

Resuelto en la implementación:

- **Las contraseñas fijadas por la administración se retiran ahora, sin período de transición.** El frontend no las usaba y los seeds escriben directo en la base. La API rechaza `password` con `400` en vez de ignorarla.
- **La API devuelve el token, no una URL:** la arma el frontend, sin depender de `Host` ni de configuración nueva.
- **`AuditoriaUsuario.actorId` admite nulo** para lo que hace quien presenta un enlace. La alternativa era atribuirlo al operador o al titular, sin saber quién fue.
- **`PATCH /usuarios/:id/enlaces/revocar`,** para anular un enlace entregado a la persona equivocada sin generar otro.
- **Desactivar bloquea la cuenta antes de leer su estado,** para no auditar uno viejo si la activación se confirma a la vez.
- **Un administrador puede generar un enlace de recuperación para sí mismo,** hasta que exista el cambio de la propia contraseña.
- **El login deja de validar el mínimo de la política** y responde `401` a una contraseña corta. Así la política puede cambiar sin dejar afuera a nadie.
- **Límites propios para las rutas de enlaces,** separados de los del login.

Alternativas descartadas: una tabla por tipo de enlace (mismos datos y reglas); tomar el lock de administración al usar un enlace (haría esperar a la administración por solicitudes públicas); una consulta previa de validez (otra superficie pública que no hace falta).

Riesgos aceptados: los contadores son por proceso y un ataque sostenido puede demorar activaciones y recuperaciones, no el login; hasta que haya pantallas, los enlaces se operan por API; la entrega del enlace por un canal seguro depende del operador.

Pendiente: pantallas de Usuarios, activación y recuperación (D4.3B); cambio de la propia contraseña, Mi Cuenta y primer administrador (D4.3C). El número AI-073 está en uso en el PR #450.

#### Evidencia / archivos relacionados

- Backend: `prisma/migrations/20261217120000_enlaces_acceso/`, `src/services/enlaceAcceso.service.ts`, `usuario.service.ts` y `usuarioLock.ts`, `src/utils/credencial.ts`, `src/middlewares/enlaceRateLimit.middleware.ts`, `src/controllers/auth.controller.ts` y `usuario.controller.ts`, `documents/documentacionApi.yaml`.
- Documentación: `docs/architecture/identidad-y-acceso.md` (sección D4.3A) y RN-010.
- Tests nuevos: `tests/integration/enlaces.int.test.ts` y `enlaces.concurrencia.int.test.ts`; `tests/unit/security/enlaces.http.test.ts`.
- Validación local: typecheck, build y `prisma validate` sin errores; 4.835 pruebas unitarias y 575 de integración sobre PostgreSQL 17 descartable; pruebas de concurrencia repetidas tres veces; migración aplicada sobre una base con el esquema anterior y datos, sin diferencias con `schema.prisma`; `qa:api` 38/38; seeds base, QA y demo (con rotación y limpieza); recorrido HTTP con el backend compilado. Sin pruebas en staging.

### AI-074 — Prioridades, búsqueda remota de personas y permisos del mapa (#410)

- **Fecha:** 2026-12-15.
- **Alcance:** A2-004, A1-007 y A2-003 del diagnóstico integral v1.0. Rama local para revisión independiente.

#### Prompt / intención

Reducir solicitudes y volumen transferido en flujos ordinarios, preservar restricciones comerciales y separar las capacidades de creación y lectura en el mapa.

#### Propuesta generada por IA

- Tomar la prioridad del lote de la proyección ya disponible. Para refrescar una operación, consultar el detalle del lote afectado con la misma proyección.
- Compartir un único buscador remoto entre propietarios, copropietarios, inquilinos, clientes y compradores. Usar 300 ms, dos caracteres significativos y diez resultados. Conservar las selecciones con los datos del formulario o de la asociación existente.
- Limitar la búsqueda del lado servidor, dentro de las vistas autorizadas, y conservar el filtro local de la pantalla de administración de personas. Usar coincidencias por términos con normalización Unicode de PostgreSQL 17.
- Mostrar y consultar una operación del mapa con la capacidad correspondiente. Reusar la reserva autorizada al pasar al detalle del lote y mantener el descarte de respuestas tardías y la firma de las imágenes.

#### Validación humana

El responsable fijó alcance, parámetros iniciales, invariantes y criterios. La revisión independiente de la implementación y la aceptación permanecen pendientes.

#### Decisión adoptada

La ausencia de la colección de prioridad es un dato desconocido y la acción de alta queda deshabilitada. Los operadores conservan las selecciones al cambiar el término de búsqueda. La selección múltiple excluye personas ya elegidas dentro del límite recibido. El endpoint conserva el contrato de filtros, límites y conteo, y la UI continúa delegando las mutaciones y el ownership a la API. Para INMOBILIARIA y TÉCNICO, el mapa mantiene visible el estado comercial del lote vendido que el servidor entrega.

#### Evidencia / archivos relacionados

- Proyección compartida en el servicio de lotes y búsqueda por términos en el servicio de personas.
- Selectores de personas, tabla de lotes, panel del mapa y pruebas de regresión.
- Contrato OpenAPI e informe de QA en [issue-410-rendimiento-ux.md](docs/qa/issue-410-rendimiento-ux.md).

Tras el merge de #449, el descarte en el selector y el mapa reutiliza la identidad efectiva de D4.2 y cubre la lectura del cuerpo de la respuesta. El reingreso con la misma cuenta, las respuestas 401 y 403 tardías y la renovación de la firma del mapa se verifican en las pruebas de frontend. Los parámetros y el alcance de la búsqueda se conservan.

### AI-075 — Moneda propia del plan de pagos y moneda de la venta en el frontend (#430)

**Fecha:** 2026-12-16
**Área:** Backend / Pagos, ventas, reportes y resumen de IA; OpenAPI; Frontend / Ventas y pagos
**Herramientas:** Claude Code (Opus 5.5)

> Reemplaza en parte a AI-067: el plan deja de heredar obligatoriamente la moneda de la venta, y la causa M3 `MONEDA_PLAN_NO_COINCIDE_CON_VENTA` pasa a ser `MONEDA_PLANES_DISTINTAS`. El resto de AI-067 sigue vigente.

#### Problema

- **Moneda de la venta perdida en el frontend.** `fromApi` (`lib/api/ventas.js`) descartaba `Venta.moneda`, y `monedaDeVenta` caía en la moneda del plan. Una venta en ARS con plan en USD aparecía en USD en la edición, la ficha, el listado y los filtros. Además `apiUpdate` no enviaba la moneda.
- **El plan no podía tener otra moneda.** Por AI-067 el alta del plan en otra moneda que la venta daba 409, y un plan así quedaba en revisión M3. El Club pacta ventas en una moneda y financia en otra (por ejemplo, venta en USD y cuotas en pesos).
- **Rótulos recortados** ("...") en el modal "Crear plan de pago".

#### Prompt / intención

Resolver #430 según la consigna de la persona responsable, que prevalece sobre la issue:

- el plan tiene moneda propia, elegida en el alta y por defecto la de la venta;
- el total se controla contra monto − seña solo con la misma moneda;
- todas las versiones comparten la moneda;
- la corrección de monto con el plan en otra moneda se rechaza con un mensaje fijo;
- pagos, recargos, cuotas y saldos están en la moneda del plan;
- no hay conversión.

Fuera de alcance: moneda de la seña distinta de la de la reserva, moneda del precio de lista, tipo de cambio, selector en el reporte de ventas y carga de las 17 ventas en pesos (#315). Sin commits ni PR.

#### Propuesta generada por IA

- **Backend:**
  - `createPlanPagoInicial` acepta `moneda` y, si falta, toma `Venta.moneda`. Con la misma moneda conserva las validaciones de seña y de total y la relectura de la seña bajo lock; con otra, no compara contra la venta.
  - Bajo el lock, si la moneda de la venta cambió desde la lectura previa, responde 409 (`MENSAJE_MONEDA_VENTA_CAMBIO`).
  - `evaluarBaseFinanciacion` comprueba primero que todas las versiones compartan la moneda (`MONEDA_PLANES_DISTINTAS`). Las comparaciones contra monto y seña (plan inicial y cadena de correcciones) se hacen solo con la misma moneda. Con otra moneda, una corrección de monto registrada es `CORRECCION_MONTO_INCONSISTENTE`. El saldo refinanciado y la suma de cuotas se comparan siempre.
  - `motivoNoCorregibleMonto` devuelve el 409 pedido cuando el plan está en otra moneda.
  - El contexto de pagos suma la seña a lo pagado solo si está en la moneda del plan; el saldo pendiente con otra moneda es el de las cuotas. La seña informa su moneda.
  - El resumen de IA aclara que las cuotas vencidas están en la moneda de los planes.
  - OpenAPI actualizada.
- **Frontend:**
  - `fromApi` mapea `moneda` (solo ARS o USD) y `reservaConsumo`, y `apiUpdate` envía la moneda.
  - `monedaDeVenta` lee solo `Venta.moneda`. Se agregan `monedaDelPlanVigente` y `planBloqueaMonto`.
  - `PlanCrearForm` tiene selector de moneda en el alta (de solo lectura en reemplazo y corrección) y el aviso de la consigna. Con otra moneda, el total es editable y el saldo a planificar muestra "No aplica (otra moneda)". Cambiar la moneda descarta el total y las cuotas cargados.
  - `VentaPagosPage` separa la moneda de la venta de la del plan y muestra el indicador "Venta en X · plan en Y".
  - `VentaVerCard` agrega la fila del plan con su moneda.
  - Los rótulos del modal pasan a dos líneas en lugar de recortarse (`.vp-plan-form-card`).

#### Validación humana

La persona responsable fijó las reglas, los mensajes y el alcance en la consigna de #430. Lo que la IA resolvió por su cuenta (abajo) queda para la revisión del PR.

#### Decisión adoptada

Aprobado en la consigna: las reglas de la sección anterior, registradas en RN-002 y RN-008.

Resuelto en la implementación, a confirmar en la revisión:

- **Monto de la venta con un plan en otra moneda.** La edición del monto (`PUT /ventas/:id`) no se bloquea si el plan vigente está en otra moneda, porque el plan no se armó sobre ese monto. Así el mensaje de la corrección ("corregí el monto de la venta y, si hace falta, reemplazá el plan") se puede cumplir. Alternativa: bloquearlo igual y ofrecer solo el reemplazo.
- **Resumen de pagos con monedas distintas.** Los importes se informan en la moneda del plan y la seña aparte, sin sumarla, con una nota en pantalla.
- **Cambio de moneda de la venta con un plan.** Ya lo impedía AI-067 (rectificación solo sin ningún plan). Se verificó con planes en las dos monedas, y el editor deja de ofrecer el selector si hay plan vigente.
- **Ficha de la venta.** Muestra la moneda del plan pero no su saldo: la respuesta de ventas no lo trae y repetir allí el cálculo de saldo de M3 duplicaría reglas.
- **Datos previos.** Un plan en otra moneda que antes quedaba en revisión por `MONEDA_PLAN_NO_COINCIDE_CON_VENTA` ahora es coherente si cumple las demás reglas. No hace falta migración: la causa no se guarda.

#### Evidencia / archivos relacionados

Verificado (local, Windows):

- **Backend.**
  - `npm run typecheck` OK.
  - `tsc` y la copia del cliente Prisma OK. En `npm run build`, `prisma generate` no pudo reemplazar el motor de consultas de Linux, que estaba bloqueado por el contenedor de desarrollo. El esquema no cambia en esta entrega.
  - `TZ=UTC npm test`: 4683 de 4750 tests OK. Los 67 restantes, en 7 suites de rutas ajenas al cambio, fallaron por exceder el timeout de 5 s, con los dos suites (backend y frontend) corriendo a la vez. Repetidos con más timeout o en serie, pasan las 7.
  - Contrato OpenAPI OK (3 suites).
- **Integración** contra PostgreSQL 17 descartable (`db-test`): `TZ=UTC npm run test:integration`, 29 suites y 488 tests OK. Incluye `planes.monedaPropia.int.test.ts` (13 tests).
- **Frontend.**
  - `vitest run`: 347 de 348 tests OK. El restante (`Inmobiliarias.test.jsx`) falló por timeout con la máquina cargada y pasa al repetirlo.
  - `npm run lint:baseline`: sin errores nuevos (93 frente a 96 del baseline).
  - `npm run test:preparation`: 9 de 9 OK.
  - `npm run build` OK.

No verificado: recorrido manual en el navegador, incluido el ancho de los rótulos a 1280 px (solo se verificó la clase en los tests).

Archivos:

- `Backend/src/services/pago.service.ts`, `pago.shared.ts`, `pagoCorreccionMonto.service.ts`, `venta.service.ts`, `reporte.service.ts` (comentario), `aiSummary.service.ts`, `validations/pago.validation.ts` (comentario)
- `Backend/documents/documentacionApi.yaml`
- `Backend/tests/integration/planes.monedaPropia.int.test.ts` (nuevo), `monedas.modelo.int.test.ts` (dos casos reescritos: la herencia obligatoria y la revisión por moneda ya no son la regla), `tests/unit/services/pago.service.test.ts`
- `frontend/src/lib/api/ventas.js`, `utils/ventaState.js`, `utils/applyVentaFilters.js`
- `frontend/src/components/Cards/Ventas/VentaEditarCard.jsx`, `VentaVerCard.jsx`, `Table/TablaVentas/utils/formatters.jsx` (comentario)
- `frontend/src/components/Pagos/PlanCrearForm.jsx`, `pages/VentaPagosPage.jsx`, `styles/venta-pagos.css`
- Tests de frontend: `lib/api/ventas.moneda.test.js`, `Cards/Ventas/VentaEditarCard.apiMoneda.test.jsx`, `Pagos/PlanCrearForm.moneda.test.jsx` y `pages/VentaPagosPage.moneda.test.jsx` (nuevos); `VentaMoneda.test.jsx` y `applyVentaFilters.moneda.test.js` (actualizados)
- `docs/domain/reglas-negocio.md` (RN-002, RN-008)
- Issue #430

### AI-076 — Infraestructura productiva con Terraform: identidades, WIF, PostgreSQL y observabilidad (T2–T11)

**Fecha:** 2026-12-17 (registro; trabajo entre noviembre y diciembre de 2026)
**Área:** Cloud / Infraestructura como código / Seguridad / Datos / Observabilidad
**Herramientas:** Claude Code (Opus 5.5)

#### Problema

El proyecto productivo `cclf-produccion` (`southamerica-east1`) debía construirse de forma reproducible y auditable, separado de staging, con mínimo privilegio, sin claves de cuentas de servicio y sin que la IA accediera a GCP, a credenciales ni a estados de Terraform. PostgreSQL necesitaba roles propios porque los usuarios creados por la API de Cloud SQL reciben `cloudsqlsuperuser`.

#### Prompt / intención

Bloques acotados definidos por el responsable (T2.3 a T11), cada uno con restricciones explícitas: no ejecutar `plan` ni `apply`, no usar `gcloud` ni Firebase CLI, no leer secretos ni estados, no usar `google-beta`, no habilitar Vertex AI, no modificar staging ni facturación, y validar solo con `terraform fmt`, `terraform validate`, `bash -n` y `git diff --check`.

#### Propuesta generada por IA

- **Terraform en dos raíces:** `bootstrap` (bucket de estado con backend GCS bajo su propio prefijo) y `environments/prod`, con `hashicorp/google ~> 8.12` fijado por lock file y validaciones que impiden usar el stack con otro proyecto o región.
- **Una identidad por proceso** (`web`, `migrate`, `expirations`, `scheduler`, `deployer`, `pg-bootstrap`), con permisos sobre cada recurso y no sobre el proyecto, salvo los que Google solo admite a nivel de proyecto (`roles/firebasehosting.admin`).
- **WIF** con condición por IDs numéricos de organización y repositorio, `main`, `production-cd.yml`, `workflow_dispatch` y environment; todos los campos mapeados, para que un token sin environment se rechace.
- **Secretos solo como contenedores** en Terraform; las versiones se cargan fuera y los consumidores fijan versión explícita.
- **Roles PostgreSQL** `federala_migrate` (dueño del esquema, con `CREATE` en la base solo durante el bootstrap) y `federala_app` (DML, sin DDL, `TRUNCATE`, `TRIGGER` ni acceso a `_prisma_migrations`), creados por un Cloud Run Job temporal con scripts SQL idempotentes y controles `verify-pre`/`verify-post`.
- **Cloud Run, Jobs y Scheduler** creados solo cuando existe un digest (`api_image`, `migrate_image`), con la imagen y el tráfico en `ignore_changes` para no competir con el CD; Scheduler creado pausado.
- **Firebase** incorporado por CLI, porque el provider estable no tiene sus recursos.
- **Monitoring** solo con métricas de sistema: canal email opcional, dashboard, alertas de Cloud SQL siempre y de API/Jobs/Scheduler condicionadas a que existan; uptime check preparado y desactivado.

#### Validación humana

El responsable definió proyecto, región, tier, límites de conexiones (50 / 30), instancias máximas, presupuesto (USD 55, fuera de Terraform), umbrales de alertas, la exclusión de `google-beta` y de Vertex AI, y aprobó o corrigió cada bloque en su revisión. Ejecutó en producción, con su propia identidad, cada `plan`/`apply` y la fase A de PostgreSQL (detalle en *Validaciones realizadas*). Incorporó Firebase con `projects:addfirebase` y confirmó el sitio `cclf-produccion`. Una revisión externa confirmó los identificadores de métricas contra el catálogo de GCP.

#### Decisión adoptada

- Terraform es la fuente de verdad de la infraestructura; los usuarios de PostgreSQL, las versiones de secretos, Firebase y el environment de GitHub quedan fuera y documentados.
- `db-g1-small` sin SLA, zonal, con backups y PITR en una sola región: riesgo aceptado por costo, pendiente de aceptación formal y de evaluación en T14 / #316 / #419.
- `JWT_SECRET` se quitó de la definición de la API en Terraform y se retiró el permiso de `federala-prod-web` sobre `jwt-secret` (I1.2); el secreto se conserva sin consumidores hasta su baja.
- Las alertas aplicadas se consideran **configuradas, no probadas**.

#### Validaciones realizadas

**Ejecución en producción (realizada por el responsable):**

- **T2:** bootstrap y estado remoto en GCS.
- **T3–T7:** red, identidades, Cloud SQL, bucket de documentos, contenedores de secretos, Artifact Registry y WIF.
- **T8, fase A de PostgreSQL:** exitosa, con cuatro ejecuciones correctas del Job temporal.
- **T8–T9:** APIs y permisos de Cloud Run y Cloud Scheduler. **No** se crearon la API, los Jobs definitivos ni el Scheduler: siguen condicionados a los digests.
- **T10:** Firebase Hosting (APIs, CORS del bucket) y el permiso IAM del deployer. El frontend no está publicado.
- **T11:** dashboard, canal email y las cuatro alertas de Cloud SQL. Las de API, Jobs, Scheduler y uptime no existen todavía.
- **I1.2:** retiro del permiso IAM de `federala-prod-web` sobre `jwt-secret`.

**Validación local (asistida por IA):**

- `terraform fmt -check` y `terraform validate` en cada bloque; `bash -n` y `git diff --check`.
- **Ensayo local de PostgreSQL con Docker, incompleto:** bootstrap repetido, `verify-pre`, `set-passwords` sin terminal, `check-logins` y migraciones de Prisma como `federala_migrate` sin `CREATE` en la base. Detectó un error en `verify-post-prisma.sql` (evaluación de privilegios de secuencia sobre tablas), que se corrigió. Una ejecución posterior terminó con error sin diagnóstico registrado; no consta un ensayo local completo aprobado. Es independiente de la fase A real, que sí fue exitosa.
- La IA no ejecutó `plan`, `apply`, `gcloud` ni Firebase CLI, salvo `--help`.

#### Pendientes

- **Fase B de PostgreSQL:** `bootstrap` y `verify-post` después de las primeras migraciones productivas.
- Crear la API, los Jobs definitivos y el Scheduler (pausado) con los primeros digests; con ellos, las alertas de API, Jobs y Scheduler.
- Probar notificaciones y alertas; activar el uptime check cuando la API exista.
- Aceptación formal de `db-g1-small`; RPO/RTO, backups fuera de la región y ensayo de restauración (T14, #316, #419).
- Baja de `jwt-secret`; rotación de credenciales según el README productivo.
- Revisar la cuenta de servicio predeterminada de Compute Engine y la red `default`.

#### Evidencia / archivos relacionados

- `infra/terraform/bootstrap/`, `infra/terraform/environments/prod/` (`*.tf`, `README.md`, `.terraform.lock.hcl`).
- `infra/postgres/` (`bootstrap.sql`, `verify-pre-prisma.sql`, `verify-post-prisma.sql`, `job-entrypoint.sh`, `ensayo-local.sh`, `README.md`).
- `firebase.production.json`.

### AI-077 — Consolidación del CD productivo: despliegue por digest, readiness, same-origin, environment exclusivo e Infra CI (T12, I1.2, I1.4)

**Fecha:** 2026-12-17 (registro)
**Área:** CI/CD / Seguridad / Supply chain / Cloud
**Herramientas:** Claude Code (Opus 5.5)

#### Problema

Producción necesitaba un CD propio, manual y auditable, que reutilizara los scripts de staging (AI-051) sin modificar su workflow, que se adaptara a las sesiones en el mismo origen incorporadas en `main` (AI-071, AI-072) y que no pudiera promover una API sin acceso a PostgreSQL. La revisión del PR #453 pidió además un environment exclusivo, CI automático de infraestructura y correcciones menores.

#### Prompt / intención

Implementar `production-cd.yml` y sus ajustes por etapas, con las restricciones de los bloques de infraestructura: sin ejecutar workflows, builds, Docker ni acceso a GCP; sin modificar staging ni código funcional; scripts compartidos compatibles con ambos entornos.

#### Propuesta generada por IA

- **Operaciones independientes** `publish`, `migrate`, `deploy` y `hosting`, con guard de origen, concurrencia única y `environment` en cada job con credenciales.
- **Despliegue por digest:** imágenes publicadas con tag inmutable (`<sha>` o `<sha>-<run_id>`); `deploy` exige que la imagen `api` y la última ejecución exitosa de `migrate` sean del mismo commit; revisión candidata sin tráfico, smoke, promoción, smoke y rollback automático solo del tráfico.
- **Readiness (#416) sin cambiar el backend:** el smoke envía una cookie `__session` aleatoria de formato válido; `validarSesion` la busca en PostgreSQL y se exige 401 `UNAUTHORIZED`. Un error de la base produce 500 y el smoke falla. No crea registros.
- **Hosting same-origin en producción:** `firebase.production.json` con el rewrite `/api` hacia `federala-prod-api` antes del fallback SPA; build sin URL de API; `FIREBASE_CONFIG` en el script compartido; checksums verificados antes de obtener credenciales; el mismo smoke contra la API antes de publicar y la verificación a través de Firebase después.
- **Despliegue parcial:** si falla la actualización del Job de vencimientos tras promover la API, el workflow queda fallido e informa el estado y la recuperación, sin revertir la API ni las migraciones.
- **Infra CI:** scripts (`bash -n` y tests con binarios falsos), Terraform (`init -backend=false -lockfile=readonly` y `validate`) y actionlint, con Terraform y actionlint fijados por versión y checksum.

#### Validación humana

El responsable decidió las operaciones y su orden, la resolución del merge con `main` combinando ambas ramas, el enfoque de readiness, el retiro de `JWT_SECRET`, el cambio del environment a `produccion-gcp` y su configuración manual (revisores obligatorios, *Prevent self-review*, solo `main`, sin bypass), y el alcance de Infra CI, a partir de la revisión del PR #453.

#### Decisión adoptada

- El environment productivo de GCP es `produccion-gcp`, separado de otras integraciones; la condición de WIF lo exige.
- El smoke compartido incluye la consulta a PostgreSQL también en staging.
- Hosting no se publica si la API no existe o no cumple el contrato de sesión; si falla después de publicar, la reversión es manual y está documentada.
- Ningún control se desactiva para obtener un CI verde.

#### Validaciones realizadas

**Ejecución en producción (realizada por el responsable):**

- **I1.4.1:** condición de WIF actualizada a `produccion-gcp`. `apply` con 0 recursos agregados, 1 modificado y 0 destruidos; el provider quedó `ACTIVE`.
- No se ejecutó ningún workflow productivo: la API no está desplegada y Hosting no está publicado.

**Validación local (asistida por IA):**

- `bash -n` de los scripts del CD, del test y de los bloques `run:` nuevos; `terraform fmt`/`validate`; `git diff --check`; JSON de `firebase.production.json`.
- Los comandos de Terraform de Infra CI se reprodujeron en copias locales de `bootstrap` y `prod` (`fmt -check`, `init -backend=false -lockfile=readonly`, `validate`): aprobados.
- `build-hosting.sh` se probó aislado con un `npm` falso: checksums verificables desde `OUT_DIR`, sin residuos en `frontend/`, rechazo de un bundle con `run.app` y de un `OUT_DIR` con un build previo.
- La suite `cd-scripts.test.sh` no se ejecutó después de estos cambios (falta `jq` en el entorno local) y actionlint no se ejecutó.

#### Pendientes

- Primera ejecución de Infra CI: suite completa de tests del CD con los casos nuevos y actionlint sobre todos los workflows, incluidos posibles hallazgos preexistentes.
- Primera ejecución productiva del CD (`publish`, `migrate`, `deploy`, `hosting`), con el smoke de readiness y la verificación de Hosting reales.
- Configuración del environment `produccion-gcp` en GitHub (revisores, *Prevent self-review*, solo `main`, sin bypass): no consta en este registro.
- Primer administrador (#403), bloqueante del Go-Live.
- Flag explícito para deshabilitar la IA; límite de login por origen en Cloud Run.
- Permisos de Hosting que pueda exigir la primera publicación (`serviceusage.*`), sin otorgarlos de forma preventiva.

#### Evidencia / archivos relacionados

- `.github/workflows/production-cd.yml`, `.github/workflows/infra-ci.yml`.
- `.github/scripts/cd/` (`lib.sh`, `smoke-backend.sh`, `build-hosting.sh`, `deploy-hosting.sh`, `verify-hosting.sh`, `check-release-match.sh`, `update-expirations.sh`, `report-partial-expirations.sh`) y `.github/scripts/tests/cd-scripts.test.sh`.
- `firebase.production.json`; `infra/terraform/environments/prod/README.md` (CD, Hosting, rollback, rotación, Infra CI).

### AI-078 — D4.3B: administración de Usuarios y pantallas de activación y recuperación (#402, #405)

**Fecha:** 2026-12-17
**Área:** Frontend / Usuarios, autenticación y pantallas públicas; Backend / proyección pública de usuarios; OpenAPI
**Herramientas:** Claude Code (Opus 5.5)

#### Problema

D4.3A dejó el ciclo de vida de las credenciales en el backend, pero los enlaces se generaban y usaban por API, desde la consola del navegador, y no había pantalla para administrar cuentas. Para mostrar que una cuenta tiene el acceso cortado por la baja de su inmobiliaria, la interfaz dependía del catálogo de inmobiliarias.

#### Prompt / intención

Convertir el prototipo visual aprobado de Usuarios en una funcionalidad real con los contratos existentes, retirar el prototipo e implementar `/activar` y `/recuperar` con la identidad visual del Login. Fuera de alcance: cambio de la propia contraseña, Mi Cuenta editable, primer administrador, correo y cambios de infraestructura.

#### Propuesta generada por IA

- **Adapter `lib/api/usuarios.js`** sobre `http()` de D4.2. Lee cada respuesta completa dentro de `withCurrentSession`, conserva status y mensaje del backend, y marca `sinRespuesta` cuando no hubo respuesta.
- **La credencial solo en el estado del diálogo** (`useEmisionEnlace`): se descarta al cerrar y al regenerar. No se aceptan respuestas tardías ni de otra sesión, ni doble emisión.
- **Pantallas públicas** sobre el marco del Login (`PantallaAcceso`, con el CSS que antes estaba dentro de `Login.jsx`) y un formulario de contraseña común. El fragmento se lee después de que `AuthProvider` termina de comprobar la sesión.
- **`AuthProvider.refresh()`** relee `/auth/me` después de cambiar la propia cuenta, sin pasar por "checking": un cambio de nombre no desmonta la pantalla y una sesión revocada lleva al login.
- **Backend:** `USUARIO_PUBLICO` incluye `inmobiliaria.estadoOperativo`.

#### Validación humana

El responsable aprobó el diseño en tres iteraciones del prototipo y definió el alcance, los contratos, los estados de las pantallas y el tratamiento de la credencial. Los puntos que la IA resolvió por su cuenta (abajo) quedan para su revisión en el PR.

#### Decisión adoptada

Definido por el responsable: módulo en `/usuarios`, diseño aprobado, credencial solo en memoria y en el fragmento, ningún inicio de sesión automático, recuperación asistida (sin autoservicio) y despliegue conjunto con D4.3C y D4.4.

Resuelto en la implementación:

- **La edición envía solo los campos que cambiaron,** para no pisar un cambio concurrente ni cerrar sesiones por reenviar email o rol sin cambios.
- **Sin respuesta al crear, no se ofrece reintentar el alta:** primero se revisa el listado.
- **Un `404` o `409` recarga el listado en segundo plano;** el resto de las operaciones reemplaza la fila con la respuesta.
- **Con otra sesión abierta en el navegador,** la pantalla pública no la cierra sola. Al terminar ofrece cerrarla e ir al login, para no entrar con otra identidad.
- **Un segundo enlace abierto en la misma pestaña** reemplaza al anterior: la ruta no cambia y la página no se vuelve a montar. Cada enlace abre un ciclo propio: se limpia el formulario y una respuesta tardía del anterior no modifica el actual. Abortar el pedido en el navegador no alcanza, porque el backend pudo haberlo ejecutado.
- **`useDialogoTeclado` mantiene el foco dentro del diálogo.** Solo actúa donde ya se usaba (Usuarios, y `EditarBase` y `EliminarBase` con `closeOnEscape`).
- **El CSS del Login pasó a un archivo y quedó bajo `.lf-login`,** para conservar su prioridad sobre Bootstrap.
- **`USERS_DELETE` queda documentado como heredado.** No se usa para decidir la desactivación.

Alternativas descartadas: un endpoint de usuarios por inmobiliaria (el listado administrativo no se pagina y ya está autorizado); guardar la credencial pública fuera del componente (sobreviviría a la página); prevalidar el enlace al abrirlo.

Correcciones de robustez previas al merge de #457, sin cambiar el diseño aprobado:

- **Activación y recuperación:** `apiUsarEnlace` solo acepta el `200` del contrato (`success: true` y `message`). Un 2xx ilegible no se muestra como éxito ni como fracaso: el enlace pudo haberse usado.
- **Alta:** un 2xx sin la cuenta creada es resultado incierto, igual que la falta de respuesta. No se genera el enlace ni se reintenta el `POST` hasta revisar el listado.
- **Edición concurrente:** la card conserva la referencia de la edición. Tras recargar el listado, los campos no tocados toman el valor nuevo; si ambos cambiaron el mismo campo, no se pisa en silencio y hay que revisar antes de reenviar. No hay versionado ni locks: el backend no ofrece concurrencia optimista completa.
- **La propia cuenta:** si el cambio puede revocar el acceso y `/auth/me` no se puede comprobar, `refresh({ exigirIdentidad: true })` deja de mostrar los permisos anteriores y permite reintentar. Un cambio de solo nombre conserva el comportamiento anterior ante un error transitorio. No se simula un logout que el servidor no confirmó.
- **Ficha:** el texto de acceso combina el estado de la cuenta con la baja de su inmobiliaria.

Riesgos aceptados:

- Si la sesión del navegador cambia mientras se usa un enlace, la aplicación se vuelve a montar y hay que abrir el enlace otra vez.
- La política de contraseñas sigue siendo provisoria, y su copia en el frontend hay que mantenerla igual a la del backend.
- Sin un mecanismo de versión en el backend, un conflicto de edición solo se detecta cuando la recarga posterior al `409` trae un valor distinto en un campo que el operador también cambió.

Pendiente: D4.3C (cambio de la propia contraseña, Mi Cuenta, primer administrador, `createdById` de `EnlaceAcceso` y observaciones de la revisión de #451) y D4.4 (permisos de PostgreSQL y límites en Cloud Run).

#### Evidencia / archivos relacionados

- Frontend: `src/lib/api/usuarios.js`, `src/lib/auth/api.js` (`apiUsarEnlace`), `src/app/providers/AuthProvider.jsx` (`refresh`), `src/pages/Usuarios.jsx` y `UsarEnlace.jsx`, `src/components/Cards/Usuarios/`, `src/components/Acceso/`, `src/components/Cards/Base/useDialogoTeclado.js`, `src/pages/Login.jsx`.
- Backend: `src/services/usuario.service.ts` (`USUARIO_PUBLICO`), `src/types/interfacesCCLF.d.ts`, `documents/documentacionApi.yaml` (`Usuario.inmobiliaria.estadoOperativo`).
- Documentación: `docs/architecture/identidad-y-acceso.md` (sección D4.3B) y `docs/architecture/matriz-rbac.md` (Usuarios).
- Tests nuevos: `lib/api/usuarios.test.js`, `pages/Usuarios.test.jsx`, `pages/UsarEnlace.test.jsx`, `components/Cards/Usuarios/EnlaceAcceso.test.jsx` y `UsuariosAsociados.test.jsx`; casos nuevos en `AuthProvider.test.jsx`, `utils/usuarios.test.js` y en las pruebas de usuarios del backend (unitaria e integración).
- Validación local:
  - Frontend: Vitest 529/529 (52 archivos), ESLint sin errores nuevos, `test:preparation` 9/9, `build` y `build:hosting` sin restos del prototipo.
  - Backend: typecheck, 4.836 pruebas unitarias (incluye el contrato OpenAPI), 579 de integración sobre PostgreSQL 17 descartable y build.
  - Recorrido real en Chrome con backend y PostgreSQL 17 locales y descartables, sin interceptar: 70 comprobaciones (alta, activación desde otro navegador, acceso denegado al técnico, recuperación, contraseña anterior rechazada, sesiones revocadas, desactivación y reactivación, enlaces usados, reemplazados, revocados y vencidos, 400, 403, 409, último administrador, inmobiliaria dada de baja, usuarios asociados, restricciones del gestor y otra sesión abierta), más un 429 con `Retry-After` provocado con 50 rechazos.
  - `qa:api` no se ejecutó: requiere el entorno QA y escribe resultados en `docs/qa`. Sin pruebas en staging.


### AI-079 — Quitar botones sin acción y selección huérfana en Inmobiliarias y Personas (#456)

**Fecha:** 2026-12-17
**Área:** Frontend / Tablas de inmobiliarias y personas; componente compartido TablaBase
**Herramientas:** Claude Code (Opus 5)

#### Problema

Dos botones de la interfaz se renderizaban y su click no ejecutaba nada. "Aplicar bonificación" en `TablaInmobiliarias` nunca recibía su handler desde `Inmobiliarias.jsx`. "Ver en mapa" en `TablaPersonas` tenía un `console.log` con un TODO. No existe ninguna regla de bonificaciones en el backend, en AI-DECISIONS.md ni en la documentación; CCLF-ROL-001 §5.7 solo contempla ver, crear/editar y dar de baja o reactivar inmobiliarias, sin acciones masivas sobre agencias seleccionadas. Lo que sí existe es la comisión por venta de cada inmobiliaria (`comxventa`), que se edita individualmente y está cubierta por QA (INM-04, INM-06).

#### Prompt / intención

Quitar ambos botones en lugar de implementarlos, y revisar qué queda sin uso al sacarlos. La etapa inicial fue de solo lectura para ubicar los consumidores reales de la selección en las dos tablas antes de tocar nada.

#### Propuesta generada por IA

Se eliminan los dos botones y sus props. Al hacerlo, la selección de filas de ambas tablas queda sin consumidores: los checkboxes solo alimentaban esos botones y un "Limpiar selección" que los vacía, de modo que se elimina también. La selección de Personas era además un copy-paste incompleto de `TablaLotes.jsx`, donde los dos botones funcionan juntos.

`TablaBase` dibujaba la columna de checkboxes de forma incondicional (el `th`, el `td` y los 42px del `gridTemplate`), así que quitar solo las props de selección habría dejado los checkboxes visibles, con el estado interno de `TablaBase` y sin nadie que lo leyera ni lo limpiara: peor que antes. Se agrega una prop `selectable` con default `true`, siguiendo el patrón de las props de selección que ya existían (`isSelectionDisabled`, `isRowSelectable`, `disabledSelectionTooltip`). Con el default el `gridTemplate` genera exactamente el mismo string que antes; solo Inmobiliarias y Personas pasan `selectable={false}`.

La revisión detectó además que `TablaInmobiliarias` ya le pasaba a `TablaBase` un `selectable={config.selectable}` atado a `AGENCY_VIEW`, y que el preset declaraba `selectable: true`. Eran valores muertos, porque `TablaBase` no declaraba esa prop ni hacía spread de `...rest`. El cambio los habría activado: un rol con `AGENCY_ACCESS` pero sin `AGENCY_VIEW` habría perdido la columna sin que nadie tocara nada. Se eliminan los dos.

#### Validación humana

Revisión del diff contra main y verificación de que la dependencia `user` del `useMemo` de `config` quedaba efectivamente huérfana al borrar la línea de `selectable`. Verificación manual con sesión iniciada en las cinco pantallas que usan `TablaBase`: Personas e Inmobiliarias sin columna de selección y sin huecos en la grilla; Prioridades, Reservas y Ventas con su columna, su "Ver en mapa" y los mismos anchos de columna. `npm run lint:baseline` sin errores nuevos (86 errores contra un baseline de 96 y 49 warnings, los mismos números que antes del cambio) y `npm test` con 428 tests en verde, incluido `Inmobiliarias.test.jsx` sin modificar. El CI de frontend no ejecuta vitest, así que esos tests se corrieron solo en local.

#### Decisión adoptada

Se aceptan la eliminación de los dos botones, la eliminación de la selección en ambas tablas y la prop `selectable` en `TablaBase`. Se descarta implementar las funcionalidades faltantes: no están definidas con el Club, y un botón que promete una acción inexistente es peor que no tenerlo. Si el Club pide bonificaciones o acciones masivas sobre personas o agencias, se especifican con su propia regla de negocio. Queda fuera de alcance `selectKey: 'id'` del preset de inmobiliarias, que tampoco se reenvía nunca a `TablaBase`.

#### Evidencia / archivos relacionados

- `frontend/src/components/Table/TablaBase.jsx`
- `frontend/src/components/Table/TablaInmobiliarias/TablaInmobiliarias.jsx`
- `frontend/src/components/Table/TablaInmobiliarias/presets/inmobiliarias.table.jsx`
- `frontend/src/components/Table/TablaPersonas/TablaPersonas.jsx`
- `frontend/src/pages/Inmobiliarias.jsx`
- `frontend/src/pages/Personas.jsx`
- Issue #456


### AI-080 — Moneda propia de la seña de la reserva (#447)

**Fecha:** 2026-12-20
**Área:** Backend / Reservas, Ventas, Pagos, Prisma; Frontend / Reservas y Pagos
**Herramientas:** Claude Code (Opus 5.5)

#### Problema

La seña estaba, por definición, en la moneda de la reserva (AI-067). El Club recibe señas en pesos por ofertas en dólares y no tenía cómo registrarlas. Además, la seña se resta del monto de la venta para calcular el plan inicial y para decidir si una financiación requiere revisión (AI-063), y esa resta solo tiene sentido en la misma moneda.

#### Prompt / intención

Implementar la decisión del Club (C-04/R-07), ya tomada: la seña puede estar en una moneda distinta de la oferta y no se convierte. La seña cuenta solo si la moneda de la seña, la de la venta y la del plan coinciden; si no, no se resta, el plan no se controla contra el monto y la venta no queda en revisión por eso. Fuera de alcance: tipo de cambio, moneda del precio de lista y reporte de ventas por período.

#### Propuesta generada por IA

- **Datos:** `Reserva.monedaSena`, obligatoria. La migración la completa con la moneda de cada reserva, que es la que la seña tenía por definición. No cambia importes. Sin `DEFAULT` en la base: el valor por defecto depende de cada reserva y lo pone el servicio. La venta no guarda una copia, porque ya lee la seña de la reserva que consumió.
- **Una sola regla:** `senaImputable` (`pago.shared.ts`) devuelve el importe que se descuenta, 0 si no hay seña, o `null` si la seña o el plan están en otra moneda que la venta. La usan el alta del plan inicial, el contexto de pagos, la revisión de la financiación, la corrección de monto y la verificación del seed de staging.
- **Revisión (M3):** con la seña en otra moneda no se comparan el plan inicial ni el plan previo a una corrección. Se siguen comprobando el encadenamiento de las correcciones, los saldos refinanciados, la suma de las cuotas y las versiones.
- **Corrección de monto:** con la seña en otra moneda, la versión nueva es por el monto nuevo completo y `senaConsiderada` queda en 0. *Reemplazado en la revisión por la opción C: ver "Decisión adoptada".*
- **Reserva consumida:** `monedaSena` se suma a las condiciones protegidas de AI-063: no cambia desde que una venta consume la reserva, aunque todavía no haya plan ni pagos.
- **Pantallas:** selector de moneda de la seña en el alta y la edición, que sigue a la moneda de la oferta hasta que se lo elige y no vacía el importe; la seña en su moneda en fichas, tabla, plan y pagos; aviso y total libre en el formulario del plan.

#### Validación humana

La regla de negocio es del Club. La revisión del PR #459 aprobó las correcciones de concurrencia, filtros y mapa, eligió la opción C para la corrección de monto y la alternativa A para el despliegue (2026-12-21).

#### Decisión adoptada

Decisiones definitivas (revisión del PR #459):

- **Moneda independiente de la seña:** `Reserva.monedaSena` (ARS o USD), por defecto la de la reserva. No se convierte ni se suma a importes de otra moneda; cuenta para la venta solo si su moneda, la de la venta y la del plan coinciden (`senaImputable`).
- **Corrección de monto con la seña en otra moneda (opción C):** el operador indica el importe del plan nuevo (`montoTotalPlanificado`), en la moneda de la venta, mayor que 0 y como máximo el monto nuevo. El sistema no lo deduce: ni el monto completo ni la diferencia del plan anterior, que equivaldría a un tipo de cambio implícito. Sin seña o con la seña en la moneda de la venta, nada cambia (monto nuevo − seña; enviar el importe es 400). La corrección sigue sin proceder con pagos o recargos (AI-063).
- **Validación concurrente:** la edición de la seña compara el par importe + moneda que vio el formulario (`senaEsperada`, `monedaSenaEsperada`) con el lote bloqueado; la corrección de monto conserva `montoEsperado` y `planVigenteEsperadoId`.
- **Filtros:** moneda de la seña y rango sobre una sola moneda; si cambia la moneda efectiva, el rango se reinicia.
- **Despliegue (alternativa A):** migración sin cambios, aprobada en el manifiesto del CD, recuperación hacia adelante. Procedimiento: `docs/cloud/g5/recuperacion.md`, paso 8.2.
- **Pendiente de confirmación (decisión de negocio): límite del importe del plan inicial.** Con la seña en otra moneda, el importe de la versión que crea una corrección de monto debe ser mayor que 0 y no superar el monto nuevo; el del plan inicial solo debe ser positivo y coincidir con sus cuotas, sin tope contra el monto de la venta (como un plan en otra moneda, AI-071). La diferencia se mantiene a propósito: la revisión del PR #459 decidió no cambiar el alta del plan inicial. Queda a confirmar por el negocio si el plan inicial debe tener el mismo tope; mientras tanto la cadena de versiones (M3) no lo compara.

Registro de lo que se dejó a confirmar en la entrega original:

- **Despliegue:** entre la migración y la promoción del backend nuevo el backend anterior no puede crear reservas, porque no conoce la columna obligatoria. **Volver al backend anterior no es seguro** una vez registrada una seña en otra moneda que la reserva: ese backend no conoce `monedaSena`, así que la descontaría del monto de la venta, la sumaría a lo pagado y la controlaría contra el plan como si estuviera en la moneda de la reserva, y mostraría y editaría el importe con la moneda equivocada (corrige lo que decía la versión anterior de esta entrada: "ediciones y ventas siguen funcionando"). Como la migración contiene `SET NOT NULL`, el CD se detiene hasta que el equipo apruebe la estrategia y la agregue a `.github/cd/migraciones-aprobadas.txt`. Este cambio no la agrega: el análisis y la estrategia propuesta están en la sección de la revisión, abajo.
- **Monto de la venta:** sigue bloqueado para la edición común mientras haya un plan vigente en su moneda, aunque la seña esté en otra. Se corrige con la corrección de monto.
- **Moneda de la oferta:** con seña registrada sigue sin poder rectificarse (AI-067), también si la seña está en otra moneda.

El filtro por seña del listado, que comparaba importes sin distinguir la moneda, se corrigió en la revisión (abajo).

#### Revisión del PR #459 (2026-12-21)

La revisión pidió cinco cambios. Herramienta: Claude Code (Opus 5.5), sobre el desarrollo original, sin reescribirlo.

- **Edición concurrente de la seña.** Antes, editar solo el importe reenviaba la moneda vista como valor nuevo y podía pisar un cambio de moneda hecho por otro operador. Ahora la seña se trata como el par importe + moneda, con el mismo control optimista que el precio y el estado de los lotes (#396): el formulario envía `senaEsperada` y `monedaSenaEsperada` (la seña que vio al abrir) y `monedaSena` solo si el usuario la cambió. El servicio los compara con la reserva vigente, leída con el lote bloqueado, y si cambiaron responde 409 sin escribir (`assertSenaSinCambios`, en las dos ramas de `updateReserva`). Un pedido que cambia el importe sin indicar moneda sigue el contrato de AI-067 (la seña en la moneda de la reserva, o la reenviada en `moneda`) y se rechaza (409) si la seña está en otra: un cliente anterior a AI-080, como una pantalla vieja en caché, nunca guarda un importe en una moneda distinta de la que mostró. Los esperados son opcionales para no romper a quien edita sin formulario (job de vencimientos, pruebas); la reserva consumida conserva la protección de AI-063, que se evalúa antes.
- **Filtros.** Nuevo filtro "Moneda de la seña" (opciones de `FilterBarBase`, sin `select` nativo). El rango de seña se aplica sobre una sola moneda, la elegida o USD si no se eligió, con la escala de esa moneda (mismo criterio que el monto de Ventas, AI-067, reutilizando `monedaDelRango`). Los chips muestran la moneda (`fmtMonto`); quitar un chip o "Limpiar" restablecen moneda y rango. Una reserva sin seña, o cuya fila no trae la moneda de la seña, no entra en un filtro de seña.
- **Mapa.** La metadata que la tabla de reservas manda al mapa leía `montoSeña`, que la fila no tiene: el panel nunca mostraba la seña. Ahora lleva la seña y `monedaSena`, y `LoteSidePanel` la muestra con `fmtMonto` en su moneda (sin la moneda, sin símbolo; ya no supone USD). El backend ya devolvía `monedaSena` en el listado y el detalle. El monto de la venta en el panel sigue en USD fijo: es la moneda de la venta (AI-067), fuera de este PR.
- **Corrección de monto (opción C, segunda ronda).** Ejemplo: venta de USD 10.000, seña de ARS 1.500.000, plan inicial cargado a mano por USD 8.600 y monto corregido a USD 11.000. Antes la versión nueva quedaba en USD 11.000 y el descuento que el operador había hecho se perdía sin forma de recuperarlo. Ahora el operador indica el importe (por ejemplo, USD 9.600) y el formulario muestra el monto anterior y el nuevo, la seña en su moneda, el importe del plan vigente, que no hay pagos y el saldo pendiente resultante. `corregirMontoVenta` exige el importe solo en este caso (`senaEnOtraMoneda`, nuevo en `BaseFinanciacion`) y la regla de la cadena se adapta solo aquí: la versión de una corrección debe financiar un importe positivo que no supere el monto nuevo que registró, con `capitalCorreccionAdmisible`, compartida por la operación y la coherencia. No hace falta migración: el importe elegido queda en la versión del plan, que no se edita, y el registro de la corrección guarda la seña considerada en 0, nunca una equivalencia. Pagos, recargos y documentos siguen impidiendo la corrección (AI-063): no se cambió esa regla.
- **Filtros (segunda ronda).** Al cambiar la moneda efectiva del filtro (USD↔ARS, o quitar el chip de ARS, que la vuelve USD) el rango se reinicia: sus límites no se reinterpretan ni se convierten. Para eso `FilterBarBase` admite, sin afectar a las otras barras, `resetsOnChange`/`effectiveValue` en un campo y rangos que dependen del formulario abierto, así la escala cambia al elegir la moneda. Quitar el chip de USD no cambia la moneda efectiva y conserva el rango. Ventas tiene el mismo problema con su filtro de monto: queda como observación aparte.
- **Migración (alternativa A, segunda ronda).** Agregada a `.github/cd/migraciones-aprobadas.txt`; el detector del CD la acepta. El SQL no se modificó: el CD no la desplegó en ningún entorno (último despliegue de staging el 30/11/2026, CD productivo sin ejecuciones, migración fuera de `main`), pero sin acceso a las bases no se puede descartar una aplicación manual, así que la aclaración sobre su comentario de rollback está en el runbook. Ventana, backup previo con datos reales, orden con promoción solo después del smoke, despliegues parciales, recuperación hacia adelante, riesgo de rollback y compatibilidad del Job de vencimientos: `docs/cloud/g5/recuperacion.md`, paso 8.2. La aprobación no ejecuta nada en staging ni en producción.
- **Pruebas nuevas o ampliadas:** `reservas.monedaSena.int.test.ts` (concurrencia de la seña sobre PostgreSQL con el lote retenido, pedidos sin moneda, cambio de estado, reserva consumida, corrección de monto con plan manual y con pagos), `reserva.service.test.ts`, `reserva.validation.test.ts`, `ReservaMonedaSena.test.jsx`, `reservas.monedaSena.test.js`, `applyReservaFilters.monedaSena.test.js`, `FilterBarReservas.monedaSena.test.jsx` y `LoteSidePanel.monedaSena.test.jsx`. `ReservaEditarCard.consumida.test.jsx` se ajustó al payload nuevo (envía `senaEsperada`).
- **Validación local de la revisión (2026-12-21):** backend typecheck, build y `prisma validate`; unitarias 4.863/4.863 (136 suites); integración 618/618 (35 suites) sobre PostgreSQL 17 descartable; `prisma migrate diff` sin diferencias; `check-migrations.sh` bloquea la migración por `SET NOT NULL` sin aprobación, como corresponde. Frontend: Vitest 656/656 (62 archivos), `lint:baseline` sin errores nuevos, `test:preparation` 9/9, `build` y `build:hosting` (sin URL de backend en el bundle). Recorrido en un Chrome headless local con datos aislados: filtros por moneda y rango, quitar chips y Limpiar; 409 al guardar el importe con la moneda cambiada por otra edición; seña en ARS en el panel del mapa y en la ficha. Sin pruebas en staging.
- **Pruebas de la segunda ronda:** `correccionMonto.senaOtraMoneda.int.test.ts` (misma moneda sin cambios; importe manual; sin importe, mayor que el monto nuevo o con cuotas que no lo suman, sin escrituras; varias versiones; regla de la cadena; referencia desactualizada; error simulado a mitad de la transacción que revierte todo; pagos parciales con y sin refinanciación). En `reservas.monedaSena.int.test.ts` se reemplazaron las pruebas que fijaban la versión por el monto completo. También `PlanCrearForm.correccionMonto.test.jsx`, `planReemplazoPayload.test.js` y `FilterBarReservas.monedaSena.test.jsx` (cambio de moneda, quitar chip, Limpiar, conservación de otros filtros y regresión de la escala del rango con el modal abierto).
- **Validación local de la segunda ronda (2026-12-21):** backend typecheck, `tsc` y `prisma validate`; unitarias 4.863/4.863; integración 628/628 (36 suites) sobre PostgreSQL 17 descartable; `prisma migrate diff` sin diferencias; `check-migrations.sh` acepta la migración aprobada. `prisma generate` dentro de `npm run build` no se pudo ejecutar porque un servidor de desarrollo local tenía tomado el motor de Prisma (EPERM); el schema no cambió en esta ronda. Frontend: Vitest 665/665, `lint:baseline` sin errores nuevos, `test:preparation` 9/9, `build` y `build:hosting`. Recorrido en un Chrome headless local con datos aislados: corrección de USD 10.000 a 11.000 con un plan nuevo de USD 9.600 elegido por el operador (USD 12.000 rechazado sin escrituras), resumen y trazabilidad v1 → v2; filtros con cambio de moneda, quitar chip y Limpiar. `cd-scripts.test.sh` no se pudo correr localmente (falta `jq`).
- **Revisión final previa a los commits (2026-12-21).** `capitalNuevo` de la respuesta ya era el importe registrado en la versión nueva (`planNuevo.montoTotalPlanificado`), no monto nuevo − seña; el historial muestra el importe de cada versión y la corrección con la seña no descontada. Se agregó la prueba de la pantalla de pagos con la versión de USD 9.600 (`VentaPagosPage.moneda.test.jsx`). Las restricciones de AI-063 no cambiaron (`motivoNoCorregibleMonto` se evalúa antes del importe): se sumaron pruebas de recargo y boleto con la seña en otra moneda. El límite del plan inicial no se modificó y quedó como decisión pendiente (arriba). `FilterBarBase`: `resetsOnChange` y la escala dependiente del formulario son opcionales; la `key` del rango solo cambia si cambian sus límites. `FilterBarBase.otrosModulos.test.jsx` (Ventas y Lotes) pasa igual con el `FilterBarBase` de main. El runbook (paso 8.2) suma la rectificación de moneda a lo que no se hace durante la ventana, porque la API y la pantalla anteriores no actualizan la moneda de la seña, y una consulta antes de promover y antes de habilitar la operación. Validación: typecheck, unitarias 4.863/4.863, integración 630/630 (36 suites), Vitest 669/669, `lint:baseline` sin errores nuevos, `build`.

#### Evidencia / archivos relacionados

- Migración: `Backend/prisma/migrations/20261220120000_moneda_sena_reserva/`. Se probó sobre los datos del seed en una base descartable: 6 reservas en USD y 3 en ARS conservaron su moneda, y `prisma migrate diff` no encontró diferencias con el schema.
- Backend: `src/services/pago.shared.ts`, `pago.service.ts`, `pagoCorreccionMonto.service.ts`, `reserva.service.ts`, `venta.service.ts`, `src/validations/reserva.validation.ts`, `documents/documentacionApi.yaml`.
- Frontend: `src/components/Cards/Reservas/`, `src/components/Cards/Ventas/VentaVerCard.jsx`, `src/components/Pagos/PlanCrearForm.jsx`, `src/pages/VentaPagosPage.jsx`, `src/lib/api/reservas.js` y `ventas.js`, `src/utils/ventaState.js`.
- Documentación: RN-002 y RN-008 en `docs/domain/reglas-negocio.md`.
- Tests nuevos: `pago.senaImputable.test.ts`, `reservas.monedaSena.int.test.ts`, `ReservaMonedaSena.test.jsx`, `reservas.monedaSena.test.js`; casos nuevos en los de planes, pagos y ventas.
- Validación local: typecheck y compilación del backend; unitarias del backend (4.857; 66 de 9 suites HTTP agotaron los 5 s con la máquina cargada y pasaron al repetirlas aisladas); integración completa sobre PostgreSQL 17 descartable, 608/608 (35 suites); frontend con Vitest (633; un caso de `Inmobiliarias.test.jsx` agotó los 5 s y pasó aislado), ESLint sin errores nuevos, `test:preparation` 9/9 y build. Sin recorrido manual en navegador ni pruebas en staging.

### AI-081 — D4.3C: la cuenta propia (nombre, contraseña y sesiones abiertas) y política definitiva de contraseñas (#404, #405)

**Fecha:** 2026-12-21
**Área:** Backend / Identidad y acceso, Seguridad, Prisma; OpenAPI; Frontend / validación compartida de contraseñas y pantalla Mi cuenta
**Herramientas:** Claude Code (Opus 5.5)

#### Problema

Ningún usuario podía cambiar su nombre ni su contraseña: un GESTOR ni siquiera podía editar su propia cuenta desde `/usuarios`, y un administrador cambiaba la suya emitiéndose un enlace de recuperación. La política de contraseñas (6 a 128) era provisoria y contaba unidades UTF-16. Tampoco se podían ver ni cerrar las propias sesiones abiertas, por ejemplo la de una computadora prestada. Además, `EnlaceAcceso.createdById` estaba en `Cascade` (#451).

#### Prompt / intención

Implementar el backend de D4.3C.2 con el diseño aprobado en D4.3C.1: `PATCH /api/cuenta/perfil`, `POST /api/cuenta/password` y la política definitiva aprobada por el Club. Sin pantalla de Mi Cuenta, gestión de sesiones, bootstrap del administrador, cambios de Prisma ni de infraestructura, para no interferir con #459.

D4.3C.3, con #459 ya integrado: `GET /api/cuenta/sesiones`, `PATCH /api/cuenta/sesiones/:id/revocar` y `PATCH /api/cuenta/sesiones/revocar-otras`; `Sesion.dispositivo` y `createdById` con `Restrict` en una sola migración; y las correcciones pendientes de identidad (prueba de integración del GESTOR contra los enlaces de un ADMINISTRADOR, texto del `429` de los enlaces y la OpenAPI de ese límite). Sin frontend, bootstrap ni infraestructura.

D4.3C.4 y D4.3C.5: la pantalla Mi cuenta. Primero un prototipo navegable con operaciones simuladas (solo en desarrollo, detrás de un flag), y con el diseño aprobado, la integración con el backend: adapter `lib/api/cuenta.js` sobre `http()`, ruta definitiva para los cuatro roles, actualización de la identidad con `AuthProvider`, sincronización entre pestañas, redirección al login después de cambiar la contraseña, eliminación del prototipo y de `User.jsx`, y validación en Chrome sobre la base local con cuentas descartables.

D4.3C.6: un mecanismo seguro y mantenible para crear el primer administrador en una base sin ninguno operativo (#403): comando interno sobre la imagen `api`, reutilizando el lock de administración, la emisión de enlaces, la auditoría y el sobre cifrado de staging; diseño del Job y de sus permisos y runbook, sin ejecutar nada en GCP ni modificar infraestructura.

#### Propuesta generada por IA

- **Router propio `/api/cuenta`**, para los cuatro roles y sin `:id`: la cuenta sale de la sesión.
- **Cambio de contraseña con el patrón del login y de los enlaces:** Argon2id fuera de la transacción; después `bloquearCuentaParaCambio`, relectura de la cuenta, de la sesión del pedido y del hash verificado, y recién entonces escritura, auditoría y revocación de enlaces y sesiones en la misma transacción.
- **`400 PASSWORD_ACTUAL_INCORRECTA`** en lugar de `401`, que el frontend interpreta como sesión cerrada.
- **Segunda instancia de `createLoginLimits()`** con la clave `user:<id>` para la contraseña actual incorrecta.
- **Política centralizada en `passwordSchema`**, con conteo por puntos de código y una lista local de contraseñas débiles en el backend.
- **Sesiones propias (D4.3C.3):** la actual se identifica comparando el hash de la cookie dentro del servicio, sin cambiar `authenticate` ni `AuthIdentity`; los cierres reutilizan el lock y la relectura del cambio de contraseña; se auditan con la acción existente `REVOCACION_SESIONES`; la actual no se cierra por acá (`409 SESION_ACTUAL`).
- **Dispositivo:** etiqueta "Navegador · Sistema" de una lista cerrada, derivada del `User-Agent` con un parser propio mínimo, sin dependencias.

#### Validación humana

El responsable aprobó el diseño de D4.3C.1 y definió los ajustes: mínimo de 12 caracteres (en lugar de 15), lista local solo en el backend, sin coincidencias parciales, conteo Unicode coherente con el frontend, sin normalizaciones, sin migraciones y con `CAMBIO_PASSWORD` con el titular como actor y origen `TITULAR`. Los puntos que la IA resolvió por su cuenta (abajo) quedan para su revisión en el PR.

Para D4.3C.3 aprobó `Sesion.dispositivo` (`VARCHAR(80)`, nula y sin completar), `Restrict` solo en la relación del emisor del enlace, el comentario de `CAMBIO_PASSWORD`, una única migración posterior a la de #459 sin aprobar excepciones del CD, los tres endpoints con el contrato de D4.3C.1 y la etiqueta orientativa del dispositivo sin guardar el `User-Agent`, la IP ni la ubicación.

Para D4.3C.4 revisó el prototipo y aprobó el diseño y la dirección visual (lenguaje de Reportes: cabecera de identidad, pestañas en píldora y tarjetas). Para D4.3C.5 pidió solo ajustes de espacio (el aviso de cierre de sesiones al costado de la guía, los datos del perfil al costado del nombre) y definió que un cambio de contraseña confirmado redirige solo al login.

Para D4.3C.6 definió el contrato (`BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_NOMBRE`, `BOOTSTRAP_CONFIRMAR` y la clave pública RSA de 3072 bits o más), las reglas de elegibilidad (rechazar con un administrador operativo, con otro pendiente o con un email de otra cuenta; reemitir para el mismo pendiente; no contar a los inactivos), la auditoría sin actor con origen `INICIALIZACION`, `createdById` igual a la propia cuenta, la salida solo cifrada y después de confirmar, y que no haya endpoint HTTP ni cambios de Prisma, Terraform o IAM.

Para D4.3C.7 aprobó las decisiones de D4.3C.6 (identidad exclusiva del Job, Job productivo propio y recuperación del sobre por Cloud Logging) y pidió una revisión integral de D4.3C antes del PR, sin funcionalidades nuevas.

#### Decisión adoptada

Definido por el responsable: los endpoints, el contrato de errores, la revocación de todas las sesiones (también la actual) y de los enlaces, la auditoría y la política (12 a 128, sin composición ni vencimiento, lista local).

Resuelto en la implementación:

- **La nueva idéntica a la actual se rechaza en el esquema**, comparando los dos textos recibidos: no calcula Argon2id ni revela nada de la contraseña guardada.
- **`409 CONFLICT`** si la sesión sigue vigente pero el hash ya no es el verificado. Por la API no ocurre, porque todo cambio de contraseña cierra las sesiones; cubre una escritura directa en la base.
- **Los contadores del cambio son independientes de los del login,** con los mismos topes: equivocarse acá no bloquea el login de la cuenta.
- **El login y la contraseña actual usan `passwordIngresadaSchema`:** solo el máximo, contado igual que la política, para que una contraseña nueva con caracteres fuera del plano básico siga pudiendo usarse para entrar.
- **El máximo se controla primero por unidades UTF-16 (2 × 128)** para descartar textos enormes sin recorrerlos.
- **La lista de débiles compara en minúsculas** solo para buscar; la contraseña se guarda tal cual.
- **El perfil se escribe sin lock** (el nombre no participa de ninguna regla), con un `updateMany` que responde `401` si la cuenta ya no existe.

Resuelto en la implementación de D4.3C.3:

- **Una sola transacción del titular** (`enTransaccionDelTitular` en `cuenta.service.ts`) para el cambio de contraseña y los dos cierres: `bloquearCuentaParaCambio`, relectura y sesión del pedido vigente. `esSesionVigente` pasó a `idSesionVigente`, que devuelve el id para excluir o reconocer la actual.
- **Solo se cierran sesiones vigentes,** con un `UPDATE` condicional: una vencida responde `revocada: false` y no cuenta en `revocadas`; dos pedidos simultáneos no cierran ni auditan dos veces. Motivos `CIERRE_POR_TITULAR` y `CIERRE_OTRAS_POR_TITULAR`, con la propia cuenta como actor.
- **Una sesión de otra cuenta responde `404`,** igual que una inexistente, para no revelar que existe.
- **El listado responde `401`** si la sesión del pedido ya no figura entre las vigentes, en lugar de una lista sin la actual.
- **`venceAt` = lo primero entre `expiresAt` y `lastActivityAt` + 30 minutos.**
- **El dispositivo se analiza en los primeros 512 caracteres** del encabezado y solo devuelve etiquetas de la lista: nunca copia texto del `User-Agent`.
- **Migración:** el reemplazo de la restricción y la columna nueva van en ese orden, que es el de los locks del backend. Se midió que Prisma aplica el script en una sola transacción y qué locks toma: `AccessExclusiveLock` sobre `User`, `EnlaceAcceso` y `Sesion` mientras dura, un instante. No se agregó `lock_timeout`, porque una migración fallida exige resolverla a mano y ese procedimiento no está documentado.
- **`SEED_RESET` borra los enlaces antes que los usuarios.** Se comprobó que el orden anterior falla con `Restrict` y el nuevo no.
- **El texto del `429` de los enlaces** ya no promete que el enlace siga sirviendo, igual que la pantalla. La OpenAPI decía 60 rechazos por minuto y el código aplica 600: se corrigió la documentación, no el límite.
- **Las pruebas de migración comparten `tests/integration/support/migraciones.ts`,** extraído de `identidad.migracion.int.test.ts`.

Resuelto en la implementación de D4.3C.5 (frontend):

- **Dos avisos nuevos entre pestañas,** solo el tipo de evento: `perfil` hace que las demás llamen a `refresh()` (sin pasar por "checking", así que no se desmonta nada ni se pierden formularios) y `password` las cierra con `endReason: "password"`. `changed` habría vuelto a montar la aplicación en las demás pestañas.
- **`passwordChanged()` no llama a `/auth/logout`:** el backend ya revocó la sesión y borró la cookie, así que un logout respondería `401`. Cierra la sesión local, avisa y deja que `ProtectedRoute` lleve al login.
- **Un `5xx` del cambio de contraseña también es resultado incierto,** no solo la falta de respuesta: detrás de Firebase Hosting, un `502` o `504` puede llegar con el cambio aplicado. `/auth/me` lo resuelve (`refresh({ motivoSiCerrada: "password-uncertain" })`), y si la sesión ya no vale, el login lo explica sin afirmar que cambió.
- **La cuenta regresiva del `429` se calcula con el reloj** (instante de vencimiento + tics cada 500 ms y en `visibilitychange`), para que no se atrase con la pestaña en segundo plano.
- **El campo del nombre sigue al nombre de la sesión solo si no se está editando;** lo escrito se conserva cuando otra pestaña cambia el nombre.
- **Después de cerrar sesiones se vuelve a pedir la lista sin mostrar "Cargando…",** para reflejar las que vencieron o se abrieron mientras tanto; si esa recarga falla, queda la lista ya actualizada.
- **`MiCuenta` se importa sin `lazy`, como las demás páginas,** así que su CSS carga antes que Bootstrap (igual que Reportes): las reglas que lo pisan llevan una clase de más.
- **`PerfilMenu` usa un enlace (`Dropdown.Item as={Link}`)** con las mismas clases: la navegación con flechas y el aspecto no cambian.

Resuelto en la implementación de D4.3C.6 (inicialización del primer administrador):

- **Se bloquean las filas de los administradores pendientes antes de leer,** además del lock de administración: `consumirEnlace` no toma ese lock pero sí la fila (`bloquearCuentaParaCambio`), así que una activación simultánea queda ordenada con la inicialización y la lectura posterior es consistente. Ninguna cuenta puede volverse administrador pendiente sin el lock de administración (alta o reactivación).
- **`crearEnlace` se separó en `emitir` con un contexto explícito** (`creadoPorId`, actor, detalles): la emisión administrativa queda igual y `crearEnlaceDeInicializacion` usa la propia cuenta como `createdById`, actor nulo y `origen: INICIALIZACION`. Un test de arquitectura impide que la app la importe.
- **La criptografía del sobre se extrajo a `src/scripts/sobre/sobreCifrado.ts`** sin cambiar el formato v1 ni los mensajes; `staging-seed/credentials.ts` delega en ella. El contenido del sobre de activación es mínimo (cuenta, email, token, vencimiento) y no trae el destino: `abrir` arma `/activar#token=…` sobre el `--origen` que da quien lo abre y guarda el enlace en un archivo fuera del repositorio, sin imprimirlo.
- **Guardas propias en `src`** (las de `scripts/guards` no entran en la imagen): `local` repite las reglas de las bases descartables; `produccion` exige el Job `federala-prod-admin-bootstrap` en `cclf-produccion` según el metadata server. Staging no está habilitado.
- **Entrada por variables de entorno con lista cerrada:** cualquier otra `BOOTSTRAP_*` (contraseña, hash, token, clave privada, rol) aborta antes de conectarse. La clave pública se limita a 3072–8192 bits y a base64 de DER SPKI.
- **`verificar`** (solo lectura) permite revisar las precondiciones y resolver un resultado incierto antes de repetir `inicializar`; códigos de salida 0, 1 (error) y 2 (la base no lo admite).
- **Identidad recomendada para el Job:** una cuenta de servicio nueva sin roles permanentes, con `secretAccessor` temporal sobre `database-url-app`; no `federala-prod-pg-bootstrap`, que maneja la contraseña administrativa de PostgreSQL. Queda para aprobar.

Revisión de cierre (D4.3C.7): no aparecieron defectos funcionales ni de seguridad. Se comprobó, contra el código y las pruebas, que la cuenta propia toma la identidad de la sesión, que una sesión ajena responde `404`, que el cambio de contraseña revoca sesiones y enlaces, que una contraseña anterior a la política sigue sirviendo, que no hay secretos versionados ni restos del prototipo, que la OpenAPI coincide con los controllers y que AI-081 no choca con otras ramas. Se completó la documentación (arquitectura de frontend y backend, RN-010, el runbook con permisos mínimos, la diferencia entre `verificar` e `inicializar`, el nombre distinto en una reemisión, la protección de secretos y el tratamiento de un administrador inesperado) y se quitó un export sin uso del frontend.

Alternativas descartadas: `401` para la contraseña actual incorrecta (cerraría la sesión en el frontend); compartir los contadores del login (un error de la persona en Mi Cuenta le bloquearía el login); tomar el lock de administración (el cambio no afecta al último administrador); recibir la confirmación en el body (la controla el cliente, como en `/activar`). En D4.3C.3: agregar el id de la sesión a `AuthIdentity` o `req.user` (rompería el mock de identidad que usan casi todas las suites de seguridad); cerrar la actual desde este endpoint como un logout (no borraría la cookie ni avisaría a las demás pestañas); guardar el `User-Agent` completo o usar una dependencia para analizarlo; `NOT VALID` y `VALIDATE` por separado para la restricción (la tabla es chica y el `DROP` ya bloquea `User` por completo).

Riesgos aceptados: los contadores viven en la memoria del proceso, como los del login; la lista de débiles es corta y la mantiene el equipo (el comentario desactualizado del enum `CAMBIO_PASSWORD` se corrigió en D4.3C.3). El dispositivo lo declara el cliente y es orientativo; si Firebase Hosting no reenvía el `User-Agent`, queda nulo. La migración bloquea `User` por completo un instante y espera las transacciones en curso sobre las tres tablas.

Pendiente: aprobar y declarar la identidad del Job y ejecutar la inicialización en producción (runbook `docs/cloud/inicializacion-administrador.md`); validaciones de D4.4, incluido si Firebase Hosting reenvía el `User-Agent`; decidir si las migraciones del CD usan `lock_timeout` y cómo se resuelve una fallida.

#### Evidencia / archivos relacionados

- Backend: `src/routes/cuenta.routes.ts`, `src/controllers/cuenta.controller.ts`, `src/services/cuenta.service.ts`, `src/validations/cuenta.validation.ts`, `password.validation.ts`, `passwordsDebiles.ts` y `auth.validation.ts`, `src/services/sesion.service.ts` (`esSesionVigente`), `src/utils/loginLimits.ts` (`cambioPasswordLimits`), `src/app.ts`, `documents/documentacionApi.yaml`.
- Frontend: `src/lib/validations/password.js`.
- Documentación: `docs/architecture/identidad-y-acceso.md` (sección D4.3C y política de contraseñas), `matriz-rbac.md` y `backend.md`.
- Tests nuevos: `tests/unit/security/cuenta.http.test.ts`, `tests/unit/validations/cuenta.validation.test.ts` y `password.validation.test.ts`, `tests/integration/cuenta.int.test.ts` y `cuenta.concurrencia.int.test.ts`; `frontend/src/lib/validations/password.test.js`.
- Validación local: backend con typecheck, 138 suites unitarias y 4.889 tests (incluye el contrato OpenAPI y el inventario de rutas) y build; integración sobre PostgreSQL 17 descartable (`db-test`): 36 suites y 618 tests, incluidas `cuenta.int` y `cuenta.concurrencia.int` (26); frontend con Vitest 615/615 (58 archivos), `lint:baseline` sin errores nuevos, `test:preparation` 9/9 y build; `git diff --check` limpio. Sin pruebas en staging.
- D4.3C.3, backend: `prisma/migrations/20261221120000_sesion_dispositivo_enlace_restrict/`, `prisma/schema.prisma`, `prisma/seeds/seed.users_inmobiliarias.ts`, `src/utils/dispositivo.ts`, `src/services/sesion.service.ts` (`idSesionVigente`, `listarSesionesVigentes`, `revocarSesionesPorTitular`), `cuenta.service.ts`, `cuenta.controller.ts`, `cuenta.routes.ts`, `cuenta.validation.ts`, `auth.service.ts`, `auth.controller.ts`, `src/middlewares/enlaceRateLimit.middleware.ts` y `documents/documentacionApi.yaml`.
- D4.3C.3, documentación: `docs/architecture/identidad-y-acceso.md` (sesiones propias, dispositivo y migración), `matriz-rbac.md`, `backend.md` y RN-010 en `docs/domain/reglas-negocio.md`.
- D4.3C.3, tests nuevos: `tests/unit/utils/dispositivo.test.ts`, `tests/integration/cuenta.sesiones.int.test.ts`, `cuenta.sesiones.concurrencia.int.test.ts` y `cuenta.migracion.int.test.ts`, con `support/migraciones.ts`; casos nuevos en `cuenta.http`, `session.cookie`, `enlaces.http`, `auth.service` y `enlaces.int` (GESTOR contra los enlaces de un ADMINISTRADOR).
- D4.3C.3, validación local: typecheck; 140 suites unitarias y 4.980 tests; `tsc` y copia del cliente generado (el `prisma generate` del build no pudo reemplazar el motor, bloqueado por un servidor de desarrollo abierto); integración completa sobre PostgreSQL 17 descartable con #459 integrado, 41 suites y 692 tests; las 78 migraciones sobre una base vacía sin diferencias con el schema, y la nueva sobre datos previos; transacción única y locks medidos; `SEED_RESET` con un enlace emitido; frontend sin cambios de código, Vitest 672/672 (64 archivos); `git diff --check` limpio. Sin pruebas en staging.
- D4.3C.5, frontend: `src/lib/api/cuenta.js`, `src/pages/MiCuenta.jsx`, `src/components/MiCuenta/` (`CuentaIdentidad`, `PanelCuenta`, `CuentaPerfil`, `CuentaSeguridad`, `CuentaSesiones`, `SesionItem`, `mi-cuenta.css`), `src/components/Acceso/CampoContrasena.jsx` (extraído de `FormularioContrasena`), `src/utils/cuenta.js`; cambios en `AuthProvider.jsx`, `ProtectedRoute.jsx`, `Login.jsx`, `PerfilMenu.jsx`, `Sidebar.jsx`, `Layout.jsx`, `App.jsx`, `rbac.ui.js`, `password.js` y `usuario.schema.js`; se eliminaron `components/User.jsx` y el prototipo (`src/preview/mi-cuenta/`).
- D4.3C.5, documentación: `docs/architecture/identidad-y-acceso.md` (sección "Implementado en D4.3C (frontend): Mi cuenta"), `matriz-rbac.md` y `frontend/README.md`.
- D4.3C.5, tests nuevos: `src/lib/api/cuenta.test.js`, `src/pages/MiCuenta.integracion.test.jsx` (AuthProvider, Layout y adapter reales con `fetch` simulado, incluida la comprobación de que no queda código del prototipo), `MiCuenta.test.jsx`, `CuentaPerfil`, `CuentaSeguridad` y `CuentaSesiones`, `utils/cuenta.test.js`; ajustes en `PerfilMenu.test.jsx`, `Layout.test.jsx` y `password.test.js`.
- D4.3C.5, validación local: Vitest completo, 71 archivos y 762 tests; `lint:baseline` sin errores nuevos; `test:preparation` 9/9; `build` y `build:hosting`, y un build con `NODE_ENV=development` y el flag del prototipo definido, sin ninguna marca del prototipo ni del modal anterior. Recorrido en Chrome headless sobre la base local `federala_dev` con tres cuentas descartables de desarrollo y perfiles de navegador independientes: nombre (persistencia y otras pestañas), cambio de contraseña (cierre de todas las sesiones, la anterior deja de servir y la nueva entra), contraseña actual incorrecta, débil, resultado incierto con la sesión abierta y cerrada (pedido cortado en Chrome antes y después de llegar al servidor), límite de intentos, cierre individual (idempotente) y de las demás, los cuatro roles y seis resoluciones; 42/42 comprobaciones.
- D4.3C.6, backend: `src/scripts/inicializar-administrador/` (`cli.ts`, `entrada.ts`, `guardas.ts`, `inicializacion.ts`, `contenido.ts`), `src/scripts/sobre/sobreCifrado.ts`; cambios en `src/services/enlaceAcceso.service.ts` (`emitir`, `crearEnlaceDeInicializacion`), `usuario.service.ts` (exporta `ADMINISTRADOR_OPERATIVO`), `src/scripts/staging-seed/credentials.ts` y `package.json` (`admin:inicializar`).
- D4.3C.6, documentación: `docs/cloud/inicializacion-administrador.md` (runbook), `docs/architecture/identidad-y-acceso.md` (sección de la inicialización y pendientes) y `docs/development/setup-local.md`.
- D4.3C.6, tests nuevos: `tests/unit/scripts/inicializar-administrador.test.ts`, `tests/unit/architecture/inicializacion.guard.test.ts`, `tests/integration/inicializacion.int.test.ts` y `inicializacion.concurrencia.int.test.ts`.
- D4.3C.6, validación local: typecheck de la app y de los tests; 142 suites unitarias y 5.181 tests (incluye staging-seed y el guard de arquitectura); integración completa sobre PostgreSQL 17 descartable (`db-test`): 43 suites y 711 tests, incluidas las dos de la inicialización (19 casos: activación y login reales, reemisión, rechazos sin cambios, atomicidad, el CLI con ts-node y cuatro carreras forzadas con pausas y locks); `prisma validate`; `tsc` y copia del cliente generado (el `prisma generate` del build no pudo reemplazar el motor, bloqueado por el servidor de desarrollo abierto); imagen `runtime` construida en local: incluye `dist/scripts/inicializar-administrador`, corre como `node` con `NODE_ENV=production`, y las guardas rechazan `target=local` contra una base remota y `target=produccion` fuera de GCP; recorrido del CLI compilado sobre la base descartable (verificar, crear, reemitir y abrir los dos sobres). No se ejecutó nada en GCP.
- D4.3C.7, validación local: backend con typecheck, 142 suites unitarias y 5.181 tests, integración completa sobre PostgreSQL 17 descartable (43 suites y 711 tests), `prisma validate`, cadena completa de migraciones aplicada desde cero y `migrate diff` sin diferencias (desde las migraciones y desde la base migrada), y build completo dentro de la imagen `runtime` (con `prisma generate`); frontend con Vitest (71 archivos y 762 tests), `lint:baseline` sin errores nuevos, `test:preparation` 9/9, `build`, `build:hosting` y un build con `NODE_ENV=development` sin restos del prototipo; revisión en Chrome de Mi cuenta (menú, nombre largo, teclado, errores, sesiones y 6 resoluciones). `federala_dev` no se modificó salvo por las cuentas descartables de QA. Nada se verificó en GCP.

### AI-082 — D1: preparación del primer despliegue productivo; identidad del bootstrap del administrador y consolidación de facturación

**Fecha:** 2026-12-22
**Área:** Cloud / Infraestructura como código / Operación / Costos
**Herramientas:** Claude Code (Opus 5.5)

#### Problema

Con los PR #453, #455, #460 y #461 en `main` y staging actualizado (Staging CD #7, ejecución 51222132152, sobre `faaa562`: 13 jobs aprobados, Trivy sin bloqueantes en las dos imágenes, 78 migraciones aplicadas), faltaba preparar el primer despliegue productivo interno, sin datos reales ni entrega al Club. Había dos huecos:

- **El primer administrador no se podía crear en producción:** el comando de #403 exige un Job que corra con la identidad `federala-prod-admin-bootstrap`, aprobada en AI-081 pero no declarada en Terraform.
- **La consolidación de facturación del 22/12/2026 no estaba registrada:** el traslado de staging, los presupuestos de los dos proyectos y el retiro de los permisos temporales.

#### Prompt / intención

Declarar en Terraform la identidad exclusiva del Job de inicialización, sin roles, permisos permanentes, claves ni Job, y documentar el procedimiento temporal y las operaciones de facturación del 22/12/2026. Sin `plan`, `apply`, comandos que modifiquen GCP, cambios de facturación por Terraform, ni cambios en el backend, el frontend, Prisma, los workflows, WIF, Cloud SQL, la red, la política de Trivy o los digests.

#### Propuesta generada por IA

- **Identidad:** una entrada más en `local.service_accounts`. Por revisión estática, el único recurso que recorre ese mapa es `google_service_account.workload`, más el output `service_account_emails`. `secret_accessors` y `deployer_act_as` son listas explícitas, y ningún recurso del stack otorga `roles/cloudsql.client`. Declararla agrega una cuenta y ningún vínculo IAM. La decisión técnica (identidad exclusiva, separada de `federala-prod-pg-bootstrap`, con acceso temporal solo a `database-url-app`) es la de AI-081 y no se repite acá.
- **Acceso temporal fuera de Terraform:** los vínculos de `secrets.tf` son aditivos (`google_secret_manager_secret_iam_member`), así que el vínculo temporal no aparece en un `plan` ni lo quita un `apply`. Por eso el runbook incluye retirarlo a mano y comprobarlo.
- **Documentación:** el README productivo y el runbook distinguen lo declarado en código de lo aprovisionado y no afirman que la cuenta, el Job o el administrador existan en GCP.

#### Validación humana

El responsable definió el alcance de D1, el nombre de la identidad y sus restricciones. También hizo por consola, con su propia identidad, las operaciones de facturación del 22/12/2026:

- Staging y producción siguen siendo proyectos independientes. Staging se trasladó a la cuenta de facturación del Club, que pasó a pago por uso.
- Habilitó MFA en la cuenta administrativa de producción.
- Verificó la continuidad de staging: Cloud SQL `RUNNABLE`, Cloud Run y sus Jobs en `Ready`, health check y Firebase Hosting con HTTP 200.
- Configuró presupuestos mensuales de USD 50 (staging), USD 55 (producción) y USD 105 (global, limitado a los dos proyectos), sin créditos.
- Retiró los permisos temporales `billing.user` y `billing.viewer` que usó para el traslado.

La IA no accedió a Cloud Billing ni a GCP: registra estas operaciones según lo informado por el responsable.

#### Decisión adoptada

- **Operativa:** la facturación de staging queda en la cuenta del Club y se administra fuera de Terraform. Los presupuestos **excluyen créditos** para observar el consumo bruto y **no son límites**: solo avisan, GCP no corta servicios al superarlos.
- **Identidad:** `federala-prod-admin-bootstrap` queda declarada sin roles y se crea con el próximo `apply` del operador. El Job y el acceso temporal a `database-url-app` se crean y se retiran en cada ejecución del runbook.

#### Validaciones realizadas

- **Local (asistida por IA), sobre la raíz productiva:** `terraform fmt -check -recursive`, `terraform init -backend=false -lockfile=readonly` con un `TF_DATA_DIR` aislado (sin tocar el `.terraform` del operador), `terraform validate` y `git diff --check`.
- **Revisión estática de la ausencia de vínculos IAM nuevos:** referencias a `google_service_account.workload` y a `local.service_accounts` en todos los `.tf`.
- **Sin `plan` contra producción.** El plan esperado (1 recurso a crear: `google_service_account.workload["federala-prod-admin-bootstrap"]`; 0 a modificar y 0 a destruir) lo debe confirmar el operador con un plan real.

#### Pendientes

- `plan` y `apply` del operador, y la comprobación de que la cuenta existe sin roles ni claves.
- La inicialización del primer administrador según el runbook, con la API y el frontend productivos desplegados.
- Actualizar en el README productivo el inventario de recursos y la cantidad del estado, que siguen en el estado anterior a T8-T11.

#### Evidencia / archivos relacionados

- `infra/terraform/environments/prod/locals.tf`.
- `infra/terraform/environments/prod/README.md`: secciones *Inicialización del primer administrador*, *Matriz IAM*, *Procedimiento del próximo apply* y *Facturación y presupuestos (fuera de Terraform)*.
- `docs/cloud/inicializacion-administrador.md`: secciones 3, 5, 6 y 14.
- AI-076 (infraestructura productiva) y AI-081 (identidad del Job de inicialización).

### AI-083 — T11.5.A: habilitación en código del uptime check productivo y consolidación documental de observabilidad

**Fecha:** 2026-12-25
**Área:** Cloud / Infraestructura como código / Observabilidad
**Herramientas:** Cursor (Grok 4.7)

#### Problema

La API productiva ya respondía `/health` con HTTP 200 y las pruebas controladas T11.1 a T11.4 habían cerrado el canal, el mecanismo equivalente de HTTP y el de Jobs. El uptime check seguía desactivado en Terraform (`local.api_health_path = ""`). El README productivo todavía describía T11 como canal, dashboard y cuatro alertas de Cloud SQL, y las políticas como configuradas y sin probar.

#### Prompt / intención

Habilitar el uptime check reutilizando los recursos ya declarados, consolidar en el README productivo las evidencias de T11 del 25/12/2026 y registrar esta decisión. Sin `plan`, `apply`, acceso a GCP, cambios de Backend/Frontend, Jobs, Scheduler, commits ni PR.

#### Propuesta generada por IA

- Completar `local.api_health_path = "/health"` para que `local.create_uptime` cree `google_monitoring_uptime_check_config.api[0]` y `google_monitoring_alert_policy.uptime[0]`. No se duplican recursos.
- Conservar período 300 s, timeout 10 s, HTTPS con validación de certificado, GET, 2xx, regiones `SOUTH_AMERICA` / `USA_VIRGINIA` / `EUROPE`, host derivado de la URI de Cloud Run, canal existente, severidad CRITICAL y la condición con `ALIGN_NEXT_OLDER`, `REDUCE_COUNT_FALSE`, umbral `> 1` y duración 60 s.
- Documentar tres estados del uptime: declarado en código, aprovisionado en GCP y validado operativamente. En esta tarea solo se completa el primero.
- Distinguir las pruebas con políticas temporales equivalentes del disparo real de las políticas permanentes.

#### Validación humana

El responsable definió el alcance T11.5.A, aportó el contexto operativo (proyecto `cclf-produccion`, 68 recursos en el último apply verificado, URLs de frontend y API, Scheduler pausado) y las evidencias de T11.1 a T11.4.B. La IA no accedió a GCP ni reprodujo esas pruebas.

#### Decisión adoptada

- El uptime check productivo queda habilitado **solo en código**. El `plan`, el `apply` y la validación operativa quedan a cargo del responsable.
- Las nueve políticas permanentes no se modifican.
- `docs/cloud/g5/observabilidad-finops.md` se conserva como documento de staging G5.3; la consolidación productiva de T11 vive en el README del stack y en esta entrada.

#### Validaciones realizadas

**Revisión estática (asistida por IA):**

- `GET /health` sigue montado en `Backend/src/app.ts` como liveness público (`200 {"status":"ok"}`, `no-store`).
- La configuración existente del chequeo y de su política se revisó contra la documentación pública de Cloud Monitoring. No se cambió: el patrón de alineación 1200 s / `ALIGN_NEXT_OLDER` / `REDUCE_COUNT_FALSE` es el de las políticas de ejemplo de Google. La condición cuenta series de checkers en falso, no regiones como unidad; el recuento real de series `checker_location` se confirma después del `apply`.
- Validaciones locales: `terraform fmt -check -recursive`, `terraform init -backend=false -lockfile=readonly`, `terraform validate` y `git diff --check` sobre el stack productivo. Sin `plan` ni `apply`.

**Evidencias operativas aportadas por el responsable (25/12/2026), no verificadas de nuevo por la IA:**

- **T11.1:** nueve políticas activas, canal de correo, dashboard `La Federala - Producción` y series de Cloud Run y Cloud SQL (CPU, memoria, latencia, solicitudes, conexiones y almacenamiento). La ausencia de series de errores o de Jobs sin ejecuciones recientes no se trata como falla.
- **T11.2:** recepción efectiva de notificaciones de Cloud Monitoring en el correo de infraestructura del Club. No se provocaron fallos de Cloud SQL.
- **T11.3:** política temporal equivalente a HTTP 5xx con 4xx; ocho solicitudes sin autenticación, todas HTTP 401; umbral superado; notificación a las 18:49 hora argentina; política temporal eliminada. No se provocaron 5xx ni se disparó la política permanente HTTP 5xx.
- **T11.4:** Job temporal `federala-prod-alerttest-fail`, cuenta `federala-prod-alerttest` sin roles, comando `node -e "process.exit(1)"`; ejecución `federala-prod-alerttest-fail-l8bzq` con exit 1; la política temporal detectó `completed_execution_count` con `result = failed`; notificación a las 19:02 hora argentina. No se ejecutó el Job de vencimientos ni se activó Scheduler.
- **T11.4.B:** limpieza de políticas temporales, Job y cuenta de prueba. Inventario posterior: 9 políticas permanentes, 0 temporales, Jobs `federala-prod-migrate` y `federala-prod-expirations`, sin identidad temporal residual.
- Último apply verificado: 68 recursos. `/health` productivo con HTTP 200.

No se proporcionaron IDs de incidente; no se inventaron.

#### Pendientes

- `plan` y `apply` del operador. Plan esperado: 2 a crear (`google_monitoring_uptime_check_config.api[0]` y `google_monitoring_alert_policy.uptime[0]`), 0 a modificar y 0 a destruir. Tras el apply: 70 recursos, 10 políticas permanentes y 1 uptime check, a confirmar con el plan real. Antes, verificar `alert_email` y la posible diferencia en el nombre de la revisión de la API (README, *Procedimiento del próximo apply*).
- Validación operativa del uptime: recurso creado, series `check_passed` y política presente. No forzar una caída de la API.
- Validación de la alerta de Scheduler cuando se autorice activarlo.
- Cloud SQL, latencia y memoria siguen sin disparo intencional.

#### Evidencia / archivos relacionados

- `infra/terraform/environments/prod/monitoring.tf`
- `infra/terraform/environments/prod/README.md` (secciones *Cloud Monitoring (T11)*, *Procedimiento del próximo apply* y *Pendientes antes del Go-Live*)
- `docs/cloud/inicializacion-administrador.md` y `docs/architecture/identidad-y-acceso.md` (estado de `federala-prod-admin-bootstrap`)
- `Backend/src/app.ts` (`GET /health`)
- AI-076 (T11 original)

**Ajustes de la revisión de la PR #466 (26/12/2026), asistidos por Claude Code (Opus 5.6):** estado de los recursos ya aplicados, límites y tiempos del uptime check, costo de las políticas y controles previos al `plan`. Solo documentación, sin acceso a GCP.

**Cierre de T11 (31/12/2026), documentado con asistencia de Claude Code (Opus 5.6).** Evidencias operativas aportadas por el responsable de infraestructura, no verificadas por la IA:

- **T11.5.D:** `apply` con `2 added, 0 changed, 0 destroyed`. Creó `google_monitoring_uptime_check_config.api[0]` (`federala-prod-api-health-RADyFZI3AKM`) y `google_monitoring_alert_policy.uptime[0]` (`9576411766255191732`). El estado pasó de 68 a 70 recursos. Después: `/health` satisfactorio, misma revisión de la API y Scheduler pausado.
- **T11.5.E:** configuración del chequeo y de la política, vínculo entre ambos y canal verificados. Inventario: 10 políticas permanentes habilitadas, 1 uptime check y ninguna política temporal. Tres series de `check_passed` (`usa-virginia`, `eur-belgium`, `sa-brazil-sao_paulo`) con 6 muestras cada una y último resultado satisfactorio en las tres. No se acredita el resultado de las 18 muestras.
- **Pendientes que se cierran:** `plan`, `apply` y validación operativa del uptime.
- **Siguen abiertos:** la validación de la alerta del Scheduler, que está pausado, y el disparo de las políticas permanentes, no ensayado. No se provocó una caída de la API, errores 5xx ni fallos de Cloud SQL.

La decisión técnica no cambia. El detalle está en el README del stack, *Cloud Monitoring (T11)*.

### AI-084 — Ventas con la financiación en revisión en el reporte de cuotas vencidas (#436)

**Fecha:** 2026-12-26
**Área:** Backend / Reportes, Pagos; Frontend / Reportes y Pagos; OpenAPI
**Herramientas:** Claude Code (Opus 5.6)

#### Problema

El reporte de cuotas vencidas filtraba los planes por `estadoPlan = VIGENTE` y no miraba si la financiación de la venta requería revisión (M3, AI-063). Una venta con dos planes vigentes sumaba las cuotas de los dos, y una con el plan o la cadena de versiones incoherentes informaba como deuda un importe que la pantalla de pagos presenta como no confirmado. El Excel y el resumen con IA heredaban ese saldo. AI-063 lo había dejado registrado como limitación.

#### Prompt / intención

Implementar la Issue #436: excluir del saldo, las cantidades, los tramos y las filas toda venta en revisión, listarla aparte con su motivo y usar la misma regla que la pantalla de pagos. Fuera de alcance: conciliar los datos (#315), activar el índice `PlanPago_ventaId_vigente_key`, crear migraciones y cambiar qué se considera en revisión.

#### Propuesta generada por IA

- **Una sola regla:** la decisión de `evaluarBaseFinanciacion` se extrae a una función pura, `decidirBaseFinanciacion` (`pago.shared.ts`), que recibe los datos ya leídos. La usan la evaluación de una venta, con la misma firma y las mismas consultas que antes, y la evaluación por lote.
- **Evaluación por lote:** `evaluarBasesFinanciacion` resuelve todas las ventas del reporte con cinco consultas fijas, sin depender de cuántas ventas haya, y ninguna si no hay ventas. Alternativa descartada: llamar a la evaluación individual por venta (cinco consultas por cada una).
- **Lectura consistente:** las cuotas y la evaluación se leen en una transacción `REPEATABLE READ` de solo lectura. Con el nivel por defecto cada consulta ve un estado distinto, y una corrección de monto confirmada entre dos de ellas marcaba en revisión a una venta coherente.
- **Vigencia:** el reporte selecciona las cuotas por `esVigente`, el mismo dato que usan la pantalla de pagos y la causa `MULTIPLES_PLANES_VIGENTES`, en lugar de `estadoPlan`. Se revisaron las escrituras del backend y ninguna los deja distintos.
- **Sin importes:** `ventasEnRevision` trae la venta, el lote, la fracción, la causa y el enlace a sus pagos, sin datos del comprador. No informa un importe, ni siquiera estimado, porque la deuda no es determinable: con dos planes vigentes no hay criterio para elegir uno, y con una cadena incoherente el saldo de las cuotas no es confiable.
- **Resumen con IA:** el modelo recibe solo la cantidad de ventas en revisión, sin identificadores ni datos personales, y la instrucción de no presentarlas como deuda.

#### Validación humana

La regla de negocio, el alcance y los criterios (función compartida, evaluación por lote, lectura consistente, listado sin importes) se indicaron en la Issue #436 y en el pedido. La revisión del PR está pendiente.

#### Decisión adoptada

- Una venta en revisión, por cualquiera de las causas de M3, no suma en el reporte de cuotas vencidas, en su Excel ni en el resumen. El reporte y el Excel la listan en "Ventas en revisión" con el motivo.
- Se listan solo las ventas que habrían entrado al reporte con los filtros elegidos: con alguna cuota vencida con saldo de un plan vigente en la moneda consultada. No es un inventario de todas las ventas en revisión.
- La revisión se evalúa sobre todos los planes de la venta, en cualquier moneda.
- `ventasEnRevision` es obligatorio en la respuesta: vacío cuando no hay ventas en revisión.
- La verificación del seed de staging falla si una venta demo queda en revisión, porque dejaría de sumar en el reporte.
- **Cierra la limitación de AI-063** sobre el reporte de cuotas vencidas ("lista las cuotas de los dos planes de una venta con más de un vigente"). La entrada original no se modifica.

#### Pendientes

- Conciliar las ventas en revisión sigue siendo caso por caso (#315).
- Al activar `PlanPago_ventaId_vigente_key`, tres casos de `reportes.cuotasVencidas.int.test.ts` que insertan dos planes vigentes necesitan el tratamiento descripto en `Backend/migraciones-pendientes/README.md`.

#### Evidencia / archivos relacionados

- Backend: `src/services/pago.shared.ts`, `reporte.service.ts`, `reporte.excel.ts`, `reporteResumen.service.ts`, `aiSummary.service.ts`, `src/scripts/staging-seed/verify.ts`, `documents/documentacionApi.yaml`.
- Frontend: `src/components/Reportes/VistaCuotasVencidas.jsx`, `src/utils/causaRevision.js` (textos de las causas, compartidos con `src/pages/VentaPagosPage.jsx`).
- Documentación: RN-008 en `docs/domain/reglas-negocio.md` y `Backend/migraciones-pendientes/README.md`.
- Tests nuevos: `pago.basesFinanciacion.test.ts` (paridad entre la evaluación individual y la de lote en cada causa, y cantidad fija de consultas), `VistaCuotasVencidas.test.jsx` y casos nuevos en `reportes.cuotasVencidas.int.test.ts`. El de concurrencia falla si se quita el aislamiento `REPEATABLE READ`.
- Validación local: backend `typecheck` y `build`; unitarias 5.209/5.209 (143 suites); integración completa sobre PostgreSQL 17 descartable, 716/716 (43 suites); seed de staging aplicado y verificado en una base local descartable. Frontend: Vitest 767/767 (72 archivos), `lint:baseline` sin errores nuevos, `test:preparation` 9/9 y `build`. Sin recorrido manual en navegador ni pruebas en staging.

### AI-085 — Ventas por período en una sola moneda (#446)

**Fecha:** 2026-12-29
**Área:** Backend / Reportes; Frontend / Reportes; OpenAPI
**Herramientas:** Claude Code (Opus 5.6)

#### Problema

El reporte de ventas por período mostraba las tarjetas y las barras solo para las ventas en USD, y las de ARS en un aviso aparte, sin comparación visual. La tabla mezclaba filas de las dos monedas. Una venta en pesos no se podía analizar igual que una en dólares, y el Excel y el resumen con IA repetían esa asimetría.

#### Prompt / intención

Implementar la Issue #446: pedir el reporte en una sola moneda y mostrar las mismas tarjetas, barras y tabla para cualquiera de las dos, con el mismo criterio en el Excel y en el resumen. Fuera de alcance: tipo de cambio, conversiones, una vista consolidada, los reportes de cuotas vencidas e inventario, y excluir del reporte de ventas las que tienen la financiación en revisión (#436 es solo de cuotas vencidas).

#### Propuesta generada por IA

- **Filtro en la consulta:** `moneda` entra en el `where` sobre `Venta.moneda`, en lugar de traer todas las ventas y separarlas en memoria. Tarjetas, período anterior y filas salen del mismo conjunto.
- **Moneda de la respuesta:** el reporte informa `moneda` en la raíz y la pantalla formatea con ella, no con la del selector. Si se mueve el selector después de generar, los montos no cambian hasta el próximo Generar.
- **Selector compartido:** `SelectorMoneda` se extrae de la vista de cuotas vencidas sin cambiar su comportamiento, y las monedas pasan a una constante de `etiquetas.js`.
- **Resumen:** el modelo recibe la moneda de las ventas junto con sus cifras, y la instrucción de no comparar ni combinar ventas con cuotas vencidas: aunque compartan moneda, una es la pactada de la venta y la otra la del plan, y pueden no corresponder a las mismas ventas.

#### Validación humana

La ruptura del contrato, el filtro obligatorio sin valor por defecto, la moneda pactada como criterio y el alcance se decidieron en la Issue #446 y en el pedido. La revisión del PR está pendiente.

#### Decisión adoptada

- **Ruptura del contrato, sin período de compatibilidad:** `GET /api/reportes/ventas` deja de devolver `montoUSD`, `montoUSDAnterior` y `otrasMonedas`. Las tarjetas traen `monto` y `montoAnterior`, y la respuesta suma `moneda`. El único consumidor es el frontend del Club, que cambia en el mismo PR.
- **`moneda` obligatoria** (`USD` o `ARS`) en el JSON y en el .xlsx: sin ella, o con otro valor, 400 en ese campo. El USD por defecto es solo del selector de la pantalla.
- **Excel:** el nombre incluye la moneda, `reporte-ventas_<MONEDA>_<desde>_a_<hasta>_corte-<corte>.xlsx`, para que dos exportaciones del mismo período no se confundan. La moneda figura también en Parámetros, en el título de la columna de monto y en Totales.
- **Resumen con IA:** `moneda` del pedido, que antes elegía solo las cuotas vencidas, ahora elige también las ventas. `ventasOtrasMonedas` se elimina: quien quiera las dos monedas pide dos resúmenes.
- **Reemplaza en parte entradas anteriores**, que no se modifican:
  - AI-020: las tarjetas solo en USD, `otrasMonedas` y las filas de cualquier moneda. Siguen vigentes la fecha de cada tarjeta, los estados exigidos, el período anterior y los días de Buenos Aires.
  - AI-028: las tarjetas en USD y el aviso de otras monedas. Sigue vigente que no se consulta nada hasta pulsar Generar.
  - AI-067: en su sección "Reportes e IA", la separación entre `ventas` en USD y `ventasOtrasMonedas`. Sigue vigente `Venta.moneda` como fuente de la moneda.

#### Pendientes

- Backend y frontend se despliegan juntos. Una pestaña abierta con el frontend anterior recibe un 400 en Ventas por período hasta recargar.

#### Evidencia / archivos relacionados

- Backend: `src/validations/reporte.validation.ts`, `src/services/reporte.service.ts`, `reporte.excel.ts`, `reporteResumen.service.ts`, `aiSummary.service.ts`, `src/scripts/staging-seed/verify.ts`, `documents/documentacionApi.yaml`.
- Frontend: `src/components/Reportes/VistaVentas.jsx`, `SelectorMoneda.jsx`, `etiquetas.js`, `VistaCuotasVencidas.jsx`, `PanelResumen.jsx`, `src/lib/api/reportes.js`, `src/pages/Reportes.css`.
- Documentación: RN-008 en `docs/domain/reglas-negocio.md`.
- Tests nuevos: `VistaVentas.test.jsx`, `SelectorMoneda.test.jsx`, `reportes.test.js` y casos de ARS y USD en los tests de servicio, rutas, Excel, resumen, OpenAPI e integración, entre ellos una venta en USD con plan en ARS, que cuenta solo en el reporte en USD.
- Validación local: backend `typecheck` y `build`; unitarias 5.225/5.225 (143 suites); integración sobre PostgreSQL 17 descartable, 717/718 en la corrida completa (43 suites): la falla era de un test de esta entrega, que consultaba en USD una venta en ARS, y pasó al corregirlo y repetir las cinco suites que usan el reporte (105/105); seed de staging aplicado y verificado en una base local descartable, con ventas en las dos monedas. Frontend: Vitest 777/777 (75 archivos), `lint:baseline` sin errores nuevos, `test:preparation` 9/9 y `build`. Sin recorrido manual en navegador ni pruebas en staging.

### AI-086 — T11.5.C.3: convergencia de Terraform productivo con el CD y con los valores predeterminados de GCP

**Fecha:** 2026-12-30
**Área:** Cloud / Infraestructura como código / CI/CD
**Herramientas:** Claude Code (Opus 5.6)

#### Problema

El plan para aprovisionar el uptime check (AI-083) proponía 2 recursos a crear y otros 2 a modificar, ajenos a ese objetivo: quitar el nombre de revisión que el CD dejó en la API (`federala-prod-api-00002-pun` → `null`) y agregar al Scheduler un `retry_config` con `retry_count = 0` que GCP no devuelve. Aplicarlo habría creado una revisión de la API sin necesidad.

#### Prompt / intención

Corregir las dos diferencias de forma acotada en `run.tf`, documentar límites y registrar la decisión. Sin `plan`, `apply`, comandos contra GCP, cambios en workflows o scripts, commits ni PR.

#### Propuesta generada por IA

- **API:** agregar solo `template[0].revision` a `ignore_changes`. El CD usa `gcloud run deploy --tag=candidate`, y con `--tag` gcloud fija el nombre. En el provider 8.12.0 el atributo es `Optional` y no `Computed`: si no se declara, el plan propone borrarlo.
- **Scheduler:** quitar `retry_config`. El provider descarta un `retry_count` en cero al armar la petición, así que el bloque nunca llega a GCP como valor y la diferencia reaparecería después de cada `apply`.
- **Alternativas descartadas:** ignorar `template` completo (oculta cambios de configuración y seguridad); fijar o generar un nombre de revisión en Terraform (crea revisiones sin cambios reales y compite con el CD); aceptar la diferencia y aplicar (reaparece en cada deploy); `ignore_changes` sobre `retry_config` (oculta cambios externos en los reintentos).

#### Validación humana

El responsable aportó las evidencias de T11.5.C.1 y T11.5.C.2, el alcance y las restricciones. La IA no accedió a GCP ni reprodujo el plan. La revisión de este cambio está pendiente.

#### Decisión adoptada

- El nombre de revisión de la API pertenece al CD, junto con la imagen y el tráfico. Terraform conserva la configuración estructural y de seguridad.
- Un cambio de plantilla desde Terraform requiere quitar temporalmente `template[0].revision` de `ignore_changes` y un plan específico. Si no, se reenvía el nombre existente y Cloud Run puede responder 409 ([issue #13410](https://github.com/hashicorp/terraform-provider-google/issues/13410)). Incluye la rotación de secretos, cuyo procedimiento se ajustó.
- La política del Scheduler sigue siendo cero reintentos, ahora por los valores predeterminados de GCP. Antes de activarlo es obligatorio comprobar `retryCount` y `maxRetryDuration`.
- La decisión cubre estas dos diferencias. No autoriza a ignorar otras derivas.

#### Validaciones realizadas

- Lectura del código del provider `hashicorp/google` 8.12.0 (`resource_cloud_run_v2_service.go` y `resource_cloud_scheduler_job.go`), del issue #13410 y de la documentación de Cloud Scheduler.
- Con Terraform 1.17.3, la versión de Infra CI, y un `TF_DATA_DIR` temporal: `terraform fmt -check -recursive`, `terraform init -backend=false -lockfile=readonly` y `terraform validate`, sin errores. `git diff --check` sin observaciones. Sin `plan` ni `apply`.

#### Pendientes

- Plan real del responsable. Hipótesis: 2 a crear (`google_monitoring_uptime_check_config.api[0]` y `google_monitoring_alert_policy.uptime[0]`), 0 a modificar y 0 a destruir.
- El procedimiento para cambiar la plantilla no se probó en este proyecto. Tampoco la detección de un `retry_config` cargado por fuera de Terraform.

#### Evidencia / archivos relacionados

- `infra/terraform/environments/prod/run.tf`
- `infra/terraform/environments/prod/README.md` (*Convergencia con el CD y con GCP*, *Rotación de secretos* y *Procedimiento del próximo apply*)
- `.github/scripts/cd/deploy-api-candidate.sh` y `promote-api.sh` (sin cambios)
- AI-076, AI-083

**Verificación posterior (31/12/2026), documentada con asistencia de Claude Code (Opus 5.6).** Evidencias aportadas por el responsable de infraestructura, no verificadas por la IA:

- El plan generado después del merge del PR #469 propuso 2 a crear, 0 a modificar y 0 a destruir: se confirmó la hipótesis de esta entrada.
- **T11.5.C.7:** 7 derivas administrativas anteriores y 7 actuales, idénticas; ninguna adicional por revisar.
- El `apply` de ese plan (T11.5.D, AI-083) no modificó la API ni el Scheduler.

La corrección queda demostrada para ese plan, no para cualquier plan futuro. Siguen sin probarse el procedimiento para cambiar la plantilla de la API y la detección de un `retry_config` cargado por fuera. La comprobación de reintentos antes de activar el Scheduler sigue siendo obligatoria. Todavía no se generó un plan posterior al `apply`.
