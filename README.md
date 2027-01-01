<h1 align="center">
  <img src="web/public/icon.svg" width="88" alt=""><br>
  Campuni
</h1>

<p align="center">
  <strong>Tes devoirs, ton emploi du temps, tes cours et tes notes. Une seule appli, pour eCampus (Moodle).</strong>
</p>

<p align="center">
  <a href="https://github.com/SphyserX/ecampus-open/actions/workflows/ci.yml"><img src="https://github.com/SphyserX/ecampus-open/actions/workflows/ci.yml/badge.svg?branch=main" alt="Tests"></a>
  <a href="https://github.com/SphyserX/ecampus-open/releases/latest"><img src="https://img.shields.io/github/v/release/SphyserX/ecampus-open?label=version%20web&color=2450b8" alt="Dernière version web"></a>
  <a href="https://github.com/SphyserX/ecampus-open/releases/tag/android"><img src="https://img.shields.io/badge/Android-8%20ou%20plus-2450b8" alt="Android 8 ou plus"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-2450b8" alt="Licence MIT"></a>
</p>

<p align="center">
  <a href="https://github.com/SphyserX/ecampus-open/releases/tag/android"><strong>Télécharger pour Android</strong></a> ·
  <a href="#installer">Installer la version web</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="CONTRIBUTING.md">Contribuer</a>
</p>

<p align="center">
  <img src="docs/ecran-accueil.png" width="158" alt="Accueil : le prochain cours, le prochain devoir à rendre et la liste de la semaine">
  <img src="docs/ecran-devoir.png" width="158" alt="Fiche d'un devoir : échéance, consignes, sujet du professeur et dépôt">
  <img src="docs/ecran-agenda.png" width="158" alt="Agenda : les cours des prochains jours avec l'heure, la salle et le professeur">
  <img src="docs/ecran-notes.png" width="158" alt="Notes : moyenne générale, rang, absences, compétences et ressources">
  <img src="docs/ecran-sombre.png" width="158" alt="Accueil en thème sombre, le jour d'une échéance">
</p>

<p align="center"><sub>Captures de l'appli Android. L'étudiant, les professeurs, les devoirs et les notes sont inventés.</sub></p>

## Pourquoi j'ai fait Campuni

J'en avais marre de jongler : eCampus pour les cours et les rendus, un site pour l'emploi du temps, un autre pour les notes, et les mails de rappel à 00 h 37 par-dessus. J'ai donc fait une appli qui regroupe tout et qui me prévient au moment que j'ai choisi.

Je la partage gratuitement, avec son code. Elle tourne chez toi (ton téléphone, ton serveur ou ton compte Cloudflare gratuit) et je ne reçois aucune donnée.

> [!IMPORTANT]
> Campuni est un projet personnel et non officiel. Il n'est lié ni à l'UVSQ, ni à l'université Paris-Saclay, ni à Moodle. Il utilise l'accès que Moodle prévoit pour son application mobile. Tu l'utilises sous ta responsabilité, dans le respect du règlement de ton établissement. Pour un rendu important, vérifie toujours sur eCampus. Le détail est dans [Responsabilité](#responsabilité).

## Ce que fait l'appli

