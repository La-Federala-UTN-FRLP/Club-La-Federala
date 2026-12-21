-- Moneda propia de la seña (AI-080, #447): puede ser distinta de la moneda pactada de la reserva.
--
-- Backfill determinista: hasta ahora la seña estaba, por definición, en la moneda de la reserva
-- (AI-067), así que toda reserva existente queda con "monedaSena" = "moneda", tenga o no seña. No borra
-- filas ni modifica importes.
--
-- Sin DEFAULT a propósito: el valor por defecto es la moneda de cada reserva y lo pone la aplicación.
--
-- Despliegue: la columna es obligatoria y el backend anterior no la conoce, así que sus ALTAS de reservas
-- fallan desde que corre esta migración hasta que se despliega el backend nuevo (y después de un rollback
-- de la aplicación). Lecturas, ediciones y ventas del backend anterior siguen funcionando. Ver AI-080.

-- 1. Columna opcional.
ALTER TABLE "Reserva" ADD COLUMN "monedaSena" "Moneda";

-- 2. Reservas existentes: la moneda de la reserva.
UPDATE "Reserva" SET "monedaSena" = "moneda";

-- 3. Obligatoria.
ALTER TABLE "Reserva" ALTER COLUMN "monedaSena" SET NOT NULL;
