// Servicio del resumen para la reunión (CCLF-37, tarea 40.3) con dependencias inyectadas: porFraccion
// en Decimal, flujo entrada → IA → validación y la línea de log (tokens, latencia y resultado, nunca
// la entrada, la salida ni las cifras rechazadas).
import type { ResumenEntrada, ResumenGenerado } from '../../../src/services/aiSummary.service';
import { AiUnavailableError } from '../../../src/services/aiSummary.errors';
import {
    createReporteResumenService,
    enteroEsAr,
    ofreciblesDefinicion,
    oracionInventario,
    saldoPorFraccion,
    totalLotes,
    type ResumenLog,
} from '../../../src/services/reporteResumen.service';
import { ESTADOS_OFRECIBLES } from '../../../src/services/reporte.service';

// Marcas para comprobar que ni la entrada ni la salida llegan al log.
const MARCA_ENTRADA = '987654.32';
const MARCA_SALIDA = 'MARCA-TEXTO-GENERADO';

const ENTRADA: ResumenEntrada = {
    corte: '2026-11-20',
    periodo: { desde: '2026-11-01', hasta: '2026-11-20' },
    inventario: {
        ofrecibles: 41,
        ofreciblesDefinicion: ['DISPONIBLE', 'EN_PROMOCION'],
        total: 41,
        porEstado: { DISPONIBLE: 38, EN_PROMOCION: 3 },
    },
    ventas: {
        moneda: 'USD',
        iniciadas: { cantidad: 3, montoUSD: MARCA_ENTRADA, cantidadAnterior: 5 },
        escrituradas: { cantidad: 2 },
        canceladas: { cantidad: 1 },
    },
    ventasOtrasMonedas: [],
    cuotasVencidas: { moneda: 'USD', saldo: '7200.00', cuotas: 10, porFraccion: { '2': '7200.00' }, ventasEnRevision: 0 },
};

const FILTROS = { desde: '2026-11-01', hasta: '2026-11-20', moneda: 'USD' as const };

const SALIDA_OK = {
    texto: `${MARCA_SALIDA} Se iniciaron 3 ventas por USD ${MARCA_ENTRADA}.`,
    puntos: [{ tema: 'Comercial', detalle: 'Se iniciaron 3 ventas.', enlace: '/reportes' }],
    datosFaltantes: ['No hay ventas en ARS.'],
};

const generado = (resumen: Record<string, unknown>): ResumenGenerado => ({
    resumen,
    modelo: 'gemini-3.5-flash-lite',
    versionModelo: 'gemini-3.5-flash-lite-001',
    tokens: { entrada: 1800, salida: 420, razonamiento: 30, total: 2250 },
});

function setup(generar: jest.Mock, armarEntrada: jest.Mock = jest.fn().mockResolvedValue(ENTRADA)) {
    const logs: ResumenLog[] = [];
    // Reloj simulado: cada lectura avanza 100 ms.
    let t = 0;
    const reloj = () => (t += 100);
    const service = createReporteResumenService({ armarEntrada, generar, logger: (l) => logs.push(l), reloj });
    return { service, logs, armarEntrada };
}

function expectLogSinContenido(logs: ResumenLog[]) {
    const json = JSON.stringify(logs);
    expect(json).not.toContain(MARCA_ENTRADA);
    expect(json).not.toContain(MARCA_SALIDA);
    expect(json).not.toContain('Se iniciaron');
    expect(json).not.toContain('2026-11');
}

describe('inventario de la entrada: definición y total', () => {
    test('ofreciblesDefinicion sale de ESTADOS_OFRECIBLES, sin duplicar la lista', () => {
        expect(ofreciblesDefinicion()).toEqual([...ESTADOS_OFRECIBLES]);
        expect(ofreciblesDefinicion()).toEqual(['DISPONIBLE', 'EN_PROMOCION']);
    });

    // `estado` queda como documentación del caso: totalLotes solo lee `cantidad`. El arreglo se
    // declara aparte y sin cast porque el chequeo de propiedades de más solo aplica al literal.
    test('total es la suma de porEstado', () => {
        const porEstado = [
            { estado: 'DISPONIBLE', cantidad: 38 },
            { estado: 'EN_PROMOCION', cantidad: 3 },
            { estado: 'RESERVADO', cantidad: 7 },
            { estado: 'VENDIDO', cantidad: 112 },
        ];
        expect(totalLotes(porEstado)).toBe(160);
    });

    test('total con porEstado sin RESERVADO ni VENDIDO: solo suma lo que viene', () => {
        // El reporte omite los estados en 0: una clave ausente vale 0, no rompe la suma.
        const porEstado = [
            { estado: 'DISPONIBLE', cantidad: 38 },
            { estado: 'EN_PROMOCION', cantidad: 3 },
        ];
        expect(totalLotes(porEstado)).toBe(41);
        expect(totalLotes([])).toBe(0);
    });
});

