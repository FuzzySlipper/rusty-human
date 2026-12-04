import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

/**
 * Library build for embedding:
 *   import { createHuman, PARAMS, PRESETS } from 'parahuman';
 * `three` stays external so the host app owns the renderer/version.
 */
export default defineConfig({
  build: {
    target: 'es2022',
    sourcemap: true,
    lib: {
      entry: `${root}src/core/index.ts`,
      name: 'Parahuman',
      formats: ['es'],
      fileName: () => 'parahuman.js',
    },
    rollupOptions: { external: ['three'] },
  },
});
