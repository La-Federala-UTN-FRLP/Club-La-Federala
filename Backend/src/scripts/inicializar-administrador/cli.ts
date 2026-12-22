// Inicialización del primer administrador (D4.3C). Runbook: docs/cloud/inicializacion-administrador.md.
//
// Comandos:
//   verificar  --target=local|produccion --expect-db=<base>   solo lectura: qué haría inicializar
//   inicializar --target=local|produccion --expect-db=<base>  crea o reemite y entrega el sobre cifrado
//   keygen --out=<ruta>                                       local: par RSA (la privada, fuera del repo)
//   abrir --key=<privada> --sobre=<archivo> --origen=<https://frontend> --out=<archivo>
//                                                             local: abre el sobre y guarda el enlace
//
// verificar e inicializar leen BOOTSTRAP_* del entorno (contrato en entrada.ts) y escriben una línea JSON
// por evento, para Cloud Logging. Nunca imprimen el token ni el enlace: solo el sobre cifrado, después de
// confirmar la transacción. abrir guarda el enlace en un archivo fuera del repositorio y no lo imprime.
//
// Códigos de salida: 0 bien; 1 error o entrada inválida; 2 la base no admite la inicialización.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '../../generated/prisma';
import { assertFueraDelRepositorio, generarParDeClaves, SobreError } from '../sobre/sobreCifrado';
import { abrirActivacion } from './contenido';
import { EntradaInvalida, leerEntrada } from './entrada';
import { assertDestino, GuardaError, leerConexion, proyectoDesdeMetadata } from './guardas';
import { diagnosticar, InicializacionRechazada, inicializarAdministrador } from './inicializacion';

type Flags = Record<string, string | true>;

function parseArgs(argv: string[]): { cmd: string; flags: Flags } {
    const [cmd = '', ...rest] = argv;
    const flags: Flags = {};
    for (const a of rest) {
        const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
        if (!m) throw new EntradaInvalida(`Argumento no reconocido: ${a}`);
        flags[m[1]] = m[2] ?? true;
    }
    return { cmd, flags };
}
const str = (v: string | true | undefined) => (typeof v === 'string' ? v : undefined);

function emit(event: string, data: Record<string, unknown> = {}): void {
    console.log(JSON.stringify({ proceso: 'inicializar-administrador', event, ...data }));
}

/** El sobre puede venir solo o dentro de la línea JSON copiada de Cloud Logging. */
function leerSobre(archivo: string): string {
    const raw = readFileSync(archivo, 'utf8');
    const m = /"sobre"\s*:\s*"([A-Za-z0-9+/=]+)"/.exec(raw);
    return m ? m[1] : raw.trim();
}

async function main(): Promise<void> {
    const { cmd, flags } = parseArgs(process.argv.slice(2));

    if (cmd === 'keygen') {
        const out = str(flags.out);
        if (!out) throw new EntradaInvalida('Falta --out=<ruta del archivo de clave privada>');
        assertFueraDelRepositorio(out, 'La clave privada');
        const { publicKeyB64, privateKeyPem } = generarParDeClaves();
        writeFileSync(out, privateKeyPem, { mode: 0o600, flag: 'wx' });
        emit('keygen', { privada: path.resolve(out), publica: publicKeyB64 });
        return;
    }

    if (cmd === 'abrir') {
        const key = str(flags.key), sobre = str(flags.sobre), out = str(flags.out);
        if (!key || !sobre || !out) throw new EntradaInvalida('Uso: abrir --key=<clave privada> --sobre=<archivo> --origen=<https://frontend> --out=<archivo para el enlace>');
        assertFueraDelRepositorio(out, 'El enlace de activación');
        const r = abrirActivacion(readFileSync(key, 'utf8'), leerSobre(sobre), str(flags.origen) ?? '');
        if (r.vencido) {
            // Un enlace vencido no sirve: no se guarda. Se reemite con inicializar y el mismo email.
            emit('abrir', { vencido: true, cuentaId: r.cuentaId, email: r.email, expiresAt: r.expiresAt });
            process.exitCode = 2;
            return;
        }
        writeFileSync(out, `${r.enlace}\n`, { mode: 0o600, flag: 'wx' });
        emit('abrir', { vencido: false, cuentaId: r.cuentaId, email: r.email, expiresAt: r.expiresAt, enlaceGuardadoEn: path.resolve(out) });
        return;
    }

    if (cmd !== 'verificar' && cmd !== 'inicializar') throw new EntradaInvalida('Comando desconocido. Usar: verificar | inicializar | keygen | abrir');

    // Antes de crear el cliente: una entrada inválida no llega a conectarse.
    const entrada = leerEntrada(process.env);
    // Cliente propio, sin log de queries: la salida del Job es solo la de este comando.
    const prisma = new PrismaClient({ log: ['warn'] });
    try {
        const destino = await assertDestino(str(flags.target), str(flags['expect-db']), {
            env: process.env,
            conexion: () => leerConexion((sql) => prisma.$queryRawUnsafe(sql)),
            proyecto: proyectoDesdeMetadata,
        });
        const base = str(flags['expect-db']);
        if (cmd === 'verificar') {
            emit('verificar', { destino, base, ...(await diagnosticar(prisma, entrada.email)) });
            return;
        }
        const { sobre, ...publico } = await inicializarAdministrador(prisma, entrada);
        // Recién acá: la transacción ya se confirmó.
        emit('inicializado', { destino, base, ...publico, sobre });
    } finally {
        await prisma.$disconnect().catch(() => undefined);
    }
}

main().catch((err: unknown) => {
    if (err instanceof InicializacionRechazada) {
        emit('rechazado', { motivo: err.motivo, mensaje: err.message });
        process.exitCode = 2;
        return;
    }
    const conocido = err instanceof EntradaInvalida || err instanceof GuardaError || err instanceof SobreError;
    // Un error inesperado puede traer la query con sus argumentos (Prisma): solo el tipo y el código.
    emit('error', conocido
        ? { mensaje: (err as Error).message }
        : { mensaje: 'Error inesperado: no se informó el detalle para no exponer datos', tipo: (err as Error)?.name, codigo: (err as { code?: string })?.code });
    process.exitCode = 1;
});
