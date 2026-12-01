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
      // Test nào cần giới hạn tạo demo thì tự bật (loadConfig({ DEMO_CLONE_PER_10MIN: '5' }))
      DEMO_CLONE_PER_10MIN: '0',
      TZ: 'UTC',
    },
  },
});
