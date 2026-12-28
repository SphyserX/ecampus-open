# Bases d'anciennes versions

Exports SQL de bases créées par le vrai code des versions passées, contre un faux eCampus (données inventées). `test/anciennes-bases.test.mjs` les ouvre avec
le code actuel et vérifie que rien n'est perdu.

Refaire un export, ou en ajouter un pour une version publiée depuis :

```
git archive v1.5.0 | tar x -C /tmp/ancienne && (cd /tmp/ancienne && npm ci)
node test/bases/fabrique-web.mjs /tmp/ancienne > test/bases/web-1.5.0.sql
```
`fabrique-mobile.mjs` fait de même pour l'appli Android. Mot de passe d'appli des bases du web : `mot-de-passe-des-bases`.
