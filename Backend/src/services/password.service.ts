// Contraseñas: único lugar que crea y verifica hashes (D4.2A).
//
// Solo se usa al iniciar sesión y al fijar una contraseña. Validar una sesión no pasa por acá.
// La contraseña llega tal cual la escribió la persona: no se recorta, normaliza ni trunca.
import argon2 from 'argon2';

// Argon2id con 19 MiB, 2 iteraciones y 1 hilo. Si cambian, regenerar HASH_FICTICIO con los mismos valores.
export const ARGON2_PARAMETROS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

// Hash de un valor aleatorio descartado: no corresponde a ninguna cuenta. Se verifica contra él cuando
// no hay un hash utilizable, para que todos los rechazos del login hagan el mismo trabajo.
export const HASH_FICTICIO = '$argon2id$v=19$m=19456,t=2,p=1$wwxsVlBiQm6ha+B3LUGoug$K6V2sErYo6VrYeFEV0mX6UwUMCqfOuZI8skM83VX5Xs';

// ─── Capacidad ───────────────────────────────────────────────────────────────
// Cada operación ocupa 19 MiB y un hilo del pool de libuv (4 por defecto, compartido con DNS y archivos).
// Con dos a la vez el pico es de 38 MiB y quedan hilos libres para el resto de la API. Las demás
// esperan su turno; si la espera también se llena, se rechaza en lugar de acumular trabajo.
export const ARGON2_SIMULTANEAS = 2;
export const ARGON2_EN_ESPERA = 10;

let enCurso = 0;
const espera: Array<() => void> = [];

async function conCupo<T>(operacion: () => Promise<T>): Promise<T> {
    if (enCurso < ARGON2_SIMULTANEAS) {
        enCurso++;
    } else {
        if (espera.length >= ARGON2_EN_ESPERA) {
            throw Object.assign(new Error('Hay demasiadas solicitudes en curso. Intentá nuevamente en unos segundos.'), { statusCode: 429 });
        }
        // Quien termina cede su lugar a quien espera: enCurso no cambia.
        await new Promise<void>((resolve) => espera.push(resolve));
    }
    try {
        return await operacion();
    } finally {
        const siguiente = espera.shift();
        if (siguiente) siguiente();
        else enCurso--;
    }
}

export function hashPassword(password: string): Promise<string> {
    return conCupo(() => argon2.hash(password, ARGON2_PARAMETROS));
}

/**
 * Compara con el hash guardado. Una cuenta inexistente, sin contraseña o con un hash anterior (bcrypt)
 * hace la misma verificación contra HASH_FICTICIO y da siempre false.
 */
export async function verificarPassword(password: string, hash: string | null | undefined): Promise<boolean> {
    const utilizable = hash?.startsWith('$argon2id$') ? hash : null;
    const coincide = await conCupo(() => argon2.verify(utilizable ?? HASH_FICTICIO, password));
    return utilizable !== null && coincide;
}
