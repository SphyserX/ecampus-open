# Campuni

*Pour eCampus (Moodle).*

**Tes devoirs, ton emploi du temps, tes cours et tes notes. Une seule appli.**

On en a eu marre de jongler : eCampus pour les cours et les rendus, un site pour l'emploi du temps, un autre pour les notes, et les mails par-dessus. Cette appli regroupe tout, simplement, sur ton téléphone.

- **Plus de devoir oublié.** Tout est classé par urgence, et elle te prévient quand tu veux : 3 jours avant, la veille, 3 heures avant.
- **Chez toi.** Elle tourne sur ton téléphone, sur ton propre serveur ou sur ton compte Cloudflare gratuit. Aucune télémétrie : rien n'est envoyé à l'auteur.
- **Moins de mails.** eCampus rappelle les rendus par mail, en pleine nuit. Ici, tu choisis tes alertes et leur moment. Tu peux enfin couper les mails de 00 h 37.

Gratuite et open source.

<p align="center">
  <img src="docs/ecran-devoirs.png" width="230" alt="Liste des devoirs à rendre, classés par échéance">
  <img src="docs/ecran-reglages.png" width="230" alt="Réglages des rappels : devoirs, DS, nouveaux devoirs, annonces">
  <img src="docs/ecran-connexion.png" width="230" alt="Écran de connexion à l'appli">
</p>

*(Captures avec des données inventées.)*

## Deux versions, au choix

