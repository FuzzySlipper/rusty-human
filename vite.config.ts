import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import { cpSync } from 'node:fs';
import { resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  deletePresetFromDisk,
  readPresetCatalog,
  savePresetToDisk,
} from './cli/preset-store';
import type { PresetDraft } from './src/core/presets';

const root = fileURLToPath(new URL('.', import.meta.url));

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolveBody(text ? JSON.parse(text) : {});
      } catch (error) {
        rejectBody(error);
      }
    });
    req.on('error', rejectBody);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function defaultBodiesApiPlugin(): Plugin {
  return {
    name: 'parahuman-presets-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = (req.url ?? '').split('?')[0] ?? '';
        if (url === '/api/presets' && req.method === 'GET') {
          try {
            const presets = await readPresetCatalog();
            sendJson(res, 200, { ok: true, writable: true, presets });
          } catch (error) {
            sendJson(res, 500, { ok: false, error: (error as Error).message });
          }
          return;
        }
        if (url === '/api/presets' && req.method === 'POST') {
          try {
            const body = (await readJsonBody(req)) as PresetDraft;
            const saved = await savePresetToDisk(body);
            sendJson(res, 200, { ok: true, writable: true, ...saved });
          } catch (error) {
            sendJson(res, 400, { ok: false, error: (error as Error).message });
          }
          return;
        }
        if (url.startsWith('/api/presets/') && req.method === 'DELETE') {
          try {
            const id = decodeURIComponent(url.slice('/api/presets/'.length));
            const deleted = await deletePresetFromDisk(id);
            sendJson(res, 200, { ok: true, writable: true, deleted: id, ...deleted });
          } catch (error) {
            sendJson(res, 400, { ok: false, error: (error as Error).message });
          }
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [
    defaultBodiesApiPlugin(),
    {
      name: 'character-study-example',
      writeBundle({ dir }) {
        // The portable report uses relative links and can also open directly
        // from the checkout. Preserve its layout in the built studio.
        const study = 'examples/characters';
        if (dir) cpSync(resolve(root, study), resolve(dir, study), { recursive: true });
      },
    },
  ],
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
