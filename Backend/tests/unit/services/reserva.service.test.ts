jest.mock('../../../src/config/prisma', () =>
    require('../../support/mocks/prisma').reservaPrismaMock,
);

jest.mock('../../../src/domain/loteState/loteState.rules', () => ({
    assertLoteOperableFor: jest.fn(),
    assertReservaUnicaVigente: jest.fn(),
    whereReservaOcupaLote: jest.requireActual('../../../src/domain/loteState/loteState.rules').whereReservaOcupaLote,
}));

// Liberación del lote al terminar la reserva (#393, R-03.1): su lógica (lock, promoción vigente,
// escritura condicionada) se prueba contra PostgreSQL en tests/integration/promociones.cierre.int.test.ts.
jest.mock('../../../src/services/promocion.service', () => ({
    liberarLoteDeOperacion: jest.fn(),
}));

jest.mock('../../../src/domain/loteState/loteState.effects', () => ({
    cancelPrioridadActivaOnReserva: jest.fn(),
}));

// Clase del cliente generado: es la que lanza Prisma en runtime (la de @prisma/client/runtime/library es otra).
import { Prisma } from '../../../src/generated/prisma';
import {
    createOfertaReserva,
    createReserva,
    eliminarReserva,
    getAllReservas,
    getOfertasByReservaId,
    getReservaById,
    getReservaByImmobiliariaId,
    reactivarReserva,
    updateReserva,
} from '../../../src/services/reserva.service';
import {
    assertLoteOperableFor,
    assertReservaUnicaVigente,
} from '../../../src/domain/loteState/loteState.rules';
import { liberarLoteDeOperacion } from '../../../src/services/promocion.service';
import { cancelPrioridadActivaOnReserva } from '../../../src/domain/loteState/loteState.effects';
import {
    reservaPrismaMock as prismaMock,
    reservaTxMock as txMock,
    resetPrismaMock,
} from '../../support/mocks/prisma';

const assertOperable = assertLoteOperableFor as jest.Mock;
const assertUnica = assertReservaUnicaVigente as jest.Mock;
const liberarLote = liberarLoteDeOperacion as jest.Mock;
const cancelPrioridad = cancelPrioridadActivaOnReserva as jest.Mock;

const FECHA = '2026-03-01T18:00:00.000Z';
const FECHA_FIN = '2026-03-10T18:00:00.000Z';

beforeEach(() => {
    // Alta de reserva: por defecto el lote sigue en el estado validado al marcarlo RESERVADO.
    txMock.lote.updateMany.mockResolvedValue({ count: 1 });
    // Transiciones (#394): lote bloqueado, la reserva sigue en el estado validado y sin otra vigente.
    txMock.$queryRaw.mockResolvedValue([{ estado: 'RESERVADO', precio: null }]);
    txMock.reserva.updateMany.mockResolvedValue({ count: 1 });
    txMock.reserva.count.mockResolvedValue(0);
    txMock.prioridad.count.mockResolvedValue(0);
});

afterEach(() => {
    resetPrismaMock(prismaMock);
    resetPrismaMock(txMock);
    assertOperable.mockReset();
    assertUnica.mockReset();
    liberarLote.mockReset();
    cancelPrioridad.mockReset();
});

/** Ninguna escritura del lote en la transacción (fuera de ella el mock no ofrece lote.update). */
function expectLoteSinEscrituras() {
    expect(txMock.lote.update).not.toHaveBeenCalled();
    expect(txMock.lote.updateMany).not.toHaveBeenCalled();
}

function buildUser(
    role: string,
    inmobiliariaId: number | null | undefined = undefined,
) {
    return { role, inmobiliariaId };
}

function buildLote(overrides: Record<string, unknown> = {}) {
    return { id: 3, estado: 'DISPONIBLE', ...overrides };
}

function buildCliente(overrides: Record<string, unknown> = {}) {
    return { id: 15, estadoOperativo: 'OPERATIVO', nombre: 'Juan', ...overrides };
}

function buildPrioridad(overrides: Record<string, unknown> = {}) {
    return {
        id: 8,
        loteId: 3,
        estado: 'ACTIVA',
        ownerType: 'INMOBILIARIA',
        inmobiliariaId: 5,
        inmobiliaria: { id: 5, nombre: 'Norte' },
        ...overrides,
    };
}

function buildReservaRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 1,
        loteId: 3,
        clienteId: 15,
        inmobiliariaId: 5,
        estado: 'ACTIVA',
        estadoOperativo: 'OPERATIVO',
        ventaId: null,
        loteEstadoAlCrear: 'DISPONIBLE',
        sena: 10000,
        numero: 'RES-001',
        ofertaInicial: 100000,
        ofertaActual: 100000,
        ...overrides,
    };
}

function buildCreateBody(overrides: Record<string, unknown> = {}) {
    return {
        fechaReserva: FECHA,
        loteId: 3,
        clienteId: 15,
        inmobiliariaId: 5 as number | null | undefined,
        sena: 10000 as number | undefined,
        numero: 'RES-001',
        fechaFinReserva: FECHA_FIN,
        ofertaInicial: 100000,
        ...overrides,
    };
}

function prismaError(code: string, meta?: Record<string, unknown>) {
    return new Prisma.PrismaClientKnownRequestError('prisma error', {
        code,
        clientVersion: '6.18.0',
        meta,
    });
}

async function expectStatus(
    fn: () => Promise<unknown>,
    status: number,
    key: 'status' | 'statusCode' = 'status',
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

function stubReservaUpdateWithLoteSync(row: Record<string, unknown> = {}) {
    const resolved = buildReservaRow(row);
    txMock.reserva.findUniqueOrThrow.mockResolvedValue(resolved);
    return resolved;
}

function stubCreateHappyPath(created: Record<string, unknown> = {}) {
    prismaMock.lote.findUnique.mockResolvedValue(buildLote());
    prismaMock.persona.findUnique.mockResolvedValue(buildCliente());
    assertUnica.mockResolvedValue(undefined);
    const reserva = buildReservaRow({
        inmobiliaria: { id: 5, nombre: 'Norte' },
        ...created,
    });
    txMock.reserva.create.mockResolvedValue(reserva);
    txMock.ofertaReserva.create.mockResolvedValue({ id: 90 });
    return reserva;
}

function listWhere() {
    return prismaMock.reserva.findMany.mock.calls[0][0].where;
}

describe('getAllReservas', () => {
    test('sin filtro explícito usa estadoOperativo OPERATIVO y total = length', async () => {
        const rows = [buildReservaRow(), buildReservaRow({ id: 2 })];
        prismaMock.reserva.findMany.mockResolvedValue(rows);

        const result = await getAllReservas(undefined, buildUser('ADMINISTRADOR'));

        expect(result).toEqual({ reservas: rows, total: 2 });
        expect(listWhere()).toEqual({ estadoOperativo: 'OPERATIVO' });
    });

    test('respeta filtro explícito de estadoOperativo', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([]);
        await getAllReservas({ estadoOperativo: 'ELIMINADO' }, buildUser('GESTOR'));
        expect(listWhere()).toEqual({ estadoOperativo: 'ELIMINADO' });
    });

    test('INMOBILIARIA aísla por inmobiliariaId (tenant isolation)', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([]);
        await getAllReservas(undefined, buildUser('INMOBILIARIA', 5));
        expect(listWhere()).toEqual({
            inmobiliariaId: 5,
            estadoOperativo: 'OPERATIVO',
        });
    });

    test('ADMIN y GESTOR no reciben filtro de inmobiliaria', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([]);
        await getAllReservas(undefined, buildUser('ADMINISTRADOR'));
        expect(listWhere().inmobiliariaId).toBeUndefined();
        await getAllReservas(undefined, buildUser('GESTOR'));
        expect(prismaMock.reserva.findMany.mock.calls[1][0].where.inmobiliariaId).toBeUndefined();
    });

    test('INMOBILIARIA sin inmobiliariaId rechaza el listado con 403', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([]);
        await expectStatus(
            () => getAllReservas(undefined, buildUser('INMOBILIARIA', null)),
            403,
        );
        expect(prismaMock.reserva.findMany).not.toHaveBeenCalled();
    });

    test('loteId se aplica como número en el where con default OPERATIVO', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([]);
        await getAllReservas({ loteId: 25 }, buildUser('ADMINISTRADOR'));
        expect(listWhere()).toEqual({ estadoOperativo: 'OPERATIVO', loteId: 25 });
        expect(typeof listWhere().loteId).toBe('number');
    });

    test('loteId + estado ACTIVA + estadoOperativo explícito', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([]);
        await getAllReservas(
            { loteId: 25, estado: 'ACTIVA', estadoOperativo: 'OPERATIVO' },
            buildUser('GESTOR'),
        );
        expect(listWhere()).toEqual({
            estadoOperativo: 'OPERATIVO',
            loteId: 25,
            estado: 'ACTIVA',
        });
    });

    test('INMOBILIARIA conserva su inmobiliariaId junto con loteId', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([]);
        await getAllReservas({ loteId: 25, estado: 'ACTIVA' }, buildUser('INMOBILIARIA', 5));
        expect(listWhere()).toEqual({
            inmobiliariaId: 5,
            estadoOperativo: 'OPERATIVO',
            loteId: 25,
            estado: 'ACTIVA',
        });
    });

    test('la query no puede sobrescribir el tenant de INMOBILIARIA', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([]);
        // Un caller que intente colar inmobiliariaId en la query no debe afectar el where
        const queryConTenantAjeno = { loteId: 25, inmobiliariaId: 9 } as unknown as Parameters<typeof getAllReservas>[0];
        await getAllReservas(queryConTenantAjeno, buildUser('INMOBILIARIA', 5));
        expect(listWhere().inmobiliariaId).toBe(5);
        expect(listWhere()).toEqual({ inmobiliariaId: 5, estadoOperativo: 'OPERATIVO', loteId: 25 });
    });

    test('ADMIN no recibe inmobiliariaId aunque la query lo traiga', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([]);
        const query = { loteId: 25, inmobiliariaId: 9 } as unknown as Parameters<typeof getAllReservas>[0];
        await getAllReservas(query, buildUser('ADMINISTRADOR'));
        expect(listWhere().inmobiliariaId).toBeUndefined();
    });

    test('mantiene orderBy fechaReserva desc e include con filtros', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([]);
        await getAllReservas({ loteId: 25, estado: 'ACTIVA' }, buildUser('ADMINISTRADOR'));
        const args = prismaMock.reserva.findMany.mock.calls[0][0];
        expect(args.orderBy).toEqual({ fechaReserva: 'desc' });
        expect(Object.keys(args.include).sort()).toEqual(['cliente', 'inmobiliaria', 'lote']);
    });

    test('con filtros devuelve el mismo shape { reservas, total }', async () => {
        const rows = [buildReservaRow({ loteId: 25 })];
        prismaMock.reserva.findMany.mockResolvedValue(rows);
        const result = await getAllReservas({ loteId: 25, estado: 'ACTIVA' }, buildUser('ADMINISTRADOR'));
        expect(result).toEqual({ reservas: rows, total: 1 });
    });
});

