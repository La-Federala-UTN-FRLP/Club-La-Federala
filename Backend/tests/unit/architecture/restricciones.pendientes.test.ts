// Restricciones aprobadas (T-10 y cierre de D3.1) y preparadas fuera de la cadena del CD
// (migraciones-pendientes/). El predicado de cada índice debe ser exactamente el criterio de la
// aplicación, y ninguna puede activarse por accidente dentro de prisma/migrations.
import fs from 'fs';
import path from 'path';
import { ESTADOS_RESERVA_OCUPA_LOTE } from '../../../src/domain/loteState/loteState.rules';
import { INDICE_RESERVA_VIGENTE_POR_LOTE } from '../../../src/services/reserva.service';
import { INDICE_ALQUILER_ACTIVO_POR_LOTE } from '../../../src/services/lote.service';

jest.mock('../../../src/config/prisma', () => ({ __esModule: true, default: {} }));

const PENDIENTES = path.resolve(__dirname, '../../../migraciones-pendientes');
const MIGRATIONS = path.resolve(__dirname, '../../../prisma/migrations');
const SCHEMA = path.resolve(__dirname, '../../../prisma/schema.prisma');
const RESERVAS = '20261210120000_reserva_vigente_unica_por_lote';
const ALQUILERES = '20261210120100_alquiler_activo_unico_por_lote';
const PLANES = '20261210130000_plan_vigente_unico_por_venta';
// Sin constante en los services: pago.shared.ts traduce cualquier P2002 de la operación a 409.
const INDICE_PLAN_VIGENTE_POR_VENTA = 'PlanPago_ventaId_vigente_key';
const sql = (nombre: string) => fs.readFileSync(path.join(PENDIENTES, nombre, 'migration.sql'), 'utf8');

test('reservas: el índice usa el mismo predicado que whereReservaOcupaLote', () => {
    const texto = sql(RESERVAS);
    const match = texto.match(new RegExp(`CREATE UNIQUE INDEX "${INDICE_RESERVA_VIGENTE_POR_LOTE}" ON "public"\\."Reserva"\\("loteId"\\) WHERE "estado" IN \\(([^)]*)\\) AND "ventaId" IS NULL;`));
    expect(match).not.toBeNull();
    const estados = match![1].split(',').map((e) => e.trim().replace(/'/g, '')).sort();
    expect(estados).toEqual([...ESTADOS_RESERVA_OCUPA_LOTE].sort());
    expect(texto).toMatch(/RAISE EXCEPTION/);
    expect(texto).not.toMatch(/DELETE|UPDATE\s+"public"/i);
});

test('alquileres: un índice sobre ACTIVO con la precondición de datos', () => {
    const texto = sql(ALQUILERES);
    expect(texto).toMatch(new RegExp(`CREATE UNIQUE INDEX "${INDICE_ALQUILER_ACTIVO_POR_LOTE}" ON "public"\\."Alquiler"\\("loteId"\\) WHERE "estado" = 'ACTIVO';`));
    expect(texto).toMatch(/RAISE EXCEPTION/);
    expect(texto).not.toMatch(/DELETE|UPDATE\s+"public"/i);
});

describe('planes: un plan vigente por venta (#399)', () => {
    test('la migración candidata existe en migraciones-pendientes', () => {
        expect(fs.existsSync(path.join(PENDIENTES, PLANES, 'migration.sql'))).toBe(true);
    });

    test('un índice sobre PlanPago("ventaId") con el predicado de plan vigente y la precondición de datos', () => {
        const texto = sql(PLANES);
        expect(texto).toMatch(new RegExp(`CREATE UNIQUE INDEX "${INDICE_PLAN_VIGENTE_POR_VENTA}" ON "public"\\."PlanPago"\\("ventaId"\\) WHERE "esVigente" = true;`));
        // La detección previa usa el mismo predicado que el índice.
        expect(texto).toMatch(/FROM "public"\."PlanPago"\s+WHERE "esVigente" = true\s+GROUP BY "ventaId"\s+HAVING count\(\*\) > 1/);
        expect(texto).toMatch(/RAISE EXCEPTION/);
        expect(texto).not.toMatch(/DELETE|UPDATE\s+"public"/i);
    });

    test('coherente con el modelo: esVigente es la marca de vigencia y la unicidad existente es por versión', () => {
        const modelo = fs.readFileSync(SCHEMA, 'utf8').match(/^model PlanPago \{[\s\S]*?^\}/m)?.[0];
        expect(modelo).toBeDefined();
        expect(modelo).toMatch(/^\s*ventaId\s+Int\s*$/m);
        expect(modelo).toMatch(/^\s*esVigente\s+Boolean\b/m);
        // @@unique([ventaId, version]) no impide dos vigentes con versiones distintas: por eso el índice parcial.
        expect(modelo).toMatch(/@@unique\(\[ventaId, version\]\)/);
        // Una unicidad total sobre ventaId impediría el historial de planes reemplazados.
        expect(modelo).not.toMatch(/@@unique\(\[ventaId\]\)/);
    });
});

test('el README común documenta cada migración pendiente con su índice', () => {
    const readme = fs.readFileSync(path.join(PENDIENTES, 'README.md'), 'utf8');
    const carpetas = fs.readdirSync(PENDIENTES, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    expect(carpetas).toEqual([RESERVAS, ALQUILERES, PLANES]);
    const indices: Record<string, string> = {
        [RESERVAS]: INDICE_RESERVA_VIGENTE_POR_LOTE,
        [ALQUILERES]: INDICE_ALQUILER_ACTIVO_POR_LOTE,
        [PLANES]: INDICE_PLAN_VIGENTE_POR_VENTA,
    };
    for (const carpeta of carpetas) {
        expect(readme).toMatch(new RegExp(`\\| \`${carpeta}\` \\| \`${indices[carpeta]}\` \\|`));
    }
});

test('todavía no están activadas en prisma/migrations', () => {
    const activas = fs.readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory())
        .map((d) => fs.readFileSync(path.join(MIGRATIONS, d.name, 'migration.sql'), 'utf8')).join('\n');
    expect(activas).not.toContain(INDICE_RESERVA_VIGENTE_POR_LOTE);
    expect(activas).not.toContain(INDICE_ALQUILER_ACTIVO_POR_LOTE);
    expect(activas).not.toContain(INDICE_PLAN_VIGENTE_POR_VENTA);
    const carpetasActivas = fs.readdirSync(MIGRATIONS);
    for (const pendiente of [RESERVAS, ALQUILERES, PLANES]) {
        expect(carpetasActivas.some((c) => c.endsWith(pendiente.replace(/^\d+_/, '')))).toBe(false);
    }
});
