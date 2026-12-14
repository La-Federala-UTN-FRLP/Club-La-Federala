-- AlterTable
ALTER TABLE "Lote" ADD COLUMN     "partida" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Lote_numPartido_partida_key" ON "Lote"("numPartido", "partida");