describe('getReservaById — RBAC', () => {
    test('ADMINISTRADOR puede ver', async () => {
        const row = buildReservaRow();
        prismaMock.reserva.findUnique.mockResolvedValue(row);
        await expect(getReservaById(1, buildUser('ADMINISTRADOR'))).resolves.toEqual(row);
    });

    test('GESTOR puede ver', async () => {
        const row = buildReservaRow();
        prismaMock.reserva.findUnique.mockResolvedValue(row);
        await expect(getReservaById(1, buildUser('GESTOR'))).resolves.toEqual(row);
    });

    test('INMOBILIARIA propia puede ver', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ inmobiliariaId: 5 }));
        await expect(getReservaById(1, buildUser('INMOBILIARIA', 5))).resolves.toEqual(
            expect.objectContaining({ id: 1 }),
        );
    });

    test('INMOBILIARIA ajena recibe 403', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ inmobiliariaId: 5 }));
        await expect(getReservaById(1, buildUser('INMOBILIARIA', 9))).rejects.toThrow(
            /no puedes ver esta reserva/i,
        );
        await expectStatus(() => getReservaById(1, buildUser('INMOBILIARIA', 9)), 403);
    });

    test('INMOBILIARIA con inmobiliariaId null no accede a reserva con inmobiliariaId null', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ inmobiliariaId: null }));
        await expectStatus(() => getReservaById(1, buildUser('INMOBILIARIA', null)), 403);
    });

    test('TECNICO recibe 403', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow());
        await expectStatus(() => getReservaById(1, buildUser('TECNICO')), 403);
    });

    test('user undefined queda bloqueado con 403', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow());
        await expect(getReservaById(1)).rejects.toThrow(/no tienes permisos/i);
        await expectStatus(() => getReservaById(1), 403);
    });

    test('inexistente lanza 404', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(null);
        await expectStatus(() => getReservaById(999, buildUser('ADMINISTRADOR')), 404);
    });
});

describe('getReservaByImmobiliariaId', () => {
    test('devuelve el listado filtrado por inmobiliariaId', async () => {
        const rows = [buildReservaRow()];
        prismaMock.reserva.findMany.mockResolvedValue(rows);
        await expect(getReservaByImmobiliariaId(5, buildUser('ADMINISTRADOR'))).resolves.toEqual(rows);
        expect(prismaMock.reserva.findMany).toHaveBeenCalledWith({
            where: { inmobiliariaId: 5 },
        });
    });

    test('lista vacía [] es truthy: no dispara 404 (contrato actual)', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([]);
        await expect(getReservaByImmobiliariaId(999, buildUser('ADMINISTRADOR'))).resolves.toEqual([]);
    });

    test('INMOBILIARIA consulta su propio id', async () => {
        const rows = [buildReservaRow({ inmobiliariaId: 5 })];
        prismaMock.reserva.findMany.mockResolvedValue(rows);
        await expect(getReservaByImmobiliariaId(5, buildUser('INMOBILIARIA', 5))).resolves.toEqual(rows);
        expect(prismaMock.reserva.findMany).toHaveBeenCalledWith({
            where: { inmobiliariaId: 5 },
        });
    });

    test('INMOBILIARIA no lee el listado de otro tenant', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([buildReservaRow({ inmobiliariaId: 9 })]);
        await expectStatus(
            () => getReservaByImmobiliariaId(9, buildUser('INMOBILIARIA', 5)),
            403,
        );
        expect(prismaMock.reserva.findMany).not.toHaveBeenCalled();
    });

    test('INMOBILIARIA sin inmobiliariaId no lista por id', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([buildReservaRow({ inmobiliariaId: 5 })]);
        await expectStatus(
            () => getReservaByImmobiliariaId(5, buildUser('INMOBILIARIA', null)),
            403,
        );
        expect(prismaMock.reserva.findMany).not.toHaveBeenCalled();
    });

    test('user undefined no lista por inmobiliaria', async () => {
        prismaMock.reserva.findMany.mockResolvedValue([buildReservaRow()]);
        await expectStatus(() => getReservaByImmobiliariaId(5, undefined), 403);
        expect(prismaMock.reserva.findMany).not.toHaveBeenCalled();
    });
});

