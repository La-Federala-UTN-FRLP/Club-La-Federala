// Contrato de entrada de la inicialización del primer administrador. Todo llega por variables de entorno del
// Job (nunca por argumentos, que quedan visibles en la configuración de la ejecución) y se valida antes de
// conectarse a la base.
//
// Se aceptan exactamente estas variables BOOTSTRAP_*:
//   BOOTSTRAP_ADMIN_EMAIL       email de la cuenta; se normaliza como en /usuarios (recorte y minúsculas)
//   BOOTSTRAP_ADMIN_NOMBRE      nombre visible; misma regla que /usuarios (1 a 30 caracteres, recortado)
//   BOOTSTRAP_CONFIRMAR         tiene que ser el mismo email: una segunda escritura deliberada del destinatario
//   BOOTSTRAP_PUBLIC_KEY        clave pública RSA de 3072 a 8192 bits, base64 de DER SPKI (la de keygen)
//
// El rol no es configurable: el comando solo crea ADMINISTRADOR. Cualquier otra variable BOOTSTRAP_* se
// rechaza, en particular una contraseña, un hash, un token o una clave privada: la contraseña la elige el
// titular con el enlace de activación y nadie más la conoce.
import { createUsuarioSchema } from '../../validations/usuario.validation';
import { parsePublicKey } from '../sobre/sobreCifrado';

export type EntradaInicializacion = { email: string; nombre: string; clavePublica: string };

export const VARIABLES_ACEPTADAS = ['BOOTSTRAP_ADMIN_EMAIL', 'BOOTSTRAP_ADMIN_NOMBRE', 'BOOTSTRAP_CONFIRMAR', 'BOOTSTRAP_PUBLIC_KEY'] as const;

// Tope de la clave: 8192 bits en DER SPKI ocupan unos 1.400 caracteres en base64. Más que eso no es una
// clave de keygen, y se descarta sin intentar decodificarlo.
const RSA_BITS_MAXIMOS = 8192;
const CLAVE_B64_MAXIMA = 2048;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Error de datos de entrada. Sus mensajes nombran la variable, nunca su valor. */
export class EntradaInvalida extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'EntradaInvalida';
    }
}

type Env = Record<string, string | undefined>;

function validarClavePublica(raw: string | undefined): string {
    const clave = raw?.trim() ?? '';
    if (!clave) throw new EntradaInvalida('Falta BOOTSTRAP_PUBLIC_KEY');
    // Un PEM (también el de una clave privada pegada por error) no es base64 puro: se rechaza acá.
    if (clave.length > CLAVE_B64_MAXIMA || !BASE64.test(clave)) {
        throw new EntradaInvalida('BOOTSTRAP_PUBLIC_KEY debe ser la clave pública en base64 que imprime keygen');
    }
    let bits: number;
    try {
        bits = parsePublicKey(clave).asymmetricKeyDetails?.modulusLength ?? 0;
    } catch {
        throw new EntradaInvalida('BOOTSTRAP_PUBLIC_KEY debe ser una clave pública RSA de al menos 3072 bits (DER SPKI en base64)');
    }
    if (bits > RSA_BITS_MAXIMOS) throw new EntradaInvalida('BOOTSTRAP_PUBLIC_KEY supera los 8192 bits admitidos');
    return clave;
}

/** Lee y valida la entrada. No se conecta a nada: un error acá no puede haber escrito en la base. */
export function leerEntrada(env: Env): EntradaInicializacion {
    const desconocidas = Object.keys(env)
        .filter((k) => k.startsWith('BOOTSTRAP_') && !(VARIABLES_ACEPTADAS as readonly string[]).includes(k))
        .sort();
    if (desconocidas.length > 0) {
        throw new EntradaInvalida(`Variables no admitidas: ${desconocidas.join(', ')}. El comando no recibe contraseñas, hashes, tokens, claves privadas ni el rol`);
    }

    if (!env.BOOTSTRAP_ADMIN_EMAIL?.trim()) throw new EntradaInvalida('Falta BOOTSTRAP_ADMIN_EMAIL');
    const email = createUsuarioSchema.shape.email.safeParse(env.BOOTSTRAP_ADMIN_EMAIL);
    if (!email.success) throw new EntradaInvalida(`BOOTSTRAP_ADMIN_EMAIL: ${email.error.issues[0].message}`);

    const nombre = createUsuarioSchema.shape.username.safeParse(env.BOOTSTRAP_ADMIN_NOMBRE ?? '');
    if (!nombre.success) throw new EntradaInvalida(`BOOTSTRAP_ADMIN_NOMBRE: ${nombre.error.issues[0].message}`);

    // Misma normalización que el email: la confirmación no puede apuntar a otra cuenta por mayúsculas o espacios.
    const confirmacion = env.BOOTSTRAP_CONFIRMAR?.trim().toLowerCase();
    if (!confirmacion) throw new EntradaInvalida('Falta BOOTSTRAP_CONFIRMAR (el mismo email de BOOTSTRAP_ADMIN_EMAIL)');
    if (confirmacion !== email.data) throw new EntradaInvalida('BOOTSTRAP_CONFIRMAR no coincide con BOOTSTRAP_ADMIN_EMAIL');

    return { email: email.data, nombre: nombre.data, clavePublica: validarClavePublica(env.BOOTSTRAP_PUBLIC_KEY) };
}
