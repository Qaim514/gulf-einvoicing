import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const proxy = (target: string, prefix: RegExp) => ({
  target,
  changeOrigin: true,
  rewrite: (path: string) => path.replace(prefix, ''),
});

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': proxy('http://localhost:3000', /^\/api/),
      '/fake': proxy('http://localhost:4000', /^\/fake/),
    },
  },
});
