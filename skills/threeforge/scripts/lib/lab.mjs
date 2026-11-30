import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { ensureStateDir } from './blueprint.mjs';
import { labInfo } from './context.mjs';
import { cacheDir, CATALOG_DIR, LAB_DIR, pluginVersion, SKILL_DIR } from './paths.mjs';

const COPY = ['index.html', 'vite.config.mjs', 'package.json', 'package-lock.json', 'src', 'public'];
const DEFAULT_PORT = 5317;

function lockHash() {
  return createHash('sha256').update(readFileSync(join(LAB_DIR, 'package-lock.json'))).digest('hex').slice(0, 12);
}

/**
 * Copies the lab next to its dependencies in the user cache and installs them once per lockfile.
 * The plugin directory is replaced on update, so node_modules never lives there.
 */
export function ensureLabInstalled({ log = () => {} } = {}) {
  const target = join(cacheDir(), `lab-${pluginVersion()}`);
  const marker = join(target, 'node_modules', '.threeforge-lock');
  const hash = lockHash();

  mkdirSync(target, { recursive: true });

  for (const entry of COPY) {
    const from = join(LAB_DIR, entry);

    if (!existsSync(from)) continue;
    rmSync(join(target, entry), { recursive: true, force: true });
    cpSync(from, join(target, entry), { recursive: true });
  }

  const installed = existsSync(marker) && readFileSync(marker, 'utf8').trim() === hash;

  if (!installed) {
    log('Installing lab dependencies (first run only)...');

    const result = spawnSync('npm', ['ci', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: target, stdio: 'inherit' });

    if (result.status !== 0) throw new Error(`npm ci failed in ${target} (exit ${result.status}).`);
    writeFileSync(marker, `${hash}\n`);
  }

  return target;
}

async function portFree(port) {
  return new Promise((done) => {
    const server = createServer();

    server.once('error', () => done(false));
    server.listen(port, '127.0.0.1', () => server.close(() => done(true)));
  });
}

async function freePort(start) {
  for (let port = start; port < start + 50; port++) if (await portFree(port)) return port;

  throw new Error(`No free port between ${start} and ${start + 49}.`);
}

async function responds(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1000) });

    return res.ok;
  } catch {
    return false;
  }
}

async function waitFor(url, ms) {
  const until = Date.now() + ms;

  while (Date.now() < until) {
    if (await responds(url)) return true;
    await new Promise((r) => setTimeout(r, 250));
  }

  return false;
}

function alive(pid) {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

function withQuery(url, lab) {
  return lab === null || lab === undefined ? url : `${url}?lab=${encodeURIComponent(lab)}`;
}

function openBrowser(url) {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];

  spawn(command, args, { detached: true, stdio: 'ignore' }).unref();
}

/** Starts the lab detached (or reuses the running one) and returns its URL. */
export async function startLab({ project, lab = null, open = false, port = null, log = () => {} }) {
  const root = resolve(project);
  const running = labInfo(root);

  if (running !== null && alive(running.pid) && await responds(running.url)) {
    const url = withQuery(running.url, lab);

    if (open) openBrowser(url);

    return { url, reused: true, pid: running.pid };
  }

  const target = ensureLabInstalled({ log });
  const chosen = port ?? await freePort(DEFAULT_PORT);
  const state = ensureStateDir(root);
  const out = openSync(join(state, 'lab.log'), 'w');
  const vite = join(target, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(process.execPath, [vite, '--port', String(chosen), '--strictPort', '--host', '127.0.0.1'], {
    cwd: target,
    detached: true,
    stdio: ['ignore', out, out],
    env: { ...process.env, THREEFORGE_PROJECT: root, THREEFORGE_CATALOG_DIR: CATALOG_DIR, THREEFORGE_SCRIPTS_DIR: join(SKILL_DIR, 'scripts') }
  });

  child.unref();

  const base = `http://127.0.0.1:${chosen}/`;

  if (!await waitFor(base, 30000)) {
    killGroup(child.pid);
    throw new Error(`The lab did not answer on ${base} within 30 s and was stopped. Log: ${join(state, 'lab.log')}`);
  }

  writeFileSync(join(state, 'lab.json'), `${JSON.stringify({ pid: child.pid, port: chosen, url: base }, null, 2)}\n`);

  const url = withQuery(base, lab);

  if (open) openBrowser(url);

  return { url, reused: false, pid: child.pid };
}

function killGroup(pid) {
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
}

/**
 * Stops the lab recorded in .threeforge/lab.json. The pid is only signalled while the lab still answers
 * on its URL: after a crash or a reboot the pid may belong to an unrelated process.
 */
export async function stopLab(project) {
  const root = resolve(project);
  const running = labInfo(root);

  if (running === null) return false;

  const isLab = alive(running.pid) && await responds(running.url);

  if (isLab) killGroup(running.pid);
  rmSync(join(root, '.threeforge', 'lab.json'), { force: true });

  return isLab;
}

export function parsePort(value) {
  if (value === null || value === undefined) return null;

  const port = Number(value);

  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`"--port" must be an integer between 1024 and 65535, got "${value}".`);

  return port;
}
