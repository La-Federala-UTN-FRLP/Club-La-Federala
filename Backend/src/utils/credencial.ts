// Credenciales opacas: la de la cookie de sesión y la de los enlaces de acceso.
//
// Son 256 bits aleatorios que conoce solo quien los recibe; en la base queda su SHA-256. Con esa entropía
// no hace falta un hash lento: no hay nada que adivinar por fuerza bruta.
import { createHash, randomBytes } from 'node:crypto';

// 32 bytes en base64url.
const FORMATO = /^[A-Za-z0-9_-]{43}$/;

export const generarCredencial = (): string => randomBytes(32).toString('base64url');

export const hashCredencial = (credencial: string): string => createHash('sha256').update(credencial).digest('hex');

/** Si tiene la forma de una credencial. Lo que no (un JWT, por ejemplo) se descarta sin consultar la base. */
export const esCredencial = (valor: string): boolean => FORMATO.test(valor);
