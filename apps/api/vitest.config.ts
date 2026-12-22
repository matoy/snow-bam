import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
    coverage: {
      provider: 'v8',
      include: ['src/security/**/*.ts', 'src/services/**/*.ts', 'src/connectors/**/*.ts'],
      exclude: ['src/**/*.test.ts'],
    },
  },
});
