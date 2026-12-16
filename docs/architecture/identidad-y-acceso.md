# Identidad y acceso (D4)

Decisiones del rediseño de identidades, roles y autenticación (#402, #403, #404, #406, #407) y qué parte está implementada. D4.1 y D4.2 están completas en el código; D4.2 todavía no se desplegó. D4.3 (administración de usuarios, activación y recuperación) no está implementada. El detalle de cada request autenticado está en [backend.md](backend.md#seguridad); las reglas funcionales, en [RN-010](../domain/reglas-negocio.md).

## Decisiones generales aprobadas

- **Cuatro roles fijos** (`ADMINISTRADOR`, `GESTOR`, `INMOBILIARIA`, `TECNICO`) y exactamente uno por usuario. No hay roles personalizados, permisos individuales ni membresías múltiples.
- **Tres conceptos separados:** `User` es la identidad que se autentica; `Persona`, una entidad relacionada comercialmente con el Club; `Inmobiliaria`, una organización comercial. Una cuenta no necesita una Persona, y `Persona.inmobiliariaId` nunca define el alcance de acceso.
- **Varios usuarios por inmobiliaria.** Un usuario `INMOBILIARIA` pertenece a exactamente una; los demás roles, a ninguna.
- **La representación comercial es de la inmobiliaria, no de la cuenta:**
  - Todas sus cuentas tienen los mismos permisos y el mismo alcance. No hay roles internos, administrador de inmobiliaria ni jerarquías.
  - Ventas, reservas, prioridades, clientes y comisiones pertenecen a la inmobiliaria, sin importar qué cuenta los cargó. Los límites también se cuentan por inmobiliaria.
  - Pantallas, mapas, reportes y exportaciones muestran la inmobiliaria, nunca a la persona que operó. No hay filtros ni estadísticas por empleado.
  - Desactivar o reasignar una cuenta no cambia la titularidad de ningún registro.
  - La identidad individual sirve solo para autenticar, administrar accesos, manejar sesiones y dejar trazabilidad técnica.
  - Ejemplo: Quique y María son de Inmobiliaria Norte. La reserva que carga Quique es de Inmobiliaria Norte, y María la ve y opera sobre ella igual que él.
- **Las cuentas no se borran:** se desactivan y se reactivan. El email normalizado identifica a la cuenta y no pasa a otra identidad, tampoco si está inactiva.
- **Sesiones opacas en PostgreSQL y contraseñas con Argon2id.** Reemplazan por completo a JWT y bcrypt, sin compatibilidad permanente.

## Implementado en D4.1

### Modelo

| Dato | Significado |
|---|---|
| `User.inmobiliariaId` | Única fuente de la asociación (reemplaza a `Inmobiliaria.userId`). Solo se administra desde `/usuarios`: `/inmobiliarias` rechaza `userId` con `400`. |
| `User.estado` | `PENDIENTE_ACTIVACION` (valor por defecto), `ACTIVO` o `INACTIVO`. |
| `User.activadoAt` | Cuándo se completó la activación; `null` si nunca ocurrió. Es lo que decide a qué estado vuelve una cuenta reactivada. |
| `User.password` | Opcional: una cuenta pendiente no tiene contraseña. |
| `User.username` | Nombre visible. Puede repetirse: ninguna función lo usa como identificador. |
| `AuditoriaUsuario` | Eventos administrativos de cuentas. |

PostgreSQL garantiza la coherencia con dos `CHECK` que Prisma no puede expresar (están solo en la migración, y `prisma migrate diff` no los compara):

- `User_rol_inmobiliaria_check`: hay inmobiliaria si y solo si el rol es `INMOBILIARIA`.
- `User_activacion_check`: una cuenta `ACTIVO` tiene contraseña y `activadoAt`; una `PENDIENTE_ACTIVACION` no tiene `activadoAt`.

### Ciclo de vida

| Operación | Resultado |
|---|---|
| Crear con contraseña | `ACTIVO`. Es el flujo de prueba previo, que se mantiene hasta que existan los enlaces de activación. |
| Crear sin contraseña | `PENDIENTE_ACTIVACION`. No puede entrar y todavía no hay forma de activarla; asignarle una contraseña responde `409`. |
| Desactivar | `INACTIVO`. Conserva identidad, inmobiliaria e historial. |
| Reactivar | `ACTIVO` si tiene `activadoAt`; si no, `PENDIENTE_ACTIVACION`. |

Solo entra una cuenta `ACTIVO` y, si es `INMOBILIARIA`, con su inmobiliaria operativa. El login y `authenticate` usan la misma regla (`esIdentidadOperativa`). El login rechazado responde siempre `401 Credenciales inválidas`, sin revelar el motivo.

Dar de baja una inmobiliaria corta el acceso de todas sus cuentas sin cambiar sus estados ni asociaciones. Al reactivarla, entran las que estaban `ACTIVO`; las inactivas siguen inactivas. No se puede vincular una cuenta a una inmobiliaria dada de baja (`409`).

### Quién administra

| | ADMINISTRADOR | GESTOR | INMOBILIARIA, TECNICO |
|---|---|---|---|
| Ver usuarios | Todos | Todos | No |
| Crear, editar, desactivar y reactivar | Cualquier cuenta | Solo `TECNICO` e `INMOBILIARIA`, y solo con esos roles como destino | No |

Un GESTOR tampoco puede editar su propia cuenta por esta vía: es una cuenta `GESTOR`.

### Concurrencia y último administrador

Siempre queda al menos un administrador operativo: rol `ADMINISTRADOR`, estado `ACTIVO` y activación completada. Desactivar o cambiar el rol del último responde `409`.

Crear, editar, desactivar y reactivar cuentas toman primero el mismo lock transaccional de PostgreSQL (`pg_advisory_xact_lock`, `src/services/usuarioLock.ts`) y después leen el rol vigente del actor, el de la cuenta objetivo y los administradores restantes. Bloquear solo la fila del usuario no alcanza: dos administradores que se desactivan entre sí tocan filas distintas. La inmobiliaria a vincular se lee con `FOR SHARE`, que se serializa con su baja. El orden es administración → inmobiliaria → usuario.

Una base sin administradores no bloquea nada: la regla solo actúa cuando una operación le quita esa condición a una cuenta.

### Auditoría

Registra creación, cambio de rol, de email y de inmobiliaria, desactivación y reactivación: quién, sobre quién, cuándo y los valores anterior y nuevo. El evento se escribe en la misma transacción que el cambio, así que una operación rechazada o revertida no deja rastro. No registra contraseñas, hashes, tokens ni datos personales más allá del email que cambió, ni los cambios de nombre visible. No hay endpoint de consulta. D4.2A agrega el cambio de contraseña y la revocación de sesiones ([detalle](#auditoría-y-logs)).

### Migración

`20261215120000_identidad_usuarios` traslada cada `Inmobiliaria.userId` a `User.inmobiliariaId` y elimina la columna anterior. Conserva los ids y no toca datos comerciales. Las cuentas existentes tenían contraseña obligatoria, así que quedan `ACTIVO` con `activadoAt = createdAt`.

La asociación anterior no se validaba contra el rol. Si hay inconsistencias, la migración **se detiene antes de cambiar nada** e informa los ids. Para detectarlas antes de migrar:

```sql
-- Usuarios INMOBILIARIA sin inmobiliaria
SELECT u."id", u."email" FROM "User" u
WHERE u."role" = 'INMOBILIARIA' AND NOT EXISTS (SELECT 1 FROM "Inmobiliaria" i WHERE i."userId" = u."id");

-- Inmobiliarias vinculadas a un usuario con otro rol
SELECT i."id", i."nombre", u."id" AS "usuarioId", u."role" FROM "Inmobiliaria" i
JOIN "User" u ON u."id" = i."userId" WHERE u."role" <> 'INMOBILIARIA';
```

Una persona decide la corrección de cada caso, sobre el esquema anterior:

| Inconsistencia | Opciones |
|---|---|
| Usuario sin inmobiliaria | Vincularlo a la que corresponda (`UPDATE "Inmobiliaria" SET "userId" = … WHERE "id" = …`, si esa inmobiliaria no tiene otro usuario) o cambiarle el rol. |
| Inmobiliaria vinculada a otro rol | Desvincularla (`"userId" = NULL`) o, si la cuenta es de la inmobiliaria, cambiarle el rol a `INMOBILIARIA`. |

Como Prisma deja la migración marcada como fallida, hay que habilitar el reintento:

```bash
npx prisma migrate resolve --rolled-back 20261215120000_identidad_usuarios
npx prisma migrate deploy
```

### Despliegue y rollback

La migración es **incompatible con el backend anterior**, que lee `Inmobiliaria.userId` en el login y en cada request autenticado. El CD aplica primero la migración y después publica la API, así que **staging queda sin acceso** desde que termina el Job `migrate` hasta que la API nueva recibe el tráfico. Es aceptable mientras no haya usuarios reales; conviene avisar antes a quienes usan staging. Con usuarios reales haría falta una ventana de mantenimiento o una migración en dos pasos.

Antes de desplegar, correr las consultas de detección. La migración está en `.github/cd/migraciones-aprobadas.txt` porque elimina una columna; la aprobación se decide en la revisión del PR.

| Falla | Estado | Qué hacer |
|---|---|---|
| La migración se detiene por inconsistencias | Esquema sin cambios: el backend anterior sigue funcionando | Corregir los datos, habilitar el reintento y volver a desplegar |
| La API nueva falla, antes o después de recibir el tráfico | Esquema nuevo: el backend anterior no autentica a nadie | **Corregir hacia adelante:** publicar una imagen corregida por el CD. El acceso no vuelve hasta entonces |

**No volver al backend anterior sobre este esquema**, aunque la guía general del CD o su reporte muestren el comando de rollback de tráfico. Si igual hay que volver, primero hay que recuperar un esquema compatible, y restaurar solo la columna no alcanza: el backend anterior no conoce los estados, así que dejaría entrar a las cuentas inactivas que tengan contraseña, y admite un único usuario por inmobiliaria. Runbook: [recuperacion.md, paso 8](../cloud/g5/recuperacion.md#8-validar-el-esquema-antes-de-un-rollback-de-código).

## Implementado en D4.2A (backend)

### Modelo de sesiones

La credencial es un valor aleatorio de 256 bits que solo viaja en la cookie `__session`. PostgreSQL guarda su SHA-256, nunca el valor, y es la única fuente de verdad: no hay caché, así que una revocación rige desde el siguiente request.

| Columna de `Sesion` | Significado |
|---|---|
| `tokenHash` | SHA-256 de la credencial; único. |
| `userId` | Cuenta dueña de la sesión. |
| `createdAt`, `expiresAt` | Vencimiento absoluto a las **12 horas**. La actividad no lo extiende. |
| `lastActivityAt` | Última actividad registrada. La sesión vence con **30 minutos** de inactividad. |
| `revokedAt` | Cuándo se cerró. Nada lo vuelve a `null`. |

Una cuenta puede tener varias sesiones a la vez y cada una se cierra por separado. Ni el rol ni la inmobiliaria se copian a la sesión: se leen de la cuenta en cada request.

**Precisión de la actividad.** Se escribe como máximo una vez por minuto, con un `UPDATE` condicional: de varios requests simultáneos escribe uno solo, y una sesión revocada o vencida nunca se renueva. Por eso una sesión puede vencer hasta un minuto antes de los 30 de inactividad real, nunca después.

### Contrato HTTP para React

| Endpoint | Éxito | Errores |
|---|---|---|
| `POST /api/auth/login` `{ email, password }` | `200` `{ success, data: { user } }` + `Set-Cookie` | `400` body inválido, `401` credenciales, `403` CSRF, `429` límite |
| `GET /api/auth/me` | `200` `{ success, data: { user } }` | `401` sin sesión vigente |
| `POST /api/auth/logout` | `204` y borra la cookie, aunque no haya sesión | `403` CSRF, `500` si no se pudo cerrar (conserva la cookie: se puede reintentar) |

`user` tiene `id`, `username`, `email`, `role`, `createdAt`, `inmobiliariaId` e `inmobiliariaNombre`. La respuesta del login no incluye la credencial ni un token.

- **Toda llamada va al mismo origen** (`/api/...`). La cookie es `HttpOnly`: React no la lee ni la guarda, y averigua si hay sesión con `/auth/me`.
- **Todo `POST`, `PUT`, `PATCH` y `DELETE` lleva `X-CSRF-Protection: 1`**, incluidos login y logout.
- **`401`** significa que no hay sesión vigente: ir al login. **`403`** conserva la sesión: falta permiso o, con código `CSRF_REJECTED`, la request no pasó el control de origen. **`429`** trae `Retry-After` en segundos. **`500`** no dice nada sobre la sesión: no hay que cerrarla ni mostrar "credenciales inválidas".
- **Consultas automáticas:** las que no nacen de una acción del usuario (polling, refrescos, chequeos) llevan `X-Session-Activity: passive`, que valida la sesión sin renovarla. `/auth/me` nunca la renueva.
- Si un administrador cambia su propia contraseña, rol o email, su sesión también se cierra: la respuesta llega bien y el siguiente request da `401`.
- Iniciar sesión con una cookie vigente cierra la sesión anterior de ese navegador. Un login fallido no la toca.

### Revocación y concurrencia

| Cambio | Sesiones que cierra |
|---|---|
| Logout | Solo la actual |
| Desactivar la cuenta, o cambiar contraseña, rol, email o inmobiliaria | Todas las de la cuenta |
| Dar de baja la inmobiliaria | Todas las de sus cuentas |
| Cambiar el nombre visible, o guardar sin cambios | Ninguna |

La revocación va en la misma transacción que el cambio: se confirman los dos o ninguno. Reactivar una cuenta o una inmobiliaria no recupera sus sesiones; hay que volver a entrar.

**Carrera entre login y revocación.** Argon2id corre sin transacción ni locks. Al crear la sesión, el login abre una transacción corta, toma `FOR SHARE` sobre la inmobiliaria y la cuenta, vuelve a leerlas y exige que la contraseña, el email, el rol y la inmobiliaria sean los que verificó y que la cuenta siga operativa:

- si el cambio administrativo se confirmó antes, el login responde `401`;
- si el login bloqueó primero, el cambio espera y después revoca también esa sesión nueva.

Si durante un login alguien desactiva y reactiva la cuenta sin cambiar nada más, el login se admite: las credenciales verificadas siguen vigentes al crear la sesión, y no se recupera ninguna anterior.

El orden de locks es administración → inmobiliaria → usuario → sesiones, en todos los caminos. La baja de una inmobiliaria toma también el lock de administración, para que no se le vincule una cuenta mientras se cierran sus sesiones.

### Cookies y CSRF

La cookie es `__session` (la única que reenvía Firebase Hosting), con `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/api`, 12 horas y sin `Domain`. Si llega repetida se trata como si no hubiera sesión, porque no se puede saber cuál emitió el backend.

**HTTP local.** `Secure` es el valor por defecto. `SESSION_COOKIE_INSECURE_LOCAL=true` lo desactiva para desarrollo, y con `NODE_ENV=production` impide arrancar.

**CSRF.** Todo método que no sea `GET`, `HEAD` u `OPTIONS` exige las dos cosas, o responde `403 CSRF_REJECTED` antes de leer el body:

1. `Origin` presente e igual al frontend autorizado (`FRONTEND_URL`; fuera de producción, también `http://localhost:5173`);
2. `X-CSRF-Protection: 1`, que un formulario no puede enviar y que desde otro origen obliga a un preflight que CORS rechaza.

No usa una segunda cookie, que Firebase Hosting no reenviaría. Un cliente que no es un navegador (smoke, scripts, Postman) envía ambas cabeceras. Las respuestas de `/api` llevan `Cache-Control: no-store` y `Vary: Cookie`.

### Límites del login

| Límite | Máximo | Qué frena |
|---|---|---|
| Por cuenta | 10 fallos cada 15 min por email, exista o no | Adivinar una contraseña. No afecta a otras cuentas, aunque compartan conexión. |
| Por origen | 50 fallos cada 15 min | Probar muchas cuentas desde una conexión. Solo con un origen confiable. |
| General | 60 fallos por minuto | El uso de Argon2id ante un ataque repartido. |
| Capacidad | 2 operaciones Argon2id a la vez y 10 en espera | Agotar memoria e hilos del proceso. |

Todos responden el mismo `429`, sin indicar cuál actuó; el motivo queda en el log. Entrar bien borra los fallos de esa cuenta. Un error interno o la falta de capacidad no cuentan como fallo. Con un body inválido solo cuenta el límite por origen.

**Limitaciones:**

- Los contadores viven en la memoria del proceso: se pierden al reiniciar y no se comparten entre instancias. Staging usa una como máximo; con N, los límites reales se multiplican por N. La memoria está acotada: no se pueden acumular emails inventados sin pasar antes por el límite general.
- Quien conozca un email puede bloquearle el login durante 15 minutos. Las sesiones abiertas no se afectan.
- Un ataque sostenido puede agotar el límite general y demorar los inicios de sesión de todos.
- **En Cloud Run el límite por origen no actúa.** La dirección que ve el proceso es la del proxy, y usarla haría que todo el Club compartiera un contador. Detrás de Firebase Hosting cambia la cadena de proxies, así que `LOGIN_CLIENT_IP_MODE=cloud-run-direct` tampoco sirve sin volver a validarlo. Queda pendiente hasta tener esa topología en staging.

### Auditoría y logs

`AuditoriaUsuario` suma dos acciones: `CAMBIO_PASSWORD`, sin detalles, y `REVOCACION_SESIONES`, con los motivos y la cantidad de sesiones cerradas (solo si había alguna). Los inicios de sesión correctos y rechazados y los `429` van al log estructurado, con `userId` cuando la cuenta existe y sin el email escrito. Nunca se registran contraseñas, hashes, credenciales ni las cabeceras `Cookie` y `Set-Cookie`.

### Limpieza

El job de vencimientos que ya existía borra, como último paso, las sesiones cuyo vencimiento absoluto pasó hace más de 30 días. Una sesión vigente nunca cumple esa condición.

### Argon2id

Parámetros: Argon2id, 19456 KiB (19 MiB), 2 iteraciones, 1 hilo. Se usa el paquete `argon2` porque Node 22, admitido en local, no trae una implementación propia. Solo corre al iniciar sesión y al fijar una contraseña: validar una sesión no calcula ninguno.

Una cuenta inexistente, pendiente o con un hash anterior hace la misma verificación contra un hash ficticio, para que el tiempo de respuesta no revele si existe.

Medición local del 2026-12-15 con `npm run argon2:medir` (Node 22.23.4, Windows x64, Ryzen 5 5600GT de 12 hilos):

| Operación | Simultáneas | p50 | p95 | Por segundo | Memoria máxima del proceso |
|---|---|---|---|---|---|
| Hash | 1 | 22 ms | 29 ms | 43 | 110 MiB |
| Verificación | 1 | 24 ms | 27 ms | 41 | 111 MiB |
| Verificación | 2 | 27 ms | 32 ms | 70 | 130 MiB |
| Verificación | 4 | 34 ms | 39 ms | 109 | 168 MiB |
| Verificación | 10 | 64 ms | 95 ms | 108 | 168 MiB |

El proceso partía de 91 MiB. Cada operación suma unos 19 MiB hasta llegar a 4, el tamaño del pool de hilos de Node; de ahí en más solo aumenta la espera. El script mide la librería sin el límite de 2 que aplica la API.

**No es una medición de Cloud Run**, que tiene 1 vCPU y 1 GiB: ahí cada operación puede tardar bastante más. Hay que repetirla en ese entorno antes de ajustar los parámetros o el límite.

### Migración y despliegue

`20261216120000_sesiones` es aditiva: crea `Sesion` y agrega dos valores a un enum. No toca filas ni contraseñas. La **incompatibilidad es funcional**:

- el backend nuevo no acepta los JWT emitidos ni las contraseñas bcrypt: todos vuelven a entrar, con una contraseña nueva;
- el frontend anterior no funciona con el backend nuevo, ni al revés. Por eso D4.2A y D4.2B se entregan juntas;
- el backend anterior funciona con el esquema nuevo, pero no puede verificar las contraseñas Argon2id.

El orden para staging está en [Transición en staging](#transición-en-staging).

## Implementado en D4.2B (frontend y mismo origen)

### Mismo origen

El navegador siempre llama a `/api` en el origen del frontend. Qué hay detrás depende del entorno:

| Entorno | Quién reenvía `/api` |
|---|---|
| Local | Proxy de Vite hacia `API_PROXY_TARGET` (por defecto `http://localhost:3000`) |
| Docker Compose | Proxy de Vite hacia el servicio `backend`, por la red interna |
| Firebase Hosting | Rewrite `/api{,/**}` de `firebase.json` hacia el servicio `federala-staging-api` de Cloud Run |

El frontend no conoce la URL del backend en ningún entorno. El servidor de desarrollo usa siempre el puerto 5173: es el origen que el backend autoriza en local.

### Sesión en el navegador

JavaScript no tiene la credencial ni guarda al usuario. Al cargar, `AuthProvider` consulta `/auth/me` y queda en uno de cuatro estados: comprobando, con sesión, sin sesión, o error de comprobación. Este último ofrece reintentar: una caída de la red o del servidor no es una sesión cerrada.

- **Respuestas atrasadas.** Cada cambio de sesión crea un objeto nuevo (`lib/auth/session.js`). Toda solicitud recuerda con cuál salió; si al volver cambió, la respuesta se descarta, sea cual sea su status. Un `401` de la cuenta anterior no cierra la sesión de la nueva.
- **Cambio de cuenta.** Al cambiar la identidad, la aplicación se monta de nuevo: no queda en memoria ningún dato de la anterior.
- **Logout.** La sesión local se cierra cuando el backend confirma. Si falla, se informa y sigue abierta.
- **Varias pestañas.** Un `BroadcastChannel` avisa `logout` o `changed`, sin datos. El primero cierra las demás pestañas; el segundo las hace consultar `/auth/me`. Si el navegador no lo soporta, cada pestaña se entera con el `401` de su próxima solicitud.

### Actividad y vencimiento

El frontend no tiene hoy consultas automáticas. Si se agregan, usan `http(path, { passive: true })`.

Completar un formulario largo no genera solicitudes, así que la sesión podría vencer con la persona trabajando. Si hay una interacción (clic o tecla) y pasaron más de 5 minutos desde la última solicitud, se envía una sola lectura mínima que cuenta como actividad. No se registra qué se tocó y sin interacción no se envía nada.

Límites conocidos:

- A las 12 horas la sesión vence aunque haya actividad. No hay aviso previo.
- Lo que estaba escrito en un formulario se pierde si la sesión vence antes de guardar. Después de entrar se vuelve a la misma pantalla, pero ninguna escritura se reenvía sola.

## Transición desde JWT y bcrypt

Un hash bcrypt no se puede convertir a Argon2id sin conocer la contraseña, así que hay que fijar una nueva. Es viable porque local, QA y staging solo tienen cuentas ficticias. Ningún procedimiento borra ni recrea usuarios: conservan id, inmobiliaria, historial y auditoría. **No usar una contraseña común para varias cuentas.**

| Entorno | Procedimiento |
|---|---|
| Local | Volver a correr `npm run seed:qa` para las cuentas con las que se entra. `npm run seed:core` renueva las suyas con contraseñas aleatorias que nadie conoce: no sirven para iniciar sesión. |
| QA local | Volver a correr `npm run seed:qa`, con las `QA_PASS_*` de `.env.qa`. También cierra las sesiones abiertas de esas cuentas. |
| Staging, cuentas demo | `staging-seed plan` y `apply` con `--rotate-passwords`. Genera una contraseña por cuenta y la entrega en un sobre cifrado: [dataset-demo-staging.md](../cloud/g4/dataset-demo-staging.md). |
| Otras cuentas | Un administrador que ya pueda entrar les fija una contraseña con `PUT /api/usuarios/:id`. |
| Nadie puede entrar | Restablecer una sola cuenta `ADMINISTRADOR` con el procedimiento de abajo y, desde ella, las demás. |

**Restablecer una cuenta desde la base.** Solo para cuentas ficticias de desarrollo o staging; lo ejecuta una persona con acceso de escritura, después de revisar el resultado del `SELECT`:

1. En una máquina de confianza, `npm run credencial:generar` (desde `Backend/`). Imprime una contraseña aleatoria y su hash; no se conecta a ninguna base.
2. Contra la base correcta:
   ```sql
   BEGIN;
   SELECT "id", "email", "role", "estado", "activadoAt" FROM "User" WHERE "email" = '<email>' FOR UPDATE;
   UPDATE "User" SET "password" = '<hash>' WHERE "email" = '<email>';
   UPDATE "Sesion" SET "revokedAt" = now() AT TIME ZONE 'UTC'
    WHERE "revokedAt" IS NULL AND "userId" = (SELECT "id" FROM "User" WHERE "email" = '<email>');
   COMMIT;  -- ROLLBACK si el SELECT no devolvió exactamente la cuenta esperada
   ```
   Cada `UPDATE` de `User` tiene que afectar una fila. La cuenta debe estar `ACTIVO` y con `activadoAt`; este paso no la activa.
3. Entregar la contraseña a su titular por un canal privado, sin dejarla en tickets, chats ni el historial de la terminal.

Este camino no pasa por la API, así que no deja un evento en `AuditoriaUsuario`: hay que registrar quién lo hizo y cuándo.

## Transición en staging

La API y el frontend nuevos se publican juntos: ninguno funciona con la versión anterior del otro. El CD los despliega en una sola ejecución, en el orden migración → API → Jobs → Hosting, sin pausas intermedias. **Desde que la API recibe el tráfico hasta que se restablecen las contraseñas (paso 5) nadie puede entrar.** Conviene avisar antes.

**Antes del CD**

1. **Backup a demanda** de Cloud SQL, y confirmar que terminó ([backups](../cloud/g5/recuperacion.md)).
2. **Permisos.** La migración no otorga ninguno: `federala_app` accede a `Sesion` solo si los privilegios por defecto de `federala_migrate` cubren las tablas y secuencias nuevas. Comprobarlo antes, porque el CD no se detiene entre la migración y la API:
   ```sql
   -- Esperado: una fila para tablas (r) y otra para secuencias (S) que incluyan a federala_app
   SELECT pg_get_userbyid(defaclrole) AS otorga, defaclobjtype AS tipo, defaclacl AS permisos FROM pg_default_acl;
   ```
   Si no los cubren, acordar el `GRANT` con quien administra la base y aplicarlo apenas termine el Job `migrate`. Sin esos permisos el login falla con `500`.
3. **Configuración del servicio:** `FRONTEND_URL` igual a `https://la-federala-staging-utn.web.app`, sin barra final. `JWT_SECRET` queda como está: la API nueva lo ignora.

**CD y restablecimiento**

4. **Ejecutar el CD** en modo `deploy`. El smoke comprueba, sin iniciar sesión, el `401` sin sesión, el rechazo CSRF y que el origen del sitio esté autorizado, primero contra Cloud Run y después a través de Hosting.
   - La primera publicación con un rewrite a Cloud Run puede exigir al deployer un permiso que hoy no está confirmado. Si `deploy-hosting` falla por eso, la API nueva ya tiene el tráfico: resolver el permiso y volver a ejecutar el CD.
   - Con la tabla ya creada, confirmar los permisos reales:
   ```sql
   -- Esperado: las dos columnas en true
   SELECT bool_and(has_table_privilege('federala_app', '"Sesion"', p)) AS tabla,
          has_sequence_privilege('federala_app', '"Sesion_id_seq"', 'USAGE') AS secuencia
   FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p;
   ```
5. **Restablecer las contraseñas** con la [sección anterior](#transición-desde-jwt-y-bcrypt).

**Validación**

6. **Sesión, en el navegador y sobre el sitio de Hosting:** la [lista de abajo](#firebase-hosting-qué-falta-comprobar).
7. **Negocio y documentos:** una operación comercial por rol, y subir, ver y descargar un documento.
8. **Más adelante**, cuando ya no se considere volver a la versión anterior, retirar `JWT_SECRET` y `JWT_EXPIRES_IN` de Cloud Run y después de Secret Manager.

**Rollback.** Antes del paso 5 se puede volver si se revierten **juntas** la API y Hosting: el esquema de esta migración es compatible y las contraseñas bcrypt siguen ahí. Desde el paso 5, la versión anterior no reconoce las contraseñas restablecidas: hay que corregir hacia adelante. Lo mismo vale si el despliegue incluye también la migración de D4.1, que es [incompatible con el backend previo](#despliegue-y-rollback). Los comandos que muestra el reporte del CD no distinguen estos casos. Ver [recuperacion.md, paso 8](../cloud/g5/recuperacion.md#8-validar-el-esquema-antes-de-un-rollback-de-código).

## Pendiente

- **Validar D4.2 en staging** ([qué falta comprobar](#firebase-hosting-qué-falta-comprobar)). Hasta entonces #407 sigue abierto.
- Enlaces de activación y de recuperación, y cambio de la propia contraseña.
- Pantalla de Usuarios, rediseño de Mi Cuenta y gestión visual de sesiones (#402).
- Comando productivo para crear el primer administrador (#403).
- Límite de intentos por origen en Cloud Run: requiere validar la IP del cliente en la topología definitiva.

MFA y correo transaccional quedan fuera y no tienen una decisión registrada.

## Política de contraseñas: a confirmar con el Club

La API acepta entre 6 y 128 caracteres y no exige composición. El mínimo de 6 es el que ya existía y **es transitorio**: hay que acordar la política definitiva con el Club antes de la salida a producción. El máximo es una protección técnica, para no calcular hashes de textos arbitrariamente largos. El login valida hoy el mismo rango: si se sube el mínimo hay que separar antes esa validación, o las cuentas con una contraseña más corta no podrían entrar.

## Firebase Hosting: qué falta comprobar

**El rewrite está configurado, pero no se ejecutó en GCP.** La documentación de Firebase confirma que admite Cloud Run en `southamerica-east1`, que gana el primer rewrite que coincide, que de las cookies solo pasa `__session` y que el CDN no guarda contenido dinámico salvo que la respuesta lo pida. No detalla el tratamiento de `Set-Cookie`, el tamaño máximo del body ni los permisos para publicar el rewrite.

El smoke del CD comprueba que `/api` llega a Cloud Run, que `Origin` y `X-CSRF-Protection` no cambian y que la respuesta es `no-store`. El resto se comprueba a mano en staging, con las herramientas del navegador:

- el login deja la cookie `__session` con `HttpOnly`, `Secure`, `SameSite=Lax` y `Path=/api`, y la sesión sigue al recargar;
- el logout la borra, y volver atrás no muestra datos;
- con dos cuentas en dos navegadores, cada una ve solo lo suyo: ninguna respuesta sale de una caché compartida;
- subir un archivo cercano a 20 MB, el máximo de la aplicación;
- descargar un documento: la URL firmada va directo a Cloud Storage, sin cookie ni cabeceras propias;
- exportar el Excel más grande. **Hosting corta a los 60 segundos con `504`**, el mismo plazo que ya usa el frontend para las exportaciones.
