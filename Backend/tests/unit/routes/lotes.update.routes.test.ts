// Contrato de PUT /api/lotes/:id: un update parcial solo lleva al service lo enviado.
// Regresión: el default numPartido=62 del schema de creación sobrevivía al .partial()
// y pisaba el valor guardado en cada update que no lo incluía.
jest.mock('../../../src/services/lote.service', () => ({
    updatedLote: jest.fn(),
}));

import request from 'supertest';
import app from '../../../src/app';
import { updatedLote } from '../../../src/services/lote.service';
import { authHeader, useTestWebEnv } from '../../support/http';

const updatedLoteMock = updatedLote as jest.Mock;

useTestWebEnv();

beforeEach(() => {
    updatedLoteMock.mockReset().mockResolvedValue({ id: 1 });
});

describe('PUT /api/lotes/:id', () => {
    test('update parcial sin numPartido no lo envía al service', async () => {
        const res = await request(app).put('/api/lotes/1').set(authHeader('ADMINISTRADOR')).send({ precio: 10 });
        expect(res.status).toBe(200);
        expect(updatedLoteMock).toHaveBeenCalledWith(1, { precio: 10 }, 'ADMINISTRADOR');
    });

    test.each([['062-012345-6', '062-012345-6'], ['', null], [null, null]])('#429: partida %j llega al service como %j', async (enviada, esperada) => {
        const res = await request(app).put('/api/lotes/1').set(authHeader('GESTOR')).send({ partida: enviada });
        expect(res.status).toBe(200);
        expect(updatedLoteMock).toHaveBeenCalledWith(1, { partida: esperada }, 'GESTOR');
    });

    test('#429: partida inválida responde 400 con el mensaje del campo, sin llamar al service', async () => {
        const res = await request(app).put('/api/lotes/1').set(authHeader('GESTOR')).send({ partida: '12A' });
        expect(res.status).toBe(400);
        expect(res.body.errors).toEqual([{ field: 'partida', message: 'El número de partida solo puede tener dígitos, guiones y barras' }]);
        expect(updatedLoteMock).not.toHaveBeenCalled();
    });

    test('deuda como string responde 400 sin llamar al service', async () => {
        const res = await request(app).put('/api/lotes/1').set(authHeader('GESTOR')).send({ deuda: 'false' });
        expect(res.status).toBe(400);
        expect(updatedLoteMock).not.toHaveBeenCalled();
    });

    test('PR #433: la titularidad esperada llega al service normalizada', async () => {
        const res = await request(app).put('/api/lotes/1').set(authHeader('ADMINISTRADOR'))
            .send({ copropietarioIds: [9, '8'], propietarioEsperadoId: '7', copropietarioIdsEsperados: [] });
        expect(res.status).toBe(200);
        expect(updatedLoteMock).toHaveBeenCalledWith(
            1, { copropietarioIds: [9, 8], propietarioEsperadoId: 7, copropietarioIdsEsperados: [] }, 'ADMINISTRADOR',
        );
    });

    test('PR #433: una lista esperada con IDs inválidos o repetidos responde 400 sin llamar al service', async () => {
        for (const copropietarioIdsEsperados of [[0], [2, 2], ['x'], 'todos']) {
            const res = await request(app).put('/api/lotes/1').set(authHeader('ADMINISTRADOR'))
                .send({ copropietarioIds: [3], propietarioEsperadoId: 1, copropietarioIdsEsperados });
            expect(res.status).toBe(400);
        }
        expect(updatedLoteMock).not.toHaveBeenCalled();
    });

    test('deuda boolean llega intacta', async () => {
        await request(app).put('/api/lotes/1').set(authHeader('GESTOR')).send({ deuda: false });
        expect(updatedLoteMock).toHaveBeenCalledWith(1, { deuda: false }, 'GESTOR');
    });
});
