import {
    createVenta,
    getAllVentas,
    getVentaById,
    getVentasByInmobiliaria,
    eliminarVenta,
    reactivarVenta,
    updateVenta,
} from '../../../src/services/venta.service';
import prisma from '../../../src/config/prisma';
import { Prisma } from '../../../src/generated/prisma';
import type { PostVentaRequest } from '../../../src/types/interfacesCCLF';
import { cerrarPromocionesActivasDelLote, liberarLoteDeVentaCancelada } from '../../../src/services/promocion.service';

// Cierre de promociones del lote (#393, R-03.3/R-03.4): su lógica (lock, restauración del precio)
// se prueba contra PostgreSQL en tests/integration/promociones.cierre.int.test.ts.
jest.mock('../../../src/services/promocion.service', () => ({
    cerrarPromocionesActivasDelLote: jest.fn(async () => 0),
    liberarLoteDeVentaCancelada: jest.fn(async () => true),
}));
const cerrarPromociones = cerrarPromocionesActivasDelLote as jest.Mock;
const liberarLoteVenta = liberarLoteDeVentaCancelada as jest.Mock;

const mockTx = {
    venta: { create: jest.fn(), update: jest.fn() },
    lote: { update: jest.fn(), updateMany: jest.fn() },
    prioridad: { updateMany: jest.fn() },
    // createVenta consume la reserva con una escritura condicionada (#394) y revisa contraofertas (R-04)
    reserva: { update: jest.fn(), updateMany: jest.fn(), count: jest.fn() },
    // Cambios de estado y de monto: lote (en la cancelación) y venta bloqueados (SELECT … FOR NO KEY UPDATE).
    $queryRaw: jest.fn(),
    // #399: el cambio de monto consulta el plan vigente con la venta bloqueada.
    planPago: { findFirst: jest.fn() },
};

beforeEach(() => {
    // createVenta: por defecto el lote sigue en el estado validado al marcarlo VENDIDO (bug QA 23)
    mockTx.lote.updateMany.mockResolvedValue({ count: 1 });
    // y la reserva sigue en el estado validado al consumirla
    mockTx.reserva.updateMany.mockResolvedValue({ count: 1 });
    // Lote bloqueado al abrir la transacción, sin reserva en contraoferta (R-04)
    mockTx.$queryRaw.mockResolvedValue([{ estado: 'DISPONIBLE', precio: null }]);
    mockTx.reserva.count.mockResolvedValue(0);
});

jest.mock('../../../src/config/prisma', () => ({
    venta: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
    },
    lote: {
        findUnique: jest.fn(),
        update: jest.fn(),
    },
    persona: {
        findUnique: jest.fn(),
    },
    // D1: createVenta/updateVenta leen el estado de la inmobiliaria asignada
    inmobiliaria: {
        findUnique: jest.fn(),
    },
    reserva: {
        findMany: jest.fn(),
        update: jest.fn(),
    },
    prioridad: {
        findFirst: jest.fn(),
        update: jest.fn(),
    },
    $transaction: jest.fn(async (callback: any) => callback(mockTx)),
}));

afterEach(() => {
    jest.clearAllMocks();
});

type VentaActor = { role: string; inmobiliariaId?: number | null };

function buildUser(
    role: string,
    inmobiliariaId: number | null | undefined = undefined,
): VentaActor {
    return { role, inmobiliariaId };
}

async function expectStatus(
    fn: () => Promise<unknown>,
    status: number,
    key: 'status' | 'statusCode' = 'statusCode',
) {
    let thrown: unknown;
    try {
        await fn();
    } catch (error) {
        thrown = error;
    }
    expect(thrown).toBeDefined();
    expect(thrown).toEqual(expect.objectContaining({ [key]: status }));
}

function buildVentaRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 1,
        inmobiliariaId: 5,
        estadoOperativo: 'OPERATIVO',
        estado: 'CANCELADA',
        estadoCobro: 'PENDIENTE',
        fechaEscrituraReal: null,
        fechaCancelacion: new Date('2026-01-01'),
        motivoCancelacion: 'motivo test',
        ...overrides,
    };
}

function baseVentaRequest(overrides: Partial<PostVentaRequest> = {}): PostVentaRequest {
    return {
        id: 1,
        loteId: 10,
        lote: { id: 10 } as any,
        fechaVenta: '2026-01-15T10:00:00.000Z',
        monto: 80000,
        tipoPago: 'CONTADO',
        compradorId: 100,
        numero: 'CCLF-2026-01',
        ...overrides,
    };
}

function setupBaseMocks(loteOverrides: any = {}) {
    (prisma.lote.findUnique as jest.Mock).mockResolvedValue({
        id: 10, estado: 'DISPONIBLE', ...loteOverrides,
    });
    (prisma.persona.findUnique as jest.Mock).mockResolvedValue({ id: 100 });
    (prisma.reserva.findMany as jest.Mock).mockResolvedValue([]);
    mockTx.prioridad.updateMany.mockResolvedValue({ count: 0 });
    mockTx.venta.create.mockResolvedValue({
        id: 1, loteId: 10, compradorId: 100, monto: 80000,
    });
}

