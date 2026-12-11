// Ciclo comercial de las promociones (#393, RN-005 / R-03). PostgreSQL real y services reales.
//
// Reglas aprobadas:
// - R-03.1/R-03.2: reservar o dar prioridad no consume ni congela la promoción. Al terminar la
//   operación el lote vuelve a EN_PROMOCION solo si la promoción sigue activa y vigente; si venció o
//   se quitó, a DISPONIBLE con el precio de lista.
// - R-03.3: vender consume la promoción y la cierra definitivamente en la misma transacción.
// - R-03.4: cancelar la venta no reactiva la promoción.
// - R-03.5/R-03.6: expirar y quitar cierran siempre y definitivamente, sin cambiar el estado de un
//   lote reservado, con prioridad, vendido o no disponible.
// Ningún cierre modifica montos registrados (venta, seña, ofertas).
//
// Los interleavings concurrentes se fuerzan sin sleeps (retenerLock + esperarBloqueados).
import { Prisma } from '../../src/generated/prisma';
import { expirePromotions } from '../../src/jobs/expirePromotions';
import { aplicarPromocion, getPromocionActiva, quitarPromocion } from '../../src/services/promocion.service';
import { createOfertaReserva, createReserva, updateReserva } from '../../src/services/reserva.service';
import { createVenta, updateVenta } from '../../src/services/venta.service';
import { cancelPrioridad, createPrioridad, expirePrioridadesVencidas } from '../../src/services/prioridad.service';
import { updatedLote } from '../../src/services/lote.service';
import {
    bloquearLote, crearLote, crearPersona, esperarBloqueados, prisma, resetDb, resultado, retenerLock,
} from './support/db';

const ADMIN = { role: 'ADMINISTRADOR' };
const DIA = 24 * 60 * 60 * 1000;
const PRECIO = new Prisma.Decimal('1000.00');
const PROMO = new Prisma.Decimal('800.00');
const EDITADO = new Prisma.Decimal('950.00');

let secuencia = 0;
const siguiente = () => ++secuencia;

/** Lote DISPONIBLE con precio de lista y una promoción aplicada por el service real. */
async function loteEnPromocion() {
    const base = await crearLote();
    await prisma.lote.update({ where: { id: base.id }, data: { precio: PRECIO } });
    const promocion = await aplicarPromocion(base.id, { precioPromocional: 800, fin: new Date(Date.now() + 10 * DIA) });
    return { loteId: base.id, promocionId: promocion.id, fin: promocion.fin };
}

/** Simula el paso del tiempo: la promoción quedó vencida (el job todavía no corrió). */
const vencer = (promocionId: number) =>
    prisma.promocion.update({ where: { id: promocionId }, data: { fin: new Date(Date.now() - 60_000) } });

const lote = (id: number) => prisma.lote.findUniqueOrThrow({ where: { id }, select: { estado: true, precio: true } });
const promo = (id: number) => prisma.promocion.findUniqueOrThrow({ where: { id } });
const activa = async (promocionId: number) => (await promo(promocionId)).activa;
const reservaRow = (id: number) =>
    prisma.reserva.findUniqueOrThrow({ where: { id }, select: { estado: true, sena: true, ofertaInicial: true, ofertaActual: true } });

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

async function vender(loteId: number, compradorId?: number) {
    const comprador = compradorId ?? (await crearPersona()).id;
    return createVenta({
        loteId, compradorId: comprador, numero: `V-${siguiente()}`, fechaVenta: new Date().toISOString(),
        monto: 800, tipoPago: 'CONTADO',
    } as any);
}

const cancelarVenta = (id: number) =>
    updateVenta(id, { estado: 'CANCELADA', fechaCancelacion: new Date().toISOString(), motivoCancelacion: 'Desistió' } as any);

const cancelarReserva = (id: number) => updateReserva(id, { estado: 'CANCELADA' } as any, ADMIN);

const darPrioridad = (loteId: number) =>
    createPrioridad(
        { numero: `P-${siguiente()}`, loteId, fechaInicio: new Date(Date.now() - DIA).toISOString(), fechaFin: new Date(Date.now() + 30 * DIA).toISOString() },
        ADMIN,
    );

