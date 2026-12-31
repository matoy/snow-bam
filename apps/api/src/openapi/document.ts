import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  API_OPERATIONS,
  API_TAGS,
  NAMED_SCHEMAS,
  type ApiAccess,
  type ApiOperation,
} from './catalog.js';

type JsonObject = Record<string, unknown>;
type Io = 'input' | 'output';

const API_PACKAGE_JSON = path.resolve(import.meta.dirname, '../../package.json');
const LOCAL_REF = '#/$defs/';
const COMPONENT_REF = '#/components/schemas/';

const ACCESS_TEXT: Record<ApiAccess, string> = {
  public: 'Public.',
  authenticated: 'Requires a session.',
  scoped:
    'Requires a session and a role on the domain, team, application or environment in the path.',
  global_admin: 'Requires a session with the GLOBAL_ADMIN role.',
};

/**
 * Converts Zod schemas to JSON Schema and moves the named ones to `components/schemas`.
 * A schema whose input and output forms differ (defaults, transforms) gets an `…Input` twin.
 */
class SchemaCollector {
  private readonly registry = z.registry<{ id: string }>();
  private readonly definitions = new Map<string, Partial<Record<Io, JsonObject>>>();
  private readonly roots: Array<{ json: JsonObject; io: Io }> = [];

  constructor(named: Map<z.ZodType, string>) {
    for (const [schema, id] of named) this.registry.add(schema, { id });
  }

  convert(schema: z.ZodType, io: Io): JsonObject {
    const json = z.toJSONSchema(schema, {
      io,
      metadata: this.registry,
      unrepresentable: 'any',
    }) as JsonObject;
    delete json.$schema;
    const defs = (json.$defs ?? {}) as Record<string, JsonObject>;
    delete json.$defs;
    for (const [id, def] of Object.entries(defs)) {
      this.definitions.set(id, { ...this.definitions.get(id), [io]: def });
      this.roots.push({ json: def, io });
    }
    this.roots.push({ json, io });
    return json;
  }

  /** Rewrites the references and returns `components/schemas`, sorted by name. */
  finish(): Record<string, JsonObject> {
    const keyOf = (id: string, io: Io): string => {
      const forms = this.definitions.get(id) ?? {};
      const differ =
        forms.input && forms.output && JSON.stringify(forms.input) !== JSON.stringify(forms.output);
      return differ && io === 'input' ? `${id}Input` : id;
    };
    const rewrite = (node: unknown, io: Io): void => {
      if (Array.isArray(node)) return node.forEach((item) => rewrite(item, io));
      if (!node || typeof node !== 'object') return;
      const record = node as JsonObject;
      if (typeof record.$ref === 'string' && record.$ref.startsWith(LOCAL_REF)) {
        record.$ref = COMPONENT_REF + keyOf(record.$ref.slice(LOCAL_REF.length), io);
      }
      Object.values(record).forEach((value) => rewrite(value, io));
    };
    for (const { json, io } of this.roots) rewrite(json, io);

    const components: Record<string, JsonObject> = {};
    for (const [id, forms] of this.definitions) {
      for (const io of ['output', 'input'] as const) {
        const json = forms[io];
        if (json) components[keyOf(id, io)] = json;
      }
    }
    return Object.fromEntries(Object.entries(components).sort(([a], [b]) => a.localeCompare(b)));
  }
}

