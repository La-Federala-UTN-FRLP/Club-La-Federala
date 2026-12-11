# Migraciones pendientes de activación

Restricciones únicas parciales aprobadas funcionalmente en T-10 (AI-060), preparadas y probadas sobre
PostgreSQL 17 local descartable, **fuera de `prisma/migrations`**. El CD aplica automáticamente toda
carpeta nueva de `prisma/migrations` (Cloud Run Job con `prisma migrate deploy`) y la imagen Docker
copia `prisma/`: por eso estos archivos viven acá y no se despliegan hasta coordinar su activación.

| Carpeta | Índice | Predicado |
|---|---|---|
| `20261210120000_reserva_vigente_unica_por_lote` | `Reserva_loteId_vigente_key` | `estado IN ('ACTIVA','ACEPTADA','CONTRAOFERTA') AND "ventaId" IS NULL` (= `whereReservaOcupaLote`) |
| `20261210120100_alquiler_activo_unico_por_lote` | `Alquiler_loteId_activo_key` | `estado = 'ACTIVO'` |

Las pruebas `tests/integration/restricciones.pendientes.int.test.ts` aplican estos archivos tal cual y
`tests/unit/architecture/restricciones.pendientes.test.ts` verifica que el predicado de reservas siga
siendo el de `whereReservaOcupaLote` y que todavía no estén en `prisma/migrations`.

## Qué hace cada migración

1. Comprueba que no haya duplicados; si los hay, `RAISE EXCEPTION` con un mensaje claro y no modifica
   datos. No concilia, no borra y no cambia estados (la conciliación es parte de #315).
2. Crea el índice único parcial. Si entre la comprobación y la creación entrara un duplicado, la
   creación del índice también falla: la detección previa no es la garantía, el índice lo es.

## Antes de activarlas

1. Correr las consultas de detección (solo lectura) sobre una copia de los datos del entorno, con la
   autorización correspondiente:

   ```sql
   SELECT "loteId", count(*) FROM "Reserva"
   WHERE "estado" IN ('ACTIVA','ACEPTADA','CONTRAOFERTA') AND "ventaId" IS NULL
   GROUP BY "loteId" HAVING count(*) > 1;

   SELECT "loteId", count(*) FROM "Alquiler" WHERE "estado" = 'ACTIVO'
   GROUP BY "loteId" HAVING count(*) > 1;
   ```

2. Conciliar los casos encontrados según #315 (decisión del negocio; nunca automática).
3. Verificar en staging que la versión desplegada del backend sea la que bloquea el lote en estas
   operaciones (D2.2 y D2.3); con una versión anterior, una carrera podría chocar con el índice.

## Activación

1. Mover cada carpeta a `Backend/prisma/migrations/`, renombrándola con un timestamp posterior a la
   última migración aplicada en ese momento (Prisma las aplica en orden de nombre).
2. No son destructivas: `check-migrations.sh` no exige agregarlas a `.github/cd/migraciones-aprobadas.txt`.
   `docker-ci` cuenta las carpetas de migraciones automáticamente.
3. Agregar a `tests/unit/architecture/migrations.guard.test.ts` un control como el del índice de
   prioridades (que ninguna migración posterior lo elimine) y quitar el control de "no activada".
4. Ventana de despliegue: `CREATE UNIQUE INDEX` (sin `CONCURRENTLY`) toma un lock SHARE sobre la tabla
   y bloquea escrituras mientras construye el índice. Con el volumen esperado (cientos o pocos miles
   de reservas y alquileres) dura milisegundos; aun así conviene aplicarlo en un horario de baja
   actividad. `CONCURRENTLY` no se usa porque no puede ir dentro de un bloque transaccional ni junto
   con la comprobación previa.

## A tener en cuenta

- `Reserva.ventaId` tiene `onDelete: SetNull`: borrar físicamente una venta convertiría su reserva
  consumida en vigente. Hoy las ventas solo se dan de baja lógicamente; con el índice activo, un
  borrado físico así fallaría si el lote ya tuviera otra reserva vigente.
- Los servicios traducen una violación de estos índices a 409 (`MENSAJE_RESERVA_VIGENTE_EXISTENTE`;
  "El lote ya tiene un alquiler activo").
