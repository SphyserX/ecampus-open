// Markdown minimal pour les notes : gras, italique, code, listes, liens. Le texte est échappé avant toute mise en forme.
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const link = (url, label) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
const inline = (s) => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
  // Une seule passe pour les deux formes de lien : une adresse déjà placée dans href n'est pas reprise comme lien nu.
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(^|[\s(])(https?:\/\/[^\s<)]+)/g,
    (_, label, url, before, bare) => (url ? link(url, label) : `${before}${link(bare, bare)}`));

export function markdown(src) {
  const out = [];
  let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of src.split('\n')) {
    const line = raw.trimEnd();
    const ul = line.match(/^\s*[-*]\s+(.*)/), ol = line.match(/^\s*\d+[.)]\s+(.*)/), h = line.match(/^#{1,3}\s+(.*)/);
    if (ul || ol) { const tag = ul ? 'ul' : 'ol'; if (list !== tag) { close(); out.push(`<${tag}>`); list = tag; } out.push(`<li>${inline((ul ?? ol)[1])}</li>`); continue; }
    close();
    if (h) out.push(`<h4>${inline(h[1])}</h4>`);
    else if (line) out.push(`<p>${inline(line)}</p>`);
  }
  close();
  return out.join('');
}
