import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import legacy from '@vitejs/plugin-legacy';

// WebView la plus ancienne prise en charge (Chrome 114, juin 2023 ; Chromium s'arrête à la version 138 sur Android 8
// et 9, au-dessus de ce seuil) : même valeur que android.minWebViewVersion de capacitor.config.json, en dessous de laquelle
// l'appli affiche webview-ancienne.html. Syntaxe JS ramenée à cette version, et fonctions manquantes
// (Object.fromEntries, replaceAll, .at…) ajoutées d'après leur usage réel (core-js), sans paquet séparé pour d'autres
// navigateurs. Le CSS garde des replis écrits à la main (style.css : vh avant dvh, top/right/bottom/left pour inset).
const MIN_CHROME = 114;

// L'adresse d'eCampus est fixée à la construction : VITE_ECAMPUS_URL (faux eCampus pour les APK de test).
export default defineConfig({
  root: 'app',
  // Écrans partagés avec la version web (../ui) ; ce qui diffère leur vient de « $plateforme ».
  resolve: { alias: { $plateforme: fileURLToPath(new URL('./app/src/plateforme.js', import.meta.url)) } },
  plugins: [svelte(), legacy({ modernTargets: [`chrome >= ${MIN_CHROME}`], modernPolyfills: true, renderLegacyChunks: false })],
  build: { outDir: '../dist', emptyOutDir: true },
  define: { __BUILD__: JSON.stringify(new Date().toISOString()) },
});
