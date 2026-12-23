import type { FastifyInstance } from 'fastify';
import { adminSystemRoutes } from './admin/system.routes.js';
import { adminConnectorsRoutes } from './admin/connectors.routes.js';
import { adminDatabaseRoutes } from './admin/database.routes.js';

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  await adminSystemRoutes(app);
  await adminConnectorsRoutes(app);
  await adminDatabaseRoutes(app);
}
