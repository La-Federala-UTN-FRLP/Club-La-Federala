// Guard de migraciones para restricciones que Prisma 6 no expresa en schema.prisma.
//
// El índice único parcial "Prioridad_loteId_activa_key" (una prioridad ACTIVA por lote) existe solo en
// SQL. Si un `prisma migrate dev` futuro generara un DROP de ese índice, la invariante dejaría de estar
// garantizada por la base sin que nadie lo note. Este test lo impide.
import fs from 'fs';
import path from 'path';

const MIGRATIONS = path.resolve(__dirname, '../../../prisma/migrations');
const INDICE = 'Prioridad_loteId_activa_key';
const CREACION = '20261113120000_prioridad_una_activa_por_lote';

const migraciones = fs
    .readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
const sql = (nombre: string) => fs.readFileSync(path.join(MIGRATIONS, nombre, 'migration.sql'), 'utf8');

test('la migración crea el índice único parcial sobre ACTIVA, con la precondición de datos', () => {
    expect(migraciones).toContain(CREACION);
    const texto = sql(CREACION);
    expect(texto).toMatch(new RegExp(`CREATE UNIQUE INDEX "${INDICE}" ON "public"\\."Prioridad"\\("loteId"\\) WHERE "estado" = 'ACTIVA'`));
    expect(texto).toMatch(/RAISE EXCEPTION/);
});

test('ninguna migración posterior elimina el índice', () => {
    const posteriores = migraciones.filter((m) => m > CREACION);
    for (const m of posteriores) {
        expect({ migracion: m, dropea: new RegExp(`DROP INDEX[^;]*"${INDICE}"`, 'i').test(sql(m)) }).toEqual({ migracion: m, dropea: false });
    }
});

// AI-063 (cierre de D3.2A, punto 5): CHECKs y trigger de trazabilidad de PlanPago y CorreccionMontoVenta.
// Prisma no los modela ni los compara (`migrate diff` no los ve), así que un `migrate dev` no los
// propone borrar; este test impide además que una migración posterior los elimine a mano.
describe('protecciones de trazabilidad (20261211130000)', () => {
    const TRAZABILIDAD = '20261211130000_trazabilidad_planes_correccion_monto';
    const CHECKS = [
        'PlanPago_origen_version_check', 'PlanPago_motivo_requerido_check',
        'CorreccionMontoVenta_versiones_check', 'CorreccionMontoVenta_montos_check',
    ];

    test('la migración crea los CHECKs, la función y el trigger BEFORE INSERT', () => {
        expect(migraciones).toContain(TRAZABILIDAD);
        const texto = sql(TRAZABILIDAD);
        for (const nombre of CHECKS) expect(texto).toMatch(new RegExp(`CONSTRAINT "${nombre}"`));
        expect(texto).toMatch(/"motivo" ~ '\[\^\[:space:\]\]'/);
        expect(texto).toMatch(/CREATE FUNCTION "planpago_exigir_origen"\(\)/);
        expect(texto).toMatch(/CREATE TRIGGER "PlanPago_exigir_origen"\s+BEFORE INSERT ON "PlanPago"/);
    });

    test('ninguna migración posterior elimina o desactiva esas protecciones', () => {
        const prohibido = new RegExp(
            [
                ...CHECKS.map((c) => `DROP CONSTRAINT[^;]*"${c}"`),
                'DROP TRIGGER[^;]*"PlanPago_exigir_origen"',
                'DROP FUNCTION[^;]*"planpago_exigir_origen"',
                'DISABLE TRIGGER',
            ].join('|'),
            'i',
        );
        for (const m of migraciones.filter((n) => n > TRAZABILIDAD)) {
            expect({ migracion: m, elimina: prohibido.test(sql(m)) }).toEqual({ migracion: m, elimina: false });
        }
    });
});
