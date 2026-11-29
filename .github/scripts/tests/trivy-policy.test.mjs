// Política de bloqueo del escaneo de imágenes (.github/scripts/trivy-policy.mjs). Fixtures sintéticos.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { PolicyInputError, evaluate, parsePolicyFile } from '../trivy-policy.mjs';

const vuln = (o) => ({ VulnerabilityID: 'CVE-X', Severity: 'HIGH', PkgName: 'pkg', InstalledVersion: '1.0.0', FixedVersion: '1.0.1', PkgPath: '', ...o });
const report = (os = [], lang = []) => ({
  Metadata: { OS: { Family: 'debian', Name: '12.15' } },
  Results: [{ Class: 'os-pkgs', Vulnerabilities: os }, { Class: 'lang-pkgs', Vulnerabilities: lang }],
});
const ex = (o) => ({ id: 'CVE-X', image: 'migrate', package: 'pkg', version: '1.0.0', reason: 'motivo', removeWhen: 'condición', expires: '2099-12-31', approved: false, ...o });
const policy = (exceptions = [], assessments = []) => parsePolicyFile({ exceptions, assessments });
const appVuln = vuln({ PkgPath: 'app/node_modules/pkg/package.json' });

test('CRITICAL con fix bloquea en cualquier capa; sin fix no bloquea', () => {
  assert.equal(evaluate(report([vuln({ Severity: 'CRITICAL' })]), 'runtime', policy()).blocking.length, 1);
  assert.equal(evaluate(report([vuln({ Severity: 'CRITICAL', FixedVersion: '' })]), 'runtime', policy()).blocking.length, 0);
  assert.equal(evaluate(report([], [vuln({ Severity: 'CRITICAL', PkgPath: 'usr/local/lib/node_modules/npm/node_modules/x/package.json' })]), 'runtime', policy()).blocking.length, 1);
});

test('HIGH con fix bloquea solo en dependencias de la app', () => {
  const base = vuln({ PkgPath: 'usr/local/lib/node_modules/npm/node_modules/undici/package.json' });
  assert.equal(evaluate(report([], [appVuln]), 'runtime', policy()).blocking.length, 1);
  assert.equal(evaluate(report([], [base]), 'runtime', policy()).blocking.length, 0);
  assert.equal(evaluate(report([vuln({})]), 'runtime', policy()).blocking.length, 0, 'HIGH del SO se informa sin bloquear');
  assert.equal(evaluate(report([], [{ ...appVuln, FixedVersion: '' }]), 'runtime', policy()).blocking.length, 0);
});

test('MEDIUM y LOW nunca bloquean, pero se cuentan', () => {
  const r = evaluate(report([vuln({ Severity: 'MEDIUM' })], [vuln({ Severity: 'LOW', PkgPath: 'app/node_modules/uuid/package.json' })]), 'runtime', policy());
  assert.equal(r.blocking.length, 0);
  assert.equal(r.total, 2);
  assert.deepEqual(Object.keys(r.counts).sort(), ['SO|MEDIUM|con fix', 'app|LOW|con fix']);
});

test('excepción: solo aplica aprobada, vigente y para la misma imagen, paquete y versión', () => {
  const r = report([], [appVuln]);
  const approved = { approved: true, approvedBy: 'revisor' };
  assert.equal(evaluate(r, 'migrate', policy([ex(approved)])).excepted.length, 1);
  assert.match(evaluate(r, 'migrate', policy([ex({})])).blocking[0].pending, /pendiente de aprobación/);
  assert.match(evaluate(r, 'migrate', policy([ex({ ...approved, expires: '2020-01-01' })])).blocking[0].pending, /vencida/);
  assert.equal(evaluate(r, 'runtime', policy([ex(approved)])).blocking.length, 1, 'otra imagen');
  assert.equal(evaluate(r, 'migrate', policy([ex({ ...approved, package: 'otro' })])).blocking.length, 1, 'otro paquete');
  const otraVersion = evaluate(report([], [{ ...appVuln, InstalledVersion: '1.0.5' }]), 'migrate', policy([ex(approved)]));
  assert.equal(otraVersion.blocking.length, 1, 'otra versión instalada');
  assert.match(otraVersion.blocking[0].pending, /versión 1\.0\.0, no 1\.0\.5/);
  assert.equal(evaluate(report([], [{ ...appVuln, VulnerabilityID: 'CVE-NUEVA' }]), 'migrate', policy([ex(approved)])).blocking.length, 1, 'vulnerabilidad nueva');
});

