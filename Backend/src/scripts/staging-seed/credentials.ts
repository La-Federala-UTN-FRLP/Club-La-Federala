// Credenciales de los usuarios de demostración.
// Las contraseñas se generan al ejecutar el seed (CSPRNG) y NUNCA se imprimen en claro: salen en un
// sobre cifrado con la clave pública que entrega el coordinador (RSA-OAEP-SHA256 + AES-256-GCM).
// Solo quien tiene la clave privada (fuera del repositorio y de GCP) puede abrirlo.

import {
    constants, createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, generateKeyPairSync,
    privateDecrypt, publicEncrypt, randomBytes,
} from 'node:crypto';

export type CredencialDemo = { email: string; username: string; role: string; password: string };

export function generarPassword(): string {
    // 18 bytes → 24 caracteres base64url (~144 bits).
    return randomBytes(18).toString('base64url');
}

export function parsePublicKey(b64: string) {
    const key = createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
    const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;
    if (key.asymmetricKeyType !== 'rsa' || bits < 3072) throw new Error('La clave pública debe ser RSA de al menos 3072 bits');
    return key;
}

export function sellarCredenciales(publicKeyB64: string, credenciales: CredencialDemo[]): string {
    const pub = parsePublicKey(publicKeyB64);
    const aesKey = randomBytes(32);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', aesKey, iv);
    const ct = Buffer.concat([cipher.update(JSON.stringify(credenciales), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const ek = publicEncrypt({ key: pub, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aesKey);
    aesKey.fill(0);
    const sobre = { v: 1, alg: 'RSA-OAEP-256+A256GCM', ek: ek.toString('base64'), iv: iv.toString('base64'), tag: tag.toString('base64'), ct: ct.toString('base64') };
    return Buffer.from(JSON.stringify(sobre), 'utf8').toString('base64');
}

export function abrirCredenciales(privateKeyPem: string, sobreB64: string): CredencialDemo[] {
    const sobre = JSON.parse(Buffer.from(sobreB64.trim(), 'base64').toString('utf8'));
    if (sobre.v !== 1 || sobre.alg !== 'RSA-OAEP-256+A256GCM') throw new Error('Formato de sobre no soportado');
    const aesKey = privateDecrypt({ key: createPrivateKey(privateKeyPem), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(sobre.ek, 'base64'));
    const decipher = createDecipheriv('aes-256-gcm', aesKey, Buffer.from(sobre.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(sobre.tag, 'base64'));
    const pt = Buffer.concat([decipher.update(Buffer.from(sobre.ct, 'base64')), decipher.final()]);
    return JSON.parse(pt.toString('utf8'));
}

export function generarParDeClaves(): { publicKeyB64: string; privateKeyPem: string } {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
    return {
        publicKeyB64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
        privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    };
}
