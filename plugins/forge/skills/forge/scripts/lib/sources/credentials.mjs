import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configDir } from '../paths.mjs';

/**
 * API keys of model sources, stored for this user only (~/.config/three.ez/forge/credentials.json, mode 600).
 * An environment variable of the same name always wins. Keys never go into a project, a log or a tool result.
 */
function path() {
  return join(configDir(), 'credentials.json');
}

function read() {
  try {
    return JSON.parse(readFileSync(path(), 'utf8'));
  } catch {
    return {};
  }
}

export function getSecret(name) {
  const env = process.env[name];

  if (env !== undefined && env !== '') return env;

  return read()[name] ?? null;
}

export function hasSecret(name) {
  return getSecret(name) !== null;
}

export function setSecret(name, value) {
  const all = read();

  if (value === null) delete all[name];
  else all[name] = value;
  mkdirSync(configDir(), { recursive: true });
  writeFileSync(path(), `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path(), 0o600);
}

/** Copies stored keys into this process's environment, where source modules read them; set variables are left as they are. */
export function loadSecrets() {
  if (!existsSync(path())) return;

  for (const [name, value] of Object.entries(read())) if (process.env[name] === undefined || process.env[name] === '') process.env[name] = value;
}
