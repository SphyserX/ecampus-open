# Journal des versions

Chaque version a sa section `## X.Y.Z`. L'appli affiche la section de la version disponible avant la mise à jour, puis celle de la version installée juste après ; `npm run release` en fait les notes de la release GitHub.

## 1.4.1

### Nouveautés
- **Activer la mise à jour en un clic devient rapide.** Le bouton « Créer le token chez Cloudflare » ouvre le formulaire déjà rempli (seule permission : Workers Scripts, Edit) : il reste à valider et à coller le token. Après une mise à jour, « Quoi de neuf » propose de l'activer.
- **`npm run setup` propose de l'activer.** L'assistant ouvre le même formulaire, vérifie le token que tu colles (il doit pouvoir modifier ton Worker) et l'enregistre comme secret du Worker : rien à faire dans l'appli.

## 1.4.0

### Nouveautés
- **Mise à jour en un clic (Cloudflare).** Quand une version plus récente est publiée, le bandeau propose « Mettre à jour » : l'appli télécharge la release et se redéploie elle-même sur ton compte Cloudflare, en gardant ta base, tes secrets et ta configuration. Il faut une fois pour toutes lui donner un token Cloudflare limité à « Workers Scripts : Edit » (Réglages, « Mise à jour en un clic »). Sur Docker, le bandeau donne la commande à lancer.
- **Notes de version dans l'appli.** Le bandeau montre les nouveautés de la version disponible, et l'appli affiche une seule fois celles de la version que tu viens d'installer.

## 1.3.0

### Nouveautés
- **Messages du projet.** L'auteur peut publier un court message pour toutes les installations (nouveauté, panne connue, question avec un lien vers un formulaire externe). Il s'affiche en haut de « À rendre » et se masque pour de bon ; certains arrivent aussi en notification, à couper dans Réglages, « Messages de l'appli ». Rien n'est envoyé de ton installation : le lien ne s'ouvre que si tu cliques. `BROADCAST_CHECK=off` coupe la lecture.

### Corrections
- **Bandeau de mise à jour.** Sur Cloudflare, la recherche des nouvelles versions pouvait être refusée par GitHub (limite de débit des adresses partagées) et attendait alors 24 h : le bandeau pouvait tarder plusieurs jours. La version est maintenant lue sur github.com sans quota d'API, et un refus est réessayé dans l'heure.

## 1.2.2

### Sécurité
- Connexion : un appareil déjà connecté n'est plus bloqué par les essais d'un inconnu. Pour les autres appareils, le verrou se fait par adresse, avec un plafond commun ; les essais simultanés sont comptés avant d'être vérifiés.
- Les liens venus d'eCampus qui ne sont pas en `http(s)` (`javascript:`, `data:`…) sont retirés de l'appli.

## 1.2.1

### Nouveautés
- Agenda : quand on quitte l'appli puis qu'on y revient, il se remet sur la date du jour.
- Le jour courant de l'agenda suit le passage de minuit sans recharger la page.

## 1.2.0

### Nouveautés
- `npm run setup` (et `npm run setup -- --docker`) : installation des dépendances, connexion Cloudflare, adresse eCampus, nom du Worker, déploiement, mot de passe saisi sans jamais passer en argument, et vérification que l'adresse répond.
- Chaque panne connue de l'installation est expliquée en français, avec la cause et les étapes ; une panne inconnue affiche les dernières lignes de la commande, secrets masqués.

## 1.1.0

### Nouveautés
- Migrations de schéma numérotées : les mises à jour ne perdent plus de données.
- Bandeau « nouvelle version disponible » dans l'appli (`UPDATE_CHECK=off` pour le couper).
