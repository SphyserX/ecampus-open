# Installer la version web

Sur un téléphone Android, le plus simple est l'[appli Android](../mobile/README.md) : rien à héberger. Cette page concerne la version web.

## Choisir sa façon de l'installer

Il y a **deux modes d'installation**, et un seul à choisir :

| Tu as… | Choisis | Temps | Coût |
|---|---|---|---|
| **Pas de serveur** : juste un ordinateur pour la mise en place | **Cloudflare Workers** | environ 10 minutes | gratuit |
| **Un serveur** (VPS, Raspberry Pi, NAS, machine toujours allumée avec Docker) | **Docker** | environ 5 minutes | ton matériel |

Les deux donnent exactement la même appli. Ça marche sous Windows, macOS et Linux. Sous Windows, ouvre **PowerShell** ; les commandes de cette page y fonctionnent, sauf quand une variante est indiquée. Si PowerShell répond « l'exécution de scripts est désactivée » avant même de lancer `npm run setup`, ouvre l'« Invite de commandes » (cmd) à la place, ou autorise-le une fois : `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

**Tu préfères ne pas taper les commandes ?** Donne ce dépôt à ton assistant IA (Claude Code, Codex, Cursor…) avec cette phrase : « *Clone ce dépôt, puis installe-le sur mon compte Cloudflare en suivant `AGENTS.md`.* » (ou « …sur mon serveur avec Docker… »). Il te posera les questions nécessaires ([détails](#le-faire-faire-par-une-ia)).

## Démarrage rapide (Cloudflare)

Il te faut un compte Cloudflare gratuit, [Git](https://git-scm.com) et [Node.js](https://nodejs.org) 24 ou plus. Le reste, un assistant le fait pour toi :

```bash
git clone https://github.com/SphyserX/ecampus-open.git
cd ecampus-open
npm run setup
```

L'assistant installe les dépendances, te connecte à Cloudflare, te demande l'adresse de ton eCampus, déploie l'appli, définit le mot de passe de l'appli (tu le choisis, ou il t'en génère un), propose d'activer la mise à jour en un clic (il ouvre le formulaire Cloudflare déjà rempli, tu colles le token), puis attend que l'adresse réponde et te la donne. Tu l'ouvres, tu entres ce mot de passe, tu te connectes à eCampus : c'est prêt, la première synchro dure une minute.

**Si quelque chose ne va pas, l'assistant le dit en français** : ce qui s'est passé, pourquoi, et quoi faire (pas d'Internet, pas connecté à Cloudflare, Docker éteint, port déjà pris, nom de Worker déjà utilisé, version de Node trop ancienne…). Une fois le problème réglé, tu relances `npm run setup` : il reprend où il s'était arrêté, sans rien refaire d'inutile.

Les étapes détaillées ci-dessous montrent à la main ce que l'assistant fait.

## Installer sur Cloudflare Workers (sans serveur)

Une fois en place, plus besoin d'ordinateur : l'appli tourne chez Cloudflare, sur leur offre gratuite.

> **Le plus simple : `npm run setup`** (voir le [démarrage rapide](#démarrage-rapide-cloudflare)). Les étapes ci-dessous font la même chose à la main : utile pour comprendre, ou si tu préfères tout contrôler.

**Il te faut** : un compte Cloudflare (gratuit, sans carte bancaire), [Git](https://git-scm.com), et [Node.js](https://nodejs.org) en version 24 ou plus pour la mise en place (`node -v` donne la version). Sans Git, tu peux télécharger le dépôt en ZIP (bouton « Code », « Download ZIP » sur GitHub), le décompresser et ouvrir le terminal dans ce dossier.

1. **Crée ton compte** sur [dash.cloudflare.com](https://dash.cloudflare.com), confirme ton e-mail, et active la double authentification (Profil, Authentification).
2. **Choisis ton sous-domaine** : dans « Workers & Pages », Cloudflare te demande un nom `xxx.workers.dev`. Il apparaîtra dans l'adresse de ton appli : évite d'y mettre ton nom. S'il ne le demande pas, `npm run deploy` s'arrête avec un lien pour le créer : choisis un nom sur cette page, puis relance la commande.
3. **Récupère le projet et connecte-toi** :

   ```bash
   git clone https://github.com/SphyserX/ecampus-open.git
   cd ecampus-open
   npm install
   npx wrangler login          # ouvre le navigateur : autorise l'accès
   ```

   Si `npm install` signale des scripts bloqués (esbuild, workerd) : `npm install-scripts approve esbuild workerd`, puis relance `npm install`.
4. **Adapte la configuration si besoin**, dans `wrangler.toml` :
   - `ECAMPUS_URL` : adresse de ton eCampus (`https://ecampus.paris-saclay.fr` par défaut).
   - `name` : nom du Worker (`ecampus` par défaut). **Si tu as déjà un Worker qui s'appelle `ecampus`, change ce nom**, sinon le déploiement le remplace.
