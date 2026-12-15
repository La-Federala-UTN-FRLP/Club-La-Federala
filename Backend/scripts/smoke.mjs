
// Esto es un Script de prueba rápida para verificar que la API responde correctamente
// Sino tengo que tirar 4 comandos curl a mano o usar postman y es muy lento

const BASE = process.env.API_URL ?? 'http://localhost:3000/api';
const EMAIL = process.env.SMOKE_EMAIL ?? '';
const PASSWORD = process.env.SMOKE_PASSWORD ?? '';
const ORIGIN = process.env.FRONTEND_URL ?? 'http://localhost:5173';

if (!EMAIL || !PASSWORD) {
  console.error('Definir SMOKE_EMAIL y SMOKE_PASSWORD en el entorno y ejecutar: node scripts/smoke.mjs');
  process.exit(1);
}

// Cabeceras que exige la protección CSRF en los requests que modifican estado.
const csrf = { Origin: ORIGIN, 'X-CSRF-Protection': '1' };
const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { ...csrf, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
const Cookie = login.headers.getSetCookie().find((c) => c.startsWith('__session='))?.split(';')[0];
if (!login.ok || !Cookie) {
  console.error(`[ERROR] POST /auth/login -> status ${login.status}`);
  process.exit(1);
}

const endpoints = ['lotes', 'inmobiliarias', 'reservas', 'ventas'];

const getCount = (json) => {
  if (Array.isArray(json)) return json.length;
  if (Array.isArray(json?.data)) return json.data.length;
  if (Array.isArray(json?.data?.items)) return json.data.items.length;
  return -1;
};

for (const ep of endpoints) {
  const res = await fetch(`${BASE}/${ep}`, { headers: { Cookie } });
  const json = await res.json().catch(() => ({}));
  const count = getCount(json);
  if (res.ok && count >= 0) console.log(`[OK] GET /${ep} -> ${count} ítems`);
  else console.error(`[ERROR] GET /${ep} -> status ${res.status}`, json);
}

// No dejar abierta la sesión de la prueba.
await fetch(`${BASE}/auth/logout`, { method: 'POST', headers: { ...csrf, Cookie } });
