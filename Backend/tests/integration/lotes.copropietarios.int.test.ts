// Copropietarios de un lote (#427) contra PostgreSQL real, con los services reales.
//
// La relación es M:N implícita (_LoteCopropietarios), como Venta.compradores: su FK hacia Persona es
// ON DELETE CASCADE, así que borrar una persona copropietaria la quitaría del lote en silencio. El
// borrado definitivo la cuenta y responde 409; la edición del lote toma las personas FOR KEY SHARE
// (con el lote bloqueado), incompatible con el FOR UPDATE del borrado: se serializan.
import { createLote, deleteLote, getAllLotes, getLoteById, updatedLote, MENSAJE_PRINCIPAL_ES_COPROPIETARIO } from '../../src/services/lote.service';
import { deletePersonaDefinitivo, getPersonaById, MENSAJE_PERSONA_CON_ASOCIACIONES } from '../../src/services/persona.service';
import { crearPersona, esperarBloqueados, prisma, resetDb, resultado, retenerLock } from './support/db';

let numero = 0;
async function nuevoLote(propietarioId: number, copropietarioIds?: number[]) {
    const n = ++numero;
    const fraccion = await prisma.fraccion.create({ data: { numero: 100 + n } });
    return createLote({
        tipo: 'Lote Venta', subestado: 'No Construido', numero: n, precio: 1000, numPartido: 62,
        fraccionId: fraccion.id, propietarioId, ...(copropietarioIds && { copropietarioIds }),
    }) as Promise<any>;
}

async function copropietariosDe(loteId: number): Promise<number[]> {
    const lote = await prisma.lote.findUnique({ where: { id: loteId }, select: { copropietarios: { select: { id: true }, orderBy: { id: 'asc' } } } });
    return (lote?.copropietarios ?? []).map((c) => c.id);
}

async function principalDe(loteId: number) {
    return (await prisma.lote.findUnique({ where: { id: loteId }, select: { propietarioId: true } }))?.propietarioId;
}

/** Titularidad vigente, como la vería un formulario recién abierto (PR #433: obligatoria al cambiarla). */
async function vista(loteId: number) {
    return { propietarioEsperadoId: (await principalDe(loteId)) as number, copropietarioIdsEsperados: await copropietariosDe(loteId) };
}

