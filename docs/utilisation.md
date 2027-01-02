# Utiliser Campuni

## Ce que fait chaque écran

- **À rendre** : tes devoirs triés par échéance, avec leur état (rendu, brouillon, en retard) et le détail de la consigne. L'échéance tient compte d'une prolongation accordée par le prof. Les tests eCampus qui ferment bientôt, les DS et les soutenances de l'emploi du temps y figurent aussi. Un devoir rendu autrement (papier, mail) ou un test se marque « Fait » ; un retard de plus de 30 jours passe dans « Anciens ».
- **Dépôt de fichiers** depuis l'appli : elle relit l'état réel d'eCampus, te demande confirmation, envoie, puis vérifie que tout est bien arrivé. Rien n'est envoyé automatiquement. Tu peux aussi retirer tous tes fichiers : le devoir ne compte plus comme rendu (un texte en ligne reste ; le dépôt d'une équipe se retire sur eCampus).
- **Recherche** depuis « À rendre », sans tenir compte des accents ni des majuscules : devoirs, fichiers, liens et sections des cours, annonces.
- **Rappels réglables** : pour les devoirs et pour les DS et soutenances, de 7 jours à 1 heure avant. Tu choisis aussi si tu veux être prévenu des nouveaux devoirs, des nouvelles notes, des annonces et des changements d'emploi du temps.
- **Note et commentaire du prof** sur chaque devoir, avec ses fichiers annotés. Un devoir noté sans dépôt (oral, papier) passe dans les rendus.
- **Absences et retards** sous la moyenne (avec les notes activées, si ton IUT les publie), et une alerte quand une absence est à justifier.
- **Agenda** (emploi du temps + échéances), **cours** (fichiers et liens), **annonces** des profs, **notes** (bulletin, facultatif) et **notes perso** sur chaque devoir.
- **Tâches perso** à côté des devoirs (« relire le chapitre 3 »), avec échéance et matière facultatives, rappels compris. Elles restent dans l'appli : rien n'est envoyé à eCampus. Notes et tâches perso s'exportent dans un fichier.
- **Sur l'appli Android seulement** : un widget d'écran d'accueil (prochaines échéances et prochain cours) et « Partager vers Campuni » depuis une autre appli, qui ajoute un fichier au dépôt préparé d'un devoir sans rien envoyer.
- **Application installable** sur Android et iPhone. Elle s'ouvre tout de suite et reste lisible sans réseau.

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
- **Ce que j'ai testé** : un vrai compte de l'IUT de Vélizy (page de connexion d'eCampus, serveur d'identité Shibboleth, CAS, page de consentement, retour du token), depuis un Worker Cloudflare gratuit, et un faux eCampus qui reproduit l'enchaînement. Si elle échoue chez toi, **le message affiché décrit les étapes parcourues** (sans donnée personnelle) : copie-le dans un ticket, et passe à la méthode manuelle.

### Renouvellement automatique du token (facultatif)

Le token expire un jour. Par défaut, l'appli te le signale (bandeau, notification) et tu te reconnectes à la main. Si tu préfères que **l'appli se reconnecte toute seule**, tu peux l'autoriser :

- **à la connexion** : coche « Renouveler mon token automatiquement » sous les champs ;
- **plus tard** : Réglages, Renouvellement du token, Activer.

Dans ce cas, ton identifiant et ton mot de passe sont **gardés chiffrés sur ton serveur** (AES-256-GCM, clé dérivée de `APP_PASSWORD` par PBKDF2, 100 000 itérations, sel propre à chaque secret). Quand eCampus refuse le token, l'appli rejoue la connexion, enregistre le nouveau token et reprend la synchro, sans notification. Si les identifiants sont refusés un jour (mot de passe changé), le renouvellement **se désactive de lui-même** et tu reçois la notification « token expiré » ; après un échec passager, l'appli attend dix minutes avant de réessayer. Le mot de passe n'est renvoyé qu'au serveur de connexion de la dernière réussite, en HTTPS : si son adresse change, rien n'est envoyé, le renouvellement se désactive et le message donne la nouvelle adresse. Cette adresse est retenue à la première connexion réussie depuis la version 1.4.2.

- Ces identifiants sont ceux qui servent aussi aux [notes](#notes-bulletin) : si tu as activé les notes, activer le renouvellement **ne stocke rien de plus**. Chacune des deux options s'éteint sans effacer l'autre ; les identifiants ne sont effacés que quand plus rien ne les utilise.
- Désactivé par défaut. **Ce mot de passe ouvre tout ton compte universitaire** : c'est un choix de confort contre un risque réel. Active la double authentification sur ton compte Cloudflare (ou protège ton serveur) si tu le coches.
- Ce que j'ai testé : le mécanisme, contre un faux eCampus dont le token est invalidé en cours de route (reconnexion, reprise de la synchro, mot de passe refusé, pas de réessai en boucle). L'activation depuis les réglages, qui fait une vraie connexion, est testable avec ton compte ; je ne peux pas provoquer à la demande l'expiration réelle d'un token.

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

<p align="center">
  <img src="ecran-simuler.png" width="230" alt="Simulateur : une note de 14 ajoutée en mathématiques fait passer la moyenne générale à 13,73, soit 0,21 de plus">
</p>

*(Capture avec des données inventées.)*

**Activation** : Réglages, Notes, Activer. Entre l'identifiant et le mot de passe de ton établissement (les mêmes que pour eCampus). Ils sont **vérifiés** auprès du site des bulletins, puis **gardés chiffrés** sur ton serveur : contrairement à la connexion à eCampus, le mot de passe est nécessaire à chaque synchro, parce que le site des bulletins ne donne pas de clé durable. « Désactiver les notes et oublier mes identifiants » les efface, ainsi que les notes et les absences enregistrées. Si le renouvellement automatique du token est actif, les identifiants restent pour lui (le bouton le dit) ; s'ils viennent de la configuration du serveur (`UVSQ_USER`), l'appli ne peut pas les effacer et le dit aussi.

- **Ce mot de passe ouvre tout ton compte universitaire.** N'active les notes que si tu en as besoin.
- Le chiffrement (AES-256-GCM) utilise une clé dérivée de `APP_PASSWORD` (PBKDF2, 100 000 itérations, sel propre à chaque secret), qui n'est pas dans la base : une copie de la base seule ne livre pas le mot de passe, **à condition que `APP_PASSWORD` soit long** (12 caractères au moins) : un mot de passe d'appli court pourrait être retrouvé par force brute à partir d'une copie de la base. Si tu changes `APP_PASSWORD`, ressaisis tes identifiants pour les notes. Sans `APP_PASSWORD` (usage local), la clé est gardée dans la base : protection plus faible.
- Le site des bulletins par défaut est celui de l'IUT de Vélizy (`https://bulletins.iut-velizy.uvsq.fr`). Pour un autre IUT, définis `SCODOC_URL`, si son ScoDoc utilise la même passerelle et un CAS compatible (je ne l'ai pas testé).
- Je l'ai testé avec un vrai compte de l'IUT de Vélizy, depuis un Worker Cloudflare gratuit : le bulletin se synchronise.
- Alternative par configuration : `UVSQ_USER` et `UVSQ_PASSWORD_B64` (mot de passe encodé en base64). macOS et Linux : `printf '%s' 'mon mot de passe' | base64`. PowerShell : `[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('mon mot de passe'))`. Sur Cloudflare, ce sont des **secrets** (`npx wrangler secret put UVSQ_PASSWORD_B64`). Les identifiants saisis dans l'appli l'emportent.

## Notifications

Réglages permet de choisir, pour les devoirs et pour les DS et soutenances, **quand** tu es prévenu (de 7 jours à 1 heure avant), et d'activer ou non les alertes de nouveaux devoirs et de dates changées, de nouvelles notes (devoir noté, bulletin), d'absences à justifier, d'annonces et de changements d'emploi du temps. Les tests eCampus suivent les rappels des devoirs. Les alertes de notes ne donnent jamais la note, qui se lirait sur un écran verrouillé ; celle d'une absence donne sa date et son heure. Une note mise sur un devoir arrive à la synchro suivante, ou dans la journée pour un devoir échu depuis plus de 30 jours ; elle n'arrive plus une fois le cours terminé. Une notification n'est jamais envoyée deux fois, et un devoir rendu, noté par le prof, marqué « Fait » ou retiré d'eCampus ne déclenche plus de rappel. Par défaut : devoirs à 3 jours, 1 jour et 3 heures ; DS à 2 jours.

- **Android** : installe l'appli depuis Chrome (menu, « Installer l'application »), ouvre Réglages et active le bouton Notifications. Dans Samsung Internet, la demande d'autorisation peut ne pas s'afficher : utilise Chrome.
- **iPhone** (iOS 16.4 ou plus) : seulement depuis l'appli ajoutée à l'écran d'accueil (Safari, Partager, « Sur l'écran d'accueil »), ouverte depuis son icône. **Je n'ai pas pu le tester sur un vrai iPhone** : si ça ne marche pas, ouvre un ticket avec la version d'iOS.
- **Ordinateur** : Chrome et Edge fonctionnent aussi.
- **HTTPS obligatoire** (Cloudflare l'apporte ; sur Docker, voir la section Docker).
- Si rien n'arrive : [Dépannage](depannage.md#dépannage).
