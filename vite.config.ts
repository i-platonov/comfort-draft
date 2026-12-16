import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Two pages from one build: the landing page at / (index.html, static) and the design app at
 * /app/ (app/index.html). Both share dist/assets. In dev the app is at /app/ too, so paths
 * behave the same as in production.
 */
export default defineConfig({
  base: '/',
  plugins: [react()],
  server: {
    // Projects opened from a link are fetched from /api/projects/<id>: in development, from the
    // hosted MCP server (npm run mcp:http).
    proxy: { '/api': process.env.COMFORT_DRAFT_API ?? 'http://localhost:3000' },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        landing: resolve(__dirname, 'index.html'),
        app: resolve(__dirname, 'app/index.html'),
      },
    },
  },
});
