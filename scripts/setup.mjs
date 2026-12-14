// Assistant d'installation : npm run setup. Ce lanceur n'utilise que de la syntaxe ancienne (ni await ni ?.) :
// ainsi il peut expliquer le problème même sur une version de Node trop vieille.
var version = process.versions.node;
var major = Number(String(version).split('.')[0]);
if (!(major >= 24)) {
  console.error('\nTa version de Node.js (' + version + ') est trop ancienne : cette appli demande Node.js 24 ou plus.\n\n  1. Installe la version LTS la plus récente : https://nodejs.org\n  2. Vérifie avec : node -v\n  3. Relance : npm run setup\n');
  process.exit(1);
}
// « npm run setup --check » (sans les deux tirets) : selon la version, npm garde l'option pour lui au lieu de la passer ici.
// Un contrôle en lecture seule deviendrait alors une vraie installation : on s'arrête.
var args = process.argv.slice(2);
function given(o) { return args.some(function (a) { return a === '--' + o || a.indexOf('--' + o + '=') === 0; }); }
function npmValue(o) { return process.env['npm_config_' + o.replace('-', '_')]; }
var swallowed = ['check', 'docker', 'update'].filter(function (o) { return npmValue(o) === 'true' && !given(o); })
  .concat(['url', 'name', 'password-file'].filter(function (o) { return !!npmValue(o) && !given(o); }));
if (swallowed.length) {
  console.error('\nnpm a gardé pour lui l\'option --' + swallowed[0] + ' au lieu de la transmettre à l\'assistant.\nAjoute deux tirets avant les options : npm run setup -- --' + swallowed[0] + '\n');
  process.exit(2);
}
import('./setup-run.mjs').then(function (m) { return m.main(args); }).then(function (code) {
  process.exit(code);
}, function (e) {
  console.error('\nErreur inattendue : ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
