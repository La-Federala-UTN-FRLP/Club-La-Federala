-- Identidad y administración de usuarios (D4.1, AI-070).
--
-- 1. User ↔ Inmobiliaria pasa de 1:1 (Inmobiliaria.userId) a N:1 (User.inmobiliariaId).
-- 2. Ciclo de vida de la cuenta: User.estado y User.activadoAt; la contraseña pasa a ser opcional.
-- 3. User.username deja de ser único: es el nombre visible. El identificador de acceso es el email.
-- 4. Tabla "AuditoriaUsuario" con los eventos administrativos de cuentas.
--
-- No borra filas ni cambia ids, roles o datos comerciales: solo traslada la asociación existente.
--
-- Inconsistencias: la asociación vieja no estaba validada contra el rol. La migración no corrige nada
-- por su cuenta: se detiene antes de cualquier cambio e informa los ids de
-- - usuarios INMOBILIARIA sin inmobiliaria;
-- - inmobiliarias vinculadas a un usuario con otro rol.
-- Cómo corregirlas y reintentar: docs/architecture/identidad-y-acceso.md, "Migración".
--
-- Cuentas existentes: todas tienen contraseña (la columna era NOT NULL), así que ya completaron su
-- alta. Quedan ACTIVO con activadoAt = createdAt y siguen entrando igual que antes.
--
-- Despliegue: el backend anterior lee "Inmobiliaria"."userId" en el login y en cada request
-- autenticado. Entre esta migración y el despliegue del backend nuevo esos requests fallan, y volver
-- al backend anterior exige restaurar la columna. Es aceptable mientras no haya usuarios reales.

DO $$
DECLARE
  sin_inmobiliaria TEXT;
  rol_incompatible TEXT;
BEGIN
  SELECT string_agg(u."id"::TEXT, ', ' ORDER BY u."id")
    INTO sin_inmobiliaria
    FROM "User" AS u
   WHERE u."role" = 'INMOBILIARIA'
     AND NOT EXISTS (SELECT 1 FROM "Inmobiliaria" AS i WHERE i."userId" = u."id");

  SELECT string_agg(i."id"::TEXT || ' (usuario ' || u."id"::TEXT || ', ' || u."role"::TEXT || ')', ', ' ORDER BY i."id")
    INTO rol_incompatible
    FROM "Inmobiliaria" AS i
    JOIN "User" AS u ON u."id" = i."userId"
   WHERE u."role" <> 'INMOBILIARIA';

  IF sin_inmobiliaria IS NOT NULL OR rol_incompatible IS NOT NULL THEN
    RAISE EXCEPTION 'Asociaciones entre usuarios e inmobiliarias inconsistentes. Usuarios INMOBILIARIA sin inmobiliaria (ids): %. Inmobiliarias vinculadas a un usuario con otro rol (ids): %. Corregirlas antes de aplicar esta migracion: ver docs/architecture/identidad-y-acceso.md.',
      COALESCE(sin_inmobiliaria, 'ninguno'), COALESCE(rol_incompatible, 'ninguna');
  END IF;
END
$$;

-- CreateEnum
CREATE TYPE "EstadoUsuario" AS ENUM ('PENDIENTE_ACTIVACION', 'ACTIVO', 'INACTIVO');

-- CreateEnum
CREATE TYPE "AccionAuditoriaUsuario" AS ENUM ('CREACION', 'CAMBIO_ROL', 'CAMBIO_EMAIL', 'CAMBIO_INMOBILIARIA', 'DESACTIVACION', 'REACTIVACION');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "activadoAt" TIMESTAMP(3),
ADD COLUMN     "estado" "EstadoUsuario" NOT NULL DEFAULT 'PENDIENTE_ACTIVACION',
ADD COLUMN     "inmobiliariaId" INTEGER,
ALTER COLUMN "password" DROP NOT NULL;

-- Cuentas existentes: ya activadas.
UPDATE "User" SET "estado" = 'ACTIVO', "activadoAt" = "createdAt";

-- Traslado de la asociación (verificada arriba).
UPDATE "User" AS u
   SET "inmobiliariaId" = i."id"
  FROM "Inmobiliaria" AS i
 WHERE i."userId" = u."id";

-- DropForeignKey
ALTER TABLE "Inmobiliaria" DROP CONSTRAINT "Inmobiliaria_userId_fkey";

-- DropIndex
DROP INDEX "Inmobiliaria_userId_key";

-- AlterTable
ALTER TABLE "Inmobiliaria" DROP COLUMN "userId";

-- DropIndex
DROP INDEX "User_username_key";

-- CreateIndex
CREATE INDEX "User_inmobiliariaId_idx" ON "User"("inmobiliariaId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_inmobiliariaId_fkey" FOREIGN KEY ("inmobiliariaId") REFERENCES "Inmobiliaria"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Restricciones manuales: Prisma 6 no expresa CHECK en schema.prisma.
ALTER TABLE "User" ADD CONSTRAINT "User_rol_inmobiliaria_check"
  CHECK (("role" = 'INMOBILIARIA') = ("inmobiliariaId" IS NOT NULL));

ALTER TABLE "User" ADD CONSTRAINT "User_activacion_check"
  CHECK (
    ("estado" <> 'ACTIVO' OR ("activadoAt" IS NOT NULL AND "password" IS NOT NULL))
    AND ("estado" <> 'PENDIENTE_ACTIVACION' OR "activadoAt" IS NULL)
  );

-- CreateTable
CREATE TABLE "AuditoriaUsuario" (
    "id" SERIAL NOT NULL,
    "actorId" INTEGER NOT NULL,
    "targetUserId" INTEGER NOT NULL,
    "accion" "AccionAuditoriaUsuario" NOT NULL,
    "detalles" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditoriaUsuario_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AuditoriaUsuario_targetUserId_createdAt_idx" ON "AuditoriaUsuario"("targetUserId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditoriaUsuario_actorId_idx" ON "AuditoriaUsuario"("actorId");

-- AddForeignKey
ALTER TABLE "AuditoriaUsuario" ADD CONSTRAINT "AuditoriaUsuario_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditoriaUsuario" ADD CONSTRAINT "AuditoriaUsuario_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
