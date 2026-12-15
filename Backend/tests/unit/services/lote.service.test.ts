jest.mock('../../../src/config/prisma', () =>
    require('../../support/mocks/prisma').lotePrismaMock,
);

jest.mock('../../../src/domain/loteState/loteState.effects', () => ({
    cancelActivesOnNoDisponible: jest.fn(),
}));

import {
    createLote,
    deleteLote,
    MENSAJE_LOTE_CON_ASOCIACIONES,
    MENSAJE_PARTIDA_REPETIDA,
    getAllLotes,
    getLoteById,
    updatedLote,
} from '../../../src/services/lote.service';
import { cancelActivesOnNoDisponible } from '../../../src/domain/loteState/loteState.effects';
import { Prisma } from '../../../src/generated/prisma';
import { lotePrismaMock as prismaMock, resetPrismaMock } from '../../support/mocks/prisma';

const cancelActives = cancelActivesOnNoDisponible as jest.Mock;

afterEach(() => {
    resetPrismaMock(prismaMock);
    cancelActives.mockReset();
});

function buildInquilino(overrides: Record<string, unknown> = {}) {
    return {
        id: 20,
        nombre: 'Ana',
        apellido: 'Perez',
        razonSocial: null,
        identificadorTipo: 'DNI',
        identificadorValor: '30111222',
        ...overrides,
    };
}

function buildAlquilerActivo(overrides: Record<string, unknown> = {}) {
    return {
        id: 50,
        loteId: 1,
        inquilinoId: 20,
        estado: 'ACTIVO',
        fechaInicio: new Date('2026-02-01T10:00:00.000Z'),
        fechaFin: null,
        inquilino: buildInquilino(),
        ...overrides,
    };
}

function buildPrismaLote(overrides: Record<string, unknown> = {}) {
    return {
        id: 1,
        numero: 16,
        mapId: 'Lote16-3',
        tipo: 'LOTE_VENTA',
        descripcion: 'Lote esquinero con servicios',
        estado: 'DISPONIBLE',
        subestado: 'EN_CONSTRUCCION',
        fondo: new Prisma.Decimal('35.50'),
        frente: new Prisma.Decimal('20.75'),
        numPartido: 62,
        partida: null,
        superficie: new Prisma.Decimal('480.33'),
        alquiler: false,
        deuda: false,
        precio: new Prisma.Decimal('125000.50'),
        nombreEspacioComun: null,
        capacidad: null,
        fraccionId: 3,
        propietarioId: 7,
        ubicacionId: 5,
        inquilinoId: null,
        inquilino: null,
        alquileres: [],
        promociones: [],
        prioridad: [],
        Venta: [{ id: 11 }],
        reserva: [{ id: 21 }],
        createdAt: new Date('2025-10-01T10:00:00.000Z'),
        updateAt: null,
        ...overrides,
    };
}

function stubList(lotes: unknown[]) {
    prismaMock.lote.findMany.mockResolvedValue(lotes);
}

function listWhere() {
    return prismaMock.lote.findMany.mock.calls[0][0].where;
}

function buildCreatePayload(overrides: Record<string, unknown> = {}) {
    return {
        tipo: 'Lote Venta',
        estado: 'Disponible',
        subestado: 'En Construccion',
        numero: 16,
        precio: 125000.5,
        fraccionId: 3,
        propietarioId: 7,
        ...overrides,
    };
}

function stubCreateLookups(fraccion: { numero: number } | null = { numero: 3 }, existing: unknown = null) {
    prismaMock.fraccion.findUnique.mockResolvedValue(fraccion);
    prismaMock.lote.findFirst.mockResolvedValue(existing);
}

/** $queryRaw de la transacción: lock del lote o relectura de la persona inquilina (PR #426). */
function stubRawEnTransaccion(loteBloqueado: Record<string, unknown>, persona: Record<string, unknown> | null) {
    prismaMock.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) =>
        sql.join('').includes('"Persona"') ? (persona ? [persona] : []) : [loteBloqueado]);
}

function stubLoteActual(estado = 'DISPONIBLE', extra: Record<string, unknown> = {}) {
    prismaMock.lote.findUnique.mockResolvedValue({
        id: 1,
        estado,
        ubicacion: { id: 5, calle: 'MACA', numero: 10 },
        ...extra,
    });
    // Mismo estado leído con el lote bloqueado dentro de la transacción de updatedLote; la persona
    // inquilina releída con FOR SHARE (PR #426) sigue OPERATIVO salvo que el test diga otra cosa.
    stubRawEnTransaccion({ estado, precio: null }, { estadoOperativo: 'OPERATIVO' });
    // Sin operaciones vigentes ni alquileres activos, salvo que el test diga otra cosa.
    prismaMock.venta.count.mockResolvedValue(0);
    prismaMock.reserva.count.mockResolvedValue(0);
    prismaMock.prioridad.count.mockResolvedValue(0);
    prismaMock.promocion.count.mockResolvedValue(0);
    prismaMock.alquiler.findMany.mockResolvedValue([]);
}

async function expectStatus(fn: () => Promise<unknown>, statusCode: number) {
    let thrown: unknown;
    try {
        await fn();
    } catch (error) {
        thrown = error;
    }
    expect(thrown).toBeDefined();
    expect(thrown).toEqual(expect.objectContaining({ statusCode }));
}

