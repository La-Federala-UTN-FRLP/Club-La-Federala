// Reporte de cuotas vencidas contra PostgreSQL real (CCLF-55, subtarea 38.4; #436).
// Verifica lo que el fake de Prisma no puede: que la base acepte la consulta (filtros anidados
// cuota → plan → venta → lote, saldo Decimal > 0), que el borde del día de vencimiento se respete
// con timestamps reales guardados a medianoche UTC y a las 12:00Z, y que las ventas con la financiación
// en revisión (M3) queden fuera de los totales, igual que en el contexto de pagos.
//
// Las financiaciones incoherentes se insertan directamente: los services no las producen. Las que tienen
// dos planes vigentes solo se pueden insertar mientras `PlanPago_ventaId_vigente_key` no esté activo (ver
// Backend/migraciones-pendientes/README.md).
jest.mock('../../src/config/prisma', () => {
    const real = jest.requireActual('../../src/config/prisma').default;
    return { __esModule: true, default: jest.requireActual('./support/pausa').envolver(real) };
});

import { Prisma } from '../../src/generated/prisma';
import {
    aplicarRecargoManualEnVenta, corregirMontoVenta, createPlanPagoInicial, getPagosContextByVentaId,
    reemplazarPlanPagoVigente, registrarPagoEnVenta,
} from '../../src/services/pago.service';
import { getReporteCuotasVencidas } from '../../src/services/reporte.service';
import { createReserva } from '../../src/services/reserva.service';
import { createVenta } from '../../src/services/venta.service';
import { fijarAhora } from '../support/fakes/cuotaVencida.fake';
import { prisma, resetDb, crearLote, crearPersona } from './support/db';
import { desarmarPausa, pausarDespuesDe } from './support/pausa';

type DatosCuota = { vence: string; exigible: string; pagado?: string };
type DatosPlan = {
    estadoPlan: 'VIGENTE' | 'REEMPLAZADO' | 'CANCELADO';
    moneda: 'ARS' | 'USD';
    cuotas: DatosCuota[];
    /** Por defecto, la posición en la lista (1..n). */
    version?: number;
    /** Por defecto, la suma de las cuotas: otro valor deja el plan incoherente. */
    total?: string;
};

let numeroVenta = 0;
const sumar = (valores: string[]) => valores.reduce((a, v) => a.plus(v), new Prisma.Decimal(0));

/**
 * Venta con sus planes, coherente (M3) salvo que el caso pida otra cosa: el monto es el total del primer
 * plan, el total de cada plan es la suma de sus cuotas y cada pago tiene su PagoRegistrado. El importe de
 * una versión 2 lo da cada caso con sus cuotas: tiene que ser el saldo de la 1.
 */
async function crearVentaConPlanes(d: {
    loteId: number;
    estado?: 'INICIADA' | 'CON_BOLETO' | 'ESCRITURADO' | 'CANCELADA';
    estadoOperativo?: 'OPERATIVO' | 'ELIMINADO';
    planes: DatosPlan[];
}) {
    const comprador = await crearPersona();
    const totalDe = (p: DatosPlan) => new Prisma.Decimal(p.total ?? sumar(p.cuotas.map((c) => c.exigible)));
    const venta = await prisma.venta.create({
        data: {
            numero: `INT-CV-${++numeroVenta}`,
            loteId: d.loteId,
            fechaVenta: new Date('2026-01-10T12:00:00Z'),
            monto: totalDe(d.planes[0]),
            // AI-067: la venta está pactada en la moneda de su primer plan.
            moneda: d.planes[0].moneda,
            estado: d.estado ?? 'INICIADA',
            estadoOperativo: d.estadoOperativo ?? 'OPERATIVO',
            tipoPago: 'CUOTAS',
            compradorId: comprador.id,
        },
    });
    const cuotaIds: number[][] = [];
    for (const [i, p] of d.planes.entries()) {
        const version = p.version ?? i + 1;
        const plan = await prisma.planPago.create({
            data: {
                ventaId: venta.id,
                nombre: `Plan ${version}`,
                estadoPlan: p.estadoPlan,
                esVigente: p.estadoPlan === 'VIGENTE',
                tipoFinanciacion: 'CUOTAS_FIJAS',
                moneda: p.moneda,
                cantidadCuotas: p.cuotas.length,
                montoTotalPlanificado: totalDe(p),
                montoFinanciado: totalDe(p),
                fechaInicio: new Date('2026-01-10T12:00:00Z'),
                version,
                // AI-063: toda versión nueva registra su origen (la versión 1 la marca la base).
                ...(version > 1 ? { origen: 'REFINANCIACION' as const, motivo: 'Refinanciación (prueba)' } : {}),
            },
        });
        const ids: number[] = [];
        for (const [n, c] of p.cuotas.entries()) {
            const pagado = c.pagado ?? '0';
            const saldo = new Prisma.Decimal(c.exigible).minus(pagado);
            const cuota = await prisma.cuotaPlanPago.create({
                data: {
                    planPagoId: plan.id,
                    numeroCuota: n + 1,
                    tipoCuota: 'CUOTA',
                    fechaVencimiento: new Date(c.vence),
                    montoOriginal: c.exigible,
                    montoTotalExigible: c.exigible,
                    montoPagado: pagado,
                    saldoPendiente: saldo,
                    estadoCuota: saldo.isZero() ? 'PAGA' : pagado === '0' ? 'PENDIENTE' : 'PAGO_PARCIAL',
                },
            });
            if (pagado !== '0') {
                await prisma.pagoRegistrado.create({
                    data: {
                        ventaId: venta.id, planPagoId: plan.id, cuotaId: cuota.id, monto: pagado,
                        fechaPago: new Date('2026-09-20T12:00:00Z'), medioPago: 'EFECTIVO',
                    },
                });
            }
            ids.push(cuota.id);
        }
        cuotaIds.push(ids);
    }
    return { venta, cuotaIds };
}

