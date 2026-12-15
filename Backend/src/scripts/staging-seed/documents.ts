// Documentos de demostración a través de la API (mismo camino que la aplicación: multer → adaptador de
// storage → metadata). Así la metadata nunca apunta a un objeto inexistente: si la subida falla, la API
// no crea la fila, y si la fila falla, compensa el objeto. Lo ejecuta el coordinador desde su equipo.
//
//   npx ts-node --transpile-only src/scripts/staging-seed/documents.ts <plan|apply|cleanup-plan|cleanup> --api=<.../api> [--origin=<frontend>] [--confirm=<hash>]
//
// Credenciales por entorno (no por argumentos): DOCS_ADMIN_EMAIL, DOCS_ADMIN_PASSWORD (administrador demo).
// --origin: el FRONTEND_URL de esa API, que exige la protección CSRF. Contra localhost es http://localhost:5173.
// Mientras Cloud Run exija IAM: DOCS_IAM_TOKEN=$(gcloud auth print-identity-token) → X-Serverless-Authorization.

import { createHash } from 'node:crypto';
import { asignarSlots, buildDataset, type DocumentoSeed } from './dataset';
import { DEMO_ARCHIVO_PREFIX, DEMO_LOTE_PREFIX } from './markers';
import { pdfFicticio, pngFicticio } from './fixtures';
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '../../middlewares/csrf.middleware';
import { LOCAL_DEV_ORIGIN } from '../../config/cors.origins';
import { SESSION_COOKIE } from '../../utils/sessionCookie';

const out = (event: string, data: Record<string, unknown> = {}) => console.log(JSON.stringify({ seed: 'staging-seed-documents', event, ...data }));

export function validarApi(api: string | undefined): string {
    if (!api) throw new Error('Falta --api=<URL base de la API, terminada en /api>');
    const u = new URL(api);
    const local = u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
    const run = u.protocol === 'https:' && u.hostname.endsWith('.run.app');
    if (!local && !run) throw new Error('--api debe ser una URL de Cloud Run (https://*.run.app) o localhost');
    if (!u.pathname.replace(/\/$/, '').endsWith('/api')) throw new Error('--api debe terminar en /api');
    return api.replace(/\/$/, '');
}

export function contenidoDocumento(d: DocumentoSeed, ctx: { mapId: string; ventaNumero?: string }): { buffer: Buffer; mime: string } {
    const lote = /^Lote(\d+)-(\d+)$/.exec(ctx.mapId)!;
    if (d.tipo === 'IMAGEN') return { buffer: pngFicticio([`LOTE ${lote[1]} - FRACCION ${lote[2]}`, 'DATOS DE DEMOSTRACION']), mime: 'image/png' };
    const lineas = [
        `Lote ${lote[1]} de la Fracción ${lote[2]} (identificador de mapa ${ctx.mapId})`,
        ...(ctx.ventaNumero ? [`Venta ${ctx.ventaNumero}`] : []),
        `Documento: ${d.titulo}`,
        'Partes, importes y fechas son inventados para la demostración.',
        'No representa ningún acto jurídico ni a ninguna persona real.',
    ];
    return { buffer: pdfFicticio(d.titulo, lineas), mime: 'application/pdf' };
}

type Archivo = { id: number; filename: string; tipo: string; estadoOperativo: string; idLoteAsociado: number; ventaId: number | null; estadoAprobacionComision?: string | null; estadoAprobacionMunicipio?: string | null };

class Api {
    private cookie = '';
    constructor(private readonly base: string, private readonly origin: string, private readonly iamToken?: string) {}
    private headers(extra: Record<string, string> = {}) {
        return {
            Origin: this.origin, [CSRF_HEADER]: CSRF_HEADER_VALUE,
            ...(this.iamToken ? { 'X-Serverless-Authorization': `Bearer ${this.iamToken}` } : {}),
            ...(this.cookie ? { Cookie: this.cookie } : {}), ...extra,
        };
    }
    async req(method: string, path: string, body?: unknown): Promise<any> {
        const isForm = body instanceof FormData;
        const res = await fetch(`${this.base}${path}`, {
            method, headers: this.headers(body && !isForm ? { 'Content-Type': 'application/json' } : {}),
            body: body === undefined ? undefined : isForm ? body : JSON.stringify(body), signal: AbortSignal.timeout(30_000),
        });
        // Solo el login emite la cookie: alcanza con el par nombre=valor, sin sus atributos.
        const sesion = res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
        if (sesion) this.cookie = sesion.split(';')[0];
        const text = await res.text();
        if (!res.ok) throw new Error(`${method} ${path} → HTTP ${res.status}`); // sin cuerpo: puede contener datos
        return text ? JSON.parse(text) : null;
    }
    async login(email: string, password: string) {
        const r = await this.req('POST', '/auth/login', { email, password });
        if (!this.cookie) throw new Error('El login no devolvió la cookie de sesión');
        if (r?.data?.user?.role !== 'ADMINISTRADOR') throw new Error('Se requiere un usuario ADMINISTRADOR');
    }
}

