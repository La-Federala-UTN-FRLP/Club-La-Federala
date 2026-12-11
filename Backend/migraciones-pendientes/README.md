# Migraciones pendientes de activación

Restricciones únicas parciales aprobadas funcionalmente, preparadas y probadas sobre PostgreSQL 17 local
descartable, **pero todavía no activadas**. Viven fuera de `prisma/migrations` porque el CD aplica
automáticamente toda carpeta nueva de esa ruta (Cloud Run Job con `prisma migrate deploy`) y la imagen
Docker copia `prisma/`. No se despliegan hasta coordinar su activación.

| Carpeta | Índice | Tabla (columna) | Predicado | Invariante | Aprobación |
|---|---|---|---|---|---|
| `20261210120000_reserva_vigente_unica_por_lote` | `Reserva_loteId_vigente_key` | `Reserva` (`loteId`) | `estado IN ('ACTIVA','ACEPTADA','CONTRAOFERTA') AND "ventaId" IS NULL` (= `whereReservaOcupaLote`) | Como máximo una reserva vigente sin venta por lote | T-10 (AI-060) |
| `20261210120100_alquiler_activo_unico_por_lote` | `Alquiler_loteId_activo_key` | `Alquiler` (`loteId`) | `estado = 'ACTIVO'` | Como máximo un alquiler activo por lote | T-10 (AI-060) |
| `20261210130000_plan_vigente_unico_por_venta` | `PlanPago_ventaId_vigente_key` | `PlanPago` (`ventaId`) | `"esVigente" = true` | Como máximo un plan vigente por venta | Cierre de D3.1 (AI-061, RN-008) |

En los tres casos la aplicación ya garantiza la regla bloqueando el lote (reservas y alquileres) o la
venta (planes, `src/services/ventaLock.ts`). El índice agrega la barrera de la base para escrituras que
no pasan por los services, como scripts o cargas manuales.

En planes, `@@unique([ventaId, version])` no alcanza: impide dos planes con la misma versión, no dos
vigentes con versiones distintas. Los planes REEMPLAZADO (`esVigente = false`) quedan fuera del
predicado, así que el historial no tiene límite.

## Pruebas

- `tests/integration/restricciones.pendientes.int.test.ts` (reservas y alquileres) y
  `tests/integration/planes.restriccion.pendiente.int.test.ts` (planes) aplican estos archivos tal cual
  sobre la base descartable. Comprueban que la migración falla sin modificar datos si hay duplicados,
  que el historial se admite, que los services siguen funcionando con el índice creado y que una
  violación del índice termina en 409 sin escrituras parciales. En planes, con el índice aplicado, el
  alta, el pago y el reemplazo funcionan; la violación se fuerza con una inserción directa concurrente
  con un alta, que termina en 409 y deja un solo plan vigente.
- `tests/unit/architecture/restricciones.pendientes.test.ts` verifica sin PostgreSQL el nombre, la tabla,
  la columna y el predicado de cada índice. Para reservas, el predicado debe ser el de
  `whereReservaOcupaLote`; para planes, la columna `esVigente` del modelo. También verifica que cada
  migración tenga su precondición y que ninguna esté todavía en `prisma/migrations`.

## Qué hace cada migración

1. Comprueba que no haya duplicados. Si los hay, lanza `RAISE EXCEPTION` con un mensaje claro y no
   modifica datos: no concilia, no borra, no cambia estados ni `esVigente` y no elige cuál es el
   registro correcto. La conciliación es parte de #315.
2. Crea el índice único parcial. Si entre la comprobación y la creación entrara un duplicado, la
   creación del índice también falla. La garantía es el índice; la detección previa solo da el mensaje
   claro.

## Procedimiento de activación

El procedimiento es común para los tres índices. Pueden activarse juntos o por separado.

### 1. Detección (solo lectura)

Correr las consultas sobre una copia de los datos del entorno, con la autorización correspondiente. Cada
una usa el mismo predicado que su índice y debe devolver 0 filas:

```sql
SELECT "loteId", count(*) FROM "Reserva"
WHERE "estado" IN ('ACTIVA','ACEPTADA','CONTRAOFERTA') AND "ventaId" IS NULL
GROUP BY "loteId" HAVING count(*) > 1;

SELECT "loteId", count(*) FROM "Alquiler" WHERE "estado" = 'ACTIVO'
GROUP BY "loteId" HAVING count(*) > 1;

SELECT "ventaId", count(*) AS vigentes, array_agg(id ORDER BY version) AS planes
FROM "PlanPago"
WHERE "esVigente" = true
GROUP BY "ventaId" HAVING count(*) > 1;
```

