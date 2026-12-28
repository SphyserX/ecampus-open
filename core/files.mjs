import { siteUrl } from './moodle.mjs';

// Seules les URLs de fichiers d'eCampus passent par le relais (serveur sur le web, fichier téléchargé dans l'appli Android).
export function isEcampusFile(u) {
  try {
    const url = new URL(u);
    return url.origin === new URL(siteUrl()).origin && /^\/(webservice\/)?pluginfile\.php\//.test(url.pathname);
  } catch { return false; }
}

export const proxyUrl = (u) => `/api/file?u=${encodeURIComponent(u)}`;
