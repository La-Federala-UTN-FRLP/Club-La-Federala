// #348 (AI-066): día de negocio de Buenos Aires y día calendario de un vencimiento, independientes de la
// zona del proceso, y la misma regla de vencimiento en pagos (estaCuotaVencida) y en el reporte de cuotas
// vencidas (fechaVencimiento < limiteVencimiento(fechaCorte(ahora))).
jest.mock('../../../src/config/prisma', () => ({ __esModule: true, default: {} }));

import { diaCalendario, diaNegocio, ZONA_NEGOCIO } from '../../../src/domain/fechaNegocio/fechaNegocio.rules';
import { estaCuotaVencida } from '../../../src/domain/pagoState/pagoState.rules';
import {
    diaVencimiento,
    fechaCorte,
    limiteVencimiento,
    ZONA_NEGOCIO as ZONA_REPORTE,
} from '../../../src/services/reporte.service';

const ZONAS_PROCESO = ['UTC', 'America/Argentina/Buenos_Aires', 'Asia/Tokyo', 'America/Los_Angeles'];
const tzOriginal = process.env.TZ;

afterEach(() => {
    if (tzOriginal === undefined) delete process.env.TZ;
    else process.env.TZ = tzOriginal;
});

describe('diaNegocio', () => {
    test.each([
        ['2026-12-14T23:30:00Z', '2026-12-14'], // 20:30 AR
        ['2026-12-15T00:30:00Z', '2026-12-14'], // 21:30 AR
        ['2026-12-15T02:59:59Z', '2026-12-14'], // 23:59:59 AR
        ['2026-12-15T03:00:00Z', '2026-12-15'], // 00:00 AR
        ['2027-01-01T02:59:59Z', '2026-12-31'],
        ['2027-01-01T03:00:00Z', '2027-01-01'],
    ])('%s cae el %s en Buenos Aires con cualquier TZ del proceso', (instante, dia) => {
        for (const tz of ZONAS_PROCESO) {
            process.env.TZ = tz;
            expect(diaNegocio(new Date(instante))).toBe(dia);
        }
    });

    test('el reporte usa la misma zona y el mismo día de corte', () => {
        expect(ZONA_REPORTE).toBe(ZONA_NEGOCIO);
        expect(fechaCorte(new Date('2026-12-15T02:30:00Z'))).toBe(diaNegocio(new Date('2026-12-15T02:30:00Z')));
    });
});

describe('diaCalendario', () => {
    test('toma la fecha en UTC de las dos representaciones guardadas (00:00Z y 12:00Z)', () => {
        for (const tz of ZONAS_PROCESO) {
            process.env.TZ = tz;
            expect(diaCalendario(new Date('2026-12-14T00:00:00Z'))).toBe('2026-12-14');
            expect(diaCalendario(new Date('2026-12-14T12:00:00Z'))).toBe('2026-12-14');
            expect(diaVencimiento(new Date('2026-12-14T00:00:00Z'))).toBe('2026-12-14');
        }
    });
});

describe('pagos y reporte deciden igual si una cuota está vencida', () => {
    const vencimientos = [
        '2026-11-30T00:00:00Z', '2026-11-30T12:00:00Z',
        '2026-12-14T00:00:00Z', '2026-12-14T12:00:00Z', '2026-12-14T15:00:00Z',
        '2026-12-15T00:00:00Z', '2026-12-31T12:00:00Z',
    ];
    const instantes = [
        '2026-12-01T02:30:00Z', '2026-12-01T03:00:00Z',
        '2026-12-14T23:30:00Z', '2026-12-15T00:30:00Z', '2026-12-15T02:30:00Z', '2026-12-15T03:30:00Z',
        '2027-01-01T02:59:59Z', '2027-01-01T03:00:00Z',
    ];

    test.each(ZONAS_PROCESO)('TZ=%s', (tz) => {
        process.env.TZ = tz;
        for (const v of vencimientos) {
            for (const a of instantes) {
                const ahora = new Date(a);
                const enPagos = estaCuotaVencida(new Date(v), 1, ahora);
                const enReporte = new Date(v) < limiteVencimiento(fechaCorte(ahora));
                expect({ v, a, enPagos }).toEqual({ v, a, enPagos: enReporte });
            }
        }
    });
});
