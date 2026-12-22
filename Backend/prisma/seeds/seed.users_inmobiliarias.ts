/**
 * Seed para Users e Inmobiliarias (solo base local de desarrollo/QA)
 * Idempotente: puede ejecutarse múltiples veces sin duplicar datos
 *
 * Uso: SEED_EXPECT_DB=<base local> npm run seed:core
 * Para resetear y forzar IDs fijos: SEED_RESET=1 SEED_EXPECT_DB=<base local> npm run seed:core
 * Aborta antes de escribir si el destino no es una PostgreSQL local y descartable
 * (scripts/guards/localDatabase.ts).
 *
 * Las cuentas existen para dar IDs fijos a las inmobiliarias de seed:lrv. Su contraseña es aleatoria
 * en cada ejecución y no se imprime: para iniciar sesión usar las cuentas de seed:qa.
 */

import { randomBytes } from "crypto";
import { PrismaClient, Role, EstadoOperativo, EstadoUsuario } from "../../src/generated/prisma";
import dotenv from "dotenv";
import { openDevSeedClient } from "../../scripts/guards/localDatabase";
import { hashPassword } from "../../src/services/password.service";

// Cargar variables de entorno (no pisa las ya definidas)
dotenv.config({ quiet: true });

// URL explícita y validada: no depende de que el cliente generado lea otro .env al importarse.
const seedTarget = openDevSeedClient(
  "seed:core",
  (url) => new PrismaClient({ datasources: { db: { url } } }),
  (client) => (sql) => client.$queryRawUnsafe(sql),
);
const prisma = seedTarget.prisma;

// Contraseña aleatoria, desconocida para todos. Antes eran fijas y estaban en el repositorio:
// volver a correr el seed las reemplaza también en bases locales ya cargadas.
async function randomPasswordHash(): Promise<string> {
  return hashPassword(randomBytes(24).toString("base64url"));
}

// Loggear fingerprint de DB
async function logDbFingerprint() {
  const result = await prisma.$queryRawUnsafe<Array<{
    db: string;
    addr: string;
  }>>(`
    SELECT 
      current_database() AS db,
      inet_server_addr() AS addr;
  `);
  
  if (result.length > 0) {
    console.log("\n=== DB FINGERPRINT ===");
    console.log(`Database: ${result[0].db}`);
    console.log(`Server: ${result[0].addr || "local"}`);
  }
}

// Definición de Inmobiliarias (clave natural: el nombre). Se crean antes que los Users: un usuario
// INMOBILIARIA no puede existir sin su inmobiliaria.
const INMOBILIARIAS_DATA = [
  { nombre: "Gianfelice Andrea", razonSocial: "Gianfelice Andrea SRL", contacto: "1111-000001", comxventa: 5 },
  { nombre: "Andinolfi Inmobiliaria", razonSocial: "Andinolfi SRL", contacto: "1111-000002", comxventa: 5 },
  { nombre: "Martin Azcarate Negocios Inmobiliarios", razonSocial: "Martin Azcarate SRL", contacto: "1111-555980", comxventa: 5 },
  { nombre: "Nicolas Spinosa Operaciones Inmobiliarias", razonSocial: "Nicolas Spinosa SRL", contacto: "1111-548970", comxventa: 5 },
];

// Definición de Users con IDs fijos (sin contraseña: se genera aleatoria en cada ejecución)
const USERS_DATA: Array<{ id: number; username: string; email: string; role: Role; inmobiliaria?: string }> = [
  // ADMINISTRADOR
  { id: 10, username: "MariaSantillan", email: "mariasantillan@gmail.com", role: "ADMINISTRADOR" },
  { id: 11, username: "Usuario2", email: "usuario2@gmail.com", role: "ADMINISTRADOR" },
  
  // GESTOR
  { id: 13, username: "EmilioSautel", email: "emiliosautel@gmail.com", role: "GESTOR" },
  
  // TECNICO
  { id: 14, username: "Tecnico1", email: "tecnico1@gmail.com", role: "TECNICO" },
  
  // INMOBILIARIA
  { id: 8, username: "GianfeliceAndrea", email: "gianfeliceandrea@gmail.com", role: "INMOBILIARIA", inmobiliaria: "Gianfelice Andrea" },
  { id: 9, username: "AndinolfiInmb", email: "andinolfinmb@gmail.com", role: "INMOBILIARIA", inmobiliaria: "Andinolfi Inmobiliaria" },
  { id: 12, username: "MartinAzcarate", email: "mazcarate@gmail.com", role: "INMOBILIARIA", inmobiliaria: "Martin Azcarate Negocios Inmobiliarios" },
  { id: 15, username: "NicolasSpinosa", email: "nspinosa@gmail.com", role: "INMOBILIARIA", inmobiliaria: "Nicolas Spinosa Operaciones Inmobiliarias" },
];

