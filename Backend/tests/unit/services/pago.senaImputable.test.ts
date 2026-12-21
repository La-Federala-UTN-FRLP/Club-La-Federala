// AI-080 (#447): única decisión sobre si la seña se descuenta del monto de la venta para un plan.
jest.mock('../../../src/config/prisma', () => ({ __esModule: true, default: {} }));

import { senaImputable } from '../../../src/services/pago.shared';

type M = 'ARS' | 'USD';
const imputable = (venta: M, sena: number | null, monedaSena: M, plan?: M) =>
    senaImputable({ moneda: venta }, { sena, monedaSena }, plan)?.toNumber() ?? null;

describe('senaImputable', () => {
    test.each<[string, M, number | null, M, M | undefined, number | null]>([
        ['venta, seña y plan en USD: se resta', 'USD', 1000, 'USD', 'USD', 1000],
        ['sin plan todavía: se evalúa contra la moneda de la venta', 'USD', 1000, 'USD', undefined, 1000],
        ['seña en ARS, venta y plan en USD: no aplica', 'USD', 1000, 'ARS', 'USD', null],
        ['seña en ARS, venta en USD, plan en ARS: no aplica aunque seña y plan coincidan', 'USD', 1000, 'ARS', 'ARS', null],
        ['plan en otra moneda (#430): no aplica', 'USD', 1000, 'USD', 'ARS', null],
        ['plan en otra moneda y sin seña: no aplica', 'USD', null, 'USD', 'ARS', null],
        ['sin seña: 0, el plan se controla contra el monto', 'USD', null, 'ARS', 'USD', 0],
        ['seña en 0: la moneda no importa', 'USD', 0, 'ARS', 'USD', 0],
        ['todo en ARS', 'ARS', 500.5, 'ARS', 'ARS', 500.5],
    ])('%s', (_caso, venta, sena, monedaSena, plan, esperado) => {
        expect(imputable(venta, sena, monedaSena, plan)).toBe(esperado);
    });

    test('venta directa (sin reserva): 0', () => {
        expect(senaImputable({ moneda: 'USD' }, null)?.toNumber()).toBe(0);
    });
});
