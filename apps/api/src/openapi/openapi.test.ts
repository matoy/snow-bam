import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, signIn, startTestApp, stopTestApp, type ApiCall } from '../test/app.js';
import { API_OPERATIONS } from './catalog.js';
import { buildOpenApiDocument, toOpenApiPath } from './document.js';
import { OPENAPI_FILE, renderOpenApiDocument } from './generate.js';

const SRC_DIR = path.resolve(import.meta.dirname, '..');

/** Reads the route declarations, so that a new route fails this test until it is documented. */
function declaredRoutes(): string[] {
  const files = [
    path.join(SRC_DIR, 'app.ts'),
    ...fs
      .readdirSync(path.join(SRC_DIR, 'routes'), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.routes.ts'))
      .map((file) => path.join(SRC_DIR, 'routes', file)),
  ];
  return files
    .flatMap((file) => [
      ...fs
        .readFileSync(file, 'utf8')
        .matchAll(/app\.(get|post|put|patch|delete)\(\s*'(\/[^']+)'/g),
    ])
    .map(([, method, url]) => `${method!.toUpperCase()} ${url}`)
    .sort();
}

const documented = () => API_OPERATIONS.map((op) => `${op.method.toUpperCase()} ${op.path}`);

describe('OpenAPI document', () => {
  it('documents exactly the routes the API declares', () => {
    expect(documented().sort()).toEqual(declaredRoutes());
    expect(new Set(documented()).size).toBe(API_OPERATIONS.length);
  });

  it('is up to date in docs/openapi.json (run `npm run docs:api`)', () => {
    const committed = fs.readFileSync(OPENAPI_FILE, 'utf8').replace(/\r\n/g, '\n');
    expect(committed).toBe(renderOpenApiDocument());
  });

  it('only references schemas that exist and gives every operation a unique id', () => {
    const document = buildOpenApiDocument();
    const json = JSON.stringify(document);
    const components = (document.components as { schemas: Record<string, unknown> }).schemas;
    const references = [...json.matchAll(/"#\/components\/schemas\/([^"]+)"/g)].map((m) => m[1]!);
    expect(references.length).toBeGreaterThan(0);
    for (const name of references) expect(components, name).toHaveProperty(name);
    expect(json).not.toContain('#/$defs/');

    const ids = API_OPERATIONS.map((op) => {
      const paths = document.paths as Record<string, Record<string, { operationId: string }>>;
      return paths[toOpenApiPath(op.path)]![op.method]!.operationId;
    });
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('describes path parameters, public access and request bodies', () => {
    const paths = buildOpenApiDocument().paths as Record<string, Record<string, JsonOperation>>;

    const binding = paths['/api/v1/environments/{envId}/diagram/nodes/{nodeKey}/binding']!.put!;
    expect(binding.parameters?.map((p) => p.name)).toEqual(['envId', 'nodeKey']);
    expect(binding.requestBody?.required).toBe(true);
    expect(binding.responses).toHaveProperty('403');
    expect(binding.security).toBeUndefined();

    const branding = paths['/api/v1/branding']!.get!;
    expect(branding.security).toEqual([]);
    expect(branding.responses).not.toHaveProperty('401');

    const login = paths['/api/v1/auth/login']!.post!;
    expect(login.description).toContain('25 requests per minute');
    expect(login.responses).toHaveProperty('429');

    const snapshot = paths['/api/v1/admin/db/snapshots']!.post!;
    expect(snapshot.requestBody?.required).toBe(false);
    expect(Object.keys(snapshot.responses)).toContain('201');
    expect(Object.keys(snapshot.responses)).not.toContain('200');

    const exported = paths['/api/v1/admin/db/export']!.get!;
    expect(exported.responses['200']!.content).toHaveProperty('application/gzip');
    expect(exported.parameters?.[0]).toMatchObject({ name: 'includeSecrets', in: 'query' });
  });
});

describe.skipIf(!process.env.DATABASE_URL)('OpenAPI against the running API', () => {
  let app: FastifyInstance;
  let admin: ApiCall;

  beforeAll(async () => {
    app = await startTestApp();
    admin = await signIn(app, ADMIN.email, ADMIN.password);
  });

  afterAll(async () => {
    await stopTestApp(app);
  });

  it('serves the document to global admins only', async () => {
    const res = await admin('GET', '/api/v1/openapi.json');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(buildOpenApiDocument());

    const anonymous = await app.inject({ method: 'GET', url: '/api/v1/openapi.json' });
    expect(anonymous.statusCode).toBe(401);
  });

  it('returns responses that match the documented schemas', async () => {
    const catalog = (await admin('GET', '/api/v1/applications')).json<{
      applications: Array<{ id: string; environments: Array<{ id: string }> }>;
    }>();
    const application = catalog.applications.find((app) => app.environments.length > 0)!;
    const params: Record<string, string> = {
      id: application.id,
      envId: application.environments[0]!.id,
      number: 'CHG0012345',
    };

    const checked = API_OPERATIONS.filter(
      (op) =>
        op.method === 'get' &&
        op.response &&
        [...op.path.matchAll(/:(\w+)/g)].every(([, name]) => name! in params),
    );
    expect(checked.map((op) => op.path)).toEqual(
      expect.arrayContaining([
        '/api/v1/applications/:id',
        '/api/v1/environments/:envId/diagram',
        '/api/v1/downtimes/environments/:envId/preview',
      ]),
    );
    for (const op of checked) {
      const url = op.path.replace(/:(\w+)/g, (_, name: string) => params[name]!);
      const res = await admin('GET', url);
      expect(res.statusCode, url).toBe(200);
      const parsed = op.response!.safeParse(res.json());
      expect(parsed.error?.issues ?? [], url).toEqual([]);
    }
  });
});

interface JsonOperation {
  description: string;
  security?: unknown[];
  parameters?: Array<{ name: string; in: string }>;
  requestBody?: { required: boolean };
  responses: Record<string, { content?: Record<string, unknown> }>;
}