async function main() {
  await seedTarget.verifyConnection();
  console.log("\n=== INICIANDO SEED: Users + Inmobiliarias ===\n");
  
  // Loggear fingerprint
  await logDbFingerprint();
  
  const shouldReset = process.env.SEED_RESET === "1";
  
  if (shouldReset) {
    console.log("\n⚠️  SEED_RESET=1 detectado. Se borrarán User e Inmobiliaria antes de recrear.\n");
    
    // Borrar en orden correcto por FK: auditoría y enlaces (su emisor es RESTRICT, D4.3C) → User → Inmobiliaria.
    // Las sesiones caen en cascada con su usuario.
    await prisma.auditoriaUsuario.deleteMany({});
    await prisma.enlaceAcceso.deleteMany({});
    await prisma.user.deleteMany({});
    await prisma.inmobiliaria.deleteMany({});
    
    // Resetear secuencia al mínimo ID - 1
    const minUserId = Math.min(...USERS_DATA.map(u => u.id));
    await prisma.$executeRawUnsafe(
      `SELECT setval('"User_id_seq"', ${minUserId - 1}, true);`
    );
    
    console.log("✅ Datos borrados y secuencias reseteadas.\n");
  }
  
  // Crear/actualizar Inmobiliarias
  console.log("📝 Creando/actualizando Inmobiliarias...");
  const inmobiliariaIds = new Map<string, number>();

  for (const inmobData of INMOBILIARIAS_DATA) {
    // maxPrioridadesActivas queda en default del schema (5)
    const data = { ...inmobData, estadoOperativo: EstadoOperativo.OPERATIVO, fechaBaja: null };
    const existente = await prisma.inmobiliaria.findFirst({ where: { nombre: inmobData.nombre } });
    const inmob = existente
      ? await prisma.inmobiliaria.update({ where: { id: existente.id }, data })
      : await prisma.inmobiliaria.create({ data });
    inmobiliariaIds.set(inmobData.nombre, inmob.id);
    console.log(`  ✓ ${inmob.nombre} (ID: ${inmob.id})`);
  }

  // Crear/actualizar Users
  console.log("📝 Creando/actualizando Users...");
  
  // Ordenar por ID para crear en orden (importante para que los IDs coincidan)
  const sortedUsersData = [...USERS_DATA].sort((a, b) => a.id - b.id);
  
  for (const userData of sortedUsersData) {
    // Rol, inmobiliaria y estado van juntos: cuenta activada, con contraseña establecida.
    const cuenta = {
      username: userData.username,
      role: userData.role,
      inmobiliariaId: userData.inmobiliaria ? inmobiliariaIds.get(userData.inmobiliaria)! : null,
      estado: EstadoUsuario.ACTIVO,
      activadoAt: new Date(),
    };
    const existingUser = await prisma.user.findUnique({
      where: { email: userData.email },
    });
    
    if (existingUser) {
      // Verificar que el ID coincida
      if (existingUser.id !== userData.id) {
        throw new Error(
          `Usuario con email ${userData.email} existe pero tiene ID ${existingUser.id} en lugar de ${userData.id}. ` +
          `Ejecuta con SEED_RESET=1 para forzar IDs correctos.`
        );
      }
      
      // Actualizar si existe
      const hashedPassword = await randomPasswordHash();
      await prisma.user.update({
        where: { id: userData.id },
        // Contraseña nueva: las sesiones y los enlaces anteriores dejan de valer.
        data: {
          ...cuenta,
          password: hashedPassword,
          sesiones: { updateMany: { where: { revokedAt: null }, data: { revokedAt: new Date() } } },
          enlaces: { updateMany: { where: { consumedAt: null, revokedAt: null }, data: { revokedAt: new Date() } } },
        },
      });
      console.log(`  ✓ Actualizado: ${userData.email} (ID: ${userData.id})`);
    } else {
      // Crear nuevo usuario
      // En modo reset, la secuencia debería estar ajustada para que el siguiente ID sea el correcto
      const hashedPassword = await randomPasswordHash();
      
      // Ajustar secuencia al ID deseado - 1 antes de crear
      await prisma.$executeRawUnsafe(
        `SELECT setval('"User_id_seq"', ${userData.id - 1}, true);`
      );
      
      const created = await prisma.user.create({
        data: { ...cuenta, email: userData.email.toLowerCase().trim(), password: hashedPassword },
      });
      
      // Verificar que el ID sea el esperado
      if (created.id !== userData.id) {
        throw new Error(
          `Usuario creado con ID ${created.id} pero se esperaba ${userData.id}. ` +
          `Ejecuta con SEED_RESET=1 para forzar IDs correctos.`
        );
      }
      
      console.log(`  ✓ Creado: ${userData.email} (ID: ${userData.id})`);
    }
  }
  
  // Asegurar que la secuencia esté en el máximo ID usado + 1
  const maxUserId = Math.max(...USERS_DATA.map(u => u.id));
  await prisma.$executeRawUnsafe(
    `SELECT setval('"User_id_seq"', ${maxUserId}, true);`
  );
  
  // Verificación final
  console.log("\n=== VERIFICACIÓN FINAL ===\n");
  
  const userCount = await prisma.user.count();
  const inmobCount = await prisma.inmobiliaria.count();
  
  console.log(`Total Users: ${userCount}`);
  console.log(`Total Inmobiliarias: ${inmobCount}\n`);
  
  const users = await prisma.user.findMany({
    select: { id: true, email: true, role: true, inmobiliaria: { select: { nombre: true } } },
    orderBy: { id: "asc" },
  });
  
  console.log("Users creados:");
  users.forEach((u) => {
    console.log(`  - ID ${u.id}: ${u.email} (${u.role}${u.inmobiliaria ? `, ${u.inmobiliaria.nombre}` : ""})`);
  });
  
  console.log("\n✅ Seed completado exitosamente.\n");
}

main()
  .catch((e) => {
    console.error("\n❌ ERROR en seed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
