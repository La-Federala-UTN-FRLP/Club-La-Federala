// Contrato de datos de usuario.service con Prisma mockeado: qué se selecciona, qué se escribe y qué se
// audita. La matriz de permisos está en tests/unit/security/usuarios.privilegios.authz.test.ts; las
// reglas que dependen de la base y la concurrencia, en tests/integration/usuarios.*.int.test.ts.
import { getAllUsers, getUsuarioById, createUser, updateUser, desactivarUsuario, reactivarUsuario } from '../../../src/services/usuario.service';
import prismaReal from '../../../src/config/prisma';
import { hashPassword } from '../../../src/services/password.service';

jest.mock('../../../src/config/prisma', () => {
    const cliente: any = {
        user: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), count: jest.fn() },
        auditoriaUsuario: { create: jest.fn() },
        sesion: { updateMany: jest.fn() },
        $executeRaw: jest.fn(),
        $queryRaw: jest.fn(),
    };
    cliente.$transaction = jest.fn((fn: (tx: unknown) => unknown) => fn(cliente));
    return { __esModule: true, default: cliente };
});

jest.mock('../../../src/services/password.service', () => ({ hashPassword: jest.fn() }));

const prisma = prismaReal as unknown as {
    user: Record<'findMany' | 'findUnique' | 'create' | 'update' | 'count', jest.Mock>;
    auditoriaUsuario: { create: jest.Mock };
    sesion: { updateMany: jest.Mock };
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
};

const ADMIN = { id: 1 };
const OBJETIVO = {
    id: 7, role: 'TECNICO', email: 'tecnico@test.com', estado: 'ACTIVO',
    activadoAt: new Date('2026-01-01') as Date | null, inmobiliariaId: null as number | null,
};
let objetivo: typeof OBJETIVO;

beforeEach(() => {
    objetivo = { ...OBJETIVO };
    (hashPassword as jest.Mock).mockResolvedValue('hashed_password');
    // Dos sesiones abiertas por cuenta.
    prisma.sesion.updateMany.mockResolvedValue({ count: 2 });
    prisma.user.findUnique.mockImplementation(async ({ where }: { where: { id?: number; email?: string } }) => {
        if (where.id === ADMIN.id) return { role: 'ADMINISTRADOR', estado: 'ACTIVO' };
        return where.id === OBJETIVO.id ? objetivo : null;
    });
    prisma.user.create.mockImplementation(async ({ data }: { data: object }) => ({ id: 10, ...data }));
    prisma.user.update.mockImplementation(async ({ where }: { where: { id: number } }) => ({ id: where.id }));
    prisma.$queryRaw.mockResolvedValue([{ estadoOperativo: 'OPERATIVO' }]);
});

const updateData = () => prisma.user.update.mock.calls[0][0].data;
// Qué sesiones se cerraron, por usuario.
const revocadas = () => prisma.sesion.updateMany.mock.calls.map(([{ where }]) => where);
const eventos = () => prisma.auditoriaUsuario.create.mock.calls.map(([{ data }]) => data);

describe('consultas', () => {
    // D5: sin paginación, el listado es completo. Antes un take: 10 fijo ocultaba usuarios.
    test('el listado no tiene tope y usa una selección explícita sin la contraseña', async () => {
        prisma.user.findMany.mockResolvedValue(Array.from({ length: 12 }, (_, i) => ({ id: i + 1 })));
        expect(await getAllUsers()).toHaveLength(12);
        const args = prisma.user.findMany.mock.calls[0][0];
        expect(args).not.toHaveProperty('take');
        expect(Object.keys(args.select).sort()).toEqual(['createdAt', 'email', 'estado', 'id', 'inmobiliaria', 'role', 'username']);
    });

    test('usuario inexistente → 404', async () => {
        await expect(getUsuarioById(999)).rejects.toMatchObject({ statusCode: 404, message: 'Usuario no encontrado' });
    });
});

