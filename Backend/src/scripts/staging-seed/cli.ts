// CLI del seed de staging. Comandos:
//   inventory                         solo lectura: conteos, administradores, mapId (no exige --expect-db)
//   plan                              dry-run: operaciones que haría el apply y su hash (sin escrituras)
//   apply --confirm=<hash>            aplica el plan revisado (el hash debe coincidir) y luego verifica
//   verify                            solo lectura: reglas de negocio, unicidad y reportes
//   cleanup-plan                      solo lectura: filas demo a borrar y bloqueos
//   cleanup --confirm=<hash>          borra solo filas demo (si no hay bloqueos)
//   keygen --out=<ruta>               local: par RSA para el sobre de credenciales (privada fuera del repo)
//   open --key=<ruta> --sobre=<archivo>  local: abre el sobre de credenciales
// Comunes: --target=local|staging --expect-db=<base> [--rotate-passwords] [--detalle]
//          [--reference-date=YYYY-MM-DD solo con target=local]

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import prisma from '../../config/prisma';
import { abrirCredenciales, generarParDeClaves } from './credentials';
import { assertTarget, metadataProjectId } from './guards';
import { inventory } from './inventory';
import { cleanupApply, cleanupPlan } from './cleanup';
import { applyPlan, buildPlan, loadContext } from './seed';
import { verify } from './verify';

type Args = { cmd: string; flags: Record<string, string | true> };

function parseArgs(argv: string[]): Args {
    const [cmd = '', ...rest] = argv;
    const flags: Record<string, string | true> = {};
    for (const a of rest) {
        const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
        if (!m) throw new Error(`Argumento no reconocido: ${a}`);
        flags[m[1]] = m[2] ?? true;
    }
    return { cmd, flags };
}
const str = (v: string | true | undefined) => (typeof v === 'string' ? v : undefined);

function emit(event: string, data: Record<string, unknown> = {}) {
    console.log(JSON.stringify({ seed: 'staging-seed', event, ...data }));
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

async function main() {
    const { cmd, flags } = parseArgs(process.argv.slice(2));

    if (cmd === 'keygen') {
        const out = str(flags.out);
        if (!out) throw new Error('Falta --out=<ruta del archivo de clave privada>');
        const root = repoRoot(process.cwd());
        if (root && path.resolve(out).startsWith(root + path.sep)) throw new Error('La clave privada no puede guardarse dentro del repositorio');
        const { publicKeyB64, privateKeyPem } = generarParDeClaves();
        writeFileSync(out, privateKeyPem, { mode: 0o600, flag: 'wx' });
        emit('keygen', { privada: path.resolve(out), publica: publicKeyB64 });
        return;
    }
    if (cmd === 'open') {
        const key = str(flags.key), file = str(flags.sobre);
        if (!key || !file) throw new Error('Uso: open --key=<clave privada> --sobre=<archivo con la línea credentials-envelope o el sobre>');
        const raw = readFileSync(file, 'utf8');
        const m = /"sobre"\s*:\s*"([A-Za-z0-9+/=]+)"/.exec(raw);
        const creds = abrirCredenciales(readFileSync(key, 'utf8'), m ? m[1] : raw.trim());
        console.table(creds.map((c) => ({ rol: c.role, email: c.email, usuario: c.username, password: c.password })));
        return;
    }

    const known = ['inventory', 'plan', 'apply', 'verify', 'cleanup-plan', 'cleanup'];
    if (!known.includes(cmd)) throw new Error(`Comando desconocido. Usar: ${known.join(' | ')} | keygen | open`);

    const dbName = async () => (await prisma.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`)[0].db;
    const target = str(flags.target);
    if (cmd === 'inventory') {
        // Solo lectura: se valida el destino, pero sin --expect-db (justamente sirve para conocerlo).
        await assertTarget(target, await dbName(), { env: process.env, dbName, projectId: metadataProjectId });
        emit('inventory', await inventory());
        return;
    }
    await assertTarget(target, str(flags['expect-db']), { env: process.env, dbName, projectId: metadataProjectId });

    const refFlag = str(flags['reference-date']);
    if (refFlag && target !== 'local') throw new Error('--reference-date solo se admite con target=local');
    if (refFlag && (!/^\d{4}-\d{2}-\d{2}$/.test(refFlag) || Number.isNaN(Date.parse(refFlag)))) throw new Error('--reference-date debe ser YYYY-MM-DD');
    const now = refFlag ? new Date(`${refFlag}T15:00:00Z`) : new Date();

    if (cmd === 'cleanup-plan' || cmd === 'cleanup') {
        if (cmd === 'cleanup-plan') { emit('cleanup-plan', await cleanupPlan()); return; }
        const confirm = str(flags.confirm);
        if (!confirm) throw new Error('Falta --confirm=<hash de cleanup-plan>');
        emit('cleanup', { borrados: await cleanupApply(confirm) });
        return;
    }

    const ctx = await loadContext(now);
    const rotatePasswords = flags['rotate-passwords'] === true;

    if (cmd === 'verify') {
        const r = await verify(ctx, refFlag ? now : new Date());
        emit('verify', { ok: r.fallas.length === 0, fallas: r.fallas, metricas: r.metricas });
        if (r.fallas.length) process.exitCode = 2;
        return;
    }
    const plan = await buildPlan(ctx, { rotatePasswords });
    if (cmd === 'plan') {
        emit('plan', { referencia: plan.referencia, hash: plan.hash, resumen: plan.resumen, conflictos: plan.conflictos, ...(flags.detalle ? { ops: plan.ops } : {}) });
        return;
    }
    // apply
    const confirm = str(flags.confirm);
    if (!confirm || confirm !== plan.hash) throw new Error('--confirm no coincide con el plan actual: ejecutar plan, revisarlo y usar su hash');
    emit('apply-inicio', { referencia: plan.referencia, hash: plan.hash });
    await applyPlan(ctx, plan, { publicKeyB64: process.env.SEED_CREDENTIALS_PUBLIC_KEY, rotatePasswords });
    const r = await verify(ctx, refFlag ? now : new Date());
    emit('apply-fin', { ok: r.fallas.length === 0, fallas: r.fallas, metricas: r.metricas });
    if (r.fallas.length) process.exitCode = 2;
}

main()
    .catch((err: unknown) => {
        // Solo el mensaje: nunca el objeto de error completo (puede incluir la query con argumentos).
        emit('error', { mensaje: err instanceof Error ? err.message : String(err) });
        process.exitCode = 1;
    })
    .finally(async () => {
        try { await prisma.$disconnect(); } catch { /* sin conexión */ }
    });
