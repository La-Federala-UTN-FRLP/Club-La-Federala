type Row = { id: number; loteId: number; inquilinoId: number; estado: string; fechaInicio: Date; fechaFin: Date | null };

jest.mock('../../../src/config/prisma', () => {
    const rows: Row[] = [];
    const coincide = (r: Row, where: Partial<Row>) => Object.entries(where).every(([k, v]) => (r as any)[k] === v);
    return {
        __esModule: true,
        default: {
            rows,
            alquiler: {
                findFirst: jest.fn(async ({ where }: { where: Partial<Row> }) => rows.find((r) => coincide(r, where)) ?? null),
                create: jest.fn(async ({ data }: { data: Omit<Row, 'id'> }) => { const r = { id: rows.length + 1, ...data }; rows.push(r); return r; }),
            },
        },
    };
});

import prismaReal from '../../../src/config/prisma';
import { buildDataset, type Dataset } from '../../../src/scripts/staging-seed/dataset';
import { applyAlquileres, clasificarAlquileres } from '../../../src/scripts/staging-seed/seed';

const db = prismaReal as unknown as { rows: Row[] };

// Ids de base estables entre corridas: los lotes y personas del seed se buscan por mapId e identificadorValor.
const loteIds = new Map<string, number>();
const personaIds = new Map<string, number>();
const loteId = (slot: string) => { if (!loteIds.has(slot)) loteIds.set(slot, 100 + loteIds.size); return loteIds.get(slot)!; };
const personaId = (key: string) => { if (!personaIds.has(key)) personaIds.set(key, 500 + personaIds.size); return personaIds.get(key)!; };

const existentes = (ds: Dataset) => {
    const slotDe = new Map([...loteIds].map(([s, id]) => [id, s]));
    const keyDe = new Map([...personaIds].map(([k, id]) => [id, k]));
    return db.rows.map((r) => ({
        mapId: `map-${slotDe.get(r.loteId) ?? r.loteId}`,
        inquilino: ds.personas.find((p) => p.key === keyDe.get(r.inquilinoId))?.identificadorValor ?? `AJENO-${r.inquilinoId}`,
        estado: r.estado,
    }));
};
const mapIdDe = (slot: string) => `map-${slot}`;

const DIA1 = new Date('2026-11-29T18:00:00Z');
const DIA2 = new Date('2026-12-03T10:00:00Z');

describe('staging-seed: idempotencia de alquileres entre fechas de ejecución', () => {
    beforeEach(() => { db.rows.length = 0; });

    it('una segunda corrida en otro día no duplica alquileres ni deja dos ACTIVOS por lote', async () => {
        const ds1 = buildDataset(DIA1);
        const ds2 = buildDataset(DIA2);
        const total = ds1.ventas.reduce((a, v) => a + v.alquileres.length, 0);
        expect(total).toBe(8);
        // Precondición del defecto: las fechas de inicio cambian entre corridas.
        expect(ds2.ventas.flatMap((v) => v.alquileres)[0].fechaInicio).not.toEqual(ds1.ventas.flatMap((v) => v.alquileres)[0].fechaInicio);

        await applyAlquileres(ds1, loteId, personaId);
        expect(db.rows).toHaveLength(total);

        expect(clasificarAlquileres(ds2, mapIdDe, existentes(ds2)).map((o) => o.accion)).toEqual(Array(total).fill('existe'));
        await applyAlquileres(ds2, loteId, personaId);
        expect(db.rows).toHaveLength(total);

        const activos = db.rows.filter((r) => r.estado === 'ACTIVO');
        expect(new Set(activos.map((r) => r.loteId)).size).toBe(activos.length);
    });

    it('reanuda una corrida interrumpida al día siguiente creando solo los faltantes', async () => {
        await applyAlquileres(buildDataset(DIA1), loteId, personaId);
        db.rows.splice(3);
        const ds2 = buildDataset(DIA2);
        const ops = clasificarAlquileres(ds2, mapIdDe, existentes(ds2));
        expect(ops.filter((o) => o.accion === 'existe')).toHaveLength(3);
        expect(ops.filter((o) => o.accion === 'crear')).toHaveLength(5);
        await applyAlquileres(ds2, loteId, personaId);
        expect(db.rows).toHaveLength(8);
    });

    it('no crea un ACTIVO sobre un lote con un alquiler ACTIVO ajeno y lo informa como conflicto', async () => {
        const ds = buildDataset(DIA1);
        const venta = ds.ventas.find((v) => v.alquileres.some((a) => !a.fechaFin))!;
        db.rows.push({ id: 999, loteId: loteId(venta.slot), inquilinoId: 9999, estado: 'ACTIVO', fechaInicio: DIA1, fechaFin: null });

        const conflictos = clasificarAlquileres(ds, mapIdDe, existentes(ds)).filter((o) => o.accion === 'conflicto');
        expect(conflictos.map((o) => o.clave)).toEqual([`${venta.key}-${venta.alquileres.find((a) => !a.fechaFin)!.inquilino}`]);
        await expect(applyAlquileres(ds, loteId, personaId)).rejects.toThrow(/ACTIVO ajeno/);
        expect(db.rows.find((r) => r.id === 999)).toMatchObject({ estado: 'ACTIVO', inquilinoId: 9999 });
    });
});
