import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative paths, because GitHub Pages serves the game from /<repository>/.
  base: './',
  // The licenses of the bundled libraries and fonts ask to go along with them.
  build: { chunkSizeWarningLimit: 1000, license: { fileName: 'licenses.md' } },
  test: { include: ['tests/*.test.ts'] },
});
