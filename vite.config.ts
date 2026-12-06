import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { cpSync } from 'node:fs';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  base: './',
  plugins: [{
    name: 'character-study-example',
    writeBundle({ dir }) {
      // The portable report uses relative links and can also open directly
      // from the checkout. Preserve its layout in the built studio.
      const study = 'examples/characters';
      if (dir) cpSync(resolve(root, study), resolve(dir, study), { recursive: true });
    },
  }],
  resolve: {
    alias: {
      '@core': `${root}src/core`,
      '@studio': `${root}src/studio`,
    },
    dedupe: ['three'],
  },
  server: { port: 5180, strictPort: true },
  build: {
    target: 'es2022', sourcemap: true,
    rollupOptions: { input: { studio: root + 'index.html', comparison: root + 'comparison.html' } },
  },
});
