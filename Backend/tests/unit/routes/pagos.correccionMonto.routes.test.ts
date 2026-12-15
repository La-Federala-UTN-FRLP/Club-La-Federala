// AI-063 (M2, sección 12): la corrección de monto reutiliza el RBAC del reemplazo de plan
// (ADMINISTRADOR y GESTOR) y toma el responsable de la sesión, nunca del cuerpo.
jest.mock('../../../src/services/pago.service', () => ({
    corregirMontoVenta: jest.fn(),
}));

import request from 'supertest';
import app from '../../../src/app';
import { corregirMontoVenta } from '../../../src/services/pago.service';
import { authHeader, CSRF, useTestWebEnv } from '../../support/http';

/** Email de la identidad de prueba que firma `authHeader` (tests/support/http.ts). */
const TEST_EMAIL = 'test@example.com';

const corregirMock = corregirMontoVenta as jest.Mock;
const RUTA = '/api/ventas/5/pagos/plan/corregir-monto';

const cuerpo = {
    montoEsperado: 10000,
    planVigenteEsperadoId: 7,
    montoNuevo: 11000,
    motivo: 'Precio mal cargado',
    nombre: 'Plan corregido',
    tipoFinanciacion: 'CONTADO',
    cantidadCuotas: 1,
    fechaInicio: '2030-01-01T00:00:00.000Z',
    cuotas: [{ numeroCuota: 1, tipoCuota: 'CUOTA', fechaVencimiento: '2030-02-01T00:00:00.000Z', montoOriginal: 10000 }],
};

useTestWebEnv();

beforeEach(() => {
    corregirMock.mockReset().mockResolvedValue({ correccion: { id: 1 } });
});

describe('POST /api/ventas/:ventaId/pagos/plan/corregir-monto — permisos', () => {
    test('sin sesión responde 401 sin llamar al service', async () => {
        const res = await request(app).post(RUTA).set(CSRF).send(cuerpo);

        expect(res.status).toBe(401);
        expect(corregirMock).not.toHaveBeenCalled();
    });

    test.each([['INMOBILIARIA', 5], ['TECNICO', undefined]])(
        '%s responde 403 sin llamar al service',
        async (role, inmobiliariaId) => {
            const res = await request(app).post(RUTA).set(authHeader(role, inmobiliariaId)).send(cuerpo);

            expect(res.status).toBe(403);
            expect(corregirMock).not.toHaveBeenCalled();
        },
    );

    test.each([['ADMINISTRADOR'], ['GESTOR']])('%s corrige: 201 y el responsable sale de la sesión', async (role) => {
        const res = await request(app)
            .post(RUTA)
            .set(authHeader(role))
            .send({ ...cuerpo, createdBy: 'otra@persona.com', userId: 999 });

        expect(res.status).toBe(201);
        expect(corregirMock).toHaveBeenCalledTimes(1);
        const [ventaId, body, user] = corregirMock.mock.calls[0];
        expect(ventaId).toBe(5);
        expect(body).not.toHaveProperty('createdBy');
        expect(body).not.toHaveProperty('userId');
        expect(body).toMatchObject({ montoEsperado: 10000, montoNuevo: 11000, planVigenteEsperadoId: 7, motivo: 'Precio mal cargado' });
        expect(user).toMatchObject({ email: TEST_EMAIL, role });
    });

    test('sin motivo responde 400 sin llamar al service', async () => {
        const { motivo: _motivo, ...sinMotivo } = cuerpo;
        const res = await request(app).post(RUTA).set(authHeader('ADMINISTRADOR')).send(sinMotivo);

        expect(res.status).toBe(400);
        expect(corregirMock).not.toHaveBeenCalled();
    });
});
