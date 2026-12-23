import type { FastifyInstance } from 'fastify';
import { applicationsCatalogRoutes } from './applications/catalog.routes.js';
import { applicationsDetailRoutes } from './applications/detail.routes.js';

export { normalizeCriticalityValue } from './applications/helpers.js';

export async function applicationsRoutes(app: FastifyInstance): Promise<void> {
  await applicationsCatalogRoutes(app);
  await applicationsDetailRoutes(app);
}
