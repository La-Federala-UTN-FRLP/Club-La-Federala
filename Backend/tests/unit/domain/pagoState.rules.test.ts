import {
    calcularMontoFinanciado,
    calcularMontoTotalExigible,
    calcularSaldoPendiente,
    determinarEstadoCobro,
    determinarEstadoCuota,
    estaCuotaVencida,
    igualesImportes,
    montoEsperadoCuotas,
    obtenerPrimeraCuotaPendiente,
    sumarImportes,
} from '../../../src/domain/pagoState/pagoState.rules';
import type { CuotaParaEvaluacion } from '../../../src/domain/pagoState/pagoState.types';
import { EstadoCobro, EstadoCuota } from '../../../src/generated/prisma';

/** Fecha civil local a mediodía: evita corrimientos de día por UTC/DST. */
function diaLocal(anio: number, mes: number, dia: number, hora = 12): Date {
    return new Date(anio, mes - 1, dia, hora, 0, 0, 0);
}

function cuota(
    numeroCuota: number,
    saldoPendiente: number,
    fechaVencimiento = diaLocal(2026, 3, 10),
): CuotaParaEvaluacion {
    return { numeroCuota, saldoPendiente, fechaVencimiento };
}

describe('calcularMontoFinanciado', () => {
    test('resta el anticipo del total planificado', () => {
        expect(calcularMontoFinanciado(100_000, 20_000)).toBe(80_000);
    });

    test('anticipo 0 deja el total como monto financiado', () => {
        expect(calcularMontoFinanciado(100_000, 0)).toBe(100_000);
    });

    test('anticipo igual al total produce financiamiento 0', () => {
        expect(calcularMontoFinanciado(50_000, 50_000)).toBe(0);
    });

    test('anticipo mayor al total produce negativo: esta capa no clampa ni valida', () => {
        expect(calcularMontoFinanciado(50_000, 60_000)).toBe(-10_000);
    });
});

describe('calcularMontoTotalExigible', () => {
    test('sin recargo el exigible es el monto original', () => {
        expect(calcularMontoTotalExigible(10_000, 0)).toBe(10_000);
    });

    test('suma un recargo manual positivo', () => {
        expect(calcularMontoTotalExigible(10_000, 1_500)).toBe(11_500);
    });
});

describe('calcularSaldoPendiente', () => {
    test('pago parcial deja el resto exigible', () => {
        expect(calcularSaldoPendiente(10_000, 4_000)).toBe(6_000);
    });

    test('pago exacto deja saldo 0', () => {
        expect(calcularSaldoPendiente(10_000, 10_000)).toBe(0);
    });

    test('sobrepago nunca devuelve saldo negativo: clampa a 0', () => {
        expect(calcularSaldoPendiente(10_000, 12_000)).toBe(0);
    });

    test('sin pagos el saldo es todo el exigible', () => {
        expect(calcularSaldoPendiente(10_000, 0)).toBe(10_000);
    });
});

// #401 (AI-064): importes de dos decimales en aritmética exacta. Con `number` directo,
// 33333.33 − (0.02 + 33333.31) da 7.3e-12 y una cuota completamente pagada quedaba PAGO_PARCIAL.
describe('aritmética exacta de importes (#401)', () => {
    test.each([
        [33333.33, 0.02, 33333.31],
        [142.86, 0.01, 142.85],
        [1057.15, 0.03, 1057.12],
        [0.78, 0.7, 0.08],
    ])('pagos que completan %p (%p + %p) dejan saldo 0 y la cuota PAGA', (exigible, pago1, pago2) => {
        expect(exigible - (pago1 + pago2)).toBeGreaterThan(0); // el defecto que se corrige
        const pagado = sumarImportes(pago1, pago2);
        expect(pagado).toBe(exigible);
        expect(calcularSaldoPendiente(exigible, pagado)).toBe(0);
        expect(determinarEstadoCuota(pagado, calcularSaldoPendiente(exigible, pagado))).toBe(EstadoCuota.PAGA);
    });

    test('un centavo pendiente sigue siendo saldo', () => {
        expect(calcularSaldoPendiente(10_000, 9_999.99)).toBe(0.01);
        expect(determinarEstadoCuota(9_999.99, calcularSaldoPendiente(10_000, 9_999.99))).toBe(EstadoCuota.PAGO_PARCIAL);
    });

    test('suma, exigible y financiado devuelven el importe exacto de dos decimales', () => {
        expect(sumarImportes(0.1, 0.2)).toBe(0.3);
        expect(sumarImportes(1234.56, 2345.67, 3456.78, 2962.99)).toBe(10_000);
        expect(sumarImportes()).toBe(0);
        expect(calcularMontoTotalExigible(1000, 57.15)).toBe(1057.15);
        expect(calcularMontoFinanciado(98_765.44, 0.07)).toBe(98_765.37);
    });

    test('igualesImportes: exacta al centavo, sin tolerancia, a cualquier magnitud', () => {
        for (const m of [0.03, 1, 5, 33.33, 1000, 9_999.99, 100_000, 9_999_999_999.98]) {
            expect(igualesImportes(m, m)).toBe(true);
            expect(igualesImportes(sumarImportes(m, 0.01), m)).toBe(false);
            expect(igualesImportes(sumarImportes(m, -0.01), m)).toBe(false);
        }
        expect(igualesImportes(0.1 + 0.2, 0.3)).toBe(true); // solo el error de representación
    });

    test('montoEsperadoCuotas: capital de las cuotas según el tipo de financiación', () => {
        expect(montoEsperadoCuotas('CUOTAS_FIJAS', 1000, 100.01)).toBe(899.99);
        expect(montoEsperadoCuotas('PERSONALIZADO', 1000, 0)).toBe(1000);
        expect(montoEsperadoCuotas('PERSONALIZADO', 1000, 0.07)).toBe(999.93);
        expect(montoEsperadoCuotas('ANTICIPO_CUOTAS', 1000, 100)).toBe(1000);
        expect(montoEsperadoCuotas('CONTADO', 1000, 0)).toBe(1000);
    });

    test('es exacta en todo el rango de Decimal(12,2)', () => {
        expect(sumarImportes(9_999_999_999.98, 0.01)).toBe(9_999_999_999.99);
        expect(calcularSaldoPendiente(9_999_999_999.99, 9_999_999_999.98)).toBe(0.01);
    });
});

