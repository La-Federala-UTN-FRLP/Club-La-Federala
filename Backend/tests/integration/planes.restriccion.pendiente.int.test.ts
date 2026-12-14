// Restricción candidata "un plan de pagos vigente por venta" (#399). NO está activa: el SQL vive en
// migraciones-pendientes/ y se aplica acá solo sobre la base descartable para demostrar qué protege,
// cómo se detectan datos incompatibles y que los services siguen funcionando con el índice creado.
// Cada test borra el índice al terminar.
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { createVenta } from '../../src/services/venta.service';
import { createPlanPagoInicial, reemplazarPlanPagoVigente, registrarPagoEnVenta } from '../../src/services/pago.service';
import { crearLote, crearPersona, esperarBloqueados, prisma, resetDb, resultado, retenerLock } from './support/db';

const DIR = join(__dirname, '../../migraciones-pendientes/20261210130000_plan_vigente_unico_por_venta');
const SQL = readFileSync(join(DIR, 'migration.sql'), 'utf-8');
const INDICE = 'PlanPago_ventaId_vigente_key';

/** Consulta de detección (solo lectura): ventas con más de un plan vigente. */
const detectarDuplicados = () => prisma.$queryRaw<Array<{ ventaId: number; vigentes: bigint }>>`
    SELECT "ventaId", count(*) AS vigentes FROM "public"."PlanPago"
    WHERE "esVigente" = true GROUP BY "ventaId" HAVING count(*) > 1`;

async function aplicarMigracionCandidata() {
    // El DO $$ … $$ y el CREATE UNIQUE INDEX van por separado (Prisma no ejecuta varias sentencias juntas).
    const corte = SQL.search(/^CREATE UNIQUE INDEX/m);
    await prisma.$executeRawUnsafe(SQL.slice(0, corte));
    await prisma.$executeRawUnsafe(SQL.slice(corte));
}

let n = 0;
async function ventaSinPlan() {
    const lote = await crearLote();
    const comprador = await crearPersona();
    const venta = await createVenta({ moneda: 'ARS',
        loteId: lote.id, compradorId: comprador.id, numero: `VR-${++n}`, fechaVenta: new Date().toISOString(),
        monto: 1000, tipoPago: 'CUOTAS',
    } as any);
    return venta.id;
}

const PLAN_INICIAL = () => ({
    nombre: 'Plan', tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'ARS', cantidadCuotas: 1, montoTotalPlanificado: 1000,
    fechaInicio: new Date().toISOString(),
    cuotas: [{ numeroCuota: 1, tipoCuota: 'CUOTA', fechaVencimiento: new Date(Date.now() + 864e5).toISOString(), montoOriginal: 1000 }],
});

async function ventaConPlan() {
    const ventaId = await ventaSinPlan();
    const venta = { id: ventaId };
    const plan = await createPlanPagoInicial(venta.id, {
        nombre: 'Plan', tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'ARS', cantidadCuotas: 1, montoTotalPlanificado: 1000,
        fechaInicio: new Date().toISOString(),
        cuotas: [{ numeroCuota: 1, tipoCuota: 'CUOTA', fechaVencimiento: new Date(Date.now() + 864e5).toISOString(), montoOriginal: 1000 }],
    });
    return { ventaId: venta.id, plan: plan! };
}

/** Plan insertado directamente (sin pasar por el service ni por el lock), como una carga manual. */
const insertarPlanDirecto = (ventaId: number, version: number, esVigente: boolean) =>
    prisma.planPago.create({
        data: {
            ventaId, nombre: `Directo v${version}`, estadoPlan: esVigente ? 'VIGENTE' : 'REEMPLAZADO', tipoFinanciacion: 'CONTADO',
            moneda: 'ARS', cantidadCuotas: 1, montoTotalPlanificado: 1000, montoFinanciado: 1000, fechaInicio: new Date(), version, esVigente,
            ...(version > 1 ? { origen: 'REFINANCIACION' as const, motivo: 'Carga directa (prueba)' } : {}),
        },
    });

beforeEach(async () => {
    await resetDb();
});

