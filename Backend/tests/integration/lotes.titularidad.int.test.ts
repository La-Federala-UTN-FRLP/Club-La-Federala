// Titularidad de un lote frente a formularios desactualizados (PR #433) contra PostgreSQL real, con
// los services reales.
//
// La titularidad es el propietario principal y el conjunto de copropietarios juntos. El bloqueo del
// lote serializa las ediciones, pero no alcanza: `copropietarioIds` reemplaza el conjunto completo
// (`set`) y una edición armada sobre datos viejos borraba en silencio lo que otra había confirmado.
// Cada cambio de titularidad informa la que vio el formulario (propietarioEsperadoId,
// copropietarioIdsEsperados); si no es la vigente, leída con el lote bloqueado, 409 sin escribir nada.
//
// Se distinguen dos situaciones:
// - solicitud desactualizada: la otra edición ya confirmó cuando llega esta;
// - edición concurrente: las dos esperan el lote a la vez (se retiene el lock del lote y se espera,
//   consultando pg_stat_activity, a que ambas estén bloqueadas); gana la primera que lo obtiene y la
//   otra ve la titularidad ya cambiada.
import { Prisma } from '../../src/generated/prisma';
import { createLote, updatedLote, MENSAJE_PRINCIPAL_ES_COPROPIETARIO } from '../../src/services/lote.service';
import { bloquearLote, crearPersona, esperarBloqueados, prisma, resetDb, resultado, retenerLock } from './support/db';

const ROL = 'ADMINISTRADOR';
const CONFLICTO = { statusCode: 409, message: expect.stringMatching(/cambió desde que abriste el formulario/) };

let numero = 0;
async function nuevoLote(propietarioId: number, copropietarioIds: number[] = []) {
    const n = ++numero;
    const fraccion = await prisma.fraccion.create({ data: { numero: 500 + n } });
    return createLote({
        tipo: 'Lote Venta', subestado: 'No Construido', numero: n, precio: 1000, numPartido: 62,
        fraccionId: fraccion.id, propietarioId, copropietarioIds,
    }) as Promise<{ id: number }>;
}

/** Titularidad persistida (principal y copropietarios ordenados). */
async function titularidad(loteId: number) {
    const lote = await prisma.lote.findUniqueOrThrow({
        where: { id: loteId },
        select: { propietarioId: true, copropietarios: { select: { id: true }, orderBy: { id: 'asc' } } },
    });
    return { principal: lote.propietarioId, copropietarios: lote.copropietarios.map((c) => c.id) };
}

/** Lo que vio un formulario abierto ahora: los valores esperados de la titularidad. */
async function abrirFormulario(loteId: number) {
    const { principal, copropietarios } = await titularidad(loteId);
    return { propietarioEsperadoId: principal, copropietarioIdsEsperados: copropietarios };
}

/** Todo lo que una edición rechazada no debe tocar. */
async function fotoDelLote(loteId: number) {
    const { estado, precio, descripcion, ...resto } = await prisma.lote.findUniqueOrThrow({ where: { id: loteId } });
    return {
        ...(await titularidad(loteId)),
        estado, precio, descripcion, resto,
        alquileres: await prisma.alquiler.count({ where: { loteId } }),
    };
}

/** Ana principal y Bruno copropietario; Carlos, Daniela y Eva disponibles. */
async function escenario() {
    const [ana, bruno, carlos, daniela, eva] = [
        await crearPersona({ nombre: 'Ana' }), await crearPersona({ nombre: 'Bruno' }), await crearPersona({ nombre: 'Carlos' }),
        await crearPersona({ nombre: 'Daniela' }), await crearPersona({ nombre: 'Eva' }),
    ];
    const lote = await nuevoLote(ana.id, [bruno.id]);
    return { lote, ana: ana.id, bruno: bruno.id, carlos: carlos.id, daniela: daniela.id, eva: eva.id };
}

/**
 * Dos ediciones del mismo lote que esperan su lock al mismo tiempo. Devuelve los dos resultados
 * cuando ambas terminaron. El orden en que obtienen el lote lo decide PostgreSQL.
 */