let consoleError: jest.SpyInstance;
beforeEach(async () => {
    await resetDb();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
    jest.restoreAllMocks();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('comportamiento habitual', () => {
    test('aplicar: el lote queda EN_PROMOCION con el precio promocional', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        expect(await lote(loteId)).toEqual({ estado: 'EN_PROMOCION', precio: PROMO });
        expect(await activa(promocionId)).toBe(true);
    });

    test('vencida sin operaciones: restaura estado y precio y la desactiva', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        await vencer(promocionId);

        expect(await expirePromotions()).toBe(1);
        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        expect(await activa(promocionId)).toBe(false);
    });

    test('quitar sin operaciones: restaura estado y precio y la desactiva', async () => {
        const { loteId, promocionId } = await loteEnPromocion();

        await quitarPromocion(loteId);
        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        expect(await activa(promocionId)).toBe(false);
    });

    test('una promoción no vencida no se toca', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        expect(await expirePromotions()).toBe(0);
        expect(await lote(loteId)).toEqual({ estado: 'EN_PROMOCION', precio: PROMO });
        expect(await activa(promocionId)).toBe(true);
    });
});

describe('R-03.1 reservas', () => {
    test('reservar no consume ni congela la promoción: sigue activa con su fin original', async () => {
        const { loteId, promocionId, fin } = await loteEnPromocion();
        await reservar(loteId);

        expect(await lote(loteId)).toEqual({ estado: 'RESERVADO', precio: PROMO });
        const p = await promo(promocionId);
        expect(p.activa).toBe(true);
        expect(p.fin).toEqual(fin);
    });

    test('la reserva termina antes del vencimiento: el lote vuelve a EN_PROMOCION', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const reserva = await reservar(loteId);

        await cancelarReserva(reserva.id);

        expect(await lote(loteId)).toEqual({ estado: 'EN_PROMOCION', precio: PROMO });
        expect(await activa(promocionId)).toBe(true);
    });

    test('la promoción vence durante la reserva: se cierra, el lote sigue RESERVADO y la reserva no cambia', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const reserva = await reservar(loteId);
        const antes = await reservaRow(reserva.id);
        await vencer(promocionId);

        expect(await expirePromotions()).toBe(1);
        expect(await activa(promocionId)).toBe(false);
        expect(await lote(loteId)).toEqual({ estado: 'RESERVADO', precio: PRECIO });
        expect(await reservaRow(reserva.id)).toEqual(antes);

        // Al terminar la reserva no se restaura la promoción vencida.
        await cancelarReserva(reserva.id);
        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        expect(await expirePromotions()).toBe(0);
    });

    test('quitar la promoción con una reserva activa: se permite y no toca la reserva; al terminarla, DISPONIBLE', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const reserva = await reservar(loteId);
        const antes = await reservaRow(reserva.id);

        await quitarPromocion(loteId);
        expect(await activa(promocionId)).toBe(false);
        expect(await lote(loteId)).toEqual({ estado: 'RESERVADO', precio: PRECIO });
        expect(await reservaRow(reserva.id)).toEqual(antes);

        await cancelarReserva(reserva.id);
        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
    });

    test('la reserva termina con la promoción vencida que el job todavía no procesó: la cierra y el lote queda DISPONIBLE', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const reserva = await reservar(loteId);
        await vencer(promocionId);

        await cancelarReserva(reserva.id);

        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        expect(await activa(promocionId)).toBe(false);
        expect(await expirePromotions()).toBe(0);
    });

    test('rechazar la oferta (otro camino de fin de reserva) sigue la misma regla', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const reserva = await reservar(loteId);
        await vencer(promocionId);

        await createOfertaReserva(reserva.id, { monto: 800, motivo: 'no', action: 'RECHAZAR' }, ADMIN);

        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        expect(await activa(promocionId)).toBe(false);
    });

    test('una reserva consumida por una venta no se puede terminar: el lote sigue VENDIDO', async () => {
        const { loteId } = await loteEnPromocion();
        const reserva = await reservar(loteId);
        await vender(loteId, reserva.clienteId);

        await expect(cancelarReserva(reserva.id)).rejects.toMatchObject({ status: 400 });
        expect((await lote(loteId)).estado).toBe('VENDIDO');
    });

    test('si el lote ya no está RESERVADO, terminar la reserva no lo modifica', async () => {
        const { loteId } = await loteEnPromocion();
        const reserva = await reservar(loteId);
        // Otra operación cambió el lote antes de que la reserva termine (escritura directa: el
        // editor genérico de lotes, #396, permite este tipo de cambio).
        await prisma.lote.update({ where: { id: loteId }, data: { estado: 'NO_DISPONIBLE' } });

        await cancelarReserva(reserva.id);
        expect(await lote(loteId)).toEqual({ estado: 'NO_DISPONIBLE', precio: PROMO });
    });
});

