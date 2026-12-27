import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/rules/**', 'tests/e2e/**'],
    environment: 'node',
    include: ['tests/**/*.test.js'],
  },
});
