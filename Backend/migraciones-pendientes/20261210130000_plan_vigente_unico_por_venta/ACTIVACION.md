# Plan de pagos vigente único por venta (#399): activación pendiente

Índice aprobado funcionalmente en el cierre de D3.1 (AI-061, RN-008). Está preparado y probado sobre
PostgreSQL 17 local descartable, pero **todavía no está activo**: vive fuera de `prisma/migrations`
porque el CD aplica automáticamente toda carpeta nueva de esa ruta.

```sql
CREATE UNIQUE INDEX "PlanPago_ventaId_vigente_key" ON "PlanPago" ("ventaId") WHERE "esVigente" = true;
```

La aplicación ya garantiza la regla bloqueando la venta (`src/services/ventaLock.ts`). El índice
agrega la barrera de la base para escrituras que no pasan por los services, como scripts o cargas
manuales. `@@unique([ventaId, version])` no alcanza: impide dos planes con la misma versión, no dos
vigentes con versiones distintas. Los planes REEMPLAZADO (`esVigente = false`) quedan fuera del
predicado, así que el historial no tiene límite.

## Relación con el README de D2.3

La rama de D2.3 (`fix/396-398-integridad-lotes-alquileres`) agrega
`migraciones-pendientes/README.md` con el procedimiento común para sus dos índices (reserva vigente
y alquiler activo). Esta rama sale de un `main` que todavía no lo tiene. Para no generar un conflicto
add/add, esta nota queda dentro de la carpeta del índice.

Cuando las dos ramas estén en `main`, conviene incorporar este índice al README común:

- Agregar una fila a la tabla de índices: `20261210130000_plan_vigente_unico_por_venta` |
  `PlanPago_ventaId_vigente_key` | `"esVigente" = true`.
- Agregar la consulta de detección de abajo a "Antes de activarlas".
- En el paso de versión desplegada, agregar que para este índice el backend debe ser el que bloquea
  la venta en las operaciones financieras (D3.1).
- Mencionar la prueba `tests/integration/planes.restriccion.pendiente.int.test.ts` y el 409 que
  traduce la violación del índice.

Una vez incorporado, esta nota puede eliminarse.

## Qué hace la migración

1. Busca ventas con más de un plan vigente. Si las hay, lanza `RAISE EXCEPTION` con un mensaje claro
   y no modifica datos: no concilia, no elige cuál es el plan correcto y no cambia `esVigente`.
2. Crea el índice. Si entre la comprobación y la creación se colara un duplicado, la creación también
   falla. La garantía es el índice; la detección previa solo da el mensaje claro.

## Pasos de activación

1. **Detección (solo lectura).** Correr la consulta sobre una copia de los datos del entorno, con la
   autorización correspondiente:

   ```sql
   SELECT "ventaId", count(*) AS vigentes, array_agg(id ORDER BY version) AS planes
   FROM "PlanPago"
   WHERE "esVigente" = true
   GROUP BY "ventaId"
   HAVING count(*) > 1;
   ```

2. **Conciliación.** Resolver los casos encontrados según #315. Es una decisión del negocio y nunca
   se hace automáticamente: definir qué plan queda vigente y cómo se tratan los pagos del otro.
3. **Versión del backend.** Verificar en staging que la versión desplegada sea la de D3.1, que bloquea
   la venta antes de crear o reemplazar planes. Con una versión anterior, dos operaciones
   concurrentes chocarían con el índice. La base igual impediría el duplicado, pero el usuario
   recibiría el 409 genérico del middleware ("Violación de unicidad.") en lugar del mensaje
   específico.
4. **Incorporar a la cadena de Prisma.**
   - Mover la carpeta a `Backend/prisma/migrations/`, renombrándola con un timestamp posterior a la
     última migración aplicada en ese momento. Prisma las aplica en orden de nombre.
   - La migración no es destructiva, así que `.github/scripts/cd/check-migrations.sh` no exige
     agregarla a `.github/cd/migraciones-aprobadas.txt`.
   - Agregar a `tests/unit/architecture/migrations.guard.test.ts` un control de que ninguna migración
     posterior elimine el índice.
   - En `tests/integration/planes.restriccion.pendiente.int.test.ts`, invertir la prueba que hoy
     comprueba que el índice no está activo.
5. **Despliegue coordinado.**
   - `CREATE UNIQUE INDEX` sin `CONCURRENTLY` toma un lock SHARE sobre `PlanPago` y bloquea escrituras
     mientras construye el índice. Con el volumen esperado, de cientos o pocos miles de planes, dura
     milisegundos; aun así conviene desplegarlo en un horario de baja actividad.
   - No se usa `CONCURRENTLY` porque no puede ir en un bloque transaccional ni junto con la
     comprobación previa.
   - Si D2.3 todavía no se activó, se pueden desplegar los tres índices en la misma ventana.
6. **Verificación posterior.**
   - Confirmar que el índice existe:
     `SELECT indexdef FROM pg_indexes WHERE indexname = 'PlanPago_ventaId_vigente_key';`
   - Repetir la consulta de detección; debe devolver 0 filas.
   - Hacer un alta y un reemplazo de plan en staging y comprobar que la venta conserva un único plan
     vigente.

## Comportamiento con el índice activo

- La violación (`P2002`) se traduce a 409 sin escrituras parciales:
  - Alta de plan: "La venta ya tiene un plan de pago vigente".
  - Reemplazo: el mensaje de plan desactualizado (`MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO`).
- El reemplazo es compatible con el índice: primero marca el plan anterior como no vigente y después
  crea la versión nueva, dentro de la misma transacción.
- Las pruebas de integración cubren estos casos con el índice aplicado:
  - alta, pago y reemplazo funcionan;
  - con datos incompatibles, la migración falla sin modificar nada;
  - una inserción directa concurrente con un alta termina en 409 y deja un solo plan vigente.