describe('oracionInventario', () => {
    /** ENTRADA con otro inventario; el resto (corte incluido) no cambia. */
    const conInventario = (inventario: Partial<ResumenEntrada['inventario']>): ResumenEntrada => ({
        ...ENTRADA,
        inventario: { ...ENTRADA.inventario, ...inventario },
    });

    test('entrada canónica: frase exacta', () => {
        expect(oracionInventario(ENTRADA)).toBe(
            'Al 20/11/2026 hay 41 lotes ofrecibles (disponibles o en promoción) sobre un total de 41 lotes.',
        );
    });

    test('con reservados y vendidos: los presenta como cifras hermanas, no como parte de ofrecibles', () => {
        const entrada = conInventario({
            ofrecibles: 271,
            total: 298,
            porEstado: { DISPONIBLE: 268, EN_PROMOCION: 3, RESERVADO: 7, VENDIDO: 20 },
        });
        expect(oracionInventario(entrada)).toBe(
            'Al 20/11/2026 hay 271 lotes ofrecibles (disponibles o en promoción) sobre un total de 298 lotes. ' +
                'Además hay 7 reservados y 20 vendidos.',
        );
    });

    test('misma entrada → misma frase', () => {
        expect(oracionInventario(ENTRADA)).toBe(oracionInventario(ENTRADA));
        // Y con un objeto equivalente pero distinto: no depende de identidad ni de estado previo.
        expect(oracionInventario(conInventario({}))).toBe(oracionInventario(ENTRADA));
    });

    test('porEstado sin RESERVADO ni VENDIDO: no hay segunda oración', () => {
        const frase = oracionInventario(conInventario({ porEstado: { DISPONIBLE: 38, EN_PROMOCION: 3 } }));
        expect(frase).toBe('Al 20/11/2026 hay 41 lotes ofrecibles (disponibles o en promoción) sobre un total de 41 lotes.');
        expect(frase).not.toContain('Además');
    });

    test('solo reservados, o solo vendidos', () => {
        expect(oracionInventario(conInventario({ porEstado: { DISPONIBLE: 41, RESERVADO: 7 } }))).toContain('Además hay 7 reservados.');
        expect(oracionInventario(conInventario({ porEstado: { DISPONIBLE: 41, VENDIDO: 20 } }))).toContain('Además hay 20 vendidos.');
    });

    test('ofrecibles 0: lo dice sin inventar una relación', () => {
        expect(oracionInventario(conInventario({ ofrecibles: 0, total: 27, porEstado: { RESERVADO: 7, VENDIDO: 20 } }))).toBe(
            'Al 20/11/2026 no hay lotes ofrecibles (disponibles o en promoción) sobre un total de 27 lotes. ' +
                'Además hay 7 reservados y 20 vendidos.',
        );
    });

    test('total 0: una sola oración, sin totales ni estados', () => {
        expect(oracionInventario(conInventario({ ofrecibles: 0, total: 0, porEstado: {} }))).toBe(
            'Al 20/11/2026 no hay lotes en el inventario.',
        );
    });

    test('singulares: 1 ofrecible, 1 reservado, 1 vendido y total 1', () => {
        expect(oracionInventario(conInventario({ ofrecibles: 1, total: 1, porEstado: { DISPONIBLE: 1 } }))).toBe(
            'Al 20/11/2026 hay 1 lote ofrecible (disponible o en promoción) sobre un total de 1 lote.',
        );
        expect(oracionInventario(conInventario({ ofrecibles: 1, total: 3, porEstado: { DISPONIBLE: 1, RESERVADO: 1, VENDIDO: 1 } }))).toBe(
            'Al 20/11/2026 hay 1 lote ofrecible (disponible o en promoción) sobre un total de 3 lotes. Además hay 1 reservado y 1 vendido.',
        );
    });

    test('separador de miles es-AR', () => {
        expect(enteroEsAr(1234)).toBe('1.234');
        expect(enteroEsAr(999)).toBe('999');
        expect(enteroEsAr(1234567)).toBe('1.234.567');
        expect(enteroEsAr(0)).toBe('0');
        expect(oracionInventario(conInventario({ ofrecibles: 1234, total: 12345, porEstado: { DISPONIBLE: 1234, VENDIDO: 1000 } }))).toBe(
            'Al 20/11/2026 hay 1.234 lotes ofrecibles (disponibles o en promoción) sobre un total de 12.345 lotes. ' +
                'Además hay 1.000 vendidos.',
        );
    });

    test('nunca nombra estados del enum ni presenta una cifra como parte de otra', () => {
        const entradas = [
            ENTRADA,
            conInventario({ ofrecibles: 0, total: 27, porEstado: { RESERVADO: 7, VENDIDO: 20 } }),
            conInventario({ ofrecibles: 0, total: 0, porEstado: {} }),
            conInventario({ ofrecibles: 271, total: 298, porEstado: { DISPONIBLE: 268, EN_PROMOCION: 3, RESERVADO: 7, VENDIDO: 20 } }),
        ];
        for (const entrada of entradas) {
            const frase = oracionInventario(entrada);
            for (const prohibido of ['DISPONIBLE', 'EN_PROMOCION', 'RESERVADO', 'VENDIDO', 'de los cuales']) {
                expect(frase).not.toContain(prohibido);
            }
        }
    });
});

