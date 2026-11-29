// Logs estructurados de la app: una línea JSON por evento, que Cloud Logging interpreta en Cloud Run
// (`severity`, `message` y los campos `logging.googleapis.com/*` de correlación con Cloud Trace).
// Fuera de Cloud Run es igual de legible y no requiere configuración.
//
// Contrato (ver docs/cloud/g5/observabilidad-finops.md):
// - requestId: UUID generado por la app para cada request (no se acepta uno del cliente).
// - Correlación con la traza nativa de Cloud Run: solo si el header de traza es válido y hay un ID de
//   proyecto configurado (GOOGLE_CLOUD_PROJECT). No es instrumentación OpenTelemetry.
// - Nunca incluye headers, query strings, cuerpos ni IPs: quien llama solo pasa campos permitidos.
import type { IncomingHttpHeaders } from 'node:http';
import type { Response } from 'express';

export type Severity = 'INFO' | 'WARNING' | 'ERROR';

export type TraceFields = {
    'logging.googleapis.com/trace': string;
    'logging.googleapis.com/spanId': string;
    'logging.googleapis.com/trace_sampled': boolean;
};

export type LogEntry = { severity: Severity; message: string } & Record<string, unknown>;
export type LogWriter = (line: string, severity: Severity) => void;

// W3C traceparent: versión 00, trace-id de 32 hex y parent-id de 16 hex (minúsculas), flags de 2 hex.
const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
// X-Cloud-Trace-Context: TRACE_ID (32 hex) / SPAN_ID (decimal) ;o=OPCIONES (opcional).
const CLOUD_TRACE_CONTEXT = /^([0-9a-fA-F]{32})\/([0-9]{1,20})(?:;o=([01]))?$/;
// ID de proyecto de Google Cloud: 6-30 caracteres, minúsculas, dígitos y guiones.
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const ALL_ZEROS = /^0+$/;
const MAX_SPAN_ID = (1n << 64n) - 1n;

/** Valor del header solo si llegó una vez y como texto (un header repetido no se interpreta). */
function singleHeader(value: string | string[] | undefined): string | undefined {
    return typeof value === 'string' ? value.trim() : undefined;
}

/**
 * Campos de correlación con Cloud Trace a partir de `traceparent` o `X-Cloud-Trace-Context`.
 * Devuelve undefined si no hay proyecto válido o si el header no cumple el formato: se omite la
 * correlación, nunca se copia un valor arbitrario al log.
 */
export function traceFieldsFrom(headers: IncomingHttpHeaders, projectId: string | undefined): TraceFields | undefined {
    if (!projectId || !PROJECT_ID.test(projectId)) return undefined;

    const build = (traceId: string, spanId: string, sampled: boolean): TraceFields | undefined =>
        ALL_ZEROS.test(traceId) || ALL_ZEROS.test(spanId)
            ? undefined
            : {
                  'logging.googleapis.com/trace': `projects/${projectId}/traces/${traceId}`,
                  'logging.googleapis.com/spanId': spanId,
                  'logging.googleapis.com/trace_sampled': sampled,
              };

    const traceparent = singleHeader(headers.traceparent)?.match(TRACEPARENT);
    if (traceparent) {
        const [, traceId, spanId, flags] = traceparent;
        return build(traceId, spanId, (parseInt(flags, 16) & 1) === 1);
    }

    const cloud = singleHeader(headers['x-cloud-trace-context'])?.match(CLOUD_TRACE_CONTEXT);
    if (cloud) {
        const [, traceId, spanDecimal, option] = cloud;
        const span = BigInt(spanDecimal);
        if (span > MAX_SPAN_ID) return undefined;
        return build(traceId.toLowerCase(), span.toString(16).padStart(16, '0'), option === '1');
    }
    return undefined;
}

/** requestId y correlación guardados por el logger HTTP para esta respuesta (vacío fuera de un request). */
export function requestLogFields(res: Response | undefined): Record<string, unknown> {
    const locals = res?.locals ?? {};
    return {
        ...(typeof locals.requestId === 'string' && { requestId: locals.requestId }),
        ...(locals.traceFields && typeof locals.traceFields === 'object' ? locals.traceFields : {}),
    };
}

const defaultWriter: LogWriter = (line, severity) => {
    if (severity === 'ERROR') console.error(line);
    else if (severity === 'WARNING') console.warn(line);
    else console.log(line);
};

/** Serializa la entrada en una sola línea JSON. Si no se puede serializar, escribe una mínima. */
export function writeLog(entry: LogEntry, write: LogWriter = defaultWriter): void {
    let line: string;
    try {
        line = JSON.stringify({ ...entry, time: new Date().toISOString() }, (_key, value) =>
            typeof value === 'bigint' ? value.toString() : value,
        );
    } catch {
        line = JSON.stringify({ severity: entry.severity, message: entry.message, logError: 'serialization failed' });
    }
    write(line, entry.severity);
}

/** Severidad de un request según su status. */
export function severityForStatus(status: number): Severity {
    if (status >= 500) return 'ERROR';
    if (status >= 400) return 'WARNING';
    return 'INFO';
}
