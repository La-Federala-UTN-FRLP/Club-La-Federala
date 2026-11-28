// Falla si ESLint encuentra errores que no están en la deuda heredada (eslint-baseline.json).
//
// Cada error se identifica por archivo + regla + mensaje (sin línea, para tolerar ediciones).
// Se comparan cantidades por esa clave: un error nuevo no se compensa arreglando otro distinto.
// Los warnings no bloquean, igual que en `npm run lint`. Documentación: docs/development/ci-frontend.md
//
//   node scripts/lint-baseline.js           compara contra el baseline (CI)
//   node scripts/lint-baseline.js --prune   quita del baseline lo que ya se corrigió; nunca agrega
//   node scripts/lint-baseline.js --init    crea el baseline si no existe
import { readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baselinePath = path.join(root, 'eslint-baseline.json');
const mode = process.argv[2] ?? 'check';
const inGitHub = process.env.GITHUB_ACTIONS === 'true';

const keyOf = (e) => `${e.file}\u0000${e.rule}\u0000${e.message}`;

async function lint() {
  const eslint = new ESLint({ cwd: root });
  const results = await eslint.lintFiles(['.']);
  const errors = [];
  const fatal = [];
  let warnings = 0;
  for (const result of results) {
    const file = path.relative(root, result.filePath).split(path.sep).join('/');
    for (const m of result.messages) {
      if (m.fatal || !m.ruleId) fatal.push({ file, line: m.line, column: m.column, message: m.message });
      else if (m.severity === 2) errors.push({ file, rule: m.ruleId, message: m.message, line: m.line, column: m.column });
      else warnings++;
    }
  }
  return { errors, fatal, warnings, files: results.length };
}

function countByKey(entries, weight = () => 1) {
  const counts = new Map();
  for (const e of entries) counts.set(keyOf(e), (counts.get(keyOf(e)) ?? 0) + weight(e));
  return counts;
}

function toBaseline(errors) {
  const counts = countByKey(errors);
  const entries = [...counts].map(([key, count]) => {
    const [file, rule, message] = key.split('\u0000');
    return { file, rule, message, count };
  });
  entries.sort((a, b) => a.file.localeCompare(b.file) || a.rule.localeCompare(b.rule) || a.message.localeCompare(b.message));
  return {
    description: 'Errores de ESLint heredados de main. Agregar entradas requiere revisión explícita en el PR. Ver docs/development/ci-frontend.md.',
    errors: entries,
  };
}

async function readBaseline() {
  const data = JSON.parse(await readFile(baselinePath, 'utf8'));
  if (!Array.isArray(data.errors)) throw new Error('eslint-baseline.json no tiene la lista "errors".');
  return data.errors;
}

const writeBaseline = (errors) => writeFile(baselinePath, `${JSON.stringify(toBaseline(errors), null, 2)}\n`);

async function main() {
  if (!['check', '--init', '--prune'].includes(mode)) throw new Error(`Opción desconocida: ${mode}`);
  const { errors, fatal, warnings, files } = await lint();

  if (fatal.length) {
    for (const f of fatal) {
      console.error(`${f.file}:${f.line ?? 0}:${f.column ?? 0}  error de parseo o configuración: ${f.message}`);
      if (inGitHub) console.log(`::error file=frontend/${f.file},line=${f.line ?? 1}::${f.message}`);
    }
    console.error(`\n${fatal.length} error(es) fatales de ESLint: no se aceptan por baseline.`);
    process.exitCode = 1;
    return;
  }

  if (mode === '--init') {
    try {
      await access(baselinePath);
      throw new Error('eslint-baseline.json ya existe: usar --prune para reducirlo.');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    await writeBaseline(errors);
    console.log(`Baseline creado con ${errors.length} errores.`);
    return;
  }

  const baseline = await readBaseline();
  const allowed = countByKey(baseline, (e) => e.count);
  const current = countByKey(errors);

  const newKeys = [...current].filter(([key, count]) => count > (allowed.get(key) ?? 0));
  const fixed = [...allowed].reduce((sum, [key, count]) => sum + Math.max(0, count - (current.get(key) ?? 0)), 0);
  const baselineTotal = [...allowed.values()].reduce((a, b) => a + b, 0);

  console.log(`ESLint: ${files} archivos, ${errors.length} errores (baseline: ${baselineTotal}), ${warnings} warnings (no bloquean).`);

  if (newKeys.length) {
    console.error('\nErrores nuevos respecto del baseline:');
    for (const [key, count] of newKeys) {
      const extra = count - (allowed.get(key) ?? 0);
      const occurrences = errors.filter((e) => keyOf(e) === key);
      const [e] = occurrences;
      const lines = occurrences.map((o) => `${o.line}:${o.column}`).join(', ');
      console.error(`  ${e.file}  ${e.rule}  ${e.message}  (+${extra}; aparece en ${lines})`);
      if (inGitHub) console.log(`::error file=frontend/${e.file},line=${occurrences.at(-1).line},title=ESLint ${e.rule}::${e.message} (+${extra} respecto del baseline)`);
    }
    console.error('\nCorregirlos en el código. El baseline solo registra deuda heredada.');
    process.exitCode = 1;
    return;
  }

  if (mode === '--prune') {
    await writeBaseline(errors);
    console.log(`Baseline actualizado: ${baselineTotal} → ${errors.length} errores.`);
    return;
  }

  if (fixed) console.log(`${fixed} error(es) del baseline ya no aparecen: reducirlo con \`npm run lint:baseline -- --prune\`.`);
  console.log('Sin errores nuevos de ESLint.');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 2;
});
