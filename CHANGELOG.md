# Journal des versions

Chaque version a sa section `## X.Y.Z`. L'appli affiche la section de la version disponible avant la mise à jour, puis celle de la version installée juste après ; `npm run release` en fait les notes de la release GitHub.

## 1.10.0

### Nouveautés
- **Retirer un dépôt.** Tu peux retirer tous tes fichiers d'un devoir déjà rendu. Quand il n'en reste aucun, le bouton devient « Retirer mon dépôt ». L'appli relit eCampus, te dit ce qui va se passer et attend ta confirmation.

### À savoir
- Un texte en ligne rendu avec les fichiers est gardé. Le dépôt d'une équipe se retire sur eCampus, car il est commun à tous ses membres.

### Corrections
- **Dépôt.** Si eCampus ne peut pas être relu après un envoi, l'appli le dit au lieu d'annoncer un écart.

## 1.9.2

### Corrections
- **Notes.** L'étiquette « Nouveau » reste à côté du nom de l'évaluation, au lieu de s'étirer sur toute la largeur.

## 1.9.1

### Nouveautés
- **Crédits.** En bas de l'onglet Notes, un lien mène au GitHub de Scodoc_Notes, le projet de SebL68 qui fait tourner le site des bulletins. Le code de Campuni est dans Réglages, Appli.

## 1.9.0

### Nouveautés
- **L'appli s'appelle maintenant Campuni.** « eCampus » ne désigne plus que le site de l'université. Tes données, tes réglages et l'adresse de ton installation ne changent pas.

### À savoir
- Sur un téléphone, l'icône déjà posée peut garder l'ancien nom. Pour le changer, supprime-la et ajoute-la de nouveau ; il faudra peut-être réactiver les notifications.

## 1.8.0

### Nouveautés
- **Cinq thèmes de couleurs** : Béton, Lagon, Lavande, Rose et Encre, chacun en clair et en sombre. Réglages, Affichage.
- **Tâches perso.** Le bouton « + » de « À rendre » ajoute tes propres tâches, avec une date et une matière si tu veux. Elles ont leurs rappels et restent dans l'appli : rien n'est envoyé à eCampus.
- **Marquer comme fait.** Un devoir rendu autrement, un test ou une tâche se marque « Fait » et ne sonne plus.
- **Tests eCampus.** Ceux qui ferment bientôt apparaissent dans « À rendre », avec leurs rappels.
- **Prolongations.** Si un prof t'accorde un délai, l'appli affiche et rappelle la nouvelle date. Une échéance déplacée te prévient.
- **Retour du prof.** La note, le commentaire et les fichiers corrigés s'affichent sur le devoir, et une notification te prévient. Elle ne montre jamais la note.
- **Absences et retards**, sous la moyenne de l'onglet Notes, si ton IUT les publie. Une notification te prévient d'une absence à justifier.
- **Simulateur de moyenne.** Dans Notes, « Simuler » montre l'effet d'une note à venir ou changée sur tes moyennes. Rien n'est enregistré.
- **Emploi du temps.** Une notification te prévient d'un cours annulé, déplacé ou qui change de salle dans les sept jours, et d'un examen à toute date.
- **Recherche.** La loupe de « À rendre » trouve aussi les fichiers, les liens et les annonces de tes cours.
- **Export.** Réglages, Compte : notes et tâches perso s'enregistrent dans un fichier, et s'importent sur un autre appareil.

### Corrections
- Un devoir supprimé par le prof ne reste plus dans la liste.
- Les retards de plus de 30 jours sont rangés dans « Anciens » et ne comptent plus dans la pastille rouge.
- La variable `ICAL_URL` accepte aussi un lien d'emploi du temps en `webcals://`.
- Un mot de passe déjà refusé, donc pas renvoyé à l'université, ne compte plus comme un essai raté.
- Accessibilité : chaque page a son contenu principal repéré, et les jours de l'agenda sont annoncés avec leur date.

### À savoir
- Un devoir noté sans dépôt (oral, papier) passe dans les rendus et n'a plus de rappel.
- Chaque nouvelle notification se coupe dans Réglages, Rappels.

## 1.7.0

### Nouveautés
- **Détail de chaque note.** Touche une évaluation pour voir la note la plus basse, la moyenne et la plus haute de la promo, et son poids dans chaque compétence.
- **Répartition de la promo.** Dans ce détail, « Voir la répartition » affiche un histogramme des notes, avec la tienne en bleu. Il reste masqué quand il y a trop peu de notes pour rester anonyme.
- **Canal stable ou dev.** Réglages, Appli, « Canal de mise à jour » : « Dev » propose les versions de développement en avance, avec leurs bugs possibles. « Stable » reste le choix par défaut. Au retour en « Stable », tu gardes ta version jusqu'à la prochaine version stable.

### Corrections
- **Notes.** Une matière dépliée ne se referme plus quand le bulletin est relu. Après un changement de mot de passe universitaire, l'ancien n'est plus envoyé plusieurs fois de suite par des lectures simultanées.
- **Mot de passe gardé.** Si l'université le refuse, l'appli ne le renvoie plus, ni pour les notes ni pour renouveler le token, tant que tu ne l'as pas ressaisi. Cela évite les essais répétés, qui peuvent verrouiller ton compte.

## 1.6.1

### Nouveautés
- **Rechercher une mise à jour** quand tu veux : Réglages, Appli, « Rechercher ». La vérification automatique, une fois par jour, ne change pas.

