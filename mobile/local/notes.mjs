// Notes personnelles : export et import en JSON. Le fichier garde le nom du devoir et du cours pour rester lisible,
// mais l'import se fait sur l'identifiant du devoir. À l'import, pour un même devoir, la note la plus récente l'emporte.
import { rt } from '../../core/runtime.mjs';

export const NOTES_FORMAT = 'ecampus-notes';

export async function exportNotes() {
  const rows = await rt.db.all(`SELECT n.assign_id, n.body, n.updated_at, a.name, c.fullname AS course FROM notes n
    LEFT JOIN assignments a ON a.id = n.assign_id LEFT JOIN courses c ON c.id = a.course_id WHERE n.body != '' ORDER BY n.updated_at DESC`);
  return {
    format: NOTES_FORMAT, version: 1, exported_at: new Date().toISOString(),
    notes: rows.map((r) => ({ assign_id: r.assign_id, devoir: r.name ?? null, cours: r.course ?? null, body: r.body, updated_at: r.updated_at })),
  };
}

export async function importNotes(data) {
  if (data?.format !== NOTES_FORMAT || !Array.isArray(data.notes)) throw new Error('Ce fichier n\'est pas un export de notes de l\'appli.');
  let added = 0, replaced = 0, kept = 0;
  await rt.db.tx(function* (t) {
    for (const n of data.notes) {
      const id = Number(n.assign_id), body = String(n.body ?? '').slice(0, 20000), at = Number(n.updated_at) || 0;
      if (!Number.isSafeInteger(id) || !body) continue;
      const cur = yield t.get('SELECT body, updated_at FROM notes WHERE assign_id = ?', id);
      if (cur && (cur.updated_at >= at || cur.body === body)) { kept++; continue; }
      yield t.run('INSERT INTO notes(assign_id, body, updated_at) VALUES(?,?,?) ON CONFLICT(assign_id) DO UPDATE SET body=excluded.body, updated_at=excluded.updated_at', id, body, at);
      if (cur) replaced++; else added++;
    }
  });
  return { added, replaced, kept };
}
