// Integridad comercial de reservas y ventas (#394, #395, #397, #356). PostgreSQL real y services
// reales. Las carreras se fuerzan sin sleeps: una transacción retiene un lock (retenerLock), las
// operaciones quedan esperando (esperarBloqueados) y al liberarlo se serializan en orden de llegada.
//
// La lógica promocional del cierre (R-03) se prueba en promociones.cierre.int.test.ts; acá solo se
// verifica que las transiciones de reservas y ventas no se pisen entre sí.
import { Prisma } from '../../src/generated/prisma';
import {
    createOfertaReserva, createReserva, updateReserva,
} from '../../src/services/reserva.service';
import { createVenta, updateVenta, reactivarVenta } from '../../src/services/venta.service';
import { cancelPrioridad, createPrioridad } from '../../src/services/prioridad.service';
import { deleteLote, updatedLote } from '../../src/services/lote.service';
import { aplicarPromocion } from '../../src/services/promocion.service';
import { expirePromotions } from '../../src/jobs/expirePromotions';
import { fechaCorte, getReporteVentas } from '../../src/services/reporte.service';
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
    await prisma.lote.update({ where: { id: lote.id }, data: { precio: PRECIO } });
    return lote.id;
}

const estadoLote = async (id: number) => (await prisma.lote.findUniqueOrThrow({ where: { id } })).estado;
const reservaRow = (id: number) => prisma.reserva.findUniqueOrThrow({ where: { id } });
const ventaRow = (id: number) => prisma.venta.findUniqueOrThrow({ where: { id } });

async function reservar(loteId: number) {
    const cliente = await crearPersona();
    const reserva = await createReserva(
        {
            fechaReserva: new Date().toISOString(), loteId, clienteId: cliente.id, numero: `R-${siguiente()}`,
            fechaFinReserva: new Date(Date.now() + 15 * DIA).toISOString(), ofertaInicial: 800, sena: 100,
        },
        ADMIN,
    );
    return { ...reserva, clienteId: cliente.id };
}

async function vender(loteId: number, compradorId?: number, monto = 800) {
    const comprador = compradorId ?? (await crearPersona()).id;
    return createVenta({
        loteId, compradorId: comprador, numero: `V-${siguiente()}`, fechaVenta: new Date().toISOString(),
        monto, tipoPago: 'CONTADO',
    } as any);
}

const ofertar = (reservaId: number, action: 'ACEPTAR' | 'RECHAZAR' | 'CONTRAOFERTAR', monto: number) =>
    createOfertaReserva(reservaId, { monto, motivo: action.toLowerCase(), action }, ADMIN);

const MENSAJE_R04 = 'No se puede concretar la venta mientras el lote tenga una reserva en contraoferta. Resolvé la negociación antes de continuar.';

const cancelarVenta = (id: number, motivo = 'Desistió', fecha = new Date().toISOString()) =>
    updateVenta(id, { estado: 'CANCELADA', fechaCancelacion: fecha, motivoCancelacion: motivo } as any);

const cambiarReserva = (id: number, estado: string) => updateReserva(id, { estado } as any, ADMIN);

const darPrioridad = (loteId: number) =>
    createPrioridad(
        { numero: `P-${siguiente()}`, loteId, fechaInicio: new Date(Date.now() - DIA).toISOString(), fechaFin: new Date(Date.now() + 30 * DIA).toISOString() },
        ADMIN,
    );

/** Lock de fila sobre otra tabla, para ordenar operaciones que no pasan por el lote. */
const bloquearFila = (tabla: 'Reserva' | 'Venta', id: number) => (tx: typeof prisma) =>
    tabla === 'Reserva'
        ? tx.$queryRaw`SELECT "id" FROM "Reserva" WHERE "id" = ${id} FOR UPDATE`
        : tx.$queryRaw`SELECT "id" FROM "Venta" WHERE "id" = ${id} FOR UPDATE`;