describe('getAllVentas', () => {
    const findManyArgs = () => (prisma.venta.findMany as jest.Mock).mock.calls[0][0];

    beforeEach(() => {
        (prisma.venta.findMany as jest.Mock).mockResolvedValue([]);
    });

    test('sin filtros usa estadoOperativo OPERATIVO por default', async () => {
        await getAllVentas(undefined, buildUser('ADMINISTRADOR'));
        expect(findManyArgs().where).toEqual({ estadoOperativo: 'OPERATIVO' });
    });

    test('respeta estadoOperativo explícito', async () => {
        await getAllVentas({ estadoOperativo: 'ELIMINADO' }, buildUser('GESTOR'));
        expect(findManyArgs().where).toEqual({ estadoOperativo: 'ELIMINADO' });
    });

    test('loteId se aplica como número en el where', async () => {
        await getAllVentas({ loteId: 25, estadoOperativo: 'OPERATIVO' }, buildUser('ADMINISTRADOR'));
        expect(findManyArgs().where).toEqual({ estadoOperativo: 'OPERATIVO', loteId: 25 });
        expect(typeof findManyArgs().where.loteId).toBe('number');
    });

    test('loteId + estado', async () => {
        await getAllVentas({ loteId: 25, estado: 'INICIADA' }, buildUser('GESTOR'));
        expect(findManyArgs().where).toEqual({
            estadoOperativo: 'OPERATIVO',
            loteId: 25,
            estado: 'INICIADA',
        });
    });

    test('mantiene orderBy id asc y devuelve el array tal cual', async () => {
        const rows = [{ id: 1, loteId: 25 }, { id: 2, loteId: 25 }];
        (prisma.venta.findMany as jest.Mock).mockResolvedValue(rows);
        const result = await getAllVentas({ loteId: 25 }, buildUser('ADMINISTRADOR'));
        expect(findManyArgs().orderBy).toEqual({ id: 'asc' });
        expect(findManyArgs().include).toEqual(expect.objectContaining({
            comprador: true,
            compradores: true,
            inmobiliaria: true,
        }));
        expect(result).toBe(rows);
    });
});

describe('getVentasByInmobiliaria', () => {
    test('INMOBILIARIA cross-tenant: rechaza 403 sin findMany (regression RED)', async () => {
        (prisma.venta.findMany as jest.Mock).mockResolvedValue([{ id: 99, inmobiliariaId: 9 }]);

        await expectStatus(
            () => getVentasByInmobiliaria(9, {}, buildUser('INMOBILIARIA', 5)),
            403,
        );
        expect(prisma.venta.findMany).not.toHaveBeenCalled();
    });

    test('INMOBILIARIA sin inmobiliariaId: rechaza 403 sin findMany (regression RED)', async () => {
        (prisma.venta.findMany as jest.Mock).mockResolvedValue([{ id: 1, inmobiliariaId: 5 }]);

        await expectStatus(
            () => getVentasByInmobiliaria(5, {}, buildUser('INMOBILIARIA', undefined)),
            403,
        );
        expect(prisma.venta.findMany).not.toHaveBeenCalled();
    });

    test('sin actor (user undefined): rechaza 403 sin findMany (regression RED)', async () => {
        (prisma.venta.findMany as jest.Mock).mockResolvedValue([{ id: 1, inmobiliariaId: 5 }]);

        await expectStatus(
            () => getVentasByInmobiliaria(5, {}, undefined),
            403,
        );
        expect(prisma.venta.findMany).not.toHaveBeenCalled();
    });

    test('INMOBILIARIA propia: consulta inmobiliariaId del path', async () => {
        const rows = [{ id: 10, inmobiliariaId: 5 }];
        (prisma.venta.findMany as jest.Mock).mockResolvedValue(rows);

        const result = await getVentasByInmobiliaria(5, {}, buildUser('INMOBILIARIA', 5));

        expect(result).toEqual(rows);
        expect(prisma.venta.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { inmobiliariaId: 5, estadoOperativo: 'OPERATIVO' },
            }),
        );
    });

    test.each(['ADMINISTRADOR', 'GESTOR'] as const)(
        '%s puede listar cualquier inmobiliaria sin filtro de tenant',
        async (role) => {
            const rows = [{ id: 20, inmobiliariaId: 9 }];
            (prisma.venta.findMany as jest.Mock).mockResolvedValue(rows);

            const result = await getVentasByInmobiliaria(9, {}, buildUser(role));

            expect(result).toEqual(rows);
            expect(prisma.venta.findMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: { inmobiliariaId: 9, estadoOperativo: 'OPERATIVO' },
                }),
            );
        },
    );

    test('listado vacío autorizado: 404 mantiene contrato', async () => {
        (prisma.venta.findMany as jest.Mock).mockResolvedValue([]);

        await expectStatus(
            () => getVentasByInmobiliaria(5, {}, buildUser('INMOBILIARIA', 5)),
            404,
        );
        expect(prisma.venta.findMany).toHaveBeenCalled();
    });
});

