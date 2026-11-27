import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    env: {
      LLM_PROVIDER: 'mock',
      DATA_SOURCE: 'memory',
      JWT_SECRET: 'test-secret-test-secret-test-secret',
      DEMO_MODE: 'true',
      TZ: 'UTC',
    },
  },
});