beforeEach(async () => {
    await resetDb();
    fijarAhora('2026-11-24T15:00:00Z');
});

afterEach(() => {
    desarmarPausa();
    jest.useRealTimers();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('getReporteCuotasVencidas contra PostgreSQL', () => {
    test('REP-A1: vence hoy, pagada, plan reemplazado y venta cancelada quedan fuera; ARS y USD separados', async () => {
        const loteA = await crearLote();
        const loteB = await crearLote();

        const vigente = await crearVentaConPlanes({
            loteId: loteA.id,
            planes: [
                // Reemplazado sin pagos: la versión 2 financia su saldo completo (6.800).
                { estadoPlan: 'REEMPLAZADO', moneda: 'USD', cuotas: [{ vence: '2026-10-01T12:00:00Z', exigible: '6800' }] },
                {
                    estadoPlan: 'VIGENTE',
                    moneda: 'USD',
                    cuotas: [
                        { vence: '2026-11-24T00:00:00Z', exigible: '1000' }, // vence hoy (medianoche UTC) → fuera
                        { vence: '2026-11-24T12:00:00Z', exigible: '1000' }, // vence hoy (frontend) → fuera
                        { vence: '2026-11-23T00:00:00Z', exigible: '1000' }, // ayer → 1 día
                        { vence: '2026-10-25T12:00:00Z', exigible: '1000', pagado: '699.67' }, // parcial, 30 días
                        { vence: '2026-09-24T12:00:00Z', exigible: '800', pagado: '800' }, // pagada → fuera
                        { vence: '2026-09-24T12:00:00Z', exigible: '2000' }, // 61 días
                    ],
                },
            ],
        });
        await crearVentaConPlanes({
            loteId: loteB.id,
            estado: 'CANCELADA',
            planes: [{ estadoPlan: 'VIGENTE', moneda: 'USD', cuotas: [{ vence: '2026-10-01T12:00:00Z', exigible: '7000' }] }],
        });
        await crearVentaConPlanes({
            loteId: loteB.id,
            estadoOperativo: 'ELIMINADO',
            planes: [{ estadoPlan: 'VIGENTE', moneda: 'USD', cuotas: [{ vence: '2026-10-01T12:00:00Z', exigible: '8000' }] }],
        });
        const ars = await crearVentaConPlanes({
            loteId: loteB.id,
            planes: [{ estadoPlan: 'VIGENTE', moneda: 'ARS', cuotas: [{ vence: '2026-11-01T12:00:00Z', exigible: '1500000' }] }],
        });

        const [, cuotasVigente] = vigente.cuotaIds;
        const usd = await getReporteCuotasVencidas({ moneda: 'USD' });
        expect(usd.corte).toBe('2026-11-24');
        expect(usd).toMatchObject({ saldoVencido: '3300.33', cuotas: 3, ventas: 1, ventasEnRevision: [] });
        expect(usd.filas.map((f) => [f.cuotaId, f.fechaVencimiento, f.diasAtraso, f.tramo, f.saldoPendiente])).toEqual([
            [cuotasVigente[5], '2026-09-24', 61, '+60', '2000.00'],
            [cuotasVigente[3], '2026-10-25', 30, '1-30', '300.33'],
            [cuotasVigente[2], '2026-11-23', 1, '1-30', '1000.00'],
        ]);
        expect(usd.tramos).toEqual([
            { tramo: '1-30', cuotas: 2, saldo: '1300.33' },
            { tramo: '31-60', cuotas: 0, saldo: '0.00' },
            { tramo: '+60', cuotas: 1, saldo: '2000.00' },
        ]);

        const enArs = await getReporteCuotasVencidas({ moneda: 'ARS' });
        expect(enArs).toMatchObject({ saldoVencido: '1500000.00', cuotas: 1, ventas: 1, ventasEnRevision: [] });
        expect(enArs.filas.map((f) => f.ventaId)).toEqual([ars.venta.id]);

        const soloA = await getReporteCuotasVencidas({ moneda: 'ARS', fraccion: loteA.fraccionId });
        expect(soloA.filas).toEqual([]);
    });
});

describe('ventas con la financiación en revisión (#436)', () => {
    const OCTUBRE = '2026-10-15T12:00:00Z'; // 40 días de atraso
    const NOVIEMBRE = '2026-11-10T12:00:00Z'; // 14 días de atraso
    const FUTURA = '2027-01-10T12:00:00Z';
    const vigente = (exigible: string, vence = OCTUBRE, extra: Partial<DatosPlan> = {}): DatosPlan =>
        ({ estadoPlan: 'VIGENTE', moneda: 'USD', cuotas: [{ vence, exigible }], ...extra });

    const ventaSana = async () => crearVentaConPlanes({
        loteId: (await crearLote()).id,
        planes: [{ estadoPlan: 'VIGENTE', moneda: 'USD', cuotas: [{ vence: OCTUBRE, exigible: '1000', pagado: '250.50' }, { vence: NOVIEMBRE, exigible: '300' }] }],
    });

    /** El reporte y el contexto de pagos dicen lo mismo de cada venta: en revisión o no, y por qué causa. */
    async function coincideConPagos(ventaIds: number[], enRevision: { ventaId: number; causa: string }[]) {
        for (const ventaId of ventaIds) {
            const { planificacion } = await getPagosContextByVentaId(ventaId);
            const causa = enRevision.find((v) => v.ventaId === ventaId)?.causa ?? null;
            expect({ ventaId, requiereRevision: planificacion.requiereRevision, causa: planificacion.causaRevision })
                .toEqual({ ventaId, requiereRevision: causa !== null, causa });
        }
    }

    test('dos planes vigentes, cadena incompleta e importes incoherentes: no suman, se listan y coinciden con pagos', async () => {
        // La cadena incompleta primero: el orden del bloque es por venta, no por causa ni por atraso.
        const loteCadena = await crearLote();
        const cadena = await crearVentaConPlanes({ loteId: loteCadena.id, planes: [vigente('700', NOVIEMBRE, { version: 2 })] });
        const sana = await ventaSana();
        const loteDoble = await crearLote();
        const doble = await crearVentaConPlanes({ loteId: loteDoble.id, planes: [vigente('4000'), vigente('5000', NOVIEMBRE)] });
        const loteCuotas = await crearLote();
        const cuotas = await crearVentaConPlanes({ loteId: loteCuotas.id, planes: [vigente('900', OCTUBRE, { total: '1000' })] });

        const r = await getReporteCuotasVencidas({ moneda: 'USD' });
        expect(r).toMatchObject({ saldoVencido: '1049.50', cuotas: 2, ventas: 1 });
        expect(r.tramos).toEqual([
            { tramo: '1-30', cuotas: 1, saldo: '300.00' },
            { tramo: '31-60', cuotas: 1, saldo: '749.50' },
            { tramo: '+60', cuotas: 0, saldo: '0.00' },
        ]);
        expect(r.filas.map((f) => f.cuotaId)).toEqual(sana.cuotaIds[0]);

        const { fraccion } = await prisma.lote.findUniqueOrThrow({ where: { id: loteCadena.id }, include: { fraccion: true } });
        expect(r.ventasEnRevision[0]).toEqual({
            ventaId: cadena.venta.id, ventaNumero: cadena.venta.numero, loteId: loteCadena.id, loteNumero: loteCadena.numero,
            fraccion: fraccion.numero, causa: 'CADENA_FINANCIACION_INCOMPLETA', enlace: `/ventas/${cadena.venta.id}/pagos`,
        });
        expect(r.ventasEnRevision.map((v) => [v.ventaId, v.causa])).toEqual([
            [cadena.venta.id, 'CADENA_FINANCIACION_INCOMPLETA'],
            [doble.venta.id, 'MULTIPLES_PLANES_VIGENTES'],
            [cuotas.venta.id, 'CUOTAS_NO_COINCIDEN_CON_PLAN'],
        ]);
        await coincideConPagos([cadena, sana, doble, cuotas].map((v) => v.venta.id), r.ventasEnRevision);
    });

    test('dos planes vigentes en monedas distintas: en revisión en ARS y en USD, sin sumar en ninguno', async () => {
        const { venta } = await crearVentaConPlanes({
            loteId: (await crearLote()).id,
            planes: [vigente('4000'), vigente('6000000', OCTUBRE, { moneda: 'ARS' })],
        });
        for (const moneda of ['ARS', 'USD'] as const) {
            const r = await getReporteCuotasVencidas({ moneda });
            expect(r).toMatchObject({ saldoVencido: '0.00', cuotas: 0, ventas: 0, filas: [] });
            expect(r.ventasEnRevision.map((v) => [v.ventaId, v.causa])).toEqual([[venta.id, 'MULTIPLES_PLANES_VIGENTES']]);
            await coincideConPagos([venta.id], r.ventasEnRevision);
        }
    });

    test('sin cuotas vencidas, cancelada, eliminada o de otra fracción: no se lista', async () => {
        const dosVigentes = [vigente('4000'), vigente('5000')];
        await crearVentaConPlanes({ loteId: (await crearLote()).id, planes: [vigente('4000', FUTURA), vigente('5000', FUTURA)] });
        await crearVentaConPlanes({ loteId: (await crearLote()).id, estado: 'CANCELADA', planes: dosVigentes });
        await crearVentaConPlanes({ loteId: (await crearLote()).id, estadoOperativo: 'ELIMINADO', planes: dosVigentes });
        expect((await getReporteCuotasVencidas({ moneda: 'USD' })).ventasEnRevision).toEqual([]);

        const lote = await crearLote();
        const { venta } = await crearVentaConPlanes({ loteId: lote.id, planes: dosVigentes });
        const otra = await crearLote();
        const enRevision = async (fraccion: number) =>
            (await getReporteCuotasVencidas({ moneda: 'USD', fraccion })).ventasEnRevision.map((v) => v.ventaId);
        expect(await enRevision(otra.fraccionId)).toEqual([]);
        expect(await enRevision(lote.fraccionId)).toEqual([venta.id]);
    });

    // ---- Ventas sanas armadas con los services ----
    const ADMIN = { role: 'ADMINISTRADOR' };
    const GESTOR = { role: 'GESTOR', email: 'gestor@federala.test' };

    /** Venta de USD 10.000, con reserva y seña si se indica, por los services. */
    async function ventaPorService(sena?: { sena: number; monedaSena: 'ARS' | 'USD' }) {
        const lote = await crearLote();
        await prisma.lote.update({ where: { id: lote.id }, data: { precio: '10000' } });
        const cliente = await crearPersona();
        const numero = ++numeroVenta;
        if (sena) {
            await createReserva({
                fechaReserva: new Date().toISOString(), loteId: lote.id, clienteId: cliente.id, numero: `INT-CR-${numero}`,
                fechaFinReserva: FUTURA, ofertaInicial: 10000, moneda: 'USD', ...sena,
            } as any, ADMIN);
        }
        const venta = await createVenta({
            loteId: lote.id, compradorId: cliente.id, numero: `INT-CV-${numero}`, fechaVenta: new Date().toISOString(),
            monto: 10000, moneda: 'USD', tipoPago: 'CUOTAS',
        } as any);
        return venta.id;
    }
    const cronograma = (cuotas: [number, string][]) => ({
        nombre: 'Plan', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: cuotas.length, fechaInicio: '2026-09-01T12:00:00Z',
        cuotas: cuotas.map(([montoOriginal, fechaVencimiento], i) => ({ numeroCuota: i + 1, tipoCuota: 'CUOTA', montoOriginal, fechaVencimiento })),
    });
    const crearPlan = async (ventaId: number, cuotas: [number, string][]) => (await createPlanPagoInicial(ventaId, {
        ...cronograma(cuotas), moneda: 'USD', montoTotalPlanificado: cuotas.reduce((a, [m]) => a + m, 0),
    } as any, GESTOR))!;
    const pagar = (ventaId: number, cuotaId: number, monto: number) =>
        registrarPagoEnVenta(ventaId, { cuotaId, fechaPago: new Date().toISOString(), monto, medioPago: 'EFECTIVO' });
    const reemplazar = (ventaId: number, planVigenteEsperadoId: number, cuotas: [number, string][]) => reemplazarPlanPagoVigente(ventaId, {
        ...cronograma(cuotas), planVigenteEsperadoId, origen: 'REFINANCIACION', motivo: 'Refinanciación (prueba)',
    } as any, GESTOR);

    test('ventas sanas con reemplazo, recargos, pago parcial, corrección de monto o seña en otra moneda: siguen sumando', async () => {
        // Reemplazo: 10.000 + 500 de recargo − 1.000 pagados = 9.500. Cuota vencida de la v2: 1.500 + 100 − 200 = 1.400.
        const reemplazada = await ventaPorService();
        const v1 = await crearPlan(reemplazada, [[5000, OCTUBRE], [5000, FUTURA]]);
        await pagar(reemplazada, v1.cuotas[0].id, 1000);
        await aplicarRecargoManualEnVenta(reemplazada, { cuotaId: v1.cuotas[0].id, montoRecargo: 500 });
        await reemplazar(reemplazada, v1.id, [[1500, NOVIEMBRE], [8000, FUTURA]]);
        const [cuotaV2] = await prisma.cuotaPlanPago.findMany({
            where: { planPago: { ventaId: reemplazada, esVigente: true } }, orderBy: { numeroCuota: 'asc' },
        });
        await pagar(reemplazada, cuotaV2.id, 200);
        await aplicarRecargoManualEnVenta(reemplazada, { cuotaId: cuotaV2.id, montoRecargo: 100 });

        // Corrección de monto a 11.000 con seña de 1.000: el plan nuevo es de 10.000, con 6.000 vencidos.
        const corregida = await ventaPorService({ sena: 1000, monedaSena: 'USD' });
        const original = await crearPlan(corregida, [[9000, OCTUBRE]]);
        await corregirMontoVenta(corregida, {
            ...cronograma([[6000, OCTUBRE], [4000, FUTURA]]), montoEsperado: 10000, montoNuevo: 11000,
            planVigenteEsperadoId: original.id, motivo: 'Monto mal cargado',
        } as any, GESTOR);

        // Seña en ARS: el plan lo carga el operador y no se compara con el monto.
        const senaArs = await ventaPorService({ sena: 1500000, monedaSena: 'ARS' });
        await crearPlan(senaArs, [[4300, OCTUBRE], [4300, FUTURA]]);

        const r = await getReporteCuotasVencidas({ moneda: 'USD' });
        expect(r).toMatchObject({ saldoVencido: '11700.00', cuotas: 3, ventas: 3, ventasEnRevision: [] });
        expect(Object.fromEntries(r.filas.map((f) => [f.ventaId, f.saldoPendiente]))).toEqual({
            [reemplazada]: '1400.00', [corregida]: '6000.00', [senaArs]: '4300.00',
        });
        await coincideConPagos([reemplazada, corregida, senaArs], r.ventasEnRevision);
    });

    test('una corrección de monto que confirma entre las cuotas y la evaluación no pone en revisión una venta sana', async () => {
        const ventaId = await ventaPorService();
        const plan = await crearPlan(ventaId, [[4000, OCTUBRE], [6000, FUTURA]]);
        const antes = await getReporteCuotasVencidas({ moneda: 'USD' });
        expect(antes).toMatchObject({ saldoVencido: '4000.00', ventasEnRevision: [] });

        // Detenida después de leer las cuotas, con el monto anterior de la venta; la corrección confirma y la
        // lectura sigue con los planes. Con lecturas sueltas, el monto viejo no encajaría con los planes nuevos.
        const pausa = pausarDespuesDe({ modelo: 'cuotaPlanPago', metodos: ['findMany'], coincide: (a) => a?.where?.fechaVencimiento?.lt });
        const lectura = getReporteCuotasVencidas({ moneda: 'USD' });
        await pausa.pausada;
        await corregirMontoVenta(ventaId, {
            ...cronograma([[5000, OCTUBRE], [6000, FUTURA]]), montoEsperado: 10000, montoNuevo: 11000,
            planVigenteEsperadoId: plan.id, motivo: 'Monto mal cargado',
        } as any, GESTOR);
        pausa.continuar();

        expect(await lectura).toEqual(antes);
        expect(await getReporteCuotasVencidas({ moneda: 'USD' })).toMatchObject({ saldoVencido: '5000.00', ventasEnRevision: [] });
    });
});
