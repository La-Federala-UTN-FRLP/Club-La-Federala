-- Cuenta propia: sesiones activas (D4.3C, AI-081).
--
-- 1. "EnlaceAcceso"."createdById" pasa de ON DELETE CASCADE a RESTRICT: borrar al operador que emitió un
--    enlace no debe borrar el enlace. Hoy ya no ocurría, porque la auditoría (RESTRICT) impide borrar a
--    quien emitió alguno; la restricción expresa ahora esa intención por sí misma. Conserva el nombre que
--    genera Prisma. La de "userId" (el destinatario) sigue en CASCADE.
-- 2. "Sesion"."dispositivo": etiqueta orientativa ("Chrome · Windows") que el backend deriva del User-Agent
--    al iniciar sesión. Nula, sin valor por defecto ni completado de filas: las sesiones existentes
--    conservan su vigencia y quedan sin dispositivo.
--
-- No borra ni modifica filas. El CHECK "EnlaceAcceso_fechas_check" y el índice único parcial
-- "EnlaceAcceso_abierto_key" (20261217120000) no se tocan.
--
-- Compatibilidad con el backend anterior: completa. No conoce la columna nueva (Prisma nombra las columnas
-- que lee y escribe), así que sus sesiones quedan con dispositivo nulo. La restricción solo cambia qué pasa
-- al borrar un usuario que emitió enlaces, y ningún backend borra usuarios.
--
-- Bloqueos (medidos en PostgreSQL 17): Prisma la aplica en una sola transacción, así que el enlace nunca
-- queda sin restricción. Quitar la restricción anterior bloquea por completo "EnlaceAcceso" y también
-- "User", porque borra sus triggers de integridad; la columna nueva bloquea por completo "Sesion". Hasta el
-- final, ni siquiera se leen: cada request autenticado espera. Es un instante, porque no reescribe tablas y
-- validar la restricción nueva recorre solo "EnlaceAcceso", que es chica. Antes de empezar espera que
-- terminen las transacciones en curso sobre esas tablas, y mientras tanto los requests nuevos esperan
-- detrás. Las sentencias siguen el orden de bloqueos del backend (usuario → enlaces → sesiones). Ver AI-081.

-- AlterForeignKey
ALTER TABLE "EnlaceAcceso" DROP CONSTRAINT "EnlaceAcceso_createdById_fkey";
ALTER TABLE "EnlaceAcceso" ADD CONSTRAINT "EnlaceAcceso_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "Sesion" ADD COLUMN "dispositivo" VARCHAR(80);
