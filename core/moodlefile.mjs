// Règles de Moodle sur les fichiers déposés, partagées par le cœur et le faux eCampus : nom gardé par Moodle
// (webservice/upload.php) et types autorisés par un devoir (filetypeslist).
import { MOODLE_TYPES } from './moodle-filetypes.mjs';

// PHP ne garde du nom envoyé que ce qui suit le dernier « / » ou « \ » (chemin envoyé par certains clients).
export const phpBasename = (name) => { const n = String(name); return n.slice(Math.max(n.lastIndexOf('/'), n.lastIndexOf('\\')) + 1); };

// clean_param(PARAM_FILE) : caractères de contrôle ASCII et & < > " ` | ' : \ / retirés ; « . » et « .. » deviennent vides.
export const paramFile = (name) => {
  const n = String(name).replace(/[\u0000-\u001f\u007f&<>"`|':\\/]/g, '');
  return n === '.' || n === '..' ? '' : n;
};

// Nom tel qu'eCampus l'enregistrera, calculé avant l'envoi pour que l'appli compare et affiche le même :
// moitiés de paires UTF-16 isolées retirées (Moodle retire l'UTF-8 invalide), règles de PHP et de PARAM_FILE,
// 255 caractères au plus (colonne files.filename) en gardant l'extension, « fichier » si rien ne reste.
const MAX_NAME = 255;
const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
export function uploadName(name) {
  const chars = [...paramFile(phpBasename(String(name ?? '').replace(loneSurrogate, '')))];
  if (!chars.length) return 'fichier';
  if (chars.length <= MAX_NAME) return chars.join('');
  const dot = chars.lastIndexOf('.');
  const ext = dot > 0 && chars.length - dot <= 20 ? chars.slice(dot) : [];
  return [...chars.slice(0, MAX_NAME - ext.length), ...ext].join('');
}

// « rapport.pdf » déjà pris : « rapport (2).pdf », puis (3)… Comparaison sans tenir compte de la casse.
export function uniqueName(name, taken) {
  const has = (n) => taken.has(n.toLowerCase());
  if (!has(name)) return name;
  const dot = name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let k = 2; ; k++) {
    const suffix = ` (${k})`;
    const room = [...base].slice(0, MAX_NAME - suffix.length - [...ext].length).join('');
    const candidate = `${room}${suffix}${ext}`;
    if (!has(candidate)) return candidate;
  }
}

// Types autorisés par un devoir (filetypeslist), comme core_form\filetypes_util de Moodle : liste séparée par espaces,
// virgules, points-virgules, deux-points ou guillemets ; « *.pdf » vaut « .pdf », « pdf » aussi ; un groupe (image,
// document…) ou un type MIME vaut ses extensions ; « * » ou une liste vide acceptent tout. Le nom, en minuscules et sans
// espaces autour, doit finir par l'une des extensions.
const extensionsOf = (pred) => Object.keys(MOODLE_TYPES).filter((e) => pred(MOODLE_TYPES[e])).map((e) => `.${e}`);
const isGroup = (t) => Object.values(MOODLE_TYPES).some(([, ...groups]) => groups.includes(t));
const looksLikeMime = (t) => /^[-.a-z0-9]+\/[a-z0-9]+([-.+][a-z0-9]+)*$/.test(t);
export function allowedExtensions(types) {
  const list = String(types ?? '').split(/[\s,;:"']+/).filter(Boolean).map((t) => t.replaceAll('*.', '.').toLowerCase().trim());
  if (list.includes('*')) return null;
  const out = new Set();
  for (const t of list.filter((x) => !x.includes('*') && !x.includes('?'))) {
    if (t.startsWith('.')) { const e = paramFile(`.${t.replace(/^\.+/, '')}`); if (e) out.add(e); }
    else if (looksLikeMime(t)) extensionsOf(([mime]) => mime === t).forEach((e) => out.add(e));
    else if (isGroup(t)) extensionsOf(([, ...groups]) => groups.includes(t)).forEach((e) => out.add(e));
    else out.add(`.${t}`);
  }
  return out.size ? [...out] : null;
}
export function typeAllowed(name, types) {
  const exts = allowedExtensions(types);
  const n = String(name).toLowerCase().trim();
  return !exts || exts.some((e) => n.endsWith(e));
}