async function contexto(api: Api) {
    const ds = buildDataset(new Date());
    const lotesData = (await api.req('GET', '/lotes')).data; // { lotes, total }
    const lotes: Array<{ id: number; mapId: string | null; descripcion: string | null }> = Array.isArray(lotesData) ? lotesData : lotesData.lotes;
    const ocupados = new Set(lotes.filter((l) => l.mapId && !(l.descripcion ?? '').startsWith(DEMO_LOTE_PREFIX)).map((l) => l.mapId!));
    const asignacion = asignarSlots(ds.slots, ocupados);
    const loteDeSlot = (slot: string) => {
        const mapId = asignacion.get(slot)!.mapId;
        const l = lotes.find((x) => x.mapId === mapId);
        if (!l || !(l.descripcion ?? '').startsWith(DEMO_LOTE_PREFIX)) throw new Error(`El lote ${mapId} del slot ${slot} no es un lote demo: correr primero el seed`);
        return { id: l.id, mapId };
    };
    const ventas: Array<{ id: number; numero: string; loteId: number }> = (await api.req('GET', '/ventas')).data;
    return { ds, loteDeSlot, ventas };
}

async function planDocumentos(api: Api) {
    const { ds, loteDeSlot, ventas } = await contexto(api);
    const ops: Array<{ doc: DocumentoSeed; loteId: number; mapId: string; ventaId?: number; ventaNumero?: string; accion: 'crear' | 'existe' | 'conflicto'; archivo?: Archivo }> = [];
    const cache = new Map<number, Archivo[]>();
    for (const d of ds.documentos) {
        const lote = loteDeSlot(d.slot);
        const vSeed = d.venta ? ds.ventas.find((v) => v.key === d.venta)! : undefined;
        const venta = vSeed ? ventas.find((v) => v.numero === vSeed.numero) : undefined;
        if (vSeed && (!venta || venta.loteId !== lote.id)) throw new Error(`La venta ${vSeed.numero} no existe o no corresponde al lote ${lote.mapId}`);
        if (!cache.has(lote.id)) cache.set(lote.id, await api.req('GET', `/files/lote/${lote.id}?includeDeleted=true`));
        const existente = cache.get(lote.id)!.find((a) => a.filename === d.filename);
        const accion = !existente ? 'crear' : existente.estadoOperativo === 'OPERATIVO' ? 'existe' : 'conflicto';
        ops.push({ doc: d, loteId: lote.id, mapId: lote.mapId, ventaId: venta?.id, ventaNumero: venta?.numero, accion, archivo: existente });
    }
    const hash = createHash('sha256').update(JSON.stringify(ops.map((o) => [o.doc.key, o.loteId, o.ventaId ?? null, o.accion]))).digest('hex').slice(0, 16);
    return { ops, hash };
}

async function aprobaciones(api: Api, id: number, d: DocumentoSeed, actual?: Archivo) {
    if (!d.aprobacion) return;
    for (const [target, estado] of [['COMISION', d.aprobacion.comision], ['MUNICIPIO', d.aprobacion.municipio]] as const) {
        const ahora = target === 'COMISION' ? actual?.estadoAprobacionComision : actual?.estadoAprobacionMunicipio;
        if ((ahora ?? 'PENDIENTE') === estado) continue;
        await api.req('PATCH', `/files/${id}/aprobaciones`, { target, estado, ...(estado === 'RECHAZADO' && d.aprobacion.observacion ? { observacion: d.aprobacion.observacion } : {}) });
    }
}

async function verificarObjeto(api: Api, id: number): Promise<boolean> {
    const { signedUrl } = await api.req('POST', `/files/${id}/url`);
    const res = await fetch(signedUrl, { headers: { Range: 'bytes=0-15' }, signal: AbortSignal.timeout(30_000) });
    return res.ok;
}

