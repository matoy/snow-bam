import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    include: ['src/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
    // Shared by every file so that results do not depend on which one runs first
    env: {
      APP_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      SESSION_SECRET: 'api-test-session-secret-minimum-32-characters',
      BOOTSTRAP_ADMIN_EMAIL: 'admin@example.com',
      BOOTSTRAP_ADMIN_PASSWORD: 'AdminPassword123!',
    },
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        'src/test/**',
        'src/**/types.ts',
        'src/server.ts',
        'src/db/run-migrate.ts',
        'src/db/reencrypt-secrets.ts',
      ],
      thresholds: {
        lines: 84,
        statements: 82,
        functions: 82,
        branches: 67,
      },
    },
  },
});
