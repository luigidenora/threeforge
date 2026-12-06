// The bubblewrap sandbox of an eval run. The run sees the system read-only, its own run folder and the forge cache
// read-write, and nothing that could tell it how it is graded: the repo checkout, the eval worktrees (their cases
// hold the graders and the good/bad examples), the other runs and the eval history are hidden, as are your agent
// setup, keys and credentials. The skill a run uses is a copy inside its run folder, so it needs none of them.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';

export const MASKED_HOME = ['.claude', '.agents', '.config/three.ez', '.config/opencode', '.local/share/opencode', '.ssh', '.gnupg', '.config/gh', '.aws', '.docker', '.kube', '.password-store'];
const UNSET = ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GITHUB_TOKEN', 'GH_TOKEN'];

/**
 * What a session must not read besides `MASKED_HOME`: the checkout and its worktrees, the eval cache and history, and
 * the folder the checkout lives in when it is inside your home (your other projects: a session sends what it reads
 * to its model provider).
 */
export function hiddenFor({ repoRoot, worktrees = [], evalCache, history, home = homedir() }) {
  const parent = dirname(repoRoot);
  const inHome = relative(home, parent) !== '' && !relative(home, parent).startsWith('..') && !relative(home, parent).startsWith(sep);

  return [repoRoot, ...worktrees, evalCache, history, ...(inHome ? [parent] : [])];
}

/**
 * bwrap arguments. `hidden`: folders the run must not read (each becomes an empty tmpfs, files become /dev/null);
 * `writable`: folders bound read-write after the masks, so a run folder inside a hidden one stays reachable.
 */
export function sandboxArgs({ workDir, env = {}, command, hidden = [], writable = [], home = homedir() }) {
  const bw = ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp'];
  const masks = [...MASKED_HOME.map((p) => join(home, p)), ...hidden].filter((p) => existsSync(p)).map((p) => realpathSync(p));

  for (const target of [...new Set(masks)].sort((a, b) => a.length - b.length)) {
    if (statSync(target).isDirectory()) bw.push('--tmpfs', target);
    else bw.push('--ro-bind', '/dev/null', target);
  }
  for (const path of writable) bw.push('--bind', path, path);
  // The variables of the agent session that started the runner (Claude Code's, keys) are not the run's business.
  for (const name of [...UNSET, ...Object.keys(process.env).filter((n) => /^(CLAUDE|ANTHROPIC|OPENAI|GEMINI)/.test(n))]) bw.push('--unsetenv', name);
  for (const [name, value] of Object.entries(env)) bw.push('--setenv', name, value);
  bw.push('--chdir', workDir, '--die-with-parent', '--new-session', ...command);

  return bw;
}
