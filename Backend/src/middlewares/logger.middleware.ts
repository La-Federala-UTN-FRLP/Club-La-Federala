import { randomUUID } from 'node:crypto';
import { Request, Response, NextFunction } from 'express';
import { LogWriter, severityForStatus, traceFieldsFrom, writeLog } from '../utils/structuredLog';

// Log de requests: una línea JSON al terminar la respuesta (ver utils/structuredLog.ts).
// - requestId: UUID generado acá para cada request. Se guarda en res.locals (los logs de error de la
//   misma request lo reutilizan) y se devuelve en el header X-Request-Id. No se acepta uno del cliente.
// - Correlación con Cloud Trace solo con un header de traza válido y GOOGLE_CLOUD_PROJECT configurado.
// - Sin query string (puede traer búsquedas con PII: ?q=, filtros): se usa el path, no la URL.
// - Solo plantilla de la ruta al terminar: ni parámetros de path ni paths desconocidos.
// - Sin headers, cuerpos ni IP del cliente.
// - En NODE_ENV=test no loguea (el request ID sí se asigna): el ruido de miles de requests taparía los
//   errores reales. Los logs de error del handler no pasan por acá y se mantienen.

type RequestLoggerOptions = {
  enabled?: boolean;
  write?: LogWriter;
  now?: () => number;
  newId?: () => string;
  projectId?: string;
};

export function createRequestLogger(options: RequestLoggerOptions = {}) {
  const enabled = options.enabled ?? process.env.NODE_ENV !== 'test';
  const now = options.now ?? (() => performance.now());
  const newId = options.newId ?? randomUUID;
  const projectId = options.projectId ?? process.env.GOOGLE_CLOUD_PROJECT;

  return function logRequest(req: Request, res: Response, next: NextFunction) {
    const requestId = newId();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    const traceFields = traceFieldsFrom(req.headers, projectId);
    if (traceFields) res.locals.traceFields = traceFields;

    if (!enabled) return next();

    const method = req.method;
    const start = now();

    res.on('finish', () => {
      const durationMs = Math.round(now() - start);
      const route = typeof req.route?.path === 'string' ? `${req.baseUrl}${req.route.path}` : '<unmatched>';
      const status = res.statusCode;
      writeLog(
        {
          severity: severityForStatus(status),
          message: `${method} ${route} ${status} ${durationMs}ms`,
          requestId,
          http: { method, route, status, durationMs },
          ...traceFields,
        },
        options.write,
      );
    });

    next();
  };
}

export const logRequest = createRequestLogger();
