// Carreras de la administración de cuentas (D4.1, AI-070). PostgreSQL real y services reales, sin
// sleeps: una transacción retiene el lock de administración, las operaciones quedan esperando
// (esperarBloqueados) y al liberarlo compiten. El invariante debe valer gane quien gane.
import { bloquearAdministracionUsuarios } from '../../src/services/usuarioLock';
import { createUser, desactivarUsuario, emitirEnlace, updateUser } from '../../src/services/usuario.service';
import { eliminarInmobiliaria } from '../../src/services/inmobiliaria.service';
import { crearInmobiliaria, crearUsuario, esperarBloqueados, prisma, resetDb, resultado, retenerLock } from './support/db';

beforeEach(() => resetDb());
afterAll(() => prisma.$disconnect());

const operativos = () => prisma.user.count({ where: { role: 'ADMINISTRADOR', estado: 'ACTIVO' } });
const estadoDe = (id: number) => prisma.user.findUniqueOrThrow({ where: { id } });
const eventos = () => prisma.auditoriaUsuario.count();

/** Deja las operaciones esperando el mismo lock y las suelta juntas. */
async function competir<T>(...operaciones: Array<() => Promise<T>>) {
    const lock = retenerLock((tx) => bloquearAdministracionUsuarios(tx as never));
    await lock.tomado;
    const enCurso = operaciones.map((op) => resultado(op()));
    await esperarBloqueados(operaciones.length);
    lock.liberar();
    await lock.terminado;
    return Promise.all(enCurso);
}

const codigos = (rs: Array<{ ok: boolean; error?: any }>) => rs.filter((r) => !r.ok).map((r) => r.error.statusCode);

describe('último administrador operativo', () => {
    test('dos administradores que se desactivan entre sí: solo uno lo logra', async () => {
        const [a, b] = [await crearUsuario('ADMINISTRADOR'), await crearUsuario('ADMINISTRADOR')];
        const rs = await competir(() => desactivarUsuario(b.id, a), () => desactivarUsuario(a.id, b));

        // El que pierde ya no es un administrador activo cuando le toca el turno.
        expect(codigos(rs)).toEqual([403]);
        expect(await operativos()).toBe(1);
        expect(await eventos()).toBe(1);
    });

    test('cada administrador se da de baja a sí mismo: el segundo es el último y se rechaza', async () => {
        const [a, b] = [await crearUsuario('ADMINISTRADOR'), await crearUsuario('ADMINISTRADOR')];
        const rs = await competir(() => desactivarUsuario(a.id, a), () => desactivarUsuario(b.id, b));
        expect(codigos(rs)).toEqual([409]);
        expect(await operativos()).toBe(1);
        expect(await eventos()).toBe(1);
    });

    test('degradar a uno y desactivar a otro a la vez: queda uno operativo', async () => {
        const [a, b] = [await crearUsuario('ADMINISTRADOR'), await crearUsuario('ADMINISTRADOR')];
        const rs = await competir(() => updateUser(a.id, { rol: 'GESTOR' }, a), () => desactivarUsuario(b.id, b));
        expect(codigos(rs)).toEqual([409]);
        expect(await operativos()).toBe(1);
        expect(await eventos()).toBe(1);
    });

    test('con un tercer administrador, las dos operaciones se confirman', async () => {
        const [a, b] = [await crearUsuario('ADMINISTRADOR'), await crearUsuario('ADMINISTRADOR'), await crearUsuario('ADMINISTRADOR')];
        const rs = await competir(() => updateUser(a.id, { rol: 'GESTOR' }, a), () => desactivarUsuario(b.id, b));
        expect(codigos(rs)).toEqual([]);
        expect(await operativos()).toBe(1);
    });
});