describe('R-03.2 prioridades', () => {
    test('dar prioridad no consume la promoción; al cancelarla antes del vencimiento, EN_PROMOCION', async () => {
        const { loteId, promocionId, fin } = await loteEnPromocion();
        const prioridad = await darPrioridad(loteId);
        expect((await promo(promocionId)).fin).toEqual(fin);

        await cancelPrioridad(prioridad.id, ADMIN);

        expect(await lote(loteId)).toEqual({ estado: 'EN_PROMOCION', precio: PROMO });
        expect(await activa(promocionId)).toBe(true);
    });

    test('la promoción vence con prioridad activa: se cierra y el lote sigue CON_PRIORIDAD; al cancelarla, DISPONIBLE', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const prioridad = await darPrioridad(loteId);
        await vencer(promocionId);

        expect(await expirePromotions()).toBe(1);
        expect(await lote(loteId)).toEqual({ estado: 'CON_PRIORIDAD', precio: PRECIO });
        expect((await prisma.prioridad.findUniqueOrThrow({ where: { id: prioridad.id } })).estado).toBe('ACTIVA');

        await cancelPrioridad(prioridad.id, ADMIN);
        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
    });

    test('quitar la promoción no cancela la prioridad y nunca se restaura después', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const prioridad = await darPrioridad(loteId);

        await quitarPromocion(loteId);
        expect(await activa(promocionId)).toBe(false);
        expect(await lote(loteId)).toEqual({ estado: 'CON_PRIORIDAD', precio: PRECIO });
        expect((await prisma.prioridad.findUniqueOrThrow({ where: { id: prioridad.id } })).estado).toBe('ACTIVA');

        await cancelPrioridad(prioridad.id, ADMIN);
        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
    });

    test('la prioridad expira con la promoción vencida que el job todavía no procesó: DISPONIBLE y promoción cerrada', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const prioridad = await darPrioridad(loteId);
        await vencer(promocionId);
        await prisma.prioridad.update({ where: { id: prioridad.id }, data: { fechaFin: new Date(Date.now() - 60_000) } });

        expect(await expirePrioridadesVencidas(new Date())).toEqual({ expired: 1 });

        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        expect(await activa(promocionId)).toBe(false);
    });
});

describe('R-03.3 / R-03.4 ventas', () => {
    test('vender consume la promoción: queda inactiva como historial, el lote VENDIDO y el monto intacto', async () => {
        const { loteId, promocionId, fin } = await loteEnPromocion();

        const venta = await vender(loteId);

        const p = await promo(promocionId);
        expect(p.activa).toBe(false);
        expect(p.fin).toEqual(fin); // historial: no se borra ni se reescribe
        expect(await getPromocionActiva(loteId)).toBeNull();
        expect(await lote(loteId)).toEqual({ estado: 'VENDIDO', precio: PRECIO });
        expect((await prisma.venta.findUniqueOrThrow({ where: { id: venta.id } })).monto).toEqual(PROMO);
        expect(await expirePromotions()).toBe(0);
    });

    test('venta desde una reserva sobre un lote en promoción: monto de la reserva, ofertas y seña intactos', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const reserva = await reservar(loteId);
        const antes = await reservaRow(reserva.id);

        const venta = await vender(loteId, reserva.clienteId);

        expect(await activa(promocionId)).toBe(false);
        expect((await prisma.venta.findUniqueOrThrow({ where: { id: venta.id } })).monto).toEqual(PROMO);
        const despues = await reservaRow(reserva.id);
        expect(despues).toEqual({ ...antes, estado: 'ACEPTADA' });
    });

    test('cancelar la venta antes del fin original no reactiva la promoción: DISPONIBLE con precio de lista', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const venta = await vender(loteId);

        await cancelarVenta(venta.id);

        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        expect(await activa(promocionId)).toBe(false);
        expect(await getPromocionActiva(loteId)).toBeNull();
        expect((await prisma.venta.findUniqueOrThrow({ where: { id: venta.id } })).monto).toEqual(PROMO);
    });

    test('precio editado durante la promoción: vender y cancelar conservan el precio editado', async () => {
        const { loteId } = await loteEnPromocion();
        await updatedLote(loteId, { precio: 950, precioEsperado: 800 }, 'ADMINISTRADOR');
        const venta = await vender(loteId);
        expect(await lote(loteId)).toEqual({ estado: 'VENDIDO', precio: EDITADO });

        await cancelarVenta(venta.id);
        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: EDITADO });
    });

    test('dato heredado (venta previa a #393 con promoción activa): cancelar la venta la cierra sin reactivarla', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const venta = await vender(loteId);
        // Estado que dejaba el código anterior: promoción activa y precio promocional sobre un lote VENDIDO.
        await prisma.promocion.update({ where: { id: promocionId }, data: { activa: true } });
        await prisma.lote.update({ where: { id: loteId }, data: { precio: PROMO } });

        await cancelarVenta(venta.id);

        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        expect(await activa(promocionId)).toBe(false);
    });
});

