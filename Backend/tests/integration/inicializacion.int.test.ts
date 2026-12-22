// Inicialización del primer administrador (D4.3C) de punta a punta sobre PostgreSQL descartable: el comando
// real, el sobre real, la activación y el login por la API real. Las carreras están en
// inicializacion.concurrencia.int.test.ts. Contraseñas y emails ficticios.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import app from '../../src/app';
import { abrirActivacion } from '../../src/scripts/inicializar-administrador/contenido';
import type { EntradaInicializacion } from '../../src/scripts/inicializar-administrador/entrada';
import { diagnosticar, InicializacionRechazada, inicializarAdministrador } from '../../src/scripts/inicializar-administrador/inicializacion';
import { generarParDeClaves } from '../../src/scripts/sobre/sobreCifrado';
import { loginLimits } from '../../src/utils/loginLimits';
import { cookieHeader, CSRF, useTestWebEnv } from '../support/http';
import { crearUsuario, prisma, resetDb } from './support/db';

useTestWebEnv({ authIdentity: 'real', env: { DATABASE_URL: process.env.TEST_DATABASE_URL } });

// Los topes de las rutas de enlaces se prueban en unit/security. Acá se activan varias cuentas seguidas.
jest.mock('../../src/middlewares/enlaceRateLimit.middleware', () => ({
    ...jest.requireActual('../../src/middlewares/enlaceRateLimit.middleware'),
    enlaceRateLimiter: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

const BACKEND = path.resolve(__dirname, '../..');
const ORIGEN = 'https://cclf-produccion.web.app';
const EMAIL = 'admin.club@lafederala.test';
const ELEGIDA = 'una frase elegida por el titular';
const claves = generarParDeClaves();
const otrasClaves = generarParDeClaves();
const entrada = (extra: Partial<EntradaInicializacion> = {}): EntradaInicializacion =>
    ({ email: EMAIL, nombre: 'Administración del Club', clavePublica: claves.publicKeyB64, ...extra });

const tokenDe = (sobre: string) => /#token=(.+)$/.exec(abrirActivacion(claves.privateKeyPem, sobre, ORIGEN).enlace)![1];
const activar = (token: string, password = ELEGIDA) => request(app).post('/api/auth/activar').set(CSRF).send({ token, password });
const login = (email = EMAIL, password = ELEGIDA) => request(app).post('/api/auth/login').set(CSRF).send({ email, password });
const rechazo = async (p: Promise<unknown>) => {
    const e = await p.then(() => null, (err) => err);
    expect(e).toBeInstanceOf(InicializacionRechazada);
    return (e as InicializacionRechazada).motivo;
};
/** Todo lo que el comando podría haber escrito, para comprobar que un rechazo no cambia nada. */
const foto = async () => ({
    usuarios: await prisma.user.findMany({ orderBy: { id: 'asc' } }),
    enlaces: await prisma.enlaceAcceso.findMany({ orderBy: { id: 'asc' } }),
    auditoria: await prisma.auditoriaUsuario.count(),
});

beforeEach(async () => {
    await resetDb();
    loginLimits.reset();
});
afterAll(() => prisma.$disconnect());

test('base sin administradores: crea la cuenta pendiente, emite el enlace y el titular la activa con su contraseña', async () => {
    const r = await inicializarAdministrador(prisma, entrada());
    expect(r).toMatchObject({ resultado: 'CREADA', nombreCoincide: true });

    const cuenta = await prisma.user.findUniqueOrThrow({ where: { id: r.cuentaId } });
    expect(cuenta).toMatchObject({
        email: EMAIL, username: 'Administración del Club', role: 'ADMINISTRADOR', estado: 'PENDIENTE_ACTIVACION',
        password: null, activadoAt: null, inmobiliariaId: null,
    });

    // Un solo enlace abierto, de 48 horas, con el hash y no el token.
    const token = tokenDe(r.sobre);
    const [enlace] = await prisma.enlaceAcceso.findMany();
    expect(enlace).toMatchObject({ userId: cuenta.id, tipo: 'ACTIVACION', createdById: cuenta.id, consumedAt: null, revokedAt: null });
    expect(enlace.tokenHash).not.toContain(token);
    expect(enlace.expiresAt.getTime() - enlace.createdAt.getTime()).toBe(48 * 60 * 60 * 1000);
    expect(r.expiresAt).toBe(enlace.expiresAt.toISOString());

    // Auditoría: sin actor y con el origen, también en la emisión.
    const eventos = await prisma.auditoriaUsuario.findMany({ orderBy: { id: 'asc' } });
    expect(eventos.map((e) => [e.accion, e.actorId, e.targetUserId])).toEqual([['CREACION', null, cuenta.id], ['EMISION_ENLACE', null, cuenta.id]]);
    expect(eventos[0].detalles).toEqual({ rol: 'ADMINISTRADOR', estado: 'PENDIENTE_ACTIVACION', inmobiliariaId: null, origen: 'INICIALIZACION' });
    expect(eventos[1].detalles).toEqual({ tipo: 'ACTIVACION', enlaceId: enlace.id, reemplazaAnterior: false, origen: 'INICIALIZACION' });
    expect(JSON.stringify(eventos)).not.toContain(token);

    // Activación por el flujo de siempre, con la política vigente.
    expect((await activar(token, 'corta')).status).toBe(400);
    expect((await activar(token)).status).toBe(200);
    expect((await activar(token)).status).toBe(400); // uso único
    const activada = await prisma.user.findUniqueOrThrow({ where: { id: cuenta.id } });
    expect(activada.estado).toBe('ACTIVO');
    expect(activada.activadoAt).not.toBeNull();

    const res = await login();
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ email: EMAIL, role: 'ADMINISTRADOR' });

    // Ya hay un administrador operativo: una segunda inicialización no cambia nada.
    const antes = await foto();
    expect(await rechazo(inicializarAdministrador(prisma, entrada()))).toBe('ADMINISTRADOR_OPERATIVO');
    expect(await rechazo(inicializarAdministrador(prisma, entrada({ email: 'otro@lafederala.test' })))).toBe('ADMINISTRADOR_OPERATIVO');
    expect(await foto()).toEqual(antes);
});

test('el administrador inicializado administra con las reglas de siempre, y la emisión normal no cambia', async () => {
    await activar(tokenDe((await inicializarAdministrador(prisma, entrada())).sobre));
    const credencial = /^__session=([^;]+)/.exec((await login()).headers['set-cookie'][0])![1];
    const admin = (metodo: 'post' | 'get', ruta: string, body?: object) => {
        const req = request(app)[metodo](`/api${ruta}`).set(cookieHeader(credencial));
        return body ? req.send(body) : req;
    };
    const alta = await admin('post', '/usuarios', { username: 'Gestora', email: 'gestora@lafederala.test', rol: 'GESTOR' });
    expect(alta.status).toBe(201);
    const emision = await admin('post', `/usuarios/${alta.body.data.usuario.id}/enlaces/activacion`);
    expect(emision.status).toBe(201);

    const yo = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
    const evento = await prisma.auditoriaUsuario.findFirstOrThrow({ where: { accion: 'EMISION_ENLACE', targetUserId: alta.body.data.usuario.id } });
    expect(evento.actorId).toBe(yo.id);
    expect(evento.detalles).not.toHaveProperty('origen');
    const enlace = await prisma.enlaceAcceso.findFirstOrThrow({ where: { userId: alta.body.data.usuario.id } });
    expect(enlace.createdById).toBe(yo.id);
    // El último administrador operativo no se puede desactivar.
    expect((await request(app).patch(`/api/usuarios/${yo.id}/desactivar`).set(cookieHeader(credencial))).status).toBe(409);
});

test('reemite el enlace del mismo administrador pendiente: no duplica la cuenta y el anterior deja de servir', async () => {
    const primera = await inicializarAdministrador(prisma, entrada());
    const segunda = await inicializarAdministrador(prisma, entrada({ nombre: 'Otro nombre' }));
    expect(segunda).toMatchObject({ resultado: 'REEMITIDA', cuentaId: primera.cuentaId, nombreCoincide: false });

    expect(await prisma.user.count()).toBe(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: primera.cuentaId } })).username).toBe('Administración del Club');
    const eventos = await prisma.auditoriaUsuario.findMany({ orderBy: { id: 'asc' } });
    expect(eventos.map((e) => e.accion)).toEqual(['CREACION', 'EMISION_ENLACE', 'EMISION_ENLACE']);
    expect(eventos[2].detalles).toMatchObject({ reemplazaAnterior: true, origen: 'INICIALIZACION' });

    const enlaces = await prisma.enlaceAcceso.findMany({ orderBy: { id: 'asc' } });
    expect(enlaces.map((e) => e.revokedAt !== null)).toEqual([true, false]);
    expect((await activar(tokenDe(primera.sobre))).status).toBe(400);
    expect((await activar(tokenDe(segunda.sobre))).status).toBe(200);
});