/**
 * Retiene `lock`, arranca las operaciones de a una (cada una queda esperando antes de lanzar la
 * siguiente, así el orden de la cola de locks es el de la lista) y libera.
 */
async function enOrden(lock: (tx: typeof prisma) => Promise<unknown>, operaciones: Array<() => Promise<unknown>>) {
    const bloqueo = retenerLock(lock);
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

const esDeadlock = (r: { ok: boolean; error?: any }) =>
    !r.ok && /deadlock|40P01|P2034/i.test(`${r.error?.code ?? ''} ${r.error?.message ?? ''}`);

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

describe('#394 reactivación de reservas', () => {
    test('sobre un lote disponible: la reserva vuelve a ACTIVA y el lote a RESERVADO', async () => {
        const loteId = await loteDisponible();
        const r = await reservar(loteId);
        await cambiarReserva(r.id, 'CANCELADA');

        await cambiarReserva(r.id, 'ACTIVA');

        expect((await reservaRow(r.id)).estado).toBe('ACTIVA');
        expect(await estadoLote(loteId)).toBe('RESERVADO');
    });

    test.each([
        ['vendido', async (loteId: number) => { await vender(loteId); }],
        ['con una reserva posterior', async (loteId: number) => { await reservar(loteId); }],
        ['con una prioridad', async (loteId: number) => { await darPrioridad(loteId); }],
    ])('sobre un lote %s: se rechaza y no cambia nada', async (_caso, ocupar) => {
        const loteId = await loteDisponible();
        const r = await reservar(loteId);
        await cambiarReserva(r.id, 'CANCELADA');
        await ocupar(loteId);
        const antes = await estadoLote(loteId);

        await expect(cambiarReserva(r.id, 'ACTIVA')).rejects.toMatchObject({ status: expect.any(Number) });

        expect((await reservaRow(r.id)).estado).toBe('CANCELADA');
        expect(await estadoLote(loteId)).toBe(antes);
    });

    test('reactivación en carrera con una venta que confirma antes: no recupera el lote vendido', async () => {
        const loteId = await loteDisponible();
        const r = await reservar(loteId);
        await cambiarReserva(r.id, 'CANCELADA');

        const [v, a] = await enOrden(bloquearLote(loteId), [() => vender(loteId), () => cambiarReserva(r.id, 'ACTIVA')]);

        expect(v.ok).toBe(true);
        expect(a.ok).toBe(false);
        expect(await estadoLote(loteId)).toBe('VENDIDO');
        expect((await reservaRow(r.id)).estado).toBe('CANCELADA');
    });

    test('reactivación en carrera con otra reserva que confirma antes: una sola reserva vigente', async () => {
        const loteId = await loteDisponible();
        const r1 = await reservar(loteId);
        await cambiarReserva(r1.id, 'CANCELADA');

        const [n, a] = await enOrden(bloquearLote(loteId), [() => reservar(loteId), () => cambiarReserva(r1.id, 'ACTIVA')]);

        expect(n.ok).toBe(true);
        expect(a.ok).toBe(false);
        expect(await prisma.reserva.count({ where: { loteId, estado: 'ACTIVA' } })).toBe(1);
        expect((await reservaRow(r1.id)).estado).toBe('CANCELADA');
    });
});

describe('#394 transiciones concurrentes de una misma reserva', () => {
    test('cancelar y expirar a la vez: la segunda no pisa a la primera', async () => {
        const loteId = await loteDisponible();
        const r = await reservar(loteId);

        const [c, e] = await enOrden(bloquearLote(loteId), [() => cambiarReserva(r.id, 'CANCELADA'), () => cambiarReserva(r.id, 'EXPIRADA')]);

        expect(c.ok).toBe(true);
        expect(e.ok).toBe(false);
        expect((e as any).error).toMatchObject({ status: 409 });
        expect((await reservaRow(r.id)).estado).toBe('CANCELADA');
        expect(await estadoLote(loteId)).toBe('DISPONIBLE');
    });

    test('aceptar la oferta y expirar a la vez: la expiración no pisa la aceptación ni libera el lote', async () => {
        const loteId = await loteDisponible();
        const r = await reservar(loteId);

        const [a, e] = await enOrden(bloquearFila('Reserva', r.id), [
            () => createOfertaReserva(r.id, { monto: 900, motivo: 'ok', action: 'ACEPTAR' }, ADMIN),
            () => cambiarReserva(r.id, 'EXPIRADA'),
        ]);

        expect(a.ok).toBe(true);
        expect(e.ok).toBe(false);
        expect((await reservaRow(r.id)).estado).toBe('ACEPTADA');
        expect(await estadoLote(loteId)).toBe('RESERVADO');
    });

    test('venta desde la reserva y expiración a la vez: sin deadlock, la venta consume la reserva', async () => {
        const loteId = await loteDisponible();
        const r = await reservar(loteId);

        const [v, e] = await enOrden(bloquearLote(loteId), [() => vender(loteId, r.clienteId), () => cambiarReserva(r.id, 'EXPIRADA')]);

        expect(esDeadlock(v) || esDeadlock(e)).toBe(false);
        expect(v.ok).toBe(true);
        expect(e.ok).toBe(false);
        const reserva = await reservaRow(r.id);
        expect(reserva.estado).toBe('ACEPTADA');
        expect(reserva.ventaId).toBe((v as any).value.id);
        expect(await estadoLote(loteId)).toBe('VENDIDO');
    });

    test('venta desde la reserva y cancelación de la reserva a la vez: sin deadlock y sin estados mezclados', async () => {
        const loteId = await loteDisponible();
        const r = await reservar(loteId);

        const [v, c] = await enOrden(bloquearLote(loteId), [() => vender(loteId, r.clienteId), () => cambiarReserva(r.id, 'CANCELADA')]);

        expect(esDeadlock(v) || esDeadlock(c)).toBe(false);
        expect(v.ok).toBe(true);
        expect(c.ok).toBe(false);
        expect((await reservaRow(r.id)).ventaId).not.toBeNull();
        expect(await estadoLote(loteId)).toBe('VENDIDO');
    });

    test('la venta revalida la reserva bajo el lock: si pasó a CONTRAOFERTA, no la pisa', async () => {
        const loteId = await loteDisponible();
        const r = await reservar(loteId);

        // La venta valida la reserva ACTIVA y queda esperando; antes, una contraoferta la cambia.
        const [o, v] = await enOrden(bloquearFila('Reserva', r.id), [
            () => createOfertaReserva(r.id, { monto: 950, motivo: 'contra', action: 'CONTRAOFERTAR' }, ADMIN),
            () => vender(loteId, r.clienteId),
        ]);

        expect(o.ok).toBe(true);
        expect(v.ok).toBe(false);
        expect((v as any).error).toMatchObject({ statusCode: 409, message: MENSAJE_R04 });
        const reserva = await reservaRow(r.id);
        expect(reserva.estado).toBe('CONTRAOFERTA');
        expect(reserva.ventaId).toBeNull();
        expect(await estadoLote(loteId)).toBe('RESERVADO');
        expect(await prisma.venta.count({ where: { loteId } })).toBe(0);
    });
});

describe('#395 reserva consumida y cancelación de la venta', () => {
    test('cancelar la venta conserva venta, reserva y montos; la reserva histórica no bloquea una nueva', async () => {
        const loteId = await loteDisponible();
        const r = await reservar(loteId);
        const venta = await vender(loteId, r.clienteId);
        const reservaAntes = await reservaRow(r.id);

        await cancelarVenta(venta.id);

        const v = await ventaRow(venta.id);
        expect(v.estado).toBe('CANCELADA');
        expect(v.monto).toEqual(new Prisma.Decimal('800.00'));
        // Trazabilidad: la reserva sigue vinculada a la venta, con su estado y montos.
        expect(await reservaRow(r.id)).toEqual(reservaAntes);
        expect(await estadoLote(loteId)).toBe('DISPONIBLE');

        // La reserva consumida no opera ni bloquea: el lote disponible admite otra reserva.
        await expect(cambiarReserva(r.id, 'CANCELADA')).rejects.toMatchObject({ status: 400 });
        await expect(createOfertaReserva(r.id, { monto: 1, motivo: 'x', action: 'RECHAZAR' }, ADMIN)).rejects.toMatchObject({ status: 400 });
        const r2 = await reservar(loteId);
        expect(await estadoLote(loteId)).toBe('RESERVADO');

        // Y al terminar la nueva reserva, el lote se libera (la consumida no cuenta como vigente).
        await cambiarReserva(r2.id, 'CANCELADA');
        expect(await estadoLote(loteId)).toBe('DISPONIBLE');
    });

    test('R-02: venta desde una reserva ACEPTADA; al cancelarla, la reserva sigue ACEPTADA, vinculada e inoperable', async () => {
        const loteId = await loteDisponible();
        const r = await reservar(loteId);
        await ofertar(r.id, 'ACEPTAR', 900);
        const venta = await vender(loteId, r.clienteId, 900);
        const ofertasAntes = await prisma.ofertaReserva.count({ where: { reservaId: r.id } });
        const reservaAntes = await reservaRow(r.id);
        expect(reservaAntes).toMatchObject({ estado: 'ACEPTADA', ventaId: venta.id });

        await cancelarVenta(venta.id);

        // Conserva estado, vínculo, seña, ofertas e importes (no recupera vigencia).
        expect(await reservaRow(r.id)).toEqual(reservaAntes);
        expect(await prisma.ofertaReserva.count({ where: { reservaId: r.id } })).toBe(ofertasAntes);
        expect((await ventaRow(venta.id)).monto).toEqual(new Prisma.Decimal('900.00'));

        // No se reactiva, no se renegocia, no se vuelve a consumir.
        await expect(cambiarReserva(r.id, 'ACTIVA')).rejects.toMatchObject({ status: 400 });
        await expect(ofertar(r.id, 'CONTRAOFERTAR', 950)).rejects.toMatchObject({ status: 400 });
        const nuevaVenta = await vender(loteId); // venta directa: la reserva consumida no se usa
        expect((await reservaRow(r.id)).ventaId).toBe(venta.id);
        expect((await ventaRow(nuevaVenta.id)).monto).toEqual(new Prisma.Decimal('800.00'));
    });

    test('cancelación repetida: no reescribe fecha ni motivo de la cancelación original', async () => {
        const loteId = await loteDisponible();
        const venta = await vender(loteId);
        await cancelarVenta(venta.id, 'Motivo original', '2026-12-01T12:00:00.000Z');
        const original = await ventaRow(venta.id);

        await cancelarVenta(venta.id, 'Otro motivo', '2026-12-05T12:00:00.000Z');

        const v = await ventaRow(venta.id);
        expect(v.fechaCancelacion).toEqual(original.fechaCancelacion);
        expect(v.motivoCancelacion).toBe('Motivo original');
    });

    test('escriturar y cancelar a la vez: si la escritura confirma antes, la cancelación se rechaza', async () => {
        const loteId = await loteDisponible();
        const venta = await vender(loteId);

        const [e, c] = await enOrden(bloquearFila('Venta', venta.id), [
            () => updateVenta(venta.id, { estado: 'ESCRITURADO', fechaEscrituraReal: new Date().toISOString() } as any),
            () => cancelarVenta(venta.id),
        ]);

        expect(e.ok).toBe(true);
        expect(c.ok).toBe(false);
        expect((await ventaRow(venta.id)).estado).toBe('ESCRITURADO');
        expect(await estadoLote(loteId)).toBe('VENDIDO');
    });
});

describe('#397 la venta no cambia de lote', () => {
    test('actualizar loteId se rechaza sin modificar la venta ni los lotes', async () => {
        const loteA = await loteDisponible();
        const loteB = await loteDisponible();
        const venta = await vender(loteA);

        await expect(updateVenta(venta.id, { loteId: loteB } as any)).rejects.toMatchObject({ statusCode: 400 });

        expect((await ventaRow(venta.id)).loteId).toBe(loteA);
        expect(await estadoLote(loteA)).toBe('VENDIDO');
        expect(await estadoLote(loteB)).toBe('DISPONIBLE');
    });

    test('las modificaciones legítimas siguen funcionando', async () => {
        const loteId = await loteDisponible();
        const venta = await vender(loteId);

        await updateVenta(venta.id, { numero: 'V-EDITADA', estado: 'CON_BOLETO' } as any);

        const v = await ventaRow(venta.id);
        expect(v.numero).toBe('V-EDITADA');
        expect(v.estado).toBe('CON_BOLETO');
    });
});

describe('#356 lote a No Disponible', () => {
    // Una venta en curso no se puede dar de baja desde la API (solo CANCELADA o finalizada), y una
    // operativa bloquea el retiro (bug QA 24): las que alcanza este efecto son datos heredados, que
    // se reproducen con una escritura directa.
    async function ventaEnCursoDadaDeBaja(loteId: number, fechaCancelacion?: Date) {
        const venta = await vender(loteId);
        await prisma.venta.update({
            where: { id: venta.id },
            data: {
                estadoOperativo: 'ELIMINADO', fechaBaja: new Date(),
                ...(fechaCancelacion ? { fechaCancelacion, motivoCancelacion: 'Registrado antes' } : {}),
            },
        });
        return venta;
    }

    test('cancela la venta en curso dada de baja con fecha y motivo', async () => {
        const loteId = await loteDisponible();
        const venta = await ventaEnCursoDadaDeBaja(loteId);

        await updatedLote(loteId, { estado: 'No Disponible', estadoEsperado: 'Vendido' }, 'ADMINISTRADOR');

        const v = await ventaRow(venta.id);
        expect(v.estado).toBe('CANCELADA');
        expect(v.fechaCancelacion).not.toBeNull();
        expect(v.motivoCancelacion).toBe('Lote pasado a No Disponible');
        expect(await estadoLote(loteId)).toBe('NO_DISPONIBLE');
    });

    test('no reescribe una fecha y un motivo de cancelación ya registrados', async () => {
        const loteId = await loteDisponible();
        const previa = new Date('2026-11-20T12:00:00.000Z');
        const venta = await ventaEnCursoDadaDeBaja(loteId, previa);

        await updatedLote(loteId, { estado: 'No Disponible', estadoEsperado: 'Vendido' }, 'ADMINISTRADOR');

        const v = await ventaRow(venta.id);
        expect(v.estado).toBe('CANCELADA');
        expect(v.fechaCancelacion).toEqual(previa);
        expect(v.motivoCancelacion).toBe('Registrado antes');
    });

    test('una venta ESCRITURADO no se cancela', async () => {
        const loteId = await loteDisponible();
        const venta = await vender(loteId);
        await updateVenta(venta.id, { estado: 'ESCRITURADO', fechaEscrituraReal: new Date().toISOString() } as any);

        await updatedLote(loteId, { estado: 'No Disponible', estadoEsperado: 'Vendido' }, 'ADMINISTRADOR');

        expect((await ventaRow(venta.id)).estado).toBe('ESCRITURADO');
    });

    test('reporte: la venta cancelada por este flujo cuenta como cancelada en el período de su fecha', async () => {
        const loteId = await loteDisponible();
        const venta = await ventaEnCursoDadaDeBaja(loteId);
        await updatedLote(loteId, { estado: 'No Disponible', estadoEsperado: 'Vendido' }, 'ADMINISTRADOR');
        // El reporte excluye ventas dadas de baja; al reactivarla, aparece como cancelada.
        await reactivarVenta(venta.id, ADMIN);

        const hoy = fechaCorte();
        const reporte = await getReporteVentas({ desde: hoy, hasta: hoy, moneda: 'USD' });
        expect(reporte.tarjetas.canceladas.cantidad).toBe(1);
        expect(reporte.filas.map((f) => f.ventaId)).toContain(venta.id);
    });

    test('venta que confirma mientras el lote pasa a No Disponible: el retiro se rechaza y la venta queda intacta', async () => {
        const loteId = await loteDisponible();

        const [v, n] = await enOrden(bloquearLote(loteId), [
            () => vender(loteId),
            () => updatedLote(loteId, { estado: 'No Disponible', estadoEsperado: 'Disponible' }, 'ADMINISTRADOR'),
        ]);

        expect(v.ok).toBe(true);
        expect(n.ok).toBe(false);
        expect((n as any).error).toMatchObject({ statusCode: 409 });
        expect(await estadoLote(loteId)).toBe('VENDIDO');
        expect((await ventaRow((v as any).value.id)).estado).toBe('INICIADA');
    });
});

describe('orden de bloqueos con prioridades', () => {
    test('crear una reserva sobre un lote con prioridad y cancelar la prioridad a la vez: sin deadlock', async () => {
        const loteId = await loteDisponible();
        const prioridad = await darPrioridad(loteId);

        const [r, c] = await enOrden(bloquearLote(loteId), [() => reservar(loteId), () => cancelPrioridad(prioridad.id, ADMIN)]);

        expect(esDeadlock(r) || esDeadlock(c)).toBe(false);
        expect(r.ok).toBe(true);
        expect(c.ok).toBe(false); // la reserva ya la finalizó
        expect(await estadoLote(loteId)).toBe('RESERVADO');
        expect((await prisma.prioridad.findUniqueOrThrow({ where: { id: prioridad.id } })).estado).toBe('FINALIZADA');
    });
});

describe('R-04 venta durante una contraoferta', () => {
    async function loteConContraoferta(conPromocion = false) {
        const loteId = await loteDisponible();
        let promocionId: number | null = null;
        if (conPromocion) {
            promocionId = (await aplicarPromocion(loteId, { precioPromocional: 800, fin: new Date(Date.now() + 10 * DIA) })).id;
        }
        const r = await reservar(loteId);
        await ofertar(r.id, 'CONTRAOFERTAR', 950);
        return { loteId, r, promocionId };
    }

    test('vender con una contraoferta vigente responde 409 y no modifica nada', async () => {
        const { loteId, r, promocionId } = await loteConContraoferta(true);
        const loteAntes = await prisma.lote.findUniqueOrThrow({ where: { id: loteId } });
        const reservaAntes = await reservaRow(r.id);
        const promoAntes = await prisma.promocion.findUniqueOrThrow({ where: { id: promocionId! } });

        await expect(vender(loteId, r.clienteId, 950)).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_R04 });

        expect(await prisma.venta.count({ where: { loteId } })).toBe(0);
        expect(await prisma.lote.findUniqueOrThrow({ where: { id: loteId } })).toEqual(loteAntes);
        expect(await reservaRow(r.id)).toEqual(reservaAntes);
        expect(await prisma.promocion.findUniqueOrThrow({ where: { id: promocionId! } })).toEqual(promoAntes);
        expect(await prisma.ofertaReserva.count({ where: { reservaId: r.id } })).toBe(2);
    });

    test('aceptada la contraoferta, la venta desde la reserva funciona', async () => {
        const { loteId, r } = await loteConContraoferta();
        await ofertar(r.id, 'ACEPTAR', 950);

        const venta = await vender(loteId, r.clienteId, 950);

        expect((await reservaRow(r.id))).toMatchObject({ estado: 'ACEPTADA', ventaId: venta.id });
        expect(await estadoLote(loteId)).toBe('VENDIDO');
    });

    test('rechazada la contraoferta, el lote queda libre y la venta directa funciona', async () => {
        const { loteId, r } = await loteConContraoferta();
        await ofertar(r.id, 'RECHAZAR', 950);
        expect(await estadoLote(loteId)).toBe('DISPONIBLE');

        const venta = await vender(loteId);

        expect(await estadoLote(loteId)).toBe('VENDIDO');
        expect((await reservaRow(r.id))).toMatchObject({ estado: 'RECHAZADA', ventaId: null });
        expect((await ventaRow(venta.id)).estado).toBe('INICIADA');
    });

    test('una reserva consumida histórica no bloquea una venta posterior', async () => {
        const loteId = await loteDisponible();
        const r = await reservar(loteId);
        const v1 = await vender(loteId, r.clienteId);
        await cancelarVenta(v1.id);

        const v2 = await vender(loteId);

        expect((await ventaRow(v2.id)).estado).toBe('INICIADA');
        expect((await reservaRow(r.id)).ventaId).toBe(v1.id);
    });

    test('contraoferta que confirma mientras la venta espera el lote: la venta ve el estado vigente y responde 409', async () => {
        const loteId = await loteDisponible();
        const r = await reservar(loteId);

        const [o, v] = await enOrden(bloquearLote(loteId), [
            () => ofertar(r.id, 'CONTRAOFERTAR', 950),
            () => vender(loteId, r.clienteId),
        ]);

        expect(o.ok).toBe(true);
        expect((v as any).error).toMatchObject({ statusCode: 409, message: MENSAJE_R04 });
        expect((await reservaRow(r.id))).toMatchObject({ estado: 'CONTRAOFERTA', ventaId: null });
        expect(await estadoLote(loteId)).toBe('RESERVADO');
    });
});

