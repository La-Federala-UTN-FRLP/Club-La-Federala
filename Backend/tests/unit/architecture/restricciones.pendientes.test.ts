// Restricciones aprobadas en T-10 y preparadas fuera de la cadena del CD (migraciones-pendientes/).
// El predicado del índice de reservas debe ser exactamente el criterio de vigencia comercial de la
// aplicación, y ninguna de las dos puede activarse por accidente dentro de prisma/migrations.
import fs from 'fs';
import path from 'path';
import { ESTADOS_RESERVA_OCUPA_LOTE } from '../../../src/domain/loteState/loteState.rules';
import { INDICE_RESERVA_VIGENTE_POR_LOTE } from '../../../src/services/reserva.service';
import { INDICE_ALQUILER_ACTIVO_POR_LOTE } from '../../../src/services/lote.service';

jest.mock('../../../src/config/prisma', () => ({ __esModule: true, default: {} }));

const PENDIENTES = path.resolve(__dirname, '../../../migraciones-pendientes');
const MIGRATIONS = path.resolve(__dirname, '../../../prisma/migrations');
const RESERVAS = '20261210120000_reserva_vigente_unica_por_lote';
const ALQUILERES = '20261210120100_alquiler_activo_unico_por_lote';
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

test('todavía no están activadas en prisma/migrations', () => {
    const activas = fs.readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory())
        .map((d) => fs.readFileSync(path.join(MIGRATIONS, d.name, 'migration.sql'), 'utf8')).join('\n');
    expect(activas).not.toContain(INDICE_RESERVA_VIGENTE_POR_LOTE);
    expect(activas).not.toContain(INDICE_ALQUILER_ACTIVO_POR_LOTE);
});
