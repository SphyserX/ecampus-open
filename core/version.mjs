// Numéros de version du web et d'Android : « X.Y.Z » (stable) ou « X.Y.Z-dev.N » (version de développement qui prépare X.Y.Z, N de
// 1 à 98). Une version dev vient avant sa stable. mobile/android/app/build.gradle refait le calcul de versionCode (un test les compare).
const STABLE = 99;
const FORM = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-dev\.([1-9]\d?))?$/;
const MAX_CODE = 2100000000; // limite d'Android

// { base: 'X.Y.Z', dev: N ou null, parts: [X, Y, Z, N ou 99] }, ou null.
export function parseVersion(s) {
  const m = typeof s === 'string' && s.match(FORM);
  if (!m || Number(m[4]) >= STABLE) return null;
  const [x, y, z] = m.slice(1, 4).map(Number);
  const dev = m[4] ? Number(m[4]) : null;
  return { base: `${x}.${y}.${z}`, dev, parts: [x, y, z, dev ?? STABLE] };
}

// Négatif, nul ou positif, comme pour Array.sort. Les deux numéros doivent être valides.
export function compareVersions(a, b) {
  const p = parseVersion(a), q = parseVersion(b);
  if (!p || !q) throw new Error(`numéro de version invalide : ${p ? b : a}`);
  const i = p.parts.findIndex((n, k) => n !== q.parts[k]);
  return i < 0 ? 0 : p.parts[i] - q.parts[i];
}

// versionCode d'Android : XXYYZZNN.
export function versionCode(s) {
  const v = parseVersion(s);
  const [x, y, z, n] = v?.parts ?? [];
  const code = x * 1000000 + y * 10000 + z * 100 + n;
  if (!v || y > 99 || z > 99 || code > MAX_CODE) throw new Error(`pas de versionCode possible pour ${s}`);
  return code;
}
