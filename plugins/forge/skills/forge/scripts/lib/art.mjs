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

/** The project's art direction, or null when none was given yet. */
export function readArt(root) {
  return root === null ? null : (readBlueprint(root)?.art ?? null);
}

function save(root, art) {
  const blueprint = readBlueprint(root);

  if (blueprint === null) throw new Error('No forge.json here: run forge init first.');

  return writeBlueprint(root, { ...blueprint, art }).art;
}

const EMPTY = { style: null, references: [], inspiration: [], notes: null };

/** Sets the style and/or notes (empty clears them) and adds inspiration entries (links or names), never twice. */
export function setArt(root, { style, notes, inspiration = [] } = {}) {
  const current = { ...EMPTY, ...(readArt(root) ?? {}) };

  if (style !== undefined && style !== null && !STYLES.includes(style)) throw new Error(`"style" must be one of ${STYLES.join(', ')}.`);

  const added = inspiration.map((entry) => String(entry).trim()).filter((entry) => entry !== '' && !current.inspiration.includes(entry));

  return save(root, {
    ...current,
    ...(style === undefined ? {} : { style }),
    ...(notes === undefined ? {} : { notes: notes === '' ? null : notes }),
    inspiration: [...current.inspiration, ...new Set(added)]
  });
}

/** Copies reference images into art/references/ (names made safe, never overwriting another file) and lists them. */
export function addReferences(root, files) {
  const current = { ...EMPTY, ...(readArt(root) ?? {}) };
  const dir = join(resolve(root), REFERENCES_DIR);
  const added = [];

  mkdirSync(dir, { recursive: true });

  for (const file of files) {
    const ext = extname(file).toLowerCase();

    if (!existsSync(file)) throw new Error(`${file}: not found.`);
    if (!IMAGE_TYPES.includes(ext)) throw new Error(`${file}: a reference is an image or a PDF (${IMAGE_TYPES.join(' ')}).`);
    if (statSync(file).size > MAX_BYTES) throw new Error(`${file}: over 20 MB.`);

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
