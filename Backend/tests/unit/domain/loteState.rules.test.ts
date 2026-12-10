jest.mock('../../../src/config/prisma', () => ({
    __esModule: true,
    default: {},
}));

import {
    assertLoteOperableFor,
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