/** `/a/:id/b` → `/a/{id}/b` */
export function toOpenApiPath(fastifyPath: string): string {
  return fastifyPath.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function pathParameters(fastifyPath: string): JsonObject[] {
  return [...fastifyPath.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => ({
    name: m[1],
    in: 'path',
    required: true,
    schema: { type: 'string' },
  }));
}

function queryParameters(query: z.ZodObject | undefined, schemas: SchemaCollector): JsonObject[] {
  if (!query) return [];
  const json = schemas.convert(query, 'input');
  const properties = (json.properties ?? {}) as Record<string, JsonObject>;
  const required = new Set((json.required as string[] | undefined) ?? []);
  return Object.entries(properties).map(([name, schema]) => {
    const { description, ...rest } = schema;
    return {
      name,
      in: 'query',
      required: required.has(name),
      ...(description ? { description } : {}),
      schema: rest,
    };
  });
}

const ERROR_RESPONSE = { $ref: '#/components/responses/Error' };

function errorResponses(op: ApiOperation): JsonObject {
  const responses: JsonObject = {};
  if (op.body || op.query || op.rawBodyTypes) responses['400'] = ERROR_RESPONSE;
  if (op.access !== 'public') responses['401'] = ERROR_RESPONSE;
  if (op.access !== 'public' || op.method !== 'get') responses['403'] = ERROR_RESPONSE;
  if (op.path.includes(':')) responses['404'] = ERROR_RESPONSE;
  if (op.rateLimitPerMinute) responses['429'] = ERROR_RESPONSE;
  return responses;
}

function successResponse(op: ApiOperation, schemas: SchemaCollector): JsonObject {
  if (op.responseContentType) {
    return {
      description: 'File download',
      content: { [op.responseContentType]: { schema: { type: 'string', format: 'binary' } } },
    };
  }
  return {
    description: op.successStatus === 201 ? 'Created' : 'Success',
    content: {
      'application/json': { schema: op.response ? schemas.convert(op.response, 'output') : {} },
    },
  };
}

function requestBody(op: ApiOperation, schemas: SchemaCollector): JsonObject | undefined {
  if (!op.body && !op.rawBodyTypes) return undefined;
  const content: JsonObject = {
    'application/json': { schema: op.body ? schemas.convert(op.body, 'input') : {} },
  };
  for (const type of op.rawBodyTypes ?? []) {
    content[type] = { schema: { type: 'string', format: 'binary' } };
  }
  const optional = op.body ? op.body.safeParse({}).success && !op.rawBodyTypes : false;
  return { required: !optional, content };
}

function operationId(op: ApiOperation): string {
  return (
    op.method +
    toOpenApiPath(op.path)
      .replace(/[{}]/g, '')
      .split(/[/-]/)
      .filter(Boolean)
      .map((part) => part[0]!.toUpperCase() + part.slice(1))
      .join('')
  );
}

function operation(op: ApiOperation, schemas: SchemaCollector): JsonObject {
  const notes = [op.description, ACCESS_TEXT[op.access]];
  if (op.rateLimitPerMinute) notes.push(`Limited to ${op.rateLimitPerMinute} requests per minute.`);
  const parameters = [...pathParameters(op.path), ...queryParameters(op.query, schemas)];
  const body = requestBody(op, schemas);
  return {
    tags: [op.tag],
    summary: op.summary,
    description: notes.filter(Boolean).join('\n\n'),
    operationId: operationId(op),
    ...(op.access === 'public' ? { security: [] } : {}),
    ...(parameters.length ? { parameters } : {}),
    ...(body ? { requestBody: body } : {}),
    responses: {
      [String(op.successStatus ?? 200)]: successResponse(op, schemas),
      ...errorResponses(op),
    },
  };
}

export function buildOpenApiDocument(): JsonObject {
  const pkg = JSON.parse(fs.readFileSync(API_PACKAGE_JSON, 'utf8')) as { version: string };
  const schemas = new SchemaCollector(NAMED_SCHEMAS);
  const paths: Record<string, JsonObject> = {};
  for (const op of API_OPERATIONS) {
    const key = toOpenApiPath(op.path);
    paths[key] = { ...paths[key], [op.method]: operation(op, schemas) };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Snow-BAM API',
      version: pkg.version,
      description: [
        'REST API used by the Snow-BAM web application. See docs/api.md for the guide.',
        'Authentication uses the HTTP-only session cookie set by OIDC or local sign-in. ' +
          'Browser write requests must come from the application origin ' +
          '(CSRF check on `Origin`, `Referer` and `Sec-Fetch-Site`).',
        'Errors are returned as `{ "error": string, "issues"?: array }`.',
      ].join('\n\n'),
    },
    servers: [{ url: '/' }],
    tags: API_TAGS.map((tag) => ({ ...tag })),
    security: [{ sessionCookie: [] }],
    paths,
    components: {
      securitySchemes: {
        sessionCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: '__Host-snow_bam_session',
          description: 'Named `snow_bam_session` when APP_BASE_URL uses plain HTTP.',
        },
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: { type: 'string' },
            issues: { type: 'array', items: {}, description: 'Validation issues, when any' },
          },
        },
        ...schemas.finish(),
      },
      responses: {
        Error: {
          description: 'Error',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
        },
      },
    },
  };
}
