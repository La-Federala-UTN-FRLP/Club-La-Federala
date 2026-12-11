// Integridad del editor genérico de lotes (#396) y de los alquileres activos (#398). PostgreSQL real
// y services reales. Las carreras se fuerzan sin sleeps (retenerLock + esperarBloqueados).
//
// El editor del frontend mandaba todo el formulario al guardar (estado, precio, ocupación…), con
// los valores que tenía al abrirse. `formularioViejo` reproduce ese payload; el editor corregido
// manda solo los campos modificados y, para los comerciales, el valor que vio al abrir.
import { Prisma } from '../../src/generated/prisma';
import { createOfertaReserva, createReserva } from '../../src/services/reserva.service';
import { createVenta } from '../../src/services/venta.service';
import { createPrioridad } from '../../src/services/prioridad.service';
import { aplicarPromocion, quitarPromocion } from '../../src/services/promocion.service';
import { createLote, getLoteById, MENSAJE_ESTADO_INICIAL_LOTE, updatedLote } from '../../src/services/lote.service';
import { deletePersonaDefinitivo, eliminarPersona } from '../../src/services/persona.service';
import { expirePromotions } from '../../src/jobs/expirePromotions';
import {
    bloquearLote, crearLote, crearPersona, esperarBloqueados, prisma, resetDb, resultado, retenerLock,
} from './support/db';

const ADMIN = { role: 'ADMINISTRADOR' };
const DIA = 24 * 60 * 60 * 1000;
const PRECIO = new Prisma.Decimal('1000.00');

let secuencia = 0;
const siguiente = () => ++secuencia;

async function loteDisponible() {
    const lote = await crearLote();
    await prisma.lote.update({ where: { id: lote.id }, data: { precio: PRECIO, subestado: 'NO_CONSTRUIDO', tipo: 'LOTE_VENTA' } });
    return prisma.lote.findUniqueOrThrow({ where: { id: lote.id } });
}

const lote = (id: number) => prisma.lote.findUniqueOrThrow({ where: { id } });
const editar = (id: number, data: Record<string, unknown>, role = 'ADMINISTRADOR') => updatedLote(id, data, role);
const activos = (loteId: number) => prisma.alquiler.findMany({ where: { loteId, estado: 'ACTIVO' }, orderBy: { id: 'asc' } });

const ETIQUETA: Record<string, string> = {
    DISPONIBLE: 'Disponible', RESERVADO: 'Reservado', VENDIDO: 'Vendido', NO_DISPONIBLE: 'No Disponible',
    EN_PROMOCION: 'En Promoción', CON_PRIORIDAD: 'Con Prioridad',
};

/** Cambio de estado desde un formulario recién abierto (informa el estado vigente como esperado). */
async function editarEstado(id: number, estado: string, extra: Record<string, unknown> = {}, role = 'ADMINISTRADOR') {
    const actual = await lote(id);
    return editar(id, { estado, estadoEsperado: ETIQUETA[actual.estado], ...extra }, role);
}

/** Cambio de ocupación desde un formulario recién abierto (informa el alquiler activo vigente). */
async function ocupar(id: number, ocupacion: 'ALQUILADO' | 'NO_ALQUILADO', inquilinoId?: number) {
    const [actual] = await activos(id);
    return editar(id, { ocupacion, ...(inquilinoId ? { inquilinoId } : {}), alquilerActivoEsperadoId: actual?.id ?? null });
}

/** Payload que mandaba el editor anterior: todo el formulario con los valores del momento de abrirlo. */
function formularioViejo(abierto: { propietarioId: number }, cambios: Record<string, unknown>) {
    return {
        tipo: 'Lote Venta', estado: 'Disponible', subestado: 'No Construido', numPartido: 62,
        precio: 1000, descripcion: '', deuda: false, propietarioId: abierto.propietarioId, ocupacion: 'NO_ALQUILADO',
        ...cambios,
    };
}

/**
 * El mismo formulario completo, pero informando los valores que vio al abrirse (ya desactualizados).
 * Como reenvía propietarioId, informa también la titularidad que vio (PR #433): esa no cambió.
 */
const vistoAlAbrir = (abierto: { propietarioId: number }) => ({
    estadoEsperado: 'Disponible', precioEsperado: 1000, alquilerActivoEsperadoId: null,
    propietarioEsperadoId: abierto.propietarioId, copropietarioIdsEsperados: [],
});

/** Lo que devuelve updatedLote, con la ocupación resultante (PR #426). */
type RespuestaLote = {
    ocupacion?: string;
    inquilinoId?: number | null;
    alquilerActivo?: { id: number; inquilino: { id: number } } | null;
};
const respuesta = (r: unknown) => r as RespuestaLote;

async function reservar(loteId: number) {
    const cliente = await crearPersona();
    return createReserva(
        {
            fechaReserva: new Date().toISOString(), loteId, clienteId: cliente.id, numero: `R-${siguiente()}`,
            fechaFinReserva: new Date(Date.now() + 15 * DIA).toISOString(), ofertaInicial: 800,
        },
        ADMIN,
    );
}

