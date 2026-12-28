#!/usr/bin/env node
// Aide pour obtenir le token eCampus par le flux SSO de l'application mobile, quand la page « Clés de sécurité » ne le montre pas.
// Rien n'est écrit sur le disque : le token s'affiche seulement avec --show, à coller ensuite dans l'appli (Réglages, Token eCampus).
// Usage : ECAMPUS_URL=https://ecampus.paris-saclay.fr node scripts/get-token.mjs [--show]
import { randomBytes, createHash } from 'node:crypto';
import { readHidden } from './prompt.mjs';
import { extractToken } from '../server/token.mjs';

const base = (process.env.ECAMPUS_URL || 'https://ecampus.paris-saclay.fr').replace(/\/$/, '');
const passport = randomBytes(8).toString('hex');
const launch = `${base}/admin/tool/mobile/launch.php?service=moodle_mobile_app&passport=${passport}&urlscheme=moodlemobile`;

console.log(`
Récupération du token eCampus
=============================

1. Ouvre ce lien dans ton navigateur (Firefox ou Chrome) :

   ${launch}

2. Avant de te connecter, ouvre les outils de développement (touche F12),
   onglet « Réseau » (Network), et coche « Conserver les journaux » (Persist Logs).

3. Connecte-toi avec ton établissement et tes identifiants.

4. À la fin, le navigateur dit qu'il ne sait pas ouvrir « moodlemobile:// » : c'est normal.
   Dans l'onglet Réseau, clique sur la dernière requête vers launch.php (statut 302),
   puis dans « En-têtes de réponse » copie la valeur de « Location ».
   Elle commence par  moodlemobile://token=...

5. Colle-la ci-dessous. Rien ne s'affiche pendant que tu colles, c'est voulu.
`);

const answer = await readHidden('Adresse ou token : ');
if (!answer) { console.error('Rien reçu.'); process.exit(1); }
let parsed;
try { parsed = extractToken(answer); } catch (e) { console.error(e.message); process.exit(1); }

if (parsed.signature) {
  const expected = createHash('md5').update(base + passport).digest('hex');
  console.log(parsed.signature === expected ? 'Signature : conforme.' : 'Signature : différente de md5(url + passport). Non bloquant.');
}

// Test auprès d'eCampus, sans afficher le token.
const res = await fetch(`${base}/webservice/rest/server.php`, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ wstoken: parsed.token, wsfunction: 'core_webservice_get_site_info', moodlewsrestformat: 'json' }),
});
const info = await res.json().catch(() => ({}));
if (info.exception) { console.error(`eCampus refuse ce token (${info.errorcode}).`); process.exit(1); }
console.log(`OK : connecté à « ${info.sitename} ».`);
if (process.argv.includes('--show')) console.log(`\nToken : ${parsed.token}\n(à coller dans l'appli, Réglages, Token eCampus)`);
else console.log('Relance avec --show pour afficher le token et le coller dans l’appli.');
