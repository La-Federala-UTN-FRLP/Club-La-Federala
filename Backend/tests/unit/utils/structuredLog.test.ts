// Funciones puras del log estructurado: parseo de headers de traza y serialización.
import { requestLogFields, severityForStatus, traceFieldsFrom, writeLog } from '../../../src/utils/structuredLog';

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const PROJECT = 'proyecto-de-prueba';

describe('traceFieldsFrom', () => {
    test('traceparent válido (sampled y no sampled)', () => {
        expect(traceFieldsFrom({ traceparent: `00-${TRACE_ID}-00f067aa0ba902b7-01` }, PROJECT)).toEqual({
            'logging.googleapis.com/trace': `projects/${PROJECT}/traces/${TRACE_ID}`,
            'logging.googleapis.com/spanId': '00f067aa0ba902b7',
            'logging.googleapis.com/trace_sampled': true,
        });
        expect(traceFieldsFrom({ traceparent: `00-${TRACE_ID}-00f067aa0ba902b7-00` }, PROJECT)?.['logging.googleapis.com/trace_sampled']).toBe(false);
    });

    test('X-Cloud-Trace-Context válido: span decimal convertido a 16 hex', () => {
        expect(traceFieldsFrom({ 'x-cloud-trace-context': `${TRACE_ID.toUpperCase()}/18446744073709551615;o=1` }, PROJECT)).toEqual({
            'logging.googleapis.com/trace': `projects/${PROJECT}/traces/${TRACE_ID}`,
            'logging.googleapis.com/spanId': 'ffffffffffffffff',
            'logging.googleapis.com/trace_sampled': true,
        });
        expect(traceFieldsFrom({ 'x-cloud-trace-context': `${TRACE_ID}/42` }, PROJECT)?.['logging.googleapis.com/trace_sampled']).toBe(false);
    });

    test('traceparent tiene prioridad sobre X-Cloud-Trace-Context', () => {
        const otro = 'a'.repeat(32);
        const r = traceFieldsFrom({ traceparent: `00-${TRACE_ID}-00f067aa0ba902b7-01`, 'x-cloud-trace-context': `${otro}/1;o=1` }, PROJECT);
        expect(r?.['logging.googleapis.com/trace']).toContain(TRACE_ID);
    });

    test.each([
        ['sin headers', {}],
        ['traceparent con otra versión', { traceparent: `01-${TRACE_ID}-00f067aa0ba902b7-01` }],
        ['traceparent en mayúsculas', { traceparent: `00-${TRACE_ID.toUpperCase()}-00F067AA0BA902B7-01` }],
        ['trace-id de ceros', { traceparent: `00-${'0'.repeat(32)}-00f067aa0ba902b7-01` }],
        ['parent-id de ceros', { traceparent: `00-${TRACE_ID}-${'0'.repeat(16)}-01` }],
        ['traceparent con texto extra', { traceparent: `00-${TRACE_ID}-00f067aa0ba902b7-01 inyectado` }],
        ['traceparent repetido', { traceparent: [`00-${TRACE_ID}-00f067aa0ba902b7-01`, `00-${TRACE_ID}-00f067aa0ba902b7-01`] }],
        ['cloud trace corto', { 'x-cloud-trace-context': 'abc/1;o=1' }],
        ['cloud trace con span no numérico', { 'x-cloud-trace-context': `${TRACE_ID}/xyz;o=1` }],
        ['cloud trace con span fuera de 64 bits', { 'x-cloud-trace-context': `${TRACE_ID}/18446744073709551616;o=1` }],
        ['cloud trace con span cero', { 'x-cloud-trace-context': `${TRACE_ID}/0;o=1` }],
        ['cloud trace con opción inválida', { 'x-cloud-trace-context': `${TRACE_ID}/1;o=9` }],
    ])('omite la correlación: %s', (_caso, headers) => {
        expect(traceFieldsFrom(headers as never, PROJECT)).toBeUndefined();
    });

    test.each([
        ['sin proyecto', undefined],
        ['proyecto vacío', ''],
        ['proyecto con formato inválido', 'Proyecto Con Espacios'],
        ['proyecto con barra', 'proyecto/../otro'],
    ])('omite la correlación: %s', (_caso, projectId) => {
        expect(traceFieldsFrom({ traceparent: `00-${TRACE_ID}-00f067aa0ba902b7-01` }, projectId)).toBeUndefined();
    });
});

describe('writeLog', () => {
    test('una línea JSON válida con time; bigint como texto', () => {
        const lineas: string[] = [];
        writeLog({ severity: 'INFO', message: 'm', n: 10n }, (line) => lineas.push(line));
        expect(lineas).toHaveLength(1);
        expect(lineas[0]).not.toContain('\n');
        expect(JSON.parse(lineas[0])).toMatchObject({ severity: 'INFO', message: 'm', n: '10', time: expect.any(String) });
    });

    test('si no se puede serializar, escribe una entrada mínima sin el contenido', () => {
        const circular: Record<string, unknown> = {};
        circular.self = circular;
        const lineas: string[] = [];
        writeLog({ severity: 'ERROR', message: 'm', detalle: circular }, (line) => lineas.push(line));
        expect(JSON.parse(lineas[0])).toEqual({ severity: 'ERROR', message: 'm', logError: 'serialization failed' });
    });

    test('elige el stream por severidad', () => {
        const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        writeLog({ severity: 'INFO', message: 'a' });
        writeLog({ severity: 'WARNING', message: 'b' });
        writeLog({ severity: 'ERROR', message: 'c' });
        expect([log.mock.calls.length, warn.mock.calls.length, error.mock.calls.length]).toEqual([1, 1, 1]);
        [log, warn, error].forEach((s) => s.mockRestore());
    });
});

test('severityForStatus', () => {
    expect([200, 302, 400, 404, 499, 500, 503].map(severityForStatus)).toEqual(['INFO', 'INFO', 'WARNING', 'WARNING', 'WARNING', 'ERROR', 'ERROR']);
});

test('requestLogFields: vacío fuera de un request y sin valores que no sean del logger', () => {
    expect(requestLogFields(undefined)).toEqual({});
    expect(requestLogFields({ locals: { requestId: 7, traceFields: 'x' } } as never)).toEqual({});
});
