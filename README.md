# ecampus-open

**Tous tes rendus eCampus au même endroit, avec des rappels sur ton téléphone.**

eCampus (Moodle) cache les échéances dans les cours, et on s'en rend compte la veille. Cette appli les range **par urgence**, te prévient **quand tu veux** (3 jours avant, la veille, 3 heures avant…), et te laisse **déposer tes fichiers** sans rouvrir eCampus. Elle est gratuite, open source, et **c'est toi seul qui la fais tourner** : personne d'autre n'a accès à tes données.

<p align="center">
  <img src="docs/ecran-devoirs.png" width="230" alt="Liste des devoirs à rendre, classés par échéance">
  <img src="docs/ecran-reglages.png" width="230" alt="Réglages des rappels : devoirs, DS, nouveaux devoirs, annonces">
  <img src="docs/ecran-token.png" width="230" alt="Saisie du token eCampus au premier lancement">
</p>

*(Captures avec des données inventées.)*

## Ce que tu as

- **À rendre** : tes devoirs triés par échéance, avec leur état (rendu, brouillon, en retard) et le détail de la consigne.
- **Dépôt de fichiers** depuis l'appli : elle relit l'état réel d'eCampus, te demande confirmation, envoie, puis vérifie que tout est bien arrivé.
- **Rappels réglables** : pour les devoirs et pour les DS et soutenances, de 7 jours à 1 heure avant. Tu choisis aussi si tu veux être prévenu des nouveaux devoirs et des annonces.
- **Agenda** (emploi du temps + échéances), **cours** (fichiers et liens), **annonces** des profs, **notes** (bulletin ScoDoc, facultatif), et **notes perso** sur chaque devoir.
- **Application installable** sur Android et iPhone, qui s'ouvre sans recharger et marche un peu hors ligne.

## Choisis ta façon de l'installer

| Tu as… | Choisis | Temps | Coût |
|---|---|---|---|
| Rien de particulier, juste un ordinateur pour la mise en place | **Cloudflare Workers** | environ 10 minutes | gratuit |
| Un serveur, un Raspberry Pi ou un NAS | **Docker** | environ 5 minutes | ton matériel |
| Un PC qui reste allumé et Node.js | **Node** | environ 5 minutes | ton matériel |

Pas envie de taper les commandes ? Donne ce dépôt à ton assistant IA : « *Clone ce dépôt, puis installe-le sur mon compte Cloudflare en suivant `AGENTS.md`.* » (Claude Code, Codex, Cursor…). Il te posera les questions nécessaires. Les détails sont [plus bas](#le-faire-faire-par-une-ia).

## Installer sur Cloudflare Workers (sans serveur)

Une fois en place, plus besoin d'ordinateur : l'appli tourne chez Cloudflare, sur leur offre gratuite.

1. Crée un compte gratuit sur [dash.cloudflare.com](https://dash.cloudflare.com) (pas de carte bancaire). Dans « Workers & Pages », choisis ton sous-domaine `xxx.workers.dev` quand il le demande. Il apparaîtra dans l'adresse de ton appli : évite d'y mettre ton nom.
2. Installe [Node.js](https://nodejs.org) (version 24 ou plus), puis dans un terminal :

   ```bash
   git clone https://github.com/SphyserX/ecampus-open.git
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

   La commande affiche l'adresse `https://ecampus.xxx.workers.dev`. Tant que le mot de passe n'est pas défini (étape suivante), l'appli refuse tout accès. Juste après le premier déploiement, l'adresse peut mettre une à deux minutes à répondre : c'est normal.
5. Choisis le mot de passe de ton appli (elle est publique sur Internet : sans lui, personne ne peut entrer, pas même toi) :

   ```bash
   npx wrangler secret put APP_PASSWORD
   ```

   Compte une dizaine de secondes avant que l'appli le prenne en compte.
6. Ouvre l'adresse, entre le mot de passe, puis colle ton token eCampus (voir [plus bas](#obtenir-ton-token-ecampus)). La première synchro démarre toute seule.
7. Installe l'appli sur le téléphone (Chrome sur Android : menu, « Installer l'application ») et active les notifications dans Réglages.

### Le faire faire par une IA

Une ligne suffit (le détail est dans [`AGENTS.md`](AGENTS.md)) :

> Clone ce dépôt, puis installe-le sur mon compte Cloudflare en suivant `AGENTS.md`.

L'IA te demandera ton accord avant de créer quoi que ce soit, te fera choisir le mot de passe de l'appli, et **ne te demandera jamais ton token** : tu le colles toi-même dans l'appli.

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

## Questions fréquentes

**Mes camarades peuvent-ils voir mes devoirs ?** Non. Chaque installation est personnelle : ton Worker (ou ton serveur) n'a qu'un utilisateur, protégé par ton mot de passe. Je n'ai accès à rien chez toi, et rien ne passe par un serveur commun.

**Mon token est-il en sécurité ?** Il reste dans la base de ton Worker ou de ton serveur et n'est jamais renvoyé au navigateur. Comme pour tout hébergeur, ta confiance va à Cloudflare (ou à ta machine) : active la double authentification sur ton compte Cloudflare. Tu peux le révoquer à tout moment sur eCampus (Préférences, Clés de sécurité, réinitialiser la clé).

**Ça me coûte quelque chose ?** Non, avec l'offre gratuite de Cloudflare. Pour une personne, tu restes très en dessous des quotas.

**Ça marche sur iPhone ?** L'appli s'installe et s'affiche. Les notifications demandent iOS 16.4 ou plus et l'appli ajoutée à l'écran d'accueil. Elles n'ont pas pu être testées sur un vrai iPhone : dis-moi si ça marche.

**Et si mon établissement n'est pas l'UVSQ ?** Les devoirs, cours, agenda iCal et notifications devraient marcher avec n'importe quel Moodle (change `ECAMPUS_URL`). Le bulletin ScoDoc et la reconnaissance des groupes `A1` à `D9` sont propres à l'IUT.

**Le token a expiré, que faire ?** L'appli te le dit (bandeau et notification). Ouvre Réglages, Token eCampus, et colles-en un nouveau.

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
