# Configuration complète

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
