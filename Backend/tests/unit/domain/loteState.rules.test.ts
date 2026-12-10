jest.mock('../../../src/config/prisma', () => ({
    __esModule: true,
    default: {},
}));

import {
    assertLoteOperableFor,
    evaluarTransicionManualLote,
} from '../../../src/domain/loteState/loteState.rules';
import { ESTADO_LOTE_OP } from '../../../src/domain/loteState/loteState.types';
import { EstadoLote } from '../../../src/generated/prisma';

function expectStatus(fn: () => void, status: number) {
    let thrown: unknown;
    try {
        fn();
    } catch (error) {
        thrown = error;
    }
    expect(thrown).toBeDefined();
    expect(thrown).toEqual(expect.objectContaining({ status }));
}

describe('assertLoteOperableFor', () => {
    test('NO_DISPONIBLE (enum Prisma) bloquea la operación con 400', () => {
        expectStatus(
            () => assertLoteOperableFor('crear reserva', EstadoLote.NO_DISPONIBLE),
            400,
        );
    });

    test('etiqueta operativa "No Disponible" también bloquea con 400', () => {
        expectStatus(
            () => assertLoteOperableFor('crear venta', ESTADO_LOTE_OP.NO_DISPONIBLE),
            400,
        );
    });

    test('DISPONIBLE permite la operación', () => {
        expect(() => assertLoteOperableFor('crear reserva', EstadoLote.DISPONIBLE)).not.toThrow();
    });

    test('ALQUILADO está permitido hoy: el bloqueo futuro no está implementado', () => {
        expect(() => assertLoteOperableFor('crear reserva', EstadoLote.ALQUILADO)).not.toThrow();
    });
});

describe('evaluarTransicionManualLote (#396, R-01)', () => {
    const NADA = { ventaOcupa: false, reservaOcupa: false, prioridadActiva: false, promocionActiva: false };

    test('sin cambio de estado no hay nada que validar', () => {
        expect(evaluarTransicionManualLote(EstadoLote.RESERVADO, EstadoLote.RESERVADO, NADA)).toBeNull();
    });

    test.each([EstadoLote.RESERVADO, EstadoLote.EN_PROMOCION, EstadoLote.CON_PRIORIDAD, EstadoLote.ALQUILADO])(
        '%s no se asigna desde el editor (400)',
        (nuevo) => {
            expect(evaluarTransicionManualLote(EstadoLote.DISPONIBLE, nuevo, NADA)).toMatchObject({ statusCode: 400 });
        },
    );

    test('Vendido exige una venta registrada', () => {
        expect(evaluarTransicionManualLote(EstadoLote.DISPONIBLE, EstadoLote.VENDIDO, NADA)).toMatchObject({ statusCode: 409 });
        expect(evaluarTransicionManualLote(EstadoLote.DISPONIBLE, EstadoLote.VENDIDO, { ...NADA, ventaOcupa: true })).toBeNull();
    });

    test.each([
        ['venta', { ventaOcupa: true }, EstadoLote.VENDIDO, /cancelá la venta/],
        ['reserva', { reservaOcupa: true }, EstadoLote.RESERVADO, /Reservas/],
        ['prioridad', { prioridadActiva: true }, EstadoLote.CON_PRIORIDAD, /Prioridades/],
        ['promoción', { promocionActiva: true }, EstadoLote.EN_PROMOCION, /Promociones/],
    ] as const)('Disponible con %s vigente se rechaza e indica la operación', (_n, vigente, actual, mensaje) => {
        expect(evaluarTransicionManualLote(actual, EstadoLote.DISPONIBLE, { ...NADA, ...vigente }))
            .toEqual({ statusCode: 409, message: expect.stringMatching(mensaje) });
    });

    test('No Disponible → Disponible sin operaciones vigentes es una transición administrativa válida', () => {
        expect(evaluarTransicionManualLote(EstadoLote.NO_DISPONIBLE, EstadoLote.DISPONIBLE, NADA)).toBeNull();
    });

    test('una venta escriturada impide volver a Disponible también desde No Disponible', () => {
        expect(evaluarTransicionManualLote(EstadoLote.NO_DISPONIBLE, EstadoLote.DISPONIBLE, { ...NADA, ventaOcupa: true }))
            .toMatchObject({ statusCode: 409 });
    });

    test('No Disponible se rige por updatedLote (venta en curso) y sus efectos', () => {
        expect(evaluarTransicionManualLote(EstadoLote.RESERVADO, EstadoLote.NO_DISPONIBLE, { ...NADA, reservaOcupa: true })).toBeNull();
    });
});
