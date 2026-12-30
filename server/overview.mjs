// Ce que le web ajoute à la vue d'ensemble (/api/overview) : mise à jour du serveur, renouvellement du token, notes.
import { rt } from '../core/runtime.mjs';
import { VERSION } from './version.mjs';
import { updateInfo, getChannel, channelAvailable } from './update.mjs';
import { updateStatus } from './selfupdate.mjs';
import { notesEnabled, notesSource, hasStoredCredentials } from './scodoc.mjs';
import { renewState } from './renew.mjs';

export const syncMinutes = () => Math.max(15, Number(rt.env.SYNC_MINUTES) || 45);
export const overview = async () => ({
  version: VERSION,
  update: updateInfo(),
  updateChannel: { value: getChannel(), available: channelAvailable() },
  selfUpdate: updateStatus(),
  setup: { scodoc: notesEnabled(), notesFrom: notesSource(), renew: { ...renewState(), stored: hasStoredCredentials() } },
  sync: { everyMinutes: syncMinutes() },
});
