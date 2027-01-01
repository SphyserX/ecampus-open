# Dépannage et questions fréquentes

## Dépannage

**L'assistant d'installation s'arrête avec une erreur.** Lis le message : il explique la cause et donne les étapes. Relance ensuite `npm run setup`. Pour une panne qu'il ne connaît pas, il affiche les dernières lignes de la commande (mots de passe et jetons masqués) : copie-les dans une [demande](https://github.com/SphyserX/ecampus-open/issues).

**Je n'arrive pas à ouvrir l'adresse juste après le déploiement.** Attends une à deux minutes (certificat du sous-domaine), puis recharge.

**« Mot de passe manquant » ou l'appli refuse tout.** Le secret `APP_PASSWORD` n'est pas défini ou n'est pas encore pris en compte (quelques secondes). Lance `npx wrangler secret put APP_PASSWORD`, attends quelques secondes, recharge ; si ça persiste après une ou deux minutes, relance `npm run deploy`.

**Je ne me souviens plus du mot de passe de l'appli.** Redéfinis-le avec la même commande : l'ancien cesse de fonctionner en quelques secondes et toutes les sessions ouvertes sont fermées (compte jusqu'à une minute, le temps de la propagation). Si tu avais activé les notes, ressaisis alors tes identifiants dans Réglages, Notes.

**La connexion automatique échoue.** Lis le message : identifiant refusé (vérifie-le sur eCampus), établissement introuvable (règle `SSO_IDP`), double authentification ou page inattendue (utilise la [méthode manuelle](utilisation.md#méthode-manuelle)).

**« Token expiré » ou « invalidtoken ».** Reconnecte-toi : Réglages, Token eCampus.

**La synchro est « en échec ».** Réglages affiche le message. Cas fréquents : token expiré (active le [renouvellement automatique](utilisation.md#renouvellement-automatique-du-token-facultatif) pour ne plus avoir à t'en occuper), eCampus en maintenance (la prochaine synchro réessaie), lien iCal ou bulletin injoignable (le reste continue de fonctionner).

**Pas de notifications.**
1. Réglages doit afficher « Activées sur cet appareil ». Sinon touche le bouton et accepte la demande.
2. Android : Paramètres, Applications, ton appli (ou Chrome), Notifications : autorisées. Désactive l'économiseur de batterie pour Chrome.
3. iPhone : l'appli doit être ouverte depuis l'icône de l'écran d'accueil, pas depuis Safari.
4. L'appli doit être en HTTPS. Teste avec un rappel à 1 h sur un devoir qui approche, ou regarde les journaux (`npx wrangler tail` sur Cloudflare, `docker compose logs -f` sur Docker) : les lignes `push-envoi` montrent la réponse du service de notification.

**Les devoirs d'un autre groupe de TP apparaissent (ou les miens sont masqués).** L'appli lit tes groupes sur eCampus et masque les devoirs dont l'intitulé vise un autre groupe (`A1` à `D9`). Si tes groupes ne sont pas renseignés sur eCampus, tout s'affiche.

**L'emploi du temps est vide.** Réglages, Emploi du temps affiche le nombre de séances ou l'erreur rencontrée. Le lien doit renvoyer un fichier calendrier : ouvre-le dans un navigateur pour le vérifier. Les épreuves (DS, examen, partiel, contrôle continu, soutenance…) apparaissent dans « À rendre » quand leur intitulé le dit, par exemple `…; DS` ou `Analyse 2 - Examen`.

## Questions fréquentes

**Mon token est-il en sécurité ?** Il reste dans la base de ton Worker ou de ton serveur et n'est jamais renvoyé au navigateur. Comme pour tout hébergeur, ta confiance va à Cloudflare (ou à ta machine) : active la double authentification sur ton compte Cloudflare, et choisis un mot de passe d'appli fort.

**Ça me coûte quelque chose ?** Non, avec l'offre gratuite de Cloudflare. Pour une personne, tu restes très en dessous des quotas.

**Pourquoi taper mon mot de passe d'établissement dans l'appli ?** Seulement pour la connexion automatique (utilisé une fois, jamais gardé) et pour les notes (gardé chiffré, à ta demande). Tu peux t'en passer : la méthode manuelle n'en a pas besoin, et les notes et le renouvellement automatique sont facultatifs. Ne tape jamais ce mot de passe dans une installation qui n'est pas la tienne ou dont tu n'as pas déployé toi-même le code.

**Ça marche sur iPhone ?** L'appli s'installe et s'affiche. Les notifications demandent iOS 16.4 ou plus et l'appli ajoutée à l'écran d'accueil ; je n'ai pas pu les tester sur un vrai iPhone.

**Et si mon établissement n'est pas l'UVSQ ?** Les devoirs, cours, annonces, agenda iCal et notifications devraient marcher avec n'importe quel Moodle (change `ECAMPUS_URL`). La connexion automatique demande de régler `SSO_IDP`, et peut ne pas fonctionner selon la page de connexion ; la méthode manuelle marche partout où le service mobile est activé. Les notes (ScoDoc de l'IUT de Vélizy), le format des intitulés de l'emploi du temps et la reconnaissance des groupes `A1` à `D9` sont propres à l'IUT.

**Puis-je l'utiliser à plusieurs sur un même Worker ?** Non : une installation, un utilisateur. Chaque camarade déploie la sienne.

## Limites connues

- **Cloudflare, plan gratuit** : l'appli découpe la synchro en tranches pour rester sous le plafond d'appels par exécution. Je l'ai testée sur un compte gratuit, avec un faux eCampus (15 cours, 30 devoirs : environ 30 secondes) puis avec un vrai compte étudiant (environ 45 secondes), sans dépasser de limite. Les quotas gratuits sont largement suffisants pour une personne ; les limites évoluent, vérifie-les sur la page des tarifs de Cloudflare.
- **Emploi du temps depuis Cloudflare** : je l'ai testé avec le Celcat de l'IUT de Vélizy, ça fonctionne (159 séances lues, DS et soutenances repérés). Si le serveur de ton établissement n'envoie pas son certificat intermédiaire et que Cloudflare refuse de s'y connecter, l'agenda affiche une erreur et le reste fonctionne ; Docker contourne le problème avec le dossier `certs/` (ajoute-y le certificat intermédiaire au format `.pem`).
- **Dépôt de fichiers** : 50 Mo par dépôt (`MAX_UPLOAD_MB`) ; sur Cloudflare, la mémoire d'un Worker est limitée, donc les très gros fichiers ne passent pas.
- **Connexion automatique et notes** : je ne les ai éprouvées qu'avec un seul compte réel (IUT de Vélizy). D'autres établissements peuvent avoir une page de connexion différente : voir `SSO_IDP` et la méthode manuelle.
- **Notifications sur iPhone** : je ne les ai pas testées sur un vrai appareil.
- **Langue** : interface en français.
- Les groupes de TP sont reconnus dans les intitulés (`A1` à `D9`).