async function enCarrera(loteId: number, a: () => Promise<unknown>, b: () => Promise<unknown>) {
    const retencion = retenerLock(bloquearLote(loteId));
    await retencion.tomado;
    const ra = resultado(a());
    const rb = resultado(b());
    await esperarBloqueados(2);
    retencion.liberar();
    await retencion.terminado;
    return [await ra, await rb] as const;
}

beforeEach(async () => {
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('titularidad esperada coincidente', () => {
    test('1. agregar un copropietario con la titularidad vigente', async () => {
        const { lote, ana, bruno, carlos } = await escenario();
        const r: any = await updatedLote(lote.id, { copropietarioIds: [bruno, carlos], ...(await abrirFormulario(lote.id)) }, ROL);
        expect(r.copropietarios.map((c: any) => c.id)).toEqual([bruno, carlos]);
        expect(await titularidad(lote.id)).toEqual({ principal: ana, copropietarios: [bruno, carlos] });
    });

    test('6. el principal pasa a ser un copropietario: la edición representa el conjunto resultante', async () => {
        const { lote, ana, bruno } = await escenario();
        // Bruno pasa a principal y Ana queda como copropietaria porque la edición lo dice explícitamente.
        await updatedLote(lote.id, { propietarioId: bruno, copropietarioIds: [ana], ...(await abrirFormulario(lote.id)) }, ROL);
        expect(await titularidad(lote.id)).toEqual({ principal: bruno, copropietarios: [ana] });
    });

    test('6b. el backend no conserva ni agrega al principal anterior por su cuenta', async () => {
        const { lote, bruno } = await escenario();
        await updatedLote(lote.id, { propietarioId: bruno, copropietarioIds: [], ...(await abrirFormulario(lote.id)) }, ROL);
        expect(await titularidad(lote.id)).toEqual({ principal: bruno, copropietarios: [] });
    });

    test('7. cambio conjunto válido de principal y copropietarios', async () => {
        const { lote, ana, carlos, daniela } = await escenario();
        await updatedLote(lote.id, { propietarioId: carlos, copropietarioIds: [daniela, ana], ...(await abrirFormulario(lote.id)) }, ROL);
        expect(await titularidad(lote.id)).toEqual({ principal: carlos, copropietarios: [ana, daniela].sort((x, y) => x - y) });
    });

    test('9. lista esperada vacía: un lote sin copropietarios recibe el primero', async () => {
        const [ana, bruno] = [await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(ana.id);
        await updatedLote(lote.id, { copropietarioIds: [bruno.id], propietarioEsperadoId: ana.id, copropietarioIdsEsperados: [] }, ROL);
        expect(await titularidad(lote.id)).toEqual({ principal: ana.id, copropietarios: [bruno.id] });
    });

    test('10. el mismo conjunto en otro orden no es un cambio', async () => {
        const { lote, ana, bruno, carlos, daniela } = await escenario();
        await updatedLote(lote.id, { copropietarioIds: [bruno, carlos], ...(await abrirFormulario(lote.id)) }, ROL);
        await updatedLote(lote.id, {
            copropietarioIds: [daniela, carlos, bruno], propietarioEsperadoId: ana, copropietarioIdsEsperados: [carlos, bruno],
        }, ROL);
        expect(await titularidad(lote.id)).toEqual({ principal: ana, copropietarios: [bruno, carlos, daniela] });
    });

    test('titularidad coincidente: siguen las validaciones existentes (principal entre los copropietarios → 400)', async () => {
        const { lote, ana } = await escenario();
        const antes = await fotoDelLote(lote.id);
        const r = await resultado(updatedLote(lote.id, { copropietarioIds: [ana], descripcion: 'no', ...(await abrirFormulario(lote.id)) }, ROL));
        expect((r as any).error).toMatchObject({ statusCode: 400, message: MENSAJE_PRINCIPAL_ES_COPROPIETARIO });
        expect(await fotoDelLote(lote.id)).toEqual(antes);
    });
});

describe('solicitud desactualizada: la otra edición ya confirmó', () => {
    test('2. dos operadores agregan personas distintas: el segundo recibe 409 y Carlos se conserva', async () => {
        const { lote, ana, bruno, carlos, daniela } = await escenario();
        const formA = await abrirFormulario(lote.id);
        const formB = await abrirFormulario(lote.id);

        await updatedLote(lote.id, { copropietarioIds: [bruno, carlos], ...formA }, ROL);
        const antes = await fotoDelLote(lote.id);

        const r = await resultado(updatedLote(lote.id, { copropietarioIds: [bruno, daniela], descripcion: 'B', ...formB }, ROL));
        expect((r as any).error).toMatchObject(CONFLICTO);
        expect(await fotoDelLote(lote.id)).toEqual(antes);
        expect(antes).toMatchObject({ principal: ana, copropietarios: [bruno, carlos] });
    });

    test('3. quitar un copropietario desde un formulario viejo no borra al que se agregó después', async () => {
        const { lote, ana, bruno, carlos } = await escenario();
        const formB = await abrirFormulario(lote.id);
        await updatedLote(lote.id, { copropietarioIds: [bruno, carlos], ...(await abrirFormulario(lote.id)) }, ROL);

        // B quiere quitar a Bruno; con el conjunto que vio, eso borraría también a Carlos.
        const r = await resultado(updatedLote(lote.id, { copropietarioIds: [], ...formB }, ROL));
        expect((r as any).error).toMatchObject(CONFLICTO);
        expect(await titularidad(lote.id)).toEqual({ principal: ana, copropietarios: [bruno, carlos] });
    });

    test('3b. un formulario viejo no reincorpora a un copropietario que otro operador quitó', async () => {
        const { lote, ana, bruno, daniela } = await escenario();
        const formB = await abrirFormulario(lote.id);
        await updatedLote(lote.id, { copropietarioIds: [], ...(await abrirFormulario(lote.id)) }, ROL);

        const r = await resultado(updatedLote(lote.id, { copropietarioIds: [bruno, daniela], ...formB }, ROL));
        expect((r as any).error).toMatchObject(CONFLICTO);
        expect(await titularidad(lote.id)).toEqual({ principal: ana, copropietarios: [] });
    });

    test('4. quitar todos los copropietarios desde un formulario viejo → 409, se conservan todos', async () => {
        const { lote, ana, bruno, carlos } = await escenario();
        const formB = await abrirFormulario(lote.id);
        await updatedLote(lote.id, { copropietarioIds: [bruno, carlos], ...(await abrirFormulario(lote.id)) }, ROL);

        const r = await resultado(updatedLote(lote.id, { copropietarioIds: [], ...formB }, ROL));
        expect((r as any).error).toMatchObject(CONFLICTO);
        expect(await titularidad(lote.id)).toEqual({ principal: ana, copropietarios: [bruno, carlos] });
    });

    test('5. el principal cambió entre la consulta y el guardado: agregar un copropietario → 409', async () => {
        const { lote, bruno, daniela, eva } = await escenario();
        const formB = await abrirFormulario(lote.id);
        await updatedLote(lote.id, { propietarioId: eva, ...(await abrirFormulario(lote.id)) }, ROL);

        const r = await resultado(updatedLote(lote.id, { copropietarioIds: [bruno, daniela], ...formB }, ROL));
        expect((r as any).error).toMatchObject(CONFLICTO);
        expect(await titularidad(lote.id)).toEqual({ principal: eva, copropietarios: [bruno] });
    });

    test('5b. el principal cambió entre la consulta y el guardado: otro cambio de principal → 409', async () => {
        const { lote, bruno, daniela, eva } = await escenario();
        const formB = await abrirFormulario(lote.id);
        await updatedLote(lote.id, { propietarioId: eva, ...(await abrirFormulario(lote.id)) }, ROL);

        const r = await resultado(updatedLote(lote.id, { propietarioId: daniela, ...formB }, ROL));
        expect((r as any).error).toMatchObject(CONFLICTO);
        expect(await titularidad(lote.id)).toEqual({ principal: eva, copropietarios: [bruno] });
    });

    test('6c. promover a un copropietario desde un formulario viejo → 409 (otro ya lo promovió y conservó a Ana)', async () => {
        const { lote, ana, bruno } = await escenario();
        const formB = await abrirFormulario(lote.id);
        await updatedLote(lote.id, { propietarioId: bruno, copropietarioIds: [ana], ...(await abrirFormulario(lote.id)) }, ROL);

        // B también promueve a Bruno, pero quita a Ana: con datos viejos no puede decidir sobre ella.
        const r = await resultado(updatedLote(lote.id, { propietarioId: bruno, copropietarioIds: [], ...formB }, ROL));
        expect((r as any).error).toMatchObject(CONFLICTO);
        expect(await titularidad(lote.id)).toEqual({ principal: bruno, copropietarios: [ana] });
    });

    test('9b. lista esperada vacía desactualizada: otro agregó un copropietario → 409', async () => {
        const [ana, bruno, carlos] = [await crearPersona(), await crearPersona(), await crearPersona()];
        const lote = await nuevoLote(ana.id);
        const formB = await abrirFormulario(lote.id);
        expect(formB.copropietarioIdsEsperados).toEqual([]);
        await updatedLote(lote.id, { copropietarioIds: [bruno.id], ...(await abrirFormulario(lote.id)) }, ROL);

        const r = await resultado(updatedLote(lote.id, { copropietarioIds: [carlos.id], ...formB }, ROL));
        expect((r as any).error).toMatchObject(CONFLICTO);
        expect(await titularidad(lote.id)).toEqual({ principal: ana.id, copropietarios: [bruno.id] });
    });

    test('11. una edición solo descriptiva no envía titularidad y no la toca', async () => {
        const { lote, ana, bruno, carlos } = await escenario();
        await updatedLote(lote.id, { copropietarioIds: [bruno, carlos], ...(await abrirFormulario(lote.id)) }, ROL);

        await updatedLote(lote.id, { descripcion: 'Frente al lago' }, ROL);
        expect(await titularidad(lote.id)).toEqual({ principal: ana, copropietarios: [bruno, carlos] });
        expect((await prisma.lote.findUniqueOrThrow({ where: { id: lote.id } })).descripcion).toBe('Frente al lago');
    });

    test('12. rechazo atómico: descripción, estado, precio y alquiler válidos con titularidad vieja → nada se escribe', async () => {
        const { lote, bruno, carlos, daniela } = await escenario();
        const inquilino = await crearPersona();
        const formB = await abrirFormulario(lote.id);
        await updatedLote(lote.id, { copropietarioIds: [bruno, carlos], ...(await abrirFormulario(lote.id)) }, ROL);
        const antes = await fotoDelLote(lote.id);

        const r = await resultado(updatedLote(lote.id, {
            descripcion: 'B', estado: 'No Disponible', estadoEsperado: 'Disponible', precio: 2000, precioEsperado: 1000,
            ocupacion: 'ALQUILADO', inquilinoId: inquilino.id, alquilerActivoEsperadoId: null,
            copropietarioIds: [bruno, daniela], ...formB,
        }, ROL));
        expect((r as any).error).toMatchObject(CONFLICTO);
        expect(await fotoDelLote(lote.id)).toEqual(antes);
        expect(antes).toMatchObject({ estado: 'DISPONIBLE', precio: new Prisma.Decimal(1000), alquileres: 0 });
    });
});

describe('8. valores esperados omitidos → 400 sin escribir', () => {
    test.each([
        ['copropietarioIds sin ninguno', (ids: { bruno: number; carlos: number }) => ({ copropietarioIds: [ids.bruno, ids.carlos] })],
        ['propietarioId sin ninguno', (ids: { eva: number }) => ({ propietarioId: ids.eva })],
        ['copropietarioIds sin copropietarioIdsEsperados', (ids: { ana: number; carlos: number }) => ({ copropietarioIds: [ids.carlos], propietarioEsperadoId: ids.ana })],
        ['propietarioId sin propietarioEsperadoId', (ids: { bruno: number; eva: number }) => ({ propietarioId: ids.eva, copropietarioIdsEsperados: [ids.bruno] })],
    ] as const)('%s', async (_n, cuerpo) => {
        const ids = await escenario();
        const antes = await fotoDelLote(ids.lote.id);
        const r = await resultado(updatedLote(ids.lote.id, { ...cuerpo(ids as any), descripcion: 'no' }, ROL));
        expect((r as any).error).toMatchObject({ statusCode: 400, message: expect.stringMatching(/propietarioEsperadoId|copropietarioIdsEsperados/) });
        expect(await fotoDelLote(ids.lote.id)).toEqual(antes);
    });
});

describe('edición concurrente: las dos esperan el lote a la vez', () => {
    test('2c. dos operadores agregan personas distintas desde la misma referencia: una gana, la otra 409', async () => {
        const { lote, ana, bruno, carlos, daniela } = await escenario();
        const form = await abrirFormulario(lote.id);

        const [rA, rB] = await enCarrera(
            lote.id,
            () => updatedLote(lote.id, { copropietarioIds: [bruno, carlos], descripcion: 'A', ...form }, ROL),
            () => updatedLote(lote.id, { copropietarioIds: [bruno, daniela], descripcion: 'B', ...form }, ROL),
        );

        const ganadores = [rA, rB].filter((r) => r.ok);
        const perdedores = [rA, rB].filter((r) => !r.ok);
        expect(ganadores).toHaveLength(1);
        expect(perdedores).toHaveLength(1);
        expect((perdedores[0] as any).error).toMatchObject(CONFLICTO);

        const gano = rA.ok ? { otro: carlos, desc: 'A' } : { otro: daniela, desc: 'B' };
        expect(await titularidad(lote.id)).toEqual({ principal: ana, copropietarios: [bruno, gano.otro] });
        expect((await prisma.lote.findUniqueOrThrow({ where: { id: lote.id } })).descripcion).toBe(gano.desc);
    });

    test('3c. uno quita a Bruno y otro agrega a Daniela a la vez: el perdedor no reincorpora ni borra a nadie', async () => {
        const { lote, ana, bruno, daniela } = await escenario();
        const form = await abrirFormulario(lote.id);

        const [rQuitar, rAgregar] = await enCarrera(
            lote.id,
            () => updatedLote(lote.id, { copropietarioIds: [], ...form }, ROL),
            () => updatedLote(lote.id, { copropietarioIds: [bruno, daniela], ...form }, ROL),
        );

        expect([rQuitar.ok, rAgregar.ok].filter(Boolean)).toHaveLength(1);
        const perdedor = rQuitar.ok ? rAgregar : rQuitar;
        expect((perdedor as any).error).toMatchObject(CONFLICTO);
        expect(await titularidad(lote.id)).toEqual({ principal: ana, copropietarios: rQuitar.ok ? [] : [bruno, daniela] });
    });

    test('5c. uno cambia el principal y otro agrega un copropietario a la vez: una gana, la otra 409', async () => {
        const { lote, ana, bruno, daniela, eva } = await escenario();
        const form = await abrirFormulario(lote.id);

        const [rPrincipal, rCopro] = await enCarrera(
            lote.id,
            () => updatedLote(lote.id, { propietarioId: eva, ...form }, ROL),
            () => updatedLote(lote.id, { copropietarioIds: [bruno, daniela], ...form }, ROL),
        );

        expect([rPrincipal.ok, rCopro.ok].filter(Boolean)).toHaveLength(1);
        const perdedor = rPrincipal.ok ? rCopro : rPrincipal;
        expect((perdedor as any).error).toMatchObject(CONFLICTO);
        expect(await titularidad(lote.id)).toEqual(
            rPrincipal.ok ? { principal: eva, copropietarios: [bruno] } : { principal: ana, copropietarios: [bruno, daniela] },
        );
    });

    test('la edición descriptiva concurrente no compite por la titularidad: las dos se aplican', async () => {
        const { lote, ana, bruno, carlos } = await escenario();
        const form = await abrirFormulario(lote.id);

        const [rCopro, rDesc] = await enCarrera(
            lote.id,
            () => updatedLote(lote.id, { copropietarioIds: [bruno, carlos], ...form }, ROL),
            () => updatedLote(lote.id, { descripcion: 'Frente al lago' }, ROL),
        );

        expect(rCopro.ok && rDesc.ok).toBe(true);
        expect(await titularidad(lote.id)).toEqual({ principal: ana, copropietarios: [bruno, carlos] });
        expect((await prisma.lote.findUniqueOrThrow({ where: { id: lote.id } })).descripcion).toBe('Frente al lago');
    });
});
