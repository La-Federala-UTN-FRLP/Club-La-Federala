// Reglas del cierre de promociones (#393, RN-005 / R-03): qué restaura el cierre según el estado
// vigente del lote, vigencia y estado al liberar el lote. Funciones puras; la atomicidad y la
// concurrencia se prueban en tests/integration/promociones.cierre.int.test.ts.
import { Prisma } from '../../../src/generated/prisma';
import {
    decidirCierrePromocion,
    estadoLoteAlLiberar,
    promocionVigente,
} from '../../../src/domain/promocion/promocionCierre.rules';

const D = (v: string) => new Prisma.Decimal(v);
const PROMO = { estadoAnterior: 'DISPONIBLE' as const, precioAnterior: D('1000.00'), precioPromocional: D('800.00') };

describe('decidirCierrePromocion', () => {
    test('lote como lo dejó la promoción: restaura estado y precio', () => {
        expect(decidirCierrePromocion({ estado: 'EN_PROMOCION', precio: D('800.00') }, PROMO))
            .toEqual({ estado: 'DISPONIBLE', precio: D('1000.00') });
    });

    test('compara precios como Decimal (800 = 800.00)', () => {
        expect(decidirCierrePromocion({ estado: 'EN_PROMOCION', precio: D('800') }, PROMO))
            .toEqual({ estado: 'DISPONIBLE', precio: D('1000.00') });
    });

    test('precio editado después de aplicar la promoción: restaura el estado y conserva el precio', () => {
        expect(decidirCierrePromocion({ estado: 'EN_PROMOCION', precio: D('950.00') }, PROMO))
            .toEqual({ estado: 'DISPONIBLE' });
    });

    test('lote ya de vuelta en su estado anterior con el precio promocional: restaura solo el precio', () => {
        expect(decidirCierrePromocion({ estado: 'DISPONIBLE', precio: D('800.00') }, PROMO))
            .toEqual({ precio: D('1000.00') });
    });

    test('precio cambiado o nulo: no toca el precio', () => {
        expect(decidirCierrePromocion({ estado: 'DISPONIBLE', precio: D('1200.00') }, PROMO)).toEqual({});
        expect(decidirCierrePromocion({ estado: 'DISPONIBLE', precio: null }, PROMO)).toEqual({});
    });

    test.each(['RESERVADO', 'VENDIDO', 'CON_PRIORIDAD', 'NO_DISPONIBLE', 'ALQUILADO'] as const)(
        'lote %s por una operación posterior: conserva el estado y vuelve al precio de lista',
        (estado) => {
            expect(decidirCierrePromocion({ estado, precio: D('800.00') }, PROMO)).toEqual({ precio: D('1000.00') });
        },
    );

    test.each(['RESERVADO', 'VENDIDO', 'CON_PRIORIDAD', 'NO_DISPONIBLE'] as const)(
        'lote %s con precio editado: no toca nada',
        (estado) => {
            expect(decidirCierrePromocion({ estado, precio: D('950.00') }, PROMO)).toEqual({});
        },
    );
});

describe('promocionVigente (misma semántica que el job: vence con fin <= now)', () => {
    const now = new Date('2026-12-10T12:00:00.000Z');

    test('activa sin fin: vigente', () => {
        expect(promocionVigente({ activa: true, fin: null }, now)).toBe(true);
    });

    test('activa con fin futuro: vigente', () => {
        expect(promocionVigente({ activa: true, fin: new Date(now.getTime() + 1) }, now)).toBe(true);
    });

    test('activa con fin igual o anterior a now: vencida', () => {
        expect(promocionVigente({ activa: true, fin: now }, now)).toBe(false);
        expect(promocionVigente({ activa: true, fin: new Date(now.getTime() - 1) }, now)).toBe(false);
    });

    test('inactiva: nunca vigente', () => {
        expect(promocionVigente({ activa: false, fin: null }, now)).toBe(false);
    });
});

describe('estadoLoteAlLiberar', () => {
    test('con promoción vigente: EN_PROMOCION; sin ella: DISPONIBLE', () => {
        expect(estadoLoteAlLiberar(true)).toBe('EN_PROMOCION');
        expect(estadoLoteAlLiberar(false)).toBe('DISPONIBLE');
    });
});
