# 📂 Backend - Club de Campo La Federala

Este directorio contiene la parte **Backend** del sistema de gestión del Club de Campo *La Federala*.  
Se implementa con **Node.js + TypeScript + Prisma ORM**, siguiendo una arquitectura modular y escalable.

---

## 🗂️ Estructura de carpetas

### `documents/` [https://github.com/justinasmith1/UTN-DS25-Grupo01/tree/main/Backend/documents]
Carpeta utilizada para almacenar documentos de referencia relacionados al proyecto.
- `MetodosDashboard.jpeg` / `MetodosSidePanel.jpeg`: capturas de interfaz y propuestas de diseño.
- `RelevamientoAPIs-Backend.pdf`: documento de relevamiento de APIs.
- `documentacionApi.yaml`: **contrato de la API** (OpenAPI 3.0.3): 84 operaciones `/api` + `GET /health`. `tests/unit/openapi/openapi.contract.test.ts` verifica que coincida con las rutas reales, su seguridad y sus roles; `tests/unit/openapi/reportes.openapi.contract.test.ts` valida respuestas reales de los reportes de inventario y ventas contra sus schemas.

### `link a Documentacion API en Swagger`[https://app.swaggerhub.com/apis-docs/clubdecampolf/api-club-de-campo-la-federala/1.0.12]

Copia externa publicada antes del freeze; puede estar desactualizada. La fuente de verdad es `documents/documentacionApi.yaml`.

---

### `prisma/` [https://github.com/justinasmith1/UTN-DS25-Grupo01/tree/main/Backend/prisma]
Contiene todo lo relacionado con **Prisma ORM**:
- `schema.prisma`: definición del modelo de datos y las relaciones.
- `migrations/`: historial de migraciones generadas por Prisma.

---

### `src/` [https://github.com/justinasmith1/UTN-DS25-Grupo01/tree/main/Backend/src]
Código fuente del backend. Aquí se concentra toda la lógica de negocio y configuración.

#### `config/` [https://github.com/justinasmith1/UTN-DS25-Grupo01/tree/main/Backend/src/config]
- `env.ts`: contratos **WebEnv** y **JobEnv** (Zod), parsing y tipos.
- `loadEnv.ts`: carga `Backend/.env` local sin sobrescribir env inyectada.
- `bootstrapWeb.ts`: carga + validación web antes de importar la app.
- `prisma.ts`: inicializa y exporta la conexión de **Prisma Client** para ser reutilizada en los servicios.

#### `controllers/` [https://github.com/justinasmith1/UTN-DS25-Grupo01/tree/main/Backend/src/controllers]
Controladores que reciben las solicitudes HTTP y delegan la lógica al servicio correspondiente.  
Ejemplos:
- `inmobiliaria.controller.ts`
- `lote.controller.ts`
- `reserva.controller.ts`
- `usuario.controller.ts`
- `venta.controller.ts`


#### `middlewares/` [https://github.com/justinasmith1/UTN-DS25-Grupo01/tree/main/Backend/src/middlewares]
Funciones intermedias que se ejecutan antes o después de los controladores:
- `error.middleware.ts`: manejo centralizado de errores.
- `logger.middleware.ts`: registro estructurado (JSON) de peticiones con request ID (`X-Request-Id`); ver `docs/cloud/g5/observabilidad-finops.md`.
- `validation.middleware.ts`: validación de datos entrantes.

#### `routes/` [https://github.com/justinasmith1/UTN-DS25-Grupo01/tree/main/Backend/src/routes]
Definición de las rutas de la API y su asociación con los controladores:
- `inmobiliaria.routes.ts`
- `lote.routes.ts`
- `reserva.routes.ts`
- `usuario.routes.ts`
- `ventas.routes.ts`

#### `services/` [https://github.com/justinasmith1/UTN-DS25-Grupo01/tree/main/Backend/src/services]
Implementación de la lógica de negocio y acceso a datos mediante Prisma.  
Ejemplos:
- `inmobiliaria.service.ts`
- `lote.service.ts`
- `reserva.service.ts`
- `usuario.service.ts`
- `venta.service.ts`

#### `types/` [https://github.com/justinasmith1/UTN-DS25-Grupo01/tree/main/Backend/src/types]
Definiciones de tipos y contratos de datos en **TypeScript**.
- `interfacesCCLF.d.ts`: interfaces compartidas dentro del backend.

