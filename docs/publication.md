# Publier une version ou un message

Procédure de la version web, pour moi ou pour qui tient un fork. Celle de l'appli Android est dans [`mobile/README.md`](../mobile/README.md#développement).

## Publier une version web

Changer `VERSION` dans `server/version.mjs` et `version` dans `package.json` et `package-lock.json` (un test vérifie qu'elles sont égales), écrire la section `## X.Y.Z` de `CHANGELOG.md` (un test l'exige), fusionner sur `main`, puis `npm run release` depuis `main` à jour. Le script construit le front et le Worker (`wrangler deploy --dry-run`, rien n'est déployé), fabrique `ecampus-worker.json`, le vérifie avec la même fonction que l'appli, et crée la release GitHub `vX.Y.Z` avec les notes de `CHANGELOG.md` et le paquet joint. `npm run release -- --prerelease` publie une préversion, que les installations ne voient pas (essais). `npm run release -- --essai` construit et vérifie tout, puis montre ce qui serait publié, sans rien écrire sur GitHub. Publier dans l'ordre croissant des versions : l'annonce suit la release que GitHub désigne comme « latest », c'est-à-dire la dernière créée hors préversion (une étiquette d'une autre forme, comme `v1.2.0-rc1`, est ignorée avec une ligne dans les journaux). Le lien « Comment mettre à jour » du bandeau pointe vers la section « Mettre à jour, sauvegarder, désinstaller » du [README](../README.md#mettre-à-jour-sauvegarder-désinstaller) : un fork la garde sous ce titre. `UPDATE_URL` remplace l'adresse interrogée (fork, tests).

## Publier une version de développement

Le travail en cours est sur la branche `dev`, les stables partent de `main`. Une version de développement s'appelle `X.Y.Z-dev.N` (N de 1 à 98) et prépare la `X.Y.Z` : elle a les mêmes trois fichiers à changer, et partage la section `## X.Y.Z` de `CHANGELOG.md`, complétée au fil des versions. `npm run release`, depuis `dev` à jour, crée la préversion `vX.Y.Z-dev.N` avec son paquet, puis dépose son numéro dans `version.json`, sur la release fixe `web-dev`, que seules les installations du canal dev lisent. Si l'envoi s'arrête entre les deux, la version existe sans être annoncée : supprimer cette préversion et son étiquette (`gh release delete vX.Y.Z-dev.N --cleanup-tag`), puis relancer. Pour sortir la stable : fusionner `dev` dans `main`, changer le numéro en `X.Y.Z`, publier depuis `main`. Trois règles :

- un correctif publié depuis `main` est fusionné dans `dev`, puis publié dans une nouvelle version de développement : une stable plus ancienne n'est jamais proposée à une version de développement ;
- une migration de base publiée dans une version de développement ne change plus : une correction est une migration de plus ;
- une version de développement ratée se remplace par la suivante, aucune installation ne revient en arrière.

## Publier un message

Modifier `announcements.json` à la racine, sur la branche `main` : les installations le relisent dans les 6 heures (le cache de GitHub peut ajouter quelques minutes). Format : `{ "messages": [ { "id": "sondage-2027", "title": "Ton avis sur l'appli", "body": "Deux minutes pour répondre.", "link": "https://…", "linkLabel": "Répondre", "until": "2027-01-31", "notify": true } ] }`. Seuls `id` (lettres, chiffres, tirets, 64 au plus, jamais réutilisé) et `title` (120 caractères au plus) sont obligatoires ; `body` (1000 au plus, texte brut), `link` (`https://` seulement), `linkLabel` (40 au plus), `until` (dernier jour affiché, `AAAA-MM-JJ`) et `notify` (une notification, une seule fois) sont facultatifs. Une entrée invalide est ignorée, les autres restent ; 10 messages au plus. Retirer un message de la liste le retire de toutes les installations. Rien ne remonte : pour recueillir des réponses, mettre un lien vers un formulaire externe.
