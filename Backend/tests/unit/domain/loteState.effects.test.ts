// cancelActivesOnNoDisponible (Prisma mockeado).
// Bug QA 24 / #356: las ventas que cancela al pasar el lote a No Disponible quedan con fecha y motivo,
// sin reescribir los ya registrados, y todo corre en la transacción de updatedLote.
// (Una venta en curso operativa ya bloquea antes el pase a No Disponible en updatedLote.)
jest.mock('../../../src/config/prisma', () => ({
    __esModule: true,
    default: {
        venta: { updateMany: jest.fn() },
        reserva: { updateMany: jest.fn() },
        prioridad: { updateMany: jest.fn() },
    },
}));

import prismaReal from '../../../src/config/prisma';
import type { Prisma } from '../../../src/generated/prisma';
import {
    cancelActivesOnNoDisponible,
    cancelPrioridadActivaOnReserva,
    MOTIVO_CANCELACION_LOTE_NO_DISPONIBLE,
} from '../../../src/domain/loteState/loteState.effects';

const prisma = prismaReal as unknown as {
    venta: { updateMany: jest.Mock };
    reserva: { updateMany: jest.Mock };
    prioridad: { updateMany: jest.Mock };
};

beforeEach(() => jest.clearAllMocks());

describe('cancelActivesOnNoDisponible', () => {
    const AHORA = new Date('2026-12-10T15:00:00.000Z');
    const txCon = (ventas: unknown[]) => ({
        venta: { findMany: jest.fn().mockResolvedValue(ventas), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        reserva: { updateMany: jest.fn() },
        prioridad: { updateMany: jest.fn() },
    });

    test('las ventas en curso que cancela quedan con fechaCancelacion y motivoCancelacion (#356)', async () => {
        const tx = txCon([{ id: 1, estado: 'INICIADA', fechaCancelacion: null, motivoCancelacion: null }]);

        await cancelActivesOnNoDisponible(4, tx as unknown as Prisma.TransactionClient, AHORA);

        expect(tx.venta.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { loteId: 4, estado: { in: ['INICIADA', 'CON_BOLETO'] } },
        }));
        expect(tx.venta.updateMany).toHaveBeenCalledWith({
            where: { id: 1, estado: 'INICIADA' },
            data: { estado: 'CANCELADA', fechaCancelacion: AHORA, motivoCancelacion: MOTIVO_CANCELACION_LOTE_NO_DISPONIBLE },
        });
        expect(MOTIVO_CANCELACION_LOTE_NO_DISPONIBLE).toBe('Lote pasado a No Disponible');
    });

    test('no reescribe una fecha ni un motivo de cancelación ya registrados', async () => {
        const previa = new Date('2026-11-20T12:00:00.000Z');
        const tx = txCon([{ id: 2, estado: 'CON_BOLETO', fechaCancelacion: previa, motivoCancelacion: 'Registrado antes' }]);

        await cancelActivesOnNoDisponible(4, tx as unknown as Prisma.TransactionClient, AHORA);

        expect(tx.venta.updateMany).toHaveBeenCalledWith({
            where: { id: 2, estado: 'CON_BOLETO' },
            data: { estado: 'CANCELADA', fechaCancelacion: previa, motivoCancelacion: 'Registrado antes' },
        });
    });

    test('reservas y prioridades ACTIVA se cancelan como antes, todo con el tx recibido', async () => {
        const tx = txCon([]);

        await cancelActivesOnNoDisponible(4, tx as unknown as Prisma.TransactionClient, AHORA);

        expect(tx.venta.updateMany).not.toHaveBeenCalled();
        expect(tx.reserva.updateMany).toHaveBeenCalledWith({
            where: { loteId: 4, estado: 'ACTIVA' },
            data: { estado: 'CANCELADA' },
        });
        expect(tx.prioridad.updateMany).toHaveBeenCalledWith({
            where: { loteId: 4, estado: 'ACTIVA' },
            data: { estado: 'CANCELADA' },
        });
        expect(prisma.venta.updateMany).not.toHaveBeenCalled();
        expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    });
});

// Revisión de la PR 368: la reserva finaliza la prioridad dentro de su propia transacción.
describe('cancelPrioridadActivaOnReserva', () => {
    test('finaliza la prioridad ACTIVA con el tx recibido, no con el prisma global', async () => {
        const tx = { prioridad: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };

        await cancelPrioridadActivaOnReserva(7, tx as unknown as Prisma.TransactionClient);

        expect(tx.prioridad.updateMany).toHaveBeenCalledWith({
            where: { loteId: 7, estado: 'ACTIVA' },
            data: { estado: 'FINALIZADA' },
        });
        expect(prisma.prioridad.updateMany).not.toHaveBeenCalled();
    });
});
