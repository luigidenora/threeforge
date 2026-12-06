import { spawnSync } from 'node:child_process';

/**
 * Nothing in Claude Code reports how much of the subscription is left, so the nightly run uses proxies for
 * "quota nobody would use": a night window, no interactive session open, a weekly cap from the local ledger, and a
 * stop at the first usage-limit error.
 */
function minutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);

  return h * 60 + m;
}

/** Whether `now` falls in [start, end), a window that may cross midnight. */
export function inWindow(now, { start, end }) {
  const t = now.getHours() * 60 + now.getMinutes();
  const s = minutes(start);
  const e = minutes(end);

  return s <= e ? t >= s && t < e : t >= s || t < e;
}

/** Interactive claude/opencode sessions (they own a terminal) in `ps -eo pid=,tty=,args=` output. */
export function interactiveSessions(psOutput, ownPids = []) {
  const sessions = [];

  for (const line of psOutput.split('\n')) {
    const m = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(line);

    if (m === null) continue;

    const [, pid, tty, args] = m;

    if (tty === '?' || ownPids.includes(Number(pid))) continue;
    if (!/(^|\/)(claude|opencode)(\s|$)/.test(args.split(' ')[0]) && !/\/(claude|opencode)(\s|$)/.test(args)) continue;
    if (/\bplugin eval\b|\bopencode run\b|tools\/evals\//.test(args)) continue;
    sessions.push({ pid: Number(pid), tty, args: args.slice(0, 120) });
  }

  return sessions;
}

export function runningSessions() {
  const ps = spawnSync('ps', ['-eo', 'pid=,tty=,args='], { encoding: 'utf8' });

  return ps.status === 0 ? interactiveSessions(ps.stdout, [process.pid, process.ppid]) : [];
}

/** A run error that means "out of quota": stop, never retry in a loop. */
export function isQuotaError(text) {
  return /usage limit|hit your [\w-]* ?limit|rate.?limit|\b429\b|quota|overloaded|credit balance|limit reached|auth(entication)? failed/i.test(String(text ?? ''));
}
