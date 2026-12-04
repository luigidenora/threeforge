import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SKILL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CATALOG_DIR = join(SKILL_DIR, 'catalog');
export const TEMPLATES_DIR = join(SKILL_DIR, 'templates');
export const LAB_DIR = join(SKILL_DIR, 'lab');
export const BLUEPRINT_FILE = 'forge.json';
export const STATE_DIR = '.forge';

let catalogCache = null;

export function loadCatalog() {
  catalogCache ??= JSON.parse(readFileSync(join(CATALOG_DIR, 'decisions.json'), 'utf8'));

  return catalogCache;
}

/** The version in SKILL.md's frontmatter: the skill folder alone is a complete install, on any harness. */
export function pluginVersion() {
  try {
    return /^version:\s*([^\s]+)\s*$/m.exec(readFileSync(join(SKILL_DIR, 'SKILL.md'), 'utf8'))?.[1] ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/** Walks up from `start` to the nearest directory holding forge.json, or null. */
export function findProjectRoot(start = process.cwd()) {
  let dir = resolve(start);

  for (;;) {
    if (existsSync(join(dir, BLUEPRINT_FILE))) return dir;

    const parent = dirname(dir);

    if (parent === dir) return null;
    dir = parent;
  }
}

export function configDir() {
  return process.env.THREE_EZ_FORGE_CONFIG_DIR ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'three.ez', 'forge');
}

export function cacheDir() {
  return process.env.THREE_EZ_FORGE_CACHE_DIR ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'three.ez', 'forge');
}