test('otro administrador pendiente, o varios: rechaza sin cambios', async () => {
    await inicializarAdministrador(prisma, entrada({ email: 'primero@lafederala.test' }));
    let antes = await foto();
    expect(await rechazo(inicializarAdministrador(prisma, entrada()))).toBe('OTRO_PENDIENTE');
    expect(await foto()).toEqual(antes);

    // Un segundo pendiente solo puede venir de afuera del comando: el caso es ambiguo.
    await crearUsuario('ADMINISTRADOR', { email: EMAIL, estado: 'PENDIENTE_ACTIVACION', activadoAt: null, password: null });
    antes = await foto();
    expect(await rechazo(inicializarAdministrador(prisma, entrada()))).toBe('PENDIENTES_MULTIPLES');
    expect(await rechazo(inicializarAdministrador(prisma, entrada({ email: 'primero@lafederala.test' })))).toBe('PENDIENTES_MULTIPLES');
    expect(await foto()).toEqual(antes);
});

test('un administrador operativo creado de otro modo también impide la inicialización', async () => {
    await crearUsuario('ADMINISTRADOR');
    const antes = await foto();
    expect(await rechazo(inicializarAdministrador(prisma, entrada()))).toBe('ADMINISTRADOR_OPERATIVO');
    expect(await foto()).toEqual(antes);
});

