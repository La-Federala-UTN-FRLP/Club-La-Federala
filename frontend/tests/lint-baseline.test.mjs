// Tests del mecanismo de baseline de ESLint (scripts/lint-baseline-lib.js y el modo --compare).
// No ejecutan ESLint sobre el proyecto: eso lo hace `npm run lint:baseline`.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  BaselineError, baselineIncreases, collect, countFixed, findNew, parseBaseline, toBaseline,
} from '../scripts/lint-baseline-lib.js';

const UNUSED = (name) => `'${name}' is defined but never used.`;
const err = (file, rule, message, line = 1) => ({ file, rule, message, line, column: 1 });
const baseline = (...entries) => parseBaseline({ errors: entries.map(([file, rule, message, count]) => ({ file, rule, message, count })) });

// Deuda heredada de ejemplo: un archivo con dos 'e' sin usar y un useRef sin usar.
const heredado = baseline(
  ['src/a.jsx', 'no-unused-vars', UNUSED('e'), 2],
  ['src/a.jsx', 'no-unused-vars', UNUSED('useRef'), 1],
);
const actual = [
  err('src/a.jsx', 'no-unused-vars', UNUSED('e'), 10),
  err('src/a.jsx', 'no-unused-vars', UNUSED('e'), 20),
  err('src/a.jsx', 'no-unused-vars', UNUSED('useRef'), 4),
];

test('acepta exactamente la deuda heredada', () => {
  assert.deepEqual(findNew(actual, heredado), []);
  assert.equal(countFixed(actual, heredado), 0);
});

test('rechaza un error nuevo en un archivo sin deuda', () => {
  const nuevos = findNew([...actual, err('src/b.jsx', 'no-unused-vars', UNUSED('x'))], heredado);
  assert.equal(nuevos.length, 1);
  assert.equal(nuevos[0].occurrences[0].file, 'src/b.jsx');
});

test('rechaza un error nuevo aunque se corrija otro del mismo archivo y regla', () => {
  const sinUseRef = actual.filter((e) => !e.message.includes('useRef'));
  const nuevos = findNew([...sinUseRef, err('src/a.jsx', 'no-unused-vars', UNUSED('b3'))], heredado);
  assert.equal(nuevos.length, 1);
  assert.match(nuevos[0].key, /'b3'/);
});

test('rechaza un error nuevo aunque se corrija otro en otro archivo', () => {
  const sinUseRef = actual.filter((e) => !e.message.includes('useRef'));
  assert.equal(findNew([...sinUseRef, err('src/b.jsx', 'no-unused-vars', UNUSED('x'))], heredado).length, 1);
});

test('rechaza un mensaje repetido por encima de su cantidad', () => {
  const nuevos = findNew([...actual, err('src/a.jsx', 'no-unused-vars', UNUSED('e'), 30)], heredado);
  assert.equal(nuevos[0].extra, 1);
  assert.equal(nuevos[0].occurrences.length, 3);
});

test('un archivo renombrado cuenta como errores nuevos', () => {
  const renombrado = actual.map((e) => ({ ...e, file: 'src/renombrado.jsx' }));
  assert.equal(findNew(renombrado, heredado).length, 2);
});

test('corregir deuda no falla y se informa', () => {
  assert.deepEqual(findNew(actual.slice(1), heredado), []);
  assert.equal(countFixed(actual.slice(1), heredado), 1);
});

test('--prune: el baseline regenerado no acepta lo ya corregido', () => {
  const podado = parseBaseline(toBaseline(actual.slice(1)));
  assert.equal(findNew(actual, podado).length, 1);
});

test('baseline inválido: se rechaza en lugar de aceptar errores', () => {
  const entrada = { file: 'src/a.jsx', rule: 'no-unused-vars', message: UNUSED('e') };
  for (const [caso, data] of [
    ['sin lista', {}],
    ['lista no array', { errors: 'x' }],
    ['entrada nula', { errors: [null] }],
    ['sin file', { errors: [{ ...entrada, file: '', count: 1 }] }],
    ['sin message', { errors: [{ ...entrada, message: undefined, count: 1 }] }],
    ['count texto', { errors: [{ ...entrada, count: 'abc' }] }],
    ['count NaN', { errors: [{ ...entrada, count: Number.NaN }] }],
    ['count cero', { errors: [{ ...entrada, count: 0 }] }],
    ['count negativo', { errors: [{ ...entrada, count: -1 }] }],
    ['count decimal', { errors: [{ ...entrada, count: 1.5 }] }],
    ['count gigante', { errors: [{ ...entrada, count: 2 ** 60 }] }],
    ['duplicada', { errors: [{ ...entrada, count: 1 }, { ...entrada, count: 1 }] }],
  ]) {
    assert.throws(() => parseBaseline(data), BaselineError, caso);
  }
});

test('collect: fatal solo si es de parseo; sin ruleId y severidad 2 es error, severidad 1 es warning', () => {
  const root = path.resolve('/proyecto');
  const { errors, fatal, warnings } = collect([{
    filePath: path.join(root, 'src', 'x.jsx'),
    messages: [
      { fatal: true, severity: 2, ruleId: null, message: 'Parsing error', line: 1, column: 1 },
      { severity: 1, ruleId: null, message: 'Unused eslint-disable directive', line: 2, column: 1 },
      { severity: 2, ruleId: null, message: 'Unused eslint-disable directive', line: 3, column: 1 },
      { severity: 2, ruleId: 'no-empty', message: 'Empty block statement.', line: 4, column: 1 },
    ],
  }], root);
  assert.equal(fatal.length, 1);
  assert.equal(warnings, 1);
  assert.deepEqual(errors.map((e) => [e.file, e.rule]), [['src/x.jsx', 'eslint'], ['src/x.jsx', 'no-empty']]);
});

test('baselineIncreases: detecta entradas agregadas o ampliadas respecto de la rama base', () => {
  const base = baseline(['src/a.jsx', 'no-empty', 'Empty block statement.', 1]);
  assert.deepEqual(baselineIncreases(base, base), []);
  assert.deepEqual(baselineIncreases(base, baseline()), []);
  const ampliado = baseline(['src/a.jsx', 'no-empty', 'Empty block statement.', 2], ['src/b.jsx', 'no-empty', 'Empty block statement.', 1]);
  assert.deepEqual(baselineIncreases(base, ampliado).map((i) => [i.file, i.base, i.head]), [['src/a.jsx', 1, 2], ['src/b.jsx', 0, 1]]);
});

test('CLI --compare: exit 0 si no amplía, 1 si amplía, 2 si el baseline base es inválido', async () => {
  const run = promisify(execFile);
  const script = fileURLToPath(new URL('../scripts/lint-baseline.js', import.meta.url));
  const real = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../eslint-baseline.json', import.meta.url), 'utf8'));
  const dir = await mkdtemp(path.join(os.tmpdir(), 'lint-baseline-'));
  const exitOf = async (data) => {
    const file = path.join(dir, 'base.json');
    await writeFile(file, typeof data === 'string' ? data : JSON.stringify(data));
    try { await run(process.execPath, [script, '--compare', file]); return 0; } catch (e) { return e.code; }
  };
  try {
    assert.equal(await exitOf(real), 0);
    assert.equal(await exitOf({ ...real, errors: real.errors.slice(1) }), 1);
    assert.equal(await exitOf({ errors: [{ file: 'x', rule: 'y', message: 'z', count: -1 }] }), 2);
    assert.equal(await exitOf('{ no es json'), 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
