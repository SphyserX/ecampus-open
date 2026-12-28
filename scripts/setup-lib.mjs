// Parties pures de l'assistant d'installation (npm run setup) : arguments, validations, lecture des sorties
// de wrangler, explication des pannes. Rien ici ne lance de commande ni ne touche au disque.
import { randomInt } from 'node:crypto';

export const MIN_NODE = 24;
export const ISSUES_URL = 'https://github.com/SphyserX/ecampus-open/issues';

// ---------- Arguments ----------
const VALUE_OPTS = { '--url': 'url', '--name': 'name', '--password-file': 'passwordFile' };
const FLAG_OPTS = { '--docker': 'docker', '--yes': 'yes', '-y': 'yes', '--check': 'check', '--update': 'update', '--help': 'help', '-h': 'help' };

export function parseArgs(argv) {
  const out = { docker: false, yes: false, check: false, update: false, help: false, url: null, name: null, passwordFile: null, errors: [] };
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].includes('=') ? [argv[i].slice(0, argv[i].indexOf('=')), argv[i].slice(argv[i].indexOf('=') + 1)] : [argv[i], undefined];
    if (/^--(app-)?password$/.test(flag)) {
      if (inline === undefined && argv[i + 1] !== undefined && !argv[i + 1].startsWith('-')) i++; // la valeur donnée n'est ni répétée ni prise pour une option
      out.errors.push("Le mot de passe ne se donne pas en argument de commande (il serait visible dans la liste des processus). Utilise --password-file <fichier>, ou laisse l'assistant te le demander.");
    } else if (Object.hasOwn(FLAG_OPTS, flag) && inline === undefined) {
      out[FLAG_OPTS[flag]] = true;
    } else if (Object.hasOwn(VALUE_OPTS, flag)) {
      const v = inline ?? argv[++i];
      if (v === undefined || v === '' || v.startsWith('--')) out.errors.push(`${flag} demande une valeur (elle est vide ou absente : variable d'environnement non définie ?).`);
      else out[VALUE_OPTS[flag]] = v;
    } else {
      out.errors.push(`Option inconnue : ${argv[i]}`);
    }
  }
  return out;
}

export function nodeOk(version) {
  const m = String(version).match(/^v?(\d+)\./);
  const major = m ? Number(m[1]) : 0;
  return { ok: major >= MIN_NODE, major };
}

