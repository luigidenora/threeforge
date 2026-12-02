import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { ensureStateDir } from './blueprint.mjs';

const DEFAULTS = { dirty: [], remindedFor: null, bakeRemindedFor: null };

export function readState(root) {
  try {
    return { ...DEFAULTS, ...JSON.parse(readFileSync(join(root, '.forge', 'state.json'), 'utf8')) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function writeState(root, state) {
  const dir = ensureStateDir(root);

  writeFileSync(join(dir, 'state.json'), `${JSON.stringify(state, null, 2)}\n`);
}

export function markDirty(root, relPath) {
  const state = readState(root);

  if (!state.dirty.includes(relPath)) state.dirty.push(relPath);
  writeState(root, state);

  return state;
}

/**
 * Clears the files waiting for review, all of them or only `paths`. Paths may be absolute or relative to
 * `cwd`; they are compared root-relative, as the hook stores them. The Stop reminder is reset only when
 * something was cleared, so a mistyped path does not re-trigger a review request.
 */
export function markReviewed(root, paths = null, cwd = process.cwd()) {
  const state = readState(root);
  const before = state.dirty.length;

  if (paths === null) {
    state.dirty = [];
  } else {
    const wanted = new Set(paths.map((p) => relative(root, resolve(cwd, p))));

    state.dirty = state.dirty.filter((p) => !wanted.has(p));
  }

  const cleared = before - state.dirty.length;

  if (cleared > 0) state.remindedFor = null;
  writeState(root, state);

  return { ...state, cleared };
}
