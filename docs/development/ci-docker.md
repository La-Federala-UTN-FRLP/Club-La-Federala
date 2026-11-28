# CI de imágenes Docker (GitHub Actions)

Workflow: [`.github/workflows/docker-ci.yml`](../../.github/workflows/docker-ci.yml).

## Qué imágenes se construyen

`Backend/Dockerfile` (contexto `Backend/`) produce los dos artefactos que se despliegan en Cloud Run:

| Target | Etiqueta local en el CI | Uso | Comando |
|---|---|---|---|
| `runtime` | `federala-ci/backend:runtime` | Servicio web **y** Job de vencimientos (misma imagen, otro comando) | `node dist/server.js` / `node dist/jobs/runExpirations.js` |
| `migrate` | `federala-ci/backend:migrate` | Cloud Run Job de migraciones | `prisma migrate deploy` |

Las dos se construyen para `linux/amd64`, que es lo que ejecuta Cloud Run y la plataforma de las imágenes de staging. `frontend/Dockerfile` no se valida: es un entorno de desarrollo (`npm run dev`), y el frontend se publica como estático en Firebase Hosting (ver [CI del frontend](ci-frontend.md)).

## Cuándo se ejecuta

En cada pull request hacia `main` que modifique alguna entrada del build: `Backend/Dockerfile`, `Backend/.dockerignore`, `package.json`, `package-lock.json`, `tsconfig.json`, `prisma/**`, `scripts/copy-prisma-generated.cjs`, `src/**` o el propio workflow. Los cambios que solo tocan tests, documentación o el frontend no lo disparan. Si el Dockerfile empieza a copiar otra ruta, hay que agregarla al filtro.

Concurrencia propia por PR: un commit nuevo cancela la ejecución anterior sin afectar a Backend CI ni Frontend CI.

## Qué valida

| Paso | Comprobación |
|---|---|
| Build runtime / migrate | `docker build --platform linux/amd64 --target …` con el Docker del runner, sin actions extra. El segundo build reutiliza del caché local los stages compartidos. |
| Metadatos | Plataforma `linux/amd64`, usuario `node` y CMD esperado en las dos imágenes. Ninguna declara variables sensibles en `ENV` y el historial no conserva las URLs dummy del stage `build`. |
| Contenido de runtime | No corre como root, Node 24, `NODE_ENV=production`, `dist/server.js`, `dist/jobs/runExpirations.js`, cliente Prisma con el engine `debian-openssl-3.0.x` y carga del cliente. No tiene Prisma CLI (decisión de AI-023), ni `src`, `tests` o `prisma`, ni archivos sensibles. |
| Contenido de migrate | No corre como root, Prisma CLI y `@prisma/client` 6.18.0, `schema.prisma`, la misma cantidad de migraciones que el repositorio y ningún archivo sensible. |
| PostgreSQL 17 descartable | Red `--internal` creada para el job, `postgres:17-alpine` con credenciales ficticias, versión impresa y base vacía (0 tablas). |
| Migraciones | La imagen `migrate` aplica todas las migraciones, y los nombres en `_prisma_migrations` coinciden uno a uno con `Backend/prisma/migrations`. |
| Reejecución | La segunda ejecución informa `No pending migrations to apply` y no hay nombres duplicados. |
| Job de vencimientos | La imagen `runtime` con `node dist/jobs/runExpirations.js` contra la base migrada termina con exit 0. Prueba que el cliente Prisma del runtime se conecta a PostgreSQL. |
| Arranque y `/health` | La imagen `runtime` arranca **sin red** con configuración de producción ficticia, `/health` responde `200 {"status":"ok"}` con `Cache-Control: no-store` y, ante SIGTERM, el proceso termina con exit 0. |
| Limpieza | `if: always()`: borra el contenedor web, el de PostgreSQL y la red de la prueba. |

La inspección busca nombres de archivo típicos de secretos (`.env*`, `*.pem`, `*.key`, credenciales de Google, `.npmrc`, `.git`) en `/app`, `/home` y `/tmp`. No es una auditoría completa de secretos ni de vulnerabilidades: no escanea el contenido de los archivos ni las CVE de las capas.

## Configuración ficticia del smoke test

El servidor valida su entorno al arrancar (`src/config/env.ts`) y en producción exige `JWT_SECRET` de 32 caracteres o más, `FRONTEND_URL`, `DATABASE_URL` y un proveedor de storage. El arranque no se conecta a la base ni al storage: los clientes se crean al primer uso y `/health` no los toca. El contenedor web recibe:

- `JWT_SECRET` aleatorio (`openssl rand -hex 32`), que solo vive en ese contenedor;
- `FRONTEND_URL=https://frontend.example.invalid` y `DATABASE_URL` hacia `db.example.invalid`, en dominios `.invalid`, que nunca resuelven;
- `STORAGE_PROVIDER=gcs` con `GCS_BUCKET=federala-ci-dummy`, sin credenciales: con `--network none` no podría llegar a Google aunque lo intentara.

No se agregan variables a la imagen, no se relajan validaciones y no se modifica el servidor.

## Aislamiento

- Las imágenes se construyen con el Docker del runner y quedan solo en el runner. No hay `docker login`, `docker push`, Artifact Registry, secretos ni permisos OIDC (`contents: read`).
- La base, las migraciones y el Job corren en una red `--internal`, sin salida a Internet. El servidor web corre con `--network none`. No se publican puertos.
- `DATABASE_URL` y `DIRECT_URL` apuntan solo al contenedor `fed-ci-pg` de la prueba. No se usan seeds ni datos de staging.
- Los nombres `fed-ci-*` y `federala-ci/*` son exclusivos de la prueba. No se ejecuta `prune` ni se borran recursos ajenos.