// ---------- Valeurs saisies ----------
export function normalizeEcampusUrl(input, { allowPrivate = false } = {}) {
  let s = String(input ?? '').trim();
  if (!s) return { ok: false, reason: "Il faut l'adresse de ton eCampus, par exemple https://ecampus.paris-saclay.fr" };
  if (/[\s"'\\<>`]/.test(s)) return { ok: false, reason: "L'adresse ne doit contenir ni espace ni guillemet." };
  if (!s.includes('://')) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch { return { ok: false, reason: "Cette adresse n'est pas valide. Exemple : https://ecampus.paris-saclay.fr" }; }
  if (u.protocol !== 'https:') return { ok: false, reason: "L'adresse doit commencer par https:// (eCampus est toujours en HTTPS)." };
  if (u.username || u.password) return { ok: false, reason: "L'adresse ne doit pas contenir d'identifiant ni de mot de passe." };
  if (u.search || u.hash) return { ok: false, reason: "L'adresse ne doit pas contenir de ? ni de #. Garde seulement le début, par exemple https://ecampus.paris-saclay.fr" };
  const host = u.hostname;
  if (!allowPrivate && (host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':') || !host.includes('.'))) {
    return { ok: false, reason: "L'adresse doit être un nom de domaine public (comme ecampus.paris-saclay.fr), pas une adresse locale ou numérique : l'appli tourne chez Cloudflare et ne verrait pas ton réseau." };
  }
  const path = u.pathname.replace(/\/+$/, '');
  if (!/^[A-Za-z0-9._~/-]*$/.test(path)) return { ok: false, reason: "Le chemin de l'adresse contient des caractères inhabituels." };
  return { ok: true, url: u.origin + path };
}

export function validatePassword(p) {
  const s = String(p ?? '');
  if (s.length < 12) return { ok: false, reason: 'Il faut au moins 12 caractères : ce mot de passe protège ton token eCampus sur une adresse publique.' };
  if (s.length > 128) return { ok: false, reason: 'Ce mot de passe est trop long (128 caractères au plus).' };
  if (/[\u0000-\u001f\u007f\ufeff]/.test(s)) return { ok: false, reason: 'Le mot de passe contient un caractère de contrôle ou un retour à la ligne. Le fichier doit être en UTF-8 et tenir sur une seule ligne (sous PowerShell : Set-Content -Encoding utf8, pas « > »).' };
  if (s !== s.trim()) return { ok: false, reason: 'Le mot de passe ne doit pas commencer ni finir par une espace.' };
  if (/^\d+$/.test(s) || /^(.)\1+$/.test(s) || /^(password|motdepasse|azerty|qwerty|ecampus|admin)[0-9!]*$/i.test(s)) {
    return { ok: false, reason: 'Ce mot de passe est trop facile à deviner. Prends une phrase longue ou laisse l\'assistant en générer un.' };
  }
  return { ok: true };
}

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export function generatePassword(len = 24) {
  let out = '';
  for (let i = 0; i < len; i++) out += ALNUM[randomInt(ALNUM.length)];
  return out;
}

// ---------- wrangler.toml et .env ----------
const TOML_VALUE = /^[\x20-\x7E]*$/;
const keyRe = (key) => new RegExp(`^(\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*)"([^"\\n]*)"`, 'm');

// Portée d'une clé : « name » est au niveau supérieur (avant le premier [titre]) ; les autres clés sont dans [vars].
// Une ligne de même nom ailleurs (par exemple le « name » d'un binding Durable Object) n'est jamais touchée.
function scopeOf(toml, key) {
  const headers = [...toml.matchAll(/^[ \t]*\[{1,2}[^\]\n]+\]{1,2}[ \t]*(?:#.*)?$/gm)];
  if (key === 'name') return { start: 0, end: headers.length ? headers[0].index : toml.length };
  const v = headers.findIndex((h) => /^[ \t]*\[vars\][ \t]*(?:#.*)?$/.test(h[0]));
  if (v < 0) return { start: 0, end: 0 };
  return { start: headers[v].index + headers[v][0].length, end: headers[v + 1]?.index ?? toml.length };
}

export function readTomlVar(toml, key) {
  const { start, end } = scopeOf(toml, key);
  const m = toml.slice(start, end).match(keyRe(key));
  return m ? m[2] : null;
}

export function setTomlVar(toml, key, value) {
  if (!TOML_VALUE.test(value) || /["\\]/.test(value)) throw new Error(`caractère non autorisé dans la valeur de ${key}`);
  const { start, end } = scopeOf(toml, key);
  const part = toml.slice(start, end);
  if (!keyRe(key).test(part)) throw new Error(`ligne ${key} introuvable dans wrangler.toml (au bon endroit : ${key === 'name' ? 'en haut du fichier' : 'sous [vars]'})`);
  return toml.slice(0, start) + part.replace(keyRe(key), (_, head) => `${head}"${value}"`) + toml.slice(end);
}

export function setEnvVar(env, key, value) {
  if (!/^[A-Z][A-Z0-9_]*$/.test(key)) throw new Error(`nom de variable invalide : ${key}`);
  if (/[\r\n]/.test(value)) throw new Error('caractère non pris en charge dans .env : retour à la ligne');
  if (!/^[A-Za-z0-9._~@%+=:,/-]*$/.test(value)) throw new Error('caractère non pris en charge dans .env : espace ou symbole (lettres, chiffres et . _ - ~ @ % + = : , / seulement)');
  const re = new RegExp(`^${key}=.*$`, 'm');
  if (re.test(env)) return env.replace(re, () => `${key}=${value}`);
  return `${env}${env && !env.endsWith('\n') ? '\n' : ''}${key}=${value}\n`;
}

// Ligne « [adresse:]port:3000 » de docker-compose.yml, l'adresse étant écrite en dur ou tirée de BIND_ADDR.
const PORT_LINE = /^\s*-\s*["']?(?:([\d.]+):|(\$\{BIND_ADDR:\+\$\{BIND_ADDR\}:\}))?(\d{1,5}):3000["']?\s*$/m;
export function composePort(yaml) {
  const p = Number(yaml.match(PORT_LINE)?.[3] ?? 3000);
  return p >= 1 && p <= 65535 ? p : 3000;
}

// Adresse de publication du port ('' : toutes les adresses de la machine).
export function composeBind(yaml, bindAddr) {
  const m = yaml.match(PORT_LINE);
  return m?.[1] ?? (m?.[2] ? bindAddr : '');
}
export const isLoopback = (addr) => /^(127\.\d+\.\d+\.\d+|::1|\[::1\])$/.test(addr);
// Adresse à interroger depuis la machine elle-même.
export function probeHost(addr) {
  if (!addr || addr === '0.0.0.0') return '127.0.0.1';
  const a = addr.replace(/^\[|\]$/g, '');
  return a === '::' ? '[::1]' : a.includes(':') ? `[${a}]` : a;
}

// ---------- Lecture des sorties de commandes ----------
export function isLoggedIn(out, code) {
  if (/not authenticated|not logged in/i.test(out)) return false;
  return code === 0 && /logged in/i.test(out);
}

export function workerState(out, code) {
  if (/\[code: 10007\]|This Worker does not exist/i.test(out)) return 'absent';
  if (code === 0 && !/not authenticated|not logged in/i.test(out)) return 'exists';
  return 'unknown';
}

export function parseSecretNames(out) {
  // Des lignes d'avertissement (« ▲ [WARNING] … ») peuvent entourer le JSON : on cherche le tableau JSON qui s'y trouve.
  // Les débuts de ligne « [ » sont essayés d'abord (le JSON de wrangler est mis en forme), puis tous les crochets.
  const text = String(out);
  const lineStarts = [...text.matchAll(/^[ \t]*\[/gm)].map((m) => m.index + m[0].length - 1);
  const anyStarts = []; const ends = [];
  for (let i = 0; i < text.length && anyStarts.length < 200; i++) if (text[i] === '[') anyStarts.push(i);
  for (let i = text.length - 1; i >= 0 && ends.length < 200; i--) if (text[i] === ']') ends.push(i);
  const starts = [...new Set([...lineStarts.slice(0, 100), ...anyStarts])];
  for (const a of starts) {
    for (const b of ends) {
      if (b < a) continue;
      try {
        const j = JSON.parse(text.slice(a, b + 1));
        if (Array.isArray(j)) return j.map((x) => x?.name).filter((n) => typeof n === 'string');
      } catch { /* pas ce découpage */ }
    }
  }
  return null;
}

export function redact(text) {
  return String(text)
    .replace(/("(?:password|token|secret)[a-z_]*"\s*:\s*)"[^"]*"/gi, '$1"***"')
    .replace(/Bearer\s+\S+/gi, 'Bearer ***')
    .replace(/\b([A-Z0-9_]*(?:PASSWORD|TOKEN|SECRET|KEY)[A-Z0-9_]*)(\s*[=:]\s*)\S+/g, '$1$2***');
}

export function tail(text, n) {
  return String(text).split('\n').filter((l) => l.trim()).slice(-n).join('\n');
}

// ---------- Pannes connues, expliquées ----------
// Du plus précis au plus général : la première règle qui reconnaît le texte l'emporte.
const RULES = [
  ['api-auth', /Authentication error|\[code: 10000\]/i, {
    title: 'Cloudflare refuse l\'accès avec ce compte ou ce jeton',
    why: 'La connexion existe mais Cloudflare n\'accepte pas l\'opération : session expirée, ou jeton d\'API (CLOUDFLARE_API_TOKEN) sans le droit de modifier des Workers.',
    steps: ['Déconnecte puis reconnecte-toi : npx wrangler logout, puis npx wrangler login.', 'Si tu utilises la variable CLOUDFLARE_API_TOKEN, crée un jeton avec le modèle « Edit Cloudflare Workers », ou retire la variable pour passer par npx wrangler login.', 'Relance npm run setup : il reprend où il s\'était arrêté.'],
  }],
  ['multi-account', /More than one account available/i, {
    title: 'Ton identifiant Cloudflare donne accès à plusieurs comptes',
    why: 'Wrangler ne sait pas dans lequel déployer et ne peut pas te le demander dans ce mode.',
    steps: ['Choisis le compte : définis la variable CLOUDFLARE_ACCOUNT_ID avec l\'identifiant du compte voulu (dash.cloudflare.com, Workers & Pages, colonne de droite « Account ID »).', 'Ou ajoute une ligne account_id = "…" en haut de wrangler.toml.', 'Relance npm run setup.'],
  }],
  ['not-authenticated', /not authenticated|not logged in/i, {
    title: 'Tu n\'es pas connecté à Cloudflare',
    why: 'Wrangler (l\'outil de déploiement de Cloudflare) ne connaît pas encore ton compte.',
    steps: ['Lance npx wrangler login : ton navigateur s\'ouvre, clique sur « Allow » (autoriser).', 'Pas de navigateur sur cette machine ? Crée un jeton d\'API (modèle « Edit Cloudflare Workers ») et mets-le dans la variable CLOUDFLARE_API_TOKEN.', 'Relance npm run setup.'],
  }],
  ['subdomain', /register a workers\.dev subdomain/i, {
    title: 'Ton compte Cloudflare n\'a pas encore de sous-domaine workers.dev',
    why: 'Chaque compte choisit un nom une seule fois ; il apparaîtra dans l\'adresse de ton appli (https://ecampus.TON-NOM.workers.dev).',
    steps: ['Ouvre https://dash.cloudflare.com, rubrique « Workers & Pages », et choisis un nom (évite d\'y mettre ton nom de famille).', 'Relance npm run setup.'],
  }],
  ['powershell-policy', /npm\.ps1|running scripts is disabled|exécution de scripts est désactivée/i, {
    title: 'PowerShell bloque les scripts de Node.js',
    why: 'Windows interdit par défaut à PowerShell d\'exécuter des scripts, dont npm.',
    steps: ['Ouvre l\'« Invite de commandes » (cmd) à la place de PowerShell, puis relance npm run setup.', 'Ou autorise-le une fois pour ton compte : Set-ExecutionPolicy -Scope CurrentUser RemoteSigned (réponds O).'],
  }],
  ['docker-permission', /permission denied while trying to connect to the docker daemon|docker\.sock.*permission denied/i, {
    title: 'Ton utilisateur n\'a pas le droit d\'utiliser Docker',
    why: 'Docker est installé mais tourne avec un compte administrateur ; ton compte n\'est pas dans son groupe.',
    steps: ['Linux : sudo usermod -aG docker $USER, puis ferme ta session et rouvre-la.', 'Ou relance la commande avec sudo.', 'Relance ensuite npm run setup -- --docker.'],
  }],
  ['docker-daemon', /Cannot connect to the Docker daemon|docker daemon running|error during connect/i, {
    title: 'Docker est installé mais ne tourne pas',
    why: 'Le programme docker ne trouve pas le service Docker.',
    steps: ['Windows et macOS : lance Docker Desktop et attends que son icône indique « running ».', 'Linux : sudo systemctl start docker.', 'Relance ensuite npm run setup -- --docker.'],
  }],
  ['compose-missing', /'compose' is not a docker command|docker-compose: (command )?not found/i, {
    title: 'Docker Compose n\'est pas installé',
    why: 'L\'installation Docker n\'inclut pas le module « compose », nécessaire pour lancer l\'appli.',
    steps: ['Installe Docker Desktop, ou le paquet docker-compose-plugin sur Linux (voir docs.docker.com/compose/install).', 'Vérifie avec docker compose version, puis relance npm run setup -- --docker.'],
  }],
  ['docker-missing', /docker ?: (command not found|commande introuvable)|'docker' n.est pas reconnu|spawn docker ENOENT/i, {
    title: 'Docker n\'est pas installé',
    why: 'La commande docker est introuvable sur cette machine.',
    steps: ['Installe Docker : Docker Desktop (Windows, macOS) ou Docker Engine (Linux), voir docs.docker.com/get-docker.', 'Pas de serveur à toi ? Le mode Cloudflare ne demande pas Docker : npm run setup (sans --docker).'],
  }],
  ['port-busy', /port is already allocated|EADDRINUSE|address already in use|Bind for .* failed/i, {
    title: 'Le port de l\'appli est déjà utilisé',
    why: 'Un autre programme (ou une ancienne installation) occupe le port que l\'appli veut utiliser.',
    steps: ['Cherche qui l\'occupe : Linux ss -ltnp | grep :3000, macOS lsof -i :3000, Windows netstat -ano | findstr :3000.', 'Arrête-le, ou dans docker-compose.yml, change le 3000 placé juste avant « :3000 » (par exemple « …3001:3000 ») : l\'assistant le relit.', 'Relance npm run setup -- --docker.'],
  }],
  ['disk-full', /ENOSPC|no space left/i, {
    title: 'Le disque est plein',
    why: 'Il n\'y a plus de place pour écrire les fichiers de l\'installation.',
    steps: ['Libère au moins 1 Go (corbeille, téléchargements, docker system prune pour Docker).', 'Relance npm run setup.'],
  }],
  ['npm-permission', /EACCES|EPERM|permission denied, (mkdir|open|rename|unlink)/i, {
    title: 'npm n\'a pas le droit d\'écrire dans ce dossier',
    why: 'Le dossier du projet ou le cache de npm appartient à un autre utilisateur (souvent à cause d\'un ancien « sudo npm »).',
    steps: ['Ne lance jamais npm avec sudo pour ce projet.', 'Place le projet dans ton dossier personnel (pas dans /usr, /opt ni C:\\Program Files).', 'Si le cache npm appartient à root : sudo chown -R $(id -u):$(id -g) ~/.npm, puis relance npm run setup.'],
  }],
  ['node-engine', /EBADENGINE|requires (a )?node/i, {
    title: 'Ta version de Node.js est trop ancienne',
    why: `Cette appli demande Node.js ${MIN_NODE} ou plus récent.`,
    steps: [`Installe Node.js ${MIN_NODE} ou plus : https://nodejs.org (version LTS la plus récente).`, 'Vérifie avec node -v, puis relance npm run setup.'],
  }],
  ['toml-parse', /wrangler\.toml.*(parse|invalid|unexpected)|TOML.*(parse|syntax|invalid|unexpected)|Unexpected character.*(wrangler\.toml|TOML)/i, {
    title: 'Le fichier wrangler.toml est abîmé',
    why: 'Une ligne de la configuration est mal formée (guillemet manquant, caractère étrange).',
    steps: ['Remets la version d\'origine : git checkout wrangler.toml (ou retélécharge le fichier depuis le dépôt).', 'Relance npm run setup : il écrira lui-même les valeurs.'],
  }],
  ['deps-missing', /npx canceled due to missing packages|could not determine executable to run|vite: (command )?not found|command not found: vite/i, {
    title: 'Les dépendances du projet ne sont pas installées',
    why: 'Un outil du projet (vite ou wrangler) est introuvable : npm install n\'a pas été lancé, ou il n\'a pas abouti.',
    steps: ['Lance npm install dans le dossier du projet, puis relance la commande.', 'Ou lance simplement npm run setup : il installe tout lui-même.'],
  }],
  ['network', /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|fetch failed|network request .* failed|getaddrinfo/i, {
    title: 'Pas d\'accès à Internet, ou un site est bloqué',
    why: 'Le script n\'a pas pu joindre un site nécessaire (registre npm, Cloudflare, Docker). Connexion coupée, VPN, proxy d\'entreprise ou pare-feu en cause.',
    steps: ['Vérifie que ton navigateur ouvre https://registry.npmjs.org et https://dash.cloudflare.com.', 'Coupe un moment le VPN ou le proxy, ou configure-le pour npm (npm config set proxy …).', 'Relance npm run setup : il reprend où il s\'était arrêté, rien n\'est refait inutilement.'],
  }],
];

export function explain(output) {
  const text = String(output ?? '');
  if (!text.trim()) return null;
  for (const [id, re, info] of RULES) if (re.test(text)) return { id, ...info };
  return null;
}

// Nom du programme à lancer : seuls npm et npx sont des scripts .cmd sous Windows (docker est un .exe).
export const exeName = (cmd, platform = process.platform) => (platform === 'win32' && (cmd === 'npm' || cmd === 'npx') ? `${cmd}.cmd` : cmd);

// L'adresse d'un Worker est https://<nom>.<sous-domaine>.workers.dev : elle prouve que cette copie a déployé ce nom-là.
export function ownsName(appUrl, name) {
  try { return new URL(String(appUrl).trim()).hostname.startsWith(`${name}.`); } catch { return false; }
}

// Sous Windows, les .cmd passent par un shell : une seule ligne de commande (avec un tableau d'arguments, Node 24 signale DEP0190).
const winQuote = (a) => {
  if (/[%\r\n]/.test(a)) throw new Error(`argument non pris en charge sous Windows : ${JSON.stringify(a)}`); // cmd.exe développerait %VAR%
  return /^[A-Za-z0-9_./:=@+-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '""')}"`;
};
export const shellLine = (cmd, args, platform = process.platform) => [exeName(cmd, platform), ...args.map(winQuote)].join(' ');

// Adresse de l'appli collée par l'utilisateur : schéma ajouté au besoin, chemin et requête retirés.
export function normalizeAppUrl(input) {
  let s = String(input ?? '').trim();
  if (!s || /[\s"'\\<>`]/.test(s)) return null;
  if (!s.includes('://')) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (!['https:', 'http:'].includes(u.protocol) || !u.hostname || u.username || u.password) return null;
    return u.origin;
  } catch { return null; }
}

// Réponses aux questions oui/non : « oui » et « non » doivent être explicites. Une question qui peut détruire quelque chose
// (remplacer un mot de passe) n'agit que sur un oui net ; une question « garder ? » garde sauf non net.
export const isYes = (a) => /^(o|oui|y|yes)$/i.test(String(a ?? '').trim());
export const isNo = (a) => /^(n|non|no)$/i.test(String(a ?? '').trim());

// ---------- Mise à jour en un clic ----------
// Copie de server/tokenlink.mjs (l'assistant ne charge pas le code de l'appli) ; un test vérifie qu'elles sont égales.
export const TOKEN_URL = `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${encodeURIComponent(JSON.stringify([{ key: 'workers_scripts', type: 'edit' }]))}&accountId=*&zoneId=all&name=${encodeURIComponent('ecampus mise à jour')}`;
export const CF_TOKEN_RE = /^[\x21-\x7e]{1,250}$/;

// Secret CF_UPDATE lu par l'appli : { token, account, script }.
export const updateSecret = ({ token, account, script }) => JSON.stringify(account ? { token, account, script } : { token, script });

// Identifiants de compte (32 caractères hexadécimaux) lus dans la sortie de `wrangler whoami`.
export const accountIdsFromWhoami = (out) => [...new Set(String(out).match(/\b[0-9a-f]{32}\b/g) ?? [])];
