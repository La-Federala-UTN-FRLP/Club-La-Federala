import { createHash } from 'node:crypto';

// ─────────────────────────────────────────────────────────────────────────────
// Límites del login por cuenta y generales (#407). El límite por origen está en loginRateLimit.middleware.
//
//  · Por cuenta: 10 fallos cada 15 minutos para el email que se escribió, exista o no. Frena adivinar la
//    contraseña de alguien y no afecta a las demás cuentas, aunque compartan conexión.
//  · General: 60 fallos por minuto para todo el proceso. Acota el uso de Argon2id cuando el ataque
//    reparte los intentos entre muchos emails. Está muy por encima de lo que el Club puede generar por error.
//
// Solo cuentan los fallos de credenciales. Cada intento reserva su lugar antes de verificar la contraseña,
// así varios simultáneos no pasan el límite, y lo devuelve si terminó bien o falló por otra causa.
//
// Memoria acotada: una cuenta nueva se anota solo si el límite general la admite, así que no puede haber
// más de unas mil a la vez aunque los emails sean inventados. La clave es un hash de largo fijo.
//
// Limitación: vive en memoria, por proceso. Se pierde al reiniciar y no se comparte entre instancias: con
// N instancias los máximos reales se multiplican por N.
// ─────────────────────────────────────────────────────────────────────────────

const MINUTO = 60 * 1000;
export const LOGIN_FALLOS_POR_CUENTA = 10;
export const LOGIN_VENTANA_CUENTA_MS = 15 * MINUTO;
export const LOGIN_FALLOS_GENERAL = 60;
export const LOGIN_VENTANA_GENERAL_MS = MINUTO;

type Ventana = { fallos: number; vence: number };

export type ReservaLogin =
    | { permitido: false; motivo: 'cuenta' | 'general'; reintentarEnSegundos: number }
    | { permitido: true; exito: () => void; liberar: () => void };

export function createLoginLimits({ ahora = Date.now }: { ahora?: () => number } = {}) {
    const cuentas = new Map<string, Ventana>();
    let general: Ventana = { fallos: 0, vence: 0 };

    const rechazo = (motivo: 'cuenta' | 'general', vence: number, t: number): ReservaLogin =>
        ({ permitido: false, motivo, reintentarEnSegundos: Math.max(1, Math.ceil((vence - t) / 1000)) });

    /** Reserva un intento. Si no se llama a `exito` ni a `liberar`, queda contado como fallo. */
    function reservar(email: string): ReservaLogin {
        const t = ahora();
        // Todas las ventanas duran lo mismo y el Map conserva el orden de alta: las vencidas están primero.
        for (const [clave, v] of cuentas) {
            if (v.vence > t) break;
            cuentas.delete(clave);
        }
        if (general.vence <= t) general = { fallos: 0, vence: t + LOGIN_VENTANA_GENERAL_MS };

        const clave = createHash('sha256').update(email).digest('base64');
        const existente = cuentas.get(clave);
        if (existente && existente.fallos >= LOGIN_FALLOS_POR_CUENTA) return rechazo('cuenta', existente.vence, t);
        if (general.fallos >= LOGIN_FALLOS_GENERAL) return rechazo('general', general.vence, t);

        const cuenta = existente ?? { fallos: 0, vence: t + LOGIN_VENTANA_CUENTA_MS };
        if (!existente) cuentas.set(clave, cuenta);
        const ventanaGeneral = general;
        cuenta.fallos++;
        ventanaGeneral.fallos++;

        const liberar = () => {
            cuenta.fallos--;
            ventanaGeneral.fallos--;
            if (cuenta.fallos === 0 && cuentas.get(clave) === cuenta) cuentas.delete(clave);
        };
        // Entrar bien borra los fallos previos de esa cuenta.
        return {
            permitido: true,
            liberar,
            exito: () => { liberar(); if (cuentas.get(clave) === cuenta) cuentas.delete(clave); },
        };
    }

    return {
        reservar,
        /** Cuentas anotadas (tests). */
        tamano: () => cuentas.size,
        /** Vacía los contadores (tests). */
        reset() { cuentas.clear(); general = { fallos: 0, vence: 0 }; },
    };
}

export const loginLimits = createLoginLimits();

// Contraseña actual incorrecta en POST /api/cuenta/password (D4.3C), con los mismos topes y la clave
// `user:<id>`. Es otra instancia: equivocarse acá no bloquea el login de la cuenta, y quien tiene una sesión
// robada tampoco puede usar este endpoint para adivinar la contraseña sin límite.
export const cambioPasswordLimits = createLoginLimits();
