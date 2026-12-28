// Publie un message à tous les utilisateurs : bandeau à l'accueil, et notification (appli fermée) en quelques heures.
//   node tools/annonce.mjs "Titre" "Texte" [--lien https://…] [--bouton "Libellé"] [--jusqu 2027-01-31] [--sans-notif]
//   node tools/annonce.mjs --liste | --retirer <id>
// Sans --publier, montre seulement le résultat. Avec, l'envoie sur la branche main du dépôt ecampus-mobile (outil gh connecté).
// Une notification déjà reçue ne se reprend pas ; retirer un message n'enlève que le bandeau.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { cleanMessage } from '../../core/messages.mjs';

const root = new URL('..', import.meta.url).pathname;
const file = `${root}annonces.json`;
const { values: o, positionals: [title, body] } = parseArgs({ allowPositionals: true, options: {
  lien: { type: 'string' }, bouton: { type: 'string' }, jusqu: { type: 'string' }, retirer: { type: 'string' },
  'sans-notif': { type: 'boolean' }, liste: { type: 'boolean' }, publier: { type: 'boolean' } } });
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
const stop = (m) => { console.error(m); process.exit(1); };

let { messages } = JSON.parse(readFileSync(file, 'utf8'));
if (o.liste) { console.log(messages.map((m) => `${m.id} : ${m.title}${m.until ? ` (jusqu'au ${m.until})` : ''}`).join('\n') || 'Aucun message en ligne.'); process.exit(0); }
let what;
if (o.retirer) {
  if (!messages.some((m) => m.id === o.retirer)) stop(`Pas de message « ${o.retirer} ». Voir --liste.`);
  messages = messages.filter((m) => m.id !== o.retirer);
  what = `Message retiré : ${o.retirer}`;
} else {
  if (!title) stop('Usage : node tools/annonce.mjs "Titre" "Texte" [--lien …] [--bouton …] [--jusqu AAAA-MM-JJ] [--sans-notif] [--publier]');
  const slug = title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '');
  const m = { id: `${new Date().toISOString().slice(0, 10)}-${slug}`, title, ...(body && { body }), ...(o.lien && { link: o.lien }), ...(o.bouton && { linkLabel: o.bouton }), ...(o.jusqu && { until: o.jusqu }), notify: !o['sans-notif'] };
  if (!cleanMessage(m)) stop('Message refusé : titre 120 caractères au plus, texte 1000, bouton 40, lien en https://, date AAAA-MM-JJ.');
  if (messages.some((x) => x.id === m.id)) stop(`Le message ${m.id} existe déjà.`);
  messages = [m, ...messages].slice(0, 10);
  what = `Message : ${title}`;
  console.log(JSON.stringify(m, null, 2));
}
if (!o.publier) { console.log(`\nRien n'est publié. Ajoute --publier pour l'envoyer à tous.`); process.exit(0); }
// Les applis installées lisent ce fichier dans le dépôt ecampus-mobile (adresse fixée à la construction de l'APK) : c'est là qu'il est
// publié, par l'API de GitHub. La copie de ce dépôt-ci doit être la même avant l'envoi.
const PATH = 'repos/SphyserX/ecampus-mobile/contents/annonces.json';
const gh = (...a) => JSON.parse(execFileSync('gh', ['api', ...a], { encoding: 'utf8' }));
const online = gh(`${PATH}?ref=main`);
const same = JSON.stringify(JSON.parse(Buffer.from(online.content, 'base64').toString('utf8'))) === JSON.stringify(JSON.parse(readFileSync(file, 'utf8')));
if (!same) stop('annonces.json diffère de celui en ligne : reprendre la version en ligne avant de publier un message.');
const next = `${JSON.stringify({ messages }, null, 2)}\n`;
gh('-X', 'PUT', PATH, '-f', `message=${what}`, '-f', `content=${Buffer.from(next).toString('base64')}`, '-f', `sha=${online.sha}`, '-f', 'branch=main');
writeFileSync(file, next);
git('commit', '-q', '-m', what, '--', 'annonces.json');
console.log(`${what}. En ligne ; reçu en quelques heures. Copie enregistrée ici (commit local à pousser).`);