async function vender(loteId: number) {
    const comprador = await crearPersona();
    return createVenta({
        loteId, compradorId: comprador.id, numero: `V-${siguiente()}`, fechaVenta: new Date().toISOString(),
        monto: 800, tipoPago: 'CONTADO',
    } as any);
}

const promocionar = (loteId: number) => aplicarPromocion(loteId, { precioPromocional: 800, fin: new Date(Date.now() + 10 * DIA) });

const darPrioridad = (loteId: number) =>
    createPrioridad(
        { numero: `P-${siguiente()}`, loteId, fechaInicio: new Date(Date.now() - DIA).toISOString(), fechaFin: new Date(Date.now() + 30 * DIA).toISOString() },
        ADMIN,
    );

/** Retiene el lock del lote, arranca las operaciones de a una (en ese orden de cola) y libera. */
async function enOrden(loteId: number, operaciones: Array<() => Promise<unknown>>) {
    const bloqueo = retenerLock(bloquearLote(loteId));
    await bloqueo.tomado;
    const pendientes = [];
    for (const [i, op] of operaciones.entries()) {
        pendientes.push(resultado(op()));
        await esperarBloqueados(i + 1);
    }
    bloqueo.liberar();
    await bloqueo.terminado;
    return Promise.all(pendientes);
}

