import type { FastifyInstance } from 'fastify';
import { requireGlobalAdmin } from '../security/auth.js';
import { buildOpenApiDocument } from '../openapi/document.js';

export async function openApiRoutes(app: FastifyInstance): Promise<void> {
  let document: Record<string, unknown> | undefined;

  app.get('/api/v1/openapi.json', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    document ??= buildOpenApiDocument();
    return document;
  });
}