afterEach(async () => {
    await prisma.$executeRawUnsafe(`DROP INDEX IF EXISTS "public"."${INDICE}"`);
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('restricción candidata: un plan vigente por venta (#399)', () => {
    test('no está activa en la cadena de migraciones de Prisma', () => {
        const migraciones = join(__dirname, '../../prisma/migrations');
        const activas = readdirSync(migraciones, { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => readFileSync(join(migraciones, d.name, 'migration.sql'), 'utf-8'))
            .join('\n');
        expect(activas).not.toContain(INDICE);
    });

    test('sin el índice, una escritura que no pasa por los services puede dejar dos planes vigentes', async () => {
        const { ventaId } = await ventaConPlan();

        await insertarPlanDirecto(ventaId, 2, true);

        expect(await detectarDuplicados()).toEqual([{ ventaId, vigentes: 2n }]);
    });

    test('con el índice, el segundo plan vigente se rechaza y el historial de reemplazados se admite', async () => {
        const { ventaId } = await ventaConPlan();
        await aplicarMigracionCandidata();

        await insertarPlanDirecto(ventaId, 2, false);
        await insertarPlanDirecto(ventaId, 3, false);
        const duplicado = await resultado(insertarPlanDirecto(ventaId, 4, true));

        expect(duplicado).toMatchObject({ ok: false, error: { code: 'P2002' } });
        expect(await prisma.planPago.count({ where: { ventaId, esVigente: true } })).toBe(1);
    });

    test('con datos incompatibles la migración falla sin modificar datos ni crear el índice', async () => {
        const { ventaId } = await ventaConPlan();
        await insertarPlanDirecto(ventaId, 2, true);
        const antes = await prisma.planPago.findMany({ orderBy: { id: 'asc' } });

        await expect(aplicarMigracionCandidata()).rejects.toThrow(/mas de un plan de pagos vigente/);

        expect(await prisma.planPago.findMany({ orderBy: { id: 'asc' } })).toEqual(antes);
        const indices = await prisma.$queryRaw<unknown[]>`SELECT 1 FROM pg_indexes WHERE indexname = ${INDICE}`;
        expect(indices).toHaveLength(0);
    });

    test('con el índice, alta, corrección sin pagos, pago y reemplazo siguen funcionando (el plan anterior se cierra antes de crear el nuevo)', async () => {
        await aplicarMigracionCandidata();
        const { ventaId, plan } = await ventaConPlan();
        const reemplazo = (planVigenteEsperadoId: number, montos: number[], origen = 'REFINANCIACION') => reemplazarPlanPagoVigente(ventaId, {
            nombre: 'Nuevo plan', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: montos.length, fechaInicio: new Date().toISOString(),
            cuotas: montos.map((montoOriginal, i) => ({
                numeroCuota: i + 1, tipoCuota: 'CUOTA', fechaVencimiento: new Date(Date.now() + (i + 1) * 864e5).toISOString(), montoOriginal,
            })),
            planVigenteEsperadoId, origen, motivo: 'Prueba con el índice aplicado',
        } as any);

        // R-14 (AI-063): corrección de un plan sin pagos.
        const corregido = await reemplazo(plan.id, [500, 500], 'CORRECCION');
        expect(corregido.versionNueva).toBe(2);
        await registrarPagoEnVenta(ventaId, { cuotaId: corregido.cuotas[0].id, fechaPago: new Date().toISOString(), monto: 400, medioPago: 'EFECTIVO' });

        const r = await reemplazo(corregido.planNuevo.id, [600]);

        expect(r.versionNueva).toBe(3);
        expect(await detectarDuplicados()).toEqual([]);
        expect(await prisma.planPago.count({ where: { ventaId, esVigente: true } })).toBe(1);
    });

    // Una carga directa (sin el lock de la venta) inserta un plan vigente sin confirmar; el alta del
    // service no lo ve, choca con el índice al insertar y la base la rechaza. El service responde 409
    // claro y no deja el plan ni sus cuotas a medias.
    test('con el índice, una violación de unicidad se informa como conflicto claro y sin escrituras parciales', async () => {
        await aplicarMigracionCandidata();
        const ventaId = await ventaSinPlan();

        const carga = retenerLock((tx) => tx.planPago.create({
            data: {
                ventaId, nombre: 'Carga directa', estadoPlan: 'VIGENTE', tipoFinanciacion: 'CONTADO', moneda: 'ARS', cantidadCuotas: 1,
                montoTotalPlanificado: 1000, montoFinanciado: 1000, fechaInicio: new Date(), version: 5, esVigente: true,
                origen: 'REFINANCIACION', motivo: 'Carga directa (prueba)',
            },
        }));
        await carga.tomado;
        const alta = resultado(createPlanPagoInicial(ventaId, PLAN_INICIAL()));
        await esperarBloqueados(1);
        carga.liberar();
        await carga.terminado;

        expect(await alta).toMatchObject({ ok: false, error: { statusCode: 409, message: 'La venta ya tiene un plan de pago vigente' } });
        const planes = await prisma.planPago.findMany({ where: { ventaId }, include: { cuotas: true } });
        expect(planes.map((p) => [p.nombre, p.cuotas.length])).toEqual([['Carga directa', 0]]);
    });
});
