# Audit de sécurité (version 0.7.0) et chasse aux bugs (versions 0.7.2 et 0.7.3)

Audit offensif mené sur l'APK de test (émulateur Android 17) contre le faux eCampus, et lecture du code natif et JS.
Rejouable : `node tools/e2e-emulator.mjs audit` (WebView et pont natif) et `npm test` (charges hostiles, tests « audit »).

## Ce qui a été attaqué, et le résultat

| Attaque | Résultat |
|---|---|
| HTML hostile d'eCampus (consigne, annonce) : `<script>`, `onerror`, `onload`, `ontoggle`, liens `javascript:`, `data:`, `intent://`, `iframe srcdoc`, `style`, `meta refresh`, `base`, images de pistage | Retiré par le nettoyage (sanitize-html, mêmes règles qu'ecampus-open) ; rien ne s'exécute dans la vraie WebView |
| Gestionnaire inline qui aurait échappé au nettoyage | Bloqué par la CSP de la page (violation signalée, rien d'exécuté) |
| Notes perso piégées (y compris par un fichier importé) | Texte échappé avant mise en forme ; seuls des liens http(s) sont produits |
| `fetch` ou `XMLHttpRequest` vers un autre site depuis la page | Refusés (couche locale : 403 ; CSP `connect-src 'self'`) |
| Pont natif appelé directement (ce qu'obtiendrait un script injecté) : chemins `..` vers les préférences ou la base, envoi de la base, jeton rattaché à un autre site, appel web service vers un autre site, page de connexion d'un autre domaine, intent vers une autre appli, `file://` | Tout refusé par le code natif |
| Intention forgée par une autre appli (écran à ouvrir depuis une notification) : `javascript:`, injection dans la route, URL externe | Ignorée ; seule une route de la forme `#/a/123` est acceptée |
| Jeton au repos | Jamais en clair : chiffré par une clé de l'Android Keystore ; absent de la base, du cache WebView et des journaux |
| Journaux | Aucune trace du retour de connexion, du jeton ni des URL de fichiers (journaux de Capacitor coupés) |
| Composants exposés | Seule l'activité principale ; les services exportés de WorkManager et AndroidX sont protégés par des permissions système |
| Sauvegardes Android | Désactivées (`allowBackup=false`, règles d'extraction excluant tout) |
| Réseau | HTTPS seulement (HTTP refusé) ; autorités système, plus le certificat intermédiaire de Celcat pour ses deux noms seulement |
| Dépendances JS | `npm audit` : 0 vulnérabilité connue |
| Mise à jour : manifeste ou APK falsifiés (empreinte fausse, version annoncée différente, APK signé par une autre clé, adresse fournie par un script) | Refusés avant l'installateur : empreinte SHA-256, nom de paquet, version et certificats comparés à l'appli installée ; l'adresse est fixée à la construction. Android revérifie la clé et demande confirmation |
| Mise à jour : retour à une version plus ancienne, double appel simultané, réponse énorme ou lente | Refusés (version strictement plus récente ; une installation à la fois ; manifeste limité à 64 Ko, APK à 200 Mo et à la taille annoncée ; 20 s pour le manifeste, 15 min pour l'APK) |

## Identifiants gardés (0.8.0 et 0.8.1)

Ajouté après l'audit offensif ci-dessus, qui n'a pas été rejoué sur cette partie ; relu et testé séparément.

- Rien n'est lu ni gardé sans l'option « Garder mes identifiants », désactivée par défaut.
- Avec l'option, le natif lit l'identifiant et le mot de passe à l'envoi du formulaire, et ne les enregistre que si la
  connexion aboutit. Chiffrement AES-GCM, clé de l'Android Keystore distincte de celle du jeton. Le mot de passe n'est
  jamais rendu à l'interface web.
- Il n'est envoyé qu'en HTTPS, à l'hôte où il a été tapé ou au CAS du site des bulletins, fixé à la construction. Un refus
  bloque tout nouvel envoi jusqu'à la prochaine connexion manuelle.
- L'état civil du relevé ScoDoc (nom, INE, date de naissance) est retiré avant l'enregistrement.
- « Oublier » et la déconnexion effacent les identifiants et le bulletin.

## Corrigé pendant l'audit

1. Le code natif acceptait de lier le jeton à n'importe quel site, et d'ouvrir la page de connexion sur n'importe quelle
   adresse https. Un script injecté aurait pu afficher une fausse page de connexion dans la fenêtre de confiance. Le site
   est désormais fixé à la construction de l'APK (`BuildConfig.ECAMPUS_URL`), et le natif refuse tout autre site.
2. Les écrans Cours, Agenda et Annonces ne se rafraîchissaient pas après une synchro (trouvé par le test de contenu hostile).
3. Mise à jour (0.7.0) : deux installations lancées en même temps écrivaient le même fichier ; elles sont désormais
   sérialisées. Un dépôt privé (404) s'affichait « Appli à jour » : l'appli dit maintenant « Aucune version publiée ».

Corrigé plus tôt dans le projet : Capacitor écrivait le retour de connexion (jeton compris) dans le journal Android ; un
dépôt préparé aurait pu retirer d'eCampus un fichier ajouté ailleurs après la préparation.

## Risques résiduels (choix assumés, à revoir si besoin)

- **Base locale non chiffrée** (devoirs, contenus des cours, bulletin, notes perso) : protégée par le bac à sable d'Android, mais
  lisible sur un téléphone rooté ou par une analyse du stockage. Option : chiffrement SQLCipher avec une clé du Keystore.
- **Mot de passe gardé** (option) : il ouvre tout le compte universitaire. Le Keystore empêche de lire une copie du
  stockage, mais un téléphone rooté ou compromis peut le faire déchiffrer par l'appli.
- **Messages de l'auteur** : quiconque peut écrire sur la branche `main` du dépôt peut afficher un message et un lien à tous
  les utilisateurs. L'appli n'affiche que du texte, n'accepte que des liens https et ne les ouvre que si on les touche.
- **Fichiers téléchargés et exports de notes** : en clair, dans le dossier privé de l'appli ou là où l'utilisateur
  enregistre l'export.
- **Page de connexion** : c'est la vraie page de l'université dans une WebView. La protection contre l'hameçonnage repose
  sur le bandeau qui affiche l'hôte (« Connexion sécurisée · ecampus.paris-saclay.fr ») et sur le fait que le natif n'ouvre
  que l'adresse launch.php d'eCampus.
- **Mise à jour** : quiconque obtient la clé de signature peut publier une mise à jour acceptée. Elle reste hors du dépôt
  (`~/.android-keys/ecampus-mobile/`). Un compte GitHub compromis seul ne peut que bloquer les mises à jour. La recherche
  quotidienne révèle l'adresse IP du téléphone à GitHub.
- **Non testé sur le vrai eCampus** : le dépôt. La reconnexion automatique y a été essayée, sans attendre une vraie
  expiration du jeton.

## Chasse aux bugs (versions 0.7.2 et 0.7.3)

Point de départ : un bug trouvé sur un vrai téléphone et vu par aucun test (identifiant de devoir lu à 0 par le code
natif, « Chemin refusé » au choix d'un fichier). Les tests d'alors contournaient le vrai point d'entrée et le faux
eCampus était plus tolérant que Moodle. Méthode, pour chaque bug : un test qui le reproduit et échoue, le correctif, le
test qui passe.

### Moyens mis en place

- **Moodle 4.5 de test** (serveur local, données fictives) : `node tools/real-moodle.mjs` fait tourner le cœur de l'appli contre
  lui, et les mêmes sondes contre le faux eCampus ; toute différence est un bug du faux ou de l'appli. APK de test dédié
  (`bash tools/build-apk.sh moodle`, paquet `.moodle`) ; l'APK réel reste verrouillé sur ecampus.paris-saclay.fr.
- **Tests par la vraie interface** (`tools/e2e-emulator.mjs`) : appuis dans la WebView, sélecteur de fichiers Android
  (DocumentsUI) sur des fichiers aux noms piégés, feuille de confirmation, installateur Android, enregistrement et
  ouverture de documents. Chaque méthode du pont natif est déclenchée par un geste.
- **Cas de vie réelle** sur émulateur : appli tuée pendant un téléchargement, stockage presque plein, réseau coupé
  pendant un envoi, jeton expiré pendant un dépôt, deux dépôts préparés, fichier de 120 Mo, rotation, tablette,
  changement de fuseau horaire, arrêt forcé puis réouverture sans réseau.
- **Fuzzing du cœur** (`test/fuzz.test.mjs`, fast-check) : HTML d'eCampus, Markdown des notes, emploi du temps, noms de
  fichiers, types autorisés ; sorties relues par un analyseur HTML conforme (parse5). Chaque propriété a été vérifiée
  par mutation (un défaut volontaire est bien détecté).
- **Analyse statique** : lint Android à 0 erreur ; detekt (Kotlin) à 0 problème, sans ligne de base.
- **Plusieurs versions d'Android** : batterie complète sur Android 17 (145 vérifications, 0 échec), Android 14 (API 34,
  145 vérifications, 0 échec, rotation et tablette comprises) et contre le Moodle de
  test (25 vérifications par l'interface, 29 par le cœur). Android 8.0 (API 26, WebView d'origine Chrome 69) : tous les
  cas joués, en plusieurs passages ; trois restent en échec sur cette image lente (« lent » : liste lue en 58 s pendant une
  synchro sur réseau très lent, contre 0,3 s sur Android 17, cause non analysée ; « fichiers » et « tue » : délais).
  Android 11 (API 30, image sans sélecteur de fichiers) : tous les cas sans sélecteur passent (80 vérifications) ; c'est là qu'est apparu le bug 12. WebView plus ancienne que Chrome 69 : page d'explication (mettre à jour
  « Android System WebView ») au lieu d'un écran blanc.
- **Monkey** : 2 × 5000 évènements sur Android 17, aucun plantage ni blocage.

### Bugs trouvés et corrigés

| # | Symptôme | Cause | Test |
|---|---|---|---|
| 1 | Dépôt bien reçu par eCampus mais laissé « écart » sur le téléphone | Moodle retire `' " : & < >`… des noms (« Capture d'écran.png » devient « Capture décran.png ») ; l'appli comparait les noms d'origine | test du cœur ; `depotui` (DocumentsUI) ; Moodle de test |
| 2 | Fichier d'un type refusé accepté par l'appli, refusé ensuite par eCampus | les groupes de types de Moodle (`image`, `document`…) et les types MIME étaient ignorés | test du cœur (table exportée de Moodle 4.5) |
| 3 | Plus aucun envoi possible sur un devoir | un fichier déjà déposé au nom long (valide pour Moodle) donnait un nom de copie temporaire trop long pour le système de fichiers | trouvé par le Moodle de test ; test du cœur |
| 4 | « Copie du fichier impossible » en choisissant un fichier au nom long ; copies partielles laissées si la copie échoue | la copie portait le nom choisi (limite de 255 octets), et rien n'effaçait les copies d'un choix raté | `depotui`, `plein` (échec sur l'ancien APK, réussite ensuite) |
| 5 | Heure d'un cours fausse la nuit d'un changement d'heure | décalage de Paris lu à un instant approché, une seule fois | test du cœur (toutes les demi-heures de 2026) |
| 6 | Messages « Échec de l'envoi (notoken) », « (network) » | code technique anglais montré tel quel | tests du cœur ; `coupure`, `jetondepot` |
| 7 | Espace disque perdu pour toujours après une appli tuée pendant un téléchargement | morceau « .part » et copies orphelines jamais effacés | `tuedl` (échec sur l'ancien APK, réussite ensuite) |
| 8 | « Le dépôt est fermé sur eCampus » sur un devoir dont l'état n'a pas encore été relu ; préparation hors ligne impossible | état inconnu affiché comme « fermé » | test du cœur |
| 9 | Android 8 à 10 avec une WebView non mise à jour : écran blanc ; une fois le JS corrigé, écran d'un devoir impossible à faire défiler jusqu'au dépôt, messages qui plantent | JS compilé pour des WebView récentes ; CSS `inset` et `dvh` inconnus de Chrome 69 ; `replaceChildren` absent | batterie complète sur l'émulateur Android 8.0 (WebView Chrome 69) : échec, puis réussite |
| 10 | Android 8 à 10 : synchro appli fermée toujours en échec (pas de nouveaux devoirs signalés, rappels d'un devoir rendu ailleurs toujours affichés) | le code natif écrivait avec `INSERT … ON CONFLICT DO UPDATE`, inconnu du SQLite d'Android avant Android 11 | `arriereplan` sur l'émulateur Android 8.0 : échec (SQLiteException), puis réussite |
| 11 | Android 14 et avant : après un arrêt forcé (réglages, gestionnaire de batterie), plus aucun rappel tant qu'une synchro n'a pas réussi (appli rouverte hors ligne) | un arrêt forcé efface les alarmes ; seul le redémarrage du téléphone les reposait (sur Android 17 elles revenaient à l'ouverture, mécanisme non identifié : test vert sur cette version seulement) ; elles sont maintenant reposées à chaque ouverture | `rearm` sur l'émulateur Android 14 : 0/64 rappels, puis 64/64 |
| 12 | Appli fermée net en touchant « Ajouter des fichiers » (ou en exportant, important les notes) sur un téléphone sans sélecteur de fichiers (appli « Fichiers » désactivée, système allégé) | l'absence d'appli pour `ACTION_OPEN_DOCUMENT` / `ACTION_CREATE_DOCUMENT` n'était pas prévue : exception non rattrapée dans le pont natif ; selon l'état de l'appli, Android rendait aussi un simple « annulé » (rien ne se passait) | `sansselecteur` (DocumentsUI désactivé ; image Android 11 qui n'en a pas) : appli tuée, puis message affiché |
| 13 | Devoir rendu en équipe (par un camarade ou par soi) affiché « En retard », sans les fichiers ni le texte du groupe ; trouvé sur un vrai téléphone | la remise d'un devoir d'équipe est dans `lastattempt.teamsubmission` ; l'appli (et la synchro appli fermée) lisaient `lastattempt.submission`, la remise personnelle, vide | tests du cœur (faux eCampus avec devoirs d'équipe) : échec, puis réussite ; Moodle de test (devoir d'équipe rendu par un camarade) : échec, puis réussite |
| 14 | Dépôt refusé (« eCampus a renvoyé une erreur ») sur tout devoir qui accepte aussi un texte en ligne | Moodle enregistre le texte avec les fichiers et échoue en base (`dmlwriteexception`) si l'éditeur de texte n'est pas envoyé ; le texte déjà rendu est maintenant relu et renvoyé tel quel (un texte avec images est laissé à eCampus, message clair) | trouvé par le Moodle de test ; tests du cœur : échec, puis réussite |
| 15 | Android 8 : écran vide près d'une minute à l'ouverture (58 à 62 s pour lire la liste) | une requête par cours (nom choisi) et trois par événement de l'agenda ; chaque requête traverse le pont natif, à 250-700 ms juste après l'ouverture sur cette version (2-30 ms sur Android 17, d'où un test vert là) ; trois lectures de l'accueil lancées en même temps | `lent` sur l'émulateur Android 8.0 : 62 s, puis 8 à 10 s (le reste est le coût du pont à froid sur l'émulateur) |
| 16 | WebView trop ancienne : écran noir au lieu de la page qui demande de mettre à jour « Android System WebView » | la page d'explication était déclarée sous `android.errorPath`, clé que Capacitor ne lit pas (il lit `server.errorPath`) : faute de page, il chargeait l'appli | trouvé sur l'émulateur Android 8.0 (WebView Chrome 69, seuil 114) : écran noir, puis page affichée |

### Limites connues

- Rotation en paysage sur un téléphone large (861 px CSS et plus) : la mise en page passe à deux volets et une feuille de
  confirmation ouverte se ferme ; le dépôt préparé reste intact (il suffit de toucher « Envoyer » de nouveau).
- Android 8 minimum, et une WebView Chrome 114 ou plus récente (juin 2023) : en dessous, l'appli affiche une page qui
  demande de mettre à jour « Android System WebView » par le Play Store. Chromium s'arrête à la version 138 sur Android 8 et 9
  (annonce de juin 2025), au-dessus de ce seuil : seuls les téléphones dont la WebView n'est plus mise à jour sont exclus.

### Faux eCampus corrigé (plus fidèle à Moodle)

Zone de brouillon d'un numéro inconnu : Moodle l'accepte, le faux la refusait. Groupes de types : le faux acceptait
`.heic`, `.webp` (image) et `.txt` (document), que Moodle refuse. Échéances recalculées à chaque appel : elles sont
désormais fixes, comme sur un vrai serveur. Relance fiable (`bash tools/mock.sh`) : un serveur périmé a faussé des
résultats deux fois.
