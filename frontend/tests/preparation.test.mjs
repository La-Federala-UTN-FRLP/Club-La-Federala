import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createServer } from 'vite';
import { validateHostingEnv } from '../config/hosting.js';

test('Hosting rechaza flags de desarrollo', () => {
  assert.doesNotThrow(() => validateHostingEnv({}));
  for (const flag of ['VITE_REPORTES_MOCK', 'VITE_AUTH_USE_MOCK', 'VITE_RBAC_DISABLE_UI']) {
    assert.throws(() => validateHostingEnv({ [flag]: 'true' }));
    assert.doesNotThrow(() => validateHostingEnv({ [flag]: 'false' }));
  }
});

test('Configura sitio verificado, dist y /api hacia Cloud Run antes del fallback SPA', async () => {
  const config = JSON.parse(await readFile(new URL('../../firebase.json', import.meta.url)));
  assert.equal(config.hosting.public, 'frontend/dist');
  // Gana el primer rewrite que coincide: el orden es parte del contrato.
  assert.deepEqual(config.hosting.rewrites, [
    { source: '/api{,/**}', run: { serviceId: 'federala-staging-api', region: 'southamerica-east1' } },
    { source: '**', destination: '/index.html' },
  ]);
  assert.equal(config.hosting.site, 'la-federala-staging-utn');
  assert.equal(config.hosting.target, undefined);
});

test('Transporte real con fetch simulado, sin red ni datos de staging', async (t) => {
  const server = await createServer({
    configFile: false,
    envDir: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null },
    appType: 'custom',
  });
  const original = globalThis.fetch;
  let response;
  const calls = [];
  globalThis.fetch = async (...args) => { calls.push(args); return response; };
  try {
    const { http } = await server.ssrLoadModule('/src/lib/http/http.js');
    const { getSession, startSession } = await server.ssrLoadModule('/src/lib/auth/session.js');
    const { uploadArchivo, sustituirArchivo, getFileSignedUrl } = await server.ssrLoadModule('/src/lib/api/archivos.js');
    const { exportarReporte, getInventario, getFraccionesReporte } = await server.ssrLoadModule('/src/lib/api/reportes.js');

    startSession();
    await t.test('mismo origen, JSON y cabecera CSRF, sin credenciales en JavaScript', async () => {
      response = new Response('{}');
      await http('/lotes', { method: 'POST', body: { tipo: 'ejemplo' } });
      const [url, options] = calls.at(-1);
      assert.equal(url, '/api/lotes');
      assert.deepEqual(options.headers, { 'Content-Type': 'application/json', 'X-CSRF-Protection': '1' });
      assert.equal(options.body, '{"tipo":"ejemplo"}');
      assert.equal(options.credentials, 'same-origin');
    });
    await t.test('alta y sustitución conservan FormData y boundary del navegador', async () => {
      response = new Response('{"data":{"id":1}}');
      await uploadArchivo(new Blob(['example']), 1, 'IMAGEN');
      let [url, options] = calls.at(-1);
      assert.equal(url, '/api/files');
      assert.ok(options.body instanceof FormData);
      assert.equal(options.body.get('idLoteAsociado'), '1');
      assert.equal(options.body.get('tipo'), 'IMAGEN');
      assert.deepEqual(options.headers, { 'X-CSRF-Protection': '1' });
      response = new Response('{"data":{"id":2}}');
      await sustituirArchivo(1, new Blob(['replacement']));
      [url, options] = calls.at(-1);
      assert.equal(url, '/api/files/1/sustituir');
      assert.ok(options.body instanceof FormData);
      assert.deepEqual(options.headers, { 'X-CSRF-Protection': '1' });
    });
    await t.test('URL firmada se pide a nuestra API con el mismo transporte', async () => {
      const expiresAt = new Date(Date.now() + 300_000).toISOString();
      response = Response.json({ signedUrl: 'https://files.invalid/example', expiresAt });
      assert.deepEqual(await getFileSignedUrl(1), { url: 'https://files.invalid/example', expiresAt });
      assert.equal(calls.at(-1)[0], '/api/files/1/url');
      assert.equal(calls.at(-1)[1].body, '{}');
      assert.equal(calls.at(-1)[1].headers['X-CSRF-Protection'], '1');
    });
    await t.test('reportes reales preservan filtros, señal y catálogo con total', async () => {
      response = new Response('{"data":{"filas":[]}}');
      assert.deepEqual(await getInventario({ fraccion: 2 }), { filas: [] });
      assert.equal(calls.at(-1)[0], '/api/reportes/inventario?fraccion=2');
      assert.ok(calls.at(-1)[1].signal instanceof AbortSignal);
      assert.equal(calls.at(-1)[1].headers['X-CSRF-Protection'], undefined);
      response = new Response('{"fracciones":[{"idFraccion":2,"numero":4}],"total":11}');
      assert.deepEqual(await getFraccionesReporte(), { fracciones: [{ id: 2, numero: 4 }], total: 11 });
    });
    await t.test('403 preserva la sesión y 401 multipart la cierra', async () => {
      response = new Response('{}', { status: 403 });
      assert.equal((await http('/lotes')).status, 403);
      assert.equal(getSession().active, true);
      response = new Response('{}', { status: 401 });
      await assert.rejects(http('/files', { method: 'POST', body: new FormData() }), { status: 401 });
      assert.equal(getSession().active, false);
    });
    await t.test('exportación conserva binario y rechaza HTML y error HTTP', async () => {
      startSession();
      response = new Response('example-binary', { headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="reporte.xlsx"',
      } });
      const result = await exportarReporte('inventario');
      assert.equal(await result.blob.text(), 'example-binary');
      assert.equal(result.nombre, 'reporte.xlsx');
      assert.ok(calls.at(-1)[1].signal instanceof AbortSignal);
      response = new Response('<html/>', { headers: { 'Content-Type': 'text/html' } });
      await assert.rejects(exportarReporte('inventario'), /Excel/);
      response = new Response('{}', { status: 403 });
      await assert.rejects(exportarReporte('inventario'), { statusCode: 403 });
      response = new Response('example-binary', { headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      } });
      response.blob = async () => { throw new DOMException('fixture', 'AbortError'); };
      await assert.rejects(exportarReporte('inventario'), /La exportación tardó demasiado/);
    });
  } finally {
    globalThis.fetch = original;
    await server.close();
  }
});