describe('cambio de privilegios durante la operación de un gestor', () => {
    // El cambio se confirma mientras la operación del gestor ya está en curso y esperando el lock.
    async function mientrasEspera(cambio: (tx: typeof prisma) => Promise<unknown>, operacion: () => Promise<unknown>) {
        const lock = retenerLock((tx) => bloquearAdministracionUsuarios(tx as never), cambio);
        await lock.tomado;
        const enCurso = resultado(operacion());
        await esperarBloqueados(1);
        lock.liberar();
        await lock.terminado;
        return enCurso;
    }

    test.each([
        ['editar', (id: number, actor: { id: number }) => updateUser(id, { email: 'tomada@federala.test' }, actor)],
        ['desactivar', (id: number, actor: { id: number }) => desactivarUsuario(id, actor)],
        ['emitir un enlace para', (id: number, actor: { id: number }) => emitirEnlace(id, 'RECUPERACION', actor)],
    ])('%s una cuenta que pasa a ser administradora se rechaza', async (_nombre, operacion) => {
        await crearUsuario('ADMINISTRADOR');
        const gestor = await crearUsuario('GESTOR');
        const tecnico = await crearUsuario('TECNICO');
        const r = await mientrasEspera(
            (tx) => tx.user.update({ where: { id: tecnico.id }, data: { role: 'ADMINISTRADOR' } }),
            () => operacion(tecnico.id, gestor),
        );
        expect(r).toMatchObject({ ok: false, error: { statusCode: 403 } });
        expect(await estadoDe(tecnico.id)).toEqual({ ...tecnico, role: 'ADMINISTRADOR' });
        expect(await eventos()).toBe(0);
    });

    test('un administrador degradado a gestor no conserva sus privilegios en la operación en curso', async () => {
        await crearUsuario('ADMINISTRADOR');
        const actor = await crearUsuario('ADMINISTRADOR');
        const r = await mientrasEspera(
            (tx) => tx.user.update({ where: { id: actor.id }, data: { role: 'GESTOR' } }),
            () => createUser({ username: 'x', email: 'x@federala.test', rol: 'ADMINISTRADOR' }, actor),
        );
        expect(r).toMatchObject({ ok: false, error: { statusCode: 403 } });
        expect(await prisma.user.count()).toBe(2);
    });
});

describe('vincular una cuenta mientras se da de baja la inmobiliaria', () => {
    test('la baja confirma primero: la vinculación espera y se rechaza', async () => {
        const admin = await crearUsuario('ADMINISTRADOR');
        const tecnico = await crearUsuario('TECNICO');
        const inmo = await crearInmobiliaria();
        const baja = retenerLock((tx) => tx.inmobiliaria.update({ where: { id: inmo.id }, data: { estadoOperativo: 'ELIMINADO', fechaBaja: new Date() } }));
        await baja.tomado;
        const vinculacion = resultado(updateUser(tecnico.id, { rol: 'INMOBILIARIA', inmobiliariaId: inmo.id }, admin));
        await esperarBloqueados(1);
        baja.liberar();
        await baja.terminado;

        expect(await vinculacion).toMatchObject({ ok: false, error: { statusCode: 409 } });
        expect(await estadoDe(tecnico.id)).toEqual(tecnico);
        expect(await eventos()).toBe(0);
    });

    test('la vinculación llega primero: la baja espera, se confirma y conserva la asociación', async () => {
        const admin = await crearUsuario('ADMINISTRADOR');
        const tecnico = await crearUsuario('TECNICO');
        const inmo = await crearInmobiliaria();
        // Retener la fila del usuario detiene la vinculación después de que tomó la inmobiliaria.
        const fila = retenerLock((tx) => tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${tecnico.id} FOR UPDATE`);
        await fila.tomado;
        const vinculacion = resultado(updateUser(tecnico.id, { rol: 'INMOBILIARIA', inmobiliariaId: inmo.id }, admin));
        await esperarBloqueados(1);
        const baja = resultado(eliminarInmobiliaria(inmo.id, admin));
        await esperarBloqueados(2);
        fila.liberar();
        await fila.terminado;

        expect((await vinculacion).ok).toBe(true);
        expect((await baja).ok).toBe(true);
        expect(await estadoDe(tecnico.id)).toMatchObject({ role: 'INMOBILIARIA', inmobiliariaId: inmo.id, estado: 'ACTIVO' });
        expect((await prisma.inmobiliaria.findUniqueOrThrow({ where: { id: inmo.id } })).estadoOperativo).toBe('ELIMINADO');
    });
});
