// Read-only load test against a running instance: npm run test:load
const BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8080';
const EMAIL = process.env.E2E_ADMIN_EMAIL;
const PASSWORD = process.env.E2E_ADMIN_PASSWORD;
const USERS = positive('LOAD_USERS', 20);
const SECONDS = positive('LOAD_SECONDS', 15);
const MAX_P95_MS = positive('LOAD_MAX_P95_MS', 1000);
const REQUEST_TIMEOUT_MS = 30_000;

function positive(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
}

async function login() {
  if (!EMAIL || !PASSWORD) throw new Error('Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD');
  const response = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: new URL(BASE_URL).origin },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  if (!response.ok) throw new Error(`Login failed with HTTP ${response.status}`);
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
}

async function get(path, cookie) {
  const response = await fetch(`${BASE_URL}/api/v1${path}`, {
    headers: { cookie },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return body;
}

function percentile(sorted, ratio) {
  return sorted[Math.max(0, Math.ceil(sorted.length * ratio) - 1)] ?? 0;
}

const cookie = await login();
const { applications } = JSON.parse(await get('/applications', cookie));
// Measure the heaviest diagram rather than an arbitrary (often empty) environment
const environmentId = (applications ?? [])
  .flatMap((app) => app.environments ?? [])
  .sort((a, b) => (b.componentCount ?? 0) - (a.componentCount ?? 0))[0]?.id;

const paths = ['/applications', '/governance/overview', '/notifications'];
if (environmentId) paths.push(`/environments/${environmentId}/diagram`);
else console.warn('No environment found: diagrams are not measured');

const stats = new Map(paths.map((path) => [path, { durations: [], errors: new Map() }]));
const deadline = performance.now() + SECONDS * 1000;

async function virtualUser(index) {
  for (let turn = index; performance.now() < deadline; turn += 1) {
    const path = paths[turn % paths.length];
    const { durations, errors } = stats.get(path);
    const start = performance.now();
    try {
      await get(path, cookie);
    } catch (error) {
      errors.set(error.message, (errors.get(error.message) ?? 0) + 1);
    }
    durations.push(performance.now() - start);
  }
}

await Promise.all(Array.from({ length: USERS }, (_, index) => virtualUser(index)));

let failed = false;
console.log(`${USERS} concurrent users for ${SECONDS} s, p95 limit ${MAX_P95_MS} ms`);
console.table(
  paths.map((path) => {
    const { durations, errors } = stats.get(path);
    durations.sort((a, b) => a - b);
    const p95 = percentile(durations, 0.95);
    if (durations.length === 0 || errors.size > 0 || p95 > MAX_P95_MS) failed = true;
    return {
      path: path.replace(environmentId, ':id'),
      requests: durations.length,
      'req/s': Math.round(durations.length / SECONDS),
      'p50 ms': Math.round(percentile(durations, 0.5)),
      'p95 ms': Math.round(p95),
      errors: [...errors].map(([message, count]) => `${count}x ${message}`).join(', ') || 0,
    };
  }),
);
if (failed) {
  console.error('Load test failed: errors, no response, or p95 above the limit');
  process.exitCode = 1;
}