#### `validations/` [https://github.com/justinasmith1/UTN-DS25-Grupo01/tree/main/Backend/src/validations]
Esquemas de validación (generalmente con **Zod** o librerías similares) para garantizar datos correctos antes de pasar al servicio.
- `inmobiliaria.validation.ts`
- `lote.validation.ts`
- `reserva.validation.ts`
- `usuario.validation.ts`
- `venta.validation.ts`

---

### `app.ts`
Compone y exporta la aplicación Express: middleware, CORS, rutas y manejo de errores. Expone `GET /health` (liveness). No ejecuta `listen`.

### `server.ts`
Lifecycle del proceso HTTP: valida **WebEnv** (`bootstrapWeb`), importa `app`, resuelve `PORT` validado y ejecuta `listen`. Registra `SIGTERM`/`SIGINT`. No programa tareas. El job de expiraciones es un proceso aparte (`src/jobs/runExpirations.ts`).

---

## Configuración y secretos

Copiar `Backend/.env.example` a `Backend/.env` con valores locales **no versionados**. En producción la plataforma inyecta variables de entorno; el código no depende de GCP Secret Manager.

### WebEnv (`npm run dev` / `npm start`)

Validado en `src/config/bootstrapWeb.ts` **antes** de abrir el puerto.

| Variable | Required | Default |
|---|---|---|
| `NODE_ENV` | sí (`development` \| `test` \| `production`) | — |
| `DATABASE_URL` | sí | — |
| `STORAGE_PROVIDER` | no | `supabase` (`supabase` \| `gcs`) |
| `SUPABASE_URL` | sí, si el proveedor es `supabase` | — |
| `SUPABASE_SERVICE_KEY` | sí, si el proveedor es `supabase` | — |
| `SUPABASE_BUCKET` | no, si el proveedor es `supabase` | `lotes-files` |
| `GCS_BUCKET` | sí, si el proveedor es `gcs` | — |
| `FRONTEND_URL` | sí si `NODE_ENV=production` | opcional en dev/test |
| `PORT` | no | `3000` |
| `SESSION_COOKIE_INSECURE_LOCAL` | no | `false` |

Reglas de validación (el proceso no arranca si fallan):

- `STORAGE_PROVIDER`: ausente o vacío equivale a `supabase`. Cualquier valor distinto de `supabase` o `gcs` es un error.
- Con `supabase`, `SUPABASE_URL` tiene que ser una URL y `SUPABASE_SERVICE_KEY` no puede estar vacía. `GCS_BUCKET` se ignora.
- Con `gcs`, `GCS_BUCKET` es el nombre del bucket (sin `gs://` ni barras). `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` y `SUPABASE_BUCKET` pueden omitirse.
- `SESSION_COOKIE_INSECURE_LOCAL`: `true` solo para desarrollo por HTTP (cookie de sesión sin `Secure`). En `production` el proceso no arranca con `true`.
- `FRONTEND_URL`: un único origin (sin path ni CSV); requerido en `production`.

La validación no abre un cliente de storage. Files elige el adaptador según `STORAGE_PROVIDER` y crea el cliente en la primera operación. Con `gcs` hacen falta Application Default Credentials y, para las URLs firmadas, `iam.serviceAccounts.signBlob`. Detalle en `docs/architecture/backend.md`.

Sesiones, contraseñas y límites del login: [identidad-y-acceso.md](../docs/architecture/identidad-y-acceso.md).

El cliente del proveedor activo se crea en la primera operación de storage, no al importar las rutas.

### JobEnv (`jobs:expirations*`)

Solo `DATABASE_URL`. No lee `STORAGE_PROVIDER`, `GCS_BUCKET` ni `SUPABASE_*`. Carga `.env` local + validación al inicio del runner CLI.

### Tooling Prisma

`prisma/schema.prisma` referencia `DATABASE_URL` y `DIRECT_URL`. `prisma validate`, las migraciones (`prisma migrate dev`, `prisma migrate deploy`) y los seeds usan ambas según el schema; `prisma generate` no las requiere (Prisma 6.18). El job **no** exige `DIRECT_URL` en runtime.

---

## Arranque

### Desarrollo

```bash
npm run dev
```

TypeScript con watcher (`ts-node-dev`) sobre `src/server.ts`.

### Producción

```bash
npm ci
npm run build
npm start
```

JavaScript compilado: `node dist/server.js`. El build genera Prisma Client, compila TypeScript y copia el cliente a `dist/generated/prisma`.

