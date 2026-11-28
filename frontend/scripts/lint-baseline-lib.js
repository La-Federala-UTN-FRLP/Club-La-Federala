// Lógica pura del baseline de ESLint (sin E/S): la usan scripts/lint-baseline.js y sus tests.
// Cada error se identifica por archivo + regla + mensaje; el baseline guarda cuántos se aceptan por clave.
import path from 'node:path';

export class BaselineError extends Error {
  constructor(message) {
    super(`eslint-baseline.json inválido: ${message}`);
    this.name = 'BaselineError';
  }
}

export const keyOf = (e) => `${e.file}\u0000${e.rule}\u0000${e.message}`;

const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';

/** Valida el contenido del baseline y devuelve Map clave → cantidad aceptada. */
export function parseBaseline(data) {
  if (data === null || typeof data !== 'object' || !Array.isArray(data.errors)) {
    throw new BaselineError('falta la lista "errors"');
  }
  const allowed = new Map();
  data.errors.forEach((e, i) => {
    if (e === null || typeof e !== 'object') throw new BaselineError(`la entrada ${i} no es un objeto`);
    for (const field of ['file', 'rule', 'message']) {
      if (!isNonEmptyString(e[field])) throw new BaselineError(`la entrada ${i} no tiene "${field}"`);
    }
    if (!Number.isSafeInteger(e.count) || e.count < 1) {
      throw new BaselineError(`la entrada ${i} (${e.file}, ${e.rule}) tiene count inválido: ${JSON.stringify(e.count)}`);
    }
    const key = keyOf(e);
    if (allowed.has(key)) throw new BaselineError(`la entrada ${i} (${e.file}, ${e.rule}) está duplicada`);
    allowed.set(key, e.count);
  });
  return allowed;
}

/** Clasifica los mensajes de ESLint. Solo los fatales (parseo) son irrecuperables. */
export function collect(results, root) {
  const errors = [];
  const fatal = [];
  let warnings = 0;
  for (const result of results) {
    const file = path.relative(root, result.filePath).split(path.sep).join('/');
    for (const m of result.messages) {
      if (m.fatal) fatal.push({ file, line: m.line, column: m.column, message: m.message });
      // Sin ruleId: reportes del propio ESLint, como directivas eslint-disable sin uso.
      else if (m.severity === 2) errors.push({ file, rule: m.ruleId ?? 'eslint', message: m.message, line: m.line, column: m.column });
      else warnings++;
    }
  }
  return { errors, fatal, warnings };
}

export function countByKey(errors) {
  const counts = new Map();
  for (const e of errors) counts.set(keyOf(e), (counts.get(keyOf(e)) ?? 0) + 1);
  return counts;
}

/** Claves con más errores que los aceptados, con sus ocurrencias. */
export function findNew(errors, allowed) {
  const current = countByKey(errors);
  return [...current]
    .filter(([key, count]) => count > (allowed.get(key) ?? 0))
    .map(([key, count]) => ({ key, extra: count - (allowed.get(key) ?? 0), occurrences: errors.filter((e) => keyOf(e) === key) }));
}

/** Cantidad de errores aceptados que ya no aparecen. */
export function countFixed(errors, allowed) {
  const current = countByKey(errors);
  return [...allowed].reduce((sum, [key, count]) => sum + Math.max(0, count - (current.get(key) ?? 0)), 0);
}

export function toBaseline(errors) {
  const entries = [...countByKey(errors)].map(([key, count]) => {
    const [file, rule, message] = key.split('\u0000');
    return { file, rule, message, count };
  });
  entries.sort((a, b) => a.file.localeCompare(b.file) || a.rule.localeCompare(b.rule) || a.message.localeCompare(b.message));
  return {
    description: 'Errores de ESLint heredados de main. Agregar entradas requiere revisión explícita en el PR. Ver docs/development/ci-frontend.md.',
    errors: entries,
  };
}

/** Claves del baseline del PR que aceptan más errores que el baseline de la rama base. */
export function baselineIncreases(base, head) {
  return [...head]
    .filter(([key, count]) => count > (base.get(key) ?? 0))
    .map(([key, count]) => {
      const [file, rule, message] = key.split('\u0000');
      return { file, rule, message, base: base.get(key) ?? 0, head: count };
    });
}
