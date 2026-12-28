// Fuzzing du cœur (fast-check) : entrées venues d'eCampus, d'un emploi du temps, d'un fichier de notes ou du sélecteur
// de fichiers. Propriétés : jamais d'exception non gérée, jamais de HTML actif en sortie, noms de fichiers stables.
// FUZZ_RUNS=N pour une passe plus longue (1000 par défaut).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseFragment } from 'parse5';
import { initRuntime } from '../local/runtime.mjs';
import { cleanHtml } from '../../core/html.mjs';
import { parseIcs, matchCourse, examKind } from '../../core/ical.mjs';
import { markdown } from '../app/src/lib/markdown.js';
import { uploadName, uniqueName, typeAllowed, allowedExtensions, paramFile, phpBasename } from '../../core/moodlefile.mjs';
import { extractToken } from '../../core/token.mjs';
import { flatten } from '../../core/moodle.mjs';

initRuntime({ env: { ECAMPUS_URL: 'https://ecampus.test' } });
const runs = { numRuns: Number(process.env.FUZZ_RUNS || 1000) };
const text = fc.string({ unit: 'binary', maxLength: 400 });

// HTML hostile construit à partir de morceaux connus (balises, attributs, schémas, encodages), mélangés au hasard.
const TAGS = ['script', 'img', 'svg', 'iframe', 'a', 'p', 'div', 'object', 'embed', 'form', 'input', 'details', 'math', 'style', 'link', 'meta', 'base', 'video', 'audio', 'source', 'body', 'table', 'td', 'span', 'template', 'noscript', 'xmp', 'textarea', 'title', 'select', 'option', 'button'];
const ATTRS = ['onerror', 'onload', 'onclick', 'ontoggle', 'onmouseover', 'onfocus', 'href', 'src', 'srcdoc', 'style', 'xlink:href', 'formaction', 'action', 'data', 'background', 'poster', 'srcset', 'autofocus', 'open', 'class', 'id', 'target'];
const VALUES = ['javascript:alert(1)', 'JaVaScRiPt:x', ' javascript:x', 'java\tscript:x', 'java&#x09;script:x', '&#106;avascript:x', 'data:text/html,<script>1</script>', 'vbscript:x', 'intent://x#Intent;end', 'https://ok.example/', 'http://ok.example/', 'mailto:a@b.c', '//evil.example', 'x', '"><script>1</script>', "'><img src=x onerror=1>", 'url(javascript:1)', 'expression(alert(1))'];
const leaf = fc.oneof(fc.constantFrom('texte', '<!--x-->', '<![CDATA[x]]>', '<', '>', '&lt;script&gt;', '</p>', '<img/src/onerror=1>', '<svg><script>1</script>'), text);
const element = (inner) => fc.tuple(fc.constantFrom(...TAGS), fc.array(fc.tuple(fc.constantFrom(...ATTRS), fc.constantFrom(...VALUES), fc.constantFrom('"', "'", '')), { maxLength: 4 }), fc.array(inner, { maxLength: 3 }))
  .map(([t, attrs, kids]) => `<${t}${attrs.map(([a, v, q]) => ` ${a}=${q}${v}${q}`).join('')}>${kids.join('')}</${t}>`);
// Arbre de 4 niveaux au plus.
const node = [1, 2, 3, 4].reduce((inner) => fc.oneof(leaf, element(inner)), leaf);

