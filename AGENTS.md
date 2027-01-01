# Instructions pour les assistants IA

Ce fichier s'adresse à un assistant IA (Claude Code, Codex, Cursor…) à qui un utilisateur a demandé d'installer ce projet. Lis-le en entier avant d'agir.

## Le projet

`ecampus-open` est un tableau de bord personnel pour eCampus (Moodle). Une installation = un utilisateur, avec son propre token. Deux modes d'installation : **Cloudflare Workers** (par défaut, plan gratuit, sans serveur) ou **Docker** (pour qui a un serveur). Voir `README.md`.

## Règles

- **Ne demande jamais le token eCampus, ni l'identifiant et le mot de passe de l'établissement** (connexion automatique, notes), et ne les écris nulle part : l'utilisateur les saisit lui-même dans l'appli (écran du premier lancement, ou Réglages). Ne les teste pas à sa place.
- **Ne demande pas non plus le token Cloudflare de la mise à jour en un clic** : l'utilisateur le colle lui-même, dans `npm run setup` lancé dans son terminal ou dans l'appli (Réglages). Avec `--yes`, l'assistant ne le demande pas.
- **Ne fais jamais passer un secret en argument de commande** ni dans une sortie : mot de passe de l'appli par l'entrée standard ou un fichier temporaire supprimé ensuite (`npx wrangler secret put APP_PASSWORD < fichier`). Ne l'affiche pas.
- Le mot de passe de l'appli (`APP_PASSWORD`) est choisi **par l'utilisateur** : demande-le-lui, ou propose d'en générer un fort et donne-le-lui une seule fois.
- Avant de déployer sur son compte Cloudflare, dis-lui ce que tu vas faire (création d'un Worker nommé `ecampus`) et attends son accord.
- Ne modifie pas le code pour installer. Seuls `wrangler.toml` (`ECAMPUS_URL`, `name`, `[vars]`), `.env` (mode Docker) et les secrets changent ; l'assistant d'installation (`npm run setup`) écrit lui-même ces valeurs.

## Installer avec l'assistant (méthode à préférer)

`npm run setup` fait tout (dépendances, connexion Cloudflare, adresse eCampus, déploiement, mot de passe, vérification) et explique chaque panne en français. `npm run setup -- --docker` fait l'équivalent pour Docker. Les étapes manuelles plus bas ne servent que si l'assistant ne peut pas être utilisé.

1. Lance d'abord `npm run setup -- --check` : il ne modifie rien et dit ce qui manque.
2. Dis à l'utilisateur ce qui va se passer (création d'un Worker nommé `ecampus`) et attends son accord, comme plus haut.
3. Le plus simple et le plus sûr : l'utilisateur lance `! npm run setup` dans ce terminal. Il répond lui-même aux questions (connexion Cloudflare dans le navigateur, mot de passe de l'appli tapé sans écho ou généré) : tu ne vois jamais le mot de passe.
4. Sans terminal interactif : `npm run setup -- --yes --url <adresse> --password-file <fichier temporaire>` (supprime le fichier ensuite). **Le mot de passe ne passe jamais en argument** (l'assistant le refuse). `--password-file` remplace un mot de passe déjà défini : ne l'utilise pas sur une installation qui marche sans l'accord de l'utilisateur. Sans `--password-file`, `--yes` génère un mot de passe et l'affiche une fois (seule exception à « ne l'affiche pas », parce que l'utilisateur en a besoin) : donne-le à l'utilisateur, ne l'écris nulle part. Si un Worker du même nom existe, l'assistant s'arrête : relance avec `--update` (installation à mettre à jour) ou `--name` (autre nom), après avoir demandé à l'utilisateur.
5. Quand l'assistant échoue, il explique la cause et les étapes : suis-les, ne réessaie pas en boucle. Une panne inconnue affiche les dernières lignes de la commande : montre-les à l'utilisateur.
6. L'assistant ne demande jamais le token eCampus : l'utilisateur le saisit dans l'appli.

## Installation à la main sur Cloudflare Workers

Prérequis (mode Cloudflare) : Node.js 24 ou plus, un compte Cloudflare gratuit. Vérifie avec `node -v`.

Astuce : `WRANGLER_HIDE_BANNER=true` devant les commandes `npx wrangler` supprime le bandeau publicitaire qui les encombre.

1. `npm install`. Si npm signale des scripts bloqués (esbuild, workerd) : `npm install-scripts approve esbuild workerd`, puis `npm install` à nouveau.
2. `npx wrangler whoami`. S'il affiche déjà un compte, **saute le login**. Sinon `npx wrangler login` : l'utilisateur s'authentifie dans le navigateur.
3. Si l'eCampus de l'utilisateur n'est pas `https://ecampus.paris-saclay.fr`, change `ECAMPUS_URL` dans `wrangler.toml`.
4. **Vérifie qu'aucun Worker du même nom n'existe déjà**, sinon le déploiement l'écraserait sans prévenir : `npx wrangler deployments list` (nom du dossier de config, `ecampus` par défaut). L'erreur « This Worker does not exist » (code 10007) est le bon résultat. Si un Worker existe, dis-le à l'utilisateur et change `name` dans `wrangler.toml` avec lui.
5. `npm run deploy`. La commande affiche l'adresse de l'appli (`https://ecampus.<sous-domaine>.workers.dev`).
   - Erreur « You need to register a workers.dev subdomain » : l'utilisateur doit choisir un sous-domaine dans le tableau de bord Cloudflare (Workers & Pages). Conseille-lui de ne pas y mettre son nom, puis relance.
   - Si son sous-domaine existe déjà et contient son nom, dis-le-lui : il apparaît dans l'adresse de l'appli et se change dans le tableau de bord (Account details, Subdomain), en sachant que ça change toutes ses adresses `workers.dev`.
6. **Mot de passe de l'appli.** Propose-lui le choix : (a) il le saisit lui-même, sans que tu le voies, en lançant dans ce terminal `! npm run password` (la commande le lui demande, puis affiche l'adresse de l'appli) ; (b) tu en génères un fort (24 caractères), tu l'enregistres par l'entrée standard (`npx wrangler secret put APP_PASSWORD < fichier`), tu supprimes le fichier, et tu le lui donnes une seule fois. Ne l'écris dans aucun fichier du projet.
   L'appli prend le secret en compte en quelques secondes, sans redéployer (jusqu'à une minute le temps de la propagation chez Cloudflare). Si `/api/auth/state` répond encore `"configured":false` après deux minutes, relance `npm run deploy` puis revérifie.
