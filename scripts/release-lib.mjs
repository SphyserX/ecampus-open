// Parties pures de `npm run release` : paquet de mise à jour (ecampus-worker.json) et types des fichiers du front.
const TYPES = {
  html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json',
  webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', ico: 'image/x-icon', gif: 'image/gif', txt: 'text/plain', xml: 'application/xml',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', map: 'application/json',
};
export const contentType = (path) => TYPES[path.match(/\.([^./]+)$/)?.[1]?.toLowerCase() ?? ''];

// config : résultat de unstable_readConfig de wrangler (même source que `wrangler deploy`).
export function assembleBundle({ version, config, moduleText, assets }) {
  const a = config.assets ?? {};
  const assetsConfig = Object.fromEntries(Object.entries({
    not_found_handling: a.not_found_handling, run_worker_first: a.run_worker_first, html_handling: a.html_handling,
  }).filter(([, v]) => v !== undefined));
  return {
    format: 1,
    version,
    main_module: 'index.js',
    modules: [{ name: 'index.js', type: 'application/javascript+module', text: moduleText }],
    compatibility_date: config.compatibility_date,
    compatibility_flags: config.compatibility_flags ?? [],
    durable_objects: (config.durable_objects?.bindings ?? []).map((d) => ({ name: d.name, class_name: d.class_name })),
    migrations: (config.migrations ?? []).map((m) => ({ ...m })),
    assets_config: assetsConfig,
    assets: [...assets].sort((x, y) => x.path.localeCompare(y.path)).map((f) => {
      const type = contentType(f.path);
      return { path: f.path, ...(type ? { type } : {}), b64: Buffer.from(f.bytes).toString('base64') };
    }),
  };
}