describe('eliminarVenta', () => {
    test('INMOBILIARIA propia eliminable: soft delete permitido', async () => {
        const venta = buildVentaRow({ inmobiliariaId: 5 });
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(venta);
        (prisma.venta.update as jest.Mock).mockResolvedValue({
            ...venta,
            estadoOperativo: 'ELIMINADO',
        });

        await eliminarVenta(1, buildUser('INMOBILIARIA', 5));

        expect(prisma.venta.update).toHaveBeenCalledTimes(1);
        expect(prisma.venta.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: 1 },
                data: expect.objectContaining({ estadoOperativo: 'ELIMINADO' }),
            }),
        );
    });

    test('INMOBILIARIA ajena: 403 sin update', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(
            buildVentaRow({ inmobiliariaId: 9 }),
        );

        await expectStatus(
            () => eliminarVenta(1, buildUser('INMOBILIARIA', 5)),
            403,
        );
        expect(prisma.venta.update).not.toHaveBeenCalled();
    });

    test('venta Federala (inmobiliariaId null) vs INMO: 403 sin update', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(
            buildVentaRow({ inmobiliariaId: null }),
        );

        await expectStatus(
            () => eliminarVenta(1, buildUser('INMOBILIARIA', 5)),
            403,
        );
        expect(prisma.venta.update).not.toHaveBeenCalled();
    });

    test('INMOBILIARIA sin inmobiliariaId: 403 sin update (regression RED)', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(
            buildVentaRow({ inmobiliariaId: 9 }),
        );
        (prisma.venta.update as jest.Mock).mockResolvedValue({});

        await expectStatus(
            () => eliminarVenta(1, buildUser('INMOBILIARIA', undefined)),
            403,
        );
        expect(prisma.venta.update).not.toHaveBeenCalled();
    });

    test('sin actor (user undefined): 403 sin update (regression RED)', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(
            buildVentaRow({ inmobiliariaId: 9 }),
        );
        (prisma.venta.update as jest.Mock).mockResolvedValue({});

        await expectStatus(
            () => eliminarVenta(1, undefined),
            403,
        );
        expect(prisma.venta.update).not.toHaveBeenCalled();
    });

    test('ADMINISTRADOR no restringido por tenant', async () => {
        const venta = buildVentaRow({ inmobiliariaId: 9 });
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(venta);
        (prisma.venta.update as jest.Mock).mockResolvedValue({
            ...venta,
            estadoOperativo: 'ELIMINADO',
        });

        await eliminarVenta(1, buildUser('ADMINISTRADOR'));

        expect(prisma.venta.update).toHaveBeenCalledTimes(1);
    });
});

describe('reactivarVenta', () => {
    test('INMOBILIARIA propia: reactiva a OPERATIVO', async () => {
        const venta = buildVentaRow({
            inmobiliariaId: 5,
            estadoOperativo: 'ELIMINADO',
        });
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(venta);
        (prisma.venta.update as jest.Mock).mockResolvedValue({
            ...venta,
            estadoOperativo: 'OPERATIVO',
        });

        await reactivarVenta(1, buildUser('INMOBILIARIA', 5));

        expect(prisma.venta.update).toHaveBeenCalledTimes(1);
        expect(prisma.venta.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: 1 },
                data: { estadoOperativo: 'OPERATIVO' },
            }),
        );
    });

    test('INMOBILIARIA ajena: 403 sin update', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(
            buildVentaRow({ inmobiliariaId: 9, estadoOperativo: 'ELIMINADO' }),
        );

        await expectStatus(
            () => reactivarVenta(1, buildUser('INMOBILIARIA', 5)),
            403,
        );
        expect(prisma.venta.update).not.toHaveBeenCalled();
    });

    test('venta Federala vs INMO: 403 sin update', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(
            buildVentaRow({ inmobiliariaId: null, estadoOperativo: 'ELIMINADO' }),
        );

        await expectStatus(
            () => reactivarVenta(1, buildUser('INMOBILIARIA', 5)),
            403,
        );
        expect(prisma.venta.update).not.toHaveBeenCalled();
    });

    test('INMOBILIARIA sin inmobiliariaId: 403 sin update (regression RED)', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(
            buildVentaRow({ inmobiliariaId: 9, estadoOperativo: 'ELIMINADO' }),
        );
        (prisma.venta.update as jest.Mock).mockResolvedValue({});

        await expectStatus(
            () => reactivarVenta(1, buildUser('INMOBILIARIA', undefined)),
            403,
        );
        expect(prisma.venta.update).not.toHaveBeenCalled();
    });

    test('sin actor (user undefined): 403 sin update (regression RED)', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(
            buildVentaRow({ inmobiliariaId: 9, estadoOperativo: 'ELIMINADO' }),
        );
        (prisma.venta.update as jest.Mock).mockResolvedValue({});

        await expectStatus(
            () => reactivarVenta(1, undefined),
            403,
        );
        expect(prisma.venta.update).not.toHaveBeenCalled();
    });
});

describe('getVentaById', () => {
    test('debe retornar una venta existente', async () => {
        const mockVenta = { id: 1, loteId: 10, monto: 50000 };
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(mockVenta);

        const result = await getVentaById(1);
        expect(result).toEqual(mockVenta);
    });

    test('debe lanzar error 404 si la venta no existe', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(null);

        await expect(getVentaById(999)).rejects.toThrow('Venta no encontrada');
        await expect(getVentaById(999)).rejects.toHaveProperty('statusCode', 404);
    });
});

