import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  root: 'web',
  plugins: [svelte()],
  // Date de construction, affichée dans les réglages pour savoir quelle version tourne sur l'appareil.
  define: { __BUILD__: JSON.stringify(new Date().toISOString()) },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:3000' } },
});