describe('saldoPorFraccion', () => {
    test('suma por número visible de fracción en Decimal, con 2 decimales y en orden', () => {
        const filas = [
            { fraccion: 3, saldoPendiente: '0.10' },
            { fraccion: 1, saldoPendiente: '600' },
            { fraccion: 3, saldoPendiente: '0.20' },
            { fraccion: 2, saldoPendiente: '4800.005' },
            { fraccion: 10, saldoPendiente: '1' },
        ];
        const r = saldoPorFraccion(filas);
        // En float 0.1 + 0.2 = 0.30000000000000004: en Decimal es exacto.
        expect(r).toEqual({ '1': '600.00', '2': '4800.01', '3': '0.30', '10': '1.00' });
        expect(Object.keys(r)).toEqual(['1', '2', '3', '10']);
    });

    test('sin cuotas vencidas → objeto vacío', () => {
        expect(saldoPorFraccion([])).toEqual({});
    });

    test('montos grandes no pierden precisión', () => {
        const r = saldoPorFraccion([
            { fraccion: 1, saldoPendiente: '9007199254740993.01' },
            { fraccion: 1, saldoPendiente: '0.02' },
        ]);
        expect(r).toEqual({ '1': '9007199254740993.03' });
    });
});

describe('resumirParaReunion', () => {
    test('ok: devuelve la salida validada, el modelo y el corte, y registra una línea INFO', async () => {
        const generar = jest.fn().mockResolvedValue(generado(SALIDA_OK));
        const { service, logs } = setup(generar);

        const data = await service.resumirParaReunion(FILTROS, { rol: 'GESTOR' });

        expect(generar).toHaveBeenCalledWith(ENTRADA);
        expect(data).toEqual({
            ...SALIDA_OK,
            texto: `${oracionInventario(ENTRADA)} ${SALIDA_OK.texto}`,
            modelo: 'gemini-3.5-flash-lite',
            corte: '2026-11-20',
        });
        // El contrato no cambia: las mismas 5 claves de siempre.
        expect(Object.keys(data).sort()).toEqual(['corte', 'datosFaltantes', 'modelo', 'puntos', 'texto']);
        expect(data.texto.startsWith(oracionInventario(ENTRADA))).toBe(true);
        expect(logs).toEqual([
            {
                severity: 'INFO',
                message: '[AI_SUMMARY] resumen',
                resultado: 'ok',
                motivo: null,
                cifrasRechazadas: 0,
                rol: 'GESTOR',
                modelo: 'gemini-3.5-flash-lite',
                versionModelo: 'gemini-3.5-flash-lite-001',
                tokens: { entrada: 1800, salida: 420, razonamiento: 30, total: 2250 },
                latenciaMs: 300,
                latenciaIaMs: 100,
            },
        ]);
        expectLogSinContenido(logs);
    });

    test('cifra inventada → AiUnavailableError y log salida_invalida con la cantidad, no la cifra', async () => {
        const generar = jest.fn().mockResolvedValue(generado({ ...SALIDA_OK, texto: `${MARCA_SALIDA} Hay 123456.78 vencidos y 99 lotes.` }));
        const { service, logs } = setup(generar);

        await expect(service.resumirParaReunion(FILTROS, { rol: 'ADMINISTRADOR' })).rejects.toBeInstanceOf(AiUnavailableError);
        expect(logs).toHaveLength(1);
        expect(logs[0]).toMatchObject({
            severity: 'ERROR',
            resultado: 'salida_invalida',
            motivo: 'cifras',
            cifrasRechazadas: 2,
            rol: 'ADMINISTRADOR',
            modelo: 'gemini-3.5-flash-lite',
            tokens: { total: 2250 },
        });
        expect(JSON.stringify(logs)).not.toContain('123456');
        expectLogSinContenido(logs);
    });

    test('esquema inválido → AiUnavailableError y log salida_invalida/esquema', async () => {
        const generar = jest.fn().mockResolvedValue(generado({ texto: 'x', puntos: 'no-array' }));
        const { service, logs } = setup(generar);

        await expect(service.resumirParaReunion(FILTROS, { rol: 'GESTOR' })).rejects.toBeInstanceOf(AiUnavailableError);
        expect(logs[0]).toMatchObject({ resultado: 'salida_invalida', motivo: 'esquema', cifrasRechazadas: 0 });
    });

    test('IA no disponible → propaga AiUnavailableError y log ai_unavailable sin tokens', async () => {
        const error = new AiUnavailableError();
        const generar = jest.fn().mockRejectedValue(error);
        const { service, logs } = setup(generar);

        await expect(service.resumirParaReunion(FILTROS, { rol: 'GESTOR' })).rejects.toBe(error);
        expect(logs).toEqual([
            expect.objectContaining({
                severity: 'ERROR',
                resultado: 'ai_unavailable',
                motivo: null,
                modelo: null,
                tokens: null,
                latenciaIaMs: 100,
                latenciaMs: 300,
            }),
        ]);
    });

    test('otra falla de la IA también termina en AiUnavailableError', async () => {
        const generar = jest.fn().mockRejectedValue(new TypeError(`fetch failed ${MARCA_ENTRADA}`));
        const { service, logs } = setup(generar);

        await expect(service.resumirParaReunion(FILTROS, { rol: 'GESTOR' })).rejects.toBeInstanceOf(AiUnavailableError);
        expect(logs[0]).toMatchObject({ resultado: 'ai_unavailable', motivo: 'TypeError' });
        expectLogSinContenido(logs);
    });

    test('fallan los reportes → no llama a la IA, libera el cupo y propaga el error', async () => {
        const error = new Error('db caída');
        const generar = jest.fn();
        const { service, logs } = setup(generar, jest.fn().mockRejectedValue(error));
        const liberarCupo = jest.fn();

        await expect(service.resumirParaReunion(FILTROS, { rol: 'GESTOR', liberarCupo })).rejects.toBe(error);
        expect(generar).not.toHaveBeenCalled();
        expect(liberarCupo).toHaveBeenCalledTimes(1);
        expect(logs).toEqual([expect.objectContaining({ resultado: 'error_reportes', motivo: 'Error', latenciaIaMs: null })]);
        expect(JSON.stringify(logs)).not.toContain('db caída');
    });

    test('si llega a la IA no libera el cupo, aunque falle', async () => {
        const liberarCupo = jest.fn();
        const { service } = setup(jest.fn().mockRejectedValue(new AiUnavailableError()));
        await expect(service.resumirParaReunion(FILTROS, { rol: 'GESTOR', liberarCupo })).rejects.toBeInstanceOf(AiUnavailableError);
        expect(liberarCupo).not.toHaveBeenCalled();
    });
});
