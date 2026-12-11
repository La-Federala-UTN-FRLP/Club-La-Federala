-- Como máximo un alquiler ACTIVO por lote (T-10, #398). Los alquileres FINALIZADO quedan fuera: un
-- lote puede tener muchos como historial. La aplicación ya lo garantiza bloqueando el lote
-- (sincronizarAlquiler, AI-060); el índice es la barrera de la base.
--
-- Precondición: si hay lotes con más de un alquiler activo, la migración falla sin modificar datos.
-- No se elige cuál es el correcto: se concilian antes, fuera de esta migración (#315). Si entre la
-- comprobación y la creación del índice entrara un duplicado, CREATE UNIQUE INDEX también falla.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "public"."Alquiler"
    WHERE "estado" = 'ACTIVO'
    GROUP BY "loteId"
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Hay lotes con mas de un alquiler ACTIVO: conciliarlos antes de aplicar esta migracion (#315)';
  END IF;
END $$;

CREATE UNIQUE INDEX "Alquiler_loteId_activo_key" ON "public"."Alquiler"("loteId") WHERE "estado" = 'ACTIVO';
