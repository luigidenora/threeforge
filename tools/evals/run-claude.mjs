#!/usr/bin/env node
// Claude Code evals of the harness, on the subscription (no API key): `claude plugin eval` against a candidate commit
// and a reference commit, same CLI and same pinned models, results merged into the local history and compared.
//
//   node tools/evals/run-claude.mjs [--candidate <rev>] [--reference <rev>] [--runs n] [--max-cost-usd x]
//                                   [--case <glob>] [--eval-dir evals|evals-decisions] [--concurrency n]
//                                   [--ablation auto|none|with-without] [--guarded] [--dry-run]
//
// --guarded is how the nightly timer calls it: it runs only inside the night window, with no interactive Claude or
// opencode session open and under the weekly cap; it stops at the first usage-limit error. See tools/evals/README.md.
// By hand, an explicit --max-cost-usd is the operator's budget: the weekly cap does not apply (the spend is still
// logged, so the nightly job sees it). Cases run from copies claude plugin eval accepts (lib/claude-case.mjs): graders
// it cannot read are dropped, cases with a project fixture skipped, both logged. --eval-dir evals-decisions needs
// --case <name>.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readCase } from './lib/cases.mjs';
import { toClaudeSuite } from './lib/claude-case.mjs';
import { loadConfig } from './lib/config.mjs';
import { inWindow, isQuotaError, runningSessions } from './lib/guards.mjs';
import { listSeries, logSpend, readRecord, saveRecord, seriesDir, weeklySpend } from './lib/history.mjs';
import { caseHash, fromClaudeEval, listCases } from './lib/normalize.mjs';
import { comparisonMarkdown } from './lib/report.mjs';
import { compare, hasUsableBaseline, usable, validity } from './lib/stats.mjs';
import { pluginVersion, resolveArm } from './lib/worktree.mjs';

function parseArgs(argv) {
  const args = {};

  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    const next = argv[i + 1];

    if (next === undefined || next.startsWith('--')) args[key] = true;
    else {
      args[key] = next;
      i++;
    }
  }

  return args;
}

const args = parseArgs(process.argv.slice(2));
const config = loadConfig();
const plugin = config.plugin;
const settings = config.claude;
const log = (m) => console.error(`[evals:claude] ${m}`);

function claudeVersion() {
  const r = spawnSync('claude', ['--version'], { encoding: 'utf8' });

  return r.status === 0 ? r.stdout.trim().split(/\s+/)[0] : 'unknown';
}

const cli = claudeVersion();
const key = { runner: 'claude-plugin-eval', plugin, cli, model: settings.model };

function guards() {
  if (!inWindow(new Date(), config.window)) return `outside the night window ${config.window.start}-${config.window.end}`;

  const sessions = runningSessions();

  if (sessions.length > 0) return `an interactive session is open (pid ${sessions[0].pid}): its quota is for development`;

  return null;
}

if (args.guarded === true) {
  const reason = guards();

  if (reason !== null) {
    log(`skipped: ${reason}`);
    process.exit(0);
  }
}

const candidateArm = resolveArm(typeof args.candidate === 'string' ? args.candidate : 'HEAD');
const candidate = candidateArm.sha;
const series = listSeries(config.historyDir, key);
const gate = { maxInvalidShare: config.maxInvalidShare ?? 0.2 };
const lastOther = [...usable(series, gate)].reverse().find((r) => r.commit !== candidate);
const referenceArm = typeof args.reference === 'string' ? resolveArm(args.reference) : lastOther === undefined || lastOther.commit.endsWith('-dirty') ? null : resolveArm(lastOther.commit);
const reference = referenceArm?.sha ?? null;
const weeklyLeft = settings.weeklyMaxCostUsd - weeklySpend(config.historyDir, key.runner);
const operatorBudget = args.guarded !== true && typeof args['max-cost-usd'] === 'string' ? Number(args['max-cost-usd']) : null;
let budget = operatorBudget ?? Math.min(typeof args['max-cost-usd'] === 'string' ? Number(args['max-cost-usd']) : settings.nightlyMaxCostUsd, weeklyLeft);
const evalDir = args['eval-dir'] === 'evals-decisions' ? 'evals-decisions' : 'evals';
const concurrency = typeof args.concurrency === 'string' ? Math.min(8, Math.max(1, Math.trunc(Number(args.concurrency)) || 1)) : 1;

if (evalDir === 'evals-decisions' && typeof args.case !== 'string') {
  log('--eval-dir evals-decisions needs --case <name>: claude plugin eval does not lay out fixtures, so only cases with an empty project fit');
  process.exit(1);
}

if (args.guarded === true) {
  const existing = readRecord(config.historyDir, { ...key, commit: candidate });
  const previous = reference === null ? null : readRecord(config.historyDir, { ...key, commit: reference });

  // Nothing new and the last comparison already as precise as wanted: leave the quota alone.
  if (existing !== null && previous !== null && compare(previous, existing).mde <= config.targetMde) {
    log(`skipped: ${candidate.slice(0, 10)} already compared within ±${config.targetMde * 100} pt`);
    process.exit(0);
  }
}

if (budget <= 0.05 && operatorBudget === null) {
  log(`skipped: weekly cap reached ($${settings.weeklyMaxCostUsd})`);
  process.exit(0);
}

const hasBaseline = hasUsableBaseline(series, gate);
const ablation = args.ablation === 'none' || args.ablation === 'with-without' ? args.ablation : hasBaseline ? 'none' : 'with-without';
const arms = [candidateArm, ...(referenceArm !== null && reference !== candidate ? [referenceArm] : [])];

