// Assistant d'installation : npm run setup. Ce lanceur n'utilise que de la syntaxe ancienne (ni await ni ?.) :
// ainsi il peut expliquer le problème même sur une version de Node trop vieille.
var version = process.env.ECAMPUS_SETUP_NODE_VERSION || process.versions.node;
var major = Number(String(version).split('.')[0]);
if (!(major >= 24)) {
  console.error('\nTa version de Node.js (' + version + ') est trop ancienne : cette appli demande Node.js 24 ou plus.\n\n  1. Installe la version LTS la plus récente : https://nodejs.org\n  2. Vérifie avec : node -v\n  3. Relance : npm run setup\n');
  process.exit(1);
}
import('./setup-run.mjs').then(function (m) { return m.main(process.argv.slice(2)); }).then(function (code) {
  process.exit(code);
}, function (e) {
  console.error('\nErreur inattendue : ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
