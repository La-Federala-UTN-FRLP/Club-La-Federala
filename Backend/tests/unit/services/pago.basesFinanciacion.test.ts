// #436: la evaluación por lote de M3 (evaluarBasesFinanciacion) y la función pura (decidirBaseFinanciacion)
// dan lo mismo que evaluarBaseFinanciacion en las siete causas y en los casos coherentes, con una cantidad
// fija de consultas. La base en memoria responde las dos formas de consulta: una venta o varias.
import { Prisma } from '../../../src/generated/prisma';
import {
    decidirBaseFinanciacion, evaluarBaseFinanciacion, evaluarBasesFinanciacion, type CausaRevisionFinanciacion,
} from '../../../src/services/pago.shared';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
type Moneda = 'ARS' | 'USD';

interface PlanCaso {
    version: number;
    total: number;
    vigente?: boolean;
    moneda?: Moneda;
    origen?: 'CORRECCION_MONTO';
    /** Σ capital de las cuotas (por defecto, el total). */
    capital?: number;
    recargos?: number;
    pagado?: number;
}
interface Caso {
    nombre: string;
    causa: CausaRevisionFinanciacion | null;
    monto: number;
    moneda?: Moneda;
    sena?: { importe: number; moneda: Moneda };
    planes: PlanCaso[];
    correcciones?: { anterior: number; nuevo: number; version: number; sena?: number }[];
}

const CASOS: Caso[] = [
    { nombre: 'sin planes', causa: null, monto: 1000, planes: [] },
    { nombre: 'plan inicial', causa: null, monto: 1000, planes: [{ version: 1, total: 1000, vigente: true }] },
    { nombre: 'con seña', causa: null, monto: 1000, sena: { importe: 100, moneda: 'USD' }, planes: [{ version: 1, total: 900, vigente: true }] },
    { nombre: 'con seña en otra moneda', causa: null, monto: 1000, sena: { importe: 90000, moneda: 'ARS' }, planes: [{ version: 1, total: 940, vigente: true }] },
    { nombre: 'plan en otra moneda', causa: null, monto: 1000, planes: [{ version: 1, total: 1500000, moneda: 'ARS', vigente: true }] },
    {
        nombre: 'reemplazo con pagos y recargo', causa: null, monto: 1000,
        planes: [{ version: 1, total: 1000, recargos: 50, pagado: 300 }, { version: 2, total: 750, vigente: true, pagado: 10 }],
    },
    {
        nombre: 'corrección de monto', causa: null, monto: 1200, sena: { importe: 100, moneda: 'USD' },
        planes: [{ version: 1, total: 900 }, { version: 2, total: 1100, vigente: true, origen: 'CORRECCION_MONTO' }],
        correcciones: [{ anterior: 1000, nuevo: 1200, version: 2, sena: 100 }],
    },
    {
        nombre: 'dos vigentes', causa: 'MULTIPLES_PLANES_VIGENTES', monto: 1000,
        planes: [{ version: 1, total: 1000, vigente: true }, { version: 2, total: 1000, vigente: true }],
    },
    { nombre: 'sin versión 1', causa: 'CADENA_FINANCIACION_INCOMPLETA', monto: 1000, planes: [{ version: 2, total: 1000, vigente: true }] },
    { nombre: 'inicial distinto del monto', causa: 'PLAN_INICIAL_NO_COINCIDE', monto: 1000, planes: [{ version: 1, total: 999.99, vigente: true }] },
    {
        nombre: 'corrección que no encadena', causa: 'CORRECCION_MONTO_INCONSISTENTE', monto: 1300,
        planes: [{ version: 1, total: 1000 }, { version: 2, total: 1200, vigente: true, origen: 'CORRECCION_MONTO' }],
        correcciones: [{ anterior: 1000, nuevo: 1200, version: 2 }],
    },
    {
        nombre: 'reemplazo por otro importe', causa: 'REEMPLAZO_NO_CONSERVA_SALDO', monto: 1000,
        planes: [{ version: 1, total: 1000, pagado: 300 }, { version: 2, total: 1000, vigente: true }],
    },
    { nombre: 'cuotas que no suman', causa: 'CUOTAS_NO_COINCIDEN_CON_PLAN', monto: 1000, planes: [{ version: 1, total: 1000, capital: 990, vigente: true }] },
    {
        nombre: 'monedas distintas', causa: 'MONEDA_PLANES_DISTINTAS', monto: 1000,
        planes: [{ version: 1, total: 1000 }, { version: 2, total: 1000, moneda: 'ARS', vigente: true }],
    },
];

const ventas = CASOS.map((c, i) => ({ id: i + 1, monto: D(c.monto), moneda: c.moneda ?? ('USD' as Moneda), caso: c }));

