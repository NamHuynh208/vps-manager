import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import mockApi from './mock/api.js';

const DEMO_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; base-uri 'none'";

function demoBuild() {
  return {
    name: 'demo-build',
    apply: 'build',
    transformIndexHtml: {
      // Runs after Vite's base rewriting so /demo/kit.js is not prefixed twice.
      order: 'post',
      handler: (html) => html.replace('href="/favicon.svg"', 'href="/demo/favicon.svg"').replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${DEMO_CSP}" />\n    <script src="/demo/kit.js"></script>\n    <script src="/demo/demo.js"></script>`),
    },
    generateBundle() {
      for (const [fileName, src] of [
        ['favicon.svg', './public/favicon.svg'],
        ['kit.js', './public/demo/kit.js'],
        ['demo.js', './public/demo/demo.js'],
      ]) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(new URL(src, import.meta.url)) });
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: mode === 'demo' ? '/demo/' : '/',
  publicDir: mode === 'demo' ? false : 'public',
  build: mode === 'demo' ? { outDir: 'dist/demo', emptyOutDir: false } : {},
  plugins: [react(), mode === 'mock' && mockApi(), mode === 'demo' && demoBuild()],
  server: {
    proxy: {
      '/api': 'http://localhost:8080',
      '/ws': { target: 'ws://localhost:8080', ws: true },
    },
  },
}));
