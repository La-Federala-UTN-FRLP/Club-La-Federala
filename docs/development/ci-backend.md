# CI del backend (GitHub Actions)

Workflow: [`.github/workflows/backend-ci.yml`](../../.github/workflows/backend-ci.yml).

## Cuándo se ejecuta

En cada pull request hacia `main` que modifique `Backend/**` o el propio workflow (apertura, nuevos commits y reapertura). Un commit nuevo en el mismo PR cancela la ejecución anterior. Los PRs que solo tocan el frontend o la documentación no lo disparan.

## Qué valida

Un único job en `ubuntu-24.04` con Node.js 24, desde `Backend/`, en este orden:

| Paso | Comando | Necesita base |
|---|---|---|
| Instalación reproducible | `npm ci` | no |
| Generación de Prisma Client | `npx prisma generate` | no |
| Validación del schema Prisma | `npx prisma validate` | no (usa la URL ficticia) |
| Tipos de la app y de los tests, sobre el cliente generado | `npm run typecheck` | no |
| Build productivo | `npm run build` | no |
| Tests unitarios y de contrato HTTP | `npm test` | no |
| Migraciones sobre la base descartable | `npx prisma migrate deploy` | sí |
| Tests de integración | `npm run test:integration` | sí |

Primero corren los pasos sin base, que son los más rápidos en fallar. Las migraciones van justo antes de la integración, que es lo único que las necesita.

Sobre los pasos de Prisma:

- `npm ci` ya genera el cliente desde el `postinstall` de `@prisma/client`, pero npm oculta esa salida y un fallo ahí no corta la instalación. `prisma generate` lo hace visible y falla si no puede generar.
- `prisma validate` no se conecta a la base, pero el datasource declara `DATABASE_URL` y `DIRECT_URL`. Ese step recibe `TEST_DATABASE_URL` en las dos.
- `npm run build` vuelve a ejecutar `prisma generate` (unos segundos). Es el contrato productivo del build y no se modifica para el CI.
- `CHECKPOINT_DISABLE=1` evita que Prisma CLI consulte su servicio de versiones.

## PostgreSQL temporal

- Service container `postgres:17-alpine`, creado para el job y destruido al terminar. No guarda datos entre ejecuciones.
- Los steps empiezan cuando el health check (`pg_isready`) da healthy. `prisma migrate deploy` falla si la base no responde.
- Conexión local al runner: `TEST_DATABASE_URL=postgresql://federala_ci:federala_ci@127.0.0.1:5432/federala_ci?schema=public`. Esas credenciales solo existen en ese contenedor: no son secretos ni sirven fuera del CI.
- `prisma validate` y `prisma migrate deploy` reciben `DATABASE_URL` y `DIRECT_URL` con ese valor solo en sus steps. Los tests de integración los configuran desde `TEST_DATABASE_URL` en `tests/integration/setup.ts`.
- Aplica las migraciones versionadas de `Backend/prisma/migrations`, sin crearlas ni modificarlas. No corre seeds.
- Usa un único usuario dueño de la base: los tests de integración vacían las tablas con `TRUNCATE`. Los roles con privilegios mínimos de staging (`federala_migrate` / `federala_app`) no se prueban acá.

## Cómo interpretar el resultado

- **Verde:** el código del PR instala desde el lockfile, genera Prisma Client, el schema es válido, compila, pasa los tests unitarios y de integración, y las migraciones versionadas (69 al 2026-11-28) se aplican desde cero sobre PostgreSQL 17.
- **Rojo:** abrir el step fallido en la pestaña *Checks* del PR. Un fallo en `migrate deploy` indica una migración que no aplica desde cero. Un fallo en integración apunta a constraints, locks o consultas que el mock no cubre.
- Mientras no se configure como check obligatorio en `main`, un rojo no bloquea el merge: lo evalúa la revisión del PR (ver [validaciones y CI](git-flow.md#validaciones-y-ci)).

## Qué no hace

- No despliega ni construye imágenes Docker.
- No accede a Google Cloud: sin `gcloud`, Workload Identity Federation ni secretos de GCP.
- No usa secretos del repositorio, credenciales de staging ni bases remotas.
- No usa `pull_request_target`. El token de GitHub es de solo lectura (`contents: read`) y el checkout no conserva credenciales.
- No valida el frontend.
- No llama a Vertex AI, Cloud Storage, Supabase ni Cloud SQL. Los tests que usan esos SDK los reemplazan con `jest.mock` (`@google/genai`, `@google-cloud/storage`, `@supabase/supabase-js`), y no hace falta configurar variables de JWT, observación de IP o Vertex: los tests inyectan su propia configuración (por ejemplo, `tests/support/http.ts`).

## Evidencia de validación

Tres niveles separados. Ninguno reemplaza al siguiente.

1. **Ejecución remota histórica.** El workflow original (sin los pasos explícitos de Prisma) pasó en GitHub sobre `2d289ba`, antes de integrar los cambios de main de G4: [run 46054271291](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/46054271291). `npm test` tardó 12 s en el runner.
2. **Validación local sobre la nueva base** (main `6cc1887` integrado, 2026-11-28):
   - Windows, Node 24.13.0: `npm ci`, `prisma generate`, `prisma validate`, `typecheck`, `build` y `npm test` (114 suites, 4155 tests) OK.
   - Linux (`node:24-bookworm-slim`, 4 CPUs, red Docker `--internal` sin salida a Internet, `postgres:17-alpine` recién creado y vacío): `prisma generate`, `prisma validate`, `typecheck` y `build` OK. `prisma migrate deploy` aplicó 69 migraciones y `test:integration` pasó 4 suites y 21 tests. En cada una de las dos corridas de `npm test`, un test distinto venció el timeout de 5 s (113 de 114 suites); los dos pasan aislados en milisegundos. Se atribuye a la contención de CPU de la VM local, que corre la suite entre 3 y 6 veces más lento que el runner.
3. **Ejecución remota del workflow actualizado:** pendiente. Recién con esa corrida en el PR se puede afirmar que el CI actualizado pasa en GitHub.

## Reproducir localmente

Con Node.js 24 y Docker, desde `Backend/`:

```bash
docker run -d --name fed-ci-pg -e POSTGRES_USER=federala_ci -e POSTGRES_PASSWORD=federala_ci \
  -e POSTGRES_DB=federala_ci -p 127.0.0.1:55432:5432 postgres:17-alpine
export TEST_DATABASE_URL="postgresql://federala_ci:federala_ci@127.0.0.1:55432/federala_ci?schema=public"

export CHECKPOINT_DISABLE=1
npm ci
npx prisma generate
DATABASE_URL="$TEST_DATABASE_URL" DIRECT_URL="$TEST_DATABASE_URL" npx prisma validate
npm run typecheck
npm run build
npm test
DATABASE_URL="$TEST_DATABASE_URL" DIRECT_URL="$TEST_DATABASE_URL" npx prisma migrate deploy
npm run test:integration

docker rm -f fed-ci-pg
```

Usar siempre una base descartable: los tests de integración la vacían.
