# Campuni pour Android

*Pour eCampus (Moodle).*

**Tes devoirs, ton emploi du temps, tes cours et tes notes. Une seule appli, même sans réseau.**

On en a eu marre de jongler : eCampus pour les cours et les rendus, un site pour l'emploi du temps, un autre pour les notes, et les mails par-dessus. Ici, tout est au même endroit, et l'appli te prévient avant chaque échéance.

L'appli lit eCampus (le Moodle de l'université Paris-Saclay) directement depuis ton téléphone. Pas de serveur à installer, pas de compte à créer : tu te connectes avec tes identifiants de l'université, et tes données restent chez toi.

<p align="center">
  <img src="docs/ecran-devoirs.png" width="200" alt="Accueil : prochain cours, prochain devoir et liste des devoirs par échéance">
  <img src="docs/ecran-agenda.png" width="200" alt="Agenda : cours, devoirs, DS et soutenances">
  <img src="docs/ecran-notes.png" width="200" alt="Notes : moyenne générale, rang, compétences et ressources">
  <img src="docs/ecran-depot.png" width="200" alt="Fiche d'un devoir : échéance, consignes et dépôt de fichiers">
</p>

*(Captures avec des données inventées.)*

**[Télécharger la dernière version (.apk)](https://github.com/SphyserX/ecampus-open/releases/tag/android)**

> **Appli non officielle, non affiliée** à l'UVSQ, à l'université Paris-Saclay ni à Moodle. Tu l'utilises sous ta responsabilité, dans le respect du règlement de ton établissement.
>
> **Elle peut cesser de marcher à tout moment**, en partie ou complètement, si eCampus, la page de connexion ou le site des notes change. Pour un rendu important, vérifie toujours sur eCampus.

## Ce que fait l'appli

- **Accueil** : ton prochain cours, puis tes devoirs classés par urgence, avec leur état (rendu, brouillon, en retard) et leur vraie échéance, prolongation comprise. Les tests eCampus qui ferment bientôt, les DS et les soutenances de l'emploi du temps y figurent aussi. Un devoir rendu autrement ou un test se marque « Fait ».
- **Dépôt de fichiers** : tu prépares ton dépôt même hors ligne. Rien ne part sans que tu touches « Envoyer » et que tu confirmes ; l'appli vérifie ensuite que tout est bien arrivé.
- **Partager vers Campuni** : depuis une autre appli (scanner, fichiers, messagerie), « Partager » puis Campuni ; tu choisis le devoir et le fichier rejoint son dépôt préparé. Rien n'est envoyé tant que tu ne l'as pas demandé sur la fiche.
- **Widget** d'écran d'accueil : la prochaine échéance, les deux ou les trois prochaines avec ton prochain cours, selon sa taille. Il suit le thème choisi dans l'appli ; avant Android 12, en mode « Auto », il ne passe du clair au sombre qu'à son prochain rafraîchissement.
- **Cours** : contenu de tes matières, fichiers à garder hors ligne.
- **Recherche** depuis l'accueil : devoirs, fichiers, liens, sections et annonces, même hors ligne.
- **Agenda** : tes échéances et ton emploi du temps, à partir d'un lien iCal (Celcat, ADE, Hyperplanning).
- **Notes** : ton bulletin ScoDoc, avec une alerte à chaque nouvelle note. *IUT de Vélizy seulement pour l'instant.*
- **Absences et retards** : sous la moyenne, si ton IUT les publie, avec une alerte quand une absence est à justifier, même appli fermée.
- **Retour des profs** : note, commentaire et fichiers annotés sur chaque devoir, avec une alerte quand il est noté (appli fermée : pour un devoir pas rendu depuis moins de 30 jours après l'échéance, ou rendu dont l'échéance date d'un jour au plus, sinon à l'ouverture). Un devoir noté sans dépôt (oral, papier) passe dans les rendus.
- **Rappels** réglables, de 7 jours à 1 heure avant une échéance, la fermeture d'un test ou un DS, et une alerte quand une échéance change.
- **Changements d'emploi du temps** : cours annulé, ajouté, déplacé ou salle changée, signalés quand l'appli relit ton calendrier (à l'ouverture).
- **Annonces** des profs, et **notes perso** sur chaque devoir.
- **Tâches perso** à côté des devoirs, avec rappels, gardées sur le téléphone.

Tout ce qui a été synchronisé se lit sans réseau.

## Installer

Il te faut un téléphone ou une tablette sous **Android 8 ou plus récent**. Il n'y a pas de version iPhone ; sur iPhone, regarde plutôt [ecampus-open](https://github.com/SphyserX/ecampus-open), la version web à héberger soi-même.

1. Ouvre la [page de la dernière version](https://github.com/SphyserX/ecampus-open/releases/tag/android) sur ton téléphone et télécharge le fichier `ecampus-….apk`.
2. Ouvre le fichier. Android te demande d'autoriser l'installation depuis ton navigateur : accepte, puis installe.
3. Ouvre l'appli et connecte-toi. La page de ton université s'affiche : choisis ton établissement et entre tes identifiants.
4. Pour l'emploi du temps : **Réglages → Compte → Emploi du temps**, puis colle ton lien iCal.

**Mises à jour :** l'appli te prévient quand une nouvelle version sort. Tu peux aussi chercher toi-même dans **Réglages → Mise à jour**. Android te demande toujours confirmation avant d'installer. Les nouveautés s'affichent une fois à l'ouverture suivante.

**Canal stable ou dev :** dans **Réglages → Canal de mise à jour**, « Stable » (par défaut) ne propose que les versions testées. « Dev » propose aussi les versions de développement : nouveautés en avance, bugs possibles. Si tu reviens à « Stable », tu gardes ta version de développement jusqu'à la prochaine version stable : Android n'installe pas une version plus ancienne par-dessus une plus récente.

**Messages :** en cas de panne connue ou d'information importante, l'appli peut afficher un message et envoyer une notification, une seule fois. Tu peux couper ces notifications dans **Réglages → Messages sur l'appli**.

## Pourquoi garder mes identifiants ?

Le site des notes demande de se reconnecter à chaque fois. Pour afficher ton bulletin et te prévenir d'une nouvelle note ou d'une absence, l'appli doit donc garder ton identifiant et ton mot de passe. Elle s'en sert aussi pour te reconnecter à eCampus quand ta session expire.

C'est facultatif et désactivé par défaut : sans ça, tout marche sauf les notes, et tu te reconnectes toi-même de temps en temps.

Ils sont chiffrés sur ton téléphone. Ce mot de passe ouvre tout ton compte universitaire : n'active l'option que sur ton propre téléphone, avec un verrouillage d'écran. Pour l'effacer : **Réglages → Compte → Identifiants → Oublier**.

## Où vont tes données

Elles restent sur ton téléphone. L'appli ne contient ni publicité ni mesure d'audience, et rien n'est envoyé à l'auteur. Elle ne contacte que :

| Service | Pourquoi |
|---|---|
| eCampus et la page de connexion de ton établissement | connexion, devoirs, cours, dépôts |
| Le site de ton emploi du temps | si tu as ajouté un lien |
| Le site des bulletins de l'IUT de Vélizy | si tu as gardé tes identifiants |
| GitHub | recherche de mise à jour (une fois par jour au plus) et lecture des messages sur l'appli (toutes les 6 heures au plus) |

- Le jeton d'accès à eCampus et, si tu l'as choisi, ton mot de passe sont chiffrés avec une clé de l'Android Keystore.
- Ton mot de passe n'est envoyé qu'à la page de connexion où tu l'as tapé et à celle du site des bulletins. S'il est refusé une fois, l'appli cesse de l'envoyer pour ne pas bloquer ton compte.
- Le reste (devoirs, cours, bulletin avec ses absences, fichiers téléchargés) est dans l'espace privé de l'appli, protégé par Android mais **pas chiffré séparément**. Un téléphone rooté peut le lire.
- « Se déconnecter » efface toutes tes données du téléphone (restent le canal de mise à jour et les messages déjà lus). Tes dépôts sur eCampus ne bougent pas.

Détail des vérifications et des risques qui restent : [AUDIT.md](AUDIT.md).

## En cas de problème

- **« Ta session eCampus a expiré »** : touche « Me reconnecter ». Rien n'est effacé.
- **L'emploi du temps ou les notes ne se mettent pas à jour** : la raison est écrite dans **Réglages → Compte** ou sur l'écran Notes. Les dernières données reçues restent lisibles.
- **Une page demande de mettre à jour « Android System WebView »** : fais-le depuis le Play Store, puis rouvre l'appli.
- **Les rappels n'arrivent pas** : vérifie que les notifications sont autorisées, et que ton téléphone ne met pas l'appli en veille pour économiser la batterie.

Autre chose ? [Ouvre un ticket](https://github.com/SphyserX/ecampus-open/issues), avec ta version d'Android et une capture. **Ne publie jamais ton mot de passe, ton jeton ni ton lien d'emploi du temps.**

## Développement

L'interface est en Svelte 5, dans une coque Android Capacitor 9. Les écrans ne lisent qu'une base SQLite locale, que la synchro met à jour à côté. Le fonctionnement (synchro, dépôts, rappels, emploi du temps, bulletin) est dans `../core` et les écrans communs dans `../ui`, partagés avec la version web.

| Dossier | Contenu |
|---|---|
| `app/` | ce que l'interface a de propre au téléphone : connexion, réglages, dépôt préparé, mises à jour |
| `local/` | ce qui n'existe que sur le téléphone : connexion, dépôt préparé hors ligne, fichiers gardés, alarmes, migrations de la base |
| `platform/` | accès au natif (Android) ou à Node (tests) |
| `android/` | code natif : connexion, chiffrement, téléchargements, synchro appli fermée, mises à jour |
| `mock/` | faux eCampus, avec sa page de connexion et son ScoDoc |
| `tools/` | construction, émulateur, publication |

**Tests** (Node 24 ou plus, aucun compte nécessaire), depuis la racine du dépôt :

```bash
npm ci
npm test
```

Les commandes suivantes se lancent depuis ce dossier `mobile/`.

**Construire l'APK de test** (Linux x64). `setup-toolchain.sh` installe Node, le JDK et le SDK Android dans `~/build/android-toolchain`. Il faut aussi une clé de signature à toi, décrite dans `~/.android-keys/ecampus-mobile/keystore.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`).

```bash
bash tools/setup-toolchain.sh
bash tools/build-apk.sh test    # relié au faux eCampus
bash tools/mock.sh              # lance le faux eCampus (identifiants : etudiant / mot-de-passe-fictif)
```

L'APK de test s'installe à côté de la vraie appli. Il cherche le faux eCampus à l'adresse `10.0.2.2:8788`, celle de ton ordinateur vu depuis un émulateur Android.

**Publier un message** à tous les utilisateurs : `node tools/annonce.mjs "Titre" "Texte"` montre le résultat, `--publier` l'envoie. Options : `--lien`, `--bouton`, `--jusqu AAAA-MM-JJ`, `--sans-notif`, `--liste`, `--retirer <id>`. Le script modifie `annonces.json` sur la branche `main`, que chaque appli installée relit d'elle-même ; il n'y a pas de serveur d'envoi.

**Publier une version** : depuis `main` à jour et sans modification en cours, monter les numéros de version, décrire les changements dans `nouveautes.json`, puis `bash tools/release.sh`. L'APK est déposé dans la release [`android`](https://github.com/SphyserX/ecampus-open/releases/tag/android), dont l'étiquette ne change jamais : c'est là que les applis installées cherchent leurs mises à jour. Elle n'est jamais marquée « latest », place réservée à la version web. `bash tools/release.sh --essai` construit et vérifie tout, puis montre ce qui serait publié, sans rien écrire sur GitHub.

Le `versionCode` d'Android est calculé depuis `versionName` : `1.1.0-dev.2` donne 1010002, `1.1.0` donne 1010099.

**Publier une version de développement** (`X.Y.Z-dev.N`, N de 1 à 98) : même procédure depuis la branche `dev`. L'APK va dans la release [`android-dev`](https://github.com/SphyserX/ecampus-open/releases/tag/android-dev), que seul le canal dev regarde. Les notes sont celles de la version préparée (`X.Y.Z` dans `nouveautes.json`), complétées au fil des versions. Les règles du [README principal](../README.md) valent aussi ici : correctifs de `main` fusionnés dans `dev`, migrations déjà publiées jamais modifiées.

Une correction ou une idée ? Ouvre d'abord un ticket. Une demande de fusion doit passer les tests, lancés automatiquement par GitHub, et ne contenir aucune donnée personnelle.

## Licence

[MIT](../LICENSE)
