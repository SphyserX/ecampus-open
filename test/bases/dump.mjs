// Export SQL d'une base node:sqlite : une instruction par ligne, relisible et comparable dans git.
const q = (v) => (v == null ? 'NULL' : typeof v === 'number' || typeof v === 'bigint' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
export function dumpSql(db) {
  const out = [];
  const objects = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type = 'index', rowid").all();
  for (const o of objects) out.push(`${o.sql};`);
  for (const o of objects.filter((x) => x.type === 'table')) {
    for (const r of db.prepare(`SELECT * FROM ${o.name}`).all()) out.push(`INSERT INTO ${o.name}(${Object.keys(r).join(',')}) VALUES(${Object.values(r).map(q).join(',')});`);
  }
  return `${out.join('\n')}\n`;
}
