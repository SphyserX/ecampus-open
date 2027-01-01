# Contribuer à Campuni

Merci de t'y intéresser. Je suis seul sur ce projet : un ticket clair ou une petite modification bien testée m'aide beaucoup.

## Ce qui m'aiderait le plus

- **Un essai sur un vrai iPhone** : installation et notifications. Je n'ai pas pu le faire moi-même.
- **Un autre établissement que l'IUT de Vélizy** : connexion automatique (`SSO_IDP`), site des bulletins (`SCODOC_URL`), format de l'emploi du temps.
- **Les bugs de tous les jours**, surtout une échéance fausse ou un rappel manqué.

## Signaler un bug ou proposer une idée

[Ouvre un ticket](https://github.com/SphyserX/ecampus-open/issues/new/choose) et laisse-toi guider par le formulaire. Regarde d'abord le [dépannage](docs/depannage.md) : la réponse y est peut-être.

**Ne publie jamais** ton mot de passe, ton token, ton lien d'emploi du temps ni l'adresse de ton installation. Sur une capture, masque les noms et les notes.

**Une faille de sécurité ?** Pas de ticket public : suis [SECURITY.md](SECURITY.md), qui mène au formulaire privé.

## Lancer le projet

Il te faut [Node.js](https://nodejs.org) 24 ou plus. Aucun compte étudiant n'est nécessaire : le dépôt contient un faux eCampus, avec des données inventées.

```bash
git clone https://github.com/SphyserX/ecampus-open.git
cd ecampus-open
npm ci
npm run build
```

Dans un premier terminal, lance le faux eCampus :

```bash
node scripts/mock-moodle.mjs
```

Dans un second, lance l'appli reliée à ce faux eCampus :

```bash
ECAMPUS_URL=http://127.0.0.1:8788 npm start
```

Sous PowerShell : `$env:ECAMPUS_URL='http://127.0.0.1:8788'; npm start`.

Ouvre http://127.0.0.1:3000 et connecte-toi avec `etudiant` et `mot-de-passe-fictif`. Après une modification de l'interface, relance `npm run build` et recharge la page.

Pour voir les écrans de l'appli Android dans un navigateur, sans émulateur :

```bash
cd mobile
npm ci
VITE_PREVIEW=1 npx vite build
node tools/preview.mjs
```

L'aperçu s'ouvre sur http://127.0.0.1:8790. La construction de l'APK est décrite dans [`mobile/README.md`](mobile/README.md#développement).

N'utilise pas le vrai eCampus pour essayer un dépôt de fichiers : le prof le recevrait.

## Comment le code est rangé

| Dossier | Contenu |
|---|---|
| `core/` | fonctionnement commun au web et à Android : synchro, dépôts, emploi du temps, bulletin, rappels, messages, routes `/api/*` communes |
| `ui/` | écrans et styles communs (Svelte 5). Ce qui diffère (bandeaux, choix des fichiers d'un dépôt, textes) vient du module `$plateforme` de chaque version |
| `server/`, `node/`, `worker/`, `web/` | version web : mot de passe, connexion automatique, Web Push, mise à jour en un clic ; entrées Node et Cloudflare ; connexion, réglages et styles propres |
| `mobile/` | appli Android : ce qui n'existe que sur le téléphone, ses réglages et son code natif ([README](mobile/README.md)) |
| `scripts/` | installation, publication, faux eCampus |
| `test/`, `mobile/test/` | tests |

Le cœur ne connaît ni le web ni Android : ce qui diffère lui est fourni par la plateforme (`core/runtime.mjs`, branché par `server/runtime.mjs` et `mobile/local/runtime.mjs`). Une route propre à une plateforme se déclare dans sa couche, un écran ou un onglet propre dans son `App.svelte`.

Le cœur accède à la base par une interface asynchrone (`core/db.mjs`) dont les transactions sont des générateurs : `db.tx(function* (t) { yield t.run(…) })`. Elles sont exécutées d'un bloc dans un Durable Object, sans rien pouvoir attendre d'autre que la base.

`node/` sert l'appli avec SQLite sur disque, `worker/` avec un Durable Object (SQLite intégré à Cloudflare). La synchro est une file de tâches reprenable (`core/sync.mjs`) : sur Cloudflare, chaque tranche reste sous le plafond d'appels sortants d'une exécution.

## Les règles du code

- **Une correction de logique se fait dans `core/`**, jamais en double dans `server/` et `mobile/`.
- **Aucune donnée personnelle** dans le code, les tests ou les captures : tout est inventé.
- **Aucun secret** en argument de commande, dans un journal ou dans un message d'erreur.
- **Aucune statistique ni aucun envoi** vers moi ou vers un tiers.
- **Rien n'est déposé sur eCampus** sans une confirmation de l'utilisateur.
- L'interface, les commentaires et les messages de commit sont en français. Pour l'interface, suis [`DESIGN.md`](DESIGN.md).
- Une nouvelle dépendance se discute d'abord dans un ticket.

### Faire évoluer la base

`SCHEMA` (`core/schema.mjs`) est la version 1, commune, et ne change plus. Le web et Android numérotent leurs évolutions à part, dans `server/schema.mjs` et `mobile/local/schema.mjs`. La base porte sa famille (`meta.schema_family`), et le code de l'autre la refuse.

Toute colonne, table ou index s'ajoute à `MIGRATIONS` avec le numéro suivant, sans trou : `{ version: 2, up: ['ALTER TABLE …'] }`, puis 3, 4… Une instruction ne contient pas de `;` suivi d'un retour à la ligne ni de ligne commençant par `--` : le Worker la découperait, et `ensureSchema` les refuse. Une migration publiée, même dans une version de développement, ne change plus : une correction est une migration de plus.

La version appliquée est dans `meta.schema_version`. `test/migrations.test.mjs` montre les cas couverts (base ancienne, échec annulé, base plus récente refusée), et `test/anciennes-bases.test.mjs` ouvre des bases créées par les versions publiées (`test/bases/`).

## Proposer une modification

1. **Ouvre d'abord un ticket** si le changement est important, pour que je te donne mon avis avant que tu y passes du temps. Une coquille ou un petit bug peut aller directement en demande de fusion.
2. Fais un fork, puis une branche depuis `main`.
3. Ajoute un test qui échoue sans ta correction, quand c'est possible.
4. Lance les tests :

   ```bash
   npm test               # cœur, serveur et appli Android
   npm run test:worker    # Worker complet en local, avec un faux eCampus
   ```

5. Ouvre la demande de fusion vers `main`. Dis ce qui change pour l'utilisateur, et joins une capture si l'interface bouge.

GitHub relance les tests, construit l'interface Android et démarre l'image Docker. Je relis ensuite, et c'est moi qui change les numéros de version et qui publie ([procédure](docs/publication.md)).

Tu utilises un assistant IA ? Aucun souci : il trouvera ses consignes dans [`AGENTS.md`](AGENTS.md). Relis et essaie ce qu'il a écrit avant de me l'envoyer.

Ta contribution est publiée sous la [licence MIT](LICENSE) du projet.