beforeEach(async () => {
    await resetDb();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
    jest.restoreAllMocks();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('#396 edición descriptiva después de una operación comercial posterior', () => {
    const CASOS = [
        ['reserva', reservar, 'RESERVADO', '1000.00'],
        ['venta', vender, 'VENDIDO', '1000.00'],
        ['promoción', promocionar, 'EN_PROMOCION', '800.00'],
        ['prioridad', darPrioridad, 'CON_PRIORIDAD', '1000.00'],
    ] as const;

    // Valores esperados omitidos (cliente anterior a #396): 400 por el contrato, antes de evaluar nada.
    test.each(CASOS)('%s: el formulario viejo completo sin valores esperados se rechaza (400) sin escribir', async (_n, operar, estado, precio) => {
        const abierto = await loteDisponible();
        await operar(abierto.id);

        await expect(editar(abierto.id, formularioViejo(abierto, { descripcion: 'Frente al lago' }))).rejects.toMatchObject({
            statusCode: 400,
            message: expect.stringMatching(/estadoEsperado, precioEsperado, alquilerActivoEsperadoId/),
        });

        const actual = await lote(abierto.id);
        expect(actual.estado).toBe(estado);
        expect(actual.precio).toEqual(new Prisma.Decimal(precio));
        expect(actual.descripcion).not.toBe('Frente al lago'); // atómico: no quedó a medias
    });

    // Valores esperados presentes pero desactualizados: la operación posterior cambió el estado (y en la
    // promoción también el precio). 409 con el lote bloqueado, sin escribir nada.
    test.each(CASOS)('%s: el formulario viejo con los valores que vio al abrir se rechaza (409) sin escribir', async (_n, operar, estado, precio) => {
        const abierto = await loteDisponible();
        await operar(abierto.id);
        const antes = await lote(abierto.id);

        await expect(editar(abierto.id, formularioViejo(abierto, { descripcion: 'Frente al lago', ...vistoAlAbrir(abierto) }))).rejects.toMatchObject({
            statusCode: 409,
            message: expect.stringMatching(/cambió desde que abriste el formulario/),
        });

        expect(await lote(abierto.id)).toEqual(antes);
        expect(antes).toMatchObject({ estado, precio: new Prisma.Decimal(precio) });
        expect(await prisma.alquiler.count({ where: { loteId: abierto.id } })).toBe(0);
    });

    // Valores esperados coincidentes: la operación se evalúa con sus reglas. Acá, una ocupación que el
    // formulario vio vigente (sin alquiler) junto con la descripción: no hay alquiler que finalizar y
    // se escribe la descripción. Los cambios reales con valores coincidentes (estado, precio, alquiler)
    // se cubren en los describe de R-01, precio y alquileres.
    test.each(CASOS)('%s: con valores esperados vigentes la edición se evalúa normalmente', async (_n, operar, estado, precio) => {
        const abierto = await loteDisponible();
        await operar(abierto.id);

        await editar(abierto.id, { descripcion: 'Frente al lago', ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: null });

        const actual = await lote(abierto.id);
        expect(actual).toMatchObject({ estado, descripcion: 'Frente al lago' });
        expect(actual.precio).toEqual(new Prisma.Decimal(precio));
    });

    test.each(CASOS)('%s: el editor corregido (solo campos modificados) guarda la descripción sin tocar lo comercial', async (_n, operar, estado, precio) => {
        const abierto = await loteDisponible();
        await operar(abierto.id);

        await editar(abierto.id, { descripcion: 'Frente al lago' });

        const actual = await lote(abierto.id);
        expect(actual).toMatchObject({ estado, descripcion: 'Frente al lago' });
        expect(actual.precio).toEqual(new Prisma.Decimal(precio));
    });
});

describe('#396 cambios comerciales intencionales con el valor que vio el formulario', () => {
    test('precio con el valor esperado vigente: se guarda', async () => {
        const abierto = await loteDisponible();
        await editar(abierto.id, { precio: 1200, precioEsperado: 1000 });
        expect((await lote(abierto.id)).precio).toEqual(new Prisma.Decimal('1200.00'));
    });

    test('precio cambiado por otra operación desde que se abrió el formulario: 409 sin escribir', async () => {
        const abierto = await loteDisponible();
        await promocionar(abierto.id); // precio vigente 800

        await expect(editar(abierto.id, { precio: 1200, precioEsperado: 1000 })).rejects.toMatchObject({ statusCode: 409 });
        expect((await lote(abierto.id)).precio).toEqual(new Prisma.Decimal('800.00'));
    });

    test('estado cambiado desde que se abrió el formulario: 409 sin escribir', async () => {
        const abierto = await loteDisponible();
        await editarEstado(abierto.id, 'No Disponible'); // otra persona lo retiró

        await expect(editar(abierto.id, { estado: 'No Disponible', descripcion: 'x', estadoEsperado: 'Disponible' }))
            .rejects.toMatchObject({ statusCode: 409 });
        expect((await lote(abierto.id)).descripcion).not.toBe('x');
    });

    test('carrera: el retiro intencional espera el lote y, si entra una reserva antes, responde 409', async () => {
        const abierto = await loteDisponible();

        const [r, e] = await enOrden(abierto.id, [
            () => reservar(abierto.id),
            () => editar(abierto.id, { estado: 'No Disponible', estadoEsperado: 'Disponible' }),
        ]);

        expect(r.ok).toBe(true);
        expect((e as any).error).toMatchObject({ statusCode: 409 });
        expect((await lote(abierto.id)).estado).toBe('RESERVADO');
    });

    test('carrera: una edición descriptiva concurrente con una reserva conserva las dos', async () => {
        const abierto = await loteDisponible();

        const [e, r] = await enOrden(abierto.id, [
            () => editar(abierto.id, { descripcion: 'Arbolado' }),
            () => reservar(abierto.id),
        ]);

        expect(e.ok && r.ok).toBe(true);
        expect(await lote(abierto.id)).toMatchObject({ estado: 'RESERVADO', descripcion: 'Arbolado' });
    });
});

describe('#396 transiciones manuales de estado (R-01)', () => {
    test.each(['Reservado', 'En Promoción'])('el estado %s no se asigna desde el editor (400)', async (estado) => {
        const abierto = await loteDisponible();
        await expect(editarEstado(abierto.id, estado)).rejects.toMatchObject({ statusCode: 400 });
        expect((await lote(abierto.id)).estado).toBe('DISPONIBLE');
    });

    test('Vendido sin una venta registrada se rechaza', async () => {
        const abierto = await loteDisponible();
        await expect(editarEstado(abierto.id, 'Vendido')).rejects.toMatchObject({ statusCode: 409 });
        expect((await lote(abierto.id)).estado).toBe('DISPONIBLE');
    });

    test.each([
        ['una reserva vigente', reservar],
        ['una venta', vender],
        ['una promoción activa', promocionar],
        ['una prioridad activa', darPrioridad],
    ])('no se pasa a Disponible un lote con %s (409)', async (_n, operar) => {
        const abierto = await loteDisponible();
        await operar(abierto.id);
        const antes = await lote(abierto.id);

        await expect(editarEstado(abierto.id, 'Disponible')).rejects.toMatchObject({ statusCode: 409 });
        expect(await lote(abierto.id)).toEqual(antes);
    });

    test('un lote vendido con venta escriturada que se retiró no vuelve a Disponible', async () => {
        const abierto = await loteDisponible();
        const venta = await vender(abierto.id);
        await prisma.venta.update({ where: { id: venta.id }, data: { estado: 'ESCRITURADO', fechaEscrituraReal: new Date() } });
        await editarEstado(abierto.id, 'No Disponible'); // permitido con venta escriturada (bug QA 24)

        await expect(editarEstado(abierto.id, 'Disponible')).rejects.toMatchObject({ statusCode: 409 });
        expect((await lote(abierto.id)).estado).toBe('NO_DISPONIBLE');
    });

    test('transiciones administrativas legítimas: retirar y volver a ofrecer', async () => {
        const abierto = await loteDisponible();
        await editarEstado(abierto.id, 'No Disponible');
        expect((await lote(abierto.id)).estado).toBe('NO_DISPONIBLE');
        await editarEstado(abierto.id, 'Disponible');
        expect((await lote(abierto.id)).estado).toBe('DISPONIBLE');
    });

    test('dato heredado VENDIDO sin venta: se puede corregir a Disponible', async () => {
        const abierto = await loteDisponible();
        await prisma.lote.update({ where: { id: abierto.id }, data: { estado: 'VENDIDO' } });
        await editarEstado(abierto.id, 'Disponible');
        expect((await lote(abierto.id)).estado).toBe('DISPONIBLE');
    });

    test('el rol TECNICO no cambia el estado (403)', async () => {
        const abierto = await loteDisponible();
        await expect(editarEstado(abierto.id, 'No Disponible', {}, 'TECNICO')).rejects.toMatchObject({ statusCode: 403 });
    });
});

describe('#398 alquileres activos', () => {
    async function inquilino() {
        return (await crearPersona()).id;
    }

    test('alta habitual: un alquiler ACTIVO y el lote se ve alquilado', async () => {
        const abierto = await loteDisponible();
        const i = await inquilino();

        await ocupar(abierto.id, 'ALQUILADO', i);

        const a = await activos(abierto.id);
        expect(a).toHaveLength(1);
        expect(a[0].inquilinoId).toBe(i);
        expect(await getLoteById(abierto.id, 'ADMINISTRADOR')).toMatchObject({ ocupacion: 'ALQUILADO', inquilinoId: i });
    });

    test('cambiar de inquilino reemplaza el alquiler: nunca dos activos', async () => {
        const abierto = await loteDisponible();
        await ocupar(abierto.id, 'ALQUILADO', await inquilino());
        const [anterior] = await activos(abierto.id);
        const nuevo = await inquilino();

        await editar(abierto.id, { ocupacion: 'ALQUILADO', inquilinoId: nuevo, alquilerActivoEsperadoId: anterior.id });

        const a = await activos(abierto.id);
        expect(a).toHaveLength(1);
        expect(a[0].inquilinoId).toBe(nuevo);
        expect((await prisma.alquiler.findUniqueOrThrow({ where: { id: anterior.id } })).estado).toBe('FINALIZADO');
    });

    test('dos altas concurrentes sobre el mismo lote: un solo alquiler activo', async () => {
        const abierto = await loteDisponible();
        const [i1, i2] = [await inquilino(), await inquilino()];

        const [a, b] = await enOrden(abierto.id, [
            () => editar(abierto.id, { ocupacion: 'ALQUILADO', inquilinoId: i1, alquilerActivoEsperadoId: null }),
            () => editar(abierto.id, { ocupacion: 'ALQUILADO', inquilinoId: i2, alquilerActivoEsperadoId: null }),
        ]);

        expect(a.ok).toBe(true);
        expect((b as any).error).toMatchObject({ statusCode: 409 }); // vio el lote sin alquiler
        const act = await activos(abierto.id);
        expect(act).toHaveLength(1);
        expect(act[0].inquilinoId).toBe(i1);
    });

    test('sin valor esperado el cambio de ocupación se rechaza (400) sin escribir: omitirlo no es "sin alquiler"', async () => {
        const abierto = await loteDisponible();

        await expect(editar(abierto.id, { ocupacion: 'ALQUILADO', inquilinoId: await inquilino() })).rejects.toMatchObject({
            statusCode: 400, message: expect.stringMatching(/alquilerActivoEsperadoId/),
        });
        await expect(editar(abierto.id, { estado: 'No Disponible' })).rejects.toMatchObject({ statusCode: 400 });
        await expect(editar(abierto.id, { precio: 1200 })).rejects.toMatchObject({ statusCode: 400 });
        expect(await prisma.alquiler.count({ where: { loteId: abierto.id } })).toBe(0);
        expect(await lote(abierto.id)).toMatchObject({ estado: 'DISPONIBLE', precio: PRECIO });
    });

    test('quien vio el lote sin alquiler no reemplaza uno creado después', async () => {
        const abierto = await loteDisponible();
        await ocupar(abierto.id, 'ALQUILADO', await inquilino());
        const [creado] = await activos(abierto.id);

        await expect(editar(abierto.id, { ocupacion: 'ALQUILADO', inquilinoId: await inquilino(), alquilerActivoEsperadoId: null }))
            .rejects.toMatchObject({ statusCode: 409 });
        await expect(editar(abierto.id, { ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: null }))
            .rejects.toMatchObject({ statusCode: 409 });
        expect(await activos(abierto.id)).toEqual([creado]);
    });

    test('finalizar, finalizar de nuevo y alquilar otra vez', async () => {
        const abierto = await loteDisponible();
        await ocupar(abierto.id, 'ALQUILADO', await inquilino());
        const [a1] = await activos(abierto.id);

        await editar(abierto.id, { ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: a1.id });
        expect(await activos(abierto.id)).toHaveLength(0);
        const fin = (await prisma.alquiler.findUniqueOrThrow({ where: { id: a1.id } })).fechaFin;

        await ocupar(abierto.id, 'NO_ALQUILADO'); // repetida (vio que no había alquiler): sin efectos
        expect((await prisma.alquiler.findUniqueOrThrow({ where: { id: a1.id } })).fechaFin).toEqual(fin);

        await editar(abierto.id, { ocupacion: 'ALQUILADO', inquilinoId: await inquilino(), alquilerActivoEsperadoId: null });
        expect(await activos(abierto.id)).toHaveLength(1);
    });

    test('una finalización vieja no termina el alquiler posterior', async () => {
        const abierto = await loteDisponible();
        await ocupar(abierto.id, 'ALQUILADO', await inquilino());
        const [a1] = await activos(abierto.id);
        await ocupar(abierto.id, 'NO_ALQUILADO');
        await ocupar(abierto.id, 'ALQUILADO', await inquilino());
        const [a2] = await activos(abierto.id);

        // El formulario que vio A1 activo intenta finalizarlo.
        await expect(editar(abierto.id, { ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: a1.id }))
            .rejects.toMatchObject({ statusCode: 409 });
        expect((await prisma.alquiler.findUniqueOrThrow({ where: { id: a2.id } })).estado).toBe('ACTIVO');
    });

    test('atomicidad: si el resto de la edición falla, el alquiler no se crea', async () => {
        const abierto = await loteDisponible();

        // El propietario inexistente falla en el UPDATE del lote, después de crear el alquiler en la
        // misma transacción (P2025 del connect, que el service informa como 404).
        await expect(editar(abierto.id, {
            ocupacion: 'ALQUILADO', inquilinoId: await inquilino(), alquilerActivoEsperadoId: null,
            propietarioId: 999999, propietarioEsperadoId: abierto.propietarioId, copropietarioIdsEsperados: [],
        }))
            .rejects.toMatchObject({ statusCode: 404 });

        expect(await prisma.alquiler.count({ where: { loteId: abierto.id } })).toBe(0);
        expect((await lote(abierto.id)).propietarioId).toBe(abierto.propietarioId);
    });

    test('carrera: el lote pasa a No Disponible mientras se pide alquilarlo; el alta ve el estado vigente (400)', async () => {
        const abierto = await loteDisponible();
        const i = await inquilino();

        const [n, a] = await enOrden(abierto.id, [
            () => editar(abierto.id, { estado: 'No Disponible', estadoEsperado: 'Disponible' }),
            () => editar(abierto.id, { ocupacion: 'ALQUILADO', inquilinoId: i, alquilerActivoEsperadoId: null }),
        ]);

        expect(n.ok).toBe(true);
        expect((a as any).error).toMatchObject({ statusCode: 400 });
        expect((await lote(abierto.id)).estado).toBe('NO_DISPONIBLE');
        expect(await prisma.alquiler.count({ where: { loteId: abierto.id } })).toBe(0);
    });

    test('un lote No Disponible no se alquila (regla existente)', async () => {
        const abierto = await loteDisponible();
        await editarEstado(abierto.id, 'No Disponible');

        await expect(ocupar(abierto.id, 'ALQUILADO', await inquilino())).rejects.toMatchObject({ statusCode: 400 });
        expect(await prisma.alquiler.count({ where: { loteId: abierto.id } })).toBe(0);
    });

    test('dato heredado con dos alquileres activos: no se elige ni se finaliza ninguno; la ocupación no se cambia (409)', async () => {
        const abierto = await loteDisponible();
        for (let k = 0; k < 2; k++) {
            await prisma.alquiler.create({ data: { loteId: abierto.id, inquilinoId: await inquilino(), estado: 'ACTIVO' } });
        }
        const antes = await prisma.alquiler.findMany({ where: { loteId: abierto.id }, orderBy: { id: 'asc' } });

        for (const intento of [
            { ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: antes[0].id },
            { ocupacion: 'ALQUILADO', inquilinoId: await inquilino(), alquilerActivoEsperadoId: antes[1].id },
            { ocupacion: 'ALQUILADO', inquilinoId: antes[0].inquilinoId, alquilerActivoEsperadoId: antes[0].id },
        ]) {
            await expect(editar(abierto.id, intento)).rejects.toMatchObject({
                statusCode: 409, message: expect.stringMatching(/más de un alquiler activo/),
            });
        }
        expect(await prisma.alquiler.findMany({ where: { loteId: abierto.id }, orderBy: { id: 'asc' } })).toEqual(antes);

        // Una edición que no toca la ocupación sigue funcionando.
        await editar(abierto.id, { descripcion: 'Con cerco' });
        expect((await lote(abierto.id)).descripcion).toBe('Con cerco');
    });
});

describe('habilitar un lote No Disponible (decisión aprobada)', () => {
    const PROMO = new Prisma.Decimal('800.00');
    const promo = (id: number) => prisma.promocion.findUniqueOrThrow({ where: { id } });
    const vencer = (id: number) => prisma.promocion.update({ where: { id }, data: { fin: new Date(Date.now() - 60_000) } });

    /** Lote en promoción (1000 → 800) retirado de la venta. */
    async function enPromocionRetirado() {
        const abierto = await loteDisponible();
        const p = await promocionar(abierto.id);
        await editarEstado(abierto.id, 'No Disponible');
        return { id: abierto.id, promocionId: p.id };
    }

    test('sin promoción: vuelve a Disponible', async () => {
        const abierto = await loteDisponible();
        await editarEstado(abierto.id, 'No Disponible');

        await editarEstado(abierto.id, 'Disponible');

        expect(await lote(abierto.id)).toMatchObject({ estado: 'DISPONIBLE', precio: PRECIO });
    });

    test('con promoción activa y vigente: vuelve a En Promoción sin extender el fin', async () => {
        const { id, promocionId } = await enPromocionRetirado();
        const fin = (await promo(promocionId)).fin;

        const respuesta = await editarEstado(id, 'Disponible');

        expect(respuesta.estado).toBe('EN_PROMOCION');
        expect(await lote(id)).toMatchObject({ estado: 'EN_PROMOCION', precio: PROMO });
        expect(await promo(promocionId)).toMatchObject({ activa: true, fin });
    });

    test('con promoción vencida ya procesada por el job: Disponible con precio de lista', async () => {
        const { id, promocionId } = await enPromocionRetirado();
        await vencer(promocionId);
        expect(await expirePromotions()).toBe(1); // cierra y conserva No Disponible

        await editarEstado(id, 'Disponible');

        expect(await lote(id)).toMatchObject({ estado: 'DISPONIBLE', precio: PRECIO });
    });

    test('con promoción vencida que el job no procesó: se cierra al habilitar y queda Disponible', async () => {
        const { id, promocionId } = await enPromocionRetirado();
        await vencer(promocionId);

        await editarEstado(id, 'Disponible');

        expect(await lote(id)).toMatchObject({ estado: 'DISPONIBLE', precio: PRECIO });
        expect((await promo(promocionId)).activa).toBe(false);
        expect(await expirePromotions()).toBe(0);
    });

    test('promoción quitada manualmente: no se recupera', async () => {
        const { id, promocionId } = await enPromocionRetirado();
        await quitarPromocion(id);

        await editarEstado(id, 'Disponible');

        expect(await lote(id)).toMatchObject({ estado: 'DISPONIBLE', precio: PRECIO });
        expect((await promo(promocionId)).activa).toBe(false);
    });

    test('precio editado durante la promoción: se respeta al habilitar (vigente y vencida)', async () => {
        const vigente = await enPromocionRetirado();
        await editar(vigente.id, { precio: 950, precioEsperado: 800 });
        await editarEstado(vigente.id, 'Disponible');
        expect(await lote(vigente.id)).toMatchObject({ estado: 'EN_PROMOCION', precio: new Prisma.Decimal('950.00') });

        const vencida = await enPromocionRetirado();
        await editar(vencida.id, { precio: 950, precioEsperado: 800 });
        await vencer(vencida.promocionId);
        await editarEstado(vencida.id, 'Disponible');
        expect(await lote(vencida.id)).toMatchObject({ estado: 'DISPONIBLE', precio: new Prisma.Decimal('950.00') });
    });

    test('con una reserva aceptada que sobrevivió al retiro: no se habilita (409) y no se cierra la promoción', async () => {
        const abierto = await loteDisponible();
        const p = await promocionar(abierto.id);
        const r = await reservar(abierto.id);
        await createOfertaReserva(r.id, { monto: 900, motivo: 'ok', action: 'ACEPTAR' }, ADMIN);
        await editarEstado(abierto.id, 'No Disponible'); // cancela solo reservas ACTIVA
        await vencer(p.id);

        await expect(editarEstado(abierto.id, 'Disponible')).rejects.toMatchObject({ statusCode: 409 });

        expect((await lote(abierto.id)).estado).toBe('NO_DISPONIBLE');
        expect((await promo(p.id)).activa).toBe(true); // la rechazada no tuvo efectos; la cierra el job
    });

    test.each([['habilitar primero', true], ['expiración primero', false]])(
        'carrera entre habilitar y la expiración de la promoción (%s): un solo cierre, Disponible a precio de lista',
        async (_n, habilitarPrimero) => {
            const { id, promocionId } = await enPromocionRetirado();
            await vencer(promocionId);
            const habilitar = () => editar(id, { estado: 'Disponible', estadoEsperado: 'No Disponible' });

            const resultados = await enOrden(id, habilitarPrimero ? [habilitar, () => expirePromotions()] : [() => expirePromotions(), habilitar]);

            expect(resultados.every((r) => r.ok)).toBe(true);
            expect(await lote(id)).toMatchObject({ estado: 'DISPONIBLE', precio: PRECIO });
            expect((await promo(promocionId)).activa).toBe(false);
        },
    );
});

describe('disponibilidad comercial y ocupación (decisión aprobada)', () => {
    async function alquilado() {
        const abierto = await loteDisponible();
        const inquilinoId = (await crearPersona()).id;
        await ocupar(abierto.id, 'ALQUILADO', inquilinoId);
        const [alquiler] = await activos(abierto.id);
        return { id: abierto.id, inquilinoId, alquiler };
    }

    test('pasar a No Disponible conserva el alquiler y su inquilino', async () => {
        const { id, inquilinoId, alquiler } = await alquilado();

        await editarEstado(id, 'No Disponible');

        expect((await lote(id)).estado).toBe('NO_DISPONIBLE');
        expect(await prisma.alquiler.findUniqueOrThrow({ where: { id: alquiler.id } })).toEqual(alquiler);
        expect(await getLoteById(id, 'ADMINISTRADOR')).toMatchObject({ ocupacion: 'ALQUILADO', inquilinoId });
    });

    test('sobre un lote No Disponible no se crea un alquiler nuevo ni se cambia el inquilino', async () => {
        const { id, inquilinoId, alquiler } = await alquilado();
        await editarEstado(id, 'No Disponible');
        const historial = await prisma.alquiler.findMany({ where: { loteId: id }, orderBy: { id: 'asc' } });

        // Cambiar de inquilino implica finalizar el alquiler y crear otro: se rechaza (decisión aprobada).
        await expect(editar(id, { ocupacion: 'ALQUILADO', inquilinoId: (await crearPersona()).id, alquilerActivoEsperadoId: alquiler.id }))
            .rejects.toMatchObject({ statusCode: 400 });

        expect(await activos(id)).toEqual([alquiler]); // el original sigue ACTIVO
        expect(await prisma.alquiler.findMany({ where: { loteId: id }, orderBy: { id: 'asc' } })).toEqual(historial);
        expect(await getLoteById(id, 'ADMINISTRADOR')).toMatchObject({ ocupacion: 'ALQUILADO', inquilinoId });
    });

    test('un alquiler existente se puede finalizar aunque el lote esté No Disponible', async () => {
        const { id, alquiler } = await alquilado();
        await editarEstado(id, 'No Disponible');

        await editar(id, { ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: alquiler.id });

        expect(await activos(id)).toHaveLength(0);
        expect((await prisma.alquiler.findUniqueOrThrow({ where: { id: alquiler.id } })).estado).toBe('FINALIZADO');
        expect((await lote(id)).estado).toBe('NO_DISPONIBLE');
    });
});

describe('alta de lotes: estado inicial (decisión aprobada)', () => {
    async function datosAlta(extra: Record<string, unknown> = {}) {
        const n = siguiente();
        const fraccion = await prisma.fraccion.create({ data: { numero: 900 + n } });
        const propietario = await crearPersona();
        return {
            numero: 1, fraccionId: fraccion.id, numPartido: 62, subestado: 'No Construido', tipo: 'Lote Venta',
            precio: 1000, propietarioId: propietario.id, ...extra,
        };
    }

    test.each([['Disponible', 'DISPONIBLE'], ['No Disponible', 'NO_DISPONIBLE']])('%s se crea', async (estado, esperado) => {
        const creado = await createLote(await datosAlta({ estado }));
        expect(creado.estado).toBe(esperado);
    });

    test('sin estado se crea Disponible', async () => {
        expect((await createLote(await datosAlta())).estado).toBe('DISPONIBLE');
    });

    test.each(['Reservado', 'Vendido', 'En Promoción', 'Con Prioridad'])('%s se rechaza (400) sin escribir', async (estado) => {
        const datos = await datosAlta({ estado });
        const antes = await prisma.lote.count();

        await expect(createLote(datos)).rejects.toMatchObject({ statusCode: 400, message: MENSAJE_ESTADO_INICIAL_LOTE });

        expect(await prisma.lote.count()).toBe(antes);
    });
});

describe('respuesta de la actualización: alquiler activo resultante (PR #426)', () => {
    async function alquilado() {
        const abierto = await loteDisponible();
        const inquilinoId = (await crearPersona()).id;
        await ocupar(abierto.id, 'ALQUILADO', inquilinoId);
        const [alquiler] = await activos(abierto.id);
        return { id: abierto.id, inquilinoId, alquiler };
    }

    test('edición descriptiva de un lote alquilado: la respuesta conserva su alquiler activo', async () => {
        const { id, inquilinoId, alquiler } = await alquilado();

        const r = respuesta(await editar(id, { descripcion: 'Con cerco' }));

        expect(r).toMatchObject({ ocupacion: 'ALQUILADO', inquilinoId, alquilerActivo: { id: alquiler.id, inquilino: { id: inquilinoId } } });
    });

    test('alta: la respuesta trae el alquiler creado', async () => {
        const abierto = await loteDisponible();
        const inquilinoId = (await crearPersona()).id;

        const r = respuesta(await ocupar(abierto.id, 'ALQUILADO', inquilinoId));

        const [creado] = await activos(abierto.id);
        expect(r).toMatchObject({ ocupacion: 'ALQUILADO', inquilinoId, alquilerActivo: { id: creado.id, inquilino: { id: inquilinoId } } });
    });

    test('cambio de inquilino: la respuesta trae el alquiler nuevo', async () => {
        const { id, alquiler } = await alquilado();
        const nuevo = (await crearPersona()).id;

        const r = respuesta(await editar(id, { ocupacion: 'ALQUILADO', inquilinoId: nuevo, alquilerActivoEsperadoId: alquiler.id }));

        const [vigente] = await activos(id);
        expect(vigente.id).not.toBe(alquiler.id);
        expect(r).toMatchObject({ ocupacion: 'ALQUILADO', inquilinoId: nuevo, alquilerActivo: { id: vigente.id, inquilino: { id: nuevo } } });
    });

    test('finalización: la respuesta queda sin alquiler activo', async () => {
        const { id, alquiler } = await alquilado();

        const r = respuesta(await editar(id, { ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: alquiler.id }));

        expect(r).toMatchObject({ ocupacion: 'NO_ALQUILADO', alquilerActivo: null });
    });

    test('pasar a No Disponible: la respuesta conserva el alquiler activo', async () => {
        const { id, inquilinoId, alquiler } = await alquilado();

        const r = respuesta(await editarEstado(id, 'No Disponible'));

        expect(r).toMatchObject({ estado: 'NO_DISPONIBLE', ocupacion: 'ALQUILADO', alquilerActivo: { id: alquiler.id, inquilino: { id: inquilinoId } } });
    });

    test('reabrir con la respuesta como detalle: finalizar el alquiler no da un 409 falso', async () => {
        const { id, alquiler } = await alquilado();
        const r = respuesta(await editar(id, { descripcion: 'Con cerco' }));

        // El editor reabierto sin recargar informa el alquiler que trajo la respuesta anterior.
        await editar(id, { ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: r.alquilerActivo?.id ?? null });

        expect(await activos(id)).toHaveLength(0);
        expect((await prisma.alquiler.findUniqueOrThrow({ where: { id: alquiler.id } })).estado).toBe('FINALIZADO');
    });

    test('dato heredado con dos alquileres activos: la respuesta lo muestra alquilado sin elegir ni finalizar ninguno', async () => {
        const abierto = await loteDisponible();
        for (let k = 0; k < 2; k++) {
            await prisma.alquiler.create({ data: { loteId: abierto.id, inquilinoId: (await crearPersona()).id, estado: 'ACTIVO' } });
        }
        const antes = await prisma.alquiler.findMany({ where: { loteId: abierto.id }, orderBy: { id: 'asc' } });

        const r = respuesta(await editar(abierto.id, { descripcion: 'Con cerco' }));

        expect(r.ocupacion).toBe('ALQUILADO');
        expect(antes.map((a) => a.id)).toContain(r.alquilerActivo?.id);
        expect(await prisma.alquiler.findMany({ where: { loteId: abierto.id }, orderBy: { id: 'asc' } })).toEqual(antes);
        // Informar el que mostró la respuesta no habilita cambiar la ocupación: se sigue exigiendo conciliar.
        await expect(editar(abierto.id, { ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: r.alquilerActivo?.id ?? null }))
            .rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/más de un alquiler activo/) });
    });
});

