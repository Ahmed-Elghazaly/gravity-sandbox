import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Canvas drawing and DOM wiring are exercised by the Playwright tests in
      // e2e/; the physics, scenes and pure helpers they call are covered here.
      exclude: ['src/main.ts', 'src/ui/App.ts', 'src/ui/downloads.ts', 'src/render/**', 'src/scenes/de421State.ts'],
      thresholds: { lines: 95, functions: 95, branches: 88, statements: 95 },
    },
  },
});