### Docker

- **Build sin `.env`:** el stage `build` corre `prisma generate` con `DATABASE_URL`/`DIRECT_URL` dummy solo en ese comando (no se conecta, no son secretos, no quedan en la imagen). El runtime recibe las URLs reales por entorno.
- **Base:** `node:24-bookworm-slim` (Node.js 24 LTS sobre Debian 12, distribución explícita).
- **Imagen productiva:** `Dockerfile` multi-stage; el stage final `runtime` contiene solo `dist` y dependencias de producción, corre como usuario sin privilegios y ejecuta `node dist/server.js`. El job usa la misma imagen con el comando `node dist/jobs/runExpirations.js`. No incluye Prisma CLI: el cliente generado en `dist/generated/prisma` trae su runtime y el query engine.
- **Migraciones:** el target `migrate` (Cloud Run Job) contiene dependencias de producción, Prisma CLI, el schema y `prisma/migrations`, sin la toolchain de build/test; corre `prisma migrate deploy` como usuario sin privilegios.
- **Desarrollo:** `docker-compose.yml` (raíz) usa el stage `deps` y `npm run dev` con el código montado por volumen. Es el entorno de desarrollo, no el runtime productivo.

## Health y shutdown

`GET /health` → `200` `{"status":"ok"}`. Solo liveness (proceso HTTP vivo). Sin sesión. No comprueba DB ni Supabase.

`SIGTERM` / `SIGINT` → drena HTTP, desconecta Prisma, `exitCode` 0. Si el cierre no termina en 10 s: salida forzada con código 1.

---

## Testing

- **Cómo ejecutar los tests**
  1. Instala las dependencias (`npm install`).
  2. Corre la suite completa con `npm test`.
  3. Para un archivo puntual utilizá `npm test -- nombre-del-archivo`.
  4. Integración contra PostgreSQL real (descartable): `TEST_DATABASE_URL=... npm run test:integration` (ver `docs/development/setup-local.md`). No forma parte de `npm test`.

- **Qué se está testeando**
  - Servicios de negocio (por ejemplo `lote.service`, `venta.service`) mediante mocks de Prisma.
  - Reglas de autorización y validaciones específicas de cada flujo.
  - Escenarios CRUD que incluyen caminos felices y manejo de errores (404, 403, etc.).
  - Contrato HTTP contra la app real (supertest): errores, autenticación, roles y tenant.
  - Guards de arquitectura y el inventario de la OpenAPI contra las rutas montadas.

---

## ⏰ Jobs de expiración

El proceso web (`npm run dev` / `npm start`) **no** programa ni ejecuta expiraciones. El scheduling queda a cargo de infraestructura externa (todavía no implementada en este repositorio). Hasta entonces, el job se corre a mano o como proceso one-shot compilado.

### Funcionalidad

- **Expirar Promociones**: marca promociones vencidas como inactivas y restaura estado/precio del lote.
- **Expirar Reservas**: marca reservas vencidas como `EXPIRADA` y restaura el estado del lote.
- **Expirar Prioridades**: marca prioridades `ACTIVA` vencidas como `EXPIRADA` y restaura el lote si sigue `CON_PRIORIDAD`. La escritura está condicionada a que la prioridad siga `ACTIVA`: no pisa una cancelación o finalización concurrente.

### Desarrollo / manual

```bash
npm run jobs:expirations
```

Ejecuta una vez con TypeScript (`ts-node`). Requiere `DATABASE_URL` (contrato JobEnv). Carga `Backend/.env` si existe, sin sobrescribir env ya inyectada. No usar contra una base productiva para pruebas.

### Productivo / artefacto compilado

```bash
npm run build
npm run jobs:expirations:prod
```

Equivale a `node dist/jobs/runExpirations.js`: una ejecución, disconnect de Prisma, `exit` 0 o 1. No abre HTTP ni PORT.

---

## 🚀 Flujo general de la aplicación
1. El **usuario** hace una petición HTTP → `routes/`.
2. La ruta invoca el **controller** correspondiente.
3. El controller delega la lógica al **service**.
4. El service interactúa con **Prisma Client** (`config/prisma.ts`) y devuelve los datos.
5. El **middleware** se encarga de validar, loggear o manejar errores según corresponda.

---

## Grupo 01 - Desarrollo de Software - S33
Egüen Agustina, Pascucci Agostina, Perez Nicolas, Smith Justina, Talavera Santiago