describe('operaciones anteriores no afectan operaciones posteriores', () => {
    test('reintentar la cancelación de una venta ya cancelada no toca la promoción posterior ni el lote', async () => {
        const { loteId } = await loteEnPromocion();
        const venta = await vender(loteId);
        await cancelarVenta(venta.id);
        const p2 = await aplicarPromocion(loteId, { precioPromocional: 700, fin: new Date(Date.now() + 10 * DIA) });

        await cancelarVenta(venta.id);

        expect(await activa(p2.id)).toBe(true);
        expect(await lote(loteId)).toEqual({ estado: 'EN_PROMOCION', precio: new Prisma.Decimal('700.00') });
    });

    test('reintentar la cancelación con una venta posterior no libera el lote de esa venta', async () => {
        const { loteId } = await loteEnPromocion();
        const v1 = await vender(loteId);
        await cancelarVenta(v1.id);
        const v2 = await vender(loteId);

        await cancelarVenta(v1.id);

        expect((await lote(loteId)).estado).toBe('VENDIDO');
        expect((await prisma.venta.findUniqueOrThrow({ where: { id: v2.id } })).estado).toBe('INICIADA');
    });

    test('cancelar una venta anterior todavía en curso no libera el lote ni toca la promoción de una venta posterior', async () => {
        const { loteId } = await loteEnPromocion();
        const v1 = await vender(loteId);
        // Dato inconsistente que hoy permite el editor genérico de lotes (#396): el lote vuelve a
        // Disponible con V1 en curso, se le aplica otra promoción y se vende de nuevo.
        await prisma.lote.update({ where: { id: loteId }, data: { estado: 'DISPONIBLE' } });
        const p2 = await aplicarPromocion(loteId, { precioPromocional: 700, fin: new Date(Date.now() + 10 * DIA) });
        await vender(loteId);
        expect(await activa(p2.id)).toBe(false); // la consumió V2

        await cancelarVenta(v1.id);

        expect((await prisma.venta.findUniqueOrThrow({ where: { id: v1.id } })).estado).toBe('CANCELADA');
        expect(await lote(loteId)).toEqual({ estado: 'VENDIDO', precio: PRECIO });
    });

    test('cancelar una venta en curso cuyo lote ya no está VENDIDO no cierra la promoción posterior', async () => {
        const { loteId } = await loteEnPromocion();
        const v1 = await vender(loteId);
        await prisma.lote.update({ where: { id: loteId }, data: { estado: 'DISPONIBLE' } }); // #396
        const p2 = await aplicarPromocion(loteId, { precioPromocional: 700, fin: new Date(Date.now() + 10 * DIA) });

        await cancelarVenta(v1.id);

        expect(await activa(p2.id)).toBe(true);
        expect(await lote(loteId)).toEqual({ estado: 'EN_PROMOCION', precio: new Prisma.Decimal('700.00') });
    });

    test('dos cancelaciones simultáneas de la misma venta: los efectos sobre el lote ocurren una sola vez', async () => {
        const { loteId } = await loteEnPromocion();
        const venta = await vender(loteId);

        const bloqueo = retenerLock(bloquearLote(loteId));
        await bloqueo.tomado;
        const a = resultado(cancelarVenta(venta.id));
        const b = resultado(cancelarVenta(venta.id));
        await esperarBloqueados(2);
        bloqueo.liberar();
        await bloqueo.terminado;
        const [ra, rb] = await Promise.all([a, b]);

        expect(ra.ok && rb.ok).toBe(true);
        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
    });

    test('una reserva vieja que termina tarde no libera el lote de una reserva posterior ni cierra su promoción', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const r1 = await reservar(loteId);
        await cancelarReserva(r1.id);
        const r2 = await reservar(loteId);
        await vencer(promocionId);

        // Fin tardío de R1 (lectura vieja en ACTIVA, p. ej. el job de expiración de reservas compitiendo
        // con la cancelación): se reproduce el efecto sobre el lote dentro de una transacción.
        await prisma.reserva.update({ where: { id: r1.id }, data: { estado: 'ACTIVA' } });
        await updateReserva(r1.id, { estado: 'EXPIRADA' } as any, ADMIN);

        expect(await lote(loteId)).toEqual({ estado: 'RESERVADO', precio: PROMO });
        expect(await activa(promocionId)).toBe(true); // la cierra el job, no el fin de R1
        expect((await reservaRow(r2.id)).estado).toBe('ACTIVA');
    });
});