describe('createVenta', () => {
    test('crea venta en lote DISPONIBLE sin reserva', async () => {
        setupBaseMocks();
        const req = baseVentaRequest();

        const result = await createVenta(req);

        expect(result).toBeDefined();
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(mockTx.venta.create).toHaveBeenCalledTimes(1);
        expect(mockTx.lote.updateMany).toHaveBeenCalledWith({
            where: { id: 10, estado: 'DISPONIBLE' },
            data: { estado: 'VENDIDO' },
        });
        expect(mockTx.lote.update).not.toHaveBeenCalled();
        expect(mockTx.reserva.updateMany).not.toHaveBeenCalled();
    });

    test('R-03.3: consume las promociones activas del lote en la misma transacción, después de marcarlo VENDIDO', async () => {
        setupBaseMocks({ estado: 'EN_PROMOCION' });

        await createVenta(baseVentaRequest());

        expect(cerrarPromociones).toHaveBeenCalledWith(mockTx, 10);
        const orden = (fn: jest.Mock) => fn.mock.invocationCallOrder[0];
        expect(orden(mockTx.lote.updateMany)).toBeLessThan(orden(cerrarPromociones));
        expect(orden(cerrarPromociones)).toBeLessThan(orden(mockTx.venta.create));
        // El monto de la venta es el informado: el cierre no lo recalcula.
        expect(mockTx.venta.create.mock.calls[0][0].data.monto).toBe(baseVentaRequest().monto);
    });

    test('si el lote ya no está en el estado leído (409), no consume la promoción', async () => {
        setupBaseMocks({ estado: 'EN_PROMOCION' });
        mockTx.lote.updateMany.mockResolvedValue({ count: 0 });

        await expectStatus(() => createVenta(baseVentaRequest()), 409);
        expect(cerrarPromociones).not.toHaveBeenCalled();
    });

    test('bug QA 23: el lote se marca VENDIDO, condicionado al estado leído, antes de crear la venta', async () => {
        setupBaseMocks({ estado: 'RESERVADO' });
        (prisma.reserva.findMany as jest.Mock).mockResolvedValue([
            { id: 50, loteId: 10, estado: 'ACTIVA', estadoOperativo: 'OPERATIVO', ventaId: null, inmobiliariaId: null, clienteId: 100, ofertaInicial: 80000, ofertaActual: 80000, moneda: 'USD' },
        ]);

        await createVenta(baseVentaRequest());

        expect(mockTx.lote.updateMany).toHaveBeenCalledWith({
            where: { id: 10, estado: 'RESERVADO' },
            data: { estado: 'VENDIDO' },
        });
        expect(mockTx.lote.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
            mockTx.venta.create.mock.invocationCallOrder[0],
        );
    });

    // Bug QA 23: ventas concurrentes sobre el mismo lote. Otra ya lo marcó VENDIDO, así que el UPDATE
    // condicionado de esta no afecta filas dentro de la transacción.
    test('bug QA 23: si el lote ya no está en el estado leído al vender → 409 sin crear venta ni tocar prioridad o reserva', async () => {
        setupBaseMocks({ estado: 'RESERVADO' });
        (prisma.reserva.findMany as jest.Mock).mockResolvedValue([
            { id: 50, loteId: 10, estado: 'ACTIVA', estadoOperativo: 'OPERATIVO', ventaId: null, inmobiliariaId: null, clienteId: 100, ofertaInicial: 80000, ofertaActual: 80000, moneda: 'USD' },
        ]);
        mockTx.lote.updateMany.mockResolvedValue({ count: 0 });

        await expectStatus(() => createVenta(baseVentaRequest()), 409);
        await expect(createVenta(baseVentaRequest())).rejects.toThrow(/ya no está disponible para vender/);
        expect(mockTx.venta.create).not.toHaveBeenCalled();
        expect(mockTx.prioridad.updateMany).not.toHaveBeenCalled();
        expect(mockTx.reserva.updateMany).not.toHaveBeenCalled();
    });

    test('error 404 si lote no existe', async () => {
        (prisma.lote.findUnique as jest.Mock).mockResolvedValue(null);
        await expect(createVenta(baseVentaRequest())).rejects.toThrow('Lote no encontrado');
    });

    test('error 400 si lote ya vendido', async () => {
        (prisma.lote.findUnique as jest.Mock).mockResolvedValue({ id: 10, estado: 'VENDIDO' });
        await expect(createVenta(baseVentaRequest())).rejects.toThrow('El lote ya está vendido');
    });

    test('error 404 si comprador no existe', async () => {
        setupBaseMocks();
        (prisma.persona.findUnique as jest.Mock).mockResolvedValue(null);
        await expect(createVenta(baseVentaRequest())).rejects.toThrow(/Comprador no encontrado/);
    });

    test('reserva ACTIVA → pasa a ACEPTADA y se asigna ventaId', async () => {
        setupBaseMocks({ estado: 'RESERVADO' });
        (prisma.reserva.findMany as jest.Mock).mockResolvedValue([
            { id: 50, loteId: 10, estado: 'ACTIVA', estadoOperativo: 'OPERATIVO', ventaId: null, inmobiliariaId: null, clienteId: 100, ofertaInicial: 80000, ofertaActual: 80000, moneda: 'USD' },
        ]);

        await createVenta(baseVentaRequest());

        // #394: consumo condicionado al estado validado, a que la reserva siga sin venta y al cliente
        // validado por VEN-06 (AI-063), y a la moneda y las ofertas validadas (AI-067).
        expect(mockTx.reserva.updateMany).toHaveBeenCalledWith({
            where: { id: 50, estado: 'ACTIVA', ventaId: null, clienteId: 100, moneda: 'USD', ofertaInicial: 80000, ofertaActual: 80000 },
            data: expect.objectContaining({ estado: 'ACEPTADA' }),
        });
        expect(mockTx.reserva.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ ventaId: 1 }) })
        );
    });

    test('reserva ACEPTADA → permanece ACEPTADA, ventaId seteado', async () => {
        setupBaseMocks({ estado: 'RESERVADO' });
        (prisma.reserva.findMany as jest.Mock).mockResolvedValue([
            { id: 51, loteId: 10, estado: 'ACEPTADA', estadoOperativo: 'OPERATIVO', ventaId: null, inmobiliariaId: null, clienteId: 100, ofertaInicial: 70000, ofertaActual: 80000, moneda: 'USD' },
        ]);

        await createVenta(baseVentaRequest());

        expect(mockTx.reserva.updateMany).toHaveBeenCalledWith({
            where: { id: 51, estado: 'ACEPTADA', ventaId: null, clienteId: 100, moneda: 'USD', ofertaInicial: 70000, ofertaActual: 80000 },
            data: { ventaId: 1 },
        });
    });

    test('R-04: con una reserva vigente en CONTRAOFERTA → 409 antes de escribir nada', async () => {
        setupBaseMocks({ estado: 'RESERVADO' });
        mockTx.reserva.count.mockResolvedValue(1);

        await expect(createVenta(baseVentaRequest())).rejects.toMatchObject({
            statusCode: 409,
            message: 'No se puede concretar la venta mientras el lote tenga una reserva en contraoferta. Resolvé la negociación antes de continuar.',
        });
        expect(mockTx.reserva.count).toHaveBeenCalledWith({
            where: { loteId: 10, estado: 'CONTRAOFERTA', ventaId: null },
        });
        expect(mockTx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(mockTx.reserva.count.mock.invocationCallOrder[0]);
        expect(mockTx.lote.updateMany).not.toHaveBeenCalled();
        expect(cerrarPromociones).not.toHaveBeenCalled();
        expect(mockTx.venta.create).not.toHaveBeenCalled();
        expect(mockTx.prioridad.updateMany).not.toHaveBeenCalled();
        expect(mockTx.reserva.updateMany).not.toHaveBeenCalled();
    });

    test('#394: si la reserva cambió antes de consumirla (contraoferta, expiración…) → 409 y la venta se revierte', async () => {
        setupBaseMocks({ estado: 'RESERVADO' });
        (prisma.reserva.findMany as jest.Mock).mockResolvedValue([
            { id: 52, loteId: 10, estado: 'ACTIVA', estadoOperativo: 'OPERATIVO', ventaId: null, inmobiliariaId: null, clienteId: 100, ofertaInicial: 80000, ofertaActual: 80000, moneda: 'USD' },
        ]);
        mockTx.reserva.updateMany.mockResolvedValue({ count: 0 });

        await expectStatus(() => createVenta(baseVentaRequest()), 409);
    });

    test('reserva con inmobiliaria no-Federala: venta con misma inmobiliaria OK', async () => {
        setupBaseMocks({ estado: 'RESERVADO' });
        (prisma.reserva.findMany as jest.Mock).mockResolvedValue([
            { id: 52, loteId: 10, estado: 'ACEPTADA', estadoOperativo: 'OPERATIVO', ventaId: null, inmobiliariaId: 7, clienteId: 100, ofertaInicial: 80000, ofertaActual: 80000, moneda: 'USD' },
        ]);

        await expect(createVenta(baseVentaRequest({ inmobiliariaId: 7 }))).resolves.toBeDefined();
    });

    test('reserva con inmobiliaria no-Federala: venta con distinta → error 400', async () => {
        setupBaseMocks({ estado: 'RESERVADO' });
        (prisma.reserva.findMany as jest.Mock).mockResolvedValue([
            { id: 53, loteId: 10, estado: 'ACEPTADA', estadoOperativo: 'OPERATIVO', ventaId: null, inmobiliariaId: 7, clienteId: 100, ofertaInicial: 80000, ofertaActual: 80000, moneda: 'USD' },
        ]);

        await expect(
            createVenta(baseVentaRequest({ inmobiliariaId: 99 }))
        ).rejects.toThrow(/inmobiliaria de la venta debe coincidir/);
    });

    test('reserva Federala (inmobiliariaId null): venta con cualquier inmobiliaria OK', async () => {
        setupBaseMocks({ estado: 'RESERVADO' });
        (prisma.reserva.findMany as jest.Mock).mockResolvedValue([
            { id: 54, loteId: 10, estado: 'ACEPTADA', estadoOperativo: 'OPERATIVO', ventaId: null, inmobiliariaId: null, clienteId: 100, ofertaInicial: 80000, ofertaActual: 80000, moneda: 'USD' },
        ]);

        await expect(createVenta(baseVentaRequest({ inmobiliariaId: 42 }))).resolves.toBeDefined();
    });

    test('reserva consumida (ventaId seteado) no es elegible', async () => {
        setupBaseMocks({ estado: 'DISPONIBLE' });
        (prisma.reserva.findMany as jest.Mock).mockResolvedValue([]);

        await expect(createVenta(baseVentaRequest())).resolves.toBeDefined();
        expect(mockTx.reserva.updateMany).not.toHaveBeenCalled();
    });

    test('múltiples reservas vigentes → error 409', async () => {
        setupBaseMocks({ estado: 'RESERVADO' });
        (prisma.reserva.findMany as jest.Mock).mockResolvedValue([
            { id: 60, loteId: 10, estado: 'ACTIVA', estadoOperativo: 'OPERATIVO', ventaId: null, inmobiliariaId: null, clienteId: 100, ofertaInicial: 80000, ofertaActual: 80000, moneda: 'USD' },
            { id: 61, loteId: 10, estado: 'ACEPTADA', estadoOperativo: 'OPERATIVO', ventaId: null, inmobiliariaId: null, clienteId: 101, ofertaInicial: 80000, ofertaActual: 80000, moneda: 'USD' },
        ]);

        await expect(createVenta(baseVentaRequest())).rejects.toThrow(/Conflicto.*reservas vigentes/);
    });

    test('VEN-06: cliente de la reserva fuera de los compradores → 400 sin abrir la transacción', async () => {
        setupBaseMocks({ estado: 'RESERVADO' });
        (prisma.reserva.findMany as jest.Mock).mockResolvedValue([
            { id: 55, loteId: 10, estado: 'ACEPTADA', estadoOperativo: 'OPERATIVO', ventaId: null, inmobiliariaId: null, clienteId: 999, ofertaInicial: 80000, ofertaActual: 80000, moneda: 'USD' },
        ]);

        await expectStatus(() => createVenta(baseVentaRequest()), 400);
        await expect(createVenta(baseVentaRequest())).rejects.toThrow(
            'La venta debe incluir entre sus compradores al cliente de la reserva vigente del lote (clienteId: 999)'
        );
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test('VEN-06: el cliente de la reserva como co-comprador (no principal) → se crea la venta', async () => {
        setupBaseMocks({ estado: 'RESERVADO' });
        (prisma.reserva.findMany as jest.Mock).mockResolvedValue([
            { id: 56, loteId: 10, estado: 'ACEPTADA', estadoOperativo: 'OPERATIVO', ventaId: null, inmobiliariaId: null, clienteId: 999, ofertaInicial: 80000, ofertaActual: 80000, moneda: 'USD' },
        ]);

        await expect(
            createVenta(baseVentaRequest({ compradorId: undefined, compradores: [{ personaId: 100 }, { personaId: 999 }] } as any))
        ).resolves.toBeDefined();
        expect(mockTx.reserva.updateMany).toHaveBeenCalledWith({ where: { id: 56, estado: 'ACEPTADA', ventaId: null, clienteId: 999, moneda: 'USD', ofertaInicial: 80000, ofertaActual: 80000 }, data: { ventaId: 1 } });
    });

    test('finaliza prioridad activa del lote dentro de la transacción (escritura condicionada a ACTIVA)', async () => {
        setupBaseMocks();
        mockTx.prioridad.updateMany.mockResolvedValue({ count: 1 });

        await createVenta(baseVentaRequest());

        // Condicionada: si otra transición ya cerró la prioridad (p. ej. la expiró), no se pisa.
        expect(mockTx.prioridad.updateMany).toHaveBeenCalledWith({
            where: { loteId: 10, estado: 'ACTIVA' },
            data: { estado: 'FINALIZADA' },
        });
    });
});

describe('updateVenta — allowlist de campos escribibles', () => {
    const ventaActual = {
        estado: 'INICIADA',
        estadoCobro: 'PENDIENTE',
        loteId: 10,
        estadoOperativo: 'OPERATIVO',
        fechaEscrituraReal: null,
        fechaCancelacion: null,
        motivoCancelacion: null,
    };

    beforeEach(() => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(ventaActual);
        (prisma.venta.update as jest.Mock).mockResolvedValue({ id: 1 });
    });

    test('campos internos o relaciones fuera del contrato no llegan a prisma.venta.update', async () => {
        await updateVenta(1, {
            tipoPago: 'CONTADO',
            id: 999,
            estadoOperativo: 'ELIMINADO',
            fechaBaja: new Date('2026-01-01'),
            estadoPrevio: 'INICIADA',
            updateAt: new Date('2026-01-01'),
            reservaId: 3,
            planPagos: { deleteMany: {} },
            pagosRegistrados: { deleteMany: {} },
            archivos: { deleteMany: {} },
            reservaConsumo: { disconnect: true },
        } as any);

        expect(prisma.venta.update).toHaveBeenCalledTimes(1);
        const { where, data } = (prisma.venta.update as jest.Mock).mock.calls[0][0];
        expect(where).toEqual({ id: 1 });
        expect(data).toEqual({ tipoPago: 'CONTADO' });
    });

    test('ESCRITURADO usa la fechaEscrituraReal persistida si el payload no la trae', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue({
            ...ventaActual,
            estado: 'CON_BOLETO',
            fechaEscrituraReal: new Date('2026-03-01'),
        });

        mockTx.$queryRaw.mockResolvedValue([{ estado: 'CON_BOLETO' }]);

        await updateVenta(1, { estado: 'ESCRITURADO' } as any);

        // #395: los cambios de estado se confirman con la venta bloqueada, dentro de una transacción.
        expect(mockTx.venta.update.mock.calls[0][0].data).toEqual({ estado: 'ESCRITURADO' });
        expect(prisma.venta.update).not.toHaveBeenCalled();
    });

    test('#395: si la venta cambió de estado con la transacción abierta, se revalida desde el estado vigente', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue({
            ...ventaActual,
            estado: 'CON_BOLETO',
            fechaEscrituraReal: new Date('2026-03-01'),
        });
        // Otra operación la canceló entre la lectura previa y el lock.
        mockTx.$queryRaw.mockResolvedValue([{ estado: 'CANCELADA' }]);

        await expectStatus(() => updateVenta(1, { estado: 'ESCRITURADO' } as any), 400, 'status');
        expect(mockTx.venta.update).not.toHaveBeenCalled();
    });

    test('#397: enviar loteId responde 400 sin escribir nada', async () => {
        await expectStatus(() => updateVenta(1, { loteId: 99 } as any), 400);
        expect(prisma.venta.update).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test('ESCRITURADO sin fecha en payload ni en DB: 400 sin update', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue({ ...ventaActual, estado: 'CON_BOLETO' });

        await expectStatus(() => updateVenta(1, { estado: 'ESCRITURADO' } as any), 400, 'status');
        expect(prisma.venta.update).not.toHaveBeenCalled();
    });

    test('CANCELADA reutiliza fechaCancelacion y motivoCancelacion persistidos (DB + payload parcial)', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue({
            ...ventaActual,
            estado: 'CON_BOLETO',
            fechaCancelacion: new Date('2026-03-01'),
            motivoCancelacion: 'Cliente desistió',
        });
        mockTx.$queryRaw.mockResolvedValue([{ estado: 'CON_BOLETO' }]);

        await updateVenta(1, { estado: 'CANCELADA' } as any);

        // Venta, lote y promoción heredada cambian en una sola transacción.
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(mockTx.venta.update.mock.calls[0][0].data).toEqual({ estado: 'CANCELADA' });
        expect(prisma.venta.update).not.toHaveBeenCalled();
        // La cancelación libera el lote (efecto existente del lifecycle) y, R-03.4, cierra una
        // promoción heredada sin reactivarla: ambos en liberarLoteDeVentaCancelada, con la venta bloqueada antes.
        expect(liberarLoteVenta).toHaveBeenCalledWith(mockTx, 10, 1);
        expect(mockTx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(liberarLoteVenta.mock.invocationCallOrder[0]);
    });

    test('reintentar la cancelación de una venta ya CANCELADA no vuelve a tocar el lote ni promociones', async () => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue({
            ...ventaActual,
            estado: 'CANCELADA',
            fechaCancelacion: new Date('2026-03-01'),
            motivoCancelacion: 'Cliente desistió',
        });
        mockTx.$queryRaw.mockResolvedValue([{ estado: 'CANCELADA' }]);

        await updateVenta(1, { estado: 'CANCELADA' } as any);

        expect(liberarLoteVenta).not.toHaveBeenCalled();
        expect(cerrarPromociones).not.toHaveBeenCalled();
    });

    test('dos cancelaciones simultáneas: la que lee la venta ya CANCELADA bajo el lock no repite efectos', async () => {
        // La lectura previa (sin lock) la vio CON_BOLETO; bajo el lock, la otra cancelación ya confirmó.
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue({
            ...ventaActual,
            estado: 'CON_BOLETO',
            fechaCancelacion: new Date('2026-03-01'),
            motivoCancelacion: 'Cliente desistió',
        });
        mockTx.$queryRaw.mockResolvedValue([{ estado: 'CANCELADA' }]);

        await updateVenta(1, { estado: 'CANCELADA' } as any);

        expect(liberarLoteVenta).not.toHaveBeenCalled();
    });

    test('CANCELADA sin motivo en payload ni en DB: 400 sin update', async () => {
        await expectStatus(
            () => updateVenta(1, { estado: 'CANCELADA', fechaCancelacion: '2026-03-01T00:00:00.000Z' } as any),
            400,
            'status',
        );
        expect(prisma.venta.update).not.toHaveBeenCalled();
    });

    test('conserva el contrato: fechas a Date y compradores con set + sync legacy de compradorId', async () => {
        (prisma.persona.findUnique as jest.Mock).mockResolvedValue({ id: 3 });

        await updateVenta(1, {
            fechaVenta: '2026-02-01T00:00:00.000Z',
            plazoEscritura: '2026-06-01T00:00:00.000Z',
            numero: 'V-0001',
            tipoPago: 'CONTADO',
            estadoCobro: 'EN_CURSO',
            compradores: [{ personaId: 3 }, { personaId: 4 }],
        } as any);

        const { data } = (prisma.venta.update as jest.Mock).mock.calls[0][0];
        expect(data).toEqual({
            fechaVenta: new Date('2026-02-01T00:00:00.000Z'),
            plazoEscritura: new Date('2026-06-01T00:00:00.000Z'),
            numero: 'V-0001',
            tipoPago: 'CONTADO',
            estadoCobro: 'EN_CURSO',
            compradores: { set: [{ id: 3 }, { id: 4 }] },
            compradorId: 3,
        });
    });
});

