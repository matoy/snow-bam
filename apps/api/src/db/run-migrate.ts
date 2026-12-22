import { runMigrations } from './migrate.js';
import { closeDb } from './client.js';

runMigrations()
  .then(async () => {
    console.info('Database migrations completed successfully.');
    await closeDb();
  })
  .catch(async (err) => {
    console.error('Migration failed:', err);
    await closeDb();
    process.exit(1);
  });
