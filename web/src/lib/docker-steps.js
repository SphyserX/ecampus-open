// Commandes à lancer pour mettre à jour une installation Docker. Une version dev s'installe depuis son étiquette ; le dépôt
// quitte alors la branche main, qu'il faut reprendre pour la stable suivante.
import { parseVersion } from '../../../core/version.mjs';

const isDev = (v) => !!parseVersion(v)?.dev;

export function dockerSteps(current, latest) {
  const get = isDev(latest) ? ['git fetch --tags', `git checkout v${latest}`] : isDev(current) ? ['git checkout main', 'git pull'] : ['git pull'];
  return [...get, 'docker compose up -d --build'];
}
