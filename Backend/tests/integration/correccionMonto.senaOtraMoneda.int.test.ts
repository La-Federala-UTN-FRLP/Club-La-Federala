// Corrección de monto con la seña en otra moneda (AI-080, opción C aprobada en la revisión del PR #459).
// PostgreSQL y services reales, sin conversiones:
// - con la seña en la moneda de la venta (o sin seña) el importe del plan nuevo sigue siendo monto − seña;
// - con la seña en otra moneda, el operador indica el importe (positivo, no mayor que el monto nuevo);
// - la seña nunca se resta ni se suma a lo pagado, así que no hay descuentos duplicados;
// - con pagos, recargos o boleto/escritura registrados no hay corrección de monto (AI-063): nada se modifica;
// - la cadena de versiones sigue siendo verificable y un error a mitad de la transacción no deja rastros.
//
// La falla simulada reemplaza, solo cuando se arma, el `create` del registro de la corrección dentro de
// la transacción: es la última escritura, después de actualizar el monto y de crear el plan nuevo.
const mockFalla = { activa: false };
jest.mock('../../src/config/prisma', () => {
    const real = jest.requireActual('../../src/config/prisma').default;
    const conFalla = (tx: any) => new Proxy(tx, {
        get(target, prop) {
            if (prop === 'correccionMontoVenta' && mockFalla.activa) {
                return { ...target.correccionMontoVenta, create: () => Promise.reject(new Error('falla simulada al registrar la corrección')) };
            }
            const valor = target[prop];
            return typeof valor === 'function' ? valor.bind(target) : valor;
        },
    });
    return {
        __esModule: true,
        default: new Proxy(real, {
            get(target, prop) {
                if (prop === '$transaction') {
                    return (arg: any, opciones?: any) => (typeof arg === 'function'
                        ? target.$transaction((tx: any) => arg(conFalla(tx)), opciones)
                        : target.$transaction(arg, opciones));
                }
                const valor = target[prop];
                return typeof valor === 'function' ? valor.bind(target) : valor;
            },
        }),
    };
});

import { createVenta } from '../../src/services/venta.service';
import { createReserva } from '../../src/services/reserva.service';
import { aplicarRecargoManualEnVenta, createPlanPagoInicial, getPagosContextByVentaId, registrarPagoEnVenta } from '../../src/services/pago.service';
import { evaluarBaseFinanciacion } from '../../src/services/pago.shared';
import { reemplazarPlanPagoVigente } from '../../src/services/pagoPlanReemplazo.service';
import {
    corregirMontoVenta, MENSAJE_CORRECCION_MONTO_CON_DOCUMENTO, MENSAJE_CORRECCION_MONTO_CON_PAGOS,
    MENSAJE_CORRECCION_MONTO_CON_RECARGOS, MENSAJE_CORRECCION_MONTO_DESACTUALIZADA,
    MENSAJE_CORRECCION_MONTO_IMPORTE_CALCULADO, MENSAJE_CORRECCION_MONTO_IMPORTE_MAYOR, MENSAJE_CORRECCION_MONTO_IMPORTE_REQUERIDO,
} from '../../src/services/pagoCorreccionMonto.service';
import { crearLote, crearPersona, prisma, resetDb } from './support/db';

type M = 'ARS' | 'USD';
const ADMIN = { role: 'ADMINISTRADOR' } as const;
const GESTOR = { email: 'gestor@example.test', role: 'GESTOR' };
const DIA = 86_400_000;
let n = 0;
const sig = () => ++n;

/** Venta en USD por 10.000 desde una reserva con la seña indicada. */
async function venta(sena: number | null, monedaSena: M = 'USD') {
    const lote = await crearLote();
    const cliente = await crearPersona();
    await createReserva({
        fechaReserva: new Date().toISOString(), loteId: lote.id, clienteId: cliente.id, numero: `CS-${sig()}`,
        fechaFinReserva: new Date(Date.now() + 15 * DIA).toISOString(), ofertaInicial: 10000, moneda: 'USD',
        ...(sena != null ? { sena, monedaSena } : {}),
    } as any, ADMIN);
    const v = await createVenta({
        loteId: lote.id, compradorId: cliente.id, numero: `CV-${sig()}`, fechaVenta: new Date().toISOString(), monto: 10000, tipoPago: 'CUOTAS',
    } as any);
    return v.id as number;
}

