// API freeze: la OpenAPI (documents/documentacionApi.yaml) describe exactamente la API real.
//
// Fuente de verdad: los routers montados (app.apiRouters + rutas propias de la app, como /health),
// inspeccionados en runtime. Cada ruta real debe tener exactamente una operación en la OpenAPI y
// cada operación debe corresponder a una ruta real. Además se verifica que la seguridad y los roles
// documentados coincidan con authenticate/authorize de la ruta.
//
// Criterio de métodos: se comparan los métodos declarados en las rutas (route.methods). HEAD y
// OPTIONS implícitos de Express (HEAD de un GET, preflight CORS) no son operaciones contractuales.
import fs from 'fs';
import path from 'path';
import YAML from 'yaml';
import app, { apiRouters } from '../../../src/app';
import { authenticate, authenticateSinActividad } from '../../../src/middlewares/auth.middleware';
import { SESSION_COOKIE } from '../../../src/utils/sessionCookie';
import { createLoteSchema, PARTIDA_MAX, queryLoteSchema, updateLoteSchema } from '../../../src/validations/lote.validation';

const SPEC_PATH = path.resolve(__dirname, '../../../documents/documentacionApi.yaml');
const spec = YAML.parse(fs.readFileSync(SPEC_PATH, 'utf8'));
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
const ROLES = ['ADMINISTRADOR', 'GESTOR', 'INMOBILIARIA', 'TECNICO'];

type RealRoute = { key: string; auth: boolean; roles: string[] | null };
type SpecOperation = { key: string; op: any };

const toOpenApiPath = (p: string) => (p.replace(/:(\w+)/g, '{$1}').replace(/\/$/, '') || '/');
const serverPath = (servers: any[] | undefined) => (servers?.[0]?.url ?? '').replace(/^https?:\/\/[^/]+/, '');

function realRoutes(): RealRoute[] {
    const routesOf = (router: any) => (router.stack ?? router.router?.stack ?? []).filter((l: any) => l.route);
    const out: RealRoute[] = [];
    const add = (prefix: string, layer: any) => {
        const handlers = layer.route.stack;
        const auth = handlers.some((h: any) => h.handle === authenticate || h.handle === authenticateSinActividad);
        const roles = handlers.map((h: any) => h.handle.allowedRoles).find(Boolean) ?? null;
        for (const m of Object.keys(layer.route.methods)) {
            out.push({ key: `${m.toUpperCase()} ${toOpenApiPath(prefix + layer.route.path)}`, auth, roles: roles ? [...roles] : null });
        }
    };
    for (const layer of routesOf((app as any).router)) add('', layer);
    for (const [prefix, router] of apiRouters) for (const layer of routesOf(router)) add(prefix, layer);
    return out;
}

function specOperations(): SpecOperation[] {
    const base = serverPath(spec.servers);
    const out: SpecOperation[] = [];
    for (const [p, item] of Object.entries<any>(spec.paths)) {
        const prefix = item.servers ? serverPath(item.servers) : base;
        for (const m of METHODS) {
            if (item[m]) out.push({ key: `${m.toUpperCase()} ${toOpenApiPath(prefix + p)}`, op: item[m] });
        }
    }
    return out;
}

const REAL = realRoutes();
const OPS = specOperations();
const opByKey = new Map(OPS.map((o) => [o.key, o.op]));

