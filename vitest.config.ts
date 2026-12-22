import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{sdk,action,backend}/src/**/*.test.ts', 'scripts/**/*.test.ts'],
    // The first test of a file also waits for its imports, which can take long on a busy computer.
    testTimeout: 30_000,
  },
});