const cuotas = (montos: number[]) => montos.map((m, i) => ({
    numeroCuota: i + 1, tipoCuota: 'CUOTA', montoOriginal: m, fechaVencimiento: new Date(Date.now() + (i + 1) * 30 * DIA).toISOString(),
}));
const plan = (montos: number[]) => ({
    nombre: 'Plan', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: montos.length,
    montoTotalPlanificado: montos.reduce((a, b) => a + b, 0), fechaInicio: new Date().toISOString(), cuotas: cuotas(montos),
}) as any;
const vigente = (ventaId: number) => prisma.planPago.findFirstOrThrow({ where: { ventaId, esVigente: true } });
/** Corrección del monto; `importe` es el montoTotalPlanificado que indica el operador (solo opción C). */
async function corregir(ventaId: number, montoEsperado: number, montoNuevo: number, montos: number[], importe?: number) {
    return corregirMontoVenta(ventaId, {
        montoEsperado, montoNuevo, planVigenteEsperadoId: (await vigente(ventaId)).id, motivo: 'Monto mal cargado',
        nombre: 'Plan corregido', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: montos.length, fechaInicio: new Date().toISOString(),
        cuotas: cuotas(montos), ...(importe !== undefined ? { montoTotalPlanificado: importe } : {}),
    } as any, GESTOR);
}
const base = async (ventaId: number) => {
    const v = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
    return evaluarBaseFinanciacion(prisma, ventaId, v.monto, v.moneda);
};
/** Foto de todo lo financiero de la venta, para comprobar que una operación rechazada no escribió nada. */
const foto = async (ventaId: number) => JSON.stringify(await Promise.all([
    prisma.venta.findUniqueOrThrow({ where: { id: ventaId }, select: { monto: true, estadoCobro: true } }),
    prisma.planPago.findMany({ where: { ventaId }, orderBy: { version: 'asc' }, select: { id: true, version: true, esVigente: true, estadoPlan: true, montoTotalPlanificado: true } }),
    prisma.cuotaPlanPago.findMany({ where: { planPago: { ventaId } }, orderBy: { id: 'asc' } }),
    prisma.pagoRegistrado.findMany({ where: { ventaId }, orderBy: { id: 'asc' } }),
    prisma.correccionMontoVenta.findMany({ where: { ventaId } }),
]));
const versiones = async (ventaId: number) => (await prisma.planPago.findMany({ where: { ventaId }, orderBy: { version: 'asc' } }))
    .map((p) => [p.version, p.origen, p.estadoPlan, p.montoTotalPlanificado.toFixed(2)]);