describe('R-03.5 / R-03.6 expiración y finalización', () => {
    test('lote vendido con promoción heredada activa: la expiración la cierra y el lote sigue VENDIDO', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const venta = await vender(loteId);
        await prisma.promocion.update({ where: { id: promocionId }, data: { activa: true } });
        await prisma.lote.update({ where: { id: loteId }, data: { precio: PROMO } });
        await vencer(promocionId);

        expect(await expirePromotions()).toBe(1);
        expect(await lote(loteId)).toEqual({ estado: 'VENDIDO', precio: PRECIO });
        expect((await prisma.venta.findUniqueOrThrow({ where: { id: venta.id } })).monto).toEqual(PROMO);
    });

    test('quitar la promoción de un lote vendido con promoción heredada: se cierra, sigue VENDIDO', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        await vender(loteId);
        await prisma.promocion.update({ where: { id: promocionId }, data: { activa: true } });

        await quitarPromocion(loteId);
        expect(await activa(promocionId)).toBe(false);
        expect((await lote(loteId)).estado).toBe('VENDIDO');
    });

    test('No Disponible: la expiración la cierra y el lote sigue NO_DISPONIBLE', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        await updatedLote(loteId, { estado: 'No Disponible', estadoEsperado: 'En Promoción' }, 'ADMINISTRADOR');
        await vencer(promocionId);

        expect(await expirePromotions()).toBe(1);
        expect(await lote(loteId)).toEqual({ estado: 'NO_DISPONIBLE', precio: PRECIO });
        expect(await activa(promocionId)).toBe(false);
    });

    test('precio editado por un administrador: se restaura el estado pero no se pisa el precio nuevo', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        await updatedLote(loteId, { precio: 950, precioEsperado: 800 }, 'ADMINISTRADOR');
        await vencer(promocionId);

        expect(await expirePromotions()).toBe(1);
        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: EDITADO });
        expect(await activa(promocionId)).toBe(false);
    });

    test('idempotencia: repetir la expiración no revierte cambios legítimos posteriores', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        await vencer(promocionId);

        expect(await expirePromotions()).toBe(1);
        await prisma.lote.update({ where: { id: loteId }, data: { precio: new Prisma.Decimal('1200.00') } });
        expect(await expirePromotions()).toBe(0);
        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: new Prisma.Decimal('1200.00') });
    });

    test('repetir quitar: la segunda vez responde 404 sin tocar el lote', async () => {
        const { loteId } = await loteEnPromocion();
        await quitarPromocion(loteId);
        await prisma.lote.update({ where: { id: loteId }, data: { precio: new Prisma.Decimal('1100.00') } });

        await expect(quitarPromocion(loteId)).rejects.toMatchObject({ statusCode: 404 });
        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: new Prisma.Decimal('1100.00') });
    });

    test('promoción posterior: cerrar la anterior no la afecta y la nueva sigue su propio ciclo', async () => {
        const { loteId, promocionId: p1 } = await loteEnPromocion();
        await quitarPromocion(loteId);
        const p2 = await aplicarPromocion(loteId, { precioPromocional: 700, fin: new Date(Date.now() + 10 * DIA) });
        await prisma.promocion.update({ where: { id: p1 }, data: { fin: new Date(Date.now() - 60_000) } });

        expect(await expirePromotions()).toBe(0);
        expect(await lote(loteId)).toEqual({ estado: 'EN_PROMOCION', precio: new Prisma.Decimal('700.00') });
        expect(await activa(p2.id)).toBe(true);
    });
});

