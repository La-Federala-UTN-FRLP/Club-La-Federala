/**
 * Medición breve del costo de Argon2id con los parámetros de la aplicación. No usa la base de datos.
 *
 *   npm run argon2:medir
 *
 * Mide la biblioteca sin el límite de capacidad de password.service, para ver qué pasa al sumar
 * operaciones simultáneas. El resultado vale para la máquina donde corre: no reemplaza medir en Cloud Run.
 */
import os from 'node:os';
import argon2 from 'argon2';
import { ARGON2_PARAMETROS, ARGON2_SIMULTANEAS } from '../src/services/password.service';

const MUESTRAS = 20;
const CLAVE = 'contraseña-de-medición';
const MIB = 1024 * 1024;

const percentil = (ms: number[], p: number) => [...ms].sort((a, b) => a - b)[Math.ceil((p / 100) * ms.length) - 1];

/** Corre `MUESTRAS` rondas (o las necesarias) con `simultaneas` operaciones a la vez. */
async function medir(nombre: string, simultaneas: number, operacion: () => Promise<unknown>) {
    const tiempos: number[] = [];
    let rssMaximo = 0;
    const muestreo = setInterval(() => { rssMaximo = Math.max(rssMaximo, process.memoryUsage().rss); }, 2);
    const inicio = performance.now();
    for (let i = 0; i < MUESTRAS; i += simultaneas) {
        await Promise.all(Array.from({ length: simultaneas }, async () => {
            const t = performance.now();
            await operacion();
            tiempos.push(performance.now() - t);
        }));
    }
    const total = performance.now() - inicio;
    clearInterval(muestreo);
    return {
        operacion: nombre,
        simultaneas,
        'p50 ms': Math.round(percentil(tiempos, 50)),
        'p95 ms': Math.round(percentil(tiempos, 95)),
        'por segundo': Math.round((tiempos.length / total) * 1000),
        'RSS máx MiB': Math.round(rssMaximo / MIB),
    };
}

async function main() {
    const hash = await argon2.hash(CLAVE, ARGON2_PARAMETROS);
    const cpu = os.cpus();
    console.log(`Node ${process.version} · ${process.platform} ${process.arch} · ${cpu.length} × ${cpu[0]?.model.trim()}`);
    console.log(`Argon2id m=${ARGON2_PARAMETROS.memoryCost} KiB, t=${ARGON2_PARAMETROS.timeCost}, p=${ARGON2_PARAMETROS.parallelism} · UV_THREADPOOL_SIZE=${process.env.UV_THREADPOOL_SIZE ?? '4 (por defecto)'}`);
    console.log(`La aplicación permite ${ARGON2_SIMULTANEAS} a la vez · RSS inicial ${Math.round(process.memoryUsage().rss / MIB)} MiB`);

    const filas = [await medir('hash', 1, () => argon2.hash(CLAVE, ARGON2_PARAMETROS))];
    for (const n of [1, 2, 4, 10]) filas.push(await medir('verify', n, () => argon2.verify(hash, CLAVE)));
    console.table(filas);
}

void main();
