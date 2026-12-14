// C1 del issue #411: número de venta duplicado en /api/ventas (app real, service real, Prisma mockeado).
//
// Venta.numero es @unique. Sin traducir, el P2002 de Prisma cae en el manejo genérico del handler
// global y responde "Violación de unicidad." (code CONFLICT_UNIQUE): un 409 correcto pero mudo, que
// el frontend no puede atribuir al campo `numero`. Ahora create y update devuelven un 409 de
// dominio con el número que se intentó guardar.
//
// El texto importa: el mapper del frontend (frontend/src/utils/ventaErrorMapper.js) marca el campo
// con /n[uú]mero.*existe/i, que exige "número" ANTES de "existe".
jest.mock('../../../src/config/prisma', () => ({
    __esModule: true,
    default: {
        lote: { findUnique: jest.fn() },
        persona: { findUnique: jest.fn() },
        reserva: { findMany: jest.fn() },
        venta: { findUnique: jest.fn(), update: jest.fn() },
        $transaction: jest.fn(),
    },
}));

import request from 'supertest';
import app from '../../../src/app';
import prismaReal from '../../../src/config/prisma';
import { Prisma } from '../../../src/generated/prisma';
import { authHeader, useTestWebEnv } from '../../support/http';

const prisma = prismaReal as unknown as {
    lote: Record<'findUnique', jest.Mock>;
    persona: Record<'findUnique', jest.Mock>;
    reserva: Record<'findMany', jest.Mock>;
    venta: Record<'findUnique' | 'update', jest.Mock>;
    $transaction: jest.Mock;
};

useTestWebEnv();

const ADMIN = authHeader('ADMINISTRADOR');

const NUMERO = 'V-0001';

const bodyCreate = {
    loteId: 10,
    fechaVenta: '2026-01-01T00:00:00.000Z',
    monto: 1000,
    tipoPago: 'CONTADO',
    compradorId: 7,
    numero: NUMERO,
};

function knownError(code: string, target?: string[]) {
    return new Prisma.PrismaClientKnownRequestError(`Prisma ${code}`, {
        code,
        clientVersion: '6.18.0',
        ...(target && { meta: { target } }),
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    // Pre-chequeos del service superados: lote operable, comprador existente, lote sin reserva vigente.
    prisma.lote.findUnique.mockResolvedValue({ id: 10, estado: 'DISPONIBLE' });
    prisma.persona.findUnique.mockResolvedValue({ id: 7 });
    prisma.reserva.findMany.mockResolvedValue([]);
    prisma.venta.findUnique.mockResolvedValue({
        estado: 'INICIADA',
        estadoCobro: 'PENDIENTE',
        loteId: 10,
        estadoOperativo: 'OPERATIVO',
        inmobiliariaId: null,
        fechaEscrituraReal: null,
        fechaCancelacion: null,
        motivoCancelacion: null,
    });
});

describe('POST /api/ventas — número duplicado', () => {
    test('P2002 sobre numero → 409 con el número que se intentó guardar', async () => {
        prisma.$transaction.mockRejectedValue(knownError('P2002', ['numero']));

        const res = await request(app).post('/api/ventas').set(ADMIN).send(bodyCreate);

        expect(res.status).toBe(409);
        expect(res.body).toEqual({
            success: false,
            code: 'CONFLICT',
            message: `El número de venta ${NUMERO} ya existe`,
        });
    });

    test('P2002 sobre otro campo sigue cayendo en el manejo genérico', async () => {
        prisma.$transaction.mockRejectedValue(knownError('P2002', ['loteId']));

        const res = await request(app).post('/api/ventas').set(ADMIN).send(bodyCreate);

        expect(res.status).toBe(409);
        expect(res.body).toEqual({
            success: false,
            code: 'CONFLICT_UNIQUE',
            message: 'Violación de unicidad.',
        });
    });
});

describe('PUT /api/ventas/:id — número duplicado', () => {
    test('P2002 sobre numero en el update directo → 409 con el número', async () => {
        // Solo `numero`: no hay cambio de estado ni de monto, así que escribe por prisma.venta.update.
        prisma.venta.update.mockRejectedValue(knownError('P2002', ['numero']));

        const res = await request(app).put('/api/ventas/5').set(ADMIN).send({ numero: NUMERO });

        expect(res.status).toBe(409);
        expect(res.body).toEqual({
            success: false,
            code: 'CONFLICT',
            message: `El número de venta ${NUMERO} ya existe`,
        });
    });

    test('P2002 sobre numero en el update transaccional → 409 con el número', async () => {
        // Con `monto` el service pasa por la transacción que bloquea la venta (#399).
        prisma.$transaction.mockRejectedValue(knownError('P2002', ['numero']));

        const res = await request(app)
            .put('/api/ventas/5')
            .set(ADMIN)
            .send({ numero: NUMERO, monto: 2000 });

        expect(res.status).toBe(409);
        expect(res.body).toEqual({
            success: false,
            code: 'CONFLICT',
            message: `El número de venta ${NUMERO} ya existe`,
        });
    });

    test('P2002 sobre otro campo sigue cayendo en el manejo genérico', async () => {
        prisma.venta.update.mockRejectedValue(knownError('P2002', ['compradorId']));

        const res = await request(app).put('/api/ventas/5').set(ADMIN).send({ numero: NUMERO });

        expect(res.status).toBe(409);
        expect(res.body).toEqual({
            success: false,
            code: 'CONFLICT_UNIQUE',
            message: 'Violación de unicidad.',
        });
    });

    test('P2025 sigue siendo 404: el manejo anterior no cambió', async () => {
        prisma.venta.update.mockRejectedValue(knownError('P2025'));

        const res = await request(app).put('/api/ventas/5').set(ADMIN).send({ numero: NUMERO });

        expect(res.status).toBe(404);
        expect(res.body.message).toBe('Venta no encontrada');
    });
});
