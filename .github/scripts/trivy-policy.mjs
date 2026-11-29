// Política de bloqueo del escaneo de imágenes (Trivy JSON). Documentación: docs/cloud/g5/despliegue-continuo.md
//
// Bloquea el despliegue (exit 1) si hay:
//   1. una vulnerabilidad CRITICAL con versión corregida disponible, en cualquier capa;
//   2. una vulnerabilidad HIGH con versión corregida en dependencias de la aplicación (app/node_modules).
// El resto (sin fix, del sistema operativo o de herramientas de la imagen base) se informa sin bloquear.
//
// Excepciones: solo aplican si coinciden id + imagen + paquete + VERSIÓN instalada, están aprobadas
// (approved: true + approvedBy) y no vencieron. Una vulnerabilidad nueva, otra versión del paquete o una
// excepción vencida vuelven a bloquear.
// Evaluaciones: todo CRITICAL sin fix debe tener una evaluación de aplicabilidad registrada; si falta,
// se informa con una advertencia visible (no bloquea, según la política vigente).
// Un reporte o un archivo inválido falla con exit 2: el escaneo nunca pasa "por defecto".
//
//   node .github/scripts/trivy-policy.mjs --report <trivy.json> --image <runtime|migrate> --exceptions <exceptions.json>
import { readFileSync, appendFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export class PolicyInputError extends Error {}

const APP_PATH = /^app\/node_modules\//;
const IMAGES = ['runtime', 'migrate'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const text = (v) => typeof v === 'string' && v.trim() !== '';

function requireFields(kind, i, e, fields) {
  if (!e || typeof e !== 'object') throw new PolicyInputError(`exceptions.json: ${kind} ${i} no es un objeto`);
  for (const k of fields) if (!text(e[k])) throw new PolicyInputError(`exceptions.json: ${kind} ${i} no tiene "${k}"`);
  if ('image' in e && !IMAGES.includes(e.image)) throw new PolicyInputError(`exceptions.json: ${kind} ${i} tiene imagen inválida`);
}

/** Valida el archivo y devuelve { exceptions, assessments }. */
export function parsePolicyFile(data) {
  if (!data || !Array.isArray(data.exceptions)) throw new PolicyInputError('exceptions.json: falta la lista "exceptions"');
  const exceptions = data.exceptions.map((e, i) => {
    requireFields('la excepción', i, e, ['id', 'image', 'package', 'version', 'reason', 'removeWhen', 'expires']);
    if (!DATE.test(e.expires)) throw new PolicyInputError(`exceptions.json: la excepción ${i} tiene "expires" inválido`);
    if (typeof e.approved !== 'boolean') throw new PolicyInputError(`exceptions.json: la excepción ${i} no declara "approved"`);
    if (e.approved && !text(e.approvedBy)) throw new PolicyInputError(`exceptions.json: la excepción ${i} está aprobada sin "approvedBy"`);
    return e;
  });
  const assessments = (data.assessments ?? []).map((a, i) => {
    requireFields('la evaluación', i, a, ['id', 'image', 'package', 'applicability', 'reviewed']);
    if (!DATE.test(a.reviewed)) throw new PolicyInputError(`exceptions.json: la evaluación ${i} tiene "reviewed" inválido`);
    return a;
  });
  return { exceptions, assessments };
}

export function findings(report) {
  if (!report || typeof report !== 'object' || !report.Metadata?.OS?.Family || !Array.isArray(report.Results)) {
    throw new PolicyInputError('reporte de Trivy inválido o incompleto (sin Metadata.OS o Results)');
  }
  const out = [];
  for (const r of report.Results) {
    for (const v of r.Vulnerabilities ?? []) {
      out.push({
        id: v.VulnerabilityID,
        severity: v.Severity,
        pkg: v.PkgName,
        version: v.InstalledVersion,
        fixed: v.FixedVersion || '',
        path: v.PkgPath || '',
        cls: r.Class,
      });
    }
  }
  return out;
}

export function isBlocking(f) {
  if (!f.fixed) return false;
  if (f.severity === 'CRITICAL') return true;
  return f.severity === 'HIGH' && f.cls === 'lang-pkgs' && APP_PATH.test(f.path);
}

export function evaluate(report, image, policy, today = new Date().toISOString().slice(0, 10)) {
  const { exceptions, assessments } = policy;
  const all = findings(report);
  const blocking = [];
  const excepted = [];
  for (const f of all.filter(isBlocking)) {
    const sameVuln = exceptions.filter((e) => e.id === f.id && e.image === image && e.package === f.pkg);
    const ex = sameVuln.find((e) => e.version === f.version);
    if (ex && ex.approved && today <= ex.expires) excepted.push({ ...f, exception: ex });
    else {
      let pending = '';
      if (ex) pending = ex.approved ? `excepción vencida el ${ex.expires}` : 'excepción pendiente de aprobación';
      else if (sameVuln.length) pending = `la excepción es para la versión ${sameVuln.map((e) => e.version).join(', ')}, no ${f.version}`;
      blocking.push({ ...f, pending });
    }
  }
  const criticalUnfixed = all.filter((f) => f.severity === 'CRITICAL' && !f.fixed);
  const unassessed = criticalUnfixed.filter((f) => !assessments.some((a) => a.id === f.id && a.image === image && a.package === f.pkg));
  const counts = {};
  for (const f of all) {
    const k = `${f.cls === 'os-pkgs' ? 'SO' : f.cls === 'lang-pkgs' ? (APP_PATH.test(f.path) ? 'app' : 'base') : f.cls}|${f.severity}|${f.fixed ? 'con fix' : 'sin fix'}`;
    counts[k] = (counts[k] ?? 0) + 1;
  }
  return { total: all.length, blocking, excepted, criticalUnfixed, unassessed, counts, os: `${report.Metadata.OS.Family} ${report.Metadata.OS.Name}` };
}

function summary(image, r) {
  const lines = [`### Escaneo de ${image} (${r.os}): ${r.total} hallazgos, ${r.blocking.length} bloqueantes, ${r.excepted.length} con excepción aprobada`, '', '| Capa | Severidad | Fix | Cantidad |', '|---|---|---|---|'];
  for (const [k, n] of Object.entries(r.counts).sort()) lines.push(`| ${k.split('|').join(' | ')} | ${n} |`);
  for (const f of r.blocking) lines.push(`- **BLOQUEA** ${f.id} ${f.severity} ${f.pkg}@${f.version} → ${f.fixed} (${f.path || f.cls})${f.pending ? ` — ${f.pending}` : ''}`);
  for (const f of r.excepted) lines.push(`- Excepción aprobada por ${f.exception.approvedBy} hasta ${f.exception.expires}: ${f.id} ${f.pkg}@${f.version}`);
  for (const f of r.criticalUnfixed) lines.push(`- CRITICAL sin fix: ${f.id} ${f.pkg}@${f.version}${r.unassessed.includes(f) ? ' — **sin evaluación de aplicabilidad registrada**' : ' (evaluación registrada)'}`);
  return lines.join('\n');
}

function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
  for (const k of ['report', 'image', 'exceptions']) if (!args[k]) throw new PolicyInputError(`falta --${k}`);
  if (!IMAGES.includes(args.image)) throw new PolicyInputError('--image debe ser runtime o migrate');
  const result = evaluate(JSON.parse(readFileSync(args.report, 'utf8')), args.image, parsePolicyFile(JSON.parse(readFileSync(args.exceptions, 'utf8'))));
  const out = summary(args.image, result);
  console.log(out);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${out}\n\n`);
  for (const f of result.unassessed) console.log(`::warning title=Trivy ${args.image}::CRITICAL sin fix sin evaluación registrada: ${f.id} ${f.pkg}@${f.version}`);
  if (result.blocking.length) {
    for (const f of result.blocking) console.log(`::error title=Trivy ${args.image}::${f.id} ${f.severity} ${f.pkg}@${f.version} tiene fix ${f.fixed}${f.pending ? ` (${f.pending})` : ''}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (err) {
    console.error(`${err.name}: ${err.message}`);
    process.exitCode = 2;
  }
}