describe('createPrioridad frente a los demás caminos del lote', () => {
    // Cada caso se corre en los dos órdenes de llegada al lote. El resultado debe ser una sola
    // operación aplicada, sin deadlock ni estados mezclados.
    const ORDENES = [['prioridad primero', true], ['prioridad después', false]] as const;

    async function carrera(loteId: number, otra: () => Promise<unknown>, prioridadPrimero: boolean) {
        const alta = () => darPrioridad(loteId);
        const [a, b] = await enOrden(bloquearLote(loteId), prioridadPrimero ? [alta, otra] : [otra, alta]);
        const [p, o] = prioridadPrimero ? [a, b] : [b, a];
        expect(esDeadlock(p) || esDeadlock(o)).toBe(false);
        return { p, o };
    }

    test.each(ORDENES)('con crear reserva (%s)', async (_n, primero) => {
        const loteId = await loteDisponible();
        const { p, o } = await carrera(loteId, () => reservar(loteId), primero);

        if (primero) {
            // La reserva validó el lote DISPONIBLE antes del alta: al confirmar, el lote ya está
            // CON_PRIORIDAD y su escritura condicionada la rechaza (409) sin crear nada.
            expect(p.ok).toBe(true);
            expect(o.ok).toBe(false);
            expect(await estadoLote(loteId)).toBe('CON_PRIORIDAD');
            expect(await prisma.reserva.count({ where: { loteId } })).toBe(0);
        } else {
            expect(o.ok).toBe(true);
            expect(p.ok).toBe(false);
            expect(await estadoLote(loteId)).toBe('RESERVADO');
            expect(await prisma.prioridad.count({ where: { loteId } })).toBe(0);
        }
    });

    test.each(ORDENES)('con crear venta (%s)', async (_n, primero) => {
        const loteId = await loteDisponible();
        const { p, o } = await carrera(loteId, () => vender(loteId), primero);

        // Gana la que llega primero; la otra ve el lote cambiado y responde 409 sin escribir.
        expect(p.ok).toBe(primero);
        expect(o.ok).toBe(!primero);
        expect(await estadoLote(loteId)).toBe(primero ? 'CON_PRIORIDAD' : 'VENDIDO');
        expect(await prisma.venta.count({ where: { loteId } })).toBe(primero ? 0 : 1);
        expect(await prisma.prioridad.count({ where: { loteId, estado: 'ACTIVA' } })).toBe(primero ? 1 : 0);
    });

    test.each(ORDENES)('con el pase a No Disponible (%s)', async (_n, primero) => {
        const loteId = await loteDisponible();
        // El retiro sale de un formulario que vio el lote Disponible (#396: valor esperado).
        const { p, o } = await carrera(
            loteId,
            () => updatedLote(loteId, { estado: 'No Disponible', estadoEsperado: 'Disponible' }, 'ADMINISTRADOR'),
            primero,
        );

        // Gana el que llega primero: si la prioridad entró antes, el retiro con datos viejos responde
        // 409 sin cancelarla; si no, el lote se retira y la prioridad posterior se rechaza.
        expect(p.ok).toBe(primero);
        expect(o.ok).toBe(!primero);
        expect(await estadoLote(loteId)).toBe(primero ? 'CON_PRIORIDAD' : 'NO_DISPONIBLE');
        expect(await prisma.prioridad.count({ where: { loteId, estado: 'ACTIVA' } })).toBe(primero ? 1 : 0);
    });

    test.each(ORDENES)('con la expiración de la promoción del lote (%s)', async (_n, primero) => {
        const loteId = await loteDisponible();
        const promo = await aplicarPromocion(loteId, { precioPromocional: 800, fin: new Date(Date.now() + 10 * DIA) });
        await prisma.promocion.update({ where: { id: promo.id }, data: { fin: new Date(Date.now() - 60_000) } });

        const { p, o } = await carrera(loteId, () => expirePromotions(), primero);

        expect(o.ok).toBe(true);
        expect((await prisma.promocion.findUniqueOrThrow({ where: { id: promo.id } })).activa).toBe(false);
        if (primero) {
            expect(p.ok).toBe(true);
            expect(await estadoLote(loteId)).toBe('CON_PRIORIDAD');
        } else {
            expect(p.ok).toBe(false);
            expect(await estadoLote(loteId)).toBe('DISPONIBLE');
        }
    });

    test('con el fin de una reserva del mismo lote: sin deadlock y sin prioridad sobre un lote reservado', async () => {
        const loteId = await loteDisponible();
        const r = await reservar(loteId);

        // El alta valida un lote reservado y se rechaza antes de abrir la transacción; la cancelación
        // se serializa en el lote. Se verifica que el alta posterior funcione sobre el lote liberado.
        const [c] = await enOrden(bloquearLote(loteId), [() => cambiarReserva(r.id, 'CANCELADA')]);
        expect(c.ok).toBe(true);
        const p = await resultado(darPrioridad(loteId));
        expect(p.ok).toBe(true);
        expect(await estadoLote(loteId)).toBe('CON_PRIORIDAD');
    });

    test.each(ORDENES)('con la baja del lote (%s): sin deadlock y sin prioridad huérfana', async (_n, primero) => {
        const loteId = await loteDisponible();
        const { p, o } = await carrera(loteId, () => deleteLote(loteId), primero);

        // Gana una sola: o el lote se borra sin prioridad, o queda con la prioridad y la baja falla.
        expect(p.ok !== o.ok).toBe(true);
        const lote = await prisma.lote.findUnique({ where: { id: loteId } });
        if (o.ok) expect(lote).toBeNull();
        else expect(lote?.estado).toBe('CON_PRIORIDAD');
    });
});
