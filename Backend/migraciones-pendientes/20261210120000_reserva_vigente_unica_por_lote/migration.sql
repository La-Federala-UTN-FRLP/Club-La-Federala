-- Como máximo una reserva comercialmente vigente y no consumida por lote (T-10, #394/#395).
-- Predicado = whereReservaOcupaLote (src/domain/loteState/loteState.rules.ts): ACTIVA, ACEPTADA o
-- CONTRAOFERTA sin venta asociada. Las reservas consumidas (ventaId no nulo) y las finalizadas
-- (CANCELADA, RECHAZADA, EXPIRADA) quedan fuera: un lote puede tener muchas como historial.
-- La aplicación ya lo garantiza bloqueando el lote (AI-059); el índice es la barrera de la base.
--
-- Precondición: si hay lotes con más de una reserva vigente, la migración falla sin modificar datos.
-- Se concilian antes, fuera de esta migración (#315). Si entre la comprobación y la creación del
-- índice entrara un duplicado, CREATE UNIQUE INDEX también falla: la migración no queda a medias.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "public"."Reserva"
    WHERE "estado" IN ('ACTIVA', 'ACEPTADA', 'CONTRAOFERTA') AND "ventaId" IS NULL
    GROUP BY "loteId"
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Hay lotes con mas de una reserva vigente (ACTIVA, ACEPTADA o CONTRAOFERTA sin venta): conciliarlos antes de aplicar esta migracion (#315)';
  END IF;
END $$;

CREATE UNIQUE INDEX "Reserva_loteId_vigente_key" ON "public"."Reserva"("loteId") WHERE "estado" IN ('ACTIVA', 'ACEPTADA', 'CONTRAOFERTA') AND "ventaId" IS NULL;