describe('updateVenta — monto con plan de pagos vigente (#399)', () => {
    const ventaActual = {
        estado: 'INICIADA', estadoCobro: 'EN_CURSO', loteId: 10, estadoOperativo: 'OPERATIVO',
        inmobiliariaId: null, fechaEscrituraReal: null, fechaCancelacion: null, motivoCancelacion: null,
    };
    const MENSAJE = 'No se puede modificar el monto de una venta que tiene un plan de pagos vigente: el plan se armó sobre ese monto.';

    beforeEach(() => {
        (prisma.venta.findUnique as jest.Mock).mockResolvedValue(ventaActual);
        (prisma.venta.update as jest.Mock).mockResolvedValue({ id: 1 });
        mockTx.venta.update.mockResolvedValue({ id: 1 });
        mockTx.$queryRaw.mockResolvedValue([{ estado: 'INICIADA', estadoOperativo: 'OPERATIVO', monto: new Prisma.Decimal('9000.00') }]);
        mockTx.planPago.findFirst.mockResolvedValue(null);
    });

    test('sin plan vigente: el cambio de monto se aplica con la venta bloqueada', async () => {
        await updateVenta(1, { monto: 9500 } as any);

        expect((mockTx.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?')).toMatch(/"Venta".*FOR NO KEY UPDATE/);
        expect(mockTx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(mockTx.planPago.findFirst.mock.invocationCallOrder[0]);
        expect(mockTx.planPago.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { ventaId: 1, esVigente: true } }));
        expect(mockTx.venta.update.mock.calls[0][0].data).toEqual({ monto: 9500 });
        expect(prisma.venta.update).not.toHaveBeenCalled();
    });

    test('con plan vigente: cambiar el monto → 409 sin escribir', async () => {
        mockTx.planPago.findFirst.mockResolvedValue({ id: 7 });

        await expect(updateVenta(1, { monto: 9500, tipoPago: 'CONTADO' } as any)).rejects.toMatchObject({ statusCode: 409, message: MENSAJE });
        expect(mockTx.venta.update).not.toHaveBeenCalled();
        expect(prisma.venta.update).not.toHaveBeenCalled();
    });

    test('con plan vigente: reenviar el mismo monto no es un cambio y no bloquea los demás campos', async () => {
        mockTx.planPago.findFirst.mockResolvedValue({ id: 7 });

        await updateVenta(1, { monto: 9000, estadoCobro: 'PAGO_COMPLETO', tipoPago: 'CONTADO' } as any);

        expect(mockTx.planPago.findFirst).not.toHaveBeenCalled();
        expect(mockTx.venta.update.mock.calls[0][0].data).toEqual({ estadoCobro: 'PAGO_COMPLETO', tipoPago: 'CONTADO' });
    });

    test('la edición manual del estado de cobro no pasa por el control del monto', async () => {
        await updateVenta(1, { estadoCobro: 'PAGO_COMPLETO' } as any);

        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(mockTx.planPago.findFirst).not.toHaveBeenCalled();
        expect(prisma.venta.update).toHaveBeenCalledWith(expect.objectContaining({ data: { estadoCobro: 'PAGO_COMPLETO' } }));
    });
});

describe('D1 — inmobiliaria ELIMINADO en ventas', () => {
    const MENSAJE = 'La inmobiliaria seleccionada no está disponible para operar.';
    const BAJA = 7;
    const OPERATIVA = 8;
    let estados: Record<number, 'OPERATIVO' | 'ELIMINADO'>;

    beforeEach(() => {
        estados = { [BAJA]: 'OPERATIVO', [OPERATIVA]: 'OPERATIVO' };
        (prisma.inmobiliaria.findUnique as jest.Mock).mockImplementation(async ({ where }: { where: { id: number } }) =>
            estados[where.id] ? { id: where.id, estadoOperativo: estados[where.id] } : null,
        );
    });

    describe('createVenta', () => {
        test('inmobiliaria OPERATIVO → crea la venta con esa inmobiliaria', async () => {
            setupBaseMocks();

            await createVenta(baseVentaRequest({ inmobiliariaId: BAJA }));

            expect(mockTx.venta.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ inmobiliariaId: BAJA }) }));
        });

        test('inmobiliaria ELIMINADO → 409 sin abrir la transacción', async () => {
            setupBaseMocks();
            estados[BAJA] = 'ELIMINADO';

            await expect(createVenta(baseVentaRequest({ inmobiliariaId: BAJA }))).rejects.toThrow(MENSAJE);
            await expectStatus(() => createVenta(baseVentaRequest({ inmobiliariaId: BAJA })), 409);
            expect(mockTx.venta.create).not.toHaveBeenCalled();
        });

        test('reactivada → vuelve a ser asignable', async () => {
            setupBaseMocks();
            estados[BAJA] = 'ELIMINADO';
            await expectStatus(() => createVenta(baseVentaRequest({ inmobiliariaId: BAJA })), 409);

            estados[BAJA] = 'OPERATIVO';
            await expect(createVenta(baseVentaRequest({ inmobiliariaId: BAJA }))).resolves.toBeDefined();
        });

        test('sin inmobiliaria (La Federala) → no consulta inmobiliarias', async () => {
            setupBaseMocks();

            await createVenta(baseVentaRequest());

            expect(prisma.inmobiliaria.findUnique).not.toHaveBeenCalled();
        });
    });

    describe('updateVenta — venta histórica de una inmobiliaria que pasó a ELIMINADO', () => {
        const ventaActual = {
            estado: 'INICIADA', estadoCobro: 'PENDIENTE', loteId: 10, estadoOperativo: 'OPERATIVO',
            inmobiliariaId: BAJA, fechaEscrituraReal: null, fechaCancelacion: null, motivoCancelacion: null,
        };

        beforeEach(() => {
            estados[BAJA] = 'ELIMINADO';
            (prisma.venta.findUnique as jest.Mock).mockResolvedValue(ventaActual);
            (prisma.venta.update as jest.Mock).mockResolvedValue({ id: 1 });
        });

        test('update que no toca la inmobiliaria → se aplica', async () => {
            await updateVenta(1, { tipoPago: 'CONTADO' } as any);

            expect(prisma.venta.update).toHaveBeenCalledWith(expect.objectContaining({ data: { tipoPago: 'CONTADO' } }));
        });

        test('reenviar la misma inmobiliaria (ELIMINADO) → se aplica', async () => {
            await updateVenta(1, { tipoPago: 'CONTADO', inmobiliariaId: BAJA } as any);

            expect(prisma.venta.update).toHaveBeenCalledTimes(1);
        });

        test('reasignar a una OPERATIVO → se aplica', async () => {
            await updateVenta(1, { inmobiliariaId: OPERATIVA } as any);

            expect(prisma.venta.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ inmobiliariaId: OPERATIVA }) }));
        });

        test('reasignar a una ELIMINADO → 409 sin actualizar', async () => {
            (prisma.venta.findUnique as jest.Mock).mockResolvedValue({ ...ventaActual, inmobiliariaId: OPERATIVA });

            await expectStatus(() => updateVenta(1, { inmobiliariaId: BAJA } as any), 409);
            expect(prisma.venta.update).not.toHaveBeenCalled();
        });
    });
});