describe('createReserva — lote y unicidad', () => {
    test('lote inexistente lanza Error genérico (sin status HTTP)', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(null);
        await expect(createReserva(buildCreateBody(), buildUser('ADMINISTRADOR'))).rejects.toThrow(
            'Lote no encontrado.',
        );
        expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    test('assertLoteOperableFor rechaza NO_DISPONIBLE y no crea', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(buildLote({ estado: 'NO_DISPONIBLE' }));
        const err: Error & { status?: number } = new Error('No se puede crear reserva');
        err.status = 400;
        assertOperable.mockImplementation(() => {
            throw err;
        });

        await expectStatus(
            () => createReserva(buildCreateBody(), buildUser('ADMINISTRADOR')),
            400,
        );
        expect(assertOperable).toHaveBeenCalledWith('crear reserva', 'NO_DISPONIBLE');
        expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    test.each(['DISPONIBLE', 'EN_PROMOCION'])(
        'lote %s está permitido para reservar',
        async (estado) => {
            prismaMock.lote.findUnique.mockResolvedValue(buildLote({ estado }));
            prismaMock.persona.findUnique.mockResolvedValue(buildCliente());
            assertUnica.mockResolvedValue(undefined);
            txMock.reserva.create.mockResolvedValue(
                buildReservaRow({ inmobiliaria: { id: 5, nombre: 'Norte' } }),
            );
            txMock.ofertaReserva.create.mockResolvedValue({ id: 1 });

            await createReserva(buildCreateBody(), buildUser('ADMINISTRADOR'));
            expect(prismaMock.$transaction).toHaveBeenCalled();
        },
    );

    test('otro estado (RESERVADO) rechaza antes de transaccionar', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(buildLote({ estado: 'RESERVADO' }));
        await expect(
            createReserva(buildCreateBody(), buildUser('ADMINISTRADOR')),
        ).rejects.toThrow(/no está disponible para reservar/i);
        expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    test('assertReservaUnicaVigente se llama y si rechaza no hay transaction', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(buildLote());
        const err: Error & { status?: number } = new Error('Ya existe una reserva vigente');
        err.status = 409;
        assertUnica.mockRejectedValue(err);

        await expectStatus(
            () => createReserva(buildCreateBody(), buildUser('ADMINISTRADOR')),
            409,
        );
        expect(assertUnica).toHaveBeenCalledWith(3);
        expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });
});

describe('createReserva — prioridad CCLF', () => {
    function stubConPrioridadCclf() {
        prismaMock.lote.findUnique.mockResolvedValue(buildLote({ estado: 'CON_PRIORIDAD' }));
        assertUnica.mockResolvedValue(undefined);
        prismaMock.prioridad.findFirst.mockResolvedValue(
            buildPrioridad({ ownerType: 'CCLF', inmobiliariaId: null, inmobiliaria: null }),
        );
    }

    test.each(['ADMINISTRADOR', 'GESTOR'])(
        '%s puede reservar prioridad CCLF',
        async (role) => {
            stubConPrioridadCclf();
            prismaMock.persona.findUnique.mockResolvedValue(buildCliente());
            txMock.reserva.create.mockResolvedValue(
                buildReservaRow({ inmobiliariaId: null, inmobiliaria: null }),
            );
            txMock.ofertaReserva.create.mockResolvedValue({ id: 1 });

            await createReserva(buildCreateBody({ inmobiliariaId: null }), buildUser(role));
            expect(prismaMock.$transaction).toHaveBeenCalled();
        },
    );

    test('INMOBILIARIA no puede reservar prioridad CCLF (403)', async () => {
        stubConPrioridadCclf();
        await expectStatus(
            () => createReserva(buildCreateBody(), buildUser('INMOBILIARIA', 5)),
            403,
        );
        expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    test('sin prioridad activa lanza 409', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(buildLote({ estado: 'CON_PRIORIDAD' }));
        assertUnica.mockResolvedValue(undefined);
        prismaMock.prioridad.findFirst.mockResolvedValue(null);
        await expectStatus(
            () => createReserva(buildCreateBody(), buildUser('ADMINISTRADOR')),
            409,
        );
    });
});

describe('createReserva — prioridad INMOBILIARIA', () => {
    function stubPrioridadInmo() {
        prismaMock.lote.findUnique.mockResolvedValue(buildLote({ estado: 'CON_PRIORIDAD' }));
        assertUnica.mockResolvedValue(undefined);
        prismaMock.prioridad.findFirst.mockResolvedValue(buildPrioridad());
    }

    test('INMOBILIARIA dueña puede crear', async () => {
        stubPrioridadInmo();
        prismaMock.persona.findUnique.mockResolvedValue(buildCliente());
        txMock.reserva.create.mockResolvedValue(
            buildReservaRow({ inmobiliaria: { id: 5, nombre: 'Norte' } }),
        );
        txMock.ofertaReserva.create.mockResolvedValue({ id: 1 });

        await createReserva(buildCreateBody(), buildUser('INMOBILIARIA', 5));
        expect(prismaMock.$transaction).toHaveBeenCalled();
    });

    test('INMOBILIARIA ajena recibe 403', async () => {
        stubPrioridadInmo();
        await expectStatus(
            () => createReserva(buildCreateBody(), buildUser('INMOBILIARIA', 9)),
            403,
        );
    });

    // Misma condición de autorización que la rama general (sin tenant): 403, no 400.
    test('INMOBILIARIA sin inmobiliariaId lanza 403', async () => {
        stubPrioridadInmo();
        await expectStatus(
            () => createReserva(buildCreateBody(), buildUser('INMOBILIARIA', null)),
            403,
        );
    });

    test('ADMIN con body.inmobiliariaId de la dueña puede crear', async () => {
        stubPrioridadInmo();
        prismaMock.persona.findUnique.mockResolvedValue(buildCliente());
        txMock.reserva.create.mockResolvedValue(
            buildReservaRow({ inmobiliaria: { id: 5, nombre: 'Norte' } }),
        );
        txMock.ofertaReserva.create.mockResolvedValue({ id: 1 });

        await createReserva(buildCreateBody({ inmobiliariaId: 5 }), buildUser('ADMINISTRADOR'));
        expect(prismaMock.$transaction).toHaveBeenCalled();
    });

    test('ADMIN con otra inmobiliaria en body recibe 403', async () => {
        stubPrioridadInmo();
        await expectStatus(
            () => createReserva(buildCreateBody({ inmobiliariaId: 9 }), buildUser('GESTOR')),
            403,
        );
    });

    test('TECNICO no autorizado recibe 403', async () => {
        stubPrioridadInmo();
        await expectStatus(() => createReserva(buildCreateBody(), buildUser('TECNICO')), 403);
    });
});

describe('createReserva — cliente', () => {
    test('persona inexistente lanza 404', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(buildLote());
        assertUnica.mockResolvedValue(undefined);
        prismaMock.persona.findUnique.mockResolvedValue(null);
        await expectStatus(
            () => createReserva(buildCreateBody(), buildUser('ADMINISTRADOR')),
            404,
        );
    });

    test('persona no OPERATIVA lanza 400', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(buildLote());
        assertUnica.mockResolvedValue(undefined);
        prismaMock.persona.findUnique.mockResolvedValue(buildCliente({ estadoOperativo: 'ELIMINADO' }));
        await expectStatus(
            () => createReserva(buildCreateBody(), buildUser('ADMINISTRADOR')),
            400,
        );
    });
});

describe('createReserva — transaction, oferta y side effects', () => {
    test('INMOBILIARIA sin inmobiliariaId no puede crear (Error genérico, sin status)', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(buildLote());
        prismaMock.persona.findUnique.mockResolvedValue(buildCliente());
        assertUnica.mockResolvedValue(undefined);
        await expect(
            createReserva(buildCreateBody(), buildUser('INMOBILIARIA', null)),
        ).rejects.toThrow(/no tiene una inmobiliaria asociada/i);
        expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    test('INMOBILIARIA no puede elegir otra inmobiliaria: usa user.inmobiliariaId', async () => {
        stubCreateHappyPath();
        await createReserva(
            buildCreateBody({ inmobiliariaId: 99 }),
            buildUser('INMOBILIARIA', 5),
        );
        expect(txMock.reserva.create.mock.calls[0][0].data.inmobiliariaId).toBe(5);
    });

    test('crea Reserva y Oferta inicial en la misma transaction', async () => {
        stubCreateHappyPath();
        await createReserva(buildCreateBody(), buildUser('ADMINISTRADOR'));

        const reservaData = txMock.reserva.create.mock.calls[0][0].data;
        expect(reservaData.fechaReserva).toEqual(new Date(FECHA));
        expect(reservaData.loteId).toBe(3);
        expect(reservaData.clienteId).toBe(15);
        expect(reservaData.inmobiliariaId).toBe(5);
        expect(reservaData.ofertaInicial).toBe(100000);
        expect(reservaData.ofertaActual).toBe(100000);
        expect(reservaData.estado).toBe('ACTIVA');
        expect(reservaData.numero).toBe('RES-001');
        expect(reservaData.fechaFinReserva).toEqual(new Date(FECHA_FIN));
        expect(reservaData.loteEstadoAlCrear).toBe('DISPONIBLE');
        expect(reservaData.estadoOperativo).toBe('OPERATIVO');
        expect(reservaData.sena).toBe(10000);

        const oferta = txMock.ofertaReserva.create.mock.calls[0][0].data;
        expect(oferta.reservaId).toBe(1);
        expect(oferta.monto).toBe(100000);
        expect(oferta.motivo).toBe('Oferta Inicial');
        expect(oferta.nombreEfector).toBe('Norte');
        expect(oferta.efectorId).toBe(5);
        expect(oferta.ownerType).toBe('INMOBILIARIA');
        expect(oferta.createdAt).toEqual(expect.any(Date));
    });

    // AI-080 (#447): la seña tiene moneda propia; por defecto, la de la reserva.
    test.each([
        ['sin monedas: USD y USD', {}, ['USD', 'USD']],
        ['reserva en ARS sin monedaSena: ARS', { moneda: 'ARS' }, ['ARS', 'ARS']],
        ['oferta en USD y seña en ARS', { moneda: 'USD', monedaSena: 'ARS' }, ['USD', 'ARS']],
    ])('moneda de la seña — %s', async (_caso, monedas, esperado) => {
        stubCreateHappyPath();
        await createReserva({ ...buildCreateBody(), ...monedas } as any, buildUser('ADMINISTRADOR'));
        const { moneda, monedaSena } = txMock.reserva.create.mock.calls[0][0].data;
        expect([moneda, monedaSena]).toEqual(esperado);
    });

    test('sin inmobiliaria la oferta inicial es La Federala / CCLF y no persiste sena ausente', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(buildLote());
        prismaMock.persona.findUnique.mockResolvedValue(buildCliente());
        assertUnica.mockResolvedValue(undefined);
        txMock.reserva.create.mockResolvedValue(
            buildReservaRow({ inmobiliariaId: null, inmobiliaria: null }),
        );
        txMock.ofertaReserva.create.mockResolvedValue({ id: 1 });

        await createReserva(
            buildCreateBody({ inmobiliariaId: null, sena: undefined }),
            buildUser('ADMINISTRADOR'),
        );

        expect(txMock.reserva.create.mock.calls[0][0].data.sena).toBeUndefined();
        expect(txMock.ofertaReserva.create.mock.calls[0][0].data).toEqual(
            expect.objectContaining({
                nombreEfector: 'La Federala',
                efectorId: null,
                ownerType: 'CCLF',
            }),
        );
    });

    test('el lote pasa a Reservado dentro de la transaction, condicionado al estado validado y antes de crear', async () => {
        stubCreateHappyPath();
        await createReserva(buildCreateBody(), buildUser('ADMINISTRADOR'));
        expect(txMock.lote.updateMany).toHaveBeenCalledWith({
            where: { id: 3, estado: 'DISPONIBLE' },
            data: { estado: 'RESERVADO' },
        });
        expect(txMock.lote.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
            txMock.reserva.create.mock.invocationCallOrder[0],
        );
        expect(cancelPrioridad).not.toHaveBeenCalled();
    });

    // Bug QA 18: dos altas concurrentes sobre el mismo lote. La primera ya lo marcó RESERVADO, así que
    // el UPDATE condicionado de la segunda no afecta filas dentro de la transaction.
    test('si el lote ya no está en el estado validado al reservar → 409 sin crear reserva ni oferta', async () => {
        stubCreateHappyPath();
        txMock.lote.updateMany.mockResolvedValue({ count: 0 });

        await expectStatus(
            () => createReserva(buildCreateBody(), buildUser('ADMINISTRADOR')),
            409,
        );
        await expect(createReserva(buildCreateBody(), buildUser('ADMINISTRADOR'))).rejects.toThrow(
            /ya no está disponible para reservar/i,
        );
        expect(txMock.reserva.create).not.toHaveBeenCalled();
        expect(txMock.ofertaReserva.create).not.toHaveBeenCalled();
        expect(cancelPrioridad).not.toHaveBeenCalled();
    });

    function stubCreateSobreLoteConPrioridad() {
        prismaMock.lote.findUnique.mockResolvedValue(buildLote({ estado: 'CON_PRIORIDAD' }));
        assertUnica.mockResolvedValue(undefined);
        prismaMock.prioridad.findFirst.mockResolvedValue(
            buildPrioridad({ ownerType: 'CCLF', inmobiliariaId: null }),
        );
        prismaMock.persona.findUnique.mockResolvedValue(buildCliente());
        txMock.reserva.create.mockResolvedValue(
            buildReservaRow({ loteEstadoAlCrear: 'CON_PRIORIDAD', inmobiliaria: null }),
        );
        txMock.ofertaReserva.create.mockResolvedValue({ id: 1 });
    }

    test('si el lote era CON_PRIORIDAD también cancela la prioridad activa', async () => {
        stubCreateSobreLoteConPrioridad();

        await createReserva(buildCreateBody({ inmobiliariaId: null }), buildUser('ADMINISTRADOR'));
        expect(txMock.lote.updateMany).toHaveBeenCalledWith({
            where: { id: 3, estado: 'CON_PRIORIDAD' },
            data: { estado: 'RESERVADO' },
        });
        expect(cancelPrioridad).toHaveBeenCalledWith(3, txMock);
    });

    // Revisión de la PR 368: la prioridad se finaliza con el tx, dentro de la transacción de la reserva.
    test('la prioridad se finaliza con el tx dentro de la transaction, después de crear reserva y oferta', async () => {
        stubCreateSobreLoteConPrioridad();
        let llamadasAlCerrarLaTransaction = -1;
        prismaMock.$transaction.mockImplementationOnce(async (cb: (tx: typeof txMock) => unknown) => {
            const r = await cb(txMock);
            llamadasAlCerrarLaTransaction = cancelPrioridad.mock.calls.length;
            return r;
        });

        await createReserva(buildCreateBody({ inmobiliariaId: null }), buildUser('ADMINISTRADOR'));

        expect(llamadasAlCerrarLaTransaction).toBe(1);
        expect(cancelPrioridad).toHaveBeenCalledTimes(1);
        expect(cancelPrioridad.mock.calls[0][1]).toBe(txMock);
        expect(cancelPrioridad.mock.invocationCallOrder[0]).toBeGreaterThan(
            txMock.ofertaReserva.create.mock.invocationCallOrder[0],
        );
    });

    test('si falla la finalización de la prioridad, el error sale de la transaction (rollback de la reserva)', async () => {
        stubCreateSobreLoteConPrioridad();
        const falla = new Error('falla al finalizar la prioridad');
        cancelPrioridad.mockRejectedValue(falla);
        let errorDelCallback: unknown;
        prismaMock.$transaction.mockImplementationOnce(async (cb: (tx: typeof txMock) => unknown) => {
            try {
                return await cb(txMock);
            } catch (e) {
                errorDelCallback = e;
                throw e;
            }
        });

        await expect(
            createReserva(buildCreateBody({ inmobiliariaId: null }), buildUser('ADMINISTRADOR')),
        ).rejects.toBe(falla);
        expect(errorDelCallback).toBe(falla);
    });
});

describe('createReserva — errores Prisma', () => {
    test('P2002 sobre numero → 409 número duplicado', async () => {
        stubCreateHappyPath();
        txMock.reserva.create.mockRejectedValue(
            prismaError('P2002', { target: ['numero'] }),
        );
        await expect(createReserva(buildCreateBody(), buildUser('ADMINISTRADOR'))).rejects.toThrow(
            /ya existe una reserva con este número/i,
        );
        await expectStatus(
            () => createReserva(buildCreateBody(), buildUser('ADMINISTRADOR')),
            409,
        );
    });

    test('P2002 compuesto → 409 cliente/lote/fecha', async () => {
        stubCreateHappyPath();
        txMock.reserva.create.mockRejectedValue(prismaError('P2002', { target: ['clienteId'] }));
        await expect(createReserva(buildCreateBody(), buildUser('ADMINISTRADOR'))).rejects.toThrow(
            /cliente, lote y fecha/i,
        );
    });

    test('P2003 → 409 FK', async () => {
        stubCreateHappyPath();
        txMock.reserva.create.mockRejectedValue(prismaError('P2003'));
        await expectStatus(
            () => createReserva(buildCreateBody(), buildUser('ADMINISTRADOR')),
            409,
        );
    });
});

describe('updateReserva', () => {
    test('inexistente lanza 404', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(null);
        await expectStatus(() => updateReserva(999, { sena: 1 }, buildUser('ADMINISTRADOR')), 404);
    });

    test('reserva consumida por Venta no puede cambiar estado (400, sin escrituras)', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ ventaId: 44, estado: 'ACEPTADA' }),
        );
        await expectStatus(
            () => updateReserva(1, { estado: 'CANCELADA' }, buildUser('ADMINISTRADOR')),
            400,
        );
        expect(prismaMock.$transaction).not.toHaveBeenCalled();
        expect(txMock.reserva.update).not.toHaveBeenCalled();
    });

    // AI-063: la reserva consumida conserva seña, cliente, fechas y estado. Un cambio efectivo de
    // cualquiera rechaza la solicitud completa; el mismo valor reenviado no es un cambio.
    test.each([
        ['seña', { sena: 1 }],
        ['seña eliminada', { sena: null }],
        ['moneda de la seña', { monedaSena: 'ARS' }],
        ['cliente', { clienteId: 16 }],
        ['fecha de reserva', { fechaReserva: '2026-03-02T18:00:00.000Z' }],
        ['plazo', { fechaFinReserva: '2026-03-20T18:00:00.000Z' }],
    ])('reserva consumida: cambio de %s → 409 sin escribir nada', async (_campo, body) => {
        const consumida = buildReservaRow({
            ventaId: 44,
            estado: 'ACEPTADA',
            fechaReserva: new Date(FECHA),
            fechaFinReserva: new Date(FECHA_FIN),
        });
        prismaMock.reserva.findUnique.mockResolvedValue(consumida);
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(consumida);

        await expectStatus(
            () => updateReserva(1, { numero: 'RES-NUEVO', ...body } as any, buildUser('ADMINISTRADOR')),
            409,
        );
        expect(txMock.reserva.update).not.toHaveBeenCalled();
    });

    test('reserva consumida: valores protegidos reenviados sin cambios se ignoran y el número se actualiza', async () => {
        const consumida = buildReservaRow({
            ventaId: 44,
            estado: 'ACEPTADA',
            sena: new Prisma.Decimal('10000.00'),
            monedaSena: 'ARS',
            fechaReserva: new Date(FECHA),
            fechaFinReserva: new Date(FECHA_FIN),
        });
        prismaMock.reserva.findUnique.mockResolvedValue(consumida);
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(consumida);
        txMock.reserva.update.mockResolvedValue(buildReservaRow({ numero: 'RES-NUEVO' }));

        await updateReserva(
            1,
            {
                numero: 'RES-NUEVO',
                sena: 10000,
                monedaSena: 'ARS',
                clienteId: 15,
                estado: 'ACEPTADA' as any,
                fechaReserva: FECHA,
                fechaFinReserva: FECHA_FIN,
            },
            buildUser('ADMINISTRADOR'),
        );

        expect(txMock.reserva.update).toHaveBeenCalledTimes(1);
        expect(txMock.reserva.update.mock.calls[0][0].data).toEqual({ numero: 'RES-NUEVO' });
        // La edición toma el lock del lote antes de decidir (mismo orden que createVenta).
        expect(txMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
            txMock.reserva.findUniqueOrThrow.mock.invocationCallOrder[0],
        );
    });

    test('reserva no consumida al validar pero consumida al tomar el lock: la seña no cambia (409)', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ ventaId: null }));
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow({ ventaId: 44, estado: 'ACEPTADA' }));

        await expectStatus(() => updateReserva(1, { sena: 2 }, buildUser('ADMINISTRADOR')), 409);
        expect(txMock.reserva.update).not.toHaveBeenCalled();
    });

    test('reserva no consumida: la seña se sigue pudiendo modificar', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow());
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow());
        txMock.reserva.update.mockResolvedValue(buildReservaRow({ sena: 1 }));
        await updateReserva(1, { sena: 1 }, buildUser('ADMINISTRADOR'));
        expect(txMock.reserva.update.mock.calls[0][0].data).toEqual({ sena: 1 });
    });

    test.each(['ADMINISTRADOR', 'INMOBILIARIA'])('reserva no consumida: la moneda de la seña se modifica sola (%s)', async (rol) => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow());
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow());
        txMock.reserva.update.mockResolvedValue(buildReservaRow({ monedaSena: 'ARS' }));
        await updateReserva(1, { monedaSena: 'ARS' }, buildUser(rol as any, 5));
        expect(txMock.reserva.update.mock.calls[0][0].data).toEqual({ monedaSena: 'ARS' });
    });

    // AI-080 (revisión del PR #459): la seña que vio el formulario se compara, no se escribe. La
    // concurrencia real se prueba sobre PostgreSQL en reservas.monedaSena.int.test.ts.
    test.each(['ADMINISTRADOR', 'INMOBILIARIA'])('seña esperada vigente: aplica el cambio sin escribir los esperados (%s)', async (rol) => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow());
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow({ sena: new Prisma.Decimal('1000.00'), monedaSena: 'USD', moneda: 'USD' }));
        txMock.reserva.update.mockResolvedValue(buildReservaRow({ sena: 1200 }));
        await updateReserva(1, { sena: 1200, senaEsperada: 1000, monedaSenaEsperada: 'USD' }, buildUser(rol as any, 5));
        expect(txMock.reserva.update.mock.calls[0][0].data).toEqual({ sena: 1200 });
    });

    test.each([
        ['otro importe', { senaEsperada: 900, monedaSenaEsperada: 'USD' }],
        ['otra moneda', { senaEsperada: 1000, monedaSenaEsperada: 'ARS' }],
        ['sin seña', { senaEsperada: null, monedaSenaEsperada: 'USD' }],
    ])('seña esperada desactualizada (%s): 409 sin escribir', async (_caso, esperada) => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow());
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow({ sena: new Prisma.Decimal('1000.00'), monedaSena: 'USD', moneda: 'USD' }));
        await expectStatus(() => updateReserva(1, { sena: 1200, ...esperada } as any, buildUser('ADMINISTRADOR')), 409);
        expect(txMock.reserva.update).not.toHaveBeenCalled();
    });

    // D1: la reserva histórica conserva su inmobiliaria aunque esté ELIMINADO; un update que no la
    // reasigna (reasignar no está permitido) no consulta su estado ni se bloquea.
    test('reserva histórica de una inmobiliaria ELIMINADO: update sin reasignar se aplica', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ inmobiliariaId: 7 }));
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow({ inmobiliariaId: 7 }));
        txMock.reserva.update.mockResolvedValue(buildReservaRow({ inmobiliariaId: 7, sena: 500 }));
        prismaMock.inmobiliaria.findUnique.mockResolvedValue({ id: 7, estadoOperativo: 'ELIMINADO' });

        await updateReserva(1, { sena: 500, inmobiliariaId: 7 }, buildUser('ADMINISTRADOR'));

        expect(txMock.reserva.update).toHaveBeenCalled();
        expect(prismaMock.inmobiliaria.findUnique).not.toHaveBeenCalled();
    });

    test('update parcial convierte fechas a Date y no toca loteId', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow());
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow());
        txMock.reserva.update.mockResolvedValue(buildReservaRow());

        await updateReserva(
            1,
            { fechaReserva: FECHA, sena: 15000, fechaFinReserva: FECHA_FIN },
            buildUser('GESTOR'),
        );
        const data = txMock.reserva.update.mock.calls[0][0].data;
        expect(data.fechaReserva).toEqual(new Date(FECHA));
        expect(data.fechaFinReserva).toEqual(new Date(FECHA_FIN));
        expect(data.sena).toBe(15000);
        expect(data.loteId).toBeUndefined();
    });

    test('no se puede cambiar loteId ni inmobiliariaId', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ loteId: 3, inmobiliariaId: 5 }));
        await expectStatus(
            () => updateReserva(1, { loteId: 99 }, buildUser('ADMINISTRADOR')),
            400,
        );
        await expectStatus(
            () => updateReserva(1, { inmobiliariaId: 9 }, buildUser('ADMINISTRADOR')),
            400,
        );
    });

    test('INMOBILIARIA ajena no puede modificar (403)', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ inmobiliariaId: 5 }));
        await expectStatus(() => updateReserva(1, { sena: 1 }, buildUser('INMOBILIARIA', 9)), 403);
    });

    test('INMOBILIARIA con inmobiliariaId null no modifica una reserva con inmobiliariaId null', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ inmobiliariaId: null }));
        prismaMock.reserva.update.mockResolvedValue(buildReservaRow({ inmobiliariaId: null, sena: 1 }));
        await expectStatus(
            () => updateReserva(1, { sena: 1 }, buildUser('INMOBILIARIA', null)),
            403,
        );
        expect(prismaMock.reserva.update).not.toHaveBeenCalled();
    });

    test('INMOBILIARIA propia puede cancelar ACTIVA y restaura el lote', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'ACTIVA' }));
        stubReservaUpdateWithLoteSync({ estado: 'CANCELADA' });
        await updateReserva(1, { estado: 'CANCELADA' }, buildUser('INMOBILIARIA', 5));
        expect(prismaMock.$transaction).toHaveBeenCalled();
        expect(txMock.reserva.updateMany.mock.calls[0][0].data.estado).toBe('CANCELADA');
        expect(liberarLote).toHaveBeenCalledWith(txMock, 3, { tipo: 'reserva', id: 1 });
    });

    test('INMOBILIARIA no puede cancelar una ACEPTADA (403) aunque la matriz lo permita a ADMIN', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'ACEPTADA' }));
        await expectStatus(
            () => updateReserva(1, { estado: 'CANCELADA' }, buildUser('INMOBILIARIA', 5)),
            403,
        );
    });

    test('INMOBILIARIA propia solo cancela ACTIVA; no puede tocar fechas', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'ACTIVA' }));
        await expectStatus(
            () => updateReserva(1, { estado: 'ACEPTADA' }, buildUser('INMOBILIARIA', 5)),
            400,
        );
        await expectStatus(
            () => updateReserva(1, { fechaReserva: FECHA, sena: 1 }, buildUser('INMOBILIARIA', 5)),
            403,
        );
    });

    test('ACTIVA → CANCELADA restaura el lote', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'ACTIVA' }));
        stubReservaUpdateWithLoteSync({ estado: 'CANCELADA' });

        await updateReserva(1, { estado: 'CANCELADA' }, buildUser('ADMINISTRADOR'));
        expect(prismaMock.$transaction).toHaveBeenCalled();
        expect(liberarLote).toHaveBeenCalledWith(txMock, 3, { tipo: 'reserva', id: 1 });
    });

    test('ACEPTADA → RECHAZADA restaura el lote', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'ACEPTADA' }));
        stubReservaUpdateWithLoteSync({ estado: 'RECHAZADA' });

        await updateReserva(1, { estado: 'RECHAZADA' }, buildUser('ADMINISTRADOR'));
        expect(prismaMock.$transaction).toHaveBeenCalled();
        expect(liberarLote).toHaveBeenCalledWith(txMock, 3, { tipo: 'reserva', id: 1 });
    });

    test.each(['ACTIVA', 'ACEPTADA', 'CONTRAOFERTA'] as const)(
        '%s → EXPIRADA actualiza reserva y restaura el lote',
        async (estadoOrigen) => {
            prismaMock.reserva.findUnique.mockResolvedValue(
                buildReservaRow({
                    estado: estadoOrigen,
                    ventaId: null,
                    loteEstadoAlCrear: 'DISPONIBLE',
                }),
            );
            stubReservaUpdateWithLoteSync({
                estado: 'EXPIRADA',
                loteEstadoAlCrear: 'DISPONIBLE',
            });

            await updateReserva(1, { estado: 'EXPIRADA' }, buildUser('ADMINISTRADOR'));

            expect(prismaMock.$transaction).toHaveBeenCalled();
            expect(txMock.reserva.updateMany.mock.calls[0][0].data.estado).toBe('EXPIRADA');
            expect(liberarLote).toHaveBeenCalledWith(txMock, 3, { tipo: 'reserva', id: 1 });
        },
    );

    test('CONTRAOFERTA no admite cambio manual de estado', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'CONTRAOFERTA' }));
        await expectStatus(
            () => updateReserva(1, { estado: 'CANCELADA' }, buildUser('ADMINISTRADOR')),
            400,
        );
    });

    test('reactivar CANCELADA → ACTIVA exige lote DISPONIBLE/EN_PROMOCION y sin vigencia/prioridad', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'CANCELADA' }));
        prismaMock.lote.findUnique.mockResolvedValue({ estado: 'DISPONIBLE' });
        prismaMock.reserva.findFirst.mockResolvedValue(null);
        prismaMock.prioridad.findFirst.mockResolvedValue(null);
        stubReservaUpdateWithLoteSync({ estado: 'ACTIVA' });

        await updateReserva(1, { estado: 'ACTIVA' }, buildUser('ADMINISTRADOR'));
        expect(prismaMock.$transaction).toHaveBeenCalled();
        // #394: con el lote bloqueado, escritura condicionada de la reserva y del lote.
        expect(txMock.reserva.updateMany).toHaveBeenCalledWith({
            where: { id: 1, estado: 'CANCELADA', ventaId: null },
            data: { estado: 'ACTIVA' },
        });
        expect(txMock.lote.updateMany).toHaveBeenCalledWith({
            where: { id: 3, estado: { in: ['DISPONIBLE', 'EN_PROMOCION'] } },
            data: { estado: 'RESERVADO' },
        });
        expect(txMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(txMock.reserva.updateMany.mock.invocationCallOrder[0]);
    });

    test('#394: reactivación cuyo lote dejó de estar disponible con la transacción abierta → 409', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'CANCELADA' }));
        prismaMock.lote.findUnique.mockResolvedValue({ estado: 'DISPONIBLE' });
        prismaMock.reserva.findFirst.mockResolvedValue(null);
        prismaMock.prioridad.findFirst.mockResolvedValue(null);
        txMock.lote.updateMany.mockResolvedValue({ count: 0 });

        await expectStatus(() => updateReserva(1, { estado: 'ACTIVA' }, buildUser('ADMINISTRADOR')), 409);
    });

    test('#394: reactivación con otra reserva vigente que aparece bajo el lock → 409 sin tocar el lote', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'CANCELADA' }));
        prismaMock.lote.findUnique.mockResolvedValue({ estado: 'DISPONIBLE' });
        prismaMock.reserva.findFirst.mockResolvedValue(null);
        prismaMock.prioridad.findFirst.mockResolvedValue(null);
        txMock.reserva.count.mockResolvedValue(1);

        await expectStatus(() => updateReserva(1, { estado: 'ACTIVA' }, buildUser('ADMINISTRADOR')), 409);
        expect(txMock.lote.updateMany).not.toHaveBeenCalled();
    });

    test('#394: si otra transición confirmó antes (la reserva ya no está en el estado validado) → 409 sin liberar el lote', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'ACTIVA' }));
        txMock.reserva.updateMany.mockResolvedValue({ count: 0 });

        await expectStatus(() => updateReserva(1, { estado: 'EXPIRADA' }, buildUser('ADMINISTRADOR')), 409);
        expect(txMock.reserva.updateMany).toHaveBeenCalledWith({
            where: { id: 1, estado: 'ACTIVA', ventaId: null },
            data: { estado: 'EXPIRADA' },
        });
        expect(liberarLote).not.toHaveBeenCalled();
    });

    test('no se reactiva si hay otra reserva vigente (409)', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'CANCELADA' }));
        prismaMock.lote.findUnique.mockResolvedValue({ estado: 'DISPONIBLE' });
        prismaMock.reserva.findFirst.mockResolvedValue({ id: 2 });
        await expectStatus(
            () => updateReserva(1, { estado: 'ACTIVA' }, buildUser('ADMINISTRADOR')),
            409,
        );
    });

    test('no se reactiva si el lote tiene prioridad activa (409)', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'CANCELADA' }));
        prismaMock.lote.findUnique.mockResolvedValue({ estado: 'DISPONIBLE' });
        prismaMock.reserva.findFirst.mockResolvedValue(null);
        prismaMock.prioridad.findFirst.mockResolvedValue({ id: 8 });
        await expectStatus(
            () => updateReserva(1, { estado: 'ACTIVA' }, buildUser('ADMINISTRADOR')),
            409,
        );
    });

    test('P2025 en update se mapea a 404', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow());
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow());
        txMock.reserva.update.mockRejectedValue(prismaError('P2025'));
        await expectStatus(
            () => updateReserva(1, { sena: 2 }, buildUser('ADMINISTRADOR')),
            404,
        );
    });
});