### Corrections
- **Agenda.** Un cours dont le titre contient « Contrôle » (« Contrôle de gestion » par exemple) n'est plus pris pour un examen. Les séances d'un portfolio (P1.01…) retrouvent leur type, leur enseignant et leur groupe.
- **Dépôts.** Quand tu ajoutes un fichier à un dépôt, ceux que tu gardes sont relus et leur taille est contrôlée. Si eCampus répond mal, l'envoi s'arrête et ton dépôt reste intact.
- La récupération du token en ligne de commande (`npm run token`) remarche.

## 1.6.0

### Nouveautés
- **Un seul projet pour le web et Android.** La version web et l'appli Android ont maintenant le même fonctionnement et les mêmes écrans : une correction faite pour l'une profite à l'autre. Tes données, tes réglages et ton installation sont gardés.
- **Écran des notes** revu : choix du semestre, notes « Nouveau », date du bulletin. Le rouge ne sert plus qu'aux notes sous 10.
- Titres de section plus lisibles, et barre « À rendre » qui reste en haut quand on descend dans la liste.

### Corrections
- **Dépôts.** Un devoir rendu en équipe par un camarade n'est plus affiché en retard. Les noms de fichiers sont nettoyés comme le fait eCampus, donc un nom avec une apostrophe ne fait plus croire à un dépôt raté. Le texte déjà rendu en ligne est conservé quand tu déposes un fichier. Les types de fichiers acceptés suivent ceux de Moodle.
- **Agenda.** Une échéance d'un cours terminé n'est plus marquée en retard. Une coupure passagère de l'emploi du temps est réessayée, et les heures sont justes autour des changements d'heure.
- Sur ordinateur, la carte du devoir déjà ouvert à droite ne propose plus de l'ouvrir.

### À savoir
- Installation à la main : le dossier `src/` s'appelle maintenant `server/`, avec le code commun dans `core/` et `ui/`. Les commandes ne changent pas.

## 1.5.0

### Nouveautés
- **Nouvelle interface**, la même que l'appli Android eCampus : fond clair ou sombre selon ton téléphone ou ton ordinateur, cartes du prochain devoir et du prochain cours en tête de « À rendre », feuilles qui glissent du bas, rail de navigation sur grand écran.
- **Réglages regroupés** en Rappels, Synchronisation, Compte, Affichage et Appli.
- Nouvelle icône, dans les mêmes couleurs.

### À savoir
- Le thème suit maintenant celui du système. Pour garder le sombre : Réglages, Affichage, « Sombre ».
- Les pastilles de couleur par cours et par UE disparaissent : la couleur ne sert plus qu'à l'état (en retard, bientôt, rendu) et aux notes basses.

## 1.4.2

### Sécurité
- **Mot de passe universitaire.** Quand tes identifiants sont gardés dans l'appli, ils ne partent qu'en HTTPS et vers la page de connexion de la dernière réussite. Si son adresse change, rien n'est envoyé : l'appli te montre la nouvelle adresse et attend que tu ressaisisses le mot de passe. L'adresse est retenue à la première connexion réussie dans cette version. Un mot de passe refusé n'est plus gardé sous une forme facile à retrouver.
- **Notes perso.** Un lien piégé collé dans une note ne peut plus exécuter de code, et la page n'accepte plus que ses propres scripts.
- **Cloudflare.** Les secrets n'apparaissent plus dans les journaux du Worker. Si tu as déjà partagé une sortie de « wrangler tail », change APP_PASSWORD et le token Cloudflare de la mise à jour en un clic.
- **Connexion.** Les requêtes trop grosses sont refusées avant d'être lues, et les essais simultanés sont tous comptés.
- **Déconnexion.** Les fichiers de cours déjà ouverts ne sont plus lisibles après « Se déconnecter » (ceux ouverts avant cette version : au plus tard 24 heures après). Sans réseau, la session est fermée à la prochaine ouverture avec réseau, et ces fichiers restent lisibles jusque-là. Les copies locales sont effacées quand la session n'est plus valable.
- **Notifications.** Changer APP_PASSWORD les coupe sur les appareils qui ne se reconnectent pas. Mets d'abord à jour, laisse l'appli tourner dix minutes, puis change-le. Les adresses du réseau local sont refusées.
- **Docker.** BIND_ADDR=127.0.0.1 dans le fichier .env ferme le port 3000 au réseau, à mettre derrière un tunnel ou un reverse proxy ; le réglage par défaut ne change pas. Le conteneur tourne sans aucun privilège.
- **Node sans Docker.** La base n'est lisible que par le compte qui lance l'appli. Sans mot de passe, l'appli ne répond qu'à localhost et 127.0.0.1.

### Corrections
- **Sauvegarde Docker.** La commande donnée par le README produisait une archive vide. Si tu l'as utilisée, refais ta sauvegarde avec la nouvelle.
- Les rappels partent à l'heure réglée, à cinq minutes près. Ils attendaient la fin de la synchro suivante, jusqu'à 45 minutes plus tard.
- Sur téléphone, le nom d'un fichier déposé n'est plus écrasé par les boutons.
- Le bandeau « token expiré » dit où se reconnecter.

### À savoir
- Mise à jour en un clic : Cloudflare peut mettre cinq minutes à passer à la nouvelle version. Si l'appli affiche « La nouvelle version ne répond pas encore », attends puis recharge la page. Pas besoin de « Rollback ».
- Docker : si tu as modifié la ligne « ports » de docker-compose.yml, « git pull » signale un conflit. Annule ta modification (git checkout docker-compose.yml), utilise BIND_ADDR pour l'adresse, et remets ton numéro de port si tu l'avais changé.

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
