# Identidad y acceso (D4)

Decisiones del rediseño de identidades, roles y autenticación (#402, #403) y qué parte está implementada. El detalle de cada request autenticado está en [backend.md](backend.md#seguridad); las reglas funcionales, en [RN-010](../domain/reglas-negocio.md).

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
- **JWT y bcrypt son transitorios.** Los reemplazan sesiones opacas en cookies y Argon2id en etapas posteriores de D4.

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

Registra creación, cambio de rol, de email y de inmobiliaria, desactivación y reactivación: quién, sobre quién, cuándo y los valores anterior y nuevo. El evento se escribe en la misma transacción que el cambio, así que una operación rechazada o revertida no deja rastro. No registra contraseñas, hashes, tokens ni datos personales más allá del email que cambió. No registra los cambios de contraseña ni de nombre visible. No hay endpoint de consulta.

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

### Limitación transitoria: tokens ya emitidos

Cada request relee la cuenta en la base, así que desactivarla, degradarla o dar de baja su inmobiliaria rige desde el siguiente request. Pero **no es una revocación de sesiones**: el JWT sigue siendo válido hasta que vence (`JWT_EXPIRES_IN`). Por eso:

- si la cuenta o la inmobiliaria se reactiva antes de ese vencimiento, un token emitido antes vuelve a servir;
- cambiar la contraseña o cerrar sesión no invalida los tokens ya emitidos.

Se resuelve con las sesiones opacas. No se agregó un mecanismo paralelo de revocación de JWT.

## Pendiente

- Enlaces de activación y de recuperación, y cambio de la propia contraseña.
- Sesiones opacas en cookies, con su protección CSRF y sus límites de intentos; Argon2id.
- Pantalla de Usuarios, rediseño de Mi Cuenta y gestión visual de sesiones (#402).
- Comando productivo para crear el primer administrador (#403).

MFA y correo transaccional quedaron fuera de D4.1 y no tienen una decisión registrada.

## Política de contraseñas: a confirmar con el Club

No está definida. Sigue vigente la validación anterior de la API (mínimo 6 caracteres); no debe tomarse como la política definitiva.

## Firebase Hosting: validación futura

El frontend y la API se publican hoy en orígenes distintos. Antes de pasar a cookies hay que validar en staging que los rewrites de Firebase Hosting hacia Cloud Run sirvan para exponer la API en el mismo origen, incluidos el reenvío de la cookie de sesión y la ausencia de caché en respuestas autenticadas. D4.1 no cambia nada de esto.
