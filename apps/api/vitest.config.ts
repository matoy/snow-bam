import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    include: ['src/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
    coverage: {
      provider: 'v8',
      include: ['src/security/**/*.ts', 'src/services/**/*.ts', 'src/connectors/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/types.ts',
        'src/services/diagram.service.ts',
        'src/services/sync.service.ts',
      ],
      thresholds: {
        lines: 75,
        statements: 75,
        functions: 70,
        branches: 65,
      },
    },
  },
});
