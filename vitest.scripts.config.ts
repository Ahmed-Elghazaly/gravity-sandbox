import { defineConfig } from 'vitest/config';

/** For the search scripts in scripts/*.search.ts (`npm run find:assist`). */
export default defineConfig({
  test: { include: ['scripts/**/*.search.ts'], environment: 'node' },
});