describe('getAllLotes', () => {
    test('enriquece lote sin alquiler activo como NO_ALQUILADO', async () => {
        stubList([buildPrismaLote()]);

        const result = await getAllLotes();
        const lote = result.lotes[0];

        expect(result.lotes).toHaveLength(1);
        expect(lote.ocupacion).toBe('NO_ALQUILADO');
        expect(lote.alquilerActivo).toBeNull();
        expect(lote.inquilino).toBeNull();
        expect(lote.inquilinoId).toBeNull();
    });

    test('enriquece lote con alquiler activo como ALQUILADO y expone inquilino del alquiler', async () => {
        const alquiler = buildAlquilerActivo();
        stubList([
            buildPrismaLote({
                alquileres: [alquiler],
                inquilino: buildInquilino({ id: 99, nombre: 'Legacy' }),
                inquilinoId: 99,
            }),
        ]);

        const lote = (await getAllLotes()).lotes[0];

        expect(lote.ocupacion).toBe('ALQUILADO');
        expect(lote.alquilerActivo).toEqual({
            id: alquiler.id,
            inquilino: alquiler.inquilino,
            fechaInicio: alquiler.fechaInicio,
        });
        expect(lote.inquilino).toEqual(alquiler.inquilino);
        expect(lote.inquilinoId).toBe(20);
    });

    test.each([
        [{ estado: 'Disponible' }, { estado: 'DISPONIBLE' }],
        [
            { estado: ['Disponible', 'En Promoción'] },
            { estado: { in: ['DISPONIBLE', 'EN_PROMOCION'] } },
        ],
        [{ subestado: 'En Construccion' }, { subestado: 'EN_CONSTRUCCION' }],
        [{ tipo: 'Lote Venta' }, { tipo: 'LOTE_VENTA' }],
        // #427: principal o copropietario
        [{ propietarioId: '7' }, { OR: [{ propietarioId: 7 }, { copropietarios: { some: { id: 7 } } }] }],
        [{ ubicacionId: 5 }, { ubicacionId: 5 }],
        [{ partida: '0123' }, { partida: { contains: '0123' } }], // #429
        [{ deudor: true }, { deuda: true }],
        [{ deudor: 'false' }, { deuda: false }],
    ])('filtro %j se traduce a Prisma %j', async (query, expectedWhere) => {
        stubList([]);
        await getAllLotes(query);
        expect(listWhere()).toEqual(expect.objectContaining(expectedWhere));
    });

    test('filtro estado=Alquilado no se aplica: ALQUILADO no es estado operativo', async () => {
        stubList([]);
        await getAllLotes({ estado: 'Alquilado' });
        expect(listWhere().estado).toBeUndefined();
    });

    test('label de estado no reconocido se ignora silenciosamente', async () => {
        stubList([]);
        await getAllLotes({ estado: 'NoExiste' });
        expect(listWhere().estado).toBeUndefined();
    });

    test('ocupacion=ALQUILADO deja solo lotes con alquiler activo y total post-filtro', async () => {
        stubList([
            buildPrismaLote({ id: 1, alquileres: [buildAlquilerActivo()] }),
            buildPrismaLote({ id: 2, alquileres: [] }),
        ]);

        const result = await getAllLotes({ ocupacion: 'ALQUILADO' });

        expect(result.lotes).toHaveLength(1);
        expect(result.lotes[0].id).toBe(1);
        expect(result.total).toBe(1);
        expect(prismaMock.lote.count).not.toHaveBeenCalled();
    });

    test('ocupacion=NO_ALQUILADO deja solo lotes sin alquiler activo', async () => {
        stubList([
            buildPrismaLote({ id: 1, alquileres: [buildAlquilerActivo()] }),
            buildPrismaLote({ id: 2, alquileres: [] }),
        ]);

        const result = await getAllLotes({ ocupacion: 'NO_ALQUILADO' });
        expect(result.lotes.map((l: { id: number }) => l.id)).toEqual([2]);
        expect(result.total).toBe(1);
    });

    test('TECNICO no recibe deuda ni relaciones de venta/reserva', async () => {
        stubList([
            buildPrismaLote({
                deuda: true,
                Venta: [{ id: 11 }],
                venta: [{ id: 12 }],
                ventas: [{ id: 13 }],
                reserva: [{ id: 21 }],
                Reserva: [{ id: 22 }],
                reservas: [{ id: 23 }],
            }),
        ]);

        const lote = (await getAllLotes({}, 'TECNICO')).lotes[0];
        for (const field of [
            'deuda',
            'Venta',
            'venta',
            'ventas',
            'reserva',
            'Reserva',
            'reservas',
        ]) {
            expect(lote).not.toHaveProperty(field);
        }
    });
});

describe('getLoteById', () => {
    test('devuelve lote existente sin alquiler enriquecido como NO_ALQUILADO', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(buildPrismaLote());

        const result = await getLoteById(1);

        expect(prismaMock.lote.findUnique).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: 1 } }),
        );
        expect(result).toEqual(
            expect.objectContaining({
                id: 1,
                ocupacion: 'NO_ALQUILADO',
                alquilerActivo: null,
            }),
        );
    });

    test('devuelve lote con alquiler activo enriquecido como ALQUILADO', async () => {
        const alquiler = buildAlquilerActivo();
        prismaMock.lote.findUnique.mockResolvedValue(buildPrismaLote({ alquileres: [alquiler] }));

        const result = await getLoteById(1);
        expect(result.ocupacion).toBe('ALQUILADO');
        expect(result.alquilerActivo).toEqual(expect.objectContaining({ id: 50 }));
        expect(result.inquilinoId).toBe(20);
    });

    test('TECNICO recibe versión sanitizada', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(buildPrismaLote({ deuda: true }));
        const result = await getLoteById(1, 'TECNICO');
        expect(result).not.toHaveProperty('deuda');
        expect(result).not.toHaveProperty('Venta');
        expect(result).not.toHaveProperty('reserva');
    });

    test('inexistente lanza 404', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(null);
        await expect(getLoteById(999)).rejects.toThrow('Lote no encontrado');
        await expectStatus(() => getLoteById(999), 404);
    });
});