describe('eliminarReserva (soft delete — endpoint productivo)', () => {
    test('404 si no existe', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(null);
        await expectStatus(() => eliminarReserva(9, buildUser('ADMINISTRADOR')), 404, 'statusCode');
    });

    test('INMOBILIARIA ajena recibe 403', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ estado: 'CANCELADA', inmobiliariaId: 5 }),
        );
        await expectStatus(
            () => eliminarReserva(1, buildUser('INMOBILIARIA', 9)),
            403,
            'statusCode',
        );
    });

    test('INMOBILIARIA sin inmobiliariaId no elimina una reserva ajena', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ estado: 'CANCELADA', inmobiliariaId: 5 }),
        );
        prismaMock.reserva.update.mockResolvedValue(
            buildReservaRow({ estado: 'CANCELADA', estadoOperativo: 'ELIMINADO', inmobiliariaId: 5 }),
        );
        await expectStatus(
            () => eliminarReserva(1, buildUser('INMOBILIARIA', null)),
            403,
            'statusCode',
        );
        expect(prismaMock.reserva.update).not.toHaveBeenCalled();
    });

    test('ya ELIMINADA lanza 409', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ estado: 'CANCELADA', estadoOperativo: 'ELIMINADO' }),
        );
        await expectStatus(
            () => eliminarReserva(1, buildUser('ADMINISTRADOR')),
            409,
            'statusCode',
        );
    });

    test('ACTIVA no se puede soft-delete (409) y no toca el lote', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'ACTIVA' }));
        await expectStatus(
            () => eliminarReserva(1, buildUser('ADMINISTRADOR')),
            409,
            'statusCode',
        );
        expectLoteSinEscrituras();
    });

    test('CANCELADA pasa a ELIMINADO sin side effect de lote', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ estado: 'CANCELADA' }));
        prismaMock.reserva.update.mockResolvedValue(
            buildReservaRow({ estado: 'CANCELADA', estadoOperativo: 'ELIMINADO' }),
        );
        const row = await eliminarReserva(1, buildUser('GESTOR'));
        expect(prismaMock.reserva.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: 1 },
                data: { estadoOperativo: 'ELIMINADO' },
            }),
        );
        expect(row.estadoOperativo).toBe('ELIMINADO');
        expectLoteSinEscrituras();
    });
});

