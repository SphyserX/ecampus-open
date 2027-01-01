# Mettre à jour, sauvegarder, désinstaller

## Versions et releases

Une *release* est une version numérotée du projet (`v1.1.0`, `v1.2.0`…), publiée sur la page [Releases](https://github.com/SphyserX/ecampus-open/releases) de GitHub avec la liste de ce qui a changé. Elle sert à trois choses : lire les nouveautés avant de décider de mettre à jour, savoir où tu en es (la version installée est écrite en bas des Réglages), et permettre à ton appli de te prévenir, car c'est elle qu'elle consulte chaque jour pour savoir si une version plus récente existe. Une release n'installe rien toute seule : tu mets à jour toi-même, avec les commandes ci-dessous. Le code de la branche principale peut avoir de l'avance sur la dernière release ; le bandeau ne parle que des versions publiées.

## Mettre à jour

- **L'appli te prévient.** Quand une version plus récente est publiée sur GitHub, un bandeau apparaît en haut de « À rendre », avec un lien vers les nouveautés et vers les explications. « Masquer » l'écarte jusqu'à la version suivante. La version installée est écrite en bas des Réglages. Pour ne pas être prévenu : `UPDATE_CHECK=off` (voir la configuration). Pour ne pas attendre la vérification quotidienne : Réglages, Appli, « Rechercher ».
- **En un clic, sur Cloudflare.** À activer une fois, au choix : pendant `npm run setup` (l'assistant le propose, ouvre le formulaire Cloudflare déjà rempli, vérifie le token que tu colles et l'enregistre comme secret `CF_UPDATE` du Worker), ou dans l'appli (Réglages, « Mise à jour en un clic », bouton « Créer le token chez Cloudflare », puis coller le token ; « Quoi de neuf » le propose aussi après une mise à jour). Le token n'a qu'une permission, **Account, Workers Scripts, Edit** ; dans « Account Resources », choisis un seul compte, celui de ton Worker. Ensuite, le bandeau propose « Mettre à jour » : l'appli télécharge le paquet joint à la release (`ecampus-worker.json`) et se redéploie par l'API de Cloudflare, en gardant ta base, tes variables, tes secrets et le planificateur. « Nouveautés » déplie les notes de la version, et l'appli affiche une fois celles de la version installée. Si la nouvelle version ne démarre pas : tableau de bord Cloudflare, ton Worker, « Deployments », « Rollback ». Pour désactiver : retire le token dans les Réglages, ou `npx wrangler secret delete CF_UPDATE` s'il vient de l'assistant. Sur Docker, il n'y a pas de clic (un conteneur qui se met à jour lui-même devrait contrôler Docker) : le bandeau donne la commande.
- **Canal stable ou canal dev.** Réglages, Appli, « Canal de mise à jour ». « Stable », le choix par défaut, n'annonce que les versions testées. « Dev » annonce aussi les versions de développement (`1.7.0-dev.1`, `1.7.0-dev.2`…, qui préparent la `1.7.0`) : nouveautés en avance, bugs possibles. Quand la stable sort, elle est annoncée sur les deux canaux. Revenir à « Stable » ne réinstalle pas une version plus ancienne : tu gardes ta version de développement jusqu'à la prochaine version stable. Sur Cloudflare, le clic marche de la même façon pour les deux canaux.
- **Messages du projet.** Je peux publier un court message pour toutes les installations (nouveauté, panne connue, question) : il s'affiche en haut de « À rendre », avec parfois un lien, par exemple vers un formulaire externe. Ce lien ne s'ouvre que si tu cliques ; l'appli n'envoie jamais de réponse ni de donnée. « Masquer » l'écarte pour de bon. Certains messages arrivent aussi en notification : Réglages, « Messages de l'appli », pour les couper. Pour ne plus rien recevoir : `BROADCAST_CHECK=off`.
- Le plus simple : `git pull`, puis `npm run setup` (ou `npm run setup -- --docker`). L'assistant reconnaît l'installation existante, la met à jour et garde ton mot de passe. Sur une autre copie du projet, ajoute `--update` pour lui dire que le Worker existant est bien le tien. Si `git pull` refuse parce que tu as modifié `wrangler.toml` ou `.env` : `git stash`, `git pull`, `git stash pop`.
- Cloudflare, à la main : dans le dossier du projet, `git pull`, `npm install`, `npm run deploy`. Ton token, tes réglages et tes notes sont conservés.
- Docker, à la main : `git pull` puis `docker compose up -d --build`. Le volume garde tes données.
- Version de développement, à la main : `git fetch --tags`, `git checkout v1.7.0-dev.1` (le numéro que donne le bandeau), puis la commande de déploiement ci-dessus. Pour la stable suivante : `git checkout main`, `git pull`, puis la même commande. Avec une version de développement installée, ne lance pas `npm run setup` ni `npm run deploy` depuis `main` avant que cette stable soit sortie : le code serait plus ancien que ta base, et l'appli pourrait refuser de démarrer.
- Installé depuis le ZIP (sans Git) : `git pull` n'existe pas. Télécharge le nouveau ZIP, copie son contenu par-dessus le dossier du projet (garde ton `.env`, ou ton `wrangler.toml` si tu l'as modifié), puis relance la commande de déploiement ci-dessus. Cloner avec `git clone` évite ces copies.

### Tes données pendant une mise à jour

Elles ne sont pas touchées : le code est remplacé, la base reste (volume Docker, base du Worker). Quand une version fait évoluer la base, l'appli applique elle-même les changements au démarrage, un par un, chacun dans une transaction : s'il échoue, rien n'est modifié à moitié, l'appli refuse de démarrer et la cause est dans les journaux (`docker compose logs ecampus`, ou `npx wrangler tail`). **Revenir à une version plus ancienne après une mise à jour n'est pas supporté** : à partir de la 1.1.0, l'appli refuse de démarrer sur une base plus récente qu'elle, pour ne rien abîmer ; la 1.0.0 n'a pas cette protection. Sur Docker, fais une [sauvegarde](#sauvegarder) avant une mise à jour importante.

## Sauvegarder

Sur Docker, arrête l'appli puis archive son volume, depuis le dossier du projet (sous Windows, dans l'« Invite de commandes » et non PowerShell, qui abîme l'archive ; la première ligne ne s'y applique pas) :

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

## Désinstaller

- Cloudflare : `npx wrangler delete` dans le dossier (ou, dans le tableau de bord, « Workers & Pages », ton Worker, Settings, Delete). Cela supprime aussi sa base, donc ton token et tes réglages.
- Docker : `docker compose down -v` (le `-v` supprime aussi les données).
- Pense à désinstaller l'appli de ton téléphone et à désactiver ses notifications.
- Côté eCampus, le token reste valable jusqu'à son expiration ; pour l'invalider, contacte l'assistance d'eCampus.
