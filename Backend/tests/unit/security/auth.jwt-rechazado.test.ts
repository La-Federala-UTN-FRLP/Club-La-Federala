// Los JWT del esquema anterior dejaron de servir: no hay compatibilidad, ni como Bearer ni en la cookie.
jest.mock('../../../src/config/prisma', () => ({ user: { findUnique: jest.fn() }, sesion: { findUnique: jest.fn() } }));
jest.mock('../../../src/services/lote.service', () => ({ getAllLotes: jest.fn() }));

import { createHmac } from 'node:crypto';
import request from 'supertest';
import app from '../../../src/app';
import prisma from '../../../src/config/prisma';
import { getAllLotes } from '../../../src/services/lote.service';
import { cookieHeader, useTestWebEnv } from '../../support/http';

useTestWebEnv({ authIdentity: 'real' });

const base64url = (valor: object) => Buffer.from(JSON.stringify(valor)).toString('base64url');

/** JWT HS256 bien firmado y sin vencer, como los que emitía el sistema. */
function jwtAnterior(): string {
    const vence = Math.floor(Date.now() / 1000) + 3600;
    const cuerpo = `${base64url({ alg: 'HS256', typ: 'JWT' })}.${base64url({ sub: 7, role: 'ADMINISTRADOR', exp: vence })}`;
    return `${cuerpo}.${createHmac('sha256', 'unit-test-jwt-secret').update(cuerpo).digest('base64url')}`;
}

test.each<[string, () => Record<string, string>]>([
    ['JWT en Authorization: Bearer', () => ({ Authorization: `Bearer ${jwtAnterior()}` })],
    ['JWT en la cookie __session', () => cookieHeader(jwtAnterior())],
    ['Bearer con el formato de una credencial de sesión', () => ({ Authorization: `Bearer ${'a'.repeat(43)}` })],
])('%s → 401 sin consultar la base', async (_caso, headers) => {
    const res = await request(app).get('/api/lotes').set(headers());

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.sesion.findUnique).not.toHaveBeenCalled();
    expect(getAllLotes).not.toHaveBeenCalled();
});
