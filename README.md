# ecampus-open

Tableau de bord personnel pour eCampus (Moodle) : les devoirs à rendre classés par urgence, le détail de chaque devoir, le dépôt de fichiers, des notes perso, l'agenda, les annonces, et des **notifications** de rappel (Web Push) réglables dans l'appli.

Une installation = **un seul utilisateur** : chacun déploie la sienne avec son propre token eCampus, et personne d'autre n'y a accès. Rien ne passe par un serveur commun.

> **Tu es une IA, ou tu veux en faire installer une ?** Lis [`AGENTS.md`](AGENTS.md). Une ligne suffit à l'utilisateur : « Installe ecampus-open en suivant les instructions de `AGENTS.md` dans ce dépôt. »

Trois façons de l'installer, de la plus simple à la plus technique :

| | Il te faut | Coût |
|---|---|---|
| **Cloudflare Workers** (conseillé) | un compte Cloudflare, un ordinateur pour la mise en place | gratuit |
| Docker | une machine allumée en permanence | selon la machine |
| Node | idem, Node 24 ou plus | selon la machine |

## Installer sur Cloudflare Workers

Une fois en place, plus besoin d'ordinateur : l'appli tourne chez Cloudflare.

1. Crée un compte gratuit sur [dash.cloudflare.com](https://dash.cloudflare.com) (pas de carte bancaire). Dans « Workers & Pages », choisis ton sous-domaine `xxx.workers.dev` quand il le demande. Il apparaîtra dans l'adresse de ton appli : évite d'y mettre ton nom.
2. Installe [Node.js](https://nodejs.org) (version 24 ou plus), puis dans un terminal :

   ```bash
   git clone <adresse de ce dépôt> ecampus-open
   cd ecampus-open
   npm install
   npx wrangler login          # ouvre le navigateur : autorise l'accès
   ```

   Si `npm install` signale des scripts bloqués (esbuild, workerd) : `npm install-scripts approve esbuild workerd`, puis relance `npm install`.

3. Si ton eCampus n'est pas `https://ecampus.paris-saclay.fr`, change `ECAMPUS_URL` dans `wrangler.toml`.
4. Construis et déploie :

   ```bash
   npm run deploy
   ```

   La commande affiche l'adresse `https://ecampus.xxx.workers.dev`. Tant que le mot de passe n'est pas défini (étape suivante), l'appli refuse tout accès.
5. Choisis le mot de passe de ton appli (elle est publique sur Internet : sans lui, personne ne peut entrer, pas même toi) :

   ```bash
   npx wrangler secret put APP_PASSWORD
   ```

6. Ouvre l'adresse, entre le mot de passe, puis colle ton token eCampus (voir plus bas). La première synchro démarre toute seule.
7. Installe l'appli sur le téléphone (Chrome sur Android : menu, « Installer l'application ») et active les notifications dans Réglages.

### Le faire faire par une IA

Si tu utilises Claude Code, Codex ou un assistant équivalent, une ligne suffit (le détail est dans [`AGENTS.md`](AGENTS.md)) :

> Clone ce dépôt, puis installe-le sur mon compte Cloudflare en suivant `AGENTS.md`.

Ou, pour lui donner toute la marche à suivre d'un coup :

> Installe ce projet sur mon compte Cloudflare Workers en suivant le README, section « Installer sur Cloudflare Workers ». Lance `npm install`, puis `npx wrangler login` (je m'authentifie dans le navigateur), demande-moi le mot de passe à utiliser pour `APP_PASSWORD` et puis lance `npm run deploy` et, une fois le Worker créé, enregistre-le avec `npx wrangler secret put APP_PASSWORD` sans l'afficher. Ne me demande jamais mon token eCampus : je le collerai moi-même dans l'appli. À la fin, donne-moi l'adresse de l'appli.

## Obtenir ton token eCampus

Le token est une clé qui permet à l'appli de lire ton compte eCampus (et de déposer des fichiers si tu le demandes). **Garde-le secret** : il donne accès à ton compte.

1. Sur eCampus : ton profil, Préférences, **Clés de sécurité** (`…/user/managetoken.php`). Copie la clé du service « Moodle mobile web service ».
2. Colle-la dans l'appli : écran qui s'ouvre au premier lancement, ou Réglages, Token eCampus.

Si ce service n'apparaît pas, `node scripts/get-token.mjs` explique comment le récupérer par la connexion de l'application mobile (il faut ouvrir un lien, copier une adresse `moodlemobile://token=…`, puis la coller dans l'appli telle quelle).

Le token est stocké chez toi (base de ton Worker ou de ton serveur) et n'est jamais renvoyé au navigateur. Quand il expire, l'appli le dit (bandeau, notification) : remplace-le dans Réglages. Sa durée de vie dépend de la configuration de ton eCampus.

## Docker

```bash
cp .env.example .env     # puis édite ECAMPUS_URL et APP_PASSWORD
docker compose up -d --build
```

L'appli écoute sur le port 3000. Pour recevoir les notifications et installer l'appli sur un téléphone, il faut du **HTTPS** : place un reverse proxy (Caddy, Traefik, nginx) ou un tunnel (Cloudflare Tunnel, Tailscale Funnel) devant. Les données sont dans le volume `ecampus-data`.

## Node

```bash
npm install
cp .env.example .env     # puis édite-le
npm run build
npm start                # http://127.0.0.1:3000
```

## Configuration

Sur Cloudflare : `[vars]` de `wrangler.toml` pour les réglages, `wrangler secret put` pour les secrets. Sur Docker et Node : `.env` ou variables d'environnement.

| Variable | Rôle |
|---|---|
| `ECAMPUS_URL` | adresse de l'instance Moodle, sans `/` final |
| `APP_PASSWORD` | mot de passe de l'appli. **Obligatoire sur Cloudflare** ; facultatif ailleurs (mais indispensable si le serveur est joignable depuis Internet) |
| `ECAMPUS_TOKEN` | token, si tu préfères le mettre en configuration plutôt que dans l'appli |
| `SYNC_MINUTES` | intervalle de synchro, 15 minimum, 45 par défaut |
| `REMINDERS` | rappels de devoirs par défaut (`3d,1d,3h` : jours `d`, heures `h`, minutes `m`) ; modifiables ensuite dans Réglages |
| `ICAL_URL` | flux iCal de l'emploi du temps (Celcat…), facultatif |
| `COURSE_PREFIX` | préfixe des codes de cours (`RT`) pour relier les DS de l'emploi du temps à leur cours |
| `SCODOC_URL`, `UVSQ_USER`, `UVSQ_PASSWORD_B64` | bulletin de notes ScoDoc par le CAS ; facultatif, désactivé sans identifiants. Le mot de passe en base64 : `printf '%s' 'mot de passe' \| base64`. **Ce mot de passe ouvre tout ton compte universitaire** : ne l'active que si tu en as besoin |

## Notifications

Réglages permet de choisir, pour les devoirs et pour les DS et soutenances, **quand** tu es prévenu (de 7 jours à 1 heure avant), et d'activer ou non les alertes de nouveaux devoirs et d'annonces. Une notification n'est jamais envoyée deux fois.

- **Android** : installe l'appli depuis Chrome. Dans Samsung Internet, la demande d'autorisation peut ne pas s'afficher.
- **iPhone** (iOS 16.4 ou plus) : seulement depuis l'appli ajoutée à l'écran d'accueil (Partager, « Sur l'écran d'accueil »), ouverte depuis son icône. **Non testé sur un vrai iPhone** : si ça ne marche pas, ouvre une issue avec la version d'iOS.
- Il faut du HTTPS (Cloudflare l'apporte).

## Limites connues

- **Cloudflare, plan gratuit** : l'appli découpe la synchro en tranches pour rester sous le plafond d'appels par exécution. Testé sur un compte gratuit, avec un faux eCampus (15 cours, 30 devoirs : environ 30 secondes) puis avec un vrai compte étudiant (environ 45 secondes), sans dépasser de limite. Les quotas gratuits sont largement suffisants pour une personne ; les limites évoluent, vérifie-les sur la page des tarifs de Cloudflare.
- **Emploi du temps et ScoDoc** : l'emploi du temps (Celcat de l'IUT) a été testé depuis Cloudflare et fonctionne ; ScoDoc n'a pas été testé depuis Cloudflare. Si le serveur de ton établissement n'envoie pas son certificat intermédiaire et que Cloudflare refuse de s'y connecter, l'agenda ou le bulletin affichent une erreur et le reste fonctionne ; Node et Docker contournent le problème avec le dossier `certs/`.
- **Cloudflare : dépôt de fichiers** limité à 50 Mo par dépôt (réglable par `MAX_UPLOAD_MB` sur Node et Docker).
- Les groupes de TP sont reconnus dans les intitulés (`A1` à `D9`) : un devoir visant un autre groupe que le tien est masqué.
- Conçu pour le Moodle de l'UVSQ / Paris-Saclay ; d'autres Moodle devraient fonctionner pour les devoirs, mais ce n'est pas testé.

## Sécurité

- Mot de passe unique, cookie de session signé (HttpOnly, SameSite), cinq échecs de connexion bloquent les essais pendant dix minutes (quelqu'un qui connaît l'adresse peut donc te bloquer l'accès dix minutes, sans jamais entrer). Déconnexion : efface aussi les copies locales.
- Le token eCampus et le mot de passe ScoDoc ne sont jamais renvoyés au navigateur ni écrits dans les journaux.
- Les fichiers de cours passent par l'appli (le token reste côté serveur) ; les types actifs (HTML, SVG…) sont forcés en téléchargement.
- Les dépôts de fichiers relisent l'état réel d'eCampus avant d'écrire, demandent confirmation et vérifient le résultat ; rien n'est envoyé automatiquement.

## Développement

```bash
npm test                 # tests du cœur (synchro, routes, notifications, chiffrement Web Push)
npm run test:worker      # Worker complet sous workerd local, avec un faux eCampus
node scripts/mock-moodle.mjs   # faux eCampus seul (port 8788, token 0123456789abcdef0123456789abcdef)
```

Le cœur (`src/`) est partagé : `node/` le sert avec SQLite sur disque, `worker/` avec un Durable Object (SQLite intégré à Cloudflare). La synchro est une file de tâches reprenable (`src/sync.mjs`).

## Licence

MIT.
