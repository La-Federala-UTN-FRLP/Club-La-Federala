# CI del frontend (GitHub Actions)

Workflow: [`.github/workflows/frontend-ci.yml`](../../.github/workflows/frontend-ci.yml).

## Cuándo se ejecuta

En cada pull request hacia `main` que modifique `frontend/**`, `firebase.json` (lo verifican los tests de preparación) o el propio workflow: apertura, nuevos commits y reapertura. Un commit nuevo en el mismo PR cancela la ejecución anterior. Su grupo de concurrencia es propio: no cancela ni espera al [CI del backend](ci-backend.md). Los PRs que solo tocan el backend o la documentación no lo disparan.

También lo invoca el [CD de staging](../cloud/g5/despliegue-continuo.md) (`workflow_call`) sobre `main`. Ahí no hay merge commit ni rama base, así que la comparación del baseline, que solo corre en `pull_request`, se reemplaza por un paso que exige `refs/heads/main` e informa que el baseline de `main` es la referencia. `lint:baseline` y `test:lint-baseline` corren igual. El CD compila además el build final de Hosting con la API real de staging (job `build-web`).

## Qué valida

Un único job en `ubuntu-24.04` con Node.js 24 (Vite 6 exige `>=22`), desde `frontend/`, en este orden:

| Paso | Comando | Qué asegura |
|---|---|---|
| Instalación reproducible | `npm ci` | Dependencias exactas de `frontend/package-lock.json`. |
| ESLint sin errores nuevos | `npm run lint:baseline` | Ningún error de ESLint fuera de la deuda heredada (ver abajo). |
| Baseline sin ampliaciones | `node scripts/lint-baseline.js --compare` contra el baseline de la rama base | El PR no agrega entradas ni aumenta cantidades del baseline. |
| Tests del baseline | `npm run test:lint-baseline` | El mecanismo de comparación sigue rechazando lo que debe (12 tests). |
| Tests de preparación | `npm run test:preparation` | Guard de Hosting, `firebase.json` y transporte HTTP con `fetch` simulado, sin red (9 tests). |
| Build | `npm run build` | El build genérico documentado en CONTRIBUTING y README compila. |
| Guard de Hosting sin URL | `npm run build:hosting`, sin `VITE_API_BASE_URL` | Tiene que fallar con el mensaje del guard: comprueba que `vite.config.js` sigue conectado a `config/hosting.js`. |
| Build de Hosting | `npm run build:hosting` con la API ficticia | El artefacto que se publicaría en Firebase Hosting compila con el contrato de G4. |
| Verificar artefacto | `grep` sobre `dist/assets` | El bundle contiene la URL ficticia y `dist/index.html` existe. |

Se mantienen los dos builds. Usan el mismo compilador, pero validan contratos distintos: el genérico lee `.env.production` y es el que indican CONTRIBUTING y el README, y el de Hosting ignora los `.env`, aplica el guard y produce el artefacto de Firebase. Cada uno tarda unos 15 s.

## Baseline de ESLint

`npm run lint` (`eslint .`) falla por deuda previa: 112 errores y 50 warnings al 2026-11-28, los mismos que registra G4 en [T2](../cloud/g4/t2-frontend.md). El lint masivo está fuera de alcance hasta después de Cloud ([freeze pre-Cloud](../architecture/freeze-pre-cloud.md)). El criterio que ya se aplicaba a mano en los PRs ("mismos hallazgos que en `main`, comparados regla por regla") ahora lo aplica el CI:

- `frontend/eslint-baseline.json` lista los errores heredados por **archivo + regla + mensaje**, con su cantidad. No incluye la línea, así que editar otras partes del archivo no lo rompe.
- `scripts/lint-baseline.js` corre ESLint con la configuración del proyecto y falla si alguna combinación archivo + regla + mensaje aparece más veces que en el baseline. Corregir un error heredado no habilita uno nuevo: `'useRef' is defined but never used` y `'b3Unused' is assigned a value but never used` son claves distintas aunque sean del mismo archivo y la misma regla.
- Los errores fatales (parseo) nunca se aceptan, y una configuración de ESLint rota o un baseline inválido hacen fallar el paso. Un baseline es inválido si tiene entradas duplicadas, campos vacíos o cantidades que no son enteros positivos: así no puede aceptar errores por un `count` mal escrito.
- Los warnings no bloquean, igual que en `npm run lint`. Los reportes del propio ESLint sin regla (por ejemplo, una directiva `eslint-disable` sin uso) se tratan según su severidad, no como errores fatales.
- Si un PR corrige deuda, el CI pasa y avisa. `npm run lint:baseline -- --prune` quita del baseline lo corregido; nunca agrega entradas y se niega si hay errores nuevos.
- **Protección automática:** el CI compara el baseline del PR con el de la rama base (el primer padre del merge commit del PR) y falla si agrega una entrada o aumenta una cantidad. El PR que introduce el baseline no tiene contra qué compararse y el paso lo informa con un aviso.
- **Revisión humana obligatoria:** un PR puede modificar `scripts/lint-baseline*.js`, `eslint.config.js` (desactivar reglas o ignorar archivos) o agregar comentarios `eslint-disable`. El CI corre el código del propio PR, así que esos cambios solo los detecta la revisión. Cualquier cambio en esos archivos o en `eslint-baseline.json` requiere aprobación explícita.

