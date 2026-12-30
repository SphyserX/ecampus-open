// Canal de mise à jour (Réglages) : libellés et texte d'aide, les mêmes sur le web et sur Android.
import { parseVersion } from '../core/version.mjs';

export const CHANNELS = [['stable', 'Stable'], ['dev', 'Dev']];

// version : celle installée. Aucun retour en arrière : une version dev reste en place jusqu'à la stable suivante.
export function channelHint(channel, version) {
  if (channel === 'dev') return 'Nouveautés en avance, bugs possibles';
  return parseVersion(version)?.dev ? `Tu gardes la ${version} jusqu'à la prochaine version stable` : 'Versions testées, conseillées';
}