test.each([
    ['GESTOR activo', 'GESTOR', {}],
    ['TECNICO pendiente', 'TECNICO', { estado: 'PENDIENTE_ACTIVACION', activadoAt: null, password: null }],
    ['ADMINISTRADOR inactivo', 'ADMINISTRADOR', { estado: 'INACTIVO' }],
    ['ADMINISTRADOR inactivo que nunca se activó', 'ADMINISTRADOR', { estado: 'INACTIVO', activadoAt: null, password: null }],
] as const)('el email de una cuenta existente (%s): no eleva privilegios ni reactiva', async (_caso, role, extra) => {
    const existente = await crearUsuario(role, { email: EMAIL, ...extra });
    const antes = await foto();
    expect(await rechazo(inicializarAdministrador(prisma, entrada()))).toBe('EMAIL_DE_OTRA_CUENTA');
    expect(await foto()).toEqual(antes);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: existente.id } })).toMatchObject({ role, estado: existente.estado });
});

test('los administradores inactivos no impiden crear uno nuevo y no se tocan', async () => {
    const inactivos = [
        await crearUsuario('ADMINISTRADOR', { estado: 'INACTIVO' }),
        await crearUsuario('ADMINISTRADOR', { estado: 'INACTIVO', activadoAt: null, password: null }),
    ];
    const r = await inicializarAdministrador(prisma, entrada());
    expect(r.resultado).toBe('CREADA');
    for (const i of inactivos) expect(await prisma.user.findUniqueOrThrow({ where: { id: i.id } })).toEqual(i);
    expect(await prisma.auditoriaUsuario.count({ where: { targetUserId: { in: inactivos.map((i) => i.id) } } })).toBe(0);
});

