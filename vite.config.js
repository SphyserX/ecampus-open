import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// ui/ : écrans partagés avec l'appli Android ; ce qui diffère leur vient de « $plateforme ».
export default defineConfig({
  root: 'web',
  resolve: { alias: { $plateforme: fileURLToPath(new URL('./web/src/plateforme.js', import.meta.url)) } },
  plugins: [svelte()],
  // Date de construction, affichée dans les réglages pour savoir quelle version tourne sur l'appareil.
  define: { __BUILD__: JSON.stringify(new Date().toISOString()) },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
  server: { port: 5173, fs: { allow: ['..'] }, proxy: { '/api': 'http://127.0.0.1:3000' } },
});