describe('createUser', () => {
    const alta = { username: '  nuevo  ', email: ' Nuevo@Test.com ', password: 'password123', rol: 'GESTOR' as const };

    test('con contraseña nace ACTIVO, normalizado, y registra la creación sin datos sensibles', async () => {
        await createUser(alta, ADMIN);
        expect(hashPassword).toHaveBeenCalledWith('password123');
        const { data, select } = prisma.user.create.mock.calls[0][0];
        expect(data).toEqual({
            username: 'nuevo', email: 'nuevo@test.com', role: 'GESTOR', inmobiliariaId: null,
            password: 'hashed_password', estado: 'ACTIVO', activadoAt: expect.any(Date),
        });
        expect(select).not.toHaveProperty('password');
        expect(eventos()).toEqual([
            { actorId: 1, targetUserId: 10, accion: 'CREACION', detalles: { rol: 'GESTOR', estado: 'ACTIVO', inmobiliariaId: null } },
        ]);
    });

    test('sin contraseña nace PENDIENTE_ACTIVACION, sin hash ni fecha de activación', async () => {
        await createUser({ ...alta, password: undefined }, ADMIN);
        expect(hashPassword).not.toHaveBeenCalled();
        expect(prisma.user.create.mock.calls[0][0].data).toMatchObject({ password: null, estado: 'PENDIENTE_ACTIVACION', activadoAt: null });
    });

    test('email ya registrado → 409 sin escrituras', async () => {
        prisma.user.findUnique.mockImplementation(async ({ where }: { where: { id?: number } }) =>
            (where.id === ADMIN.id ? { role: 'ADMINISTRADOR', estado: 'ACTIVO' } : { id: 3 }));
        await expect(createUser(alta, ADMIN)).rejects.toMatchObject({ statusCode: 409, message: 'Email ya registrado' });
        expect(prisma.user.create).not.toHaveBeenCalled();
        expect(eventos()).toEqual([]);
    });

    test('toma el lock de administración antes de leer nada', async () => {
        await createUser(alta, ADMIN);
        expect(prisma.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(prisma.user.findUnique.mock.invocationCallOrder[0]);
    });
});

describe('updateUser', () => {
    test('usuario inexistente → 404', async () => {
        await expect(updateUser(999, { username: 'x' }, ADMIN)).rejects.toMatchObject({ statusCode: 404 });
    });

    test('propiedades fuera del contrato (id, role, estado, activadoAt, relaciones) no llegan a Prisma', async () => {
        await updateUser(7, {
            username: 'nuevo', id: 99, role: 'ADMINISTRADOR', estado: 'INACTIVO', activadoAt: null,
            createdAt: new Date('2020-01-01'), uplodedFiles: { deleteMany: {} }, persona: { disconnect: true },
        } as any, ADMIN);
        expect(updateData()).toEqual({ username: 'nuevo', role: 'TECNICO', email: 'tecnico@test.com', inmobiliariaId: null });
        expect(eventos()).toEqual([]);
        // Cambiar solo el nombre visible no cierra sesiones.
        expect(revocadas()).toEqual([]);
    });

    test('normaliza username y email', async () => {
        await updateUser(7, { username: '  juan  ', email: '  Usuario@Mail.COM ' }, ADMIN);
        expect(updateData()).toMatchObject({ username: 'juan', email: 'usuario@mail.com' });
        expect(eventos()).toEqual([
            expect.objectContaining({ accion: 'CAMBIO_EMAIL', detalles: { anterior: 'tecnico@test.com', nuevo: 'usuario@mail.com' } }),
            expect.objectContaining({ accion: 'REVOCACION_SESIONES', detalles: { motivos: ['CAMBIO_EMAIL'], sesiones: 2 } }),
        ]);
        expect(revocadas()).toEqual([{ userId: 7, revokedAt: null }]);
    });

    test('hashea la password exacta, sin trim, y audita el cambio sin ningún dato de ella', async () => {
        await updateUser(7, { password: '  clave segura  ' }, ADMIN);
        // Comparación booleana para no volcar la password en el mensaje de fallo.
        expect((hashPassword as jest.Mock).mock.calls[0][0] === '  clave segura  ').toBe(true);
        expect(updateData().password).toBe('hashed_password');
        expect(eventos()).toEqual([
            { actorId: 1, targetUserId: 7, accion: 'CAMBIO_PASSWORD' },
            { actorId: 1, targetUserId: 7, accion: 'REVOCACION_SESIONES', detalles: { motivos: ['CAMBIO_PASSWORD'], sesiones: 2 } },
        ]);
    });

    test('una cuenta nunca activada no recibe contraseña por esta vía → 409', async () => {
        objetivo = { ...OBJETIVO, estado: 'PENDIENTE_ACTIVACION', activadoAt: null };
        await expect(updateUser(7, { password: 'password123' }, ADMIN)).rejects.toMatchObject({ statusCode: 409 });
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    test('TECNICO → INMOBILIARIA registra rol e inmobiliaria por separado', async () => {
        await updateUser(7, { rol: 'INMOBILIARIA', inmobiliariaId: 4 }, ADMIN);
        expect(eventos().map((e) => [e.accion, e.detalles])).toEqual([
            ['CAMBIO_ROL', { anterior: 'TECNICO', nuevo: 'INMOBILIARIA' }],
            ['CAMBIO_INMOBILIARIA', { anterior: null, nuevo: 4 }],
            ['REVOCACION_SESIONES', { motivos: ['CAMBIO_ROL', 'CAMBIO_INMOBILIARIA'], sesiones: 2 }],
        ]);
    });
});

test('desactivar una cuenta inactiva o reactivar una activa → 409 sin evento', async () => {
    await expect(reactivarUsuario(7, ADMIN)).rejects.toMatchObject({ statusCode: 409 });
    objetivo = { ...OBJETIVO, estado: 'INACTIVO' };
    await expect(desactivarUsuario(7, ADMIN)).rejects.toMatchObject({ statusCode: 409 });
    expect(eventos()).toEqual([]);
});

test('desactivar cierra las sesiones; sin sesiones abiertas no registra la revocación; reactivar no las toca', async () => {
    await desactivarUsuario(7, ADMIN);
    expect(eventos().map((e) => e.accion)).toEqual(['DESACTIVACION', 'REVOCACION_SESIONES']);

    prisma.auditoriaUsuario.create.mockClear();
    prisma.sesion.updateMany.mockClear().mockResolvedValue({ count: 0 });
    await desactivarUsuario(7, ADMIN);
    expect(eventos().map((e) => e.accion)).toEqual(['DESACTIVACION']);
    expect(revocadas()).toEqual([{ userId: 7, revokedAt: null }]);

    prisma.sesion.updateMany.mockClear();
    objetivo = { ...OBJETIVO, estado: 'INACTIVO' };
    await reactivarUsuario(7, ADMIN);
    expect(revocadas()).toEqual([]);
});
