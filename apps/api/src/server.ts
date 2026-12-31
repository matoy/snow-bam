import { buildApp } from './app.js';
import { getEnv } from './config.js';
import { closeDb } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { syncCatalogAndGraphs, syncCentreonCache } from './services/sync.service.js';
import { getConnectorMode } from './services/settings.service.js';
import {
  startBackgroundSchedulers,
  stopBackgroundSchedulers,
} from './services/scheduler.service.js';
import { startHealthCacheSync } from './services/health-cache-sync.js';
import { getBuildInfo } from './services/version.service.js';

async function start() {
  const env = getEnv();
  await runMigrations();

  // Populate initial dataset in mock mode automatically on first boot
  const mode = await getConnectorMode();
  if (mode === 'mock') {
    await syncCatalogAndGraphs(true).catch((err) =>
      console.warn('Initial mock ServiceNow sync warning:', err),
    );
    await syncCentreonCache().catch((err) =>
      console.warn('Initial mock Centreon sync warning:', err),
    );
  }

  const app = await buildApp();
  const stopHealthCacheSync = startHealthCacheSync(app.log);
  await startBackgroundSchedulers(app.log);

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down Snow-BAM');
    stopBackgroundSchedulers();
    await app.close();
    await stopHealthCacheSync();
    await closeDb();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  const build = getBuildInfo();
  await app.listen({ port: env.PORT, host: '0.0.0.0' });
  app.log.info(
    `Snow-BAM API listening on http://0.0.0.0:${env.PORT} (mode: ${mode}, version: ${build.version})`,
  );
}

start().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