// Sortie relue comme un navigateur la lirait (parse5, analyseur conforme à la norme HTML) : éléments et attributs actifs,
// liens à schéma dangereux (après retrait des blancs, comme le fait le navigateur), images externes.
const ACTIVE_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'form', 'input', 'meta', 'base', 'link', 'svg', 'math', 'style', 'template', 'textarea', 'button', 'select', 'video', 'audio', 'source', 'details', 'frame', 'frameset', 'noscript']);
function activeParts(html) {
  const found = [];
  const walk = (n) => {
    if (n.tagName) {
      if (ACTIVE_TAGS.has(n.tagName)) found.push(`<${n.tagName}>`);
      for (const { name, value } of n.attrs ?? []) {
        const v = value.replace(/[\u0000-\u0020]/g, '').toLowerCase();
        if (/^on/.test(name) || ['style', 'srcdoc', 'formaction', 'action', 'srcset', 'background', 'poster', 'xlink:href'].includes(name)) found.push(`${n.tagName}[${name}]`);
        if (['href', 'src'].includes(name) && /^(javascript|data|vbscript|intent|file):/.test(v)) found.push(`${n.tagName}[${name}=${value}]`);
        if (n.tagName === 'img' && name === 'src' && /^(https?:)?\/\//.test(v)) found.push(`image externe ${value}`);
      }
    }
    for (const c of n.childNodes ?? []) walk(c);
    if (n.content) walk(n.content);
  };
  walk(parseFragment(html));
  return found;
}

test('fuzz : cleanHtml ne lève jamais et ne rend aucun HTML actif', () => {
  fc.assert(fc.property(fc.oneof(node, text), (html) => {
    const out = cleanHtml(html);
    assert.equal(typeof out, 'string');
    assert.deepEqual(activeParts(out), [], `${html} -> ${out}`);
  }), runs);
});

test('fuzz : Markdown des notes ne lève jamais et ne produit que des liens http(s)', () => {
  const md = fc.array(fc.oneof(fc.constantFrom('**', '*', '`', '[', '](', ')', '- ', '1. ', '# ', '\n', 'https://ok.example/x', 'javascript:alert(1)', '<img src=x onerror=1>', '"', "'", ' onmouseover=alert(1) ', '&quot;', '<script>', '[clic](javascript:alert(1))', '[x](JavaScript:alert(1))', '[x](data:text/html,1)', '[x](https://ok.example/" onmouseover="alert(1))', '[`x`](https://ok.example/)', '[**x**](https://a.example/)'), text), { maxLength: 30 }).map((a) => a.join(''));
  fc.assert(fc.property(md, (src) => {
    const out = markdown(src);
    const allowed = new Set(['p', 'ul', 'ol', 'li', 'h4', 'strong', 'em', 'code', 'a']);
    const walk = (n) => {
      if (n.tagName) {
        assert.ok(allowed.has(n.tagName), `<${n.tagName}> : ${JSON.stringify(src)} -> ${out}`);
        const attrs = Object.fromEntries((n.attrs ?? []).map((a) => [a.name, a.value]));
        if (n.tagName === 'a') assert.ok(/^https?:\/\//.test(attrs.href) && Object.keys(attrs).sort().join() === 'href,rel,target', `${JSON.stringify(src)} -> ${out}`);
        else assert.equal(n.attrs.length, 0, `${JSON.stringify(src)} -> ${out}`);
      }
      for (const c of n.childNodes ?? []) walk(c);
    };
    walk(parseFragment(out));
  }), runs);
});

test('fuzz : parseIcs et examKind ne lèvent jamais, événements complets seulement', () => {
  const line = fc.oneof(fc.constantFrom('BEGIN:VCALENDAR', 'END:VCALENDAR', 'BEGIN:VEVENT', 'END:VEVENT', 'UID:a', 'UID:', 'DTSTART:20261228T100000Z', 'DTSTART;TZID=Europe/Paris:20261228T100000', 'DTSTART;VALUE=DATE:20261228', 'DTEND:20261228T113000Z', 'DTEND:', 'DTSTART:20260230T250000', 'DTSTART:9999', 'SUMMARY:R1.04 - Fondamentaux; DS', 'SUMMARY:', 'DESCRIPTION:a\\;b\\nc', 'LOCATION:Amphi', ' suite pliée', '\tsuite', 'RRULE:FREQ=WEEKLY'), text);
  fc.assert(fc.property(fc.array(line, { maxLength: 40 }), fc.constantFrom('\r\n', '\n', '\r'), (lines, eol) => {
    const events = parseIcs(lines.join(eol));
    assert.ok(Array.isArray(events));
    for (const e of events) {
      assert.ok(e.uid && Number.isFinite(e.start) && Number.isFinite(e.end), JSON.stringify(e));
      examKind(e.title);
    }
  }), runs);
});

test('fuzz : matchCourse ne lève jamais et rend un cours de la liste ou rien', () => {
  const course = fc.record({ id: fc.integer({ min: 1, max: 1e6 }), fullname: fc.oneof(text, fc.constantFrom('2026_Réseaux locaux_(RT1R03)', '2026_SAE_(RT1SA01)', '(RT1R04)', '()', '2026__()')) });
  const ev = fc.record({ code: fc.option(fc.oneof(text, fc.constantFrom('R1.04', 'SAE 1.01', 'R', '1.1'))), title: fc.oneof(text, fc.constantFrom('Réseaux locaux', 'DS', '')) });
  fc.assert(fc.property(ev, fc.array(course, { maxLength: 8 }), (e, courses) => {
    const c = matchCourse(e, courses);
    assert.ok(c == null || courses.includes(c));
  }), runs);
});

test('fuzz : nom de dépôt stable pour Moodle (point fixe, 255 caractères, jamais vide)', () => {
  const name = fc.oneof(text, fc.string({ unit: 'grapheme', maxLength: 300 }), fc.array(fc.constantFrom("'", '’', '"', ':', '/', '\\', '&', '<', '>', '|', '`', '.', '..', ' ', 'é', '📚', '\u0000', '\u001f', '\u007f', '\u0085', '\uD800', '\uDC00', 'a', '.pdf'), { maxLength: 300 }).map((a) => a.join('')));
  fc.assert(fc.property(name, (n) => {
    const out = uploadName(n);
    assert.ok(out.length > 0);
    assert.ok([...out].length <= 255, `${[...out].length}`);
    assert.equal(paramFile(phpBasename(out)), out, `Moodle changerait encore ${JSON.stringify(out)}`);
    // Liste de clean_param(PARAM_FILE) recopiée ici, indépendante du code testé.
    assert.doesNotMatch(out, /[\u0000-\u001f\u007f&<>"`|':\\/]/, JSON.stringify(out));
    assert.equal(out, out.toWellFormed(), 'moitié de paire UTF-16 isolée');
    assert.equal(uploadName(out), out, 'idempotent');
  }), runs);
});

test('fuzz : uniqueName ne rend jamais un nom déjà pris', () => {
  fc.assert(fc.property(fc.string({ maxLength: 260 }), fc.array(fc.string({ maxLength: 20 }), { maxLength: 20 }), (n, others) => {
    const base = uploadName(n);
    const taken = new Set([base, ...others.map(uploadName)].map((x) => x.toLowerCase()));
    const out = uniqueName(base, taken);
    assert.ok(!taken.has(out.toLowerCase()));
    assert.ok([...out].length <= 255, `${[...out].length}`);
  }), runs);
});

test('fuzz : types autorisés : jamais d\'exception, toujours un booléen', () => {
  const list = fc.array(fc.oneof(fc.constantFrom('image', 'document', 'web_image', '.pdf', 'pdf', '*.zip', '*', 'application/pdf', 'image/png', '.doc?', ',', ';', ':', '"', ' ', '..pdf', '.'), text), { maxLength: 10 }).map((a) => a.join(' '));
  fc.assert(fc.property(text, list, (n, types) => {
    assert.equal(typeof typeAllowed(n, types), 'boolean');
    const exts = allowedExtensions(types);
    assert.ok(exts === null || exts.every((e) => e.startsWith('.')));
  }), runs);
});

test('fuzz : extractToken et flatten ne lèvent que des erreurs prévues', () => {
  fc.assert(fc.property(text, (s) => {
    try { const r = extractToken(s); assert.match(r.token, /^[0-9a-f]{32}$/i); } catch (e) { assert.ok(e instanceof Error && e.message.length > 0); }
  }), runs);
  fc.assert(fc.property(fc.object({ maxDepth: 3 }), (o) => {
    for (const v of Object.values(flatten(o))) assert.equal(typeof v, 'string');
  }), runs);
});