describe('partida inmobiliaria (#429)', () => {
    test('crear sin partida: no la exige ni la inventa', async () => {
        stubCreateLookups();
        prismaMock.lote.create.mockResolvedValue(buildPrismaLote());

        const lote = await createLote(buildCreatePayload());

        expect(prismaMock.lote.create.mock.calls[0][0].data.partida).toBeUndefined();
        expect(lote.partida).toBeNull();
    });

    test('crear con partida la persiste como texto, aparte de numPartido', async () => {
        stubCreateLookups();
        prismaMock.lote.create.mockResolvedValue(buildPrismaLote({ partida: '062-012345-6' }));

        const lote = await createLote(buildCreatePayload({ numPartido: 62, partida: '062-012345-6' }));

        expect(prismaMock.lote.create.mock.calls[0][0].data).toMatchObject({ numPartido: 62, partida: '062-012345-6' });
        expect(lote.partida).toBe('062-012345-6');
    });

    test.each([['agregarla', '062-012345-6'], ['borrarla', null]])('editar para %s escribe solo la partida', async (_caso, partida) => {
        stubLoteActual();
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote({ partida }));

        const lote: any = await updatedLote(1, { partida }, 'GESTOR');

        expect(prismaMock.lote.update.mock.calls[0][0].data).toEqual({ partida });
        expect(lote.partida).toBe(partida);
    });

    test('TECNICO no puede editarla: 403', async () => {
        await expectStatus(() => updatedLote(1, { partida: '1' }, 'TECNICO'), 403);
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    describe('partida única dentro de su partido', () => {
        const p2002 = (target: unknown) =>
            new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test', meta: { target } });
        const crear = (e: Error) => {
            stubCreateLookups();
            prismaMock.lote.create.mockRejectedValue(e);
            return createLote(buildCreatePayload({ partida: '234567' }));
        };
        const editar = (e: Error) => {
            stubLoteActual();
            prismaMock.lote.update.mockRejectedValue(e);
            return updatedLote(1, { numPartido: 55 }, 'GESTOR');
        };

        test.each([['crear', crear], ['editar', editar]])('%s: el choque del índice responde 409 con su mensaje', async (_caso, accion) => {
            for (const target of [['numPartido', 'partida'], 'Lote_numPartido_partida_key']) {
                await expect(accion(p2002(target))).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_PARTIDA_REPETIDA });
            }
        });

        test.each([['crear', crear], ['editar', editar]])('%s: otra unicidad (mapId) se propaga sin traducir', async (_caso, accion) => {
            const otro = p2002(['mapId']);
            await expect(accion(otro)).rejects.toBe(otro);
        });
    });

    test('la búsqueda por partida se combina con el filtro de propietario (no lo reemplaza)', async () => {
        stubList([]);
        await getAllLotes({ partida: '0123', propietarioId: 7 });
        expect(listWhere()).toEqual({
            OR: [{ propietarioId: 7 }, { copropietarios: { some: { id: 7 } } }],
            partida: { contains: '0123' },
        });
    });
});

describe('createLote', () => {
    test.each(['Reservado', 'Vendido', 'En Promoción', 'Con Prioridad'])(
        'estado inicial %s: 400 antes de cualquier consulta o escritura (alta habitual: Disponible o No Disponible)',
        async (estado) => {
            await expect(createLote(buildCreatePayload({ estado }))).rejects.toMatchObject({
                statusCode: 400, message: expect.stringMatching(/Disponible o No Disponible/),
            });
            expect(prismaMock.fraccion.findUnique).not.toHaveBeenCalled();
            expect(prismaMock.lote.create).not.toHaveBeenCalled();
        },
    );

    test('Lote Venta sin precio lanza 400', async () => {
        await expect(createLote(buildCreatePayload({ precio: null }))).rejects.toThrow(
            /precio es obligatorio/i,
        );
        await expectStatus(() => createLote(buildCreatePayload({ precio: undefined })), 400);
        expect(prismaMock.lote.create).not.toHaveBeenCalled();
    });

    test('Espacio Comun con precio lanza 400', async () => {
        await expect(
            createLote(buildCreatePayload({ tipo: 'Espacio Comun', precio: 5000 })),
        ).rejects.toThrow(/precio no aplica/i);
        expect(prismaMock.lote.create).not.toHaveBeenCalled();
    });

    test('Lote Venta válido crea con mappings DTO → Prisma', async () => {
        stubCreateLookups();
        prismaMock.lote.create.mockResolvedValue(buildPrismaLote());

        const result = await createLote(buildCreatePayload({ ubicacionId: 5 }));
        const data = prismaMock.lote.create.mock.calls[0][0].data;

        expect(result.id).toBe(1);
        expect(data.tipo).toBe('LOTE_VENTA');
        expect(data.estado).toBe('DISPONIBLE');
        expect(data.subestado).toBe('EN_CONSTRUCCION');
        expect(data.numero).toBe(16);
        expect(data.fraccion).toEqual({ connect: { id: 3 } });
        expect(data.propietario).toEqual({ connect: { id: 7 } });
        expect(data.ubicacion).toEqual({ connect: { id: 5 } });
    });

    test('Espacio Comun válido se crea sin precio', async () => {
        stubCreateLookups();
        prismaMock.lote.create.mockResolvedValue(buildPrismaLote({ tipo: 'ESPACIO_COMUN' }));

        await createLote(
            buildCreatePayload({ tipo: 'Espacio Comun', precio: undefined, nombreEspacioComun: 'Salón' }),
        );
        expect(prismaMock.lote.create.mock.calls[0][0].data.tipo).toBe('ESPACIO_COMUN');
        expect(prismaMock.lote.create.mock.calls[0][0].data.precio).toBeUndefined();
    });

    test('sin numero ni numeroLote lanza 400', async () => {
        await expectStatus(
            () => createLote(buildCreatePayload({ numero: undefined, numeroLote: undefined })),
            400,
        );
    });

    test('acepta fallback legacy numeroLote', async () => {
        stubCreateLookups();
        prismaMock.lote.create.mockResolvedValue(buildPrismaLote({ numero: 8 }));

        await createLote(buildCreatePayload({ numero: undefined, numeroLote: 8 }));
        expect(prismaMock.lote.create.mock.calls[0][0].data.numero).toBe(8);
    });

    test('fracción inexistente lanza 404', async () => {
        stubCreateLookups(null);
        await expectStatus(() => createLote(buildCreatePayload()), 404);
        expect(prismaMock.lote.create).not.toHaveBeenCalled();
    });

    test('mismo número en la misma fracción lanza 409', async () => {
        stubCreateLookups({ numero: 3 }, { id: 99, mapId: 'Lote16-3' });

        await expect(createLote(buildCreatePayload())).rejects.toThrow(/ya existe un lote/i);
        await expectStatus(() => createLote(buildCreatePayload()), 409);
        expect(prismaMock.lote.findFirst).toHaveBeenCalledWith({
            where: { numero: 16, fraccionId: 3 },
            select: { id: true, mapId: true },
        });
        expect(prismaMock.lote.create).not.toHaveBeenCalled();
    });

    test('mapId provisto se conserva', async () => {
        stubCreateLookups();
        prismaMock.lote.create.mockResolvedValue(buildPrismaLote());
        await createLote(buildCreatePayload({ mapId: 'CUSTOM-1' }));
        expect(prismaMock.lote.create.mock.calls[0][0].data.mapId).toBe('CUSTOM-1');
    });

    test.each([undefined, '', '   '])(
        'sin mapId usable (%j) genera Lote{numero}-{fraccion}',
        async (mapId) => {
            stubCreateLookups({ numero: 3 });
            prismaMock.lote.create.mockResolvedValue(buildPrismaLote());
            await createLote(buildCreatePayload({ mapId }));
            expect(prismaMock.lote.create.mock.calls[0][0].data.mapId).toBe('Lote16-3');
        },
    );

    test('deuda omitted default false; deuda explícita se respeta', async () => {
        stubCreateLookups();
        prismaMock.lote.create.mockResolvedValue(buildPrismaLote());

        await createLote(buildCreatePayload({ deuda: undefined }));
        expect(prismaMock.lote.create.mock.calls[0][0].data.deuda).toBe(false);

        prismaMock.lote.create.mockClear();
        await createLote(buildCreatePayload({ deuda: true }));
        expect(prismaMock.lote.create.mock.calls[0][0].data.deuda).toBe(true);
    });

    test('calle + numeroCalle sin ubicacionId hace nested create', async () => {
        stubCreateLookups();
        prismaMock.lote.create.mockResolvedValue(buildPrismaLote());

        await createLote(
            buildCreatePayload({
                ubicacionId: undefined,
                calle: 'MACA',
                numeroCalle: 120,
            }),
        );
        expect(prismaMock.lote.create.mock.calls[0][0].data.ubicacion).toEqual({
            create: { calle: 'MACA', numero: 120 },
        });
    });

    test('ubicacionId tiene prioridad sobre calle+numeroCalle', async () => {
        stubCreateLookups();
        prismaMock.lote.create.mockResolvedValue(buildPrismaLote());

        await createLote(
            buildCreatePayload({ ubicacionId: 5, calle: 'MACA', numeroCalle: 120 }),
        );
        expect(prismaMock.lote.create.mock.calls[0][0].data.ubicacion).toEqual({
            connect: { id: 5 },
        });
    });
});

