#!/usr/bin/env node
// The nightly eval job: first the free opencode series, then the Claude series on what is left of the night's
// quota. Each runner applies its own guards (window, open sessions, weekly cap, usage-limit stop).
//
//   node tools/evals/nightly.mjs            run now, guarded (what the timer does)
//   node tools/evals/nightly.mjs install    write the systemd user timer (not enabled: see README)
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, REPO_DIR, TOOLS_DIR } from './lib/config.mjs';

const config = loadConfig();
const branch = config.branch ?? 'main';

if (process.argv[2] === 'install') {
  const units = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'systemd', 'user');
  const path = [join(homedir(), '.local/share/mise/shims'), join(homedir(), '.local/bin'), '/usr/local/bin', '/usr/bin'].join(':');

  mkdirSync(units, { recursive: true });
  writeFileSync(join(units, 'three-ez-evals.service'), `[Unit]
Description=three.ez harness evals (opencode free models, then Claude on leftover night quota)

[Service]
Type=oneshot
Environment=PATH=${path}
WorkingDirectory=${REPO_DIR}
ExecStart=${process.execPath} ${join(TOOLS_DIR, 'nightly.mjs')}
Nice=10
`);
  writeFileSync(join(units, 'three-ez-evals.timer'), `[Unit]
Description=three.ez harness evals, nightly inside the eval window

[Timer]
OnCalendar=*-*-* ${config.window.start}:00
RandomizedDelaySec=1800
# Never catch up after a reboot: a missed night must not run in the daytime.
Persistent=false

[Install]
WantedBy=timers.target
`);
  console.log(`Wrote ${units}/three-ez-evals.{service,timer}. Not enabled. To enable:\n  systemctl --user daemon-reload && systemctl --user enable --now three-ez-evals.timer\nTo stop:\n  systemctl --user disable --now three-ez-evals.timer`);
  process.exit(0);
}

const logFile = join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'), 'three-ez-evals.log');

mkdirSync(join(logFile, '..'), { recursive: true });

function step(script) {
  const started = new Date().toISOString();
  const r = spawnSync(process.execPath, [join(TOOLS_DIR, script), '--guarded', '--candidate', branch], { cwd: REPO_DIR, encoding: 'utf8' });

  appendFileSync(logFile, `\n== ${started} ${script} (exit ${r.status})\n${r.stderr}${r.stdout}`);

  return r.status;
}

const free = step('run-opencode.mjs');
const paid = step('run-claude.mjs');

process.exitCode = free === 0 && paid === 0 ? 0 : 1;