## Relación con Backend CI

[Backend CI](ci-backend.md) valida el código con las dependencias de desarrollo: tipos, tests unitarios y de integración. Docker CI valida los artefactos que se despliegan: que el Dockerfile construye, que las imágenes tienen lo que deben y no lo que no deben, y que las migraciones, el Job y el servidor funcionan desde la imagen. Un cambio en `Backend/src` dispara los dos.

## Por qué no se publican imágenes en los PR

Un PR puede venir de una rama sin revisar. Publicar exigiría credenciales de Google Cloud en el workflow y dejaría en el registro imágenes que nadie aprobó. El CI solo demuestra que la imagen se puede construir y funciona. Construir la imagen definitiva, etiquetarla con el SHA, publicarla y desplegarla corresponde al CD de **G5.4**, que además incluye:

- Workload Identity Federation y Artifact Registry;
- escaneo de vulnerabilidades, SBOM y procedencia de las imágenes publicadas;
- despliegue de Cloud Run y ejecución de los Jobs de migraciones y vencimientos sobre staging.

## Reproducir localmente

Desde la raíz del repo, con Docker. Usa los mismos nombres que el CI: no correrlo en paralelo con otra prueba que los use.

```bash
docker build --platform linux/amd64 --target runtime -t federala-ci/backend:runtime Backend
docker build --platform linux/amd64 --target migrate -t federala-ci/backend:migrate Backend

docker network create --internal fed-ci-net
docker run -d --name fed-ci-pg --network fed-ci-net -e POSTGRES_USER=federala_ci \
  -e POSTGRES_PASSWORD=federala_ci -e POSTGRES_DB=federala_ci postgres:17-alpine
until docker exec fed-ci-pg pg_isready -h 127.0.0.1 -U federala_ci -d federala_ci; do sleep 1; done
URL="postgresql://federala_ci:federala_ci@fed-ci-pg:5432/federala_ci?schema=public"
docker run --rm --network fed-ci-net -e CHECKPOINT_DISABLE=1 -e DATABASE_URL="$URL" -e DIRECT_URL="$URL" federala-ci/backend:migrate
docker run --rm --network fed-ci-net -e DATABASE_URL="$URL" federala-ci/backend:runtime node dist/jobs/runExpirations.js

docker run -d --name fed-ci-web --network none -e JWT_SECRET="$(openssl rand -hex 32)" \
  -e FRONTEND_URL=https://frontend.example.invalid -e DATABASE_URL=postgresql://ci:ci@db.example.invalid:5432/ci \
  -e STORAGE_PROVIDER=gcs -e GCS_BUCKET=federala-ci-dummy federala-ci/backend:runtime
docker exec fed-ci-web node -e "fetch('http://127.0.0.1:3000/health').then(r => r.text()).then(console.log)"

docker rm -f fed-ci-web fed-ci-pg && docker network rm fed-ci-net
docker image rm federala-ci/backend:runtime federala-ci/backend:migrate
```

En Git Bash sobre Windows, exportar `MSYS_NO_PATHCONV=1` antes de correrlo.

## Evidencia de validación

1. **Validación local** (2026-11-28, Docker 28.4.0 / Buildx 0.28.0 en Docker Desktop, sobre main `6cc1887` integrado):
   - Build en frío (`--no-cache`): `runtime` en 263 s y `migrate` en 150 s, reutilizando stages. Con caché, unos 5 s. Tamaños: `runtime` 167,5 MB y `migrate` 211,0 MB.
   - Los `run` del workflow, extraídos del YAML y ejecutados con `bash -e` como en el runner, pasaron todos. Resultados: 69 migraciones aplicadas e iguales al repositorio; reejecución sin pendientes (69 filas, 69 distintas); Job con exit 0; `/health` con `200 no-store {"status":"ok"}`; exit 0 tras SIGTERM; la limpieza no dejó recursos.
   - Pruebas negativas con imágenes derivadas: root, `.env` en `/app`, `node_modules/prisma` y credenciales ADC en `/home/node`. Las cuatro hicieron fallar el paso correspondiente. Una falla real durante el desarrollo comprobó que la limpieza corre igual.
2. **Ejecución remota en GitHub Actions:** pendiente. Recién con esa corrida en el PR se puede afirmar que el workflow pasa en GitHub.

## Riesgos y limitaciones

- Sin caché entre ejecuciones: cada PR construye en frío (en Docker Desktop, unos 7 min las dos imágenes; en el runner se estima menos). Un caché remoto (`type=gha`) exige actions de Buildx y caché, y se evaluará si el tiempo lo justifica.
- La imagen base `node:24-bookworm-slim` y `postgres:17-alpine` se usan por tag, no por digest: el CI valida la base vigente el día de la ejecución.
- La imagen construida en el PR no es la que se despliega: G5.4 la reconstruye o la promueve. La reproducibilidad depende del lockfile y de la base.
- No hay escaneo de vulnerabilidades de las imágenes (corresponde a G5.4 o B5).
- La ejecución contra la base valida que las migraciones aplican desde cero, no sobre los datos de staging.
- La action `checkout` se fija por major (`@v7`), no por SHA.