test('CRITICAL sin fix: se informa si no tiene evaluación registrada (sin bloquear)', () => {
  const r = report([vuln({ Severity: 'CRITICAL', FixedVersion: '', PkgName: 'zlib1g', VulnerabilityID: 'CVE-Z' })]);
  const sin = evaluate(r, 'runtime', policy());
  assert.equal(sin.blocking.length, 0);
  assert.equal(sin.unassessed.length, 1);
  const con = evaluate(r, 'runtime', policy([], [{ id: 'CVE-Z', image: 'runtime', package: 'zlib1g', applicability: 'no aplica', reviewed: '2026-11-29' }]));
  assert.equal(con.unassessed.length, 0);
  assert.equal(evaluate(r, 'migrate', policy([], [{ id: 'CVE-Z', image: 'runtime', package: 'zlib1g', applicability: 'x', reviewed: '2026-11-29' }])).unassessed.length, 1, 'la evaluación es por imagen');
});

test('archivo de excepciones o evaluaciones inválido se rechaza', () => {
  for (const data of [{}, { exceptions: [{}] }, { exceptions: [ex({ image: 'otra' })] }, { exceptions: [ex({ expires: 'mañana' })] },
    { exceptions: [ex({ approved: 'si' })] }, { exceptions: [ex({ approved: true })] }, { exceptions: [ex({ version: '' })] },
    { exceptions: [ex({ removeWhen: undefined })] }, { exceptions: [], assessments: [{ id: 'X' }] },
    { exceptions: [], assessments: [{ id: 'X', image: 'runtime', package: 'p', applicability: 'a', reviewed: 'ayer' }] }]) {
    assert.throws(() => parsePolicyFile(data), PolicyInputError);
  }
});

test('reporte inválido o vacío falla en lugar de pasar', () => {
  for (const r of [null, {}, { Results: [] }, { Metadata: { OS: { Family: 'debian' } } }]) {
    assert.throws(() => evaluate(r, 'runtime', policy()), PolicyInputError);
  }
});

test('el archivo versionado es válido y no aprueba nada por sí solo', async () => {
  const file = JSON.parse(await readFile(new URL('../../trivy/exceptions.json', import.meta.url), 'utf8'));
  const { exceptions, assessments } = parsePolicyFile(file);
  assert.ok(exceptions.every((e) => e.approved === false), 'las excepciones se aprueban en revisión humana, no en el código');
  assert.ok(assessments.length > 0, 'los CRITICAL sin fix conocidos tienen evaluación registrada');
});

test('CLI: exit 0 sin bloqueantes, 1 con bloqueantes, 2 con entrada inválida', async () => {
  const run = promisify(execFile);
  const script = fileURLToPath(new URL('../trivy-policy.mjs', import.meta.url));
  const dir = await mkdtemp(path.join(os.tmpdir(), 'trivy-policy-'));
  const exceptions = path.join(dir, 'exceptions.json');
  await writeFile(exceptions, JSON.stringify({ exceptions: [] }));
  const exitOf = async (data, image = 'runtime') => {
    const file = path.join(dir, 'report.json');
    await writeFile(file, typeof data === 'string' ? data : JSON.stringify(data));
    try { await run(process.execPath, [script, '--report', file, '--image', image, '--exceptions', exceptions], { env: { ...process.env, GITHUB_STEP_SUMMARY: '' } }); return 0; } catch (e) { return e.code; }
  };
  try {
    assert.equal(await exitOf(report([vuln({ FixedVersion: '' })])), 0);
    assert.equal(await exitOf(report([vuln({ Severity: 'CRITICAL' })])), 1);
    assert.equal(await exitOf('{ no json'), 2);
    assert.equal(await exitOf(report(), 'otra'), 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
