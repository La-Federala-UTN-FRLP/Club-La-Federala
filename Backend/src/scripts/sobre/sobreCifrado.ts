// Sobre cifrado para entregar un secreto que genera un proceso remoto (un Job de Cloud Run) a una persona que
// lo abre en su equipo. Lo usan el seed de staging (contraseñas de demostración) y la inicialización del
// primer administrador (enlace de activación).
//
// Formato v1, el mismo desde el seed de staging: el contenido JSON se cifra con AES-256-GCM y una clave
// aleatoria de un solo uso, y esa clave con RSA-OAEP-SHA256 y la clave pública de quien lo va a abrir. Solo
// la clave privada (fuera del repositorio y de GCP) lo abre. GCM autentica el contenido: un sobre alterado
// no se abre. El resultado es base64 de un JSON { v, alg, ek, iv, tag, ct }, sin secretos en claro.
//
// Usa solo node:crypto: no agrega dependencias.
import {
    constants, createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, generateKeyPairSync,
    privateDecrypt, publicEncrypt, randomBytes, type KeyObject,
} from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';

export const SOBRE_VERSION = 1;
export const SOBRE_ALG = 'RSA-OAEP-256+A256GCM';
export const RSA_BITS_MINIMOS = 3072;

/** Error de formato o de apertura. El mensaje nunca incluye el contenido ni las claves. */
export class SobreError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'SobreError';
    }
}

/** Clave pública RSA en base64 de DER SPKI (lo que imprime keygen). Rechaza otro tipo o menos de 3072 bits. */
export function parsePublicKey(b64: string): KeyObject {
    const key = createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
    const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;
    if (key.asymmetricKeyType !== 'rsa' || bits < RSA_BITS_MINIMOS) throw new Error('La clave pública debe ser RSA de al menos 3072 bits');
    return key;
}

export function sellarSobre(publicKeyB64: string, contenido: unknown): string {
    const pub = parsePublicKey(publicKeyB64);
    const aesKey = randomBytes(32);
    const iv = randomBytes(12);
    try {
        const cipher = createCipheriv('aes-256-gcm', aesKey, iv);
        const ct = Buffer.concat([cipher.update(JSON.stringify(contenido), 'utf8'), cipher.final()]);
        const tag = cipher.getAuthTag();
        const ek = publicEncrypt({ key: pub, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aesKey);
        const sobre = { v: SOBRE_VERSION, alg: SOBRE_ALG, ek: ek.toString('base64'), iv: iv.toString('base64'), tag: tag.toString('base64'), ct: ct.toString('base64') };
        return Buffer.from(JSON.stringify(sobre), 'utf8').toString('base64');
    } finally {
        aesKey.fill(0);
    }
}

/** Abre el sobre y devuelve el contenido JSON, sin validarlo: lo valida quien sabe qué esperar. */
export function abrirSobre(privateKeyPem: string, sobreB64: string): unknown {
    const sobre = JSON.parse(Buffer.from(sobreB64.trim(), 'base64').toString('utf8'));
    if (sobre.v !== SOBRE_VERSION || sobre.alg !== SOBRE_ALG) throw new Error('Formato de sobre no soportado');
    const aesKey = privateDecrypt({ key: createPrivateKey(privateKeyPem), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(sobre.ek, 'base64'));
    try {
        const decipher = createDecipheriv('aes-256-gcm', aesKey, Buffer.from(sobre.iv, 'base64'));
        decipher.setAuthTag(Buffer.from(sobre.tag, 'base64'));
        const pt = Buffer.concat([decipher.update(Buffer.from(sobre.ct, 'base64')), decipher.final()]);
        return JSON.parse(pt.toString('utf8'));
    } finally {
        aesKey.fill(0);
    }
}

export function generarParDeClaves(): { publicKeyB64: string; privateKeyPem: string } {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: RSA_BITS_MINIMOS });
    return {
        publicKeyB64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
        privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    };
}

function repoRoot(start: string): string | null {
    let dir = path.resolve(start);
    for (;;) {
        if (existsSync(path.join(dir, '.git'))) return dir;
        const parent = path.dirname(dir);
        if (parent === dir) return null;
        dir = parent;
    }
}

/**
 * Una clave privada o un secreto abierto no se escriben dentro del repositorio: un `git add` distraído los
 * publicaría. Se compara contra la raíz del repositorio que contiene el directorio actual.
 */
export function assertFueraDelRepositorio(ruta: string, que: string, cwd = process.cwd()): void {
    const root = repoRoot(cwd);
    if (root && path.resolve(ruta).startsWith(root + path.sep)) throw new SobreError(`${que} no puede guardarse dentro del repositorio`);
}
