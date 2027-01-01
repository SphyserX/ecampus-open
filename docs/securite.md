# Sécurité : qui stocke quoi

## Comment tu accèdes à l'appli (Cloudflare Workers)

Ton appli a une adresse publique, `https://ecampus.<ton-sous-domaine>.workers.dev`. Tu l'ouvres dans un navigateur ou depuis l'icône de l'appli installée, tu entres **le mot de passe de l'appli** (celui que tu as défini avec `npm run password`), et un cookie de session te garde connecté **30 jours sur cet appareil**. Chaque appareil se connecte séparément.

## Ce qui la protège

- **HTTPS** fourni par Cloudflare, sans rien à configurer.
- **Une page publique sans données** : n'importe qui peut voir l'écran de connexion, mais toute l'API répond « connexion requise » (401) sans session valide. Sans mot de passe défini, elle refuse tout.
- **Le mot de passe** est comparé à temps constant. Un appareil qui s'est déjà connecté une fois reçoit un second cookie (`ecampus_device`, un an, gardé à la déconnexion) : ses essais ont leur propre verrou, qu'un inconnu ne peut pas déclencher. Pour les autres appareils, cinq échecs bloquent leur adresse dix minutes, et cinquante échecs toutes adresses confondues bloquent les nouveaux appareils dix minutes. Les essais simultanés sont comptés avant d'être vérifiés.
- **Le cookie de session** est signé, illisible par le JavaScript de la page (`HttpOnly`), non envoyé par d'autres sites (`SameSite`) et limité au HTTPS (`Secure`). **Changer `APP_PASSWORD` ferme toutes les sessions ouvertes** : c'est le réflexe en cas de doute (téléphone perdu, mot de passe vu par quelqu'un). « Se déconnecter » efface aussi les copies locales ; sans réseau, la session est fermée à la prochaine ouverture avec réseau, et les fichiers de cours déjà ouverts restent lisibles jusque-là. Changer `APP_PASSWORD` coupe aussi les notifications des appareils qui ne se reconnectent pas (si tu viens de la 1.4.1 ou d'avant : mets à jour, laisse l'appli tourner dix minutes, puis change-le).
- **Les requêtes d'écriture venues d'un autre site sont refusées**, les fichiers de cours qui pourraient s'exécuter (HTML, SVG…) ne s'ouvrent jamais dans ton appli, et les liens venus d'eCampus qui ne sont pas en `http(s)` (`javascript:`, `data:`…) sont retirés.
- **Je n'ai accès à rien** : le code tourne dans **ton** compte Cloudflare. Les secrets (`APP_PASSWORD`…) ne se relisent plus après leur enregistrement.

## Les limites, honnêtement

- **Un seul mot de passe, sans seconde étape.** Prends-en un long et propre à cette appli (gestionnaire de mots de passe). Qui le connaît a accès à tout ce que l'appli sait faire : lire tes devoirs et déposer des fichiers à ta place.
- **Un nouvel appareil peut être bloqué** (téléphone neuf, cookies effacés) : qui connaît l'adresse peut, en échouant cinquante fois depuis plusieurs adresses, empêcher les connexions depuis un appareil jamais connecté pendant dix minutes. Tes appareils déjà connectés ne sont pas touchés. En Docker derrière un reverse proxy, tous les clients ont l'adresse du proxy : cinq échecs suffisent alors à bloquer les nouveaux appareils.
- **Ton compte Cloudflare est la vraie clé** : celui qui y entre peut lire la base de ton Worker (token, réglages). Active la double authentification.
- Pour une couche de plus, Cloudflare Access peut se placer devant l'appli (je ne l'ai pas testé).

## Qui stocke quoi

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
- Aucune donnée n'est envoyée, ni à moi ni à un tiers, hormis eCampus, ton lien iCal, le site des bulletins, le service de notification de ton navigateur, l'API de Cloudflare si tu as activé la mise à jour en un clic, et GitHub : ton serveur lui demande une fois par jour, ou quand tu le demandes, (une fois par heure après un échec) quelle est la dernière version publiée. Cette requête ne contient rien de toi (ni cookie, ni identifiant, ni donnée de l'appli) ; GitHub voit seulement l'adresse de ton serveur. `UPDATE_CHECK=off` la supprime. De la même façon, ton serveur lit les messages du projet sur GitHub au plus toutes les 6 heures (une fois par heure après un échec), sans rien envoyer de toi ; `BROADCAST_CHECK=off` supprime cette lecture.