async function main() {
    const [cmd, ...rest] = process.argv.slice(2);
    const flags = Object.fromEntries(rest.map((a) => { const m = /^--([a-z-]+)=(.*)$/.exec(a); if (!m) throw new Error(`Argumento no reconocido: ${a}`); return [m[1], m[2]]; }));
    const base = validarApi(flags.api);
    const origin = flags.origin ?? (base.startsWith('http://') ? LOCAL_DEV_ORIGIN : undefined);
    if (!origin) throw new Error('Falta --origin=<FRONTEND_URL de la API>');
    const api = new Api(base, origin, process.env.DOCS_IAM_TOKEN || undefined);
    // Solo para validación local con un GCS emulado: las URL firmadas apuntan a storage.googleapis.com.
    const sinVerificar = flags['verificar-objeto'] === 'no';
    if (sinVerificar && !base.startsWith('http://')) throw new Error('--verificar-objeto=no solo se admite contra una API local');
    const email = process.env.DOCS_ADMIN_EMAIL, password = process.env.DOCS_ADMIN_PASSWORD;
    if (!email || !password) throw new Error('Definir DOCS_ADMIN_EMAIL y DOCS_ADMIN_PASSWORD en el entorno (no como argumentos)');
    await api.login(email, password);

    if (cmd === 'plan' || cmd === 'apply') {
        const { ops, hash } = await planDocumentos(api);
        const resumen = { crear: ops.filter((o) => o.accion === 'crear').length, existe: ops.filter((o) => o.accion === 'existe').length, conflicto: ops.filter((o) => o.accion === 'conflicto').length };
        if (cmd === 'plan') { out('plan', { hash, resumen, ops: ops.map((o) => ({ doc: o.doc.filename, tipo: o.doc.tipo, lote: o.mapId, venta: o.ventaNumero ?? null, accion: o.accion })) }); return; }
        if (flags.confirm !== hash) throw new Error('--confirm no coincide con el plan actual de documentos');
        if (resumen.conflicto) throw new Error('Hay documentos demo dados de baja: restaurarlos o purgarlos antes');
        let subidos = 0, verificados = 0;
        for (const o of ops) {
            let archivo = o.archivo;
            if (o.accion === 'crear') {
                const { buffer, mime } = contenidoDocumento(o.doc, { mapId: o.mapId, ventaNumero: o.ventaNumero });
                const form = new FormData();
                form.append('file', new Blob([new Uint8Array(buffer)], { type: mime }), o.doc.filename);
                form.append('idLoteAsociado', String(o.loteId));
                form.append('tipo', o.doc.tipo);
                if (o.ventaId) form.append('ventaId', String(o.ventaId));
                archivo = (await api.req('POST', '/files', form)).data;
                subidos++;
            }
            await aprobaciones(api, archivo!.id, o.doc, archivo);
            if (sinVerificar) continue;
            if (await verificarObjeto(api, archivo!.id)) verificados++;
            else throw new Error(`El objeto de ${o.doc.filename} no responde por su URL firmada`);
        }
        out('apply', { subidos, verificados, total: ops.length });
        return;
    }
    if (cmd === 'cleanup-plan' || cmd === 'cleanup') {
        const { ops } = await planDocumentos(api);
        const ids = [...new Set(ops.filter((o) => o.archivo && o.archivo.filename.startsWith(DEMO_ARCHIVO_PREFIX)).map((o) => o.archivo!.id))].sort((a, b) => a - b);
        const hash = createHash('sha256').update(JSON.stringify(ids)).digest('hex').slice(0, 16);
        if (cmd === 'cleanup-plan') { out('cleanup-plan', { hash, archivos: ids.length }); return; }
        if (flags.confirm !== hash) throw new Error('--confirm no coincide con el plan de limpieza de documentos');
        for (const id of ids) await api.req('DELETE', `/files/${id}/purge`); // borra objeto y metadata
        out('cleanup', { purgados: ids.length });
        return;
    }
    throw new Error('Uso: documents.ts <plan|apply|cleanup-plan|cleanup> --api=<URL> [--confirm=<hash>]');
}

if (require.main === module) {
    main().catch((e: unknown) => { out('error', { mensaje: e instanceof Error ? e.message : String(e) }); process.exitCode = 1; });
}
