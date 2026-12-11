// Copropietarios de un lote (#427): alta, edición, lectura por rol y filtro. El comportamiento contra
// una base real (FK, set, carreras con el borrado de personas) se prueba en
// tests/integration/lotes.copropietarios.int.test.ts.
jest.mock('../../../src/config/prisma', () =>
    require('../../support/mocks/prisma').lotePrismaMock,
);

jest.mock('../../../src/domain/loteState/loteState.effects', () => ({
    cancelActivesOnNoDisponible: jest.fn(),
}));

import {
    createLote,
    getAllLotes,
    getLoteById,
    updatedLote,
    MENSAJE_PRINCIPAL_ES_COPROPIETARIO,
} from '../../../src/services/lote.service';
import { lotePrismaMock as prismaMock, resetPrismaMock } from '../../support/mocks/prisma';

const persona = (id: number, extra: Record<string, unknown> = {}) => ({
    id, nombre: `Nombre${id}`, apellido: `Apellido${id}`, razonSocial: null,
    identificadorTipo: 'DNI', identificadorValor: `3000000${id}`, ...extra,
});

const loteLeido = (extra: Record<string, unknown> = {}) => ({
    id: 1, numero: 16, mapId: 'Lote16-3', tipo: 'LOTE_VENTA', estado: 'DISPONIBLE', subestado: 'NO_CONSTRUIDO',
    propietarioId: 7, propietario: persona(7), copropietarios: [persona(8), persona(9)],
    inquilinoId: null, inquilino: null, alquileres: [], promociones: [], prioridad: [], deuda: false,
    ...extra,
});

/**
 * $queryRaw dentro de las transacciones: lock del lote (FOR NO KEY UPDATE) o personas copropietarias
 * (FOR KEY SHARE); `existentes` son las personas que la base encuentra.
 */
function stubRaw(existentes: number[], lote: Record<string, unknown> = { estado: 'DISPONIBLE', precio: null }) {
    prismaMock.$queryRaw.mockImplementation(async (sql: TemplateStringsArray, ...valores: unknown[]) => {
        const texto = sql.join('?');
        if (texto.includes('"Persona"')) {
            const pedidos = (valores[0] as number[]) ?? [];
            return pedidos.filter((id) => existentes.includes(id)).map((id) => ({ id }));
        }
        return [lote];
    });
}

/** Lote vigente para updatedLote: lectura previa y relectura de principal y copropietarios bajo lock. */
function stubLoteVigente(propietarioId = 7, copropietarios: number[] = [8]) {
    prismaMock.lote.findUnique.mockResolvedValue({
        id: 1, estado: 'DISPONIBLE', propietarioId, copropietarios: copropietarios.map((id) => ({ id })),
    });
    prismaMock.lote.update.mockResolvedValue(loteLeido());
}

/** Titularidad que vio el formulario al abrirse (PR #433): obligatoria con propietarioId o copropietarioIds. */
const vio = (propietarioEsperadoId: number, copropietarioIdsEsperados: number[]) => ({ propietarioEsperadoId, copropietarioIdsEsperados });

const crearPayload = (extra: Record<string, unknown> = {}) => ({
    tipo: 'Lote Venta', estado: 'Disponible', subestado: 'No Construido', numero: 16, precio: 1000,
    fraccionId: 3, propietarioId: 7, ...extra,
});

async function errorDe(fn: () => Promise<unknown>): Promise<any> {
    try {
        await fn();
    } catch (e) {
        return e;
    }
    throw new Error('se esperaba un error');
}

afterEach(() => resetPrismaMock(prismaMock));

describe('createLote — copropietarios', () => {
    beforeEach(() => {
        prismaMock.fraccion.findUnique.mockResolvedValue({ numero: 3 });
        prismaMock.lote.findFirst.mockResolvedValue(null);
        prismaMock.lote.create.mockResolvedValue(loteLeido());
    });

    test('sin copropietarios: no los conecta ni consulta personas', async () => {
        stubRaw([]);
        await createLote(crearPayload());
        const args = prismaMock.lote.create.mock.calls[0][0];
        expect(args.data).not.toHaveProperty('copropietarios');
        expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
    });

    test('con N copropietarios: los conecta en la misma transacción y la respuesta los incluye', async () => {
        stubRaw([8, 9]);
        await createLote(crearPayload({ copropietarioIds: [8, 9] }));
        const args = prismaMock.lote.create.mock.calls[0][0];
        expect(args.data.copropietarios).toEqual({ connect: [{ id: 8 }, { id: 9 }] });
        expect(args.include).toHaveProperty('copropietarios');
        expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    });

    test('el principal entre los copropietarios → 400 sin escribir', async () => {
        const e = await errorDe(() => createLote(crearPayload({ copropietarioIds: [8, 7] })));
        expect(e).toMatchObject({ statusCode: 400, message: MENSAJE_PRINCIPAL_ES_COPROPIETARIO });
        expect(prismaMock.lote.create).not.toHaveBeenCalled();
    });

    test('persona inexistente → 404 con su id, sin crear el lote', async () => {
        stubRaw([8]);
        const e = await errorDe(() => createLote(crearPayload({ copropietarioIds: [8, 99] })));
        expect(e).toMatchObject({ statusCode: 404, message: 'Copropietario no encontrado (personaId: 99)' });
        expect(prismaMock.lote.create).not.toHaveBeenCalled();
    });
});

