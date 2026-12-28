import sanitizeHtml from 'sanitize-html';
import { isEcampusFile, proxyUrl } from './files.mjs';

// Consignes Moodle : HTML nettoyé, liens et images de fichiers passés par le proxy.
export function cleanHtml(html) {
  return sanitizeHtml(html, {
    allowedTags: ['p', 'br', 'b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'a', 'h3', 'h4', 'h5', 'blockquote', 'code', 'pre', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'span', 'div', 'hr'],
    allowedAttributes: { a: ['href', 'target', 'rel'], img: ['src', 'alt'], th: ['colspan', 'rowspan'], td: ['colspan', 'rowspan'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: {
      a: (tag, attribs) => {
        const href = attribs.href || '';
        if (isEcampusFile(href)) return { tagName: 'a', attribs: { href: proxyUrl(href), target: '_blank', rel: 'noopener' } };
        return { tagName: 'a', attribs: { href, target: '_blank', rel: 'noopener noreferrer' } };
      },
      img: (tag, attribs) => ({ tagName: 'img', attribs: { src: isEcampusFile(attribs.src || '') ? proxyUrl(attribs.src) : '', alt: attribs.alt || '' } }),
    },
  });
}


// Lien vers une page web : http(s) seulement. Un lien javascript:, data: ou intent: venu d'eCampus s'exécuterait dans
// l'origine de l'appli (cookie de session sur le web, pont natif sur Android) ; il est retiré.
export function webUrl(u) {
  try { const x = new URL(String(u)); return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : null; } catch { return null; }
}
export const withProxy = (files) => files.map((f) => ({ ...f, url: isEcampusFile(f.url) ? `${proxyUrl(f.url)}&name=${encodeURIComponent(f.name)}` : null }));
