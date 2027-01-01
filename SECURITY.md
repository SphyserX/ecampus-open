# Signaler une faille de sécurité

Utilise le [formulaire privé de GitHub](https://github.com/SphyserX/ecampus-open/security/advisories/new) : je suis le seul à lire ce que tu y écris. N'ouvre pas de ticket public.

Dis-moi, si tu le peux :

- la version concernée (appli Android, web sur Cloudflare ou Docker) et son numéro, écrit en bas des Réglages ;
- ce qu'un attaquant peut faire ;
- les étapes pour le reproduire.

Fais tes essais sur ta propre installation, avec le [faux eCampus](CONTRIBUTING.md#lancer-le-projet) du dépôt. Ne vise ni le vrai eCampus, ni l'installation de quelqu'un d'autre, et n'envoie ni mot de passe ni token, même dans le formulaire privé.

Je corrige dans la dernière version stable : les versions plus anciennes ne reçoivent pas de correctif.

Les protections en place et les limites connues sont décrites dans [Sécurité : qui stocke quoi](docs/securite.md) pour le web et dans [l'audit](mobile/AUDIT.md) pour Android.