describe('concurrencia (PostgreSQL real)', () => {
    /** Retiene el lock del lote, arranca las operaciones, espera a que todas queden bloqueadas y lo libera. */
    async function enCarrera<T extends unknown[]>(loteId: number, operaciones: { [K in keyof T]: () => Promise<T[K]> }) {
        const bloqueo = retenerLock(bloquearLote(loteId));
        await bloqueo.tomado;
        const pendientes = operaciones.map((op) => resultado(op()));
        await esperarBloqueados(operaciones.length);
        bloqueo.liberar();
        await bloqueo.terminado;
        return Promise.all(pendientes);
    }

    test('expiración vs createReserva: gane quien gane, la promoción termina cerrada y el lote consistente', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        await vencer(promocionId);

        const [r, e] = await enCarrera(loteId, [() => reservar(loteId), () => expirePromotions()]);
        expect(e.ok).toBe(true);
        expect(await activa(promocionId)).toBe(false);

        if (r.ok) {
            // Reservar no consume la promoción: la expiración la cierra igual y no pisa la reserva.
            expect(await lote(loteId)).toEqual({ estado: 'RESERVADO', precio: PRECIO });
        } else {
            // La expiración ganó: la reserva ve el lote DISPONIBLE, responde 409 y no deja filas.
            expect((r as { ok: false; error: any }).error).toMatchObject({ status: 409 });
            expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
            expect(await prisma.reserva.count({ where: { loteId } })).toBe(0);
        }
    });

    test('expiración vs createVenta: la promoción se cierra una sola vez y la venta no queda a medias', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        await vencer(promocionId);

        const [v, e] = await enCarrera(loteId, [() => vender(loteId), () => expirePromotions()]);
        expect(e.ok).toBe(true);
        expect(await activa(promocionId)).toBe(false);

        if (v.ok) {
            expect((e as { ok: true; value: number }).value).toBe(0); // la consumió la venta
            expect(await lote(loteId)).toEqual({ estado: 'VENDIDO', precio: PRECIO });
        } else {
            expect((v as { ok: false; error: any }).error).toMatchObject({ statusCode: 409 });
            expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
            expect(await prisma.venta.count({ where: { loteId } })).toBe(0);
        }
    });

    test('quitar vs createVenta: un solo cierre, sin promoción activa ni venta a medias', async () => {
        const { loteId, promocionId } = await loteEnPromocion();

        const [v, q] = await enCarrera(loteId, [() => vender(loteId), () => quitarPromocion(loteId)]);
        expect(await activa(promocionId)).toBe(false);
        expect(v.ok !== q.ok).toBe(true); // exactamente una de las dos gana

        if (v.ok) {
            expect((q as { ok: false; error: any }).error).toMatchObject({ statusCode: 404 });
            expect(await lote(loteId)).toEqual({ estado: 'VENDIDO', precio: PRECIO });
        } else {
            expect((v as { ok: false; error: any }).error).toMatchObject({ statusCode: 409 });
            expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        }
    });

    test('fin de reserva mientras la promoción expira: DISPONIBLE, promoción cerrada una sola vez', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const reserva = await reservar(loteId);
        await vencer(promocionId);

        const [c, e] = await enCarrera(loteId, [() => cancelarReserva(reserva.id), () => expirePromotions()]);
        expect(c.ok).toBe(true);
        expect(e.ok).toBe(true);

        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        expect(await activa(promocionId)).toBe(false);
        expect((await reservaRow(reserva.id)).estado).toBe('CANCELADA');
        expect([0, 1]).toContain((e as { ok: true; value: number }).value);
    });

    test('fin de prioridad mientras la promoción expira: DISPONIBLE, promoción cerrada', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const prioridad = await darPrioridad(loteId);
        await vencer(promocionId);

        const [c, e] = await enCarrera(loteId, [() => cancelPrioridad(prioridad.id, ADMIN), () => expirePromotions()]);
        expect(c.ok).toBe(true);
        expect(e.ok).toBe(true);

        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        expect(await activa(promocionId)).toBe(false);
    });

    test('cancelar una venta con promoción heredada mientras esa promoción expira: sin deadlock, un solo cierre', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        const venta = await vender(loteId);
        await prisma.promocion.update({ where: { id: promocionId }, data: { activa: true } });
        await prisma.lote.update({ where: { id: loteId }, data: { precio: PROMO } });
        await vencer(promocionId);

        // Camino nuevo venta → lote → promoción contra el de la expiración lote → promoción.
        const [c, e] = await enCarrera(loteId, [() => cancelarVenta(venta.id), () => expirePromotions()]);
        expect(c.ok).toBe(true);
        expect(e.ok).toBe(true);
        expect(consoleError).not.toHaveBeenCalled();

        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        expect(await activa(promocionId)).toBe(false);
    });

    test('reintentos del job en paralelo: una sola corrida cierra la promoción', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        await vencer(promocionId);

        const [a, b] = await enCarrera(loteId, [() => expirePromotions(), () => expirePromotions()]);
        const total = (a as { ok: true; value: number }).value + (b as { ok: true; value: number }).value;

        expect(total).toBe(1);
        expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        expect(consoleError).not.toHaveBeenCalled();
    });

    test('edición de precio por un administrador mientras la promoción expira: nunca se pierde en silencio', async () => {
        const { loteId, promocionId } = await loteEnPromocion();
        await vencer(promocionId);

        // La edición informa el precio que vio (800, #396). enCarrera no fija el orden de llegada.
        const [u, e] = await enCarrera(loteId, [() => updatedLote(loteId, { precio: 950, precioEsperado: 800 }, 'ADMINISTRADOR'), () => expirePromotions()]);
        expect(e.ok).toBe(true);
        expect(await activa(promocionId)).toBe(false);

        if (u.ok) {
            // La edición llegó primero: el cierre no pisa el precio editado.
            expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: EDITADO });
        } else {
            // La expiración llegó primero y restauró el precio de lista: la edición con el valor viejo responde 409.
            expect((u as { ok: false; error: any }).error).toMatchObject({ statusCode: 409 });
            expect(await lote(loteId)).toEqual({ estado: 'DISPONIBLE', precio: PRECIO });
        }
    });

    test('una promoción ya cerrada no modifica la promoción posterior del mismo lote', async () => {
        const { loteId, promocionId: p1 } = await loteEnPromocion();
        await vencer(p1);

        // Mientras la expiración espera el lock, se cierra P1 y se aplica P2 (mismo efecto que
        // quitarPromocion + aplicarPromocion, condensado en la transacción retenida).
        let p2 = 0;
        const cambio = retenerLock(bloquearLote(loteId), async (tx) => {
            await tx.promocion.update({ where: { id: p1 }, data: { activa: false } });
            await tx.lote.update({ where: { id: loteId }, data: { estado: 'EN_PROMOCION', precio: new Prisma.Decimal('700.00') } });
            const nueva = await tx.promocion.create({
                data: { loteId, precioAnterior: PRECIO, precioPromocional: new Prisma.Decimal('700.00'), estadoAnterior: 'DISPONIBLE', fin: new Date(Date.now() + 10 * DIA) },
            });
            p2 = nueva.id;
        });
        await cambio.tomado;
        const expiracion = resultado(expirePromotions());
        await esperarBloqueados(1);
        cambio.liberar();
        await cambio.terminado;
        await expiracion;

        expect(await lote(loteId)).toEqual({ estado: 'EN_PROMOCION', precio: new Prisma.Decimal('700.00') });
        expect(await activa(p2)).toBe(true);
    });
});