test('atomicidad: si falla el sellado, no quedan la cuenta, el enlace ni la auditoría', async () => {
    // Una clave que leerEntrada habría rechazado: el sellado falla después de crear la cuenta y el enlace.
    await expect(inicializarAdministrador(prisma, entrada({ clavePublica: 'bm8tZXMtdW5hLWNsYXZl' }))).rejects.toThrow();
    expect(await foto()).toEqual({ usuarios: [], enlaces: [], auditoria: 0 });
    // La reemisión tampoco deja a medias: el enlace anterior sigue vigente.
    const r = await inicializarAdministrador(prisma, entrada());
    await expect(inicializarAdministrador(prisma, entrada({ clavePublica: 'bm8tZXMtdW5hLWNsYXZl' }))).rejects.toThrow();
    expect(await prisma.enlaceAcceso.count({ where: { revokedAt: null } })).toBe(1);
    expect((await activar(tokenDe(r.sobre))).status).toBe(200);
});

test('verificar es de solo lectura y dice qué haría inicializar', async () => {
    expect(await diagnosticar(prisma, EMAIL)).toEqual({
        administradoresOperativos: 0, administradoresPendientes: 0, administradoresInactivos: 0, cuentaConEseEmail: null, accion: 'CREAR',
    });
    await inicializarAdministrador(prisma, entrada());
    const antes = await foto();
    expect(await diagnosticar(prisma, EMAIL)).toMatchObject({ administradoresPendientes: 1, cuentaConEseEmail: { role: 'ADMINISTRADOR', estado: 'PENDIENTE_ACTIVACION' }, accion: 'REEMITIR' });
    expect(await diagnosticar(prisma, 'otro@lafederala.test')).toMatchObject({ accion: 'RECHAZAR', motivo: 'OTRO_PENDIENTE' });
    expect(await foto()).toEqual(antes);
});

