import { closeDb } from './client.js';
import { runMigrations } from './migrate.js';
import { reencryptAllSecrets } from '../services/settings.service.js';

try {
  await runMigrations();
  const result = await reencryptAllSecrets();
  console.info(JSON.stringify({ ok: true, ...result }));
} finally {
  await closeDb();
}
