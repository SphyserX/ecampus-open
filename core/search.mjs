// Index de la recherche : fichiers, liens et sections des cours et annonces, lus dans la base (donc hors ligne sur Android), sans
// ce qui vise un autre groupe de TP. Le filtrage se fait à l'écran (match.mjs).
import sanitizeHtml from 'sanitize-html';
import { rt } from './runtime.mjs';
import { courseLabels } from './names.mjs';
import { isMine, myGroups } from './groups.mjs';
import { webUrl } from './html.mjs';
import { decode } from './sync.mjs';

// Texte d'un message, sans balises et avec ses lettres accentuées, qu'elles arrivent telles quelles ou en &eacute;.
const plain = (html) => decode(sanitizeHtml(String(html ?? '').replace(/</g, ' <'), { allowedTags: [], allowedAttributes: {} })).replace(/\s+/g, ' ').trim();
const day = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short' });

// `files` : fichiers d'eCampus tels que l'écran les reçoit (voir filesFor dans api.mjs).
export async function searchIndex(files) {
  const groups = await myGroups(rt.db);
  const label = await courseLabels();
  const items = [];
  const rows = await rt.db.all('SELECT c.id, c.fullname, cc.json FROM courses c JOIN course_contents cc ON cc.course_id = c.id ORDER BY c.fullname');
  for (const row of rows) {
    const courseId = row.id, course = label(row.id, row.fullname);
    for (const s of JSON.parse(row.json)) {
      const where = `${course} · ${s.name}`;
      if (s.name && isMine(s.name, groups)) items.push({ type: 'section', key: `s${courseId}-${s.id}`, name: s.name, where: course, context: course, courseId, sectionId: s.id });
      for (const m of s.modules) {
        if (!isMine(m.name, groups)) continue;
        if (m.modname === 'url') {
          const href = webUrl(m.href);
          if (href) items.push({ type: 'link', key: `l${m.id}`, name: m.name, where, context: where, courseId, href });
        } else if (m.modname === 'resource' || m.modname === 'folder') {
          // Une ressource s'ouvre sur son premier fichier (les autres sont ses images), un dossier sur chacun des siens.
          const folder = m.modname === 'folder';
          files(folder ? m.files : m.files.slice(0, 1)).forEach((f, i) => {
            if (!f.url) return;
            items.push({ type: 'file', key: `f${m.id}-${i}`, name: folder ? f.name : m.name, also: folder ? m.name : f.name,
              where: folder ? `${course} · ${m.name}` : where, context: where, courseId, file: f.name, url: f.url, ...(f.offline ? { offline: f.offline } : {}) });
          });
        }
      }
    }
  }
  const announcements = await rt.db.all('SELECT a.id, a.subject, a.message, a.created, a.course_id, c.fullname FROM announcements a LEFT JOIN courses c ON c.id = a.course_id ORDER BY a.created DESC');
  for (const a of announcements) {
    if (!isMine(a.subject, groups)) continue;
    const course = label(a.course_id, a.fullname);
    items.push({ type: 'ann', key: `a${a.id}`, id: a.id, name: a.subject, where: [course, a.created ? day.format(new Date(a.created * 1000)) : ''].filter(Boolean).join(' · '),
      context: `${course} ${plain(a.message).slice(0, 2000)}`, courseId: a.course_id });
  }
  return items;
}
