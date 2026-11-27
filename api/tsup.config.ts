import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  sourcemap: true,
  clean: true,
  // shared là TS thuần trong workspace → bundle thẳng vào dist
  noExternal: ['@app/shared'],
});
