-- CreateTable
CREATE TABLE "_LoteCopropietarios" (
    "A" INTEGER NOT NULL,
    "B" INTEGER NOT NULL,

    CONSTRAINT "_LoteCopropietarios_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "_LoteCopropietarios_B_index" ON "_LoteCopropietarios"("B");

-- AddForeignKey
ALTER TABLE "_LoteCopropietarios" ADD CONSTRAINT "_LoteCopropietarios_A_fkey" FOREIGN KEY ("A") REFERENCES "Lote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_LoteCopropietarios" ADD CONSTRAINT "_LoteCopropietarios_B_fkey" FOREIGN KEY ("B") REFERENCES "Persona"("id") ON DELETE CASCADE ON UPDATE CASCADE;
