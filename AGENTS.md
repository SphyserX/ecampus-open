# Instructions pour les assistants IA

Ce fichier s'adresse à un assistant IA (Claude Code, Codex, Cursor…) à qui un utilisateur a demandé d'installer ce projet. Lis-le en entier avant d'agir.

## Le projet

`ecampus-open` est un tableau de bord personnel pour eCampus (Moodle). Une installation = un utilisateur, avec son propre token. Cible par défaut : **Cloudflare Workers, plan gratuit**. Alternatives : Docker, Node (voir `README.md`).

## Règles

- **Ne demande jamais le token eCampus** et ne l'écris nulle part : l'utilisateur le colle lui-même dans l'appli (écran du premier lancement, ou Réglages, Token eCampus).
- **Ne fais jamais passer un secret en argument de commande** ni dans une sortie : mot de passe de l'appli par l'entrée standard ou un fichier temporaire supprimé ensuite (`npx wrangler secret put APP_PASSWORD < fichier`). Ne l'affiche pas.
- Le mot de passe de l'appli (`APP_PASSWORD`) est choisi **par l'utilisateur** : demande-le-lui, ou propose d'en générer un fort et donne-le-lui une seule fois.
- Avant de déployer sur son compte Cloudflare, dis-lui ce que tu vas faire (création d'un Worker nommé `ecampus`) et attends son accord.
- Ne modifie pas le code pour installer. Seuls `wrangler.toml` (`ECAMPUS_URL`, `[vars]`) et les secrets changent.

## Installation sur Cloudflare Workers

Prérequis : Node.js 24 ou plus, un compte Cloudflare gratuit. Vérifie avec `node -v`.

1. `npm install`. Si npm signale des scripts bloqués (esbuild, workerd) : `npm install-scripts approve esbuild workerd`, puis `npm install` à nouveau.
2. `npx wrangler login` : l'utilisateur s'authentifie dans le navigateur. Vérifie ensuite avec `npx wrangler whoami`.
3. Si l'eCampus de l'utilisateur n'est pas `https://ecampus.paris-saclay.fr`, change `ECAMPUS_URL` dans `wrangler.toml`.
4. `npm run deploy`. La commande affiche l'adresse de l'appli (`https://ecampus.<sous-domaine>.workers.dev`).
   - Erreur « You need to register a workers.dev subdomain » : l'utilisateur doit choisir un sous-domaine dans le tableau de bord Cloudflare (Workers & Pages). Conseille-lui de ne pas y mettre son nom, puis relance.
5. Définis le mot de passe : `npx wrangler secret put APP_PASSWORD`, valeur lue sur l'entrée standard. L'appli le prend en compte après une dizaine de secondes : tant que `/api/auth/state` répond `"configured":false`, attends.
6. Donne l'adresse à l'utilisateur. Il l'ouvre, entre le mot de passe, colle son token (`https://<son eCampus>/user/managetoken.php`, clé du service « Moodle mobile web service » ; sinon `node scripts/get-token.mjs` explique l'autre voie).

## Vérifier

- `curl -s https://ecampus.<sous-domaine>.workers.dev/api/health` doit répondre `{"ok":true}`. Juste après le premier déploiement, une erreur SSL pendant une à deux minutes est normale : attends et recommence.
- `https://…/api/auth/state` doit répondre `"required":true,"configured":true`. Si `configured` vaut `false`, le secret `APP_PASSWORD` manque.
- La première synchro démarre toute seule après la saisie du token (environ une minute).

## Autres installations

- **Docker** : `cp .env.example .env`, renseigner `ECAMPUS_URL` et `APP_PASSWORD`, `docker compose up -d --build`. Il faut du HTTPS devant (reverse proxy ou tunnel) pour les notifications.
- **Node** : `npm install`, `cp .env.example .env`, `npm run build`, `npm start`.

## Si tu dois modifier le code

- `src/` est le cœur partagé par Node et Workers ; `node/` et `worker/` sont les deux entrées ; `web/` est l'interface Svelte.
- Tests : `npm test` (cœur), `npm run test:worker` (Worker complet sous workerd local, avec un faux eCampus). Les deux doivent passer.
- Aucune donnée personnelle dans le dépôt : les tests utilisent des données inventées (`scripts/mock-moodle.mjs`).
