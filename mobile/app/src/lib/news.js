// Nouveautés à montrer après une mise à jour. nouveautes.json a une entrée par version stable, remplie au fil des versions dev qui
// la préparent : « 1.1.0-dev.2 » montre donc l'entrée « 1.1.0 ».
import { compareVersions, parseVersion } from '../../../../core/version.mjs';

const base = (v) => parseVersion(v)?.base ?? v;
export const newsFor = (news, version) => news[version] ?? news[base(version)] ?? null;

// Entrées jusqu'à la version installée, la plus récente d'abord. seen : version déjà vue, ou null pour ne rien écarter.
export function newsToShow(news, version, seen) {
  if (!parseVersion(version)) return [];
  const known = parseVersion(seen) ? seen : null;
  if (known && compareVersions(version, known) <= 0) return [];
  return Object.entries(news)
    .filter(([v]) => compareVersions(v, base(version)) <= 0 && (!known || compareVersions(v, known) > 0))
    .sort(([a], [b]) => compareVersions(b, a));
}
