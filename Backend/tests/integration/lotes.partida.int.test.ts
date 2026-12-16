// Partida inmobiliaria del lote (#429) contra PostgreSQL real, con los services reales: la columna la
// crea la migración 20261214130000_agregar_partida_a_lote, y la búsqueda y la unicidad del par
// partido + partida corren en la base.
import { createLote, getAllLotes, getLoteById, MENSAJE_PARTIDA_REPETIDA, updatedLote } from '../../src/services/lote.service';
import { crearPersona, prisma, resetDb } from './support/db';

let numero = 0;
async function nuevoLote(partida?: string, numPartido = 62) {
    const n = ++numero;
    const persona = await crearPersona();
    const fraccion = await prisma.fraccion.create({ data: { numero: 100 + n } });
    return createLote({
        tipo: 'Lote Venta', subestado: 'No Construido', numero: n, precio: 1000, numPartido,
        fraccionId: fraccion.id, propietarioId: persona.id, ...(partida !== undefined && { partida }),
    });
}

const buscar = async (partida: string) => (await getAllLotes({ partida }, 'ADMINISTRADOR')).lotes.map((l) => l.id);

beforeEach(async () => {
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

test('crear sin partida, agregarla después y borrarla; numPartido no cambia', async () => {
    const lote = await nuevoLote();
    expect(lote.partida).toBeNull();

    const editado = await updatedLote(lote.id, { partida: '062-012345-6' }, 'GESTOR');
    expect(editado.partida).toBe('062-012345-6');
    expect(await getLoteById(lote.id, 'ADMINISTRADOR')).toMatchObject({ partida: '062-012345-6', numPartido: 62 });

    await updatedLote(lote.id, { partida: null }, 'GESTOR');
    expect(await getLoteById(lote.id, 'ADMINISTRADOR')).toMatchObject({ partida: null, numPartido: 62 });
});

test('la búsqueda encuentra el lote por su partida completa o parcial y excluye a los que no coinciden', async () => {
    const a = await nuevoLote('062-012345-6');
    const b = await nuevoLote('0012345');
    await nuevoLote();

    expect(await buscar('062-012345-6')).toEqual([a.id]);
    expect(await buscar('12345')).toEqual([a.id, b.id]);
    expect(await buscar('999')).toEqual([]);
});

describe('la partida no se repite dentro del mismo partido', () => {
    const REPETIDA = { statusCode: 409, message: MENSAJE_PARTIDA_REPETIDA };

    test('crear: mismo par 409 sin crear el lote; la misma partida en otro partido sí', async () => {
        await nuevoLote('234567', 62);
        await expect(nuevoLote('234567', 62)).rejects.toMatchObject(REPETIDA);
        expect(await prisma.lote.count()).toBe(1);

        expect(await nuevoLote('234567', 55)).toMatchObject({ numPartido: 55, partida: '234567' });
    });

    test('puede haber varios lotes sin partida en el mismo partido', async () => {
        await nuevoLote();
        await nuevoLote();
        expect(await prisma.lote.count({ where: { numPartido: 62, partida: null } })).toBe(2);
    });

    test('editar la partida o el partido hacia un par ocupado: 409 y el lote no cambia', async () => {
        await nuevoLote('234567', 62);
        const mismoPartido = await nuevoLote('1', 62);
        const otroPartido = await nuevoLote('234567', 55);

        await expect(updatedLote(mismoPartido.id, { partida: '234567' }, 'GESTOR')).rejects.toMatchObject(REPETIDA);
        await expect(updatedLote(otroPartido.id, { numPartido: 62 }, 'GESTOR')).rejects.toMatchObject(REPETIDA);
        expect(await getLoteById(mismoPartido.id, 'ADMINISTRADOR')).toMatchObject({ numPartido: 62, partida: '1' });
        expect(await getLoteById(otroPartido.id, 'ADMINISTRADOR')).toMatchObject({ numPartido: 55, partida: '234567' });
    });

    test('reenviar el mismo par en el propio lote no choca; borrar la partida la libera', async () => {
        const a = await nuevoLote('234567', 62);
        expect(await updatedLote(a.id, { numPartido: 62, partida: '234567' }, 'GESTOR')).toMatchObject({ partida: '234567' });

        await updatedLote(a.id, { partida: null }, 'GESTOR');
        expect(await nuevoLote('234567', 62)).toMatchObject({ partida: '234567' });
    });

    test('dos altas simultáneas con el mismo par: entra una sola', async () => {
        const res = await Promise.allSettled([nuevoLote('234567', 62), nuevoLote('234567', 62)]);
        expect(res.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
        expect(res.find((r) => r.status === 'rejected')).toMatchObject({ reason: REPETIDA });
    });
});