describe('reactivarReserva', () => {
    test('404 si no existe', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(null);
        await expectStatus(() => reactivarReserva(1, buildUser('ADMINISTRADOR')), 404, 'statusCode');
    });

    test('INMOBILIARIA ajena 403', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ estadoOperativo: 'ELIMINADO', inmobiliariaId: 5 }),
        );
        await expectStatus(
            () => reactivarReserva(1, buildUser('INMOBILIARIA', 9)),
            403,
            'statusCode',
        );
    });

    test('INMOBILIARIA sin inmobiliariaId no reactiva una reserva ajena', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ estadoOperativo: 'ELIMINADO', inmobiliariaId: 5 }),
        );
        prismaMock.reserva.update.mockResolvedValue(
            buildReservaRow({ estadoOperativo: 'OPERATIVO', inmobiliariaId: 5 }),
        );
        await expectStatus(
            () => reactivarReserva(1, buildUser('INMOBILIARIA', null)),
            403,
            'statusCode',
        );
        expect(prismaMock.reserva.update).not.toHaveBeenCalled();
    });

    test('ya OPERATIVA lanza 409', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ estadoOperativo: 'OPERATIVO' }),
        );
        await expectStatus(
            () => reactivarReserva(1, buildUser('ADMINISTRADOR')),
            409,
            'statusCode',
        );
    });

    test('reactiva solo estadoOperativo, sin tocar lote', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ estadoOperativo: 'ELIMINADO' }),
        );
        prismaMock.reserva.update.mockResolvedValue(buildReservaRow({ estadoOperativo: 'OPERATIVO' }));
        await reactivarReserva(1, buildUser('INMOBILIARIA', 5));
        expect(prismaMock.reserva.update.mock.calls[0][0].data).toEqual({
            estadoOperativo: 'OPERATIVO',
        });
        expectLoteSinEscrituras();
    });
});

