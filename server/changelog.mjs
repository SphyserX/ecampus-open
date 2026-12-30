// Notes de version : CHANGELOG.md a une section « ## X.Y.Z » par version. Partagé par le serveur, l'interface et le script de release.
// parseNotes produit une structure simple (titres, listes, paragraphes ; gras et liens https) : aucun HTML n'est interprété.

import { parseVersion } from '../core/version.mjs';

const MAX = 8000;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Texte de la section d'une version, sans son titre ; null si elle n'existe pas. Une version « X.Y.Z-dev.N » a les notes de la
// version X.Y.Z qu'elle prépare.
export function notesFor(markdown, version) {
  const dev = parseVersion(version);
  return section(markdown, version) ?? (dev?.dev ? section(markdown, dev.base) : null);
}

function section(markdown, version) {
  if (typeof markdown !== 'string' || typeof version !== 'string') return null;
  const v = version.replace(/^v/, '');
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const head = new RegExp(`^##\\s+v?${esc(v)}(\\s|$)`);
  const start = lines.findIndex((l) => head.test(l));
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end).join('\n').trim().slice(0, MAX);
}

// « **gras** » et « [texte](https://…) » ; tout le reste est du texte brut.
function inline(s) {
  const out = [];
  const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g;
  let last = 0;
  for (let m; (m = re.exec(s));) {
    if (m.index > last) out.push({ t: s.slice(last, m.index) });
    out.push(m[1] !== undefined ? { t: m[1], b: true } : { t: m[2], href: m[3] });
    last = re.lastIndex;
  }
  if (last < s.length) out.push({ t: s.slice(last) });
  return out;
}

export function parseNotes(text) {
  if (typeof text !== 'string') return [];
  const blocks = [];
  let para = null;
  let list = null;
  const flush = () => {
    if (para) blocks.push({ type: 'p', text: inline(para.join(' ')) });
    para = null;
    list = null;
  };
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const h = line.match(/^#{1,6}\s+(.*)$/);
    if (h) { flush(); blocks.push({ type: 'h', text: inline(h[1]) }); continue; }
    const li = line.match(/^[-*]\s+(.*)$/);
    if (li) {
      if (para) { blocks.push({ type: 'p', text: inline(para.join(' ')) }); para = null; }
      if (!list) { list = { type: 'ul', items: [] }; blocks.push(list); }
      list.items.push(inline(li[1]));
      continue;
    }
    list = null;
    (para ??= []).push(line);
  }
  flush();
  return blocks;
}