| | **Appli Android** | **Version web** |
|---|---|---|
| Pour qui | tu as un téléphone Android | tu veux l'utiliser sur iPhone ou ordinateur |
| Installation | un fichier à télécharger, 2 minutes | à héberger soi-même (Cloudflare gratuit ou Docker), 5 à 10 minutes |
| Où sont tes données | sur ton téléphone | sur ton installation |
| Commencer | **[Télécharger l'appli](https://github.com/SphyserX/ecampus-open/releases/tag/android)** ([mode d'emploi](mobile/README.md)) | [Choisir sa façon de l'installer](#choisir-sa-façon-de-linstaller) |

Les deux ont les mêmes écrans et le même fonctionnement. **La suite de cette page concerne la version web.**

> **Projet non officiel.** Il n'est lié ni à l'UVSQ, ni à l'université Paris-Saclay, ni à Moodle. Il utilise l'accès que Moodle prévoit pour son application mobile ; respecte le règlement d'utilisation de ton établissement et garde ton token secret. Tu l'utilises sous ta responsabilité.

## Sommaire

1. [Ce que tu as](#ce-que-tu-as)
2. [Choisir sa façon de l'installer](#choisir-sa-façon-de-linstaller)
3. [Démarrage rapide (Cloudflare)](#démarrage-rapide-cloudflare)
4. [Installer sur Cloudflare Workers (sans serveur)](#installer-sur-cloudflare-workers-sans-serveur)
5. [Installer avec Docker (sur ton serveur)](#installer-avec-docker-sur-ton-serveur)
6. [Première ouverture et usage quotidien](#première-ouverture-et-usage-quotidien)
7. [Se connecter à eCampus (token)](#se-connecter-à-ecampus-token)
8. [Emploi du temps](#emploi-du-temps)
9. [Notes (bulletin)](#notes-bulletin)
10. [Notifications](#notifications)
11. [Configuration complète](#configuration-complète)
12. [Mettre à jour, sauvegarder, désinstaller](#mettre-à-jour-sauvegarder-désinstaller)
13. [Dépannage](#dépannage)
14. [Questions fréquentes](#questions-fréquentes)
15. [Limites connues](#limites-connues)
16. [Sécurité : qui stocke quoi](#sécurité--qui-stocke-quoi)
17. [Développement](#développement)
18. [Crédits](#crédits)
19. [Licence](#licence)

## Ce que tu as

- **À rendre** : tes devoirs triés par échéance, avec leur état (rendu, brouillon, en retard) et le détail de la consigne. L'échéance tient compte d'une prolongation accordée par le prof. Les tests eCampus qui ferment bientôt, les DS et les soutenances de l'emploi du temps y figurent aussi. Un devoir rendu autrement (papier, mail) ou un test se marque « Fait » ; un retard de plus de 30 jours passe dans « Anciens ».
- **Dépôt de fichiers** depuis l'appli : elle relit l'état réel d'eCampus, te demande confirmation, envoie, puis vérifie que tout est bien arrivé. Rien n'est envoyé automatiquement.
- **Recherche** depuis « À rendre », sans tenir compte des accents ni des majuscules : devoirs, fichiers, liens et sections des cours, annonces.
- **Rappels réglables** : pour les devoirs et pour les DS et soutenances, de 7 jours à 1 heure avant. Tu choisis aussi si tu veux être prévenu des nouveaux devoirs, des nouvelles notes, des annonces et des changements d'emploi du temps.
- **Note et commentaire du prof** sur chaque devoir, avec ses fichiers annotés. Un devoir noté sans dépôt (oral, papier) passe dans les rendus.
- **Absences et retards** sous la moyenne (avec les notes activées, si ton IUT les publie), et une alerte quand une absence est à justifier.
- **Agenda** (emploi du temps + échéances), **cours** (fichiers et liens), **annonces** des profs, **notes** (bulletin, facultatif) et **notes perso** sur chaque devoir.
- **Tâches perso** à côté des devoirs (« relire le chapitre 3 »), avec échéance et matière facultatives, rappels compris. Elles restent dans l'appli : rien n'est envoyé à eCampus. Notes et tâches perso s'exportent dans un fichier.
- **Sur l'appli Android seulement** : un widget d'écran d'accueil (prochaines échéances et prochain cours) et « Partager vers Campuni » depuis une autre appli, qui ajoute un fichier au dépôt préparé d'un devoir sans rien envoyer.
- **Application installable** sur Android et iPhone. Elle s'ouvre tout de suite et reste lisible sans réseau.
- **Un seul utilisateur par installation** : chacun déploie la sienne (Cloudflare ou Docker), avec son propre token.

## Choisir sa façon de l'installer

Il y a **deux modes d'installation**, et un seul à choisir :

| Tu as… | Choisis | Temps | Coût |
|---|---|---|---|
| **Pas de serveur** : juste un ordinateur pour la mise en place | **Cloudflare Workers** | environ 10 minutes | gratuit |
| **Un serveur** (VPS, Raspberry Pi, NAS, machine toujours allumée avec Docker) | **Docker** | environ 5 minutes | ton matériel |

Les deux donnent exactement la même appli. Ça marche sous Windows, macOS et Linux. Sous Windows, ouvre **PowerShell** ; les commandes de ce README y fonctionnent, sauf quand une variante est indiquée. Si PowerShell répond « l'exécution de scripts est désactivée » avant même de lancer `npm run setup`, ouvre l'« Invite de commandes » (cmd) à la place, ou autorise-le une fois : `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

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
7. **Ouvre l'adresse**, entre ce mot de passe, puis connecte-toi à eCampus (voir [Se connecter à eCampus](#se-connecter-à-ecampus-token)). La première synchro démarre toute seule et dure une minute environ.
8. **Installe l'appli sur ton téléphone** (Chrome sur Android : menu, « Installer l'application » ; iPhone : voir [Notifications](#notifications)) et active les notifications dans Réglages.
9. **Ajoute ton emploi du temps** et, si tu veux, tes notes : [Emploi du temps](#emploi-du-temps), [Notes](#notes-bulletin).

### Une adresse à toi (facultatif)

Si tu as un nom de domaine dont les DNS sont chez Cloudflare, tu peux servir l'appli sur `ecampus.ton-domaine.fr` au lieu de `ecampus.xxx.workers.dev` : une adresse plus propre à garder en favori, sans ton sous-domaine `workers.dev`. Dans le tableau de bord, ouvre ton Worker, **Settings**, **Domains & Routes**, **Add**, **Custom domain**. Ou dans `wrangler.toml`, puis `npm run deploy` :

```toml
routes = [{ pattern = "ecampus.ton-domaine.fr", custom_domain = true }]
```

C'est entièrement facultatif : sans domaine, tout fonctionne. Si tu changes d'adresse après avoir installé l'appli, réinstalle-la sur ton téléphone et réactive les notifications, car elles sont liées à l'adresse. Je n'ai pas testé cette option dans ce projet : voir la [documentation Cloudflare sur les domaines personnalisés](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).

### Le faire faire par une IA

Une ligne suffit (le détail est dans [`AGENTS.md`](AGENTS.md)) :

> Clone ce dépôt, puis installe-le sur mon compte Cloudflare en suivant `AGENTS.md`.

L'IA te demandera ton accord avant de créer quoi que ce soit, te laissera choisir le mot de passe de l'appli (tu le tapes toi-même, ou elle t'en génère un), et **ne te demandera jamais ton identifiant d'établissement, ton mot de passe d'établissement ni ton token** : tu les saisis toi-même dans l'appli.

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

## Première ouverture et usage quotidien

**La première fois**
1. Ouvre l'adresse de ton appli (`https://ecampus.<ton-sous-domaine>.workers.dev` sur Cloudflare, ton adresse sur Docker).
2. Entre **le mot de passe de l'appli** (celui que tu as défini avec `APP_PASSWORD`).
3. La feuille « Connexion à eCampus » s'ouvre toute seule : connecte-toi (voir [Se connecter à eCampus](#se-connecter-à-ecampus-token)). La première synchro dure environ une minute.
4. Installe l'appli sur ton téléphone (Chrome, menu, « Installer l'application ») et active les notifications dans Réglages.

**Les fois suivantes** : touche l'icône de l'appli. Un cookie de session te garde connecté **30 jours sur cet appareil**, sans rien retaper ; les données s'affichent tout de suite et se mettent à jour toutes seules (toutes les 45 minutes par défaut, ou avec « Actualiser » dans Réglages). L'appli ne te redemande le mot de passe de l'appli qu'après 30 jours, après « Se déconnecter », ou si tu as changé le mot de passe. Chaque appareil (téléphone, ordinateur) se connecte séparément, avec le même mot de passe.

**Retrouver l'adresse** : tableau de bord Cloudflare, « Workers & Pages », ton Worker `ecampus` ; ou, dans le dossier du projet, `npx wrangler deployments list`. Garde-la dans tes favoris : elle ne change pas, sauf si tu modifies ton sous-domaine `workers.dev`.

**Ce qui te sera redemandé un jour** : ton accès à eCampus (le token expire ; l'appli te le signale, ou le renouvelle toute seule si tu as activé cette option). C'est tout.

## Se connecter à eCampus (token)

L'appli lit ton eCampus avec un **token** : une clé du service mobile de Moodle. Deux façons de l'obtenir, au premier lancement de l'appli (la feuille « Connexion à eCampus » s'ouvre toute seule) ou plus tard dans Réglages, Token eCampus.

### Connexion automatique (conseillée)

Entre l'identifiant et le mot de passe de ton établissement, ceux que tu utilises pour eCampus. Ils sont envoyés **uniquement à ton propre serveur**, qui rejoue la connexion de l'application mobile pour obtenir le token. Ils servent **une seule fois et ne sont pas gardés** : seul le token est enregistré.

- Cinq refus de suite bloquent les essais pendant dix minutes.
- Après ta connexion, le serveur d'identité de l'établissement affiche une page de **consentement** (transmission de ton identité à eCampus). La connexion automatique la valide à ta place, avec les choix par défaut et **sans mémoriser** ta réponse : tu retrouverais la même page dans ton navigateur.
- Si ton établissement active la double authentification, ou si la page de connexion change, la connexion automatique échoue avec un message : utilise alors la méthode manuelle.
- Cette connexion cherche, sur la page d'eCampus, le lien de connexion dont le nom contient « Versailles » ou « UVSQ ». Pour un autre établissement, règle `SSO_IDP` (une expression régulière sur le nom, par exemple `Paris-Saclay`).
- **État des tests** : testée avec un vrai compte de l'IUT de Vélizy (page de connexion d'eCampus, serveur d'identité Shibboleth, CAS, page de consentement, retour du token), depuis un Worker Cloudflare gratuit, et contre un faux eCampus qui reproduit l'enchaînement. Si elle échoue chez toi, **le message affiché décrit les étapes parcourues** (sans donnée personnelle) : copie-le dans une issue, et passe à la méthode manuelle.

### Renouvellement automatique du token (facultatif)

Le token expire un jour. Par défaut, l'appli te le signale (bandeau, notification) et tu te reconnectes à la main. Si tu préfères que **l'appli se reconnecte toute seule**, tu peux l'autoriser :

- **à la connexion** : coche « Renouveler mon token automatiquement » sous les champs ;
- **plus tard** : Réglages, Renouvellement du token, Activer.

Dans ce cas, ton identifiant et ton mot de passe sont **gardés chiffrés sur ton serveur** (AES-256-GCM, clé dérivée de `APP_PASSWORD` par PBKDF2, 100 000 itérations, sel propre à chaque secret). Quand eCampus refuse le token, l'appli rejoue la connexion, enregistre le nouveau token et reprend la synchro, sans notification. Si les identifiants sont refusés un jour (mot de passe changé), le renouvellement **se désactive de lui-même** et tu reçois la notification « token expiré » ; après un échec passager, l'appli attend dix minutes avant de réessayer. Le mot de passe n'est renvoyé qu'au serveur de connexion de la dernière réussite, en HTTPS : si son adresse change, rien n'est envoyé, le renouvellement se désactive et le message donne la nouvelle adresse. Cette adresse est retenue à la première connexion réussie depuis la version 1.4.2.

- Ces identifiants sont ceux qui servent aussi aux [notes](#notes-bulletin) : si tu as activé les notes, activer le renouvellement **ne stocke rien de plus**. Chacune des deux options s'éteint sans effacer l'autre ; les identifiants ne sont effacés que quand plus rien ne les utilise.
- Désactivé par défaut. **Ce mot de passe ouvre tout ton compte universitaire** : c'est un choix de confort contre un risque réel. Active la double authentification sur ton compte Cloudflare (ou protège ton serveur) si tu le coches.
- État des tests : le mécanisme est testé contre un faux eCampus dont le token est invalidé en cours de route (reconnexion, reprise de la synchro, mot de passe refusé, pas de réessai en boucle). L'activation depuis les réglages, qui fait une vraie connexion, est testable avec ton compte ; l'expiration réelle d'un token ne peut pas être provoquée à la demande.

### Méthode manuelle

1. Dans la feuille de connexion, déplie « Ça ne marche pas ? Saisir le token à la main » et ouvre le lien de connexion proposé (ou lance `node scripts/get-token.mjs`, qui l'affiche).
2. Avant de te connecter, ouvre les outils de développement du navigateur (touche **F12**), onglet **Réseau** (Network), et coche « Conserver les journaux » (Persist Logs).
3. Connecte-toi (choisis ton établissement, puis tes identifiants).
4. À la fin, le navigateur dit qu'il ne sait pas ouvrir « moodlemobile:// » : c'est normal. Dans l'onglet Réseau, clique sur la dernière requête vers `launch.php` (statut 302), puis dans les en-têtes de réponse copie la valeur de **Location**. Elle commence par `moodlemobile://token=`.
5. Colle-la dans l'appli, telle quelle : elle en extrait le token et le vérifie auprès d'eCampus avant de l'enregistrer.

Le token est stocké dans la base de ton Worker ou de ton serveur et n'est **jamais renvoyé au navigateur**. Sa durée de vie dépend de la configuration de ton eCampus. Quand il expire ou est refusé, l'appli le signale (bandeau dans les réglages, notification) : reconnecte-toi de la même façon.

## Emploi du temps

L'agenda de l'appli affiche tes cours à partir d'un **lien iCal** (un fichier calendrier public), et repère les **DS et soutenances** pour les afficher dans « À rendre » avec leur rappel.

**Où trouver le lien, IUT de Vélizy** : ouvre [celcat.iut-velizy.uvsq.fr/cal/groups.aspx](https://celcat.iut-velizy.uvsq.fr/cal/groups.aspx), choisis ta classe, et copie le lien obtenu, **tel quel**. Il commence par `webcals://` (lien d'abonnement d'agenda) : l'appli le convertit en `https://`. Le même flux est servi par `celcat.iut-velizy.uvsq.fr` et, pour le site de Rambouillet, par `celcat.rambouillet.iut-velizy.uvsq.fr` : si ton lien est refusé, essaie le même chemin avec l'autre nom. **Pour un autre IUT ou un autre établissement**, utilise le site d'emploi du temps de ton établissement et cherche son lien iCal (ou ICS) : il faut une adresse en `https://`.

**Où le coller** : dans l'appli, Réglages, Emploi du temps, Ajouter. Il est vérifié (il doit renvoyer un calendrier, en `https://`) puis lu tout de suite. Tu peux le remplacer ou le retirer au même endroit. Autre possibilité : la variable `ICAL_URL` (sur Cloudflare : `npx wrangler secret put ICAL_URL`). Le lien saisi dans l'appli l'emporte sur la variable.

**Changements d'emploi du temps** : à chaque lecture du calendrier, l'appli le compare au précédent et te prévient des cours annulés, ajoutés, déplacés ou changés de salle dans les 7 prochains jours, et des épreuves quelle que soit la date. Au-delà de deux changements, une seule notification les résume. Actif par défaut, à couper dans Réglages, Rappels. Rien n'est signalé à la première lecture, après un changement de lien ou de groupe, ni quand le calendrier reçu est bien plus court que le précédent (panne probable). Un calendrier qui ne couvre qu'une période est pris comme tel : une séance n'est dite annulée que si elle manque entre la première et la dernière séance reçues.

Ce que l'appli attend du fichier (c'est le format du Celcat de l'IUT de Vélizy) :
- Les intitulés ressemblent à `R1.04 - Titre du cours; DS`, avec le **type** (`DS`, `Soutenance`, `TD`…) après le point-virgule. Seuls `DS` et `Soutenance` sont traités comme des épreuves.
- Le code `R1.04` est relié au cours eCampus dont le nom contient `(RT1R04)`. `COURSE_PREFIX` vaut `RT` (BUT Réseaux et télécoms) ; change-le pour un autre département (par exemple `GE`). Les codes `SAE 1.01` sont reliés à `(RT1SA01)`.
- Avec un autre format de calendrier, l'agenda s'affiche quand même, mais les DS ne sont pas repérés.

Un lien iCal est un secret léger (celui qui le connaît voit ton planning). Il est stocké dans la base de ton installation, comme le token.

## Notes (bulletin)

L'onglet **Notes** affiche ton bulletin ScoDoc : moyenne générale, moyennes par UE, ressources et SAÉ, détail des évaluations, et une moyenne indicative pondérée quand ScoDoc n'en donne pas. Sont gardées les notes et, si ton IUT les publie, les absences et retards (date, heures, matière, justifié ou non) ; jamais l'état civil du relevé, le nom des enseignants ni les justificatifs. Le bloc « Absences et retards », sous la moyenne générale, reprend les totaux du site des bulletins ; il n'apparaît pas si ton IUT ou ton département ne publie pas les absences (le réglage est relu une fois par jour). L'appli ne dépose pas de justificatif et n'annonce aucun délai : vois ceux de ton IUT.

**Simuler** (bouton sous la moyenne générale) : saisis une note à venir, change une note ou ajoute une évaluation avec son coefficient ; la ressource, les compétences et la moyenne générale se recalculent aussitôt, avec l'écart. La formule est celle de ScoDoc. Chaque moyenne actuelle est d'abord recalculée : quand l'appli ne la retrouve pas à 0,01 près, elle le dit et ne donne pas de moyenne simulée. Rien n'est enregistré ni envoyé, « Quitter » rend les vraies notes.

**Activation** : Réglages, Notes, Activer. Entre l'identifiant et le mot de passe de ton établissement (les mêmes que pour eCampus). Ils sont **vérifiés** auprès du site des bulletins, puis **gardés chiffrés** sur ton serveur : contrairement à la connexion à eCampus, le mot de passe est nécessaire à chaque synchro, parce que le site des bulletins ne donne pas de clé durable. « Désactiver les notes et oublier mes identifiants » les efface, ainsi que les notes et les absences enregistrées. Si le renouvellement automatique du token est actif, les identifiants restent pour lui (le bouton le dit) ; s'ils viennent de la configuration du serveur (`UVSQ_USER`), l'appli ne peut pas les effacer et le dit aussi.

- **Ce mot de passe ouvre tout ton compte universitaire.** N'active les notes que si tu en as besoin.
- Le chiffrement (AES-256-GCM) utilise une clé dérivée de `APP_PASSWORD` (PBKDF2, 100 000 itérations, sel propre à chaque secret), qui n'est pas dans la base : une copie de la base seule ne livre pas le mot de passe, **à condition que `APP_PASSWORD` soit long** (12 caractères au moins) : un mot de passe d'appli court pourrait être retrouvé par force brute à partir d'une copie de la base. Si tu changes `APP_PASSWORD`, ressaisis tes identifiants pour les notes. Sans `APP_PASSWORD` (usage local), la clé est gardée dans la base : protection plus faible.
- Le site des bulletins par défaut est celui de l'IUT de Vélizy (`https://bulletins.iut-velizy.uvsq.fr`). Pour un autre IUT, définis `SCODOC_URL`, si son ScoDoc utilise la même passerelle et un CAS compatible (non testé).
- Testé avec un vrai compte de l'IUT de Vélizy depuis un Worker Cloudflare gratuit : le bulletin se synchronise.
- Alternative par configuration : `UVSQ_USER` et `UVSQ_PASSWORD_B64` (mot de passe encodé en base64). macOS et Linux : `printf '%s' 'mon mot de passe' | base64`. PowerShell : `[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('mon mot de passe'))`. Sur Cloudflare, ce sont des **secrets** (`npx wrangler secret put UVSQ_PASSWORD_B64`). Les identifiants saisis dans l'appli l'emportent.

## Notifications

Réglages permet de choisir, pour les devoirs et pour les DS et soutenances, **quand** tu es prévenu (de 7 jours à 1 heure avant), et d'activer ou non les alertes de nouveaux devoirs et de dates changées, de nouvelles notes (devoir noté, bulletin), d'absences à justifier, d'annonces et de changements d'emploi du temps. Les tests eCampus suivent les rappels des devoirs. Les alertes de notes ne donnent jamais la note, qui se lirait sur un écran verrouillé ; celle d'une absence donne sa date et son heure. Une note mise sur un devoir arrive à la synchro suivante, ou dans la journée pour un devoir échu depuis plus de 30 jours ; elle n'arrive plus une fois le cours terminé. Une notification n'est jamais envoyée deux fois, et un devoir rendu, noté par le prof, marqué « Fait » ou retiré d'eCampus ne déclenche plus de rappel. Par défaut : devoirs à 3 jours, 1 jour et 3 heures ; DS à 2 jours.

- **Android** : installe l'appli depuis Chrome (menu, « Installer l'application »), ouvre Réglages et active le bouton Notifications. Dans Samsung Internet, la demande d'autorisation peut ne pas s'afficher : utilise Chrome.
- **iPhone** (iOS 16.4 ou plus) : seulement depuis l'appli ajoutée à l'écran d'accueil (Safari, Partager, « Sur l'écran d'accueil »), ouverte depuis son icône. **Non testé sur un vrai iPhone** : si ça ne marche pas, ouvre une issue avec la version d'iOS.
- **Ordinateur** : Chrome et Edge fonctionnent aussi.
- **HTTPS obligatoire** (Cloudflare l'apporte ; sur Docker, voir la section Docker).
- Si rien n'arrive : [Dépannage](#dépannage).

## Configuration complète

Sur Cloudflare : le bloc `[vars]` de `wrangler.toml` pour les réglages (visibles dans le tableau de bord), et `npx wrangler secret put NOM` pour les **secrets**. Sur Docker : le fichier `.env`. Pour la plupart des réglages personnels (token, emploi du temps, notes, rappels), l'appli les enregistre elle-même : tu n'as besoin d'aucune variable.

| Variable | Rôle | Cloudflare |
|---|---|---|
| `ECAMPUS_URL` | adresse de l'instance Moodle, sans `/` final | variable |
| `APP_PASSWORD` | mot de passe de l'appli. **Obligatoire** sur Cloudflare et sur Docker | **secret** |
| `ECAMPUS_TOKEN` | token, si tu préfères la configuration à la saisie dans l'appli | **secret** |
| `SYNC_MINUTES` | intervalle de synchro, 15 minimum, 45 par défaut | variable |
| `REMINDERS` | rappels de devoirs par défaut (`3d,1d,3h` : jours `d`, heures `h`, minutes `m`) ; modifiables ensuite dans Réglages | variable |
| `ICAL_URL` | lien iCal de l'emploi du temps (sinon, saisi dans l'appli) | **secret** |
| `COURSE_PREFIX` | préfixe des codes de cours (`RT`) pour relier les DS de l'emploi du temps à leur cours | variable |
| `SSO_IDP` | nom de l'établissement à choisir sur la page de connexion d'eCampus (expression régulière, `Versailles\|UVSQ` par défaut) | variable |
| `SCODOC_URL` | site des bulletins ScoDoc (IUT de Vélizy par défaut) | variable |
| `UVSQ_USER` | identifiant pour les notes, si tu ne les actives pas dans l'appli | variable |
| `UVSQ_PASSWORD_B64` | mot de passe pour les notes, encodé en base64 | **secret** |
| `PUBLIC_URL` | adresse publique de l'appli (sinon déduite des requêtes en HTTPS) | variable |
| `MAX_UPLOAD_MB` | taille maximale d'un dépôt de fichiers (50 par défaut) | variable |
| `UPDATE_CHECK` | `off` désactive la vérification quotidienne des nouvelles versions et le bandeau qui l'annonce | variable |
| `UPDATE_URL` | adresse interrogée pour connaître la dernière version (par défaut les releases du dépôt officiel). Un fork qui publie ses propres versions la change, sinon ses utilisateurs sont invités à installer celles du dépôt officiel. Elle doit répondre comme l'API de github.com : le lien de la release doit rester sur `https://github.com/` | variable |
| `UPDATE_DEV_URL` | adresse du fichier qui donne la dernière version du canal dev (par défaut `version.json` de la release `web-dev` du dépôt officiel). Un fork qui change `UPDATE_URL` la change aussi pour garder le choix du canal ; sans elle, ce choix disparaît des Réglages. Elle doit être sur `https://github.com/<compte>/<dépôt>/` : le lien et le paquet des versions dev sont cherchés dans ce dépôt | variable |
| `BROADCAST_CHECK` | `off` désactive la lecture des messages du projet (toutes les 6 h) et leur bandeau | variable |
| `UPDATE_NOTES_URL`, `UPDATE_DOWNLOAD_URL`, `CF_API_URL` | essais et forks : adresses des notes de version (`{version}` remplacé), du paquet de mise à jour, et de l'API Cloudflare | variable |
| `BROADCAST_URL` | adresse du fichier de messages (par défaut `announcements.json` de la branche `main` du dépôt officiel). Un fork la change pour publier ses propres messages | variable |
| `SYNC_TRACE` | `1` affiche dans les journaux les tâches de synchro et les fonctions eCampus appelées (jamais de paramètre ni de secret) : utile pour comprendre une synchro qui n'avance pas | variable |
| `ALLOW_NO_PASSWORD` | Docker ou Node : `1` permet de démarrer sans mot de passe sur un réseau entièrement privé, et de répondre à un autre nom que `localhost` ou `127.0.0.1` (reverse proxy, Tailscale). **À éviter** | sans objet |
| `BIND_ADDR` | Docker seulement : adresse de la machine sur laquelle le port est ouvert (toutes par défaut ; `127.0.0.1` derrière un tunnel ou un reverse proxy) | sans objet |
| `HOST`, `PORT`, `DATA_DIR` | Node seulement : adresse d'écoute (`127.0.0.1` par défaut), port (`3000`) et dossier de la base (`data/`). L'image Docker les fixe à `0.0.0.0`, `3000` et `/data` | sans objet |

## Mettre à jour, sauvegarder, désinstaller

**Versions et releases.** Une *release* est une version numérotée du projet (`v1.1.0`, `v1.2.0`…), publiée sur la page [Releases](https://github.com/SphyserX/ecampus-open/releases) de GitHub avec la liste de ce qui a changé. Elle sert à trois choses : lire les nouveautés avant de décider de mettre à jour, savoir où tu en es (la version installée est écrite en bas des Réglages), et permettre à ton appli de te prévenir, car c'est elle qu'elle consulte chaque jour pour savoir si une version plus récente existe. Une release n'installe rien toute seule : tu mets à jour toi-même, avec les commandes ci-dessous. Le code de la branche principale peut avoir de l'avance sur la dernière release ; le bandeau ne parle que des versions publiées.

**Mettre à jour**
- **L'appli te prévient.** Quand une version plus récente est publiée sur GitHub, un bandeau apparaît en haut de « À rendre », avec un lien vers les nouveautés et vers cette section. « Masquer » l'écarte jusqu'à la version suivante. La version installée est écrite en bas des Réglages. Pour ne pas être prévenu : `UPDATE_CHECK=off` (voir la configuration). Pour ne pas attendre la vérification quotidienne : Réglages, Appli, « Rechercher ».
- **En un clic, sur Cloudflare.** À activer une fois, au choix : pendant `npm run setup` (l'assistant le propose, ouvre le formulaire Cloudflare déjà rempli, vérifie le token que tu colles et l'enregistre comme secret `CF_UPDATE` du Worker), ou dans l'appli (Réglages, « Mise à jour en un clic », bouton « Créer le token chez Cloudflare », puis coller le token ; « Quoi de neuf » le propose aussi après une mise à jour). Le token n'a qu'une permission, **Account, Workers Scripts, Edit** ; dans « Account Resources », choisis un seul compte, celui de ton Worker. Ensuite, le bandeau propose « Mettre à jour » : l'appli télécharge le paquet joint à la release (`ecampus-worker.json`) et se redéploie par l'API de Cloudflare, en gardant ta base, tes variables, tes secrets et le planificateur. « Nouveautés » déplie les notes de la version, et l'appli affiche une fois celles de la version installée. Si la nouvelle version ne démarre pas : tableau de bord Cloudflare, ton Worker, « Deployments », « Rollback ». Pour désactiver : retire le token dans les Réglages, ou `npx wrangler secret delete CF_UPDATE` s'il vient de l'assistant. Sur Docker, il n'y a pas de clic (un conteneur qui se met à jour lui-même devrait contrôler Docker) : le bandeau donne la commande.
- **Canal stable ou canal dev.** Réglages, Appli, « Canal de mise à jour ». « Stable », le choix par défaut, n'annonce que les versions testées. « Dev » annonce aussi les versions de développement (`1.7.0-dev.1`, `1.7.0-dev.2`…, qui préparent la `1.7.0`) : nouveautés en avance, bugs possibles. Quand la stable sort, elle est annoncée sur les deux canaux. Revenir à « Stable » ne réinstalle pas une version plus ancienne : tu gardes ta version de développement jusqu'à la prochaine version stable. Sur Cloudflare, le clic marche de la même façon pour les deux canaux.
- **Messages du projet.** L'auteur peut publier un court message pour toutes les installations (nouveauté, panne connue, question) : il s'affiche en haut de « À rendre », avec parfois un lien, par exemple vers un formulaire externe. Ce lien ne s'ouvre que si tu cliques ; l'appli n'envoie jamais de réponse ni de donnée. « Masquer » l'écarte pour de bon. Certains messages arrivent aussi en notification : Réglages, « Messages de l'appli », pour les couper. Pour ne plus rien recevoir : `BROADCAST_CHECK=off`.
- Le plus simple : `git pull`, puis `npm run setup` (ou `npm run setup -- --docker`). L'assistant reconnaît l'installation existante, la met à jour et garde ton mot de passe. Sur une autre copie du projet, ajoute `--update` pour lui dire que le Worker existant est bien le tien. Si `git pull` refuse parce que tu as modifié `wrangler.toml` ou `.env` : `git stash`, `git pull`, `git stash pop`.
- Cloudflare, à la main : dans le dossier du projet, `git pull`, `npm install`, `npm run deploy`. Ton token, tes réglages et tes notes sont conservés.
- Docker, à la main : `git pull` puis `docker compose up -d --build`. Le volume garde tes données.
- Version de développement, à la main : `git fetch --tags`, `git checkout v1.7.0-dev.1` (le numéro que donne le bandeau), puis la commande de déploiement ci-dessus. Pour la stable suivante : `git checkout main`, `git pull`, puis la même commande. Avec une version de développement installée, ne lance pas `npm run setup` ni `npm run deploy` depuis `main` avant que cette stable soit sortie : le code serait plus ancien que ta base, et l'appli pourrait refuser de démarrer.
- Installé depuis le ZIP (sans Git) : `git pull` n'existe pas. Télécharge le nouveau ZIP, copie son contenu par-dessus le dossier du projet (garde ton `.env`, ou ton `wrangler.toml` si tu l'as modifié), puis relance la commande de déploiement ci-dessus. Cloner avec `git clone` évite ces copies.

**Tes données pendant une mise à jour.** Elles ne sont pas touchées : le code est remplacé, la base reste (volume Docker, base du Worker). Quand une version fait évoluer la base, l'appli applique elle-même les changements au démarrage, un par un, chacun dans une transaction : s'il échoue, rien n'est modifié à moitié, l'appli refuse de démarrer et la cause est dans les journaux (`docker compose logs ecampus`, ou `npx wrangler tail`). **Revenir à une version plus ancienne après une mise à jour n'est pas supporté** : à partir de la 1.1.0, l'appli refuse de démarrer sur une base plus récente qu'elle, pour ne rien abîmer ; la 1.0.0 n'a pas cette protection. Sur Docker, fais une [sauvegarde](#mettre-à-jour-sauvegarder-désinstaller) avant une mise à jour importante.

**Sauvegarder** : sur Docker, arrête l'appli puis archive son volume, depuis le dossier du projet (sous Windows, dans l'« Invite de commandes » et non PowerShell, qui abîme l'archive ; la première ligne ne s'y applique pas) :

```bash
touch ecampus-data.tgz && chmod 600 ecampus-data.tgz
docker compose stop
docker compose run --rm --no-deps -T ecampus tar czf - -C /data . > ecampus-data.tgz
docker compose start
```

Vérifie que l'archive contient bien `ecampus.db` : `tar tzf ecampus-data.tgz`. Pour la remettre en place (elle **remplace** les données actuelles ; une archive vide ou abîmée est refusée sans rien toucher) :

```bash
docker compose stop
docker compose run --rm --no-deps -T ecampus sh -c "cat > /tmp/s.tgz && tar tzf /tmp/s.tgz > /tmp/liste && grep -q ecampus.db /tmp/liste && rm -f /data/ecampus.db* && tar xzf /tmp/s.tgz -C /data" < ecampus-data.tgz
docker compose start
```

L'archive contient le token, les réglages, tes notes et tâches perso et les abonnements aux notifications. Sur Cloudflare, tout est dans la base du Worker ; en cas de perte, tout se reconstruit en te reconnectant, sauf tes notes et tâches perso et les noms de matières que tu as changés. Pour les garder : Réglages, Compte, Notes et tâches perso, « Exporter » télécharge un fichier, « Importer » le reprend. Le même fichier sert entre la version web et l'appli Android.

**Désinstaller**
- Cloudflare : `npx wrangler delete` dans le dossier (ou, dans le tableau de bord, « Workers & Pages », ton Worker, Settings, Delete). Cela supprime aussi sa base, donc ton token et tes réglages.
- Docker : `docker compose down -v` (le `-v` supprime aussi les données).
- Pense à désinstaller l'appli de ton téléphone et à désactiver ses notifications.
- Côté eCampus, le token reste valable jusqu'à son expiration ; pour l'invalider, contacte l'assistance d'eCampus.

### Options de l'assistant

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

## Dépannage

**L'assistant d'installation s'arrête avec une erreur.** Lis le message : il explique la cause et donne les étapes. Relance ensuite `npm run setup`. Pour une panne qu'il ne connaît pas, il affiche les dernières lignes de la commande (mots de passe et jetons masqués) : copie-les dans une [demande](https://github.com/SphyserX/ecampus-open/issues).

**Je n'arrive pas à ouvrir l'adresse juste après le déploiement.** Attends une à deux minutes (certificat du sous-domaine), puis recharge.

**« Mot de passe manquant » ou l'appli refuse tout.** Le secret `APP_PASSWORD` n'est pas défini ou n'est pas encore pris en compte (quelques secondes). Lance `npx wrangler secret put APP_PASSWORD`, attends quelques secondes, recharge ; si ça persiste après une ou deux minutes, relance `npm run deploy`.

**Je ne me souviens plus du mot de passe de l'appli.** Redéfinis-le avec la même commande : l'ancien cesse de fonctionner en quelques secondes et toutes les sessions ouvertes sont fermées (compte jusqu'à une minute, le temps de la propagation). Si tu avais activé les notes, ressaisis alors tes identifiants dans Réglages, Notes.

**La connexion automatique échoue.** Lis le message : identifiant refusé (vérifie-le sur eCampus), établissement introuvable (règle `SSO_IDP`), double authentification ou page inattendue (utilise la [méthode manuelle](#méthode-manuelle)).

**« Token expiré » ou « invalidtoken ».** Reconnecte-toi : Réglages, Token eCampus.

**La synchro est « en échec ».** Réglages affiche le message. Cas fréquents : token expiré (active le [renouvellement automatique](#renouvellement-automatique-du-token-facultatif) pour ne plus avoir à t'en occuper), eCampus en maintenance (la prochaine synchro réessaie), lien iCal ou bulletin injoignable (le reste continue de fonctionner).

**Pas de notifications.**
1. Réglages doit afficher « Activées sur cet appareil ». Sinon touche le bouton et accepte la demande.
2. Android : Paramètres, Applications, ton appli (ou Chrome), Notifications : autorisées. Désactive l'économiseur de batterie pour Chrome.
3. iPhone : l'appli doit être ouverte depuis l'icône de l'écran d'accueil, pas depuis Safari.
4. L'appli doit être en HTTPS. Teste avec un rappel à 1 h sur un devoir qui approche, ou regarde les journaux (`npx wrangler tail` sur Cloudflare, `docker compose logs -f` sur Docker) : les lignes `push-envoi` montrent la réponse du service de notification.

**Les devoirs d'un autre groupe de TP apparaissent (ou les miens sont masqués).** L'appli lit tes groupes sur eCampus et masque les devoirs dont l'intitulé vise un autre groupe (`A1` à `D9`). Si tes groupes ne sont pas renseignés sur eCampus, tout s'affiche.

**L'emploi du temps est vide.** Réglages, Emploi du temps affiche le nombre de séances ou l'erreur rencontrée. Le lien doit renvoyer un fichier calendrier : ouvre-le dans un navigateur pour le vérifier. Les épreuves (DS, examen, partiel, contrôle continu, soutenance…) apparaissent dans « À rendre » quand leur intitulé le dit, par exemple `…; DS` ou `Analyse 2 - Examen`.

## Questions fréquentes

**Mon token est-il en sécurité ?** Il reste dans la base de ton Worker ou de ton serveur et n'est jamais renvoyé au navigateur. Comme pour tout hébergeur, ta confiance va à Cloudflare (ou à ta machine) : active la double authentification sur ton compte Cloudflare, et choisis un mot de passe d'appli fort.

**Ça me coûte quelque chose ?** Non, avec l'offre gratuite de Cloudflare. Pour une personne, tu restes très en dessous des quotas.

**Pourquoi taper mon mot de passe d'établissement dans l'appli ?** Seulement pour la connexion automatique (utilisé une fois, jamais gardé) et pour les notes (gardé chiffré, à ta demande). Tu peux t'en passer : la méthode manuelle n'en a pas besoin, et les notes et le renouvellement automatique sont facultatifs. Ne tape jamais ce mot de passe dans une installation qui n'est pas la tienne ou dont tu n'as pas déployé toi-même le code.

**Ça marche sur iPhone ?** L'appli s'installe et s'affiche. Les notifications demandent iOS 16.4 ou plus et l'appli ajoutée à l'écran d'accueil ; elles n'ont pas pu être testées sur un vrai iPhone.

**Et si mon établissement n'est pas l'UVSQ ?** Les devoirs, cours, annonces, agenda iCal et notifications devraient marcher avec n'importe quel Moodle (change `ECAMPUS_URL`). La connexion automatique demande de régler `SSO_IDP`, et peut ne pas fonctionner selon la page de connexion ; la méthode manuelle marche partout où le service mobile est activé. Les notes (ScoDoc de l'IUT de Vélizy), le format des intitulés de l'emploi du temps et la reconnaissance des groupes `A1` à `D9` sont propres à l'IUT.

**Puis-je l'utiliser à plusieurs sur un même Worker ?** Non : une installation, un utilisateur. Chaque camarade déploie la sienne.

## Limites connues

- **Cloudflare, plan gratuit** : l'appli découpe la synchro en tranches pour rester sous le plafond d'appels par exécution. Testé sur un compte gratuit, avec un faux eCampus (15 cours, 30 devoirs : environ 30 secondes) puis avec un vrai compte étudiant (environ 45 secondes), sans dépasser de limite. Les quotas gratuits sont largement suffisants pour une personne ; les limites évoluent, vérifie-les sur la page des tarifs de Cloudflare.
- **Emploi du temps depuis Cloudflare** : testé avec le Celcat de l'IUT de Vélizy, ça fonctionne (159 séances lues, DS et soutenances repérés). Si le serveur de ton établissement n'envoie pas son certificat intermédiaire et que Cloudflare refuse de s'y connecter, l'agenda affiche une erreur et le reste fonctionne ; Docker contourne le problème avec le dossier `certs/` (ajoute-y le certificat intermédiaire au format `.pem`).
- **Dépôt de fichiers** : 50 Mo par dépôt (`MAX_UPLOAD_MB`) ; sur Cloudflare, la mémoire d'un Worker est limitée, donc les très gros fichiers ne passent pas.
- **Connexion automatique et notes** : éprouvées avec un seul compte réel (IUT de Vélizy). D'autres établissements peuvent avoir une page de connexion différente : voir `SSO_IDP` et la méthode manuelle.
- **Notifications sur iPhone** : non testées sur un vrai appareil.
- **Langue** : interface en français.
- Les groupes de TP sont reconnus dans les intitulés (`A1` à `D9`).

## Sécurité : qui stocke quoi

### Comment on accède à l'appli (Cloudflare Workers)

Ton appli a une adresse publique, `https://ecampus.<ton-sous-domaine>.workers.dev`. Tu l'ouvres dans un navigateur ou depuis l'icône de l'appli installée, tu entres **le mot de passe de l'appli** (celui que tu as défini avec `npm run password`), et un cookie de session te garde connecté **30 jours sur cet appareil**. Chaque appareil se connecte séparément.

### Ce qui la protège

- **HTTPS** fourni par Cloudflare, sans rien à configurer.
- **Une page publique sans données** : n'importe qui peut voir l'écran de connexion, mais toute l'API répond « connexion requise » (401) sans session valide. Sans mot de passe défini, elle refuse tout.
- **Le mot de passe** est comparé à temps constant. Un appareil qui s'est déjà connecté une fois reçoit un second cookie (`ecampus_device`, un an, gardé à la déconnexion) : ses essais ont leur propre verrou, qu'un inconnu ne peut pas déclencher. Pour les autres appareils, cinq échecs bloquent leur adresse dix minutes, et cinquante échecs toutes adresses confondues bloquent les nouveaux appareils dix minutes. Les essais simultanés sont comptés avant d'être vérifiés.
- **Le cookie de session** est signé, illisible par le JavaScript de la page (`HttpOnly`), non envoyé par d'autres sites (`SameSite`) et limité au HTTPS (`Secure`). **Changer `APP_PASSWORD` ferme toutes les sessions ouvertes** : c'est le réflexe en cas de doute (téléphone perdu, mot de passe vu par quelqu'un). « Se déconnecter » efface aussi les copies locales ; sans réseau, la session est fermée à la prochaine ouverture avec réseau, et les fichiers de cours déjà ouverts restent lisibles jusque-là. Changer `APP_PASSWORD` coupe aussi les notifications des appareils qui ne se reconnectent pas (si tu viens de la 1.4.1 ou d'avant : mets à jour, laisse l'appli tourner dix minutes, puis change-le).
- **Les requêtes d'écriture venues d'un autre site sont refusées**, les fichiers de cours qui pourraient s'exécuter (HTML, SVG…) ne s'ouvrent jamais dans ton appli, et les liens venus d'eCampus qui ne sont pas en `http(s)` (`javascript:`, `data:`…) sont retirés.
- **L'auteur du projet n'a accès à rien** : le code tourne dans **ton** compte Cloudflare. Les secrets (`APP_PASSWORD`…) ne se relisent plus après leur enregistrement.

### Les limites, honnêtement

- **Un seul mot de passe, sans seconde étape.** Prends-en un long et propre à cette appli (gestionnaire de mots de passe). Qui le connaît a accès à tout ce que l'appli sait faire : lire tes devoirs et déposer des fichiers à ta place.
- **Un nouvel appareil peut être bloqué** (téléphone neuf, cookies effacés) : qui connaît l'adresse peut, en échouant cinquante fois depuis plusieurs adresses, empêcher les connexions depuis un appareil jamais connecté pendant dix minutes. Tes appareils déjà connectés ne sont pas touchés. En Docker derrière un reverse proxy, tous les clients ont l'adresse du proxy : cinq échecs suffisent alors à bloquer les nouveaux appareils.
- **Ton compte Cloudflare est la vraie clé** : celui qui y entre peut lire la base de ton Worker (token, réglages). Active la double authentification.
- Pour une couche de plus, Cloudflare Access peut se placer devant l'appli (non testé).

### Qui stocke quoi

| Donnée | Où | Comment |
|---|---|---|
| Mot de passe de l'appli (`APP_PASSWORD`) | secret Cloudflare, ou `.env` | jamais dans la base ; les sessions sont des cookies signés (HttpOnly, SameSite) |
| Token Cloudflare de la mise à jour en un clic | secret Cloudflare `CF_UPDATE` (posé par `npm run setup`), ou base de ton installation, chiffré (saisi dans l'appli) | jamais renvoyé au navigateur ; limité à Workers Scripts : Edit |
| Token eCampus | base de ton installation | jamais renvoyé au navigateur ni écrit dans les journaux |
| Identifiant et mot de passe de la connexion automatique | nulle part, sauf case « Renouveler mon token automatiquement » cochée | utilisés une fois, en mémoire |
| Identifiants des notes et du renouvellement du token (facultatifs) | base de ton installation | mot de passe chiffré (AES-256-GCM), clé dérivée de `APP_PASSWORD` (PBKDF2) : prends un mot de passe d'appli long |
| Lien iCal | base de ton installation | en clair, traité comme un secret léger |
| Devoirs, cours, annonces, notes et tâches perso | base de ton installation | copie locale d'eCampus |
| Bulletin : notes, absences et retards (si les notes sont activées) | base de ton installation | sans état civil, nom d'enseignant ni justificatif ; effacés avec les identifiants des notes |

- Le lien iCal est contrôlé : adresses `https://` seulement, redirections vérifiées une à une, et noms ou adresses du réseau local refusés (sur Docker, aussi les noms qui se résolvent vers une adresse privée). Ce contrôle est un garde-fou, pas un pare-feu : un nom qui changerait de réponse au dernier moment pourrait lui échapper.
- Les fichiers de cours passent par l'appli (le token reste côté serveur) ; les types actifs (HTML, SVG…) sont forcés en téléchargement.
- Les dépôts de fichiers relisent l'état réel d'eCampus avant d'écrire, demandent confirmation et vérifient le résultat ; rien n'est envoyé automatiquement.
- Aucune donnée n'est envoyée à l'auteur du projet ni à un tiers, hormis eCampus, ton lien iCal, le site des bulletins, le service de notification de ton navigateur, et GitHub : ton serveur lui demande une fois par jour, ou quand tu le demandes, (une fois par heure après un échec) quelle est la dernière version publiée. Cette requête ne contient rien de toi (ni cookie, ni identifiant, ni donnée de l'appli) ; GitHub voit seulement l'adresse de ton serveur. `UPDATE_CHECK=off` la supprime. De la même façon, ton serveur lit les messages du projet sur GitHub au plus toutes les 6 heures (une fois par heure après un échec), sans rien envoyer de toi ; `BROADCAST_CHECK=off` supprime cette lecture.

## Développement

```bash
npm install && npm run build && npm start   # lance l'appli sans Docker (Node 24 ou plus), http://127.0.0.1:3000
npm test                 # tests du cœur, du serveur et de l'appli Android (faux eCampus, aucun compte nécessaire)
npm run test:worker      # base et Worker complet sous workerd local, avec un faux eCampus
node scripts/mock-moodle.mjs   # faux eCampus seul (port 8788, connexion de test : etudiant / mot-de-passe-fictif)
```

Le dépôt contient la version web et l'appli Android :

| Dossier | Contenu |
|---|---|
| `core/` | fonctionnement commun aux deux : synchro, dépôts, emploi du temps, bulletin, rappels, messages, routes `/api/*` communes |
| `ui/` | écrans et styles communs. Ce qui diffère (bandeaux, choix des fichiers d'un dépôt, textes) leur vient du module `$plateforme` de chaque version |
| `server/`, `node/`, `worker/`, `web/` | version web : mot de passe, connexion automatique, Web Push, mise à jour en un clic ; entrées Node et Cloudflare ; connexion, réglages et styles propres |
| `mobile/` | appli Android : ce qui n'existe que sur le téléphone, ses réglages et son code natif ([README](mobile/README.md)) |

Le cœur ne connaît ni le web ni Android : ce qui diffère lui est fourni par la plateforme (`core/runtime.mjs`, branché par `server/runtime.mjs` et `mobile/local/runtime.mjs`). Une route propre à une plateforme se déclare dans sa couche, un écran ou un onglet propre dans son `App.svelte`. Il accède à la base par une interface asynchrone (`core/db.mjs`) dont les transactions sont des générateurs : `db.tx(function* (t) { yield t.run(…) })`, exécutées d'un bloc dans un Durable Object, sans rien pouvoir attendre d'autre que la base.

**Faire évoluer la base.** `SCHEMA` (`core/schema.mjs`) est la version 1, commune, et ne change plus. Le web et Android numérotent leurs évolutions à part : `server/schema.mjs` et `mobile/local/schema.mjs`. La base porte sa famille (`meta.schema_family`), et le code de l'autre la refuse. Toute colonne, table ou index s'ajoute à `MIGRATIONS` (une instruction ne contient pas de `;` suivi d'un retour à la ligne ni de ligne commençant par `--` : le Worker la découperait ; `ensureSchema` les refuse) : `{ version: 2, up: ['ALTER TABLE …'] }`, puis 3, 4… sans trou. La version appliquée est dans `meta.schema_version` ; `test/migrations.test.mjs` montre les cas couverts (base ancienne, échec annulé, base plus récente refusée), et `test/anciennes-bases.test.mjs` ouvre des bases créées par les versions publiées (`test/bases/`).

**Publier une version.** Changer `VERSION` dans `server/version.mjs` et `version` dans `package.json` et `package-lock.json` (un test vérifie qu'elles sont égales), écrire la section `## X.Y.Z` de `CHANGELOG.md` (un test l'exige), fusionner sur `main`, puis `npm run release` depuis `main` à jour. Le script construit le front et le Worker (`wrangler deploy --dry-run`, rien n'est déployé), fabrique `ecampus-worker.json`, le vérifie avec la même fonction que l'appli, et crée la release GitHub `vX.Y.Z` avec les notes de `CHANGELOG.md` et le paquet joint. `npm run release -- --prerelease` publie une préversion, que les installations ne voient pas (essais). `npm run release -- --essai` construit et vérifie tout, puis montre ce qui serait publié, sans rien écrire sur GitHub. Publier dans l'ordre croissant des versions : l'annonce suit la release que GitHub désigne comme « latest », c'est-à-dire la dernière créée hors préversion (une étiquette d'une autre forme, comme `v1.2.0-rc1`, est ignorée avec une ligne dans les journaux). Le lien « Comment mettre à jour » du bandeau pointe vers la section « Mettre à jour, sauvegarder, désinstaller » de ce README : un fork la garde sous ce titre. `UPDATE_URL` remplace l'adresse interrogée (fork, tests).

**Publier une version de développement.** Le travail en cours est sur la branche `dev`, les stables partent de `main`. Une version de développement s'appelle `X.Y.Z-dev.N` (N de 1 à 98) et prépare la `X.Y.Z` : elle a les mêmes trois fichiers à changer, et partage la section `## X.Y.Z` de `CHANGELOG.md`, complétée au fil des versions. `npm run release`, depuis `dev` à jour, crée la préversion `vX.Y.Z-dev.N` avec son paquet, puis dépose son numéro dans `version.json`, sur la release fixe `web-dev`, que seules les installations du canal dev lisent. Si l'envoi s'arrête entre les deux, la version existe sans être annoncée : supprimer cette préversion et son étiquette (`gh release delete vX.Y.Z-dev.N --cleanup-tag`), puis relancer. Pour sortir la stable : fusionner `dev` dans `main`, changer le numéro en `X.Y.Z`, publier depuis `main`. Trois règles :
- un correctif publié depuis `main` est fusionné dans `dev`, puis publié dans une nouvelle version de développement : une stable plus ancienne n'est jamais proposée à une version de développement ;
- une migration de base publiée dans une version de développement ne change plus : une correction est une migration de plus ;
- une version de développement ratée se remplace par la suivante, aucune installation ne revient en arrière.

**Publier un message.** Modifier `announcements.json` à la racine, sur la branche `main` : les installations le relisent dans les 6 heures (le cache de GitHub peut ajouter quelques minutes). Format : `{ "messages": [ { "id": "sondage-2027", "title": "Ton avis sur l'appli", "body": "Deux minutes pour répondre.", "link": "https://…", "linkLabel": "Répondre", "until": "2027-01-31", "notify": true } ] }`. Seuls `id` (lettres, chiffres, tirets, 64 au plus, jamais réutilisé) et `title` (120 caractères au plus) sont obligatoires ; `body` (1000 au plus, texte brut), `link` (`https://` seulement), `linkLabel` (40 au plus), `until` (dernier jour affiché, `AAAA-MM-JJ`) et `notify` (une notification, une seule fois) sont facultatifs. Une entrée invalide est ignorée, les autres restent ; 10 messages au plus. Retirer un message de la liste le retire de toutes les installations. Rien ne remonte : pour recueillir des réponses, mettre un lien vers un formulaire externe.

`node/` sert l'appli avec SQLite sur disque, `worker/` avec un Durable Object (SQLite intégré à Cloudflare). La synchro est une file de tâches reprenable (`core/sync.mjs`) : sur Cloudflare, chaque tranche reste sous le plafond d'appels sortants d'une exécution. Une intégration continue construit et lance l'image Docker à chaque envoi.

## Crédits

- [Scodoc_Notes](https://github.com/SebL68/Scodoc_Notes), de SebL68 : la passerelle qui publie les bulletins ScoDoc aux étudiants dans de nombreux IUT. L'onglet **Notes** de Campuni lit les notes et les absences sur le site des bulletins qu'elle fait tourner.
- [ScoDoc](https://scodoc.org) : le logiciel de suivi de la scolarité d'où viennent ces notes, et dont le simulateur reprend la formule de calcul.

Campuni est un projet indépendant : il n'est ni affilié à ces deux projets, ni approuvé par leurs auteurs.

## Licence

MIT. Voir [`LICENSE`](LICENSE).
