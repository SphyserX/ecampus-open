import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markdown } from '../web/src/lib/markdown.js';

const a = (url, label = url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
// Chaque balise produite doit avoir une forme connue : un guillemet de trop ajouterait un attribut.
const TAG = /^<(\/?(p|ul|ol|li|h4|strong|em|code|a)|a href="[^"<>]*" target="_blank" rel="noopener noreferrer")>$/;
const tags = (html) => html.match(/<[^>]*>/g) ?? [];

test('lien dont l’adresse contient une seconde adresse : aucun attribut injecté', () => {
  for (const src of [
    '[lien](http://x.example/(http://y/onmouseover=location=/javascript:void%28window.__x=document.domain%29/.source//)',
    'Cours utile : [cours](http://x.example/(http://y/style=position:fixed;inset:0;z-index:9999/onmouseover=window.__x=document.domain//)',
  ]) {
    const html = markdown(src);
    for (const t of tags(html)) assert.match(t, TAG, html);
    assert.equal((html.match(/<a /g) ?? []).length, 1, html);
  }
});

test('liens ordinaires : même HTML', () => {
  assert.equal(markdown('[cours](https://ecampus.exemple.test/c?id=1&x=2)'), `<p>${a('https://ecampus.exemple.test/c?id=1&amp;x=2', 'cours')}</p>`);
  assert.equal(markdown('https://exemple.test/a'), `<p>${a('https://exemple.test/a')}</p>`);
  assert.equal(markdown('voir (https://exemple.test/a) ici'), `<p>voir (${a('https://exemple.test/a')}) ici</p>`);
  assert.equal(markdown('[**gras** ici](https://exemple.test)'), `<p>${a('https://exemple.test', '<strong>gras</strong> ici')}</p>`);
  assert.equal(markdown('Lis https://exemple.test/a. Puis https://exemple.test/b, ok'),
    `<p>Lis ${a('https://exemple.test/a.')} Puis ${a('https://exemple.test/b,')} ok</p>`);
  assert.equal(markdown('[un](http://a.test) et [deux](http://b.test) puis http://c.test'),
    `<p>${a('http://a.test', 'un')} et ${a('http://b.test', 'deux')} puis ${a('http://c.test')}</p>`);
  assert.equal(markdown('- **x** [y](http://a.test)'), `<ul><li><strong>x</strong> ${a('http://a.test', 'y')}</li></ul>`);
});