describe('persona inquilina validada con el lote bloqueado (PR #426)', () => {
    /** Retiene el lote, arranca el alta (pasa la validación previa y queda esperando) y ejecuta `entretanto`. */
    async function altaDemoradaPor(loteId: number, inquilinoId: number, entretanto: () => Promise<unknown>) {
        const bloqueo = retenerLock(bloquearLote(loteId));
        await bloqueo.tomado;
        const alta = resultado(editar(loteId, { ocupacion: 'ALQUILADO', inquilinoId, alquilerActivoEsperadoId: null }));
        await esperarBloqueados(1);
        await entretanto();
        bloqueo.liberar();
        await bloqueo.terminado;
        return alta;
    }

    test('baja lógica de la persona mientras el alta espera el lote: 400 y no se crea el alquiler', async () => {
        const abierto = await loteDisponible();
        const inquilinoId = (await crearPersona()).id;

        const alta = await altaDemoradaPor(abierto.id, inquilinoId, () => eliminarPersona(inquilinoId));

        expect(alta.ok).toBe(false);
        expect((alta as any).error).toMatchObject({ statusCode: 400, message: 'No se puede asignar un inquilino inactivo' });
        expect(await prisma.alquiler.count({ where: { loteId: abierto.id } })).toBe(0);
        expect((await prisma.persona.findUniqueOrThrow({ where: { id: inquilinoId } })).estadoOperativo).toBe('ELIMINADO');
    });

    test('borrado definitivo de la persona mientras el alta espera el lote: 404 claro y no se crea el alquiler', async () => {
        const abierto = await loteDisponible();
        const inquilinoId = (await crearPersona()).id;

        const alta = await altaDemoradaPor(abierto.id, inquilinoId, () => deletePersonaDefinitivo(inquilinoId));

        expect(alta.ok).toBe(false);
        expect((alta as any).error).toMatchObject({ statusCode: 404, message: 'Persona inquilino no encontrada' });
        expect(await prisma.alquiler.count({ where: { loteId: abierto.id } })).toBe(0);
    });

    test('baja lógica que confirma después del alta: la baja ve el alquiler y se rechaza (409)', async () => {
        const abierto = await loteDisponible();
        const inquilinoId = (await crearPersona()).id;

        // Un lock compartido externo sobre la persona demora la baja hasta que el alta confirmó.
        const lectura = retenerLock((tx) => tx.$queryRaw`SELECT "id" FROM "Persona" WHERE "id" = ${inquilinoId} FOR SHARE`);
        await lectura.tomado;
        const baja = resultado(eliminarPersona(inquilinoId));
        await esperarBloqueados(1);
        await ocupar(abierto.id, 'ALQUILADO', inquilinoId); // FOR SHARE es compatible: el alta no espera
        lectura.liberar();
        await lectura.terminado;

        const b = await baja;
        expect(b.ok).toBe(false);
        expect((b as any).error).toMatchObject({ statusCode: 409 });
        expect((await prisma.persona.findUniqueOrThrow({ where: { id: inquilinoId } })).estadoOperativo).toBe('OPERATIVO');
        expect(await activos(abierto.id)).toHaveLength(1);
    });

    test('inquilino inactivo o inexistente: se rechaza sin crear el alquiler (reglas existentes)', async () => {
        const abierto = await loteDisponible();
        const inactivo = (await crearPersona()).id;
        await prisma.persona.update({ where: { id: inactivo }, data: { estadoOperativo: 'ELIMINADO' } });

        await expect(ocupar(abierto.id, 'ALQUILADO', inactivo)).rejects.toMatchObject({ statusCode: 400, message: 'No se puede asignar un inquilino inactivo' });
        await expect(ocupar(abierto.id, 'ALQUILADO', 999999)).rejects.toMatchObject({ statusCode: 404, message: 'Persona inquilino no encontrada' });
        expect(await prisma.alquiler.count({ where: { loteId: abierto.id } })).toBe(0);
    });
});