describe('updatedLote', () => {
    test('lote inexistente lanza 404 y no actualiza', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(null);
        await expectStatus(() => updatedLote(999, { descripcion: 'x' }), 404);
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test('lote existente actualiza campos simples y mappings DTO', async () => {
        // Cambiar el principal informa la titularidad que vio el formulario (PR #433).
        stubLoteActual('DISPONIBLE', { propietarioId: 7, copropietarios: [] });
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote({ descripcion: 'Actualizado' }));

        const result = await updatedLote(1, {
            descripcion: 'Actualizado',
            superficie: 500,
            estado: 'No Disponible',
            estadoEsperado: 'Disponible',
            subestado: 'Construido',
            tipo: 'Lote Venta',
            propietarioId: 9,
            propietarioEsperadoId: 7,
            copropietarioIdsEsperados: [],
        });
        const data = prismaMock.lote.update.mock.calls[0][0].data;

        expect(result.descripcion).toBe('Actualizado');
        expect(data.superficie).toBe(500);
        expect(data.estado).toBe('NO_DISPONIBLE');
        expect(data.subestado).toBe('CONSTRUIDO');
        expect(data.tipo).toBe('LOTE_VENTA');
        expect(data.propietario).toEqual({ connect: { id: 9 } });
        expect(data.descripcion).toBe('Actualizado');
    });

    test('#396 R-01: Reservado no se asigna desde el editor (400, sin escribir)', async () => {
        stubLoteActual();
        await expect(updatedLote(1, { estado: 'Reservado', estadoEsperado: 'Disponible' })).rejects.toMatchObject({
            statusCode: 400,
            message: expect.stringMatching(/creando una reserva/),
        });
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test('#396: estado esperado distinto del vigente → 409 sin escribir', async () => {
        stubLoteActual('RESERVADO');
        await expect(updatedLote(1, { estado: 'No Disponible', estadoEsperado: 'Disponible' })).rejects.toMatchObject({
            statusCode: 409,
            message: expect.stringMatching(/estado actual: Reservado/),
        });
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test('#396: los valores esperados no se escriben en el lote', async () => {
        stubLoteActual();
        prismaMock.$queryRaw.mockResolvedValue([{ estado: 'DISPONIBLE', precio: '1000.00' }]);
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());

        await updatedLote(1, { precio: 1200, precioEsperado: 1000, descripcion: 'x' });

        const data = prismaMock.lote.update.mock.calls[0][0].data;
        expect(data).toEqual({ precio: 1200, descripcion: 'x' });
    });

    test.each([
        [{ estado: 'No Disponible' }, /estadoEsperado/],
        [{ precio: 1200 }, /precioEsperado/],
        [{ ocupacion: 'NO_ALQUILADO' }, /alquilerActivoEsperadoId/],
    ])('cambio comercial sin su valor esperado (%o): 400 sin abrir la transacción', async (payload, campo) => {
        stubLoteActual();
        await expect(updatedLote(1, payload)).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(campo) });
        expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    test('rechaza estado Alquilado con 400: ocupación está separada', async () => {
        stubLoteActual();
        await expect(updatedLote(1, { estado: 'Alquilado', estadoEsperado: 'Disponible' })).rejects.toThrow(
            /ALQUILADO ya no es un estado válido/i,
        );
        await expectStatus(() => updatedLote(1, { estado: 'Alquilado', estadoEsperado: 'Disponible' }), 400);
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test('Prisma P2025 en update se traduce a 404', async () => {
        stubLoteActual();
        prismaMock.lote.update.mockRejectedValue({ code: 'P2025' });
        await expect(updatedLote(1, { descripcion: 'x' })).rejects.toThrow('Lote no encontrado');
        await expectStatus(() => updatedLote(1, { descripcion: 'x' }), 404);
    });

    test('otro error de Prisma en update se relanza sin loguear el payload', async () => {
        stubLoteActual();
        const prismaError = Object.assign(new Error('fallo de escritura'), { code: 'P2000' });
        prismaMock.lote.update.mockRejectedValue(prismaError);
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        try {
            await expect(updatedLote(1, { descripcion: 'DESCRIPCION-SENSIBLE-XYZ' })).rejects.toBe(prismaError);
            expect(errorSpy).not.toHaveBeenCalled();
        } finally {
            errorSpy.mockRestore();
        }
    });
});

describe('updatedLote — TECNICO', () => {
    test('permite subestado y lo mapea a enum Prisma', async () => {
        stubLoteActual();
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());
        await updatedLote(1, { subestado: 'Construido' }, 'TECNICO');
        expect(prismaMock.lote.update.mock.calls[0][0].data.subestado).toBe('CONSTRUIDO');
    });

    test('permite superficie', async () => {
        stubLoteActual();
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());
        await updatedLote(1, { superficie: 520 }, 'TECNICO');
        expect(prismaMock.lote.update.mock.calls[0][0].data.superficie).toBe(520);
    });

    test('permite archivos (planos)', async () => {
        stubLoteActual();
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());
        const archivos = { create: [{ filename: 'plano.pdf', tipo: 'PLANO' }] };
        await updatedLote(1, { archivos }, 'TECNICO');
        expect(prismaMock.lote.update.mock.calls[0][0].data.archivos).toEqual(archivos);
    });

    test('subestado y superficie juntos → se aplican los dos', async () => {
        stubLoteActual();
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());
        await updatedLote(1, { subestado: 'Construido', superficie: 520 }, 'TECNICO');
        const data = prismaMock.lote.update.mock.calls[0][0].data;
        expect(data.subestado).toBe('CONSTRUIDO');
        expect(data.superficie).toBe(520);
    });

    // Bugs QA 7 y 8: antes el payload mixto respondía 200 y descartaba en silencio lo no permitido.
    test('payload mixto (permitidos + precio/descripcion) → 403 que nombra los campos, sin consultar ni actualizar', async () => {
        const mixto = { subestado: 'Construido', superficie: 520, precio: 200000, descripcion: 'no' };
        await expect(updatedLote(1, mixto, 'TECNICO')).rejects.toThrow(/Campos no permitidos: precio, descripcion/);
        await expectStatus(() => updatedLote(1, mixto, 'TECNICO'), 403);
        expect(prismaMock.lote.findUnique).not.toHaveBeenCalled();
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test.each(['deuda', 'precio', 'estado', 'tipo', 'propietarioId'])('subestado + %s → 403', async (campo) => {
        await expectStatus(() => updatedLote(1, { subestado: 'Construido', [campo]: 1 }, 'TECNICO'), 403);
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test.each(['ADMINISTRADOR', 'GESTOR'])('%s: el payload mixto sigue aplicándose completo', async (rol) => {
        stubLoteActual();
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());
        await updatedLote(1, { subestado: 'Construido', superficie: 520, precio: 200000, precioEsperado: null, descripcion: 'sí' }, rol);
        const data = prismaMock.lote.update.mock.calls[0][0].data;
        expect(data.subestado).toBe('CONSTRUIDO');
        expect(data.superficie).toBe(520);
        expect(data.precio).toBe(200000);
        expect(data.descripcion).toBe('sí');
    });

    test('sin campos permitidos lanza 403', async () => {
        await expect(updatedLote(1, { precio: 200000, frente: 18 }, 'TECNICO')).rejects.toThrow(
            /subestado, superficie y archivos/i,
        );
        await expectStatus(() => updatedLote(1, { precio: 1 }, 'TECNICO'), 403);
        expect(prismaMock.lote.findUnique).not.toHaveBeenCalled();
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });
});

describe('updatedLote — ocupación / alquiler', () => {
    test('PR #426: la persona dada de baja después de la validación previa se rechaza con el lote bloqueado (400)', async () => {
        stubLoteActual();
        prismaMock.persona.findUnique.mockResolvedValue({ estadoOperativo: 'OPERATIVO' }); // validación previa
        stubRawEnTransaccion({ estado: 'DISPONIBLE', precio: null }, { estadoOperativo: 'ELIMINADO' });

        await expect(updatedLote(1, { ocupacion: 'ALQUILADO', inquilinoId: 20, alquilerActivoEsperadoId: null })).rejects.toMatchObject({
            statusCode: 400, message: 'No se puede asignar un inquilino inactivo',
        });
        expect(prismaMock.alquiler.create).not.toHaveBeenCalled();
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test('PR #426: la persona borrada después de la validación previa se rechaza con el lote bloqueado (404)', async () => {
        stubLoteActual();
        prismaMock.persona.findUnique.mockResolvedValue({ estadoOperativo: 'OPERATIVO' });
        stubRawEnTransaccion({ estado: 'DISPONIBLE', precio: null }, null);

        await expect(updatedLote(1, { ocupacion: 'ALQUILADO', inquilinoId: 20, alquilerActivoEsperadoId: null })).rejects.toMatchObject({
            statusCode: 404, message: 'Persona inquilino no encontrada',
        });
        expect(prismaMock.alquiler.create).not.toHaveBeenCalled();
    });

    test('PR #426: finalizar el alquiler no relee la persona (solo un alta o cambio de inquilino la asigna)', async () => {
        stubLoteActual();
        prismaMock.alquiler.findMany.mockResolvedValue([{ id: 7, inquilinoId: 20 }]);
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());

        await updatedLote(1, { ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: 7 });

        const consultas = prismaMock.$queryRaw.mock.calls.map(([sql]) => (sql as TemplateStringsArray).join(''));
        expect(consultas.some((q) => q.includes('"Persona"'))).toBe(false);
    });

    test('ALQUILADO sobre lote NO_DISPONIBLE lanza 400', async () => {
        stubLoteActual('NO_DISPONIBLE');
        // El estado se comprueba con el lote bloqueado, después de validar el inquilino.
        prismaMock.persona.findUnique.mockResolvedValue({ estadoOperativo: 'OPERATIVO' });
        await expectStatus(
            () => updatedLote(1, { ocupacion: 'ALQUILADO', inquilinoId: 20, alquilerActivoEsperadoId: null }),
            400,
        );
        expect(prismaMock.alquiler.create).not.toHaveBeenCalled();
    });

    test('ALQUILADO sin inquilinoId válido lanza 400', async () => {
        stubLoteActual();
        await expectStatus(() => updatedLote(1, { ocupacion: 'ALQUILADO', alquilerActivoEsperadoId: null }), 400);
        await expectStatus(() => updatedLote(1, { ocupacion: 'ALQUILADO', inquilinoId: 0, alquilerActivoEsperadoId: null }), 400);
    });

    test('ALQUILADO con persona inexistente lanza 404', async () => {
        stubLoteActual();
        prismaMock.persona.findUnique.mockResolvedValue(null);
        await expectStatus(
            () => updatedLote(1, { ocupacion: 'ALQUILADO', inquilinoId: 20, alquilerActivoEsperadoId: null }),
            404,
        );
    });

    test('ALQUILADO con persona no OPERATIVA lanza 400', async () => {
        stubLoteActual();
        prismaMock.persona.findUnique.mockResolvedValue({ estadoOperativo: 'ELIMINADO' });
        await expect(updatedLote(1, { ocupacion: 'ALQUILADO', inquilinoId: 20, alquilerActivoEsperadoId: null })).rejects.toThrow(
            /inquilino inactivo/i,
        );
        await expectStatus(
            () => updatedLote(1, { ocupacion: 'ALQUILADO', inquilinoId: 20, alquilerActivoEsperadoId: null }),
            400,
        );
    });

    test('ALQUILADO con el mismo inquilino no finaliza ni crea otro alquiler', async () => {
        stubLoteActual();
        prismaMock.persona.findUnique.mockResolvedValue({ estadoOperativo: 'OPERATIVO' });
        prismaMock.alquiler.findMany.mockResolvedValue([buildAlquilerActivo({ inquilinoId: 20 })]);
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());

        await updatedLote(1, { ocupacion: 'ALQUILADO', inquilinoId: 20, alquilerActivoEsperadoId: 50 });

        expect(prismaMock.alquiler.updateMany).not.toHaveBeenCalled();
        expect(prismaMock.alquiler.create).not.toHaveBeenCalled();
    });

    test('ALQUILADO con otro inquilino finaliza el actual y crea uno ACTIVO', async () => {
        stubLoteActual();
        prismaMock.persona.findUnique.mockResolvedValue({ estadoOperativo: 'OPERATIVO' });
        prismaMock.alquiler.findMany.mockResolvedValue([buildAlquilerActivo({ inquilinoId: 20 })]);
        prismaMock.alquiler.updateMany.mockResolvedValue({ count: 1 });
        prismaMock.alquiler.create.mockResolvedValue({});
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());

        await updatedLote(1, { ocupacion: 'ALQUILADO', inquilinoId: 30, alquilerActivoEsperadoId: 50 });

        expect(prismaMock.alquiler.updateMany).toHaveBeenCalledWith({
            where: { id: { in: [50] }, estado: 'ACTIVO' },
            data: { estado: 'FINALIZADO', fechaFin: expect.any(Date) },
        });
        expect(prismaMock.alquiler.create).toHaveBeenCalledWith({
            data: {
                loteId: 1,
                inquilinoId: 30,
                estado: 'ACTIVO',
                fechaInicio: expect.any(Date),
            },
        });
    });

    test('ALQUILADO sin alquiler previo crea uno ACTIVO', async () => {
        stubLoteActual();
        prismaMock.persona.findUnique.mockResolvedValue({ estadoOperativo: 'OPERATIVO' });
        prismaMock.alquiler.findMany.mockResolvedValue([]);
        prismaMock.alquiler.create.mockResolvedValue({});
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());

        await updatedLote(1, { ocupacion: 'ALQUILADO', inquilinoId: 20, alquilerActivoEsperadoId: null });

        expect(prismaMock.alquiler.updateMany).not.toHaveBeenCalled();
        expect(prismaMock.alquiler.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                loteId: 1,
                inquilinoId: 20,
                estado: 'ACTIVO',
                fechaInicio: expect.any(Date),
            }),
        });
    });

    test('NO_ALQUILADO finaliza el alquiler activo si existe', async () => {
        stubLoteActual();
        prismaMock.alquiler.findMany.mockResolvedValue([buildAlquilerActivo()]);
        prismaMock.alquiler.updateMany.mockResolvedValue({ count: 1 });
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());

        await updatedLote(1, { ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: 50 });

        expect(prismaMock.alquiler.updateMany).toHaveBeenCalledWith({
            where: { id: { in: [50] }, estado: 'ACTIVO' },
            data: { estado: 'FINALIZADO', fechaFin: expect.any(Date) },
        });
        expect(prismaMock.alquiler.create).not.toHaveBeenCalled();
    });

    test('datos heredados con dos alquileres activos: 409 sin finalizar ni crear nada (#315)', async () => {
        stubLoteActual();
        prismaMock.alquiler.findMany.mockResolvedValue([buildAlquilerActivo({ id: 50 }), buildAlquilerActivo({ id: 51, inquilinoId: 21 })]);

        await expect(updatedLote(1, { ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: 50 })).rejects.toMatchObject({
            statusCode: 409, message: expect.stringMatching(/más de un alquiler activo/),
        });
        expect(prismaMock.alquiler.updateMany).not.toHaveBeenCalled();
        expect(prismaMock.alquiler.create).not.toHaveBeenCalled();
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test('alquiler activo esperado null con uno vigente: 409 (no se reemplaza uno creado después)', async () => {
        stubLoteActual();
        prismaMock.persona.findUnique.mockResolvedValue({ estadoOperativo: 'OPERATIVO' });
        prismaMock.alquiler.findMany.mockResolvedValue([buildAlquilerActivo()]);

        await expect(updatedLote(1, { ocupacion: 'ALQUILADO', inquilinoId: 30, alquilerActivoEsperadoId: null }))
            .rejects.toMatchObject({ statusCode: 409 });
        expect(prismaMock.alquiler.create).not.toHaveBeenCalled();
    });

    test('NO_ALQUILADO sin alquiler activo no crea ni falla', async () => {
        stubLoteActual();
        prismaMock.alquiler.findMany.mockResolvedValue([]);
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());

        await updatedLote(1, { ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: null });

        expect(prismaMock.alquiler.updateMany).not.toHaveBeenCalled();
        expect(prismaMock.alquiler.create).not.toHaveBeenCalled();
        expect(prismaMock.lote.update).toHaveBeenCalled();
    });
});

