import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOOLS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_DIR = resolve(TOOLS_DIR, '..', '..');

export function expandHome(path) {
  return path.startsWith('~/') ? join(homedir(), path.slice(2)) : path;
}

/** tools/evals/config.json, with THREE_EZ_EVALS_HISTORY overriding the history folder (tests use it). */
export function loadConfig() {
  const config = JSON.parse(readFileSync(join(TOOLS_DIR, 'config.json'), 'utf8'));

  config.historyDir = expandHome(process.env.THREE_EZ_EVALS_HISTORY ?? config.historyDir);

  return config;
}
