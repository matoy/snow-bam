import { defineConfig } from 'vitest/config';
import baseConfig from './vitest.config.js';

// Stryker only needs the fast, database-free unit tests that exercise the mutated modules.
export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    include: [
      'src/services/diagram/matching.test.ts',
      'src/services/diagram/scope.test.ts',
      'src/services/downtime/change-resolution.test.ts',
      'src/security/crypto.test.ts',
      'src/services/backup/restore.test.ts',
    ],
    fileParallelism: true,
  },
});
