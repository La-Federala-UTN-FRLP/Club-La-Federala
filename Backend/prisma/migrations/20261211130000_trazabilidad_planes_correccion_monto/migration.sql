-- Trazabilidad de las versiones del plan de pagos y corrección del monto de venta (AI-063, RN-008).
--
-- Migración aditiva: un enum, dos columnas nullable en "PlanPago" y una tabla nueva. No modifica ni
-- borra datos existentes, salvo marcar como INICIAL la versión 1 de cada venta (ver más abajo).
--
-- Compatibilidad durante el despliegue (el job de migraciones corre antes que el backend nuevo):
-- - El backend anterior sigue leyendo y escribiendo pagos, recargos y cuotas sin cambios.
-- - Su alta inicial (versión 1) sigue funcionando: el trigger la marca INICIAL.
-- - Su reemplazo de plan (versión > 1, sin origen ni motivo) falla con un error de la base: no puede
--   crear una versión nueva sin trazabilidad mientras el backend nuevo no está desplegado.
--
-- Vuelta atrás: se revierte la aplicación (imagen anterior) y el esquema queda. Las columnas y la tabla
-- son compatibles con el backend anterior, salvo el reemplazo de plan, que queda bloqueado por el
-- trigger hasta volver a desplegar el backend nuevo. No se prevé borrar la tabla ni las columnas: guardan
-- historial real.

-- CreateEnum
CREATE TYPE "OrigenPlanPago" AS ENUM ('INICIAL', 'CORRECCION', 'REFINANCIACION', 'CORRECCION_MONTO');

-- AlterTable
ALTER TABLE "PlanPago" ADD COLUMN     "motivo" TEXT,
ADD COLUMN     "origen" "OrigenPlanPago";

-- Historial: la versión 1 es el plan inicial de la venta sin ambigüedad (@@unique([ventaId, version]),
-- la alta solo crea la versión 1 y no existe borrado de planes). Las versiones posteriores quedan sin
-- origen ni motivo: no se puede saber si fueron una corrección o una refinanciación.
UPDATE "PlanPago" SET "origen" = 'INICIAL' WHERE "version" = 1;

-- INICIAL solo para la versión 1 y la versión 1 solo INICIAL; el resto de los orígenes exige un motivo
-- con al menos un carácter que no sea espacio en blanco (espacios, tabulaciones, saltos de línea: btrim
-- solo quitaría espacios). Las filas históricas sin origen cumplen ambas.
ALTER TABLE "PlanPago" ADD CONSTRAINT "PlanPago_origen_version_check"
  CHECK ("origen" IS NULL OR (("origen" = 'INICIAL') = ("version" = 1)));
ALTER TABLE "PlanPago" ADD CONSTRAINT "PlanPago_motivo_requerido_check"
  CHECK ("origen" IS NULL OR "origen" = 'INICIAL' OR ("motivo" IS NOT NULL AND "motivo" ~ '[^[:space:]]'));

-- Toda versión nueva registra su origen. Solo en altas (BEFORE INSERT): las filas históricas sin
-- origen se siguen pudiendo cerrar (REEMPLAZADO) sin tocarlas. Prisma no modela triggers: este bloque
-- solo vive en esta migración.
CREATE FUNCTION "planpago_exigir_origen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."origen" IS NULL THEN
    IF NEW."version" = 1 THEN
      NEW."origen" := 'INICIAL';
    ELSE
      RAISE EXCEPTION 'Una nueva version del plan de pagos debe registrar su origen y motivo'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "PlanPago_exigir_origen"
  BEFORE INSERT ON "PlanPago"
  FOR EACH ROW EXECUTE FUNCTION "planpago_exigir_origen"();

-- CreateTable
CREATE TABLE "CorreccionMontoVenta" (
    "id" SERIAL NOT NULL,
    "ventaId" INTEGER NOT NULL,
    "montoAnterior" DECIMAL(12,2) NOT NULL,
    "montoNuevo" DECIMAL(12,2) NOT NULL,
    "senaConsiderada" DECIMAL(12,2) NOT NULL,
    "moneda" "Moneda" NOT NULL,
    "versionAnterior" INTEGER NOT NULL,
    "versionNueva" INTEGER NOT NULL,

    CONSTRAINT "CorreccionMontoVenta_pkey" PRIMARY KEY ("id"),
    -- Versiones consecutivas del mismo plan; el monto cambia y el capital (monto − seña) queda positivo.
    CONSTRAINT "CorreccionMontoVenta_versiones_check" CHECK ("versionNueva" = "versionAnterior" + 1),
    CONSTRAINT "CorreccionMontoVenta_montos_check" CHECK (
      "montoAnterior" > 0 AND "senaConsiderada" >= 0
      AND "montoNuevo" <> "montoAnterior" AND "montoNuevo" > "senaConsiderada"
    )
);

-- CreateIndex
CREATE INDEX "CorreccionMontoVenta_ventaId_versionAnterior_idx" ON "CorreccionMontoVenta"("ventaId", "versionAnterior");

-- CreateIndex
CREATE UNIQUE INDEX "CorreccionMontoVenta_ventaId_versionNueva_key" ON "CorreccionMontoVenta"("ventaId", "versionNueva");

-- AddForeignKey
ALTER TABLE "CorreccionMontoVenta" ADD CONSTRAINT "CorreccionMontoVenta_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "Venta"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorreccionMontoVenta" ADD CONSTRAINT "CorreccionMontoVenta_ventaId_versionAnterior_fkey" FOREIGN KEY ("ventaId", "versionAnterior") REFERENCES "PlanPago"("ventaId", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CorreccionMontoVenta" ADD CONSTRAINT "CorreccionMontoVenta_ventaId_versionNueva_fkey" FOREIGN KEY ("ventaId", "versionNueva") REFERENCES "PlanPago"("ventaId", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;
