// Trazabilidad de versiones del plan (AI-063): contrato de origen y motivo del reemplazo y cuerpo de la
// corrección de monto. Lo que decide la base (pagos, estado, montos) se prueba en
// tests/integration/finanzas.trazabilidad.int.test.ts.
import { corregirMontoVentaSchema, MOTIVO_MAX, reemplazarPlanPagoSchema } from '../../../src/validations/pago.validation';

const cronograma = {
    nombre: 'Plan',
    tipoFinanciacion: 'CUOTAS_FIJAS',
    cantidadCuotas: 1,
    fechaInicio: '2030-01-01T00:00:00.000Z',
    cuotas: [{ numeroCuota: 1, tipoCuota: 'CUOTA', fechaVencimiento: '2030-02-01T00:00:00.000Z', montoOriginal: 100 }],
};
const reemplazo = { ...cronograma, planVigenteEsperadoId: 1, origen: 'CORRECCION', motivo: 'Cuotas mal cargadas' };
const correccion = { ...cronograma, montoEsperado: 10000, montoNuevo: 11000, planVigenteEsperadoId: 1, motivo: 'Monto mal cargado' };

describe('reemplazo: origen y motivo', () => {
    test.each(['CORRECCION', 'REFINANCIACION'])('acepta %s con motivo recortado', (origen) => {
        const r = reemplazarPlanPagoSchema.parse({ ...reemplazo, origen, motivo: '  Cuotas mal cargadas  ' });
        expect(r).toMatchObject({ origen, motivo: 'Cuotas mal cargadas' });
    });

    test.each(['INICIAL', 'CORRECCION_MONTO', 'OTRO', '', null])('rechaza el origen %p', (origen) => {
        expect(reemplazarPlanPagoSchema.safeParse({ ...reemplazo, origen }).success).toBe(false);
    });

    test('un cliente anterior (sin origen ni motivo) recibe un error que pide actualizar', () => {
        const { origen: _o, motivo: _m, ...anterior } = reemplazo;
        const r = reemplazarPlanPagoSchema.safeParse(anterior);
        expect(r.success).toBe(false);
        const mensajes = r.success ? [] : r.error.issues.map((i) => i.message);
        expect(mensajes.some((m) => m.includes('actualizá la página'))).toBe(true);
        expect(mensajes.some((m) => m.startsWith('El motivo es obligatorio'))).toBe(true);
    });

    test.each([undefined, '', '   ', 5])('rechaza el motivo %p', (motivo) => {
        expect(reemplazarPlanPagoSchema.safeParse({ ...reemplazo, motivo }).success).toBe(false);
    });

    test(`el motivo admite hasta ${MOTIVO_MAX} caracteres`, () => {
        expect(reemplazarPlanPagoSchema.safeParse({ ...reemplazo, motivo: 'a'.repeat(MOTIVO_MAX) }).success).toBe(true);
        expect(reemplazarPlanPagoSchema.safeParse({ ...reemplazo, motivo: 'a'.repeat(MOTIVO_MAX + 1) }).success).toBe(false);
    });

    test('createdBy del body no llega al service', () => {
        const r = reemplazarPlanPagoSchema.parse({ ...reemplazo, createdBy: 'otro@federala.test' });
        expect(r).not.toHaveProperty('createdBy');
    });
});

describe('corrección de monto: cuerpo', () => {
    test('acepta el cuerpo completo y no admite origen ni responsable del cliente', () => {
        const r = corregirMontoVentaSchema.parse({ ...correccion, origen: 'INICIAL', createdBy: 'otro@federala.test' });
        expect(r).toMatchObject({ montoEsperado: 10000, montoNuevo: 11000, planVigenteEsperadoId: 1, motivo: 'Monto mal cargado' });
        expect(r).not.toHaveProperty('origen');
        expect(r).not.toHaveProperty('createdBy');
    });

    test.each(['montoEsperado', 'montoNuevo', 'planVigenteEsperadoId', 'motivo'])('exige %s', (campo) => {
        const { [campo as keyof typeof correccion]: _omitido, ...resto } = correccion;
        expect(corregirMontoVentaSchema.safeParse(resto).success).toBe(false);
    });

    test.each([0, -1, 10000.005, '1e4', null])('rechaza el monto nuevo %p', (montoNuevo) => {
        expect(corregirMontoVentaSchema.safeParse({ ...correccion, montoNuevo }).success).toBe(false);
    });

    test('acepta dos decimales', () => {
        expect(corregirMontoVentaSchema.parse({ ...correccion, montoNuevo: '10999.99' }).montoNuevo).toBe(10999.99);
    });
});