7. Donne l'adresse à l'utilisateur (`npm run password` l'affiche une fois le mot de passe défini ; avec l'option (b), c'est toi qui la lui donnes). Il l'ouvre, entre le mot de passe de l'appli, puis se connecte à eCampus : connexion automatique (identifiant et mot de passe de l'établissement, utilisés une fois), ou méthode manuelle décrite dans `docs/utilisation.md`, section « Se connecter à eCampus ».
8. Optionnel, à proposer : le renouvellement automatique du token (case à cocher à la connexion, ou Réglages ; il garde les identifiants chiffrés, à ne cocher que si l'utilisateur le veut), l'emploi du temps (Réglages, Emploi du temps ; pour l'IUT de Vélizy le lien se trouve sur `https://celcat.iut-velizy.uvsq.fr/cal/groups.aspx`) et les notes (Réglages, Notes). Tout se règle dans l'appli, rien à configurer en ligne de commande.
9. Rappelle-lui d'activer la double authentification sur son compte Cloudflare.

## Vérifier

- `curl -s https://ecampus.<sous-domaine>.workers.dev/api/health` doit répondre `{"ok":true}`. Juste après le premier déploiement, une erreur SSL pendant une à deux minutes est normale : attends et recommence.
- `https://…/api/auth/state` doit répondre `"required":true,"configured":true`. Si `configured` vaut `false`, le secret `APP_PASSWORD` manque.
- La première synchro démarre toute seule après la saisie du token (environ une minute).

## Installation à la main sur un serveur (Docker)

Pour un utilisateur qui a son propre serveur (VPS, Raspberry Pi, NAS) : `cp .env.example .env`, renseigner `ECAMPUS_URL` et `APP_PASSWORD` (obligatoire : `docker compose up` s'arrête sans), puis `docker compose up -d --build`. L'appli écoute sur le port 3000 ; il faut du HTTPS devant (reverse proxy ou tunnel) pour l'installation sur téléphone et les notifications. Vérifie avec `curl -s http://127.0.0.1:3000/api/health` (réponse `{"ok":true}`). Il n'y a que ces deux modes d'installation : Cloudflare Workers et Docker.

## Mettre à jour une installation

À la demande de l'utilisateur, jamais de ta propre initiative. Cloudflare : `git pull`, `npm install`, `npm run deploy` (le Worker garde sa base : token, réglages, notes). Docker : `git pull` puis `docker compose up -d --build` (le volume `ecampus-data` garde les données ; n'utilise jamais `docker compose down -v`). Les évolutions de la base s'appliquent toutes seules au démarrage. Si l'appli refuse de démarrer avec « migration N en échec » ou « plus récente que ce code », lis le message au lieu de réessayer, et ne supprime ni la base ni le volume. Un retour à une version plus ancienne n'est pas supporté : à partir de la 1.1.0 l'appli refuse de démarrer sur une base plus récente, la 1.0.0 n'a pas cette protection.

## Si tu dois modifier le code

- `core/` est le fonctionnement commun à la version web et à l'appli Android ; `server/` est propre au web (Node et Workers) ; `node/` et `worker/` sont ses deux entrées ; `ui/` contient les écrans Svelte communs ; `web/` ce que l'interface web a en propre ; `mobile/` est l'appli Android. Une correction de logique se fait dans `core/`, jamais en double ; ce qui diffère passe par un port de `core/runtime.mjs`, ou par `$plateforme` pour un écran.
- Base de données : ne modifie jamais `SCHEMA` (`core/schema.mjs`). Toute évolution s'ajoute à `MIGRATIONS` (`server/schema.mjs` pour le web, `mobile/local/schema.mjs` pour Android, numérotations séparées) avec le numéro suivant, avec un test dans `test/migrations.test.mjs`. Une migration déjà publiée, même dans une version de développement (`X.Y.Z-dev.N`), ne change plus : une correction est une migration de plus.
- Assistant d'installation : `scripts/setup-lib.mjs` (parties pures, testées dans `test/setup-lib.test.mjs`) et `scripts/setup-run.mjs` (étapes, testées avec de faux `npx`/`npm`/`docker` dans `test/setup-flow.test.mjs`). Toute nouvelle panne connue s'ajoute à `RULES` de `setup-lib.mjs` avec un exemple réel de sortie dans `test/setup-lib.test.mjs`.
- Tests : `npm test` (cœur), `npm run test:worker` (Worker complet sous workerd local, avec un faux eCampus). Les deux doivent passer.
- Aucune donnée personnelle dans le dépôt : les tests utilisent des données inventées (`scripts/mock-moodle.mjs`).
