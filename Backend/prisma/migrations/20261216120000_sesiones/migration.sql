-- Sesiones persistidas (D4.2A).
--
-- 1. Tabla "Sesion": una fila por inicio de sesión. Guarda el hash de la credencial, nunca la credencial.
-- 2. Dos acciones nuevas de auditoría: CAMBIO_PASSWORD y REVOCACION_SESIONES.
--
-- Es aditiva: no toca filas, columnas ni contraseñas existentes. La incompatibilidad es funcional: el
-- backend nuevo no acepta JWT ni contraseñas bcrypt. Transición y restablecimiento de credenciales:
-- docs/architecture/identidad-y-acceso.md, "Transición desde JWT y bcrypt".

-- AlterEnum
ALTER TYPE "AccionAuditoriaUsuario" ADD VALUE 'CAMBIO_PASSWORD';
ALTER TYPE "AccionAuditoriaUsuario" ADD VALUE 'REVOCACION_SESIONES';

-- CreateTable
CREATE TABLE "Sesion" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "Sesion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Sesion_tokenHash_key" ON "Sesion"("tokenHash");

-- CreateIndex
CREATE INDEX "Sesion_userId_idx" ON "Sesion"("userId");

-- CreateIndex
CREATE INDEX "Sesion_expiresAt_idx" ON "Sesion"("expiresAt");

-- AddForeignKey
ALTER TABLE "Sesion" ADD CONSTRAINT "Sesion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