describe('updatedLote — NO_DISPONIBLE + effects', () => {
    test('transición a No Disponible cancela operaciones activas una vez', async () => {
        stubLoteActual('DISPONIBLE');
        cancelActives.mockResolvedValue(undefined);
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote({ estado: 'NO_DISPONIBLE' }));

        await updatedLote(1, { estado: 'No Disponible', estadoEsperado: 'Disponible' });

        // #356: lock del lote, cancelaciones y cambio de estado en la misma transacción.
        expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
        expect(cancelActives).toHaveBeenCalledTimes(1);
        expect(cancelActives).toHaveBeenCalledWith(1, prismaMock);
        expect(prismaMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(cancelActives.mock.invocationCallOrder[0]);
        expect(cancelActives.mock.invocationCallOrder[0]).toBeLessThan(prismaMock.lote.update.mock.invocationCallOrder[0]);
        expect(prismaMock.lote.update.mock.calls[0][0].data.estado).toBe('NO_DISPONIBLE');
    });

    test('#356: una venta en curso que aparece con el lote bloqueado hace fallar el retiro (409) sin cancelar nada', async () => {
        stubLoteActual('VENDIDO');
        // La validación previa no la ve; la relectura dentro de la transacción, sí.
        prismaMock.venta.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 12 });

        await expect(updatedLote(1, { estado: 'No Disponible', estadoEsperado: 'Vendido' })).rejects.toMatchObject({ statusCode: 409 });

        expect(cancelActives).not.toHaveBeenCalled();
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test('si ya estaba NO_DISPONIBLE no vuelve a cancelar', async () => {
        stubLoteActual('NO_DISPONIBLE');
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote({ estado: 'NO_DISPONIBLE' }));

        await updatedLote(1, { estado: 'No Disponible', estadoEsperado: 'No Disponible' });

        expect(cancelActives).not.toHaveBeenCalled();
        expect(prismaMock.venta.findFirst).not.toHaveBeenCalled();
    });

    // Bug QA 24: el pase a No Disponible cancelaba en silencio una venta en curso, sin fecha ni motivo.
    test('bug QA 24: lote con venta en curso → 409 sin escribir nada ni cancelar operaciones', async () => {
        stubLoteActual('VENDIDO');
        prismaMock.venta.findFirst.mockResolvedValue({ id: 12 });

        await expect(
            updatedLote(1, { estado: 'No Disponible', estadoEsperado: 'Vendido', ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: null }),
        ).rejects.toMatchObject({
            statusCode: 409,
            message: 'El lote tiene una venta en curso; para retirarlo, cancelá primero la venta desde Ventas',
        });
        expect(prismaMock.venta.findFirst).toHaveBeenCalledWith({
            where: { loteId: 1, estado: { in: ['INICIADA', 'CON_BOLETO'] }, estadoOperativo: 'OPERATIVO' },
            select: { id: true },
        });
        expect(cancelActives).not.toHaveBeenCalled();
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
        expect(prismaMock.alquiler.findFirst).not.toHaveBeenCalled();
    });

    // La consulta solo busca ventas INICIADA o CON_BOLETO operativas: con la venta ESCRITURADO o
    // CANCELADA (o dada de baja) no encuentra nada y el pase a No Disponible sigue como antes.
    test('bug QA 24: lote sin venta en curso (venta ESCRITURADO o CANCELADA) → pasa a No Disponible', async () => {
        stubLoteActual('VENDIDO');
        prismaMock.venta.findFirst.mockResolvedValue(null);
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote({ estado: 'NO_DISPONIBLE' }));

        await updatedLote(1, { estado: 'No Disponible', estadoEsperado: 'Vendido' });

        expect(cancelActives).toHaveBeenCalledWith(1, prismaMock);
        expect(prismaMock.lote.update.mock.calls[0][0].data.estado).toBe('NO_DISPONIBLE');
    });

    test('bug QA 24: otro cambio de estado no consulta ventas', async () => {
        stubLoteActual('VENDIDO');
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote({ estado: 'DISPONIBLE' }));

        await updatedLote(1, { estado: 'Disponible', estadoEsperado: 'Vendido' });

        expect(prismaMock.venta.findFirst).not.toHaveBeenCalled();
        expect(prismaMock.lote.update.mock.calls[0][0].data.estado).toBe('DISPONIBLE');
    });
});

