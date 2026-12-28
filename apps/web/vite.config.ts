import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { shopWorker } from './shop-worker';

const proxy = (target: string, prefix: RegExp) => ({
  target,
  changeOrigin: true,
  rewrite: (path: string) => path.replace(prefix, ''),
});

export default defineConfig({
  plugins: [react(), shopWorker()],
  // The shop computer has its own page, so it loads only what it needs to work without internet.
  build: { rolldownOptions: { input: ['index.html', 'shop/index.html'] } },
  server: {
    proxy: {
      '/api': proxy('http://localhost:3000', /^\/api/),
      '/fake': proxy('http://localhost:4000', /^\/fake/),
    },
  },
});
