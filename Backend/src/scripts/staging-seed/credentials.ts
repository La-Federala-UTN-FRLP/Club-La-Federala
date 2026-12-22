// Credenciales de los usuarios de demostración.
// Las contraseñas se generan al ejecutar el seed (CSPRNG) y NUNCA se imprimen en claro: salen en un
// sobre cifrado con la clave pública que entrega el coordinador (RSA-OAEP-SHA256 + AES-256-GCM).
// Solo quien tiene la clave privada (fuera del repositorio y de GCP) puede abrirlo.
//
// La criptografía del sobre está en ../sobre/sobreCifrado.ts, compartida con la inicialización del primer
// administrador (D4.3C). El formato y los mensajes son los mismos de siempre.

import { randomBytes } from 'node:crypto';
import { abrirSobre, generarParDeClaves, parsePublicKey, sellarSobre } from '../sobre/sobreCifrado';

export { generarParDeClaves, parsePublicKey };

export type CredencialDemo = { email: string; username: string; role: string; password: string };

export function generarPassword(): string {
    // 18 bytes → 24 caracteres base64url (~144 bits).
    return randomBytes(18).toString('base64url');
}

export function sellarCredenciales(publicKeyB64: string, credenciales: CredencialDemo[]): string {
    return sellarSobre(publicKeyB64, credenciales);
}

export function abrirCredenciales(privateKeyPem: string, sobreB64: string): CredencialDemo[] {
    return abrirSobre(privateKeyPem, sobreB64) as CredencialDemo[];
}
