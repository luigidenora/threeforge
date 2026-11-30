import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configDir } from './paths.mjs';

export const LEVELS = ['guided', 'fluent', 'expert'];

const DEFAULTS = { level: null, lang: null };

function file() {
  return join(configDir(), 'profile.json');
}

/** The user's profile across projects. `level` is null until the user has answered once. */
export function readUserProfile() {
  try {
    return { ...DEFAULTS, ...JSON.parse(readFileSync(file(), 'utf8')) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function writeUserProfile(patch) {
  const next = { ...readUserProfile(), ...patch };

  if (next.level !== null && !LEVELS.includes(next.level)) {
    throw new Error(`"level" must be one of ${LEVELS.join(', ')}.`);
  }

  if (!existsSync(configDir())) mkdirSync(configDir(), { recursive: true });
  writeFileSync(file(), `${JSON.stringify(next, null, 2)}\n`);

  return next;
}