function crearDb() {
    const planes = ventas.flatMap((v) => v.caso.planes.map((p) => ({
        id: v.id * 10 + p.version, ventaId: v.id, version: p.version, montoTotalPlanificado: D(p.total), montoAnticipo: D(0),
        tipoFinanciacion: 'CUOTAS_FIJAS', moneda: p.moneda ?? 'USD', origen: p.origen ?? null, esVigente: p.vigente ?? false, caso: p,
    })));
    const elegidas = (filtro: number | { in: number[] }) => (id: number) => (typeof filtro === 'number' ? id === filtro : filtro.in.includes(id));
    const consultas = {
        planes: jest.fn(async ({ where }: any) => planes.filter((p) => elegidas(where.ventaId)(p.ventaId))),
        correcciones: jest.fn(async ({ where }: any) => ventas.filter((v) => elegidas(where.ventaId)(v.id)).flatMap((v) =>
            (v.caso.correcciones ?? []).map((c) => ({
                ventaId: v.id, montoAnterior: D(c.anterior), montoNuevo: D(c.nuevo), senaConsiderada: D(c.sena ?? 0), moneda: 'USD',
                versionAnterior: c.version - 1, versionNueva: c.version,
            })))),
        reservas: jest.fn(async ({ where }: any) => ventas.filter((v) => v.caso.sena && elegidas(where.ventaId)(v.id))
            .map((v) => ({ ventaId: v.id, sena: D(v.caso.sena!.importe), monedaSena: v.caso.sena!.moneda }))),
        cuotas: jest.fn(async ({ where }: any) => planes.filter((p) => elegidas(where.planPago.ventaId)(p.ventaId)).map((p) => {
            const capital = p.caso.capital ?? p.caso.total;
            return { planPagoId: p.id, _sum: { montoOriginal: D(capital), montoTotalExigible: D(capital + (p.caso.recargos ?? 0)) } };
        })),
        pagos: jest.fn(async ({ where }: any) => planes.filter((p) => p.caso.pagado && elegidas(where.ventaId)(p.ventaId))
            .map((p) => ({ ventaId: p.ventaId, planPagoId: p.id, _sum: { monto: D(p.caso.pagado!) } }))),
    };
    const db = {
        planPago: { findMany: consultas.planes },
        correccionMontoVenta: { findMany: consultas.correcciones },
        reserva: { findUnique: async (args: any) => (await consultas.reservas(args))[0] ?? null, findMany: consultas.reservas },
        cuotaPlanPago: { groupBy: consultas.cuotas },
        pagoRegistrado: { groupBy: consultas.pagos },
    } as unknown as Prisma.TransactionClient;
    return { db, totalConsultas: () => Object.values(consultas).reduce((n, c) => n + c.mock.calls.length, 0) };
}

describe('evaluación de la financiación de varias ventas', () => {
    test('los casos cubren las siete causas', () => {
        expect(new Set(CASOS.map((c) => c.causa).filter(Boolean)).size).toBe(7);
    });

    test.each(ventas.map((v) => [v.caso.nombre, v] as const))('%s: individual, por lote y función pura coinciden', async (_nombre, v) => {
        const { db } = crearDb();
        const individual = await evaluarBaseFinanciacion(db, v.id, v.monto, v.moneda);
        expect(individual).toMatchObject({ causa: v.caso.causa, coherente: v.caso.causa === null });

        // Junto a todas las demás: los datos de una venta no se mezclan con los de otra.
        expect((await evaluarBasesFinanciacion(db, ventas)).get(v.id)).toEqual(individual);

        const filtro = { where: { ventaId: v.id, planPago: { ventaId: v.id } } } as any;
        const [planes, correcciones, reserva, exigiblePorPlan, pagosPorPlan] = await Promise.all([
            db.planPago.findMany(filtro), db.correccionMontoVenta.findMany(filtro), db.reserva.findUnique(filtro),
            (db.cuotaPlanPago.groupBy as any)(filtro), (db.pagoRegistrado.groupBy as any)(filtro),
        ]);
        expect(decidirBaseFinanciacion({
            montoVenta: v.monto, monedaVenta: v.moneda, planes, correcciones, reserva, exigiblePorPlan, pagosPorPlan,
        })).toEqual(individual);
    });

    test('la cantidad de consultas no depende de la cantidad de ventas', async () => {
        const una = crearDb();
        await evaluarBasesFinanciacion(una.db, ventas.slice(0, 1));
        const todas = crearDb();
        expect((await evaluarBasesFinanciacion(todas.db, ventas)).size).toBe(ventas.length);
        expect([una.totalConsultas(), todas.totalConsultas()]).toEqual([5, 5]);
    });

    test('con la lista vacía no consulta', async () => {
        const { db, totalConsultas } = crearDb();
        expect(await evaluarBasesFinanciacion(db, [])).toEqual(new Map());
        expect(totalConsultas()).toBe(0);
    });
});
