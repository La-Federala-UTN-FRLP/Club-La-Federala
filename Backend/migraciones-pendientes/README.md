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

Estas pruebas describen el estado **pendiente**. Al activar un índice se adaptan según
[Pruebas al activar una restricción](#pruebas-al-activar-una-restricción).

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
- En el mismo PR, adaptar las pruebas y validar la cadena según
  [Pruebas al activar una restricción](#pruebas-al-activar-una-restricción).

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

## Pruebas al activar una restricción

Las pruebas actuales leen el SQL desde `migraciones-pendientes/`, crean el índice a mano sobre la base
descartable y lo borran al terminar. Al activar un índice cambia su estado, no la garantía: cada caso
se conserva con un escenario equivalente para el estado activo. No se eliminan pruebas en bloque; se
adapta solo lo del índice activado y lo de los que siguen pendientes queda como está.

### Qué cambia según el estado

| Aspecto | Restricción pendiente | Restricción activa |
|---|---|---|
| Origen del SQL | `migraciones-pendientes/<carpeta>/migration.sql` | `prisma/migrations/<nuevo timestamp>_<nombre>/migration.sql` |
| Existencia del índice | La prueba lo crea (`aplicar`, `aplicarMigracionCandidata`) y lo borra al terminar | Lo crea `npm run test:integration:migrate`; la prueba comprueba que exista y no lo deja borrado |
| Predicado igual al criterio de la aplicación | `restricciones.pendientes.test.ts`, sobre el archivo pendiente | La misma verificación, sobre el archivo activo |
| Activación accidental | Se comprueba que el índice no esté en `prisma/migrations` | Se invierte: una sola migración lo crea y `migrations.guard.test.ts` impide que otra posterior lo elimine |
| Duplicados previos | Se insertan sin el índice y la migración falla sin modificar datos | Mismo escenario: el caso quita el índice y lo restaura desde el archivo activo |
| Historial, services, 409 sin escrituras parciales, concurrencia | Con el índice creado por la prueba | Igual, con el índice creado por la cadena de migraciones |

### Activación individual, parcial o total

Cada índice tiene sus constantes (`RESERVAS`, `ALQUILERES`, `PLANES`) y sus `describe`. Hay que revisar
también lo que comparten:

- **Individual o parcial:** adaptar solo las referencias al índice activado. Las listas compartidas
  deben quedar solo con los pendientes: `INDICES` de `restricciones.pendientes.int.test.ts` (que
  `quitarIndices` borra antes y después de cada caso) y las expectativas de carpetas y de "no activadas"
  de `restricciones.pendientes.test.ts`. Si un índice activado queda en esas listas, la prueba pendiente
  lo borraría de la base descartable o fallaría.
- **Total:** sin carpetas pendientes, `restricciones.pendientes.test.ts` y los dos archivos de
  integración ya no describen nada pendiente. Sus casos pasan a pruebas de restricciones activas (ver
  abajo) y en ese PR se decide si este README queda como registro o se elimina. Ninguna prueba debe
  seguir leyendo rutas que ya no existen.

### Rutas de lectura del SQL

- Hoy leen de `migraciones-pendientes/`: `restricciones.pendientes.test.ts` (`PENDIENTES`, `sql()`),
  `restricciones.pendientes.int.test.ts` (`PENDIENTES`, `aplicar()`) y
  `planes.restriccion.pendiente.int.test.ts` (`DIR`, `SQL`). Este último lee el archivo al cargar el
  módulo: si la carpeta ya no existe, falla la suite entera y no un caso.
- El archivo activo se ubica por el nombre sin timestamp (`_reserva_vigente_unica_por_lote`,
  `_alquiler_activo_unico_por_lote`, `_plan_vigente_unico_por_venta`), como ya hace "todavía no están
  activadas", o por una constante con el nombre definitivo. La prueba exige que haya exactamente una
  carpeta con ese nombre.
- Al mover la carpeta el contenido del SQL no cambia. Se conservan, sobre el archivo activo, las
  verificaciones del predicado (`ESTADOS_RESERVA_OCUPA_LOTE` en reservas, `'ACTIVO'` en alquileres,
  `esVigente` y la coherencia con el modelo en planes), de la precondición (`RAISE EXCEPTION`) y de la
  ausencia de `DELETE` y `UPDATE`.

### Carpetas pendientes y migraciones activas

- `restricciones.pendientes.test.ts` exige hoy exactamente las tres carpetas y una fila de la tabla de
  este README por carpeta. Al activar, la lista esperada se reduce a las que quedan y la fila del índice
  activado se quita de la tabla.
- "todavía no están activadas en prisma/migrations" se limita a los índices pendientes. Para cada
  activado se comprueba lo contrario: su `CREATE UNIQUE INDEX` está en una sola migración de
  `prisma/migrations` y la carpeta ya no está en `migraciones-pendientes/`.
- En `tests/unit/architecture/migrations.guard.test.ts`, agregar un control como el de
  `Prioridad_loteId_activa_key`: la migración crea el índice con su predicado y su precondición, y
  ninguna posterior lo elimina.

### Pruebas que aplican el índice a mano

`aplicar()` y `aplicarMigracionCandidata()` crean el índice; `quitarIndices()` y el `afterEach` de planes
lo borran con `DROP INDEX IF EXISTS`. Con el índice activo:

- No se aplica a mano: ya existe tras `test:integration:migrate`, y volver a ejecutar el SQL fallaría en
  el `CREATE UNIQUE INDEX`.
- Se quita de esos `DROP`. Si quedara, el primer caso lo borraría y el resto de la ejecución (las suites
  corren en serie, `--runInBand`) seguiría sin la restricción que declara la cadena, sin que ninguna
  prueba lo advierta.
- Las comprobaciones `existeIndice(...)` posteriores a aplicar pasan a ser precondiciones: el índice
  existe antes del caso y sigue existiendo después.

### Pruebas que presuponen que el índice no existe

- **Planes, "no está activa en la cadena de migraciones de Prisma":** se invierte (el índice está en una
  sola migración), en integración o en la prueba de arquitectura.
- **Planes, "sin el índice, una escritura que no pasa por los services puede dejar dos planes
  vigentes":** documenta la brecha que el índice cierra. Con el índice activo, la misma escritura
  directa se rechaza con `P2002` y la detección devuelve 0 filas. Ese es el escenario equivalente; ya lo
  cubre "con el índice, el segundo plan vigente se rechaza…", que se conserva.
- **Alquileres, `lotes.alquileres.integridad.int.test.ts`, "dato heredado con dos alquileres activos"
  (dos casos):** insertan dos alquileres `ACTIVO` en el mismo lote para comprobar que el service
  responde 409 sin elegir ni finalizar ninguno (#315). Con `Alquiler_loteId_activo_key` activo esa
  inserción falla. Mientras `lote.service.ts` conserve la rama de datos heredados, el escenario se
  mantiene: el caso quita el índice, inserta los duplicados, verifica y, en un `finally`, vacía la base
  (`resetDb`) y restaura el índice desde el archivo activo, comprobando que existe. Retirar esa rama del
  service es otra decisión; solo entonces el caso se reemplaza por el rechazo de la inserción con
  `P2002`.
- **Reservas y planes en otras suites:** antes de activar, buscar inserciones directas de dos reservas
  vigentes sin venta en un mismo lote o de dos planes `esVigente = true` en una misma venta, y tratarlas
  igual. `reportes.ventas.int.test.ts` inserta planes directamente, pero con un solo plan vigente por
  venta: es compatible con el índice.
- **Planes, `reportes.cuotasVencidas.int.test.ts`, "ventas con la financiación en revisión (#436)" (tres
  casos: "dos planes vigentes, cadena incompleta e importes incoherentes…", "dos planes vigentes en
  monedas distintas…" y "sin cuotas vencidas, cancelada, eliminada o de otra fracción…"):** insertan dos
  planes `esVigente = true` en la misma venta para comprobar que el reporte la excluye del saldo y la
  lista aparte. Con `PlanPago_ventaId_vigente_key` activo esa inserción falla. Mientras
  `decidirBaseFinanciacion` (`pago.shared.ts`) conserve la causa `MULTIPLES_PLANES_VIGENTES`, el
  escenario se mantiene como el de los alquileres: el caso quita el índice, inserta los planes, verifica
  y, en un `finally`, vacía la base (`resetDb`) y restaura el índice desde el archivo activo,
  comprobando que existe. Los demás casos del archivo tienen un solo plan vigente por venta y son
  compatibles con el índice.

### Datos duplicados previos a la activación

Los casos "con datos incompatibles la detección los encuentra y la migración falla sin modificarlos"
(uno por índice) prueban la precondición del SQL, que sigue en el archivo activo y no puede modificarse
(`check-migrations.sh`). Se conservan con este escenario: el caso quita el índice, inserta los
duplicados, ejecuta el archivo activo y comprueba el error, que los datos no cambiaron y que el índice
no se creó; en un `finally`, vacía la base y restaura el índice desde el mismo archivo.

Las consultas de detección de las pruebas (`detectarReservas`, `detectarAlquileres`,
`detectarDuplicados`) siguen siendo las del paso 1.

### Integridad y concurrencia con el índice activo

Se conservan sin cambiar lo que verifican; solo dejan de crear el índice a mano:

- el historial se admite (reservas finalizadas y consumidas, alquileres finalizados, planes
  reemplazados) y el duplicado se rechaza con `P2002`;
- reservas: consumir la reserva con una venta y cancelarla permite una reserva nueva;
- alquileres: finalizar permite alquilar de nuevo;
- planes: el alta, el pago y el reemplazo funcionan;
- las carreras con `retenerLock` y `esperarBloqueados` contra una escritura directa terminan en 409 con
  el mensaje específico y sin escrituras parciales.

Pueden quedar en un archivo de restricciones activas o pasar a la suite de su dominio
(`reservas.ventas.integridad`, `lotes.alquileres.integridad`, `pagos.concurrencia`). Además, con el
índice en la cadena, todas las suites de integración corren con él, lo que comprueba que los flujos
existentes no chocan con la restricción.

### Validación

En el PR de activación:

1. `npm run typecheck` y `npm test` (incluye `restricciones.pendientes.test.ts` y
   `migrations.guard.test.ts`).
2. Sobre un PostgreSQL 17 local, descartable y vacío, `npm run test:integration:migrate`: aplica la
   cadena completa con la migración nueva al final. Confirmar con la consulta del paso 6 que el índice
   existe.
3. `npm run test:integration` y, al terminar, la misma consulta: el índice sigue existiendo.
4. `npx prisma validate`. No usar `prisma migrate dev` para sincronizar: Prisma no representa índices
   parciales en `schema.prisma` y podría generar un `DROP INDEX`, que es lo que detecta el guard.
5. CI en verde antes del despliegue del paso 5: `backend-ci` repite los pasos 1 a 3; `docker-ci`
   construye la imagen `migrate`, compara la cantidad de carpetas y aplica la cadena verificando
   `_prisma_migrations` y que no queden migraciones pendientes; en el CD, `check-migrations.sh` la
   acepta como no destructiva.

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
