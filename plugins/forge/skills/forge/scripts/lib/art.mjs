// The project's art direction: a style word, the user's reference images (moodboard, storyboard, drawings, concept
// art), inspiration (links, or names of games, films, sites they like) and a line of notes. It lives in forge.json
// (`art`) and art/references/, both committed, so every session and every teammate sees the same look. Model search
// filters and ranks by the style; generation starts from the references. Any answer writes `art`, even "none yet" as
// a note, so the question (ART_UNSET) is asked once.
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';
import { readBlueprint, writeBlueprint } from './blueprint.mjs';
import { STYLES } from './sources/registry.mjs';

export const REFERENCES_DIR = join('art', 'references');
const IMAGE_TYPES = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.pdf'];
const MAX_BYTES = 20 * 1048576;

const EMPTY = { style: null, references: [], inspiration: [], notes: null };
const list = (value) => (Array.isArray(value) ? value.filter((entry) => typeof entry === 'string' && entry.trim() !== '') : []);

/** Every field present and of its type, whatever a hand edit left in forge.json; null for no art at all. */
export function normalizeArt(art) {
  if (art === null || typeof art !== 'object' || Array.isArray(art)) return null;

  return {
    ...art,
    style: STYLES.includes(art.style) ? art.style : null,
    references: list(art.references),
    inspiration: list(art.inspiration),
    notes: typeof art.notes === 'string' && art.notes.trim() !== '' ? art.notes : null
  };
}

/** True when the user has said nothing about the look yet: no style, reference, inspiration or note. */
export function artUnset(art) {
  const a = normalizeArt(art);

  return a === null || (a.style === null && a.references.length === 0 && a.inspiration.length === 0 && a.notes === null);
}

/** The project's art direction, or null when none was given yet. */
export function readArt(root) {
  return root === null ? null : normalizeArt(readBlueprint(root)?.art ?? null);
}

function save(root, art) {
  const blueprint = readBlueprint(root);

  if (blueprint === null) throw new Error('No forge.json here: run forge init first.');

  return writeBlueprint(root, { ...blueprint, art }).art;
}

// The same link or name once: case, a trailing slash and the scheme do not make a new one.
const sameEntry = (entry) => entry.toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');

/** Sets the style and/or notes (empty clears them) and adds inspiration entries (links or names), never twice. */
export function setArt(root, { style, notes, inspiration = [] } = {}) {
  const current = { ...EMPTY, ...(readArt(root) ?? {}) };

  if (style !== undefined && style !== null && style !== '' && !STYLES.includes(style)) throw new Error(`"style" must be one of ${STYLES.join(', ')}.`);

  const seen = new Set(current.inspiration.map(sameEntry));
  const added = [];

  for (const entry of inspiration.map((e) => String(e).trim()).filter((e) => e !== '')) {
    if (seen.has(sameEntry(entry))) continue;
    seen.add(sameEntry(entry));
    added.push(entry);
  }

  return save(root, {
    ...current,
    ...(style === undefined ? {} : { style: style === '' ? null : style }),
    ...(notes === undefined ? {} : { notes: String(notes).trim() === '' ? null : notes }),
    inspiration: [...current.inspiration, ...added]
  });
}

/** Copies reference images into art/references/ (names made safe, never overwriting another file) and lists them. */
export function addReferences(root, files) {
  const current = { ...EMPTY, ...(readArt(root) ?? {}) };
  const dir = join(resolve(root), REFERENCES_DIR);
  const added = [];

  // Every file checked before any is copied: one bad name leaves nothing behind.
  for (const file of files) {
    if (!existsSync(file)) throw new Error(`${file}: not found.`);
    if (!IMAGE_TYPES.includes(extname(file).toLowerCase())) throw new Error(`${file}: a reference is an image or a PDF (${IMAGE_TYPES.join(' ')}).`);
    if (statSync(file).size > MAX_BYTES) throw new Error(`${file}: over 20 MB.`);
  }
  mkdirSync(dir, { recursive: true });

  for (const file of files) {
    const ext = extname(file).toLowerCase();
    const stem = basename(file, extname(file)).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'reference';
    let name = `${stem}${ext}`;

    for (let n = 2; existsSync(join(dir, name)) && resolve(join(dir, name)) !== resolve(file); n++) name = `${stem}-${n}${ext}`;
    if (resolve(join(dir, name)) !== resolve(file)) copyFileSync(file, join(dir, name));

    const path = relative(resolve(root), join(dir, name)).split('\\').join('/');

    if (!current.references.includes(path) && !added.includes(path)) added.push(path);
  }

  return save(root, { ...current, references: [...current.references, ...added] });
}

/** One line for the session context, or null. */
export function artLine(art) {
  if (art === null) return null;

  const parts = [art.style ?? 'no style yet', `${art.references.length} reference(s)${art.references.length > 0 ? ` in ${REFERENCES_DIR}/` : ''}`];
  const inspiration = art.inspiration ?? [];

  if (inspiration.length > 0) parts.push(`${inspiration.length} inspiration`);

  if (art.notes) parts.push(art.notes.length > 80 ? `${art.notes.slice(0, 77)}...` : art.notes);

  return `Art: ${parts.join(' · ')}`;
}