describe('OpenAPI — estructura', () => {
    test('versión 3.0.x, info y servers', () => {
        expect(spec.openapi).toMatch(/^3\.0\.\d+$/);
        expect(spec.info.title).toEqual(expect.any(String));
        expect(spec.info.version).toEqual(expect.any(String));
        expect(spec.servers.length).toBeGreaterThan(0);
    });

    test('esquema de seguridad: solo la cookie de sesión', () => {
        expect(spec.components.securitySchemes).toEqual({
            sesion: expect.objectContaining({ type: 'apiKey', in: 'cookie', name: SESSION_COOKIE }),
        });
        expect(spec).not.toHaveProperty('security'); // la seguridad se declara por operación
    });

    test('cada operación tiene operationId único, tag declarado, summary y respuestas', () => {
        const declaredTags = new Set(spec.tags.map((t: { name: string }) => t.name));
        const ids = OPS.map((o) => o.op.operationId);
        expect(new Set(ids).size).toBe(ids.length);
        for (const { key, op } of OPS) {
            expect({ key, operationId: op.operationId }).toEqual({ key, operationId: expect.any(String) });
            expect({ key, tags: op.tags }).toEqual({ key, tags: [expect.any(String)] });
            expect(declaredTags.has(op.tags[0])).toBe(true);
            expect({ key, summary: op.summary }).toEqual({ key, summary: expect.any(String) });
            expect(Object.keys(op.responses ?? {}).length).toBeGreaterThan(0);
        }
    });

    test('todos los $ref resuelven', () => {
        const unresolved: string[] = [];
        const resolve = (ref: string) => ref.replace(/^#\//, '').split('/').reduce((acc: any, k) => acc?.[k], spec);
        const walk = (node: any) => {
            if (Array.isArray(node)) return node.forEach(walk);
            if (node && typeof node === 'object') {
                if (typeof node.$ref === 'string' && resolve(node.$ref) === undefined) unresolved.push(node.$ref);
                Object.values(node).forEach(walk);
            }
        };
        walk(spec);
        expect(unresolved).toEqual([]);
    });

    test('no hay schemas, responses ni parameters sin referencias', () => {
        const text = JSON.stringify(spec);
        const orphans: string[] = [];
        for (const section of ['schemas', 'responses', 'parameters'] as const) {
            for (const name of Object.keys(spec.components[section] ?? {})) {
                if (!text.includes(`"#/components/${section}/${name}"`)) orphans.push(`${section}/${name}`);
            }
        }
        expect(orphans).toEqual([]);
    });

    test('sin placeholders ni contratos retirados', () => {
        const text = fs.readFileSync(SPEC_PATH, 'utf8');
        for (const prohibido of [/\bTODO\b/, /\bTBD\b/, /same as above/i, /\/auth\/refresh/, /refresh[_ ]?token/i, /\bJWT\b/, /Bearer/, /DeleteVentaResponse/, /registrar-boleto/, /registrar-escritura/]) {
            expect(text).not.toMatch(prohibido);
        }
    });
});

describe('OpenAPI — inventario vs rutas reales', () => {
    test('cada ruta real está documentada y cada operación documentada existe', () => {
        const real = REAL.map((r) => r.key).sort();
        const documented = OPS.map((o) => o.key).sort();
        const missing = real.filter((k) => !documented.includes(k));
        const stale = documented.filter((k) => !real.includes(k));

        expect({ missing, stale }).toEqual({ missing: [], stale: [] });
        expect(documented).toEqual(real);
    });

    test('el freeze cubre 94 operaciones /api más GET /health', () => {
        expect(REAL.filter((r) => r.key.includes(' /api/'))).toHaveLength(94);
        expect(REAL.map((r) => r.key)).toContain('GET /health');
    });

    test('rutas retiradas no existen ni están documentadas', () => {
        for (const key of [
            'DELETE /api/ventas/{id}', 'DELETE /api/reservas/{id}', 'DELETE /api/inmobiliarias/{id}', 'DELETE /api/usuarios/{id}',
            'POST /api/ubicaciones', 'PUT /api/ubicaciones/{id}', 'DELETE /api/ubicaciones/{id}',
            'POST /api/auth/refresh',
        ]) {
            expect(REAL.map((r) => r.key)).not.toContain(key);
            expect(opByKey.has(key)).toBe(false);
        }
    });
});

describe('OpenAPI — seguridad y roles por operación', () => {
    test.each(REAL.map((r) => [r.key, r] as const))('%s', (key, route) => {
        const op = opByKey.get(key);
        expect(op).toBeDefined();

        if (route.auth) {
            expect(op.security).toEqual([{ sesion: [] }]);
            expect(op.responses).toHaveProperty('401');
        } else {
            // Pública: sin sesión. (Puede documentar 401 propio, como el login con credenciales inválidas.)
            expect(op.security).toEqual([]);
        }

        if (route.roles) {
            expect([...op['x-roles']].sort()).toEqual([...route.roles].sort());
            expect(op['x-roles'].every((r: string) => ROLES.includes(r))).toBe(true);
            expect(op.responses).toHaveProperty('403');
        } else {
            expect(op).not.toHaveProperty('x-roles');
        }
    });

    test('públicas: solo login, logout, el uso de un enlace y GET /health', () => {
        expect(REAL.filter((r) => !r.auth).map((r) => r.key).sort()).toEqual([
            'GET /health', 'POST /api/auth/activar', 'POST /api/auth/login', 'POST /api/auth/logout', 'POST /api/auth/recuperar',
        ]);
    });
});

describe('OpenAPI — respuestas por tipo de operación', () => {
    test('operaciones con body JSON documentan 413; multipart no lo usa como JSON', () => {
        for (const { key, op } of OPS) {
            const content = op.requestBody?.content ?? {};
            if (content['application/json']) expect({ key, has413: '413' in op.responses }).toEqual({ key, has413: true });
            if (content['multipart/form-data']) expect({ key, json: 'application/json' in content }).toEqual({ key, json: false });
        }
    });

    test('las rutas de la API documentan 500; /health no', () => {
        for (const { key, op } of OPS) {
            const esperado = key !== 'GET /health';
            expect({ key, has500: '500' in op.responses }).toEqual({ key, has500: esperado });
        }
    });

    test('login documenta 401 genérico y 429 del rate limit', () => {
        const login = opByKey.get('POST /api/auth/login');
        expect(login.responses).toHaveProperty('401');
        expect(login.responses).toHaveProperty('429');
        expect(login.security).toEqual([]);
        expect(login.responses['200'].headers).toHaveProperty('Set-Cookie');
    });

    test('usar un enlace: público, 429 propio, y el token solo en el body; lo entrega únicamente la emisión', () => {
        for (const ruta of ['activar', 'recuperar']) {
            const op = opByKey.get(`POST /api/auth/${ruta}`);
            expect(op.responses['429'].$ref).toMatch(/EnlaceTooManyRequests$/);
            expect(op.responses['400'].$ref).toMatch(/EnlaceRechazado$/);
            expect(op).not.toHaveProperty('parameters');
        }
        const conToken = OPS.filter(({ op }) => JSON.stringify(op.responses).includes('EnlaceEmitidoResponse')).map(({ key }) => key);
        expect(conToken.sort()).toEqual(['POST /api/usuarios/{id}/enlaces/activacion', 'POST /api/usuarios/{id}/enlaces/recuperacion']);
        for (const s of ['UsuarioCrear', 'UsuarioActualizar']) expect(spec.components.schemas[s].properties).not.toHaveProperty('password');
    });

    test('toda operación que modifica datos documenta 403 (CSRF, además de los roles)', () => {
        for (const { key, op } of OPS) {
            if (!key.startsWith('GET ')) expect({ key, has403: '403' in op.responses }).toEqual({ key, has403: true });
        }
    });

    test('el campo legacy `error` de auth está marcado deprecated', () => {
        const auth = spec.components.schemas.AuthErrorResponse.allOf[1].properties.error;
        expect(auth.deprecated).toBe(true);
    });
});

describe('OpenAPI — partida del lote (#429)', () => {
    const schemas = () => spec.components.schemas;
    const ref = { $ref: '#/components/schemas/PartidaEntrada' };

    test('opcional en crear y actualizar; nullable en la respuesta', () => {
        expect(schemas().LoteCrear.properties.partida).toEqual(ref);
        expect(schemas().LoteCrear.required).not.toContain('partida');
        expect(schemas().LoteActualizar.properties.partida).toEqual(ref);
        expect(schemas().Lote.properties.partida).toMatchObject({ type: 'string', nullable: true });
    });

    test('PartidaEntrada tiene el mismo largo y los mismos caracteres que la validación', () => {
        const { maxLength, pattern, nullable, example } = schemas().PartidaEntrada;
        expect({ maxLength, nullable }).toEqual({ maxLength: PARTIDA_MAX, nullable: true });
        for (const valor of [example, '', '007/8-9', '12a', '1.2', '1 2']) {
            expect({ valor, ok: new RegExp(pattern).test(valor) })
                .toEqual({ valor, ok: updateLoteSchema.safeParse({ partida: valor }).success });
        }
        expect(createLoteSchema.shape).toHaveProperty('partida');
    });

    test('GET /lotes documenta cada filtro del schema de query, incluida la partida', () => {
        const documentados = opByKey.get('GET /api/lotes').parameters.map((p: { name: string }) => p.name).sort();
        expect(documentados).toEqual(Object.keys(queryLoteSchema.shape).sort());
    });
});

describe('OpenAPI — PUT /lotes/{id}: valores esperados (#396, PR #433)', () => {
    const put = () => opByKey.get('PUT /api/lotes/{id}');
    const actualizar = () => spec.components.schemas.LoteActualizar.properties;

    test('LoteActualizar documenta cada campo del schema de actualización, incluida la titularidad esperada', () => {
        const documentados = Object.keys(actualizar());
        for (const campo of Object.keys(updateLoteSchema.shape)) expect(documentados).toContain(campo);
        expect(actualizar().copropietarioIdsEsperados).toMatchObject({ type: 'array', items: { $ref: '#/components/schemas/IdEntrada' } });
        expect(actualizar().propietarioEsperadoId.nullable).toBeUndefined();
    });

    test('documenta el 400 por valores esperados omitidos y el 409 por titularidad desactualizada', () => {
        expect(put().responses['400'].content['application/json'].example.message).toMatch(/propietarioEsperadoId, copropietarioIdsEsperados/);
        expect(put().responses['409'].description).toMatch(/titularidad/);
        expect(put().description).toMatch(/propietarioEsperadoId/);
        expect(put().description).toMatch(/copropietarioIdsEsperados/);
    });
});
