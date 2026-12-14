-- Moneda pactada de la reserva y de la venta (AI-067, modelo comercial de monedas).
--
-- Migración aditiva: dos columnas NOT NULL con valor por defecto (USD) sobre el enum "Moneda" que ya
-- existe. No borra filas ni modifica importes: solo completa la moneda de las filas existentes.
--
-- Backfill determinista (decisión B3):
-- - venta con planes de pago (de cualquier versión) en una sola moneda → esa moneda;
-- - venta sin planes → USD (el valor por defecto);
-- - reserva consumida por una venta → la moneda de esa venta;
-- - reserva sin venta → USD (el valor por defecto).
--
-- Contradicción: una venta con planes en más de una moneda no tiene una moneda inequívoca. La migración
-- no elige una: se detiene antes de cualquier cambio (no queda ninguna columna agregada) e informa las
-- ventas afectadas, para resolverlas con el Club antes de volver a aplicarla. Hoy ningún camino de la
-- aplicación crea esa situación (el reemplazo y la corrección conservan la moneda del plan vigente).
--
-- Compatibilidad durante el despliegue (el job de migraciones corre antes que el backend nuevo): el
-- backend anterior no lee ni escribe estas columnas; sus altas reciben USD por defecto. Un plan en ARS
-- creado por el backend anterior en esa ventana dejaría su venta en USD: la regla de revisión M3
-- (MONEDA_PLAN_NO_COINCIDE_CON_VENTA) la marca y bloquea las escrituras financieras hasta corregirla.
--
-- Vuelta atrás: la compatibilidad es solo estructural. El backend anterior arranca y opera sobre este
-- esquema (ignora las columnas), pero no aplica las reglas monetarias: no hereda la moneda de la venta
-- al crear planes, no protege la moneda de reservas y ventas, y muestra o informa algunos importes en
-- USD aunque la venta esté en ARS. Las columnas guardan la moneda pactada de cada operación, que no se
-- puede reconstruir: no se eliminan ni se revierten. Ante un rollback de la aplicación se conserva el
-- esquema y el historial, se restringen las escrituras que el backend anterior haría incompatibles
-- (planes, correcciones y refinanciaciones de ventas en ARS) y se prefiere una corrección hacia
-- adelante. Ver AI-067, fase B, "Despliegue y vuelta atrás".

DO $$
DECLARE
  ventas_ambiguas TEXT;
BEGIN
  SELECT string_agg("ventaId"::TEXT, ', ' ORDER BY "ventaId")
    INTO ventas_ambiguas
    FROM (
      SELECT "ventaId" FROM "PlanPago" GROUP BY "ventaId" HAVING COUNT(DISTINCT "moneda") > 1
    ) AS ambiguas;
  IF ventas_ambiguas IS NOT NULL THEN
    RAISE EXCEPTION 'Ventas con planes de pago en más de una moneda (ids: %). La moneda de la venta no es inequívoca: resolverlas antes de aplicar esta migración (AI-067).', ventas_ambiguas;
  END IF;
END
$$;

-- AlterTable
ALTER TABLE "Venta" ADD COLUMN "moneda" "Moneda" NOT NULL DEFAULT 'USD';

-- AlterTable
ALTER TABLE "Reserva" ADD COLUMN "moneda" "Moneda" NOT NULL DEFAULT 'USD';

-- Venta con financiación: la única moneda de sus planes (verificada arriba).
UPDATE "Venta" AS v
   SET "moneda" = p."moneda"
  FROM (SELECT DISTINCT "ventaId", "moneda" FROM "PlanPago") AS p
 WHERE p."ventaId" = v."id"
   AND v."moneda" <> p."moneda";

-- Reserva consumida: la moneda de la venta que la consumió.
UPDATE "Reserva" AS r
   SET "moneda" = v."moneda"
  FROM "Venta" AS v
 WHERE r."ventaId" = v."id"
   AND r."moneda" <> v."moneda";