5. **Construis et déploie** :

   ```bash
   npm run deploy
   ```

   La commande affiche l'adresse `https://ecampus.xxx.workers.dev`. Juste après le premier déploiement, cette adresse peut mettre une à deux minutes à répondre (erreur SSL) : c'est normal. Tant que le mot de passe n'est pas défini (étape suivante), l'appli refuse tout accès.
6. **Choisis le mot de passe de ton appli** (elle est publique sur Internet : sans lui, personne ne peut entrer, pas même toi) :

   ```bash
   npm run password
   ```

   La commande te demande le mot de passe (rien ne s'affiche pendant la saisie), puis affiche l'adresse de ton appli. Choisis-le long et propre à cette appli. Il est pris en compte en quelques secondes, sans redéployer. Le temps que Cloudflare propage le changement (jusqu'à une minute), l'ancien et le nouveau mot de passe peuvent répondre tour à tour.
7. **Ouvre l'adresse**, entre ce mot de passe, puis connecte-toi à eCampus (voir [Se connecter à eCampus](utilisation.md#se-connecter-à-ecampus-token)). La première synchro démarre toute seule et dure une minute environ.
8. **Installe l'appli sur ton téléphone** (Chrome sur Android : menu, « Installer l'application » ; iPhone : voir [Notifications](utilisation.md#notifications)) et active les notifications dans Réglages.
9. **Ajoute ton emploi du temps** et, si tu veux, tes notes : [Emploi du temps](utilisation.md#emploi-du-temps), [Notes](utilisation.md#notes-bulletin).

### Une adresse à toi (facultatif)

Si tu as un nom de domaine dont les DNS sont chez Cloudflare, tu peux servir l'appli sur `ecampus.ton-domaine.fr` au lieu de `ecampus.xxx.workers.dev` : une adresse plus propre à garder en favori, sans ton sous-domaine `workers.dev`. Dans le tableau de bord, ouvre ton Worker, **Settings**, **Domains & Routes**, **Add**, **Custom domain**. Ou dans `wrangler.toml`, puis `npm run deploy` :

```toml
routes = [{ pattern = "ecampus.ton-domaine.fr", custom_domain = true }]
```

C'est entièrement facultatif : sans domaine, tout fonctionne. Si tu changes d'adresse après avoir installé l'appli, réinstalle-la sur ton téléphone et réactive les notifications, car elles sont liées à l'adresse. Je n'ai pas testé cette option : voir la [documentation Cloudflare sur les domaines personnalisés](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).

## Installer avec Docker (sur ton serveur)

Pour un VPS, un Raspberry Pi, un NAS ou n'importe quelle machine qui reste allumée. Il te faut Docker et Docker Compose.

**Le plus simple** :

```bash
git clone https://github.com/SphyserX/ecampus-open.git
cd ecampus-open
npm run setup -- --docker
```

L'assistant vérifie Docker (installé, démarré, droits, Compose, port libre), crée `.env` (lisible par toi seul) avec l'adresse de ton eCampus et un mot de passe de l'appli, démarre le conteneur et attend que l'appli réponde. Il garde un `.env` existant et ne change pas un mot de passe déjà défini (sauf si tu donnes `--password-file`, qui le remplace).

**À la main** :

```bash
git clone https://github.com/SphyserX/ecampus-open.git
cd ecampus-open
cp .env.example .env      # PowerShell : Copy-Item .env.example .env
```

Édite `.env` : renseigne au minimum `ECAMPUS_URL` et **`APP_PASSWORD`** (sans mot de passe, l'appli refuse de démarrer hors de ta machine). Puis :

```bash
docker compose up -d --build
```

- L'appli écoute sur le port **3000**, en HTTP non chiffré, sur toutes les adresses de la machine. Docker ouvre ce port sans passer par `ufw` : sur un VPS, il est joignable depuis Internet. Derrière un tunnel ou un reverse proxy installé sur la même machine, ajoute `BIND_ADDR=127.0.0.1` dans `.env` pour le fermer. Pour un autre port, change le `3000` placé juste avant `:3000` dans la ligne `ports` de `docker-compose.yml`.
- Derrière un reverse proxy, transmets le protocole d'origine (nginx : `proxy_set_header X-Forwarded-Proto $scheme;`), sinon le cookie de session n'est pas limité au HTTPS.
- Les données (base, clés des notifications) sont dans le volume Docker `ecampus-data`.
- **HTTPS obligatoire** pour installer l'appli sur un téléphone et recevoir des notifications (les navigateurs l'exigent, sauf sur `localhost`). Sans HTTPS, l'appli reste utilisable dans un navigateur, mais sans notifications ni installation. Le plus simple et le plus sûr : [Cloudflare Tunnel](#exposer-ton-serveur--cloudflare-tunnel-conseillé), expliqué juste dessous.
- Logs : `docker compose logs -f`.

### Exposer ton serveur : Cloudflare Tunnel (conseillé)

Si ton serveur est chez toi (homelab, Raspberry Pi, NAS), **ne l'ouvre pas sur Internet en redirigeant des ports**. Un tunnel Cloudflare fait l'inverse : un petit programme (`cloudflared`) sur ton serveur ouvre une connexion **sortante** vers Cloudflare, qui te sert l'appli en HTTPS à une adresse de ton choix. Tu n'ouvres aucun port, ton adresse IP n'apparaît pas, et le certificat est géré pour toi.

**Il te faut** un compte Cloudflare gratuit et un **nom de domaine** dont les DNS sont gérés par Cloudflare (un domaine coûte quelques euros par an). Sans domaine : utilise plutôt l'installation [Cloudflare Workers](#installer-sur-cloudflare-workers-sans-serveur), ou essaie un tunnel temporaire (`docker run --rm cloudflare/cloudflared tunnel --url http://IP-DU-SERVEUR:3000` donne une adresse `trycloudflare.com` qui change à chaque lancement : bien pour essayer, pas pour des notifications durables).

1. Dans le tableau de bord Cloudflare, ouvre **Zero Trust**, puis **Networks**, **Tunnels**, crée un tunnel de type « Cloudflared » et copie son **jeton** (les intitulés varient parfois : voir la [documentation Cloudflare](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)).
2. Mets ce jeton dans un fichier `tunnel.env` à côté de `docker-compose.yml` (une seule ligne : `TUNNEL_TOKEN=…`). Il reste séparé de `.env` : l'appli ne le reçoit pas. Puis lance les deux services : `docker compose --profile tunnel up -d --build`.
3. Dans la page du tunnel, ajoute un **nom d'hôte public** (par exemple `ecampus.ton-domaine.fr`) qui pointe vers le service **`http://ecampus:3000`**.
4. Ouvre cette adresse : l'appli est en HTTPS, installable, et les notifications fonctionnent.
5. Pour que l'appli ne soit plus joignable en clair sur ton réseau local, ajoute `BIND_ADDR=127.0.0.1` dans `.env`, puis relance `docker compose --profile tunnel up -d` (le tunnel passe par le réseau interne de Docker, il n'a pas besoin du port publié).

Le mot de passe de l'appli (`APP_PASSWORD`) reste **obligatoire** : le tunnel rend l'appli publique. En plus, tu peux ajouter **Cloudflare Access** devant (Zero Trust, Access, Applications) pour exiger une seconde connexion (code envoyé par e-mail, par exemple) : c'est gratuit pour un petit groupe, mais je ne l'ai pas testé avec l'appli installée sur téléphone, où une page de connexion supplémentaire peut gêner. À essayer seulement si tu veux une couche de plus.

## Le faire faire par une IA

Une ligne suffit (le détail est dans [`AGENTS.md`](../AGENTS.md)) :

> Clone ce dépôt, puis installe-le sur mon compte Cloudflare en suivant `AGENTS.md`.

L'IA te demandera ton accord avant de créer quoi que ce soit, te laissera choisir le mot de passe de l'appli (tu le tapes toi-même, ou elle t'en génère un), et **ne te demandera jamais ton identifiant d'établissement, ton mot de passe d'établissement ni ton token** : tu les saisis toi-même dans l'appli.

## Options de l'assistant

`npm run setup -- <options>` (derrière `npm run`, les deux tirets `--` sont nécessaires) :

| Option | Effet |
|---|---|
| `--docker` | installe avec Docker au lieu de Cloudflare |
| `--check` | vérifie seulement (Node, npm, connexion, adresse, nom libre ou port) : ne modifie rien |
| `--url <adresse>` | adresse de ton eCampus, sans la demander |
| `--name <nom>` | nom du Worker Cloudflare (minuscules, chiffres, tirets) |
| `--update` | met à jour l'installation existante sans poser la question |
| `--password-file <fichier>` | fichier contenant le mot de passe de l'appli ; **remplace** le mot de passe existant (il ne se donne jamais en argument : il serait visible dans la liste des processus) |
| `--yes` | ne pose aucune question ; génère le mot de passe s'il n'existe pas encore et l'affiche une fois |
| `--help` | affiche cette aide dans le terminal |

Le token eCampus n'est jamais demandé par l'assistant : tu le saisis dans l'appli.
