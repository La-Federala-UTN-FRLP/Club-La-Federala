-- Como máximo un plan de pagos vigente por venta (#399; aprobado en el cierre de D3.1, PENDIENTE DE
-- ACTIVACIÓN: ver ACTIVACION.md). Los planes REEMPLAZADO (esVigente = false) quedan fuera: una venta
-- puede tener muchos como historial. La aplicación ya lo garantiza bloqueando la venta (ventaLock.ts,
-- AI-061); el índice es la barrera de la base frente a escrituras que no pasan por los services
-- (scripts, cargas manuales).
--
-- @@unique([ventaId, version]) no alcanza: impide dos planes con la misma versión, no dos vigentes con
-- versiones distintas.
--
-- Precondición: si hay ventas con más de un plan vigente, la migración falla sin modificar datos. No se
-- elige cuál es el correcto: se concilian antes, fuera de esta migración. Si entre la comprobación y la
-- creación del índice entrara un duplicado, CREATE UNIQUE INDEX también falla.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "public"."PlanPago"
    WHERE "esVigente" = true
    GROUP BY "ventaId"
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Hay ventas con mas de un plan de pagos vigente: conciliarlas antes de aplicar esta migracion (#399)';
  END IF;
END $$;

CREATE UNIQUE INDEX "PlanPago_ventaId_vigente_key" ON "public"."PlanPago"("ventaId") WHERE "esVigente" = true;
