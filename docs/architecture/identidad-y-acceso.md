# Identidad y acceso (D4)

Decisiones del rediseño de identidades, roles y autenticación (#402, #403, #404, #406, #407) y qué parte está implementada. D4.1 y D4.2 están completas en el código; D4.2 todavía no se desplegó. De D4.3 están implementados el backend de activación y recuperación (D4.3A, #402 y #405), sus pantallas con la administración de Usuarios (D4.3B), y la cuenta propia: nombre, contraseña con la política definitiva y sesiones abiertas, con su backend y la pantalla Mi cuenta (D4.3C, #404 y #405). El alta del primer administrador tiene comando y runbook, pero todavía no se ejecutó en producción (#403). El detalle de cada request autenticado está en [backend.md](backend.md#seguridad); las reglas funcionales, en [RN-010](../domain/reglas-negocio.md).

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
| Crear | `PENDIENTE_ACTIVACION`, sin contraseña. No puede entrar. |
| Activar con un [enlace](#implementado-en-d43a-backend-activación-y-recuperación) | `ACTIVO`, con la contraseña que eligió su titular y `activadoAt`. |
| Desactivar | `INACTIVO`. Conserva identidad, inmobiliaria e historial. |
| Reactivar | `ACTIVO` si tiene `activadoAt`; si no, `PENDIENTE_ACTIVACION`. |

Solo entra una cuenta `ACTIVO` y, si es `INMOBILIARIA`, con su inmobiliaria operativa. El login y `authenticate` usan la misma regla (`esIdentidadOperativa`). El login rechazado responde siempre `401 Credenciales inválidas`, sin revelar el motivo.

Dar de baja una inmobiliaria corta el acceso de todas sus cuentas sin cambiar sus estados ni asociaciones. Al reactivarla, entran las que estaban `ACTIVO`; las inactivas siguen inactivas. No se puede vincular una cuenta a una inmobiliaria dada de baja (`409`).

### Quién administra

| | ADMINISTRADOR | GESTOR | INMOBILIARIA, TECNICO |
|---|---|---|---|
| Ver usuarios | Todos | Todos | No |
| Crear, editar, desactivar, reactivar, y generar o revocar enlaces | Cualquier cuenta | Solo `TECNICO` e `INMOBILIARIA`, y solo con esos roles como destino | No |

Un GESTOR tampoco puede editar su propia cuenta por esta vía: es una cuenta `GESTOR`.

### Concurrencia y último administrador

Siempre queda al menos un administrador operativo: rol `ADMINISTRADOR`, estado `ACTIVO` y activación completada. Desactivar o cambiar el rol del último responde `409`.

Crear, editar, desactivar y reactivar cuentas, y generar o revocar enlaces, toman primero el mismo lock transaccional de PostgreSQL (`pg_advisory_xact_lock`, `src/services/usuarioLock.ts`) y después leen el rol vigente del actor, el de la cuenta objetivo y los administradores restantes. Bloquear solo la fila del usuario no alcanza: dos administradores que se desactivan entre sí tocan filas distintas. La inmobiliaria a vincular se lee con `FOR SHARE`, que se serializa con su baja. El orden es administración → inmobiliaria → usuario.

Una base sin administradores no bloquea nada: la regla solo actúa cuando una operación le quita esa condición a una cuenta.

### Auditoría

Registra creación, cambio de rol, de email y de inmobiliaria, desactivación y reactivación: quién, sobre quién, cuándo y los valores anterior y nuevo. El evento se escribe en la misma transacción que el cambio, así que una operación rechazada o revertida no deja rastro. No registra contraseñas, hashes, tokens ni datos personales más allá del email que cambió, ni los cambios de nombre visible. No hay endpoint de consulta. D4.2A agrega la revocación de sesiones ([detalle](#auditoría-y-logs)) y D4.3A, los [enlaces](#auditoría-de-los-enlaces).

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
| `dispositivo` | Desde D4.3C, etiqueta orientativa como "Chrome · Windows" para que el titular reconozca la sesión ([detalle](#dispositivo)). Nula en las sesiones anteriores. |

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
- Si un administrador cambia su propio rol o email, su sesión también se cierra: la respuesta llega bien y el siguiente request da `401`.
- Iniciar sesión con una cookie vigente cierra la sesión anterior de ese navegador. Un login fallido no la toca.

### Revocación y concurrencia

| Cambio | Sesiones que cierra |
|---|---|
| Logout | Solo la actual |
| Su titular cierra una sesión, o todas las demás ([D4.3C](#sesiones-propias)) | Esa, o todas menos la actual |
| Desactivar la cuenta, cambiar su rol, email o inmobiliaria, recuperarla con un enlace o que su titular cambie la contraseña | Todas las de la cuenta |
| Dar de baja la inmobiliaria | Todas las de sus cuentas |
| Cambiar el nombre visible, o guardar sin cambios | Ninguna |

La revocación va en la misma transacción que el cambio: se confirman los dos o ninguno. Reactivar una cuenta o una inmobiliaria no recupera sus sesiones; hay que volver a entrar.

**Carrera entre login y revocación.** Argon2id corre sin transacción ni locks. Al crear la sesión, el login abre una transacción corta, toma `FOR SHARE` sobre la inmobiliaria y la cuenta, vuelve a leerlas y exige que la contraseña, el email, el rol y la inmobiliaria sean los que verificó y que la cuenta siga operativa:

- si el cambio administrativo se confirmó antes, el login responde `401`;
- si el login bloqueó primero, el cambio espera y después revoca también esa sesión nueva.

Si durante un login alguien desactiva y reactiva la cuenta sin cambiar nada más, el login se admite: las credenciales verificadas siguen vigentes al crear la sesión, y no se recupera ninguna anterior.

El orden de locks es administración → inmobiliaria → usuario → enlaces → sesiones, en todos los caminos. La baja de una inmobiliaria toma también el lock de administración, para que no se le vincule una cuenta mientras se cierran sus sesiones.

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

`AuditoriaUsuario` suma dos acciones: `CAMBIO_PASSWORD` (retirada en D4.3A y usada de nuevo en [D4.3C](#auditoría-del-cambio-de-contraseña), cuando la cambia su titular) y `REVOCACION_SESIONES`, con los motivos y la cantidad de sesiones cerradas (solo si había alguna). Los inicios de sesión correctos y rechazados y los `429` van al log estructurado, con `userId` cuando la cuenta existe y sin el email escrito. Nunca se registran contraseñas, hashes, credenciales ni las cabeceras `Cookie` y `Set-Cookie`.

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
- **Varias pestañas.** Un `BroadcastChannel` avisa `logout` o `changed`, sin datos (D4.3C agregó `perfil` y `password`, ver [Mi cuenta](#implementado-en-d43c-frontend-mi-cuenta)). El primero cierra las demás pestañas; el segundo las hace consultar `/auth/me`. Si el navegador no lo soporta, cada pestaña se entera con el `401` de su próxima solicitud.

### Actividad y vencimiento

El frontend no tiene hoy consultas automáticas. Si se agregan, usan `http(path, { passive: true })`.

Completar un formulario largo no genera solicitudes, así que la sesión podría vencer con la persona trabajando. Si hay una interacción (clic o tecla) y pasaron más de 5 minutos desde la última solicitud, se envía una sola lectura mínima que cuenta como actividad. No se registra qué se tocó y sin interacción no se envía nada.

Límites conocidos:

- A las 12 horas la sesión vence aunque haya actividad. No hay aviso previo.
- Lo que estaba escrito en un formulario se pierde si la sesión vence antes de guardar. Después de entrar se vuelve a la misma pantalla, pero ninguna escritura se reenvía sola.

## Implementado en D4.3A (backend): activación y recuperación

El titular elige su contraseña y nadie más la conoce. Un operador genera un enlace de un solo uso y lo entrega por un medio externo (WhatsApp, en persona); el sistema no manda correos. Las pantallas para generarlo y usarlo son de [D4.3B](#implementado-en-d43b-frontend-usuarios-activación-y-recuperación).

### Ciclo de un enlace

| | Activación | Recuperación |
|---|---|---|
| Para una cuenta | `PENDIENTE_ACTIVACION` | `ACTIVO` |
| Duración | 48 horas | 30 minutos |
| Al generarlo | Nada cambia en la cuenta | La contraseña y las sesiones siguen valiendo |
| Al usarlo | Fija la contraseña, pasa a `ACTIVO` y registra `activadoAt` | Reemplaza la contraseña y cierra todas las sesiones; `activadoAt` no cambia |

En los dos casos la inmobiliaria de la cuenta tiene que estar operativa, y usar el enlace no inicia sesión: después hay que entrar con la contraseña nueva. Un enlace no sirve para lo que hace el otro.

Cada cuenta tiene como mucho un enlace sin usar de cada tipo. Generar otro invalida el anterior. Además, los enlaces vigentes se revocan al desactivar la cuenta, al cambiar su rol, email o inmobiliaria, al dar de baja su inmobiliaria y a pedido. Reactivar no los recupera: hay que generar uno nuevo.

### Modelo

`EnlaceAcceso` guarda el SHA-256 de una credencial aleatoria de 256 bits, nunca la credencial, que sale una sola vez en la respuesta de la emisión.

| Columna | Significado |
|---|---|
| `userId`, `tipo` | De quién es y si es `ACTIVACION` o `RECUPERACION`. |
| `tokenHash` | SHA-256 de la credencial; único. |
| `createdById` | Operador que lo generó. Desde D4.3C, `ON DELETE RESTRICT`: borrar al operador no borra sus enlaces ([migración](#migración-de-d43c)). |
| `createdAt`, `expiresAt` | Emisión y vencimiento. |
| `consumedAt`, `revokedAt` | Cuándo se usó o se revocó. Si las dos son `null` y no venció, está vigente. |

La migración `20261217120000_enlaces_acceso` es aditiva. Incluye dos garantías que Prisma no expresa y que `prisma migrate diff` no compara:

- `EnlaceAcceso_fechas_check`: el vencimiento es posterior a la emisión, y un enlace no puede estar usado y revocado a la vez;
- `EnlaceAcceso_abierto_key`: índice único parcial por cuenta y tipo sobre los enlaces sin usar ni revocar.

También permite `AuditoriaUsuario.actorId` nulo (ver [Auditoría](#auditoría-de-los-enlaces)). El backend anterior funciona con este esquema, así que volver a él no exige revertir la migración; las cuentas pendientes quedarían sin forma de activarse. En staging, `federala_app` necesita permisos sobre `EnlaceAcceso` y su secuencia, con la misma comprobación que [para `Sesion`](#transición-en-staging).

### Contrato HTTP de los enlaces

| Endpoint | Quién | Éxito | Errores propios |
|---|---|---|---|
| `POST /api/usuarios/:id/enlaces/activacion` | ADMINISTRADOR; GESTOR solo para TECNICO e INMOBILIARIA | `201` `{ data: { token, tipo, expiresAt } }` | `403`, `404`, `409` si la cuenta no está pendiente o su inmobiliaria está de baja |
| `POST /api/usuarios/:id/enlaces/recuperacion` | Ídem | Ídem | Ídem, si la cuenta no está activa |
| `PATCH /api/usuarios/:id/enlaces/revocar` | Ídem | `200` `{ data: { revocados } }`, también si no había | `403`, `404` |
| `POST /api/auth/activar` `{ token, password }` | Público | `200` `{ success, message }` | `400`, `429` |
| `POST /api/auth/recuperar` `{ token, password }` | Público | Ídem | Ídem |

- **La API devuelve el token, no una URL.** El frontend arma `/activar#token=…` o `/recuperar#token=…` con su propia dirección. El fragmento no viaja al servidor, así que no queda en logs, en `Referer` ni en proxies. El backend nunca usa la cabecera `Host` para construir enlaces.
- **El token se envía solo en el body de un `POST`.** Las dos rutas públicas exigen las cabeceras CSRF, como el resto de la API, y sus respuestas no se guardan en caché.
- **`400 ENLACE_INVALIDO`** es la única respuesta de un enlace que no sirve: no distingue si no existe, es de otro tipo, venció, se usó, se revocó o la cuenta ya no puede usarlo. Tampoco devuelve datos de la cuenta cuando sale bien.
- **`400 VALIDATION_ERROR`** indica que la contraseña no cumple la política. No gasta el enlace.
- No hay una consulta previa para saber si un enlace sirve: se sabe al usarlo.

Un administrador puede generar un enlace para su propia cuenta. Desde D4.3C cualquier cuenta puede además [cambiar su contraseña](#cambio-de-la-propia-contraseña) sabiendo la actual.

### Concurrencia

Usar un enlace no toma el lock de administración, para que una persona activando su cuenta no espere a la administración ni al revés. Se ordena con las demás operaciones por la fila de la cuenta:

1. Comprueba que el enlace esté vigente y la cuenta pueda usarlo. Si no, termina sin calcular ningún hash.
2. Calcula Argon2id, sin transacción ni locks.
3. En una transacción corta bloquea la inmobiliaria (`FOR SHARE`) y la cuenta (`FOR NO KEY UPDATE`), vuelve a leer todo y marca el enlace como usado con un `UPDATE` condicional. Si algo cambió, no escribe nada.

| A la vez | Resultado |
|---|---|
| Dos emisiones del mismo tipo | Se hacen una después de la otra; sirve solo el último enlace. |
| Dos usos del mismo enlace | Uno fija su contraseña; el otro recibe `ENLACE_INVALIDO`. |
| Usarlo y regenerarlo, revocarlo, desactivar la cuenta, cambiar su rol, email o inmobiliaria, o dar de baja la inmobiliaria | Si el cambio confirma primero, el enlace ya no sirve. Si el uso confirma primero, el cambio espera y se aplica sobre la cuenta ya activada o recuperada. |
| Recuperar la cuenta e iniciar sesión con la contraseña anterior | Si la recuperación confirma primero, el login se rechaza. Si el login confirma primero, la recuperación cierra también esa sesión. |

Desactivar también bloquea la cuenta antes de leer su estado: así registra el que tenía de verdad si la activación se confirmó en el medio. El orden de locks es administración → inmobiliaria → usuario → enlaces → sesiones.

### Límites de los enlaces

Son independientes de los del login: agotarlos no impide entrar a nadie. Las dos rutas públicas comparten contadores y solo cuentan los `400`.

| Límite | Máximo |
|---|---|
| General | 600 rechazos por minuto en todo el proceso, solo de enlaces que consultaron la base |
| Por origen | 50 rechazos cada 15 minutos, solo con un origen confiable |
| Capacidad | El tope de operaciones Argon2id, que sí se comparte con el login |

No protegen la credencial, que no se puede adivinar: acotan las consultas que provoca quien manda enlaces inventados. Cada consulta es una búsqueda por índice único, así que el límite general es alto: agotarlo exige un ataque sostenido, no unos pocos pedidos por segundo. Una contraseña que no cumple la política o un token sin forma de credencial no consultan la base y no cuentan para el general, así que un titular que se equivoca no gasta el cupo de todos. Limitaciones:

- viven en la memoria del proceso, como [los del login](#límites-del-login), y en Cloud Run el límite por origen tampoco actúa;
- un ataque sostenido que supere el límite general puede demorar las activaciones y recuperaciones mientras dure, y el enlace de recuperación vence a los 30 minutos. Se resuelve del todo cuando el límite por cliente funcione en Cloud Run ([#407](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/issues/407)).

El `429` no gasta el enlace, pero como puede vencer mientras se espera, desde D4.3C su mensaje no promete que siga sirviendo: "Esperá unos minutos y volvé a intentar. Si mientras tanto el enlace venció, pedí uno nuevo a la administración." La pantalla ya lo aclaraba.

### Auditoría de los enlaces

| Acción | Actor | Detalles |
|---|---|---|
| `EMISION_ENLACE` | Operador | Tipo, id del enlace y si reemplaza a uno sin usar |
| `REVOCACION_ENLACES` | Operador | Motivos y cantidad. Solo si había alguno vigente |
| `ACTIVACION`, `RECUPERACION` | `null` | Id del enlace y `emitidoPor`, el id del operador que lo generó |

El actor nulo significa que lo hizo quien presentó el enlace, sin una sesión que lo identifique: atribuirlo al operador o al titular sería suponer. El cierre de sesiones por una recuperación también queda sin actor. Ningún evento guarda la credencial, su hash ni una URL. `CAMBIO_PASSWORD` dejó de registrarse para las contraseñas fijadas por la administración; desde D4.3C lo registra el cambio que hace el propio titular.

### Limpieza de enlaces

El mismo job que limpia las sesiones borra los enlaces que vencieron hace más de 30 días, se hayan usado o no. Los eventos de auditoría quedan.

### Contraseñas fijadas por la administración: retiradas

`POST` y `PUT /api/usuarios` ya no aceptan `password`: responden `400` en vez de ignorarla, para que quien todavía la mande sepa que no se fijó. Toda cuenta creada por la API nace `PENDIENTE_ACTIVACION`. Las cuentas que ya estaban activas no cambian y el frontend actual no usaba esa función.

Los seeds de desarrollo, QA y demo siguen creando cuentas activas con contraseña, pero escriben directo en la base, con sus propias protecciones: no hay ninguna excepción en la API. Al rotar una contraseña también revocan los enlaces.

## Implementado en D4.3B (frontend): Usuarios, activación y recuperación

### Módulo Usuarios

`/usuarios`, privada, con `USERS_ACCESS` (ADMINISTRADOR y GESTOR) y en el sidebar después de Personas. Reutiliza `TablaBase`, `FilterBarBase`, `NiceSelect`, `EditarBase` y `EliminarBase`, como Inmobiliarias y Personas. El adapter es `frontend/src/lib/api/usuarios.js`, sobre `http()` de D4.2.

- **Carga:** un `GET /usuarios` (el backend no pagina) y el catálogo de inmobiliarias operativas para elegir en el alta y la edición. Filtros y búsqueda son locales. No hay consultas por fila.
- **Después de una operación** la fila se reemplaza por la cuenta que devolvió el backend. Un `404` o `409` recarga el listado en segundo plano y conserva los filtros.
- **Qué se ofrece** lo decide `canAdministrarCuenta` (`rbac.ui.js`), con la misma regla que `usuario.service`. Es solo presentación: el backend autoriza cada operación. `USERS_DELETE` es heredado y no se usa.
- **Inmobiliaria de baja:** la proyección pública de la cuenta trae `inmobiliaria.estadoOperativo`. La tabla marca "De baja · sin acceso" y no ofrece enlaces, sin depender del catálogo. En la ficha, el texto de acceso combina el estado de la cuenta con esa baja: una cuenta `ACTIVO` no dice que puede iniciar sesión si su inmobiliaria está dada de baja.
- **Alta:** solo `username`, `email`, `rol` e `inmobiliariaId`. Si no llega la respuesta, o llega un 2xx sin la cuenta creada, no se reintenta el `POST`: se pide revisar el listado. No se genera el enlace de activación sin la identidad confirmada. Crear la cuenta y emitir el enlace son operaciones separadas; si falla el enlace, se reintenta solo el enlace.
- **Edición:** solo viajan los campos que cambiaron. Avisa cuando el cambio cierra sesiones y revoca enlaces. Un error deja el formulario abierto con lo escrito. Si un `409` recarga el listado, la card reconcilia contra la referencia de esa edición: un campo que el operador no tocó toma el valor nuevo; si ambos cambiaron el mismo campo, no se sobrescribe en silencio y hay que revisar antes de reenviar. El backend no ofrece versionado: esto no es concurrencia optimista completa.
- **La propia cuenta:** después de editarla o desactivarla, `AuthProvider.refresh()` vuelve a leer `/auth/me`. Si el backend revocó la sesión, se cierra y lleva al login; si solo cambió el nombre, se actualiza sin desmontar la pantalla y un error transitorio de `/auth/me` no cierra la sesión. Si el cambio puede afectar el acceso (email, rol, inmobiliaria o desactivación) y no se puede verificar la identidad, no se siguen mostrando los permisos anteriores: queda la pantalla de reintento de sesión, sin simular un logout que el servidor no confirmó.
- **Ficha de inmobiliaria:** "Usuarios asociados" reutiliza el mismo listado, solo con la ficha abierta y con `USERS_VIEW`. Si falla, el error queda en esa sección. "Gestionar usuarios" abre `/usuarios?inmobiliariaId=`; el id se valida, y si la inmobiliaria está operativa el alta la propone.

### La credencial en el navegador del operador

- Vive solo en el estado del diálogo que la muestra (`useEmisionEnlace`): no pasa a la tabla, al usuario, a toasts, a storage ni a logs.
- Se descarta al cerrar el diálogo y al regenerar. Una respuesta que llega después de cerrar, o de una sesión que cambió (incluida la lectura del cuerpo), no se muestra.
- El enlace se arma con `URL`, el origen de la aplicación y la credencial validada en el fragmento: `/activar#token=…` o `/recuperar#token=…`.
- "Copiado" solo aparece si el portapapeles lo confirma. Si no, el enlace queda seleccionado para copiarlo a mano.
- El vencimiento que se muestra es el `expiresAt` de la respuesta.

### Pantallas públicas `/activar` y `/recuperar`

Fuera del Layout y sin sesión. Comparten con el Login la foto, el logo y la tarjeta (`components/Acceso/PantallaAcceso`), y un formulario con contraseña, confirmación y visibilidad (`autocomplete="new-password"`, sin medidor de fortaleza). Muestran la [política vigente](#política-de-contraseñas) desde `lib/validations/password.js`. La confirmación no se envía.

- **Fragmento:** se lee una vez, queda en memoria y se quita de la URL con `replace` de React Router. Antes de leerlo se espera a que `AuthProvider` termine de comprobar la sesión, que vuelve a montar la aplicación. StrictMode no lo pierde. Al recargar ya no está, y se pide volver a abrir el enlace original. Otro enlace en la misma pestaña, o el paso entre `/activar` y `/recuperar`, abre un ciclo nuevo: se limpian contraseña, confirmación, visibilidad, errores y esperas, y una respuesta tardía del enlace anterior no modifica el actual.
- **Uso:** solo al enviar, por `POST` con `{ token, password }` (`apiFetch`: un `401` acá no cierra ninguna sesión). Un token sin forma de credencial no se envía. El éxito exige el `200` del contrato (`success: true` y `message`). Un 2xx ilegible no se muestra como éxito ni afirma que el enlace sigue disponible.
- **Estados:** `ENLACE_INVALIDO` da un único mensaje y descarta la credencial. Ante un error de conexión, del servidor, de política o un `429`, la credencial se conserva para reintentar. El `429` respeta `Retry-After` y aclara que, si el enlace venció, hay que pedir otro.
- **Al terminar** no se inicia sesión: se ofrece ir al login. Si en el navegador hay otra sesión abierta, se avisa y no se cierra sola; recién a pedido se cierra (`logout`) y se va al login, para no entrar con otra identidad. Si era la misma cuenta y se recuperó, el backend ya la había cerrado.
- **Login:** conserva su diseño y aclara "¿Olvidaste tu contraseña? Contactá a la administración." La recuperación sigue siendo asistida.

### Diálogos

`useDialogoTeclado` mantiene el foco dentro del diálogo de arriba (Tab y Shift+Tab giran), lo mueve adentro al abrir y lo devuelve al cerrar. Escape cierra solo ese diálogo. Lo usan los diálogos de Usuarios y, con `closeOnEscape`, `EditarBase` y `EliminarBase`: los demás módulos no cambian.

### Limitaciones

- Si durante el uso de un enlace cambia la sesión del navegador (por ejemplo, un logout en otra pestaña), la aplicación se vuelve a montar y la credencial en memoria se pierde: hay que volver a abrir el enlace.
- El contador del límite de intentos de los enlaces es por proceso y por origen, como el del login.
- La [política de contraseñas](#política-de-contraseñas) tiene una copia en el frontend (`lib/validations/password.js`) que hay que mantener igual a la del backend. La lista de contraseñas débiles es solo del backend.

## Implementado en D4.3C (backend): la cuenta propia

Cualquier rol puede cambiar su nombre visible y su contraseña, y ver y cerrar sus sesiones abiertas. La cuenta es siempre la de la sesión: ningún endpoint recibe el id de otra cuenta, y email, rol, inmobiliaria y estado siguen siendo de la administración. La pantalla es [Mi cuenta](#implementado-en-d43c-frontend-mi-cuenta).

### Contrato HTTP de la cuenta

| Endpoint | Éxito | Errores |
|---|---|---|
| `PATCH /api/cuenta/perfil` `{ username }` | `200` `{ success, data: { user } }`, el mismo `user` de `/auth/me` | `400` si el nombre no es válido o llega otro campo, `401`, `403` CSRF |
| `POST /api/cuenta/password` `{ passwordActual, passwordNueva }` | `200` `{ success, message }` y borra la cookie | Ver abajo |
| `GET /api/cuenta/sesiones` | `200` `{ success, data: { sesiones } }` | `401` |
| `PATCH /api/cuenta/sesiones/:id/revocar` | `200` `{ success, data: { revocada } }` | `400` id inválido, `401`, `403` CSRF, `404`, `409 SESION_ACTUAL` |
| `PATCH /api/cuenta/sesiones/revocar-otras` | `200` `{ success, data: { revocadas } }` | `401`, `403` CSRF |

- **Cambiar el nombre** no cierra sesiones, no revoca enlaces ni se audita (AI-070). Si la administración lo cambia a la vez, queda el último.
- **Los dos bodies son estrictos:** un campo de más responde `400 VALIDATION_ERROR` en vez de ignorarse. La confirmación de la contraseña nueva la controla el cliente y no se envía.

### Cambio de la propia contraseña

| Respuesta | Cuándo | La sesión |
|---|---|---|
| `200` | Cambió la contraseña | Cerrada, con todas las demás de la cuenta. La cookie se borra |
| `400 VALIDATION_ERROR` | La nueva no cumple la [política](#política-de-contraseñas) o es idéntica a la actual (se comparan los dos textos recibidos, sin Argon2id) | Sigue abierta |
| `400 PASSWORD_ACTUAL_INCORRECTA` | La actual no coincide. No es `401`, que para el frontend significa sesión cerrada | Sigue abierta |
| `401` | La sesión ya no vale: otro cambio, una recuperación, un logout o una desactivación la cerró, también mientras se procesaba el pedido | No se cambió nada |
| `409 CONFLICT` | La contraseña guardada cambió entre la verificación y la escritura sin cerrar esta sesión. Por la API no pasa (todo cambio de contraseña cierra las sesiones); cubre una escritura directa en la base | No se cambió nada |
| `429` con `Retry-After` | Límite de intentos o falta de capacidad para Argon2id | Sigue abierta |

**Concurrencia.** Igual que el login y el uso de un enlace: verifica la actual y calcula el hash nuevo sin transacción ni locks. Después, en una transacción corta, bloquea la cuenta con `bloquearCuentaParaCambio` (el mismo lock que la recuperación y la desactivación), vuelve a leerla y exige que siga operativa, que la sesión del pedido siga vigente y que el hash sea el que se verificó. Si algo cambió, no escribe nada. Recién entonces guarda la contraseña, registra el evento y revoca enlaces y sesiones, todo en la misma transacción. No toma el lock de administración: no cambia rol ni estado. El orden de locks sigue siendo inmobiliaria → usuario → enlaces → sesiones.

| A la vez | Resultado |
|---|---|
| Login con la contraseña anterior | Si el cambio confirma primero, el login responde `401`. Si el login confirma primero, el cambio espera y cierra también esa sesión nueva |
| Otro cambio desde otra sesión de la cuenta | Se aplica uno; el otro encuentra su sesión cerrada y responde `401` |
| Recuperación con un enlace | Si la recuperación confirma primero, el cambio responde `401`. Si el cambio confirma primero, el enlace ya está revocado y la recuperación responde `ENLACE_INVALIDO` |
| Desactivación administrativa | Si la desactivación confirma primero, el cambio responde `401`. Si el cambio tiene la cuenta bloqueada, la desactivación espera y se aplica sobre la contraseña nueva |

**Resultado incierto.** Si no llega la respuesta, `GET /auth/me` lo resuelve: un cambio confirmado siempre cierra la sesión del pedido, así que un `200` significa que no se aplicó y se puede reintentar.

**Límites.** Una contraseña actual incorrecta cuenta como fallo, con los mismos topes del login por cuenta y generales (10 cada 15 minutos por cuenta, 60 por minuto en total), en contadores propios con la clave del id de la cuenta: equivocarse acá no bloquea el login, y una sesión robada no sirve para adivinar la contraseña sin límite. Los demás rechazos no consumen el cupo y un cambio correcto lo vacía. Verificar y calcular el hash usan el tope de capacidad de Argon2id compartido con el login y los enlaces. Como los del login, los contadores viven en la memoria del proceso.

### Auditoría del cambio de contraseña

| Acción | Actor | Detalles |
|---|---|---|
| `CAMBIO_PASSWORD` | La propia cuenta | `{ origen: 'TITULAR' }` |
| `REVOCACION_ENLACES`, `REVOCACION_SESIONES` | La propia cuenta | Motivo `CAMBIO_PASSWORD` y cantidad, solo si había |

Ni el evento ni el log guardan contraseñas, hashes ni credenciales. El log registra el cambio y los rechazos con el `userId`.

### Sesiones propias

`GET /api/cuenta/sesiones` lista las sesiones **vigentes** de la cuenta (ni cerradas ni vencidas), la de actividad más reciente primero. Cada una trae `id`, `createdAt`, `lastActivityAt`, `expiresAt`, `venceAt`, `dispositivo` y `actual`:

- **`actual`** marca la sesión de la cookie del pedido. Se compara el hash de la credencial dentro del servicio; el hash nunca sale en la respuesta.
- **`venceAt`** es cuándo vence si no hay más actividad: lo primero entre `expiresAt` y `lastActivityAt` + 30 minutos. Como la actividad se registra como mucho una vez por minuto, puede adelantarse hasta un minuto.
- Si la sesión del pedido se cerró entre `authenticate` y la consulta, responde `401` en lugar de una lista sin la actual.

**Cerrar una sesión** (`PATCH /api/cuenta/sesiones/:id/revocar`):

| Respuesta | Cuándo |
|---|---|
| `200` `revocada: true` | Era una sesión vigente de la cuenta, distinta de la del pedido. Desde el request siguiente, quien la use recibe `401` |
| `200` `revocada: false` | Era de la cuenta pero ya estaba cerrada o vencida: idempotente, no escribe ni audita |
| `404` | No existe o es de otra cuenta. Se responde igual, para no revelar que existe |
| `409 SESION_ACTUAL` | Es la del pedido. Se cierra con `POST /auth/logout`, que además borra la cookie y avisa a las demás pestañas |
| `401` | La sesión del pedido ya no vale. No se cerró nada |

**Cerrar todas las demás** (`PATCH /api/cuenta/sesiones/revocar-otras`) cierra las vigentes menos la del pedido, que sigue abierta, y devuelve cuántas cerró; con ninguna responde `revocadas: 0`. Una vencida no cuenta: ya no servía.

Ninguna de las dos toca la cookie ni los enlaces de la cuenta.

**Concurrencia.** Las dos escrituras usan la misma transacción del titular que el cambio de contraseña: `bloquearCuentaParaCambio`, relectura de la cuenta y comprobación de que la sesión del pedido sigue vigente. Si no sigue vigente, responden `401` sin escribir. El cierre es un `UPDATE` condicional sobre las sesiones vigentes, así que dos pedidos simultáneos no cierran ni auditan dos veces.

| A la vez | Resultado |
|---|---|
| Login de la misma cuenta | El `FOR SHARE` del login choca con el lock. Si el login confirma primero, "cerrar las demás" también cierra esa sesión nueva. Si "cerrar las demás" confirma primero, el login espera y su sesión queda abierta |
| Cambio de contraseña o recuperación | Si confirman primero, cierran todas las sesiones y el cierre del titular responde `401`. Si el cierre confirma primero, el cambio desde una sesión ya cerrada responde `401`, y la recuperación se aplica después y cierra también la actual |
| Logout de la sesión a cerrar | El logout no toma el lock de la cuenta. Si ya la cerró, el cierre responde `revocada: false` y no audita |
| Logout de la sesión del pedido, después de comprobarla | El cierre de las demás se aplica igual y el logout queda después: es lo mismo que haberlos pedido en ese orden |
| Dos pedidos desde dos sesiones | Se ordenan por el lock. Dos "cerrar las demás": el primero cierra la sesión del segundo, que responde `401`. Dos cierres de la misma sesión: uno la cierra y el otro responde `revocada: false` |

**Auditoría.** Solo los cierres efectivos, con la acción existente `REVOCACION_SESIONES`, actor = la propia cuenta y `{ motivos: ['CIERRE_POR_TITULAR'] }` o `['CIERRE_OTRAS_POR_TITULAR']`, más la cantidad. El log estructurado registra el `userId` y el id de la sesión cerrada, nunca la credencial. Si falla el registro del evento, no se cierra nada.

### Dispositivo

Al iniciar sesión, el backend deriva del `User-Agent` una etiqueta como "Chrome · Windows", "Safari · iOS" o solo una de las dos partes, y guarda **solo esa etiqueta** en `Sesion.dispositivo` (hasta 80 caracteres; nula si no reconoce nada). Las etiquetas salen de una lista cerrada de familias de navegador y sistema (`src/utils/dispositivo.ts`), así que no copian versiones, modelos ni ningún texto del encabezado. No se guardan el `User-Agent`, la IP ni la ubicación.

Es orientativa: el cliente declara el `User-Agent` y puede falsearlo, así que no participa de ninguna decisión de seguridad. Chromium además lo reduce a la familia. Que Firebase Hosting reenvíe el `User-Agent` al backend se confirma en D4.4; si no lo reenvía, las sesiones quedan con dispositivo nulo, que la pantalla mostrará como "Dispositivo desconocido".

### Migración de D4.3C

`20261221120000_sesion_dispositivo_enlace_restrict`, posterior a la de la seña (`20261220120000`):

```sql
ALTER TABLE "EnlaceAcceso" DROP CONSTRAINT "EnlaceAcceso_createdById_fkey";
ALTER TABLE "EnlaceAcceso" ADD CONSTRAINT "EnlaceAcceso_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Sesion" ADD COLUMN "dispositivo" VARCHAR(80);
```

- **Datos:** no borra ni modifica filas. Las sesiones existentes conservan su vigencia y quedan con `dispositivo` nulo, sin completado. El CHECK y el índice único parcial de `EnlaceAcceso` no se tocan.
- **`createdById` con `Restrict`:** borrar al operador que emitió un enlace ya no borra el enlace. En la práctica no cambia nada, porque la auditoría (también `Restrict`) ya impedía borrar a quien emitió alguno, y ningún backend borra usuarios. `SEED_RESET` de `seed.users_inmobiliarias.ts` ahora borra los enlaces antes que los usuarios. La relación con el destinatario (`userId`) sigue en `Cascade`.
- **Backend anterior:** compatible sin excepciones. No conoce la columna nueva y sus sesiones quedan con dispositivo nulo. No hace falta revertir la migración para volver a él.
- **CD:** `check-migrations.sh` la clasifica como aditiva (no tiene ninguno de sus patrones), así que no va en `migraciones-aprobadas.txt`. No necesita permisos nuevos: los de tabla de `Sesion` y `EnlaceAcceso` cubren la columna.
- **Bloqueos (medidos en PostgreSQL 17):** Prisma aplica el script en una sola transacción, así que el enlace nunca queda sin restricción y un error no deja cambios a medias. Quitar la restricción anterior bloquea por completo `EnlaceAcceso` y también `User`, porque borra sus triggers de integridad; la columna nueva bloquea por completo `Sesion`. Mientras dura, ni siquiera se leen: los requests autenticados esperan. Dura un instante porque no reescribe tablas y validar la restricción nueva recorre solo `EnlaceAcceso`. Antes de empezar espera que terminen las transacciones en curso sobre esas tablas, y mientras tanto los requests nuevos esperan detrás: no conviene aplicarla con una consulta larga en curso. No usa `lock_timeout`: si se agotara, la migración quedaría marcada como fallida en `_prisma_migrations` y habría que resolverla a mano, y ese procedimiento no está documentado.

## Implementado en D4.3C (frontend): Mi cuenta

Página `/mi-cuenta` dentro del Layout, para los cuatro roles (`ProtectedRoute` y `ACCOUNT_ACCESS`), a la que se llega con "Mi cuenta" del menú de perfil. Reemplaza al modal de solo lectura (`User.jsx`, eliminado). Cabecera de identidad y tres pestañas: Mi perfil, Seguridad y Sesiones, con la activa en `?seccion=`. Las operaciones están en `lib/api/cuenta.js`, que usa solo `http()`: un `401` cierra la sesión local por el camino de siempre, y la respuesta de una sesión que cambió se descarta (`withCurrentSession`).

- **Nombre.** Solo se edita el nombre; email, rol, inmobiliaria y fecha de alta se muestran como datos. Después de guardar, `AuthProvider.profileChanged()` relee la identidad con `refresh()` (sin desmontar nada) y avisa `perfil` a las demás pestañas, que también llaman a `refresh()`. Un formulario abierto en otra pestaña conserva lo escrito: el campo del nombre solo toma el nombre nuevo si no se estaba editando.
- **Contraseña.** Las tres contraseñas viven solo en el estado del formulario y se borran al terminar; la confirmación no se envía. `PASSWORD_ACTUAL_INCORRECTA` y los errores de la política van junto a su campo y la sesión sigue abierta. El `429` muestra una cuenta regresiva calculada con el reloj desde `Retry-After`, que no se atrasa si la pestaña queda en segundo plano.
- **Cambio confirmado.** `AuthProvider.passwordChanged()` cierra la sesión local sin pedir un logout (el backend ya la cerró y borró la cookie) y avisa `password` a las demás pestañas. Todas van al login con `endReason: "password"`: "Contraseña actualizada correctamente. Iniciá sesión con la nueva contraseña."
- **Resultado incierto.** Sin respuesta, un `5xx` (puede venir de un proxy con el cambio ya aplicado) o un `2xx` ilegible. El cambio nunca se reintenta solo. La pantalla consulta `/auth/me` con `refresh()`: si la sesión sigue abierta, avisa que por ahora no cambió pero que el pedido anterior podría seguir procesándose; si ya no vale, va al login con `endReason: "password-uncertain"`, que no afirma que la contraseña cambió.
- **Sesiones.** Se piden al abrir la pestaña, con la actual primero y luego el orden del backend. La actual no tiene botón propio: se cierra con el logout. Cada cierre se confirma; `revocada: false` y el `404` se informan como "ya estaba cerrada o venció" y "ya no existe", y después se vuelve a pedir la lista sin mostrar "Cargando…". "Cerrar las demás" solo aparece si hay otras e informa las `revocadas` que devuelve el backend. Salir de la pestaña cancela la consulta en curso.
- **Envíos duplicados.** Cada operación ignora un segundo envío mientras la primera sigue en curso.

Los avisos entre pestañas siguen siendo solo el tipo de evento (`logout`, `changed`, `perfil`, `password`): nunca llevan datos ni contraseñas.

## Implementado en D4.3C (backend): inicialización del primer administrador

Comando interno `src/scripts/inicializar-administrador` para una base sin administradores operativos (#403). No hay endpoint: corre como Cloud Run Job sobre la imagen `api`, con acceso directo a la base. El procedimiento está en [docs/cloud/inicializacion-administrador.md](../cloud/inicializacion-administrador.md).

- **No fija ninguna contraseña.** Crea una cuenta ADMINISTRADOR `PENDIENTE_ACTIVACION`, sin inmobiliaria, y emite un enlace de ACTIVACION con las reglas de siempre (48 horas, uso único, solo el hash en la base, el anterior revocado). El titular elige la contraseña en `/activar`, con la política vigente.
- **Entrada** por variables de entorno (`BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_NOMBRE`, `BOOTSTRAP_CONFIRMAR` y `BOOTSTRAP_PUBLIC_KEY`), con las validaciones de Usuarios. El rol no es configurable y se rechaza cualquier otra `BOOTSTRAP_*`.
- **Guardas:** `--target=local` (PostgreSQL local y descartable) o `--target=produccion` (solo el Job `federala-prod-admin-bootstrap` del proyecto `cclf-produccion`), y `--expect-db` igual a `current_database()`.
- **Elegibilidad:**
  - rechaza si hay un administrador operativo, si hay varios pendientes, si hay un pendiente con otro email o si el email es de otra cuenta (no eleva privilegios ni reactiva);
  - con el mismo email de un pendiente, reemite su enlace;
  - los administradores inactivos no cuentan.
- **Concurrencia:** una sola transacción.
  1. Toma `bloquearAdministracionUsuarios`, que serializa con otra inicialización y con toda la administración de cuentas.
  2. Toma la fila de cada administrador pendiente con `bloquearCuentaParaCambio`. El uso de un enlace no toma el lock de administración, pero sí esa fila: así una activación simultánea queda ordenada con la inicialización.
  3. Recién entonces lee y decide.
- **Atomicidad:** cuenta, auditoría, enlace y sobre se preparan en esa transacción, y el sobre se imprime después de confirmar. Si se confirma y se pierde la salida, se vuelve a ejecutar con el mismo email: se reemite.
- **Auditoría:** `CREACION` y `EMISION_ENLACE` sin actor y con `origen: 'INICIALIZACION'`. Una reemisión no repite `CREACION`. `EnlaceAcceso.createdById`, obligatorio, es la propia cuenta: es una referencia técnica, no un operador. Por eso el `ACTIVACION` posterior muestra `emitidoPor` igual a la propia cuenta.
- **Emisión separada de la administrativa:** la emisión va por `crearEnlaceDeInicializacion`, separada de `crearEnlace`. Un test de arquitectura comprueba que ninguna ruta, controller ni servicio de la app la importa.
- **Sobre:** el enlace sale en un sobre RSA-OAEP-SHA256 + AES-256-GCM (`src/scripts/sobre/sobreCifrado.ts`, compartido con el seed de staging, con el mismo formato v1). Contiene solo la cuenta, el email, el token y el vencimiento. Se abre en local con `abrir`, que arma `/activar#token=…` sobre el origen que indica quien lo abre y guarda el enlace en un archivo fuera del repositorio.

## Transición desde JWT y bcrypt

Un hash bcrypt no se puede convertir a Argon2id sin conocer la contraseña, así que hay que fijar una nueva. Es viable porque local, QA y staging solo tienen cuentas ficticias. Ningún procedimiento borra ni recrea usuarios: conservan id, inmobiliaria, historial y auditoría. **No usar una contraseña común para varias cuentas.**

| Entorno | Procedimiento |
|---|---|
| Local | Volver a correr `npm run seed:qa` para las cuentas con las que se entra. `npm run seed:core` renueva las suyas con contraseñas aleatorias que nadie conoce: no sirven para iniciar sesión. |
| QA local | Volver a correr `npm run seed:qa`, con las `QA_PASS_*` de `.env.qa`. También cierra las sesiones y revoca los enlaces de esas cuentas. |
| Staging, cuentas demo | `staging-seed plan` y `apply` con `--rotate-passwords`. Genera una contraseña por cuenta y la entrega en un sobre cifrado: [dataset-demo-staging.md](../cloud/g4/dataset-demo-staging.md). |
| Otras cuentas | Un administrador que ya pueda entrar les genera un enlace de recuperación desde [Usuarios](#módulo-usuarios). |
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
   UPDATE "EnlaceAcceso" SET "revokedAt" = now() AT TIME ZONE 'UTC'
    WHERE "consumedAt" IS NULL AND "revokedAt" IS NULL AND "userId" = (SELECT "id" FROM "User" WHERE "email" = '<email>');
   COMMIT;  -- ROLLBACK si el SELECT no devolvió exactamente la cuenta esperada
   ```
   Cada `UPDATE` de `User` tiene que afectar una fila. La cuenta debe estar `ACTIVO` y con `activadoAt`; este paso no la activa.
3. Entregar la contraseña a su titular por un canal privado, sin dejarla en tickets, chats ni el historial de la terminal.

Este camino no pasa por la API, así que no deja un evento en `AuditoriaUsuario`: hay que registrar quién lo hizo y cuándo.

## Transición en staging

La API y el frontend nuevos se publican juntos: ninguno funciona con la versión anterior del otro. El CD los despliega en una sola ejecución, en el orden migración → API → Jobs → Hosting, sin pausas intermedias. **Desde que la API recibe el tráfico hasta que se restablecen las contraseñas (paso 5) nadie puede entrar.** Conviene avisar antes.

**Antes del CD**

1. **Backup a demanda** de Cloud SQL, y confirmar que terminó ([backups](../cloud/g5/recuperacion.md)).
2. **Permisos.** La migración no otorga ninguno: `federala_app` accede a `Sesion` y `EnlaceAcceso` solo si los privilegios por defecto de `federala_migrate` cubren las tablas y secuencias nuevas. Comprobarlo antes, porque el CD no se detiene entre la migración y la API:
   ```sql
   -- Esperado: una fila para tablas (r) y otra para secuencias (S) que incluyan a federala_app
   SELECT pg_get_userbyid(defaclrole) AS otorga, defaclobjtype AS tipo, defaclacl AS permisos FROM pg_default_acl;
   ```
   Si no los cubren, acordar el `GRANT` con quien administra la base y aplicarlo apenas termine el Job `migrate`. Sin los de `Sesion` falla el login; sin los de `EnlaceAcceso`, los enlaces y la rotación de las cuentas demo del paso 5.
3. **Configuración del servicio:** `FRONTEND_URL` igual a `https://la-federala-staging-utn.web.app`, sin barra final. `JWT_SECRET` queda como está: la API nueva lo ignora.

**CD y restablecimiento**

4. **Ejecutar el CD** en modo `deploy`. El smoke comprueba, sin iniciar sesión, el `401` sin sesión, el rechazo CSRF y que el origen del sitio esté autorizado, primero contra Cloud Run y después a través de Hosting.
   - La primera publicación con un rewrite a Cloud Run puede exigir al deployer un permiso que hoy no está confirmado. Si `deploy-hosting` falla por eso, la API nueva ya tiene el tráfico: resolver el permiso y volver a ejecutar el CD.
   - Con las tablas ya creadas, confirmar los permisos reales:
   ```sql
   -- Esperado: dos filas, con las dos columnas en true
   SELECT t, bool_and(has_table_privilege('federala_app', format('%I', t), p)) AS tabla,
          has_sequence_privilege('federala_app', format('%I', t || '_id_seq'), 'USAGE') AS secuencia
   FROM unnest(ARRAY['Sesion', 'EnlaceAcceso']) AS t, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p
   GROUP BY t;
   ```
5. **Restablecer las contraseñas** con la [sección anterior](#transición-desde-jwt-y-bcrypt).

**Validación**

6. **Sesión, en el navegador y sobre el sitio de Hosting:** la [lista de abajo](#firebase-hosting-qué-falta-comprobar).
7. **Negocio y documentos:** una operación comercial por rol, y subir, ver y descargar un documento.
8. **Más adelante**, cuando ya no se considere volver a la versión anterior, retirar `JWT_SECRET` y `JWT_EXPIRES_IN` de Cloud Run y después de Secret Manager.

**Rollback.** Antes del paso 5 se puede volver si se revierten **juntas** la API y Hosting: el esquema de esta migración es compatible y las contraseñas bcrypt siguen ahí. Desde el paso 5, la versión anterior no reconoce las contraseñas restablecidas: hay que corregir hacia adelante. Lo mismo vale si el despliegue incluye también la migración de D4.1, que es [incompatible con el backend previo](#despliegue-y-rollback). Los comandos que muestra el reporte del CD no distinguen estos casos. Ver [recuperacion.md, paso 8](../cloud/g5/recuperacion.md#8-validar-el-esquema-antes-de-un-rollback-de-código).

## Pendiente

- **Validar D4.2 en staging** ([qué falta comprobar](#firebase-hosting-qué-falta-comprobar)). Hasta entonces #407 sigue abierto.
- **Primer administrador en producción (#403):** el comando y el [runbook](../cloud/inicializacion-administrador.md) están listos. La identidad `federala-prod-admin-bootstrap` está declarada en Terraform y aprovisionada, según la evidencia del responsable. Falta ejecutar el procedimiento.
- **Despliegue de identidad:** D4.1 a D4.3 se despliegan juntas al completar D4.3C y validar D4.4 (permisos efectivos de PostgreSQL y límites en Cloud Run).
- Límite de intentos por origen en Cloud Run: requiere validar la IP del cliente en la topología definitiva.

MFA y correo transaccional quedan fuera y no tienen una decisión registrada.

## Política de contraseñas

Aprobada para D4.3C. Rige al fijar una contraseña: activación, recuperación y cambio de la propia contraseña. Está en un solo lugar del backend (`passwordSchema`, `src/validations/password.validation.ts`); el frontend tiene una copia para avisar antes de enviar.

| Regla | Valor |
|---|---|
| Largo | De 12 a 128 caracteres Unicode (puntos de código): un emoji cuenta uno, en el backend y en el frontend. El máximo protege a Argon2id de textos arbitrariamente largos |
| Composición | Ninguna: no exige mayúsculas, números ni símbolos. Admite espacios, frases y gestores de contraseñas |
| Vencimiento | Ninguno: no hay cambios periódicos obligatorios |
| Contraseñas débiles | Lista local (`src/validations/passwordsDebiles.ts`), solo en el backend. Coincidencia exacta con la contraseña completa, sin distinguir mayúsculas: no se rechaza por contener una palabra |
| Forma | Se usa exacta: no se recorta, normaliza ni trunca |

**Contraseñas anteriores.** El login y la contraseña actual del cambio no pasan por la política, solo por el máximo, así que las cuentas con contraseñas más cortas siguen entrando y pueden cambiarla. Los seeds de desarrollo, QA y demo escriben directo en la base y tampoco la aplican.

**Mantener la lista.** Agregar entradas en minúsculas, de 12 caracteres o más y sin repetir; `tests/unit/validations/password.validation.test.ts` lo comprueba. Si cambia el mínimo, cambiar también `PASSWORD_MIN` en `frontend/src/lib/validations/password.js`.

## Firebase Hosting: qué falta comprobar

**El rewrite está configurado, pero no se ejecutó en GCP.** La documentación de Firebase confirma que admite Cloud Run en `southamerica-east1`, que gana el primer rewrite que coincide, que de las cookies solo pasa `__session` y que el CDN no guarda contenido dinámico salvo que la respuesta lo pida. No detalla el tratamiento de `Set-Cookie`, el tamaño máximo del body ni los permisos para publicar el rewrite.

El smoke del CD comprueba que `/api` llega a Cloud Run, que `Origin` y `X-CSRF-Protection` no cambian y que la respuesta es `no-store`. El resto se comprueba a mano en staging, con las herramientas del navegador:

- el login deja la cookie `__session` con `HttpOnly`, `Secure`, `SameSite=Lax` y `Path=/api`, y la sesión sigue al recargar;
- el logout la borra, y volver atrás no muestra datos;
- con dos cuentas en dos navegadores, cada una ve solo lo suyo: ninguna respuesta sale de una caché compartida;
- subir un archivo cercano a 20 MB, el máximo de la aplicación;
- descargar un documento: la URL firmada va directo a Cloud Storage, sin cookie ni cabeceras propias;
- exportar el Excel más grande. **Hosting corta a los 60 segundos con `504`**, el mismo plazo que ya usa el frontend para las exportaciones.