describe('ofertas', () => {
    test('getOfertasByReservaId lista por reservaId', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ id: 7 }));
        prismaMock.ofertaReserva.findMany.mockResolvedValue([{ id: 1, monto: 100000 }]);
        const rows = await getOfertasByReservaId(7, buildUser('ADMINISTRADOR'));
        expect(rows).toHaveLength(1);
        expect(prismaMock.ofertaReserva.findMany).toHaveBeenCalledWith({
            where: { reservaId: 7 },
            orderBy: { createdAt: 'desc' },
        });
    });

    test('INMOBILIARIA propia lista ofertas de su reserva', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ id: 7, inmobiliariaId: 5 }));
        prismaMock.ofertaReserva.findMany.mockResolvedValue([{ id: 1, monto: 100000 }]);
        const rows = await getOfertasByReservaId(7, buildUser('INMOBILIARIA', 5));
        expect(rows).toHaveLength(1);
        expect(prismaMock.ofertaReserva.findMany).toHaveBeenCalledWith({
            where: { reservaId: 7 },
            orderBy: { createdAt: 'desc' },
        });
    });

    test('INMOBILIARIA no lee ofertas de otro tenant', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ id: 7, inmobiliariaId: 5 }));
        prismaMock.ofertaReserva.findMany.mockResolvedValue([{ id: 1, monto: 100000 }]);
        await expectStatus(() => getOfertasByReservaId(7, buildUser('INMOBILIARIA', 9)), 403);
        expect(prismaMock.ofertaReserva.findMany).not.toHaveBeenCalled();
    });

    test('INMOBILIARIA sin inmobiliariaId no lee ofertas', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(buildReservaRow({ id: 7, inmobiliariaId: 5 }));
        prismaMock.ofertaReserva.findMany.mockResolvedValue([{ id: 1, monto: 100000 }]);
        await expectStatus(() => getOfertasByReservaId(7, buildUser('INMOBILIARIA', null)), 403);
        expect(prismaMock.ofertaReserva.findMany).not.toHaveBeenCalled();
    });

    test('reserva inexistente no lista ofertas', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(null);
        prismaMock.ofertaReserva.findMany.mockResolvedValue([]);
        await expectStatus(() => getOfertasByReservaId(7, buildUser('ADMINISTRADOR')), 404);
        expect(prismaMock.ofertaReserva.findMany).not.toHaveBeenCalled();
    });

    test('user undefined no lista ofertas', async () => {
        prismaMock.ofertaReserva.findMany.mockResolvedValue([{ id: 1, monto: 100000 }]);
        await expectStatus(() => getOfertasByReservaId(7, undefined), 403);
        expect(prismaMock.ofertaReserva.findMany).not.toHaveBeenCalled();
    });

    test('createOferta reserva inexistente lanza Error genérico', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(null);
        await expect(
            createOfertaReserva(1, { monto: 1, action: 'ACEPTAR' }, buildUser('ADMINISTRADOR')),
        ).rejects.toThrow('Reserva no encontrada');
    });

    test('ACEPTAR persiste oferta y pasa la reserva a ACEPTADA', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ inmobiliaria: { id: 5, nombre: 'Norte' } }),
        );
        txMock.ofertaReserva.create.mockResolvedValue({ id: 2, monto: 110000 });
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow({ estado: 'ACEPTADA' }));

        await createOfertaReserva(
            1,
            { monto: 110000, motivo: 'ok', action: 'ACEPTAR' },
            buildUser('ADMINISTRADOR'),
        );
        expect(txMock.ofertaReserva.create.mock.calls[0][0].data).toEqual(
            expect.objectContaining({
                reservaId: 1,
                monto: 110000,
                motivo: 'ok',
                nombreEfector: 'La Federala',
                ownerType: 'CCLF',
            }),
        );
        expect(txMock.reserva.updateMany.mock.calls[0][0].data).toEqual({
            ofertaActual: 110000,
            estado: 'ACEPTADA',
        });
        expectLoteSinEscrituras();
        expect(liberarLote).not.toHaveBeenCalled();
    });

    test('ACEPTAR desde CONTRAOFERTA pasa a ACEPTADA sin restaurar el lote', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({
                estado: 'CONTRAOFERTA',
                inmobiliaria: { id: 5, nombre: 'Norte' },
            }),
        );
        txMock.ofertaReserva.create.mockResolvedValue({ id: 5, monto: 110000 });
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow({ estado: 'ACEPTADA' }));

        await createOfertaReserva(
            1,
            { monto: 110000, motivo: 'ok', action: 'ACEPTAR' },
            buildUser('ADMINISTRADOR'),
        );

        expect(txMock.reserva.updateMany.mock.calls[0][0].data.estado).toBe('ACEPTADA');
        expectLoteSinEscrituras();
        expect(liberarLote).not.toHaveBeenCalled();
    });

    test('#394: si la reserva cambió antes de registrar la oferta (p. ej. expiró) → 409 sin crear la oferta', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ estado: 'CONTRAOFERTA', inmobiliaria: { id: 5, nombre: 'Norte' } }),
        );
        txMock.reserva.updateMany.mockResolvedValue({ count: 0 });

        await expectStatus(
            () => createOfertaReserva(1, { monto: 110000, motivo: 'ok', action: 'ACEPTAR' }, buildUser('ADMINISTRADOR')),
            409,
        );
        expect(txMock.reserva.updateMany).toHaveBeenCalledWith({
            where: { id: 1, estado: 'CONTRAOFERTA', ventaId: null },
            data: { ofertaActual: 110000, estado: 'ACEPTADA' },
        });
        expect(txMock.ofertaReserva.create).not.toHaveBeenCalled();
        expect(liberarLote).not.toHaveBeenCalled();
    });

    test('CONTRAOFERTAR desde ACTIVA no restaura el lote', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({
                estado: 'ACTIVA',
                inmobiliaria: { id: 5, nombre: 'Norte' },
            }),
        );
        txMock.ofertaReserva.create.mockResolvedValue({ id: 6 });
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow({ estado: 'CONTRAOFERTA' }));

        await createOfertaReserva(
            1,
            { monto: 95000, motivo: 'contra', action: 'CONTRAOFERTAR' },
            buildUser('INMOBILIARIA', 5),
        );

        expect(txMock.reserva.updateMany.mock.calls[0][0].data.estado).toBe('CONTRAOFERTA');
        expectLoteSinEscrituras();
        expect(liberarLote).not.toHaveBeenCalled();
    });

    test('RECHAZAR marca RECHAZADA; otro action es CONTRAOFERTA', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ inmobiliaria: { id: 5, nombre: 'Norte' } }),
        );
        txMock.ofertaReserva.create.mockResolvedValue({ id: 3 });
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow());

        await createOfertaReserva(
            1,
            { monto: 90000, motivo: 'no', action: 'RECHAZAR' },
            buildUser('GESTOR'),
        );
        expect(txMock.reserva.updateMany.mock.calls[0][0].data.estado).toBe('RECHAZADA');

        await createOfertaReserva(
            1,
            { monto: 95000, motivo: 'contra', action: 'CONTRAOFERTAR' },
            buildUser('INMOBILIARIA', 5),
        );
        expect(txMock.reserva.updateMany.mock.calls[1][0].data.estado).toBe('CONTRAOFERTA');
        expect(txMock.ofertaReserva.create.mock.calls[1][0].data).toEqual(
            expect.objectContaining({
                nombreEfector: 'Norte',
                efectorId: 5,
                ownerType: 'INMOBILIARIA',
            }),
        );
    });

    test.each(['ACTIVA', 'CONTRAOFERTA'] as const)(
        'RECHAZAR desde %s marca RECHAZADA y restaura el lote',
        async (estadoOrigen) => {
            prismaMock.reserva.findUnique.mockResolvedValue(
                buildReservaRow({
                    estado: estadoOrigen,
                    loteEstadoAlCrear: 'DISPONIBLE',
                    inmobiliaria: { id: 5, nombre: 'Norte' },
                }),
            );
            txMock.ofertaReserva.create.mockResolvedValue({ id: 4 });
            txMock.reserva.findUniqueOrThrow.mockResolvedValue(
                buildReservaRow({ estado: 'RECHAZADA', loteEstadoAlCrear: 'DISPONIBLE' }),
            );

            await createOfertaReserva(
                1,
                { monto: 100000, motivo: 'no', action: 'RECHAZAR' },
                buildUser('ADMINISTRADOR'),
            );

            expect(prismaMock.$transaction).toHaveBeenCalled();
            expect(txMock.ofertaReserva.create).toHaveBeenCalled();
            expect(txMock.reserva.updateMany.mock.calls[0][0].data.estado).toBe('RECHAZADA');
            expect(liberarLote).toHaveBeenCalledWith(txMock, 3, { tipo: 'reserva', id: 1 });
        },
    );

    test('ACEPTADA + RECHAZAR crea oferta, marca RECHAZADA y libera el lote en la misma tx (sin usar loteEstadoAlCrear)', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({
                estado: 'ACEPTADA',
                ventaId: null,
                loteEstadoAlCrear: 'EN_PROMOCION',
                inmobiliaria: { id: 5, nombre: 'Norte' },
            }),
        );
        txMock.ofertaReserva.create.mockResolvedValue({ id: 5 });
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(
            buildReservaRow({ estado: 'RECHAZADA', loteEstadoAlCrear: 'EN_PROMOCION' }),
        );

        await createOfertaReserva(
            1,
            { monto: 100000, motivo: 'no', action: 'RECHAZAR' },
            buildUser('GESTOR'),
        );

        expect(prismaMock.$transaction).toHaveBeenCalled();
        expect(txMock.reserva.updateMany.mock.calls[0][0].data.estado).toBe('RECHAZADA');
        expect(liberarLote).toHaveBeenCalledWith(txMock, 3, { tipo: 'reserva', id: 1 });
    });

    test.each(['CANCELADA', 'RECHAZADA', 'EXPIRADA'] as const)(
        'no crea oferta sobre reserva %s',
        async (estadoTerminal) => {
            prismaMock.reserva.findUnique.mockResolvedValue(
                buildReservaRow({ estado: estadoTerminal, ventaId: null }),
            );

            await expectStatus(
                () => createOfertaReserva(
                    1,
                    { monto: 100000, motivo: 'x', action: 'CONTRAOFERTAR' },
                    buildUser('ADMINISTRADOR'),
                ),
                400,
            );

            expect(prismaMock.$transaction).not.toHaveBeenCalled();
            expect(txMock.ofertaReserva.create).not.toHaveBeenCalled();
            expect(txMock.reserva.updateMany).not.toHaveBeenCalled();
        },
    );

    test('no crea oferta si la reserva fue consumida por una venta', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ estado: 'ACEPTADA', ventaId: 44 }),
        );

        await expectStatus(
            () => createOfertaReserva(
                1,
                { monto: 100000, action: 'CONTRAOFERTAR' },
                buildUser('ADMINISTRADOR'),
            ),
            400,
        );

        expect(prismaMock.$transaction).not.toHaveBeenCalled();
        expect(txMock.ofertaReserva.create).not.toHaveBeenCalled();
        expect(txMock.reserva.updateMany).not.toHaveBeenCalled();
    });

    test('INMOBILIARIA no crea oferta sobre reserva de otro tenant', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ inmobiliariaId: 5, inmobiliaria: { id: 5, nombre: 'Norte' } }),
        );
        txMock.ofertaReserva.create.mockResolvedValue({ id: 2, monto: 110000 });
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow({ estado: 'CONTRAOFERTA' }));

        await expectStatus(
            () => createOfertaReserva(
                1,
                { monto: 110000, action: 'CONTRAOFERTAR' },
                buildUser('INMOBILIARIA', 9),
            ),
            403,
        );
        expect(prismaMock.$transaction).not.toHaveBeenCalled();
        expect(txMock.ofertaReserva.create).not.toHaveBeenCalled();
        expect(txMock.reserva.updateMany).not.toHaveBeenCalled();
        expect(prismaMock.reserva.update).not.toHaveBeenCalled();
    });

    test('INMOBILIARIA sin inmobiliariaId no crea oferta', async () => {
        prismaMock.reserva.findUnique.mockResolvedValue(
            buildReservaRow({ inmobiliariaId: 5, inmobiliaria: { id: 5, nombre: 'Norte' } }),
        );
        txMock.ofertaReserva.create.mockResolvedValue({ id: 2, monto: 110000 });
        txMock.reserva.findUniqueOrThrow.mockResolvedValue(buildReservaRow({ estado: 'CONTRAOFERTA' }));

        await expectStatus(
            () => createOfertaReserva(
                1,
                { monto: 110000, action: 'CONTRAOFERTAR' },
                buildUser('INMOBILIARIA', null),
            ),
            403,
        );
        expect(prismaMock.$transaction).not.toHaveBeenCalled();
        expect(txMock.ofertaReserva.create).not.toHaveBeenCalled();
        expect(txMock.reserva.updateMany).not.toHaveBeenCalled();
    });
});
