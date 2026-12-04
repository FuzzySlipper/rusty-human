import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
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