- **Devoirs** classés par échéance, avec leur état (rendu, brouillon, en retard), les consignes, les prolongations accordées, puis la note et le commentaire du prof. Les tests eCampus, les DS et les soutenances y figurent aussi.
- **Dépôt de fichiers** : tu confirmes, l'appli envoie, puis elle vérifie sur eCampus que tout est arrivé. Rien ne part tout seul.
- **Rappels** de 7 jours à 1 heure avant une échéance, et des alertes au choix : nouveau devoir, nouvelle note, annonce, cours annulé ou salle changée. Tu peux alors désactiver les mails de rappel dans eCampus.
- **Agenda** à partir du lien iCal de ton emploi du temps.
- **Notes** (facultatif, IUT de Vélizy pour l'instant) : ton bulletin ScoDoc avec moyennes, rang et absences, et un simulateur pour voir l'effet d'une note à venir. L'appli garde alors ton mot de passe d'établissement, chiffré, comme un gestionnaire de mots de passe : sur ton téléphone avec l'appli Android, sur ton installation avec la version web ([détails](docs/utilisation.md#notes-bulletin)).
- **Cours et annonces**, avec une recherche dans les devoirs, les fichiers et les liens.
- **Tâches et notes perso**, gardées dans l'appli et exportables.
- **Hors ligne** : ce qui a été synchronisé reste lisible sans réseau.

L'appli Android ajoute un widget d'écran d'accueil et « Partager vers Campuni » depuis une autre appli.

## Installer

| | Appli Android | Version web |
|---|---|---|
| Pour qui | tu as un téléphone Android | tu veux l'utiliser sur iPhone ou sur ordinateur |
| Ce qu'il faut | Android 8 ou plus | un compte Cloudflare gratuit, ou un serveur avec Docker |
| Temps | 2 minutes | 5 à 10 minutes |
| Où sont tes données | sur ton téléphone | sur ton installation |

Une installation sert à une seule personne : chacun a la sienne.

### Android

Télécharge le fichier `.apk` de la [dernière version](https://github.com/SphyserX/ecampus-open/releases/tag/android) sur ton téléphone, ouvre-le et accepte l'installation. Le [mode d'emploi Android](mobile/README.md) détaille la suite.

### Web, sur Cloudflare (sans serveur)

Il te faut [Git](https://git-scm.com), [Node.js](https://nodejs.org) 24 ou plus et un compte [Cloudflare](https://dash.cloudflare.com) gratuit.

```bash
git clone https://github.com/SphyserX/ecampus-open.git
cd ecampus-open
npm run setup
```

L'assistant te connecte à Cloudflare, déploie l'appli, te fait choisir son mot de passe et te donne son adresse. En cas de panne, il explique en français ce qui s'est passé et quoi faire.

### Web, sur ton serveur (Docker)

Il te faut Git, Docker avec Compose, et Node.js 24 ou plus pour l'assistant. Sans Node.js, suis les [étapes à la main](docs/installation.md#installer-avec-docker-sur-ton-serveur).

```bash
git clone https://github.com/SphyserX/ecampus-open.git
cd ecampus-open
npm run setup -- --docker
```

Le [guide d'installation](docs/installation.md) donne les étapes à la main, l'installation sous Windows, l'accès en HTTPS par Cloudflare Tunnel et la façon de confier l'installation à un assistant IA.

## Mettre à jour, sauvegarder, désinstaller

L'appli affiche un bandeau quand une nouvelle version sort. Une mise à jour garde ta base : token, réglages et notes.

| Installation | Mettre à jour |
|---|---|
| Android | touche la mise à jour proposée, ou cherche-la dans Réglages, Mise à jour |
| Cloudflare | « Mettre à jour » dans le bandeau, une fois la [mise à jour en un clic](docs/mise-a-jour.md#mettre-à-jour) activée ; sinon `git pull`, puis `npm run setup` |
| Docker | `git pull`, puis `docker compose up -d --build` |

Revenir à une version plus ancienne n'est pas pris en charge : sur Docker, fais une [sauvegarde](docs/mise-a-jour.md#sauvegarder) avant une mise à jour importante. Canal de développement, sauvegarde et [désinstallation](docs/mise-a-jour.md#désinstaller) : [guide complet](docs/mise-a-jour.md).

## Données et sécurité

- Je n'ai ni serveur, ni statistiques, ni accès à ton installation.
- L'appli parle à eCampus, à ton emploi du temps, et au site des bulletins si tu actives les notes. Elle lit aussi GitHub pour les nouvelles versions et les messages du projet, sans rien y envoyer de toi. La version web utilise en plus le service de notification de ton navigateur, et l'API de Cloudflare si tu actives la mise à jour en un clic.
- La connexion automatique à eCampus utilise ton mot de passe d'établissement une fois, sans le garder. Seules deux options le gardent, chiffré, si tu les actives : les notes et le renouvellement du token.
- Ne tape jamais ce mot de passe dans une installation qui n'est pas la tienne.

Le détail est dans [Sécurité : qui stocke quoi](docs/securite.md) pour le web et dans [Où vont tes données](mobile/README.md#où-vont-tes-données) pour Android.

## Ce qui n'est pas garanti

- Je n'ai testé la connexion automatique et les notes qu'avec un compte de l'IUT de Vélizy. Un autre établissement peut demander des [réglages](docs/configuration.md).
- Je n'ai pas pu tester les notifications sur un vrai iPhone.
- L'appli peut cesser de marcher, en partie ou complètement, si eCampus ou le site des bulletins change.

La suite est dans les [limites connues](docs/depannage.md#limites-connues).

## Documentation

| Page | Contenu |
|---|---|
| [Installer la version web](docs/installation.md) | Cloudflare, Docker, [Exposer ton serveur : Cloudflare Tunnel](docs/installation.md#exposer-ton-serveur--cloudflare-tunnel-conseillé), installation par une IA |
| [Utiliser Campuni](docs/utilisation.md) | chaque écran en détail, [Se connecter à eCampus](docs/utilisation.md#se-connecter-à-ecampus-token), emploi du temps, notes, notifications |
| [Configuration complète](docs/configuration.md) | toutes les variables (`APP_PASSWORD`, `ECAMPUS_URL`, `UVSQ_PASSWORD_B64`…) |
| [Mettre à jour, sauvegarder, désinstaller](docs/mise-a-jour.md) | mise à jour en un clic, canaux stable et dev, sauvegarde |
| [Dépannage et questions fréquentes](docs/depannage.md) | pannes courantes, limites connues |
| [Sécurité : qui stocke quoi](docs/securite.md) | protections, limites, emplacement de chaque donnée |
| [Campuni pour Android](mobile/README.md) | installation, données, construction de l'APK |
| [Journal des versions](CHANGELOG.md) | ce qui change dans chaque version web |

## Contribuer

Les retours m'aident autant que le code : un bug, un établissement où la connexion échoue, un essai sur iPhone.

- **Un bug ou une idée ?** [Ouvre un ticket](https://github.com/SphyserX/ecampus-open/issues/new/choose).
- **Une faille de sécurité ?** Signale-la [en privé](SECURITY.md).
- **Envie de coder ?** [CONTRIBUTING.md](CONTRIBUTING.md) explique comment lancer le projet avec un faux eCampus, sans compte étudiant, et ce que j'attends d'une demande de fusion.

Ne publie jamais ton mot de passe, ton token ni ton lien d'emploi du temps, même dans une capture.

## Crédits

- [Scodoc_Notes](https://github.com/SebL68/Scodoc_Notes), de SebL68 : la passerelle qui publie les bulletins ScoDoc aux étudiants dans de nombreux IUT. L'onglet **Notes** de Campuni lit les notes et les absences sur le site des bulletins qu'elle fait tourner.
- [ScoDoc](https://scodoc.org) : le logiciel de suivi de la scolarité d'où viennent ces notes, et dont le simulateur reprend la formule de calcul.

Campuni est un projet indépendant : il n'est ni affilié à ces deux projets, ni approuvé par leurs auteurs.

## Responsabilité

Campuni est fourni gratuitement et « tel quel », sans aucune garantie. Je ne promets ni qu'il marchera en permanence, ni que ce qu'il affiche est exact, complet ou à jour. Seuls eCampus et les informations de ton établissement font foi.

Dans les limites permises par la loi, ni moi ni les autres contributeurs ne sommes responsables des conséquences de son utilisation, d'une erreur ou d'une panne, par exemple :

- un devoir, un test ou un cours manqué, ou un rappel arrivé en retard ou jamais arrivé ;
- un dépôt de fichier incomplet, refusé ou non enregistré ;
- une note, une moyenne, un rang ou une absence mal affichés ;
- des données perdues, ou un accès non autorisé à ton téléphone, à ton installation ou à tes comptes ;
- des frais facturés par un service que tu utilises avec l'appli, comme Cloudflare ;
- un compte bloqué ou une sanction de ton établissement ;
- une version modifiée ou redistribuée par quelqu'un d'autre.

C'est à toi de vérifier que ton établissement autorise cet usage, de protéger ton installation et tes mots de passe, et de garder une copie de ce qui compte pour toi.

Cette section complète la [licence MIT](LICENSE), qui exclut déjà toute garantie et toute responsabilité des auteurs.

## Licence

[MIT](LICENSE).