describe('el comando compilado por ts-node, como en el Job', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'inicializacion-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    const base = new URL(process.env.TEST_DATABASE_URL!).pathname.slice(1);

    function correr(args: string[], env: Record<string, string> = {}) {
        const r = spawnSync(process.execPath, [require.resolve('ts-node/dist/bin.js'), '--transpile-only', 'src/scripts/inicializar-administrador/cli.ts', ...args], {
            cwd: BACKEND,
            encoding: 'utf8',
            timeout: 60_000,
            // Solo lo necesario: nada de un .env ni de variables BOOTSTRAP_* del entorno de la prueba.
            env: { PATH: process.env.PATH!, SystemRoot: process.env.SystemRoot ?? '', DATABASE_URL: process.env.TEST_DATABASE_URL!, NODE_ENV: 'test', ...env },
        });
        const eventos = r.stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
        return { status: r.status, stdout: r.stdout, stderr: r.stderr, eventos };
    }
    const bootstrapEnv = (email = EMAIL) => ({
        BOOTSTRAP_ADMIN_EMAIL: email, BOOTSTRAP_ADMIN_NOMBRE: 'Administración del Club', BOOTSTRAP_CONFIRMAR: email, BOOTSTRAP_PUBLIC_KEY: claves.publicKeyB64,
    });

    test('inicializa, solo imprime el sobre, y abrir guarda el enlace fuera del repositorio sin imprimirlo', async () => {
        const v = correr(['verificar', '--target=local', `--expect-db=${base}`], bootstrapEnv());
        expect(v.status).toBe(0);
        expect(v.eventos).toEqual([expect.objectContaining({ event: 'verificar', accion: 'CREAR', destino: 'local' })]);

        const r = correr(['inicializar', '--target=local', `--expect-db=${base}`], bootstrapEnv());
        expect(r.status).toBe(0);
        expect(r.eventos).toHaveLength(1);
        const [ev] = r.eventos;
        expect(Object.keys(ev).sort()).toEqual(['base', 'cuentaId', 'destino', 'event', 'expiresAt', 'nombreCoincide', 'proceso', 'resultado', 'sobre']);
        const token = tokenDe(ev.sobre);
        expect(r.stdout + r.stderr).not.toContain(token);

        const sobreArchivo = path.join(dir, 'salida-del-job.json');
        writeFileSync(sobreArchivo, r.stdout);
        writeFileSync(path.join(dir, 'privada.pem'), claves.privateKeyPem);
        const enlaceArchivo = path.join(dir, 'enlace.txt');
        const a = correr(['abrir', `--key=${path.join(dir, 'privada.pem')}`, `--sobre=${sobreArchivo}`, `--origen=${ORIGEN}`, `--out=${enlaceArchivo}`]);
        expect(a.status).toBe(0);
        expect(a.stdout).not.toContain(token);
        expect(readFileSync(enlaceArchivo, 'utf8').trim()).toBe(`${ORIGEN}/activar#token=${token}`);
        expect((await activar(token)).status).toBe(200);

        // Con otra clave privada no se abre; dentro del repositorio no se guarda.
        writeFileSync(path.join(dir, 'otra.pem'), otrasClaves.privateKeyPem);
        const otra = correr(['abrir', `--key=${path.join(dir, 'otra.pem')}`, `--sobre=${sobreArchivo}`, `--origen=${ORIGEN}`, `--out=${path.join(dir, 'x.txt')}`]);
        expect(otra.status).toBe(1);
        expect(otra.eventos[0].mensaje).toMatch(/no se pudo abrir el sobre/i);
        const enRepo = correr(['abrir', `--key=${path.join(dir, 'privada.pem')}`, `--sobre=${sobreArchivo}`, `--origen=${ORIGEN}`, `--out=${path.join(BACKEND, 'enlace.txt')}`]);
        expect(enRepo.status).toBe(1);
        expect(enRepo.eventos[0].mensaje).toMatch(/dentro del repositorio/);

        // Ya hay un administrador operativo: código 2, sin sobre.
        const otraVez = correr(['inicializar', '--target=local', `--expect-db=${base}`], bootstrapEnv());
        expect(otraVez.status).toBe(2);
        expect(otraVez.eventos).toEqual([expect.objectContaining({ event: 'rechazado', motivo: 'ADMINISTRADOR_OPERATIVO' })]);
        expect(otraVez.stdout).not.toContain('"sobre"');
    }, 120_000);

    test('entrada o destino inválidos: termina con error claro y no escribe', async () => {
        const casos = [
            [['inicializar', '--target=local', `--expect-db=${base}`], { ...bootstrapEnv(), BOOTSTRAP_CONFIRMAR: 'otro@lafederala.test' }, /BOOTSTRAP_CONFIRMAR no coincide/],
            [['inicializar', '--target=local', `--expect-db=${base}`], { ...bootstrapEnv(), BOOTSTRAP_ADMIN_PASSWORD: 'secreto-que-no-va' }, /Variables no admitidas: BOOTSTRAP_ADMIN_PASSWORD/],
            [['inicializar', '--target=local', '--expect-db=federala_dev'], bootstrapEnv(), /no coincide con --expect-db/],
            [['inicializar', '--target=produccion', `--expect-db=${base}`], bootstrapEnv(), /localhost/],
            [['inicializar', `--expect-db=${base}`], bootstrapEnv(), /--target/],
        ] as const;
        for (const [args, env, mensaje] of casos) {
            const r = correr([...args], env);
            expect(r.status).toBe(1);
            expect(r.eventos).toEqual([expect.objectContaining({ event: 'error', mensaje: expect.stringMatching(mensaje) })]);
            expect(r.stdout).not.toContain('secreto-que-no-va');
        }
        expect(await foto()).toEqual({ usuarios: [], enlaces: [], auditoria: 0 });
    }, 120_000);
});
