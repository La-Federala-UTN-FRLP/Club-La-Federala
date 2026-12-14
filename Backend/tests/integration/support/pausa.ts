// Coordinación determinista de una lectura con una escritura concurrente (sin sleeps): envuelve el
// cliente de Prisma de la app y, cuando se arma un punto de pausa, detiene a quien ejecuta esa consulta
// justo después de que la base la respondió, hasta que el test lo libera. También envuelve el cliente
// transaccional de `$transaction`, así el mismo punto sirve para consultas sueltas o dentro de una
// transacción. Sin un punto armado, las llamadas pasan sin cambios (y devuelven la PrismaPromise original).
//
// Uso (en el archivo de test, antes de los imports):
//   jest.mock('../../src/config/prisma', () => {
//       const real = jest.requireActual('../../src/config/prisma').default;
//       return { __esModule: true, default: jest.requireActual('./support/pausa').envolver(real) };
//   });

type Punto = { modelo: string; metodos: string[]; coincide?: (args: any) => boolean };
type PuntoArmado = Punto & { avisarPausa: () => void; continuar: Promise<void> };

let armado: PuntoArmado | null = null;

/**
 * Arma una pausa para la próxima llamada que coincida. `pausada` se resuelve cuando la consulta ya se
 * ejecutó y quien la hizo quedó detenido; `continuar()` lo libera. Se desarma al usarse.
 */
export function pausarDespuesDe(punto: Punto) {
    let avisarPausa!: () => void;
    const pausada = new Promise<void>((resolve) => { avisarPausa = resolve; });
    let continuar!: () => void;
    const liberada = new Promise<void>((resolve) => { continuar = resolve; });
    armado = { ...punto, avisarPausa, continuar: liberada };
    return { pausada, continuar };
}

export function desarmarPausa(): void {
    armado = null;
}

function envolverModelo(modelo: string, delegado: any) {
    return new Proxy(delegado, {
        get(target, metodo) {
            const original = target[metodo];
            if (typeof original !== 'function') return original;
            return (...args: any[]) => {
                const punto = armado;
                const coincide = punto != null && punto.modelo === modelo && punto.metodos.includes(String(metodo))
                    && (!punto.coincide || punto.coincide(args[0]));
                if (!coincide) return original.apply(target, args);
                armado = null;
                return original.apply(target, args).then(async (resultado: unknown) => {
                    punto!.avisarPausa();
                    await punto!.continuar;
                    return resultado;
                });
            };
        },
    });
}

export function envolver<T extends object>(cliente: T): T {
    return new Proxy(cliente, {
        get(target: any, prop) {
            const valor = target[prop];
            if (prop === '$transaction') {
                return (arg: any, opciones?: any) => (typeof arg === 'function'
                    ? valor.call(target, (tx: any) => arg(envolver(tx)), opciones)
                    : valor.call(target, arg, opciones));
            }
            if (typeof prop === 'string' && !prop.startsWith('$') && valor != null && typeof valor === 'object') {
                return envolverModelo(prop, valor);
            }
            return typeof valor === 'function' ? valor.bind(target) : valor;
        },
    });
}
