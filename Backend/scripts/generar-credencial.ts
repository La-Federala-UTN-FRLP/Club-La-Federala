/**
 * Genera una contraseña aleatoria y su hash Argon2id para UNA cuenta ficticia de desarrollo o staging.
 *
 * Sirve para volver a entrar cuando la contraseña guardada es bcrypt y no queda ningún administrador que
 * la restablezca por la API. No se conecta a ninguna base: el UPDATE lo ejecuta una persona, siguiendo
 * docs/architecture/identidad-y-acceso.md, "Transición desde JWT y bcrypt". No usar en producción.
 *
 * Uso (desde Backend/): npm run credencial:generar
 */
import { hashPassword } from "../src/services/password.service";
import { generarPassword } from "../src/scripts/staging-seed/credentials";

async function main() {
  // Una por cuenta: reutilizarla la convertiría en una contraseña compartida.
  const password = generarPassword();
  console.log(`Contraseña (entregar solo al titular de la cuenta): ${password}`);
  console.log(`Hash para "User"."password":                        ${await hashPassword(password)}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : "error inesperado");
  process.exit(1);
});
