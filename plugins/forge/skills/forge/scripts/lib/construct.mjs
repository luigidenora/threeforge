import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cacheDir } from './paths.mjs';

/**
 * Construct (github.com/rtmandreyev/construct, Apache-2.0): the agent describes a thing as a checked scene and
 * Construct exports it as a glTF with named parts at real size. forge pins one release and verifies the commit,
 * so the same scene always exports the same bytes.
 */
export const CONSTRUCT = {
  version: '1.3.2',
  tag: 'v1.3.2',
  commit: '2b91464cd48312706eef5d5c5e82e5f87fd6f28a',
  repo: 'https://github.com/rtmandreyev/construct'
};

/** What a bake depends on from Construct. An override (a checkout you develop against) is its own identity. */
export function constructIdentity() {
  const override = process.env.THREE_EZ_FORGE_CONSTRUCT;

  return override === undefined || override === '' ? `${CONSTRUCT.version}+${CONSTRUCT.commit.slice(0, 12)}` : `override:${resolve(override)}`;
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', ...options });
}

/** A Python 3.10+ interpreter, or null. Construct needs nothing else. */
export function findPython() {
  for (const candidate of [process.env.THREE_EZ_FORGE_PYTHON, 'python3', 'python'].filter(Boolean)) {
    const probe = run(candidate, ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])']);

    if (probe.status !== 0) continue;

    const [major, minor] = probe.stdout.trim().split('.').map(Number);

    if (major > 3 || (major === 3 && minor >= 10)) return { command: candidate, version: probe.stdout.trim() };
  }

  return null;
}

/** The packaged skill folder (SKILL.md, references, runtime/cli.py) of an override, or null when it is not one. */
function overrideSkill(dir) {
  const root = resolve(dir);

  if (existsSync(join(root, 'runtime', 'cli.py'))) return { skillDir: root, cli: join(root, 'runtime', 'cli.py') };
  if (existsSync(join(root, 'construct_hologram', 'cli.py'))) return { skillDir: join(root, 'construct_hologram', 'skill'), cli: join(root, 'construct_hologram', 'cli.py') };

  throw new Error(`THREE_EZ_FORGE_CONSTRUCT=${dir} is neither a packaged Construct skill (runtime/cli.py) nor a Construct checkout (construct_hologram/cli.py).`);
}

function cachedSkill() {
  const dir = join(cacheDir(), `construct-${CONSTRUCT.version}`);

  return { dir, skillDir: join(dir, 'skill'), cli: join(dir, 'skill', 'runtime', 'cli.py'), marker: join(dir, 'skill', '.forge-construct') };
}

/** Where Construct is, without installing anything: for context and doctor. */
export function constructStatus() {
  const override = process.env.THREE_EZ_FORGE_CONSTRUCT;

  if (override !== undefined && override !== '') {
    try {
      return { installed: true, override: true, ...overrideSkill(override) };
    } catch (error) {
      return { installed: false, override: true, error: error.message };
    }
  }

  const cached = cachedSkill();
  const installed = existsSync(cached.cli) && existsSync(cached.marker) && readFileSync(cached.marker, 'utf8').trim() === CONSTRUCT.commit;

  return { installed, override: false, skillDir: cached.skillDir, cli: cached.cli };
}

/**
 * Makes the pinned Construct available: a sparse clone of the release tag (about 5 MB, needs git and the network
 * once), its commit verified, packaged with Construct's own package.py into the forge cache. Nothing is installed
 * system-wide and Construct itself never downloads anything.
 */
export function ensureConstruct({ log = () => {} } = {}) {
  const python = findPython();

  if (python === null) throw new Error('Construct needs Python 3.10 or newer (python3 not found). forge does not install it: use a library model or generate one (forge model), or point THREE_EZ_FORGE_PYTHON at a Python the user installed.');

  const status = constructStatus();

  if (status.override) {
    if (!status.installed) throw new Error(status.error);

    return { python, ...status };
  }

  if (status.installed) return { python, ...status };

  const cached = cachedSkill();
  const work = `${cached.dir}.tmp-${process.pid}`;

  if (run('git', ['--version']).status !== 0) throw new Error('Fetching Construct needs git. Install git, or point THREE_EZ_FORGE_CONSTRUCT at a Construct checkout.');

  log(`Fetching Construct ${CONSTRUCT.tag} (first use only)...`);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });

  try {
    const src = join(work, 'src');
    const steps = [
      ['git', ['clone', '--quiet', '--depth', '1', '--branch', CONSTRUCT.tag, '--filter=blob:none', '--sparse', '-c', 'advice.detachedHead=false', CONSTRUCT.repo, src]],
      ['git', ['-C', src, 'sparse-checkout', 'set', 'construct_hologram', 'hosts/claude-code']]
    ];

    for (const [command, args] of steps) {
      const result = run(command, args);

      if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${(result.stderr || result.stdout).trim()}`);
    }

    const head = run('git', ['-C', src, 'rev-parse', 'HEAD']).stdout.trim();

    if (head !== CONSTRUCT.commit) throw new Error(`Construct ${CONSTRUCT.tag} resolved to ${head}, expected ${CONSTRUCT.commit}. The tag moved: refusing to use it.`);

    const packaged = run(python.command, [join(src, 'construct_hologram', 'package.py'), '--out', join(work, 'dist'), '--host', 'claude-code']);

    if (packaged.status !== 0) throw new Error(`Construct package.py failed: ${(packaged.stderr || packaged.stdout).trim()}`);

    rmSync(cached.dir, { recursive: true, force: true });
    mkdirSync(cached.dir, { recursive: true });
    renameSync(join(work, 'dist', 'claude-code', 'construct', 'skills', 'construct'), cached.skillDir);
    writeFileSync(cached.marker, `${CONSTRUCT.commit}\n`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  return { python, ...constructStatus() };
}

/** Runs the pinned Construct command line with `args`; output is captured unless `inherit`. */
export function runConstruct(args, { cwd = process.cwd(), inherit = false, log } = {}) {
  const construct = ensureConstruct({ log });

  return spawnSync(construct.python.command, [construct.cli, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: inherit ? 'inherit' : 'pipe',
    env: constructEnv()
  });
}

/** Construct reads no keys: a minimal environment keeps provider keys out of it. */
function constructEnv() {
  const env = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', LANG: process.env.LANG ?? 'C.UTF-8' };
  const chrome = process.env.HOLOGRAM_CHROME ?? process.env.CHROMIUM_PATH;

  if (chrome !== undefined && chrome !== '') env.HOLOGRAM_CHROME = chrome;

  return env;
}