describe('updatedLote — copropietarios', () => {
    test('sin copropietarioIds ni propietarioId: no relee ni toca los copropietarios', async () => {
        stubRaw([]);
        stubLoteVigente();
        await updatedLote(1, { descripcion: 'nueva' }, 'ADMINISTRADOR');
        const data = prismaMock.lote.update.mock.calls[0][0].data;
        expect(data).not.toHaveProperty('copropietarios');
        // Solo la lectura previa del estado (fuera de la transacción).
        expect(prismaMock.lote.findUnique).toHaveBeenCalledTimes(1);
    });

    test('agregar y quitar: reemplaza el conjunto completo con set', async () => {
        stubRaw([9, 10]);
        stubLoteVigente(7, [8]);
        await updatedLote(1, { copropietarioIds: [9, 10], ...vio(7, [8]) }, 'GESTOR');
        expect(prismaMock.lote.update.mock.calls[0][0].data.copropietarios).toEqual({ set: [{ id: 9 }, { id: 10 }] });
    });

    test('lista vacía: los quita a todos', async () => {
        stubRaw([]);
        stubLoteVigente(7, [8, 9]);
        await updatedLote(1, { copropietarioIds: [], ...vio(7, [8, 9]) }, 'ADMINISTRADOR');
        expect(prismaMock.lote.update.mock.calls[0][0].data.copropietarios).toEqual({ set: [] });
    });

    test('la respuesta informa los copropietarios resultantes', async () => {
        stubRaw([8, 9]);
        stubLoteVigente();
        const result: any = await updatedLote(1, { copropietarioIds: [8, 9], ...vio(7, [8]) }, 'ADMINISTRADOR');
        expect(prismaMock.lote.update.mock.calls[0][0].include).toHaveProperty('copropietarios');
        expect(result.copropietarios.map((c: any) => c.id)).toEqual([8, 9]);
    });

    test('copropietarioIds incluye al principal vigente → 400 sin escribir', async () => {
        stubRaw([7, 8]);
        stubLoteVigente(7, []);
        const e = await errorDe(() => updatedLote(1, { copropietarioIds: [8, 7], ...vio(7, []) }, 'ADMINISTRADOR'));
        expect(e).toMatchObject({ statusCode: 400, message: MENSAJE_PRINCIPAL_ES_COPROPIETARIO });
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test('nuevo principal que era copropietario, sin informar copropietarios → 400 (no se reescribe el conjunto en silencio)', async () => {
        stubRaw([]);
        stubLoteVigente(7, [8, 9]);
        const e = await errorDe(() => updatedLote(1, { propietarioId: 8, ...vio(7, [8, 9]) }, 'ADMINISTRADOR'));
        expect(e).toMatchObject({ statusCode: 400, message: MENSAJE_PRINCIPAL_ES_COPROPIETARIO });
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test('promover un copropietario informando el conjunto sin él: cambia principal y copropietarios juntos', async () => {
        stubRaw([7, 9]);
        stubLoteVigente(7, [8, 9]);
        await updatedLote(1, { propietarioId: 8, copropietarioIds: [7, 9], ...vio(7, [8, 9]) }, 'ADMINISTRADOR');
        const data = prismaMock.lote.update.mock.calls[0][0].data;
        expect(data.propietario).toEqual({ connect: { id: 8 } });
        expect(data.copropietarios).toEqual({ set: [{ id: 7 }, { id: 9 }] });
    });

    test('cambiar el principal por alguien que no es copropietario: no toca los copropietarios', async () => {
        stubRaw([]);
        stubLoteVigente(7, [8]);
        await updatedLote(1, { propietarioId: 12, ...vio(7, [8]) }, 'ADMINISTRADOR');
        const data = prismaMock.lote.update.mock.calls[0][0].data;
        expect(data.propietario).toEqual({ connect: { id: 12 } });
        expect(data).not.toHaveProperty('copropietarios');
    });

    test('persona inexistente → 404 sin escribir', async () => {
        stubRaw([8]);
        stubLoteVigente(7, []);
        const e = await errorDe(() => updatedLote(1, { copropietarioIds: [8, 55], ...vio(7, []) }, 'ADMINISTRADOR'));
        expect(e).toMatchObject({ statusCode: 404, message: 'Copropietario no encontrado (personaId: 55)' });
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test('TECNICO no puede modificar copropietarios (403)', async () => {
        const e = await errorDe(() => updatedLote(1, { copropietarioIds: [8] }, 'TECNICO'));
        expect(e).toMatchObject({ statusCode: 403 });
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });
});

describe('updatedLote — titularidad esperada (PR #433)', () => {
    test.each([
        ['copropietarioIds sin ninguno de los dos', { copropietarioIds: [8, 9] }, /propietarioEsperadoId, copropietarioIdsEsperados/],
        ['propietarioId sin ninguno de los dos', { propietarioId: 12 }, /propietarioEsperadoId, copropietarioIdsEsperados/],
        ['copropietarioIds sin copropietarioIdsEsperados', { copropietarioIds: [8, 9], propietarioEsperadoId: 7 }, /\(copropietarioIdsEsperados\)/],
        ['propietarioId sin propietarioEsperadoId', { propietarioId: 12, copropietarioIdsEsperados: [8] }, /\(propietarioEsperadoId\)/],
    ])('%s → 400 antes de abrir la transacción', async (_n, body, mensaje) => {
        stubRaw([8, 9]);
        stubLoteVigente(7, [8]);
        const e = await errorDe(() => updatedLote(1, { ...body, descripcion: 'no' }, 'ADMINISTRADOR'));
        expect(e).toMatchObject({ statusCode: 400, message: expect.stringMatching(mensaje) });
        expect(prismaMock.$transaction).not.toHaveBeenCalled();
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test.each([
        ['otro copropietario agregado', vio(7, [8]), 7, [8, 9]],
        ['un copropietario quitado', vio(7, [8, 9]), 7, [8]],
        ['todos los copropietarios quitados', vio(7, [8]), 7, []],
        ['otro propietario principal', vio(7, [8]), 12, [8]],
    ])('titularidad vigente distinta de la vista (%s) → 409 sin escribir', async (_n, esperado, principal, copros) => {
        stubRaw([8, 10]);
        stubLoteVigente(principal, copros);
        const e = await errorDe(() => updatedLote(1, { copropietarioIds: [8, 10], descripcion: 'no', ...esperado }, 'ADMINISTRADOR'));
        expect(e).toMatchObject({ statusCode: 409, message: expect.stringMatching(/cambió desde que abriste el formulario/) });
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
        // La comparación corre antes de tomar las personas: no se bloquea nada más.
        expect(prismaMock.$queryRaw.mock.calls.some(([sql]: any) => sql.join('?').includes('"Persona"'))).toBe(false);
    });

    test('el 409 de titularidad se decide con el lote bloqueado (después del FOR NO KEY UPDATE)', async () => {
        const orden: string[] = [];
        prismaMock.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => {
            orden.push(sql.join('?').includes('"Lote"') ? 'lock-lote' : 'otro');
            return [{ estado: 'DISPONIBLE', precio: null }];
        });
        prismaMock.lote.findUnique.mockImplementation(async (args: any) => {
            if (args?.select?.copropietarios) orden.push('titularidad-vigente');
            return { id: 1, estado: 'DISPONIBLE', propietarioId: 7, copropietarios: [{ id: 8 }, { id: 9 }] };
        });
        const e = await errorDe(() => updatedLote(1, { copropietarioIds: [8, 10], ...vio(7, [8]) }, 'ADMINISTRADOR'));
        expect(e).toMatchObject({ statusCode: 409 });
        expect(orden).toEqual(['lock-lote', 'titularidad-vigente']);
    });

    test('mismo conjunto en otro orden: no es un cambio, la edición sigue', async () => {
        stubRaw([8, 9, 10]);
        stubLoteVigente(7, [8, 9]);
        await updatedLote(1, { copropietarioIds: [10, 9, 8], ...vio(7, [9, 8]) }, 'ADMINISTRADOR');
        expect(prismaMock.lote.update.mock.calls[0][0].data.copropietarios).toEqual({ set: [{ id: 10 }, { id: 9 }, { id: 8 }] });
    });

    test('lista esperada vacía: el lote sin copropietarios coincide', async () => {
        stubRaw([9]);
        stubLoteVigente(7, []);
        await updatedLote(1, { copropietarioIds: [9], ...vio(7, []) }, 'ADMINISTRADOR');
        expect(prismaMock.lote.update.mock.calls[0][0].data.copropietarios).toEqual({ set: [{ id: 9 }] });
    });

    test('lista esperada vacía con copropietarios vigentes → 409', async () => {
        stubRaw([9]);
        stubLoteVigente(7, [8]);
        const e = await errorDe(() => updatedLote(1, { copropietarioIds: [9], ...vio(7, []) }, 'ADMINISTRADOR'));
        expect(e).toMatchObject({ statusCode: 409 });
        expect(prismaMock.lote.update).not.toHaveBeenCalled();
    });

    test('titularidad coincidente: siguen las validaciones existentes (principal entre los copropietarios → 400)', async () => {
        stubRaw([7, 8]);
        stubLoteVigente(7, [8]);
        const e = await errorDe(() => updatedLote(1, { copropietarioIds: [8, 7], ...vio(7, [8]) }, 'ADMINISTRADOR'));
        expect(e).toMatchObject({ statusCode: 400, message: MENSAJE_PRINCIPAL_ES_COPROPIETARIO });
    });

    test('los valores esperados no se escriben', async () => {
        stubRaw([8, 9]);
        stubLoteVigente(7, [8]);
        await updatedLote(1, { copropietarioIds: [8, 9], descripcion: 'ok', ...vio(7, [8]) }, 'ADMINISTRADOR');
        const data = prismaMock.lote.update.mock.calls[0][0].data;
        expect(data).not.toHaveProperty('propietarioEsperadoId');
        expect(data).not.toHaveProperty('copropietarioIdsEsperados');
        expect(data.descripcion).toBe('ok');
    });

    test('una edición descriptiva no pide la titularidad esperada', async () => {
        stubRaw([]);
        stubLoteVigente(7, [8]);
        await updatedLote(1, { descripcion: 'solo descripción' }, 'ADMINISTRADOR');
        expect(prismaMock.lote.update.mock.calls[0][0].data).toEqual({ descripcion: 'solo descripción' });
    });

    test('TECNICO no puede enviar la titularidad esperada (403)', async () => {
        const e = await errorDe(() => updatedLote(1, { subestado: 'Construido', ...vio(7, [8]) }, 'TECNICO'));
        expect(e).toMatchObject({ statusCode: 403 });
    });
});

describe('lectura — copropietarios por rol', () => {
    test.each(['ADMINISTRADOR', 'GESTOR', 'TECNICO'])('%s recibe los copropietarios con documento', async (rol) => {
        prismaMock.lote.findUnique.mockResolvedValue(loteLeido());
        const lote: any = await getLoteById(1, rol);
        expect(lote.copropietarios).toEqual([persona(8), persona(9)]);
    });

    test('INMOBILIARIA: copropietarios sin documento, igual que el propietario', async () => {
        prismaMock.lote.findUnique.mockResolvedValue(loteLeido());
        const lote: any = await getLoteById(1, 'INMOBILIARIA', 3);
        expect(lote.copropietarios).toHaveLength(2);
        for (const c of [lote.propietario, ...lote.copropietarios]) {
            expect(c).not.toHaveProperty('identificadorTipo');
            expect(c).not.toHaveProperty('identificadorValor');
            expect(c).toHaveProperty('nombre');
        }
    });

    test('INMOBILIARIA en el listado: copropietarios sin documento', async () => {
        prismaMock.lote.findMany.mockResolvedValue([loteLeido()]);
        prismaMock.lote.count.mockResolvedValue(1);
        const { lotes }: any = await getAllLotes({}, 'INMOBILIARIA', 3);
        expect(lotes[0].copropietarios.every((c: any) => !('identificadorValor' in c))).toBe(true);
    });

    test('listado y detalle incluyen los copropietarios ordenados por id', async () => {
        prismaMock.lote.findMany.mockResolvedValue([]);
        prismaMock.lote.count.mockResolvedValue(0);
        prismaMock.lote.findUnique.mockResolvedValue(loteLeido());
        await getAllLotes({});
        await getLoteById(1, 'ADMINISTRADOR');
        for (const args of [prismaMock.lote.findMany.mock.calls[0][0], prismaMock.lote.findUnique.mock.calls[0][0]]) {
            expect(args.include.copropietarios).toEqual({
                select: { id: true, nombre: true, apellido: true, razonSocial: true, identificadorTipo: true, identificadorValor: true },
                orderBy: { id: 'asc' },
            });
        }
    });

    test('filtro propietarioId: principal o copropietario, combinado con los demás filtros', async () => {
        prismaMock.lote.findMany.mockResolvedValue([]);
        prismaMock.lote.count.mockResolvedValue(0);
        await getAllLotes({ propietarioId: 8, estado: 'Disponible' }, 'INMOBILIARIA');
        expect(prismaMock.lote.findMany.mock.calls[0][0].where).toEqual({
            estado: 'DISPONIBLE',
            NOT: { estado: 'NO_DISPONIBLE' },
            OR: [{ propietarioId: 8 }, { copropietarios: { some: { id: 8 } } }],
        });
    });
});
