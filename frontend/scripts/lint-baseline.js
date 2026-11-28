// Falla si ESLint encuentra errores que no están en la deuda heredada (eslint-baseline.json).
//
// Cada error se identifica por archivo + regla + mensaje (sin línea, para tolerar ediciones).
// Se comparan cantidades por esa clave: un error nuevo no se compensa arreglando otro distinto.
// Los warnings no bloquean, igual que en `npm run lint`. Documentación: docs/development/ci-frontend.md
//
//   node scripts/lint-baseline.js                    compara ESLint contra el baseline (CI)
//   node scripts/lint-baseline.js --prune            quita del baseline lo que ya se corrigió; nunca agrega
//   node scripts/lint-baseline.js --init             crea el baseline si no existe
//   node scripts/lint-baseline.js --compare <base>   falla si el baseline acepta más que <base> (el de main)
import { readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { baselineIncreases, collect, countFixed, findNew, parseBaseline, toBaseline } from './lint-baseline-lib.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baselinePath = path.join(root, 'eslint-baseline.json');
const [mode = 'check', modeArg] = process.argv.slice(2);
const inGitHub = process.env.GITHUB_ACTIONS === 'true';

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const writeBaseline = (errors) => writeFile(baselinePath, `${JSON.stringify(toBaseline(errors), null, 2)}\n`);

async function compare(baseFile) {
  if (!baseFile) throw new Error('--compare requiere la ruta del baseline de la rama base.');
  const increases = baselineIncreases(parseBaseline(await readJson(baseFile)), parseBaseline(await readJson(baselinePath)));
  if (increases.length) {
    console.error('El baseline del PR acepta errores que el de la rama base no acepta:');
    for (const i of increases) {
      console.error(`  ${i.file}  ${i.rule}  ${i.message}  (${i.base} → ${i.head})`);
      if (inGitHub) console.log(`::error file=frontend/eslint-baseline.json,title=Baseline ampliado::${i.file} ${i.rule}: ${i.base} → ${i.head}`);
    }
    console.error('\nCorregir los errores en el código en lugar de agregarlos al baseline.');
    process.exitCode = 1;
    return;
  }
  console.log('El baseline no acepta errores nuevos respecto de la rama base.');
}

async function main() {
  if (!['check', '--init', '--prune', '--compare'].includes(mode)) throw new Error(`Opción desconocida: ${mode}`);
  if (mode === '--compare') return compare(modeArg);

  // Import diferido: --compare no necesita ESLint.
  const { ESLint } = await import('eslint');
  const eslint = new ESLint({ cwd: root });
  const results = await eslint.lintFiles(['.']);
  const { errors, fatal, warnings } = collect(results, root);

  if (fatal.length) {
    for (const f of fatal) {
      console.error(`${f.file}:${f.line ?? 0}:${f.column ?? 0}  error de parseo: ${f.message}`);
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

  const allowed = parseBaseline(await readJson(baselinePath));
  const baselineTotal = [...allowed.values()].reduce((a, b) => a + b, 0);
  console.log(`ESLint: ${results.length} archivos, ${errors.length} errores (baseline: ${baselineTotal}), ${warnings} warnings (no bloquean).`);

  const added = findNew(errors, allowed);
  if (added.length) {
    console.error('\nErrores nuevos respecto del baseline:');
    for (const { extra, occurrences } of added) {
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

  const fixed = countFixed(errors, allowed);
  if (fixed) console.log(`${fixed} error(es) del baseline ya no aparecen: reducirlo con \`npm run lint:baseline -- --prune\`.`);
  console.log('Sin errores nuevos de ESLint.');
}

main().catch((err) => {
  console.error(err instanceof Error ? `${err.name}: ${err.message}` : err);
  process.exitCode = 2;
});