describe('updatedLote — ubicación', () => {
    test('calle + numeroCalle con ubicación existente llama ubicacion.update', async () => {
        stubLoteActual('DISPONIBLE', {
            ubicacion: { id: 5, calle: 'MACA', numero: 10 },
        });
        prismaMock.ubicacion.update.mockResolvedValue({});
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());

        await updatedLote(1, { calle: 'ZORZAL', numeroCalle: 44 });

        expect(prismaMock.ubicacion.update).toHaveBeenCalledWith({
            where: { id: 5 },
            data: { calle: 'ZORZAL', numero: 44 },
        });
        expect(prismaMock.lote.update.mock.calls[0][0].data.ubicacion).toBeUndefined();
    });

    test('calle + numeroCalle sin ubicación hace nested create', async () => {
        stubLoteActual('DISPONIBLE', { ubicacion: null });
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());

        await updatedLote(1, { calle: 'MACA', numeroCalle: 120 });

        expect(prismaMock.ubicacion.update).not.toHaveBeenCalled();
        expect(prismaMock.lote.update.mock.calls[0][0].data.ubicacion).toEqual({
            create: { calle: 'MACA', numero: 120 },
        });
    });

    test('ubicacionId sin calle/numero conecta ubicación existente', async () => {
        stubLoteActual();
        prismaMock.lote.update.mockResolvedValue(buildPrismaLote());

        await updatedLote(1, { ubicacionId: 8 });

        expect(prismaMock.lote.update.mock.calls[0][0].data.ubicacion).toEqual({
            connect: { id: 8 },
        });
    });
});