beforeEach(async () => {
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('alta', () => {
    test('con 0 copropietarios', async () => {
        const p = await crearPersona();
        const lote = await nuevoLote(p.id);
        expect(lote.copropietarios).toEqual([]);
        expect(await copropietariosDe(lote.id)).toEqual([]);
    });

    test('con N copropietarios: la respuesta y la base los informan', async () => {
        const [p, a, b] = [await crearPersona(), await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(p.id, [b.id, a.id]);
        expect(lote.copropietarios.map((c: any) => c.id)).toEqual([a.id, b.id]);
        expect(lote.propietario.id).toBe(p.id);
        expect(await copropietariosDe(lote.id)).toEqual([a.id, b.id]);
    });

    test('principal repetido como copropietario → 400 y no se crea el lote', async () => {
        const [p, a] = [await crearPersona(), await crearPersona()];
        const r = await resultado(nuevoLote(p.id, [a.id, p.id]));
        expect(r.ok).toBe(false);
        expect((r as any).error).toMatchObject({ statusCode: 400, message: MENSAJE_PRINCIPAL_ES_COPROPIETARIO });
        expect(await prisma.lote.count()).toBe(0);
    });

    test('persona inexistente → 404 y no se crea el lote', async () => {
        const [p, a] = [await crearPersona(), await crearPersona()];
        const r = await resultado(nuevoLote(p.id, [a.id, 987654]));
        expect((r as any).error).toMatchObject({ statusCode: 404, message: 'Copropietario no encontrado (personaId: 987654)' });
        expect(await prisma.lote.count()).toBe(0);
    });
});

describe('edición', () => {
    test('agregar, no enviar el campo (se conservan), quitar uno y quitar todos', async () => {
        const [p, a, b, c] = [await crearPersona(), await crearPersona(), await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(p.id, [a.id]);

        const agregado: any = await updatedLote(lote.id, { copropietarioIds: [a.id, b.id, c.id], ...(await vista(lote.id)) }, 'GESTOR');
        expect(agregado.copropietarios.map((x: any) => x.id)).toEqual([a.id, b.id, c.id]);

        const descriptivo: any = await updatedLote(lote.id, { descripcion: 'solo descripción' }, 'ADMINISTRADOR');
        expect(descriptivo.copropietarios.map((x: any) => x.id)).toEqual([a.id, b.id, c.id]);

        await updatedLote(lote.id, { copropietarioIds: [c.id], ...(await vista(lote.id)) }, 'ADMINISTRADOR');
        expect(await copropietariosDe(lote.id)).toEqual([c.id]);

        await updatedLote(lote.id, { copropietarioIds: [], ...(await vista(lote.id)) }, 'ADMINISTRADOR');
        expect(await copropietariosDe(lote.id)).toEqual([]);
        // Las personas no se tocan.
        expect(await prisma.persona.count({ where: { id: { in: [a.id, b.id, c.id] } } })).toBe(3);
    });

    test('copropietarioIds con el principal vigente → 400 sin escribir nada', async () => {
        const [p, a] = [await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(p.id, [a.id]);
        const r = await resultado(updatedLote(lote.id, { copropietarioIds: [p.id], descripcion: 'no', ...(await vista(lote.id)) }, 'ADMINISTRADOR'));
        expect((r as any).error).toMatchObject({ statusCode: 400, message: MENSAJE_PRINCIPAL_ES_COPROPIETARIO });
        expect(await copropietariosDe(lote.id)).toEqual([a.id]);
        expect((await prisma.lote.findUnique({ where: { id: lote.id } }))?.descripcion).toBeNull();
    });

    test('nuevo principal que era copropietario sin informar los copropietarios → 400 sin cambios', async () => {
        const [p, a, b] = [await crearPersona(), await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(p.id, [a.id, b.id]);
        const r = await resultado(updatedLote(lote.id, { propietarioId: a.id, ...(await vista(lote.id)) }, 'ADMINISTRADOR'));
        expect((r as any).error).toMatchObject({ statusCode: 400, message: MENSAJE_PRINCIPAL_ES_COPROPIETARIO });
        expect(await principalDe(lote.id)).toBe(p.id);
        expect(await copropietariosDe(lote.id)).toEqual([a.id, b.id]);
    });

    test('promover un copropietario enviando el conjunto nuevo: principal y copropietarios cambian juntos', async () => {
        const [p, a, b] = [await crearPersona(), await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(p.id, [a.id, b.id]);
        await updatedLote(lote.id, { propietarioId: a.id, copropietarioIds: [p.id, b.id], ...(await vista(lote.id)) }, 'ADMINISTRADOR');
        expect(await principalDe(lote.id)).toBe(a.id);
        expect(await copropietariosDe(lote.id)).toEqual([p.id, b.id]);
    });

    test('persona inexistente → 404 y la edición completa no se aplica', async () => {
        const [p, a] = [await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(p.id, [a.id]);
        const r = await resultado(updatedLote(lote.id, { copropietarioIds: [999999], descripcion: 'no', ...(await vista(lote.id)) }, 'ADMINISTRADOR'));
        expect((r as any).error).toMatchObject({ statusCode: 404 });
        expect(await copropietariosDe(lote.id)).toEqual([a.id]);
        expect((await prisma.lote.findUnique({ where: { id: lote.id } }))?.descripcion).toBeNull();
    });
});

describe('lectura, filtro y ficha de persona', () => {
    test('filtro propietarioId encuentra el lote por principal o por copropietario, y no por otros', async () => {
        const [p, a, otro] = [await crearPersona(), await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(p.id, [a.id]);
        const ajeno = await nuevoLote(otro.id);

        const porCopro = await getAllLotes({ propietarioId: a.id }, 'ADMINISTRADOR');
        expect(porCopro.lotes.map((l: any) => l.id)).toEqual([lote.id]);
        const porPrincipal = await getAllLotes({ propietarioId: p.id }, 'ADMINISTRADOR');
        expect(porPrincipal.lotes.map((l: any) => l.id)).toEqual([lote.id]);
        const porOtro = await getAllLotes({ propietarioId: otro.id }, 'GESTOR');
        expect(porOtro.lotes.map((l: any) => l.id)).toEqual([ajeno.id]);
    });

    test('INMOBILIARIA no recibe el documento de los copropietarios; ADMINISTRADOR sí', async () => {
        const [p, a] = [await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(p.id, [a.id]);

        const inmo: any = await getLoteById(lote.id, 'INMOBILIARIA', 1);
        expect(inmo.copropietarios).toEqual([{ id: a.id, nombre: a.nombre, apellido: a.apellido, razonSocial: null }]);
        const { lotes } = await getAllLotes({}, 'INMOBILIARIA', 1);
        expect((lotes[0] as any).copropietarios[0]).not.toHaveProperty('identificadorValor');

        const admin: any = await getLoteById(lote.id, 'ADMINISTRADOR');
        expect(admin.copropietarios[0]).toMatchObject({ id: a.id, identificadorTipo: 'DNI', identificadorValor: a.identificadorValor });
    });

    test('la ficha de la persona lista los lotes como propietaria y como copropietaria', async () => {
        const [p, a] = [await crearPersona(), await crearPersona()];
        const propio = await nuevoLote(a.id);
        const enCopropiedad = await nuevoLote(p.id, [a.id]);

        const ficha: any = await getPersonaById(a.id, { role: 'ADMINISTRADOR' });
        expect(ficha.lotesPropios.map((l: any) => l.id)).toEqual([propio.id]);
        expect(ficha.lotesCopropiedad.map((l: any) => l.id)).toEqual([enCopropiedad.id]);
        expect(ficha._count).toMatchObject({ lotesPropios: 1, lotesCopropiedad: 1 });
        expect(ficha.esPropietario).toBe(true);
    });

    test('borrar un lote con copropietarios quita el vínculo y conserva las personas', async () => {
        const [p, a] = [await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(p.id, [a.id]);
        await deleteLote(lote.id, 'ADMINISTRADOR');
        expect(await prisma.persona.findUnique({ where: { id: a.id } })).not.toBeNull();
        expect(Number((await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM "_LoteCopropietarios"`)[0].n)).toBe(0);
    });
});

describe('borrado de una persona copropietaria', () => {
    test('borrado definitivo → 409 con el mismo mensaje que para el propietario, y la copropiedad se conserva', async () => {
        const [p, a] = [await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(p.id, [a.id]);

        const r = await resultado(deletePersonaDefinitivo(a.id));
        expect((r as any).error).toMatchObject({ statusCode: 409, message: MENSAJE_PERSONA_CON_ASOCIACIONES });
        expect(await copropietariosDe(lote.id)).toEqual([a.id]);
    });

    test('la copropiedad se agrega mientras el borrado está en curso → 409 y se conserva', async () => {
        const [p, x] = [await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(p.id);

        // Alta de la copropiedad sin confirmar (su FK tomó FOR KEY SHARE sobre la persona).
        const alta = retenerLock((tx) =>
            tx.lote.update({ where: { id: lote.id }, data: { copropietarios: { connect: { id: x.id } } } }),
        );
        await alta.tomado;

        const borrado = resultado(deletePersonaDefinitivo(x.id));
        await esperarBloqueados(1);
        alta.liberar();
        await alta.terminado;

        const r = await borrado;
        expect((r as any).error).toMatchObject({ statusCode: 409, message: MENSAJE_PERSONA_CON_ASOCIACIONES });
        expect(await copropietariosDe(lote.id)).toEqual([x.id]);
    });

    test('el borrado llega primero → la edición espera, ve la persona borrada (404) y no escribe nada', async () => {
        const [p, x] = [await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(p.id);

        // Misma secuencia que el borrado transaccional: FOR UPDATE, (conteo = 0) y DELETE al confirmar.
        const borrado = retenerLock(
            (tx) => tx.$queryRaw`SELECT "id" FROM "Persona" WHERE "id" = ${x.id} FOR UPDATE`,
            (tx) => tx.persona.delete({ where: { id: x.id } }),
        );
        await borrado.tomado;

        const visto = await vista(lote.id);
        const edicion = resultado(updatedLote(lote.id, { copropietarioIds: [x.id], descripcion: 'no', ...visto }, 'ADMINISTRADOR'));
        await esperarBloqueados(1); // FOR KEY SHARE de la edición espera el FOR UPDATE del borrado
        borrado.liberar();
        await borrado.terminado;

        const r = await edicion;
        expect((r as any).error).toMatchObject({ statusCode: 404, message: `Copropietario no encontrado (personaId: ${x.id})` });
        expect(await copropietariosDe(lote.id)).toEqual([]);
        expect((await prisma.lote.findUnique({ where: { id: lote.id } }))?.descripcion).toBeNull();
    });
});