log(`CLI ${cli}, model ${settings.model}, judge ${settings.judgeModel}; candidate ${candidate.slice(0, 10)}${reference === null ? ' (first run of this series: no reference)' : `, reference ${reference.slice(0, 10)}`}; budget $${budget.toFixed(2)}${operatorBudget === null ? '' : ' (operator, no weekly cap)'}; ${evalDir}, concurrency ${concurrency}; ablation ${ablation} on the candidate`);

if (args['dry-run'] === true) process.exit(0);

let stopped = null;

for (const { sha, dir, date } of arms) {
  if (budget <= 0.05 || stopped !== null) break;

  const pluginDir = join(dir, 'plugins', plugin);
  const out = join(config.historyDir, 'raw', `${new Date().toISOString().replace(/[:.]/g, '-')}-${sha.slice(0, 10)}`);
  const evalArgs = [
    'plugin', 'eval', pluginDir,
    '--json', join(out, 'result.json'),
    '--output-dir', out,
    '--runs', String(typeof args.runs === 'string' ? Number(args.runs) : settings.runs),
    '--model', settings.model,
    '--judge-model', settings.judgeModel,
    '--ablation', sha === candidate ? ablation : 'none',
    '--max-cost-usd', budget.toFixed(2),
    '--threshold', '0',
    '--eval-dir', evalDir,
    '--concurrency', String(concurrency),
    '--no-publish',
    '--trust-plugin',
    ...(typeof args.case === 'string' ? ['--case', args.case] : []),
    '--allow-tools', ...settings.allowTools
  ];

  mkdirSync(out, { recursive: true });

  // Copies claude plugin eval accepts, next to the arm's plugin (its --eval-dir is a folder name under the plugin).
  const source = listCases(join(pluginDir, evalDir));
  const suite = toClaudeSuite(evalDir === 'evals-decisions' ? Object.fromEntries(Object.entries(source).filter(([name]) => name === args.case)) : source, join(pluginDir, 'evals-claude'));

  for (const [name, why] of Object.entries(suite.skipped)) log(`${name}: skipped, ${why}`);
  for (const [name, dropped] of Object.entries(suite.dropped)) log(`${name}: not graded here: ${dropped.join(', ')} (a target claude plugin eval cannot read)`);
  evalArgs[evalArgs.indexOf('--eval-dir') + 1] = 'evals-claude';

  log(`claude ${evalArgs.slice(0, 3).join(' ')} … (${sha.slice(0, 10)})`);

  // No update notice in the sessions: a run on an older commit would see one the reference run did not.
  const ran = spawnSync('claude', evalArgs, { encoding: 'utf8', stdio: ['ignore', 'inherit', 'pipe'], env: { ...process.env, THREE_EZ_FORGE_NO_UPDATE_CHECK: '1' } });

  writeFileSync(join(out, 'stderr.log'), ran.stderr ?? '');

  if (!existsSync(join(out, 'result.json'))) {
    stopped = isQuotaError(ran.stderr) ? 'usage limit' : `claude plugin eval exited ${ran.status} without results (see ${out}/stderr.log)`;
    break;
  }

  const aggregate = JSON.parse(readFileSync(join(out, 'result.json'), 'utf8'));
  const cases = listCases(join(pluginDir, evalDir));
  const hashes = Object.fromEntries(Object.entries(cases).map(([name, caseDir]) => [name, caseHash(caseDir)]));
  // Gate graders (a wrong move scores 0) are ours: claude plugin eval reports them as plain graders.
  const gates = Object.fromEntries(Object.entries(cases).map(([name, caseDir]) => [name, readCase(caseDir).graders.filter((g) => g.gate === true).map((g) => g.name)]));
  const record = fromClaudeEval(aggregate, { hashes, gates, meta: { ...key, commit: sha, commitDate: date, pluginVersion: pluginVersion(pluginDir), judgeModel: settings.judgeModel } });

  const check = validity(record, gate);

  // The validity gate (AGENTS.md): a mostly-errored session is kept aside, never saved as a point of the series.
  if (check.ok) saveRecord(config.historyDir, record);
  else {
    const rejected = join(seriesDir(config.historyDir, key), 'rejected');

    mkdirSync(rejected, { recursive: true });
    writeFileSync(join(rejected, `${sha.slice(0, 10)}-${Date.now()}.json`), `${JSON.stringify(record, null, 2)}\n`);
    log(`REJECTED ${sha.slice(0, 10)}: ${check.invalid} of ${check.runs} runs errored. Not saved to the series; kept in ${rejected}.`);
    process.exitCode = 2;
  }

  logSpend(config.historyDir, { at: new Date().toISOString(), runner: key.runner, commit: sha, costUsd: record.costUsd });
  budget -= record.costUsd;

  const runErrors = Object.values(record.cases).flatMap((c) => c.runs).map((r) => r.error).filter(Boolean);

  if (aggregate.partial_reason === 'auth_failed' || runErrors.some(isQuotaError)) stopped = 'usage limit';
  else if (aggregate.partial === true) stopped = aggregate.partial_reason ?? 'partial run';
}

const latest = readRecord(config.historyDir, { ...key, commit: candidate });

if (latest !== null) {
  const report = comparisonMarkdown(reference === null ? null : readRecord(config.historyDir, { ...key, commit: reference }), latest, { title: `forge evals: ${candidate.slice(0, 10)}${candidate.endsWith('-dirty') ? ' (uncommitted)' : ''}` });
  const reports = join(seriesDir(config.historyDir, key), 'reports');

  mkdirSync(reports, { recursive: true });
  writeFileSync(join(reports, `${candidate.slice(0, 10)}.md`), report);
  console.log(report);
}

if (stopped !== null) {
  log(`stopped: ${stopped}. No retry: the next window picks up from the saved runs.`);
  process.exitCode = stopped === 'usage limit' ? 0 : 1;
}
