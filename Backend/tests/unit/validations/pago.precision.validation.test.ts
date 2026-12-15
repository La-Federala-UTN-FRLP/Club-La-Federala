// Importes de pagos, recargos y planes: hasta dos decimales, como Decimal(12,2) (#401, AI-064).
// Antes, la base redondeaba en silencio y la cuota quedaba calculada con el valor sin redondear
// (pago de 0,004 registrado por 0,00; pago de 0,005 registrado por 0,01 sin bajar el saldo).
import {
    aplicarRecargoSchema, corregirMontoVentaSchema, createPlanPagoSchema, reemplazarPlanPagoSchema, registrarPagoSchema,
} from '../../../src/validations/pago.validation';

const DOS_DECIMALES = 'El monto admite hasta dos decimales';
const mensajes = (r: { success: boolean; error?: { issues: { message: string; path: PropertyKey[] }[] } }) =>
    r.success ? [] : r.error!.issues.map((i) => `${i.path.join('.')}: ${i.message}`);

const pago = { cuotaId: 1, fechaPago: '2030-01-01T00:00:00.000Z', medioPago: 'EFECTIVO' };
const cuotas = (...montos: number[]) => ({
    cantidadCuotas: montos.length,
    fechaInicio: '2030-01-01T00:00:00.000Z',
    cuotas: montos.map((montoOriginal, i) => ({ numeroCuota: i + 1, tipoCuota: 'CUOTA', fechaVencimiento: '2030-02-01T00:00:00.000Z', montoOriginal })),
});
const plan = (total: number, ...montos: number[]) => ({ nombre: 'Plan', tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'ARS', montoTotalPlanificado: total, ...cuotas(...montos) });

describe('pago y recargo', () => {
    test.each([0.004, 0.005, 9999.995, 100.001])('rechaza un pago de %p', (monto) => {
        expect(mensajes(registrarPagoSchema.safeParse({ ...pago, monto }))).toEqual([`monto: ${DOS_DECIMALES}`]);
    });

    test.each([0.01, 9999.99, 10000, 33333.31, 9_999_999_999.99, 0.1 + 0.2])('acepta un pago de %p', (monto) => {
        expect(registrarPagoSchema.safeParse({ ...pago, monto }).success).toBe(true);
    });

    test('rechaza un recargo de 0,005 y acepta uno de 57,15', () => {
        expect(mensajes(aplicarRecargoSchema.safeParse({ cuotaId: 1, montoRecargo: 0.005 }))).toEqual([`montoRecargo: ${DOS_DECIMALES}`]);
        expect(aplicarRecargoSchema.safeParse({ cuotaId: 1, montoRecargo: 57.15 }).success).toBe(true);
    });
});

describe('plan: total, anticipo y cuotas', () => {
    test('rechaza cuotas con más de dos decimales aunque sumen el total', () => {
        const r = createPlanPagoSchema.safeParse(plan(100000, 33333.333, 33333.333, 33333.334));
        expect(mensajes(r)).toEqual(expect.arrayContaining([`cuotas.0.montoOriginal: ${DOS_DECIMALES}`, `cuotas.2.montoOriginal: ${DOS_DECIMALES}`]));
    });

    test('rechaza total y anticipo con más de dos decimales', () => {
        expect(mensajes(createPlanPagoSchema.safeParse(plan(100.005, 100)))).toContain(`montoTotalPlanificado: ${DOS_DECIMALES}`);
        const anticipo = createPlanPagoSchema.safeParse({ ...plan(1000, 1000), tipoFinanciacion: 'PERSONALIZADO', montoAnticipo: 0.001 });
        expect(mensajes(anticipo)).toContain(`montoAnticipo: ${DOS_DECIMALES}`);
    });

    // G1 (AI-064): mismos casos que frontend/src/lib/validations/planPagoCreate.schema.test.js.
    test.each([
        [1000, [999.99], false],
        [1000, [1000], true],
        [1000, [1000.01], false],
        [5, [4.99], false],
        [5, [5.01], false],
        [33.33, [33.34], false],
        [10000, [5000, 4999.99], false],
        [100000, [50000, 50000.01], false],
        [100000, [33333.33, 33333.33, 33333.34], true],
        [1000, [142.86, 142.86, 142.86, 142.86, 142.86, 142.86, 142.84], true],
    ])('capital %p con cuotas %p: válido = %p (sin tolerancia, a cualquier magnitud)', (total, montos, valido) => {
        expect(createPlanPagoSchema.safeParse(plan(total, ...montos)).success).toBe(valido);
    });

    test('el mensaje informa la diferencia', () => {
        expect(mensajes(createPlanPagoSchema.safeParse(plan(1000, 1000.01)))).toEqual([
            'cuotas: La suma de las cuotas (1000.01) no coincide con el monto esperado (1000.00): sobran 0.01',
        ]);
        expect(mensajes(createPlanPagoSchema.safeParse(plan(1000, 999.99)))).toEqual([
            'cuotas: La suma de las cuotas (999.99) no coincide con el monto esperado (1000.00): faltan 0.01',
        ]);
    });

    test('acepta el cronograma de 100.000 en 3 cuotas que arma el frontend', () => {
        expect(createPlanPagoSchema.safeParse(plan(100000, 33333.33, 33333.33, 33333.34)).success).toBe(true);
    });

    test('el reemplazo y la corrección de monto aplican la misma regla a sus cuotas', () => {
        const base = { nombre: 'Plan', tipoFinanciacion: 'CUOTAS_FIJAS', ...cuotas(500.005) };
        expect(mensajes(reemplazarPlanPagoSchema.safeParse({ ...base, planVigenteEsperadoId: 1, origen: 'REFINANCIACION', motivo: 'x' })))
            .toEqual([`cuotas.0.montoOriginal: ${DOS_DECIMALES}`]);
        const correccion = corregirMontoVentaSchema.safeParse({ ...base, montoEsperado: 1000, montoNuevo: 1000.001, planVigenteEsperadoId: 1, motivo: 'x' });
        expect(mensajes(correccion)).toEqual(expect.arrayContaining([`cuotas.0.montoOriginal: ${DOS_DECIMALES}`, `montoNuevo: ${DOS_DECIMALES}`]));
    });
});
