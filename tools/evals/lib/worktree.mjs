import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { REPO_DIR } from './config.mjs';

export function git(args, cwd = REPO_DIR) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });

  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim()}`);

  return r.stdout.trim();
}

export function resolveCommit(rev) {
  return git(['rev-parse', '--verify', `${rev}^{commit}`]);
}

export function commitDate(sha) {
  return git(['show', '-s', '--format=%cI', sha]);
}

/** A detached checkout of `sha` outside the repository, reused across nights. */
export function checkout(sha) {
  const dir = join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'three.ez', 'evals', 'worktrees', sha);

  if (!existsSync(join(dir, '.git'))) {
    spawnSync('git', ['worktree', 'prune'], { cwd: REPO_DIR });
    git(['worktree', 'add', '--detach', '--force', dir, sha]);
  }

  return dir;
}

export function pluginVersion(pluginDir) {
  try {
    return JSON.parse(readFileSync(join(pluginDir, '.claude-plugin', 'plugin.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

/**
 * What to evaluate: a commit (checked out detached outside the repository) or `working`, the current working tree
 * with its uncommitted changes, recorded as `<HEAD>-dirty` so it never mixes with a real commit's runs.
 */
export function resolveArm(rev) {
  if (rev === 'working') {
    const head = resolveCommit('HEAD');

    return { sha: `${head}-dirty`, dir: REPO_DIR, date: new Date().toISOString() };
  }

  const sha = resolveCommit(rev);

  return { sha, dir: checkout(sha), date: commitDate(sha) };
}
