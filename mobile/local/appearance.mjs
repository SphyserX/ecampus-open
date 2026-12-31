// Mode et thème de couleurs choisis, gardés en base : la WebView écrit localStorage en différé (un choix suivi d'une
// fermeture immédiate serait perdu), et le natif les lit sans ouvrir la WebView. Clés de meta : theme_mode
// (auto, light, dark) et theme_palette (beton, lagon, lavande, rose, encre).
import { getMeta, setMeta } from '../../core/db.mjs';

export const readAppearance = async () => ({ mode: await getMeta('theme_mode'), palette: await getMeta('theme_palette') });
export async function writeAppearance({ mode, palette }) {
  await setMeta('theme_mode', mode);
  await setMeta('theme_palette', palette);
}