No se usan las supresiones nativas de ESLint (`--suppress-all`): cuentan solo por archivo + regla, así que un error nuevo pasa si en el mismo archivo se corrige otro de la misma regla.

Límites conocidos:

- Los mensajes genéricos (`Empty block statement.` de `no-empty`, `no-irregular-whitespace`) no distinguen ocurrencias. Dentro del mismo archivo, uno nuevo de esos se compensa con uno corregido del mismo tipo.
- Un archivo renombrado presenta sus errores heredados como nuevos: hay que corregirlos o justificar el cambio del baseline en la revisión.

## Build de Hosting sin servicios reales

- `VITE_API_BASE_URL=https://api.example.invalid/api` solo en el step del build de Hosting. El dominio `.invalid` está reservado y nunca resuelve (RFC 6761). No es la URL de staging y el CI no hace ninguna solicitud HTTP.
- La URL cumple el guard de G4 (HTTPS, remota, `/api`, sin credenciales, query ni fragmento). El guard no se modificó.
- `VITE_REPORTES_MOCK`, `VITE_AUTH_USE_MOCK` y `VITE_RBAC_DISABLE_UI` quedan ausentes. El guard los rechaza si llegan con otro valor que `false`.
- No se escriben archivos `.env`: el modo `hosting` usa `envDir: false` y solo lee el entorno del proceso. Un `.env.local` plantado con otra URL y `VITE_RBAC_DISABLE_UI=true` no llegó al bundle en la validación local.
- `firebase.json` no se modifica. Los tests de preparación solo lo leen.

## CI y CD

Este workflow solo valida. No publica en Firebase Hosting, no construye ni sube imágenes, no usa Workload Identity Federation ni secretos, no accede a Google Cloud, Cloud SQL ni staging, y el token de GitHub es de solo lectura (`contents: read`, checkout sin credenciales). Un build de CI no es un artefacto aprobado para publicar: la URL real de la API sigue pendiente del contrato de acceso de G4 (C1/C3).

## Cómo interpretar el resultado

- **Verde:** el código instala desde el lockfile, no agrega errores de ESLint, pasa los tests de preparación y los dos builds compilan con el guard de Hosting activo.
- **Rojo en ESLint:** el log y la anotación del PR indican el archivo, la regla y las líneas donde aparece la clave nueva. Corregir el código, no el baseline.
- Mientras no se configure como check obligatorio en `main`, un rojo no bloquea el merge: lo evalúa la revisión del PR (ver [validaciones y CI](git-flow.md#validaciones-y-ci)).

## Reproducir localmente

Con Node.js 24, desde `frontend/`, sin `VITE_*` en el entorno:

```bash
npm ci
npm run lint:baseline
npm run test:lint-baseline
npm run test:preparation
npm run build
npm run build:hosting   # debe fallar: falta VITE_API_BASE_URL
VITE_API_BASE_URL=https://api.example.invalid/api npm run build:hosting
grep -rqF "https://api.example.invalid/api" dist/assets && echo "URL ficticia en el bundle"
rm -rf dist   # no dejar un artefacto con la API ficticia donde firebase.json lo publicaría
```

## Evidencia de validación

1. **Validación local** (2026-11-28, sobre main `6cc1887` integrado):
   - Windows, Node 24.13.0: `npm ci`; `lint:baseline` con 112 errores (igual al baseline) y 50 warnings; `test:preparation` 9 de 9; los dos builds; guard sin URL rechazado; bundle de Hosting con la URL ficticia y sin URLs de Cloud Run, Firebase ni `localhost:3000`.
   - Pruebas del baseline: acepta la deuda heredada y rechaza un error nuevo, un error nuevo con otro corregido (mismo archivo y regla, o archivos distintos) y un mensaje repetido. También rechaza un error de sintaxis, una configuración rota y un baseline inválido, y `--prune` no agrega entradas. Los cambios sintéticos se revirtieron.
   - Linux (`node:24-bookworm-slim`, checkout LF, `--network none` después de `npm ci`): los `run` extraídos del workflow pasaron todos.
   - B5: tests versionados del mecanismo (`tests/lint-baseline.test.mjs`); comparación con la rama base; validación estricta del baseline; directivas sin regla clasificadas por severidad. Con los archivos de #381 (PR abierto que modifica Reportes) superpuestos, el baseline sigue pasando: 112 errores en 222 archivos.
2. **Ejecución remota en GitHub Actions:** pendiente. Recién con esa corrida en el PR se puede afirmar que el workflow pasa en GitHub.

## Riesgos y limitaciones

- Los tests de preparación no cubren componentes ni navegación: el frontend no tiene una suite general.
- `npm audit` reporta 15 vulnerabilidades (11 high, entre ellas `vite` y `rollup`), todas en dependencias de desarrollo y build. Las dependencias de producción no tienen ninguna (`npm audit --omit=dev`). Hay fix compatible, pero no forma parte del CI y queda pendiente para un PR aparte, sin decisión del equipo todavía. No llegan al bundle de Hosting, pero sí afectan al servidor de desarrollo de Vite, que `docker-compose.yml` expone en `0.0.0.0`.
- El bundle principal supera los 500 kB (aviso de Vite): code splitting fuera de alcance.
- El filtro `paths` y los required checks: ver [validaciones y CI](git-flow.md#validaciones-y-ci).
