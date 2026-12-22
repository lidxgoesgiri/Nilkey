import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['{sdk,action,backend}/src/**/*.test.ts', 'scripts/**/*.test.ts'] },
});
