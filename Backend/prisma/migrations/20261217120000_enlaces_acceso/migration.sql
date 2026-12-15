-- Enlaces de activación y recuperación (D4.3A).
--
-- 1. Tabla "EnlaceAcceso": una fila por enlace emitido. Guarda el hash de la credencial, nunca la credencial.
-- 2. Cuatro acciones nuevas de auditoría.
-- 3. "AuditoriaUsuario"."actorId" admite nulo: activar o recuperar una cuenta con un enlace lo hace alguien
--    sin sesión, y no hay un usuario al que atribuirlo.
--
-- Es aditiva: no toca filas, contraseñas ni estados existentes.

-- CreateEnum
CREATE TYPE "TipoEnlaceAcceso" AS ENUM ('ACTIVACION', 'RECUPERACION');

-- AlterEnum
ALTER TYPE "AccionAuditoriaUsuario" ADD VALUE 'EMISION_ENLACE';
ALTER TYPE "AccionAuditoriaUsuario" ADD VALUE 'REVOCACION_ENLACES';
ALTER TYPE "AccionAuditoriaUsuario" ADD VALUE 'ACTIVACION';
ALTER TYPE "AccionAuditoriaUsuario" ADD VALUE 'RECUPERACION';

-- AlterTable
ALTER TABLE "AuditoriaUsuario" ALTER COLUMN "actorId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "EnlaceAcceso" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "tipo" "TipoEnlaceAcceso" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "EnlaceAcceso_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EnlaceAcceso_tokenHash_key" ON "EnlaceAcceso"("tokenHash");

-- AddForeignKey
ALTER TABLE "EnlaceAcceso" ADD CONSTRAINT "EnlaceAcceso_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnlaceAcceso" ADD CONSTRAINT "EnlaceAcceso_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Manual: Prisma 6 no expresa CHECK ni índices parciales en el schema.
-- Un enlace se usa o se revoca, no las dos cosas, y siempre tiene un plazo.
ALTER TABLE "EnlaceAcceso" ADD CONSTRAINT "EnlaceAcceso_fechas_check" CHECK (
    "expiresAt" > "createdAt" AND ("consumedAt" IS NULL OR "revokedAt" IS NULL)
);

-- Como mucho un enlace sin usar ni revocar por cuenta y tipo.
CREATE UNIQUE INDEX "EnlaceAcceso_abierto_key" ON "EnlaceAcceso"("userId", "tipo")
    WHERE "consumedAt" IS NULL AND "revokedAt" IS NULL;