beforeEach(async () => {
    mockFalla.activa = false;
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('seña en la moneda de la venta: sin cambios (monto nuevo − seña)', () => {
    test('el servidor calcula el importe y rechaza que el operador lo indique', async () => {
        const ventaId = await venta(1000, 'USD');
        await createPlanPagoInicial(ventaId, plan([9000]));
        const antes = await foto(ventaId);
        await expect(corregir(ventaId, 10000, 11000, [10000], 10000))
            .rejects.toMatchObject({ statusCode: 400, message: MENSAJE_CORRECCION_MONTO_IMPORTE_CALCULADO });
        expect(await foto(ventaId)).toBe(antes);

        const r = await corregir(ventaId, 10000, 11000, [10000]);
        expect(r.correccion).toMatchObject({ senaConsiderada: 1000, capitalAnterior: 9000, capitalNuevo: 10000 });
        expect(await base(ventaId)).toMatchObject({ coherente: true, senaEnOtraMoneda: false });
    });

    test('sin seña tampoco se indica: el importe es el monto nuevo', async () => {
        const ventaId = await venta(null);
        await createPlanPagoInicial(ventaId, plan([10000]));
        await expect(corregir(ventaId, 10000, 11000, [11000], 11000)).rejects.toMatchObject({ statusCode: 400 });
        expect((await corregir(ventaId, 10000, 11000, [11000])).correccion).toMatchObject({ senaConsiderada: 0, capitalNuevo: 11000 });
    });
});

describe('seña en otra moneda: el operador determina el importe del plan nuevo (opción C)', () => {
    // Ejemplo de la revisión: venta USD 10.000, seña ARS 1.500.000, plan inicial cargado a mano por USD 8.600.
    const ventaConPlanManual = async () => {
        const ventaId = await venta(1500000, 'ARS');
        await createPlanPagoInicial(ventaId, plan([4300, 4300]));
        return ventaId;
    };

    test('monto corregido a USD 11.000: el plan nuevo es por el importe elegido, sin restar ni sumar la seña', async () => {
        const ventaId = await ventaConPlanManual();
        const r = await corregir(ventaId, 10000, 11000, [4800, 4800], 9600);

        expect(r.correccion).toMatchObject({ montoAnterior: 10000, montoNuevo: 11000, senaConsiderada: 0, capitalAnterior: 8600, capitalNuevo: 9600, moneda: 'USD' });
        expect(await versiones(ventaId)).toEqual([[1, 'INICIAL', 'REEMPLAZADO', '8600.00'], [2, 'CORRECCION_MONTO', 'VIGENTE', '9600.00']]);
        const v2 = await vigente(ventaId);
        expect([v2.motivo, v2.createdBy]).toEqual(['Monto mal cargado', GESTOR.email]);
        expect(await base(ventaId)).toMatchObject({ coherente: true, causa: null, senaConsiderada: 0, senaEnOtraMoneda: true });

        // Ningún descuento duplicado: lo pagado no incluye la seña y el saldo es el del plan nuevo.
        const ctx: any = await getPagosContextByVentaId(ventaId);
        expect(ctx.resumen).toMatchObject({ montoTotalPagado: 0, saldoPendienteTotal: 9600 });
        expect(ctx.planificacion).toMatchObject({ saldoAPlanificar: null, montoSenaReserva: 1500000, monedaSenaReserva: 'ARS', requiereRevision: false });
        const sena = ctx.pagos.find((p: any) => p.esPagoPrevioReserva);
        expect([sena.monto, sena.moneda]).toEqual([1500000, 'ARS']);
        expect((await prisma.reserva.findFirstOrThrow({ where: { ventaId } })).sena?.toFixed(2)).toBe('1500000.00');
    });

    test('el importe puede ser igual al monto nuevo (la seña no cubre nada de la venta)', async () => {
        const ventaId = await ventaConPlanManual();
        expect((await corregir(ventaId, 10000, 11000, [11000], 11000)).correccion).toMatchObject({ capitalNuevo: 11000 });
    });

    test.each([
        ['sin importe', undefined, [9600], 400, MENSAJE_CORRECCION_MONTO_IMPORTE_REQUERIDO],
        ['mayor que el monto nuevo', 11000.01, [11000.01], 400, MENSAJE_CORRECCION_MONTO_IMPORTE_MAYOR],
        ['cuotas que no suman el importe', 9600, [4800, 4799.99], 409, undefined],
    ])('importe inválido (%s): se rechaza sin escrituras', async (_caso, importe, montos, statusCode, message) => {
        const ventaId = await ventaConPlanManual();
        const antes = await foto(ventaId);
        await expect(corregir(ventaId, 10000, 11000, montos as number[], importe as number | undefined))
            .rejects.toMatchObject({ statusCode, ...(message ? { message } : {}) });
        expect(await foto(ventaId)).toBe(antes);
    });

    test('varias versiones: reemplazo, dos correcciones y la cadena sigue siendo coherente', async () => {
        const ventaId = await ventaConPlanManual();
        await reemplazarPlanPagoVigente(ventaId, {
            nombre: 'Plan v2', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: 4, fechaInicio: new Date().toISOString(),
            cuotas: cuotas([2150, 2150, 2150, 2150]), planVigenteEsperadoId: (await vigente(ventaId)).id, origen: 'CORRECCION', motivo: 'Cuatro cuotas',
        } as any);
        await corregir(ventaId, 10000, 11000, [9600], 9600);
        await corregir(ventaId, 11000, 10500, [9100], 9100);

        expect(await versiones(ventaId)).toEqual([
            [1, 'INICIAL', 'REEMPLAZADO', '8600.00'], [2, 'CORRECCION', 'REEMPLAZADO', '8600.00'],
            [3, 'CORRECCION_MONTO', 'REEMPLAZADO', '9600.00'], [4, 'CORRECCION_MONTO', 'VIGENTE', '9100.00'],
        ]);
        const registros = await prisma.correccionMontoVenta.findMany({ where: { ventaId }, orderBy: { versionNueva: 'asc' } });
        expect(registros.map((c) => [c.montoAnterior.toNumber(), c.montoNuevo.toNumber(), c.senaConsiderada.toNumber(), c.versionAnterior, c.versionNueva]))
            .toEqual([[10000, 11000, 0, 2, 3], [11000, 10500, 0, 3, 4]]);
        expect(await base(ventaId)).toMatchObject({ coherente: true, causa: null });
    });

    // Regla de la cadena adaptada solo a este escenario: el importe de la versión de una corrección no surge
    // de monto − seña, pero sigue acotado por el monto que registró la corrección.
    test('la cadena detecta una versión de corrección mayor que su monto, o un monto que no encadena', async () => {
        const ventaId = await ventaConPlanManual();
        await corregir(ventaId, 10000, 11000, [9600], 9600);
        const v2 = await vigente(ventaId);

        await prisma.planPago.update({ where: { id: v2.id }, data: { montoTotalPlanificado: 11000.01 } });
        expect((await base(ventaId)).causa).toBe('CORRECCION_MONTO_INCONSISTENTE');
        await prisma.planPago.update({ where: { id: v2.id }, data: { montoTotalPlanificado: 9600 } });
        await prisma.venta.update({ where: { id: ventaId }, data: { monto: 11500 } });
        expect((await base(ventaId)).causa).toBe('CORRECCION_MONTO_INCONSISTENTE');
    });

    test('una referencia desactualizada (plan o monto que ya cambió) responde 409 sin escrituras', async () => {
        const ventaId = await ventaConPlanManual();
        await corregir(ventaId, 10000, 11000, [9600], 9600);
        const antes = await foto(ventaId);
        await expect(corregir(ventaId, 10000, 12000, [9900], 9900))
            .rejects.toMatchObject({ statusCode: 409, message: MENSAJE_CORRECCION_MONTO_DESACTUALIZADA });
        expect(await foto(ventaId)).toBe(antes);
    });

    test('un error a mitad de la transacción revierte el monto, el plan nuevo y el cierre del anterior', async () => {
        const ventaId = await ventaConPlanManual();
        const antes = await foto(ventaId);
        mockFalla.activa = true;
        await expect(corregir(ventaId, 10000, 11000, [9600], 9600)).rejects.toThrow('falla simulada al registrar la corrección');
        mockFalla.activa = false;
        expect(await foto(ventaId)).toBe(antes);
        expect(await base(ventaId)).toMatchObject({ coherente: true });
    });
});

describe('pagos registrados (AI-063): no hay corrección de monto y nada se pierde', () => {
    test.each([
        ['un pago parcial en el plan inicial', false],
        ['un pago parcial y después una refinanciación', true],
    ])('con %s: 409 sin escrituras y los pagos y versiones se conservan', async (_caso, refinanciar) => {
        const ventaId = await venta(1500000, 'ARS');
        await createPlanPagoInicial(ventaId, plan([4300, 4300]));
        const ctx: any = await getPagosContextByVentaId(ventaId);
        await registrarPagoEnVenta(ventaId, { cuotaId: ctx.cuotas[0].id, fechaPago: new Date().toISOString(), monto: 300, medioPago: 'EFECTIVO' });
        if (refinanciar) {
            await reemplazarPlanPagoVigente(ventaId, {
                nombre: 'Refinanciado', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: 1, fechaInicio: new Date().toISOString(),
                cuotas: cuotas([8300]), planVigenteEsperadoId: (await vigente(ventaId)).id, origen: 'REFINANCIACION', motivo: 'Nuevo acuerdo',
            } as any);
        }
        const antes = await foto(ventaId);
        expect(((await getPagosContextByVentaId(ventaId)) as any).planificacion.correccionMonto)
            .toMatchObject({ habilitada: false, motivoNoHabilitada: MENSAJE_CORRECCION_MONTO_CON_PAGOS });

        await expect(corregir(ventaId, 10000, 11000, [8300], 8300))
            .rejects.toMatchObject({ statusCode: 409, message: MENSAJE_CORRECCION_MONTO_CON_PAGOS });
        expect(await foto(ventaId)).toBe(antes);
        const despues: any = await getPagosContextByVentaId(ventaId);
        // El pago cuenta una vez y la seña en ARS no se suma.
        expect(despues.resumen).toMatchObject({ montoTotalPagado: 300, saldoPendienteTotal: 8300 });
    });
});

describe('recargos y documentos (AI-063): tampoco hay corrección con la seña en otra moneda', () => {
    test.each([
        ['un recargo en una cuota', MENSAJE_CORRECCION_MONTO_CON_RECARGOS, async (ventaId: number) => {
            const cuota = (await prisma.cuotaPlanPago.findMany({ where: { planPago: { ventaId } }, orderBy: { numeroCuota: 'asc' } }))[0];
            await prisma.cuotaPlanPago.update({ where: { id: cuota.id }, data: { fechaVencimiento: new Date(Date.now() - 10 * DIA) } });
            await aplicarRecargoManualEnVenta(ventaId, { cuotaId: cuota.id, montoRecargo: 200 });
        }],
        ['el boleto cargado', MENSAJE_CORRECCION_MONTO_CON_DOCUMENTO, async (ventaId: number) => {
            const { loteId } = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId }, select: { loteId: true } });
            await prisma.archivos.create({
                data: { nombreArchivo: 'boleto.pdf', linkArchivo: 'archivos/boleto.pdf', tipo: 'BOLETO', idLoteAsociado: loteId, ventaId },
            });
        }],
    ])('con %s: 409 sin escrituras, aunque el importe indicado sea válido', async (_caso, mensaje, preparar) => {
        const ventaId = await venta(1500000, 'ARS');
        await createPlanPagoInicial(ventaId, plan([4300, 4300]));
        await preparar(ventaId);
        const antes = await foto(ventaId);
        expect(((await getPagosContextByVentaId(ventaId)) as any).planificacion.correccionMonto)
            .toMatchObject({ habilitada: false, motivoNoHabilitada: mensaje });

        await expect(corregir(ventaId, 10000, 11000, [9600], 9600)).rejects.toMatchObject({ statusCode: 409, message: mensaje });
        expect(await foto(ventaId)).toBe(antes);
    });
});