describe('determinarEstadoCuota', () => {
    test('montoPagado 0 (boundary) deja la cuota PENDIENTE aunque el saldo sea 0', () => {
        expect(determinarEstadoCuota(0, 0)).toBe(EstadoCuota.PENDIENTE);
        expect(determinarEstadoCuota(0, 5_000)).toBe(EstadoCuota.PENDIENTE);
    });

    test('pago mayor a 0 con saldo mayor a 0 es PAGO_PARCIAL', () => {
        expect(determinarEstadoCuota(1, 9_999)).toBe(EstadoCuota.PAGO_PARCIAL);
    });

    test('pago mayor a 0 con saldo 0 (boundary) es PAGA', () => {
        expect(determinarEstadoCuota(10_000, 0)).toBe(EstadoCuota.PAGA);
    });
});

describe('estaCuotaVencida', () => {
    const referencia = diaLocal(2026, 6, 15, 18);

    test('vencimiento de un día civil anterior con saldo pendiente está vencida', () => {
        expect(estaCuotaVencida(diaLocal(2026, 6, 14, 9), 1_000, referencia)).toBe(true);
    });

    test('mismo día civil no está vencida aunque la hora de referencia sea posterior', () => {
        expect(estaCuotaVencida(diaLocal(2026, 6, 15, 8), 1_000, referencia)).toBe(false);
    });

    test('fecha futura no está vencida', () => {
        expect(estaCuotaVencida(diaLocal(2026, 6, 16, 8), 1_000, referencia)).toBe(false);
    });

    test('saldo 0 no está vencida aunque la fecha ya haya pasado', () => {
        expect(estaCuotaVencida(diaLocal(2026, 1, 1), 0, referencia)).toBe(false);
    });
});

describe('determinarEstadoCobro', () => {
    test('saldo 0 (boundary) implica PAGO_COMPLETO aunque no haya pagos registrados', () => {
        expect(determinarEstadoCobro(0, 0)).toBe(EstadoCobro.PAGO_COMPLETO);
    });

    test('saldo pendiente sin pagos (totalPagado 0) es PENDIENTE', () => {
        expect(determinarEstadoCobro(0, 8_000)).toBe(EstadoCobro.PENDIENTE);
    });

    test('saldo pendiente con algún pago es EN_CURSO', () => {
        expect(determinarEstadoCobro(1, 8_000)).toBe(EstadoCobro.EN_CURSO);
    });
});