### 2. Conciliación controlada (#315)

Resolver los casos encontrados según #315. Es una decisión del negocio y nunca se hace
automáticamente. En planes, además, hay que definir qué plan queda vigente y cómo se tratan los pagos
del otro.

### 3. Versión desplegada del backend

Verificar en staging que la versión desplegada sea compatible con cada índice:

- **Reservas y alquileres:** backend de D2.3 (#426) o posterior. Esa versión incluye D2.2 y bloquea el
  lote en reservas, ventas y alquileres. Con una versión anterior, una carrera podría chocar con el
  índice.
- **Planes:** backend de D3.1 (#431) o posterior. Esa versión bloquea la venta antes de crear o
  reemplazar planes (`ventaLock.ts`) y traduce el conflicto de unicidad a un 409 específico. Con una
  versión anterior, la base igual impediría el duplicado, pero el usuario recibiría el 409 genérico
  del middleware ("Violación de unicidad.").

Como #426 y #431 ya están en `main`, cualquier versión desplegada desde `main` posterior a ambos cumple
los dos requisitos. Igual hay que confirmarlo en el entorno antes de activar.

### 4. Incorporación a la cadena de Prisma

- Mover cada carpeta a `Backend/prisma/migrations/`, renombrándola con un timestamp posterior a la
  última migración aplicada en ese momento. Prisma las aplica en orden de nombre.
- No son destructivas: `.github/scripts/cd/check-migrations.sh` no exige agregarlas a
  `.github/cd/migraciones-aprobadas.txt`. `docker-ci` cuenta las carpetas de migraciones
  automáticamente.
- Agregar a `tests/unit/architecture/migrations.guard.test.ts` un control como el del índice de
  prioridades, para que ninguna migración posterior elimine el índice.
- Quitar el índice activado de `tests/unit/architecture/restricciones.pendientes.test.ts`. En planes,
  invertir además la prueba de `planes.restriccion.pendiente.int.test.ts` que hoy comprueba que el
  índice no está activo.

### 5. Despliegue coordinado

- `CREATE UNIQUE INDEX` sin `CONCURRENTLY` toma un lock SHARE sobre la tabla y bloquea escrituras
  mientras construye el índice. Con el volumen esperado (cientos o pocos miles de reservas, alquileres
  y planes) dura milisegundos. Aun así conviene desplegarlo en un horario de baja actividad.
- No se usa `CONCURRENTLY` porque no puede ir en un bloque transaccional ni junto con la comprobación
  previa.
- Los tres índices pueden desplegarse en la misma ventana. `prisma migrate deploy` se detiene en la
  primera migración que falle y deja aplicadas las anteriores. Por eso conviene repetir la detección
  del paso 1 justo antes del despliegue.

### 6. Verificación posterior

- Confirmar que los índices activados existen:

  ```sql
  SELECT indexname, indexdef FROM pg_indexes
  WHERE indexname IN ('Reserva_loteId_vigente_key', 'Alquiler_loteId_activo_key', 'PlanPago_ventaId_vigente_key');
  ```

- Repetir las consultas de detección; deben devolver 0 filas.
- En staging, comprobar que las operaciones siguen funcionando:
  - una reserva y su cancelación;
  - un alquiler y su finalización;
  - el alta y el reemplazo de un plan, con la venta conservando un único plan vigente.

## Comportamiento con los índices activos

Los services traducen la violación de cada índice (`P2002`) a HTTP 409, sin escrituras parciales:

- **Reservas:** `MENSAJE_RESERVA_VIGENTE_EXISTENTE`.
- **Alquileres:** "El lote ya tiene un alquiler activo".
- **Planes:**
  - Alta: "La venta ya tiene un plan de pago vigente".
  - Reemplazo: `MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO`.
  - El reemplazo es compatible con el índice: dentro de la misma transacción, primero marca el plan
    anterior como no vigente y después crea la versión nueva.

## A tener en cuenta

- `Reserva.ventaId` tiene `onDelete: SetNull`: borrar físicamente una venta convertiría su reserva
  consumida en vigente. Hoy las ventas solo se dan de baja lógicamente. Con el índice activo, un
  borrado físico así fallaría si el lote ya tuviera otra reserva vigente.