describe('deleteLote', () => {
    // Hard delete solo de lotes sin historia ni asociaciones; si no, 409 y no se borra nada.
    const SIN_ASOCIACIONES = { Venta: 0, reserva: 0, prioridad: 0, promociones: 0, alquileres: 0, archivos: 0 };
    const conteo = (counts: Partial<typeof SIN_ASOCIACIONES>) => ({ _count: { ...SIN_ASOCIACIONES, ...counts } });
    const CONFLICTO = { statusCode: 409, message: MENSAJE_LOTE_CON_ASOCIACIONES };

    test('TECNICO recibe 403 sin consultar ni borrar', async () => {
        await expect(deleteLote(1, 'TECNICO')).rejects.toThrow(/no están autorizados/i);
        await expectStatus(() => deleteLote(1, 'TECNICO'), 403);
        expect(prismaMock.lote.findUnique).not.toHaveBeenCalled();
        expect(prismaMock.lote.delete).not.toHaveBeenCalled();
    });

    test('lote sin asociaciones → se borra solo el lote', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(conteo({}));
        prismaMock.lote.delete.mockResolvedValue({ id: 1 });

        const result = await deleteLote(1, 'ADMINISTRADOR');

        expect(result).toEqual({ message: 'Lote eliminado correctamente' });
        expect(prismaMock.lote.delete).toHaveBeenCalledTimes(1);
        expect(prismaMock.lote.delete).toHaveBeenCalledWith({ where: { id: 1 } });
    });

    test('el chequeo cuenta todas las asociaciones que bloquean', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(conteo({}));
        prismaMock.lote.delete.mockResolvedValue({ id: 1 });

        await deleteLote(1, 'ADMINISTRADOR');

        expect(prismaMock.lote.findUnique.mock.calls[0][0]).toEqual({
            where: { id: 1 },
            select: { _count: { select: { Venta: true, reserva: true, prioridad: true, promociones: true, alquileres: true, archivos: true } } },
        });
    });

    test.each([
        ['venta', { Venta: 1 }],
        ['reserva', { reserva: 1 }],
        // Las ofertas cuelgan siempre de una reserva del lote: la reserva que las contiene bloquea.
        ['reserva con ofertas', { reserva: 1 }],
        ['prioridad', { prioridad: 1 }],
        ['promoción', { promociones: 1 }],
        ['alquiler', { alquileres: 1 }],
        ['archivo (también dado de baja)', { archivos: 1 }],
        ['varias asociaciones', { Venta: 2, reserva: 3, archivos: 4 }],
    ])('lote con %s → 409 y no se borra nada', async (_caso, counts) => {
        prismaMock.lote.findUnique.mockResolvedValue(conteo(counts));

        await expect(deleteLote(1, 'ADMINISTRADOR')).rejects.toMatchObject(CONFLICTO);

        expect(prismaMock.lote.delete).not.toHaveBeenCalled();
    });

    test('lote inexistente → 404 sin borrar', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(null);

        await expect(deleteLote(1, 'ADMINISTRADOR')).rejects.toMatchObject({ statusCode: 404, message: 'Lote no encontrado' });
        expect(prismaMock.lote.delete).not.toHaveBeenCalled();
    });

    test('chequeo y borrado ocurren en una sola transacción, con el cliente de la transacción', async () => {
        const tx = {
            lote: { findUnique: jest.fn().mockResolvedValue(conteo({})), delete: jest.fn().mockResolvedValue({ id: 1 }) },
        };
        (prismaMock as any).$transaction.mockImplementationOnce((fn: (t: unknown) => unknown) => fn(tx));

        await deleteLote(1, 'ADMINISTRADOR');

        expect((prismaMock as any).$transaction).toHaveBeenCalledTimes(1);
        expect(tx.lote.findUnique).toHaveBeenCalledTimes(1);
        expect(tx.lote.delete).toHaveBeenCalledWith({ where: { id: 1 } });
        expect(tx.lote.findUnique.mock.invocationCallOrder[0]).toBeLessThan(tx.lote.delete.mock.invocationCallOrder[0]);
        expect(prismaMock.lote.findUnique).not.toHaveBeenCalled();
        expect(prismaMock.lote.delete).not.toHaveBeenCalled();
    });

    test.each(['P2003', 'P2014'])(
        'asociación creada entre el chequeo y el DELETE: la FK lo rechaza (%s) y responde el mismo 409',
        async (code) => {
            prismaMock.lote.findUnique.mockResolvedValue(conteo({}));
            prismaMock.lote.delete.mockRejectedValue(
                new Prisma.PrismaClientKnownRequestError('Foreign key constraint violated', { code, clientVersion: 'test' }),
            );

            await expect(deleteLote(1, 'ADMINISTRADOR')).rejects.toMatchObject(CONFLICTO);
            expect((prismaMock as any).$transaction).toHaveBeenCalledTimes(1);
        },
    );

    test('otros errores de la base se propagan sin convertirse en 409', async () => {
        const boom = new Prisma.PrismaClientKnownRequestError('timeout', { code: 'P1008', clientVersion: 'test' });
        prismaMock.lote.findUnique.mockResolvedValue(conteo({}));
        prismaMock.lote.delete.mockRejectedValue(boom);

        await expect(deleteLote(1, 'ADMINISTRADOR')).rejects.toBe(boom);
    });
});