describe('obtenerPrimeraCuotaPendiente', () => {
    test('devuelve la de menor numeroCuota con saldo > 0 aunque el array esté desordenado', () => {
        const cuotas = [cuota(4, 0), cuota(2, 3_000), cuota(1, 0), cuota(3, 1_000)];
        expect(obtenerPrimeraCuotaPendiente(cuotas)?.numeroCuota).toBe(2);
    });

    test('ignora cuotas ya saldadas al elegir la primera pendiente', () => {
        const cuotas = [cuota(1, 0), cuota(2, 0), cuota(3, 500)];
        expect(obtenerPrimeraCuotaPendiente(cuotas)?.numeroCuota).toBe(3);
    });

    test('sin cuotas con saldo pendiente devuelve null', () => {
        expect(obtenerPrimeraCuotaPendiente([cuota(1, 0), cuota(2, 0)])).toBeNull();
        expect(obtenerPrimeraCuotaPendiente([])).toBeNull();
    });

    test('no muta el array original: copia antes de ordenar', () => {
        const cuotas = [cuota(3, 100), cuota(1, 100), cuota(2, 0)];
        const snapshot = cuotas.map((c) => c.numeroCuota);
        obtenerPrimeraCuotaPendiente(cuotas);
        expect(cuotas.map((c) => c.numeroCuota)).toEqual(snapshot);
    });
});

/**
 * #348: el día de referencia es el día calendario de Buenos Aires, no el del proceso. Cloud Run corre
 * en UTC: entre las 21:00 y las 24:00 de Argentina el proceso ya está en el día siguiente.
 * Cada caso corre con varias zonas del proceso y el resultado no puede cambiar.
 */
describe('estaCuotaVencida con el día de Buenos Aires (#348)', () => {
    const ZONAS_PROCESO = ['UTC', 'America/Argentina/Buenos_Aires', 'Asia/Tokyo', 'America/Los_Angeles'];
    const tzOriginal = process.env.TZ;

    afterEach(() => {
        if (tzOriginal === undefined) delete process.env.TZ;
        else process.env.TZ = tzOriginal;
    });

    /** Evalúa con cada zona del proceso y exige el mismo resultado en todas. */
    function vencidaEnTodasLasZonas(vence: string, ahora: string, saldo = 1_000): boolean {
        const resultados = ZONAS_PROCESO.map((tz) => {
            process.env.TZ = tz;
            return estaCuotaVencida(new Date(vence), saldo, new Date(ahora));
        });
        expect(new Set(resultados).size).toBe(1);
        return resultados[0];
    }

    // Vencimiento del 14/12/2026 en las dos representaciones que guardan los caminos de alta:
    // 00:00Z (API con "YYYY-MM-DD") y 12:00Z (frontend).
    describe.each(['2026-12-14T00:00:00.000Z', '2026-12-14T12:00:00.000Z'])('vence el 14/12 (%s)', (vence) => {
        test.each([
            ['14/12 20:30 de Argentina', '2026-12-14T23:30:00Z', false],
            ['14/12 21:30 de Argentina (15/12 en UTC)', '2026-12-15T00:30:00Z', false],
            ['14/12 23:30 de Argentina (15/12 en UTC)', '2026-12-15T02:30:00Z', false],
            ['14/12 23:59:59 de Argentina', '2026-12-15T02:59:59Z', false],
            ['15/12 00:00 de Argentina', '2026-12-15T03:00:00Z', true],
            ['15/12 00:30 de Argentina', '2026-12-15T03:30:00Z', true],
        ])('%s → vencida = %s', (_caso, ahora, esperado) => {
            expect(vencidaEnTodasLasZonas(vence, ahora)).toBe(esperado);
        });
    });

    test('cuota parcialmente pagada (saldo > 0) sigue la misma regla de día', () => {
        expect(vencidaEnTodasLasZonas('2026-12-14T12:00:00Z', '2026-12-15T02:30:00Z', 0.01)).toBe(false);
        expect(vencidaEnTodasLasZonas('2026-12-14T12:00:00Z', '2026-12-15T03:30:00Z', 0.01)).toBe(true);
    });

    test('cuota pagada (saldo 0) nunca está vencida', () => {
        expect(vencidaEnTodasLasZonas('2026-12-01T12:00:00Z', '2026-12-15T03:30:00Z', 0)).toBe(false);
    });

    test('cambio de mes: vence el 30/11', () => {
        expect(vencidaEnTodasLasZonas('2026-11-30T00:00:00Z', '2026-12-01T02:30:00Z')).toBe(false); // 30/11 23:30 AR
        expect(vencidaEnTodasLasZonas('2026-11-30T00:00:00Z', '2026-12-01T03:00:00Z')).toBe(true); // 01/12 00:00 AR
    });

    test('cambio de año: vence el 31/12', () => {
        expect(vencidaEnTodasLasZonas('2026-12-31T12:00:00Z', '2027-01-01T02:59:59Z')).toBe(false); // 31/12 23:59:59 AR
        expect(vencidaEnTodasLasZonas('2026-12-31T12:00:00Z', '2027-01-01T03:00:00Z')).toBe(true); // 01/01 00:00 AR
    });

    test('vencimiento futuro no está vencido', () => {
        expect(vencidaEnTodasLasZonas('2026-12-15T00:00:00Z', '2026-12-15T02:30:00Z')).toBe(false);
    });
});
