import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { shopWorker } from './shop-worker';

const proxy = (target: string, prefix: RegExp) => ({
  target,
  changeOrigin: true,
  rewrite: (path: string) => path.replace(prefix, ''),
});

const settings = loadEnv('', fileURLToPath(new URL('../..', import.meta.url)), [
  'API_URL',
  'FAKE_PROVIDER_URL',
]);

export default defineConfig({
  plugins: [react(), shopWorker()],
  // The shop computer has its own page, so it loads only what it needs to work without internet.
  build: { rolldownOptions: { input: ['index.html', 'shop/index.html'] } },
  server: {
    proxy: {
      '/api': proxy(settings['API_URL'] ?? 'http://localhost:3000', /^\/api/),
      '/fake': proxy(settings['FAKE_PROVIDER_URL'] ?? 'http://localhost:4000', /^\/fake/),
    },
  },
});
