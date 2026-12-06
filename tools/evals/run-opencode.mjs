#!/usr/bin/env node
// Free evals of the harness with opencode and a free model: the same cases and graders as `claude plugin eval`,
// each run in a bubblewrap sandbox with a fresh HOME that sees only the forge skill (your skills, keys and agent
// configs are masked). A separate series: never pooled with the Claude results, because there are no hooks, no
// plugin agents and a different model. Prompts go to opencode's free model providers.
//
//   node tools/evals/run-opencode.mjs [--candidate <rev>] [--reference <rev>] [--runs n] [--case <name>]
//                                     [--ablation auto|none|with-without] [--release] [--guarded] [--dry-run]
//
// Read AGENTS.md (Testing) first: decision cases, oracle checks, the validity gate and the efficiency track.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { readCase } from './lib/cases.mjs';
import { loadConfig } from './lib/config.mjs';
import { decidedBeforeTimeout, grade, scoreOf, TOOL_ALIASES } from './lib/graders.mjs';
import { inWindow, isQuotaError } from './lib/guards.mjs';
import { listSeries, readRecord, saveRecord, seriesDir } from './lib/history.mjs';
import { caseHash, FORMAT, listCases } from './lib/normalize.mjs';
import { comparisonMarkdown } from './lib/report.mjs';
import { hasUsableBaseline, usable, validity } from './lib/stats.mjs';
import { hiddenFor, sandboxArgs } from './lib/sandbox.mjs';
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
const settings = config.opencode;
const plugin = config.plugin;
const HOME = homedir();
const log = (m) => console.error(`[evals:opencode] ${m}`);

if (args.guarded === true && !inWindow(new Date(), config.window)) {
  log(`skipped: outside the night window ${config.window.start}-${config.window.end}`);
  process.exit(0);
}

if (spawnSync('bwrap', ['--version']).status !== 0) {
  log('bubblewrap (bwrap) is required: every run is sandboxed. Install it and retry.');
  process.exit(1);
}

const opencodeVersion = spawnSync('opencode', ['--version'], { encoding: 'utf8' }).stdout.trim() || 'unknown';
const key = { runner: 'opencode', plugin, cli: opencodeVersion.replace(/^opencode\s+/i, 'opencode '), model: settings.model };
const cacheRoot = join(process.env.XDG_CACHE_HOME ?? join(HOME, '.cache'), 'three.ez', 'evals', 'opencode');
const forgeCache = join(process.env.XDG_CACHE_HOME ?? join(HOME, '.cache'), 'three.ez', 'forge');
// What a session must not read: the checkout and every worktree of this repo (the eval worktrees hold the graders
// and the good/bad examples), the other runs, the eval history and your other projects. Your agent setup and keys are
// masked as well.
const repoRoot = join(import.meta.dirname, '..', '..');
const worktrees = (spawnSync('git', ['-C', repoRoot, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }).stdout ?? '')
  .split('\n')
  .filter((line) => line.startsWith('worktree '))
  .map((line) => line.slice('worktree '.length));
const HIDDEN = hiddenFor({ repoRoot, worktrees, evalCache: join(process.env.XDG_CACHE_HOME ?? join(HOME, '.cache'), 'three.ez', 'evals'), history: config.historyDir, home: HOME });

/** A session (the agent or the judge) sees only its run folder and the forge cache; an oracle check is our own code. */
function sandboxed(runRoot, workDir, env, command, { session = true } = {}) {
  mkdirSync(forgeCache, { recursive: true });

  return sandboxArgs({ workDir, env: { ...env, THREE_EZ_FORGE_CACHE_DIR: forgeCache }, command, hidden: session ? HIDDEN : [], writable: [runRoot, forgeCache], home: HOME });
}

function parseEvents(stdout) {
  const tools = [];
  const trace = [];
  let texts = [];
  let error = null;
  const usage = { tokens: 0, cacheRead: 0, steps: 0, tools: 0 };

  for (const line of stdout.split('\n')) {
    if (line.trim() === '') continue;

    let event;

    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }

    const part = event.part ?? {};

    if (event.type === 'step_finish') {
      const t = part.tokens ?? {};

      usage.steps++;
      usage.tokens += (t.input ?? 0) + (t.output ?? 0) + (t.reasoning ?? 0);
      usage.cacheRead += t.cache?.read ?? 0;
    }

    if (event.type === 'tool_use' && typeof part.tool === 'string') {
      usage.tools++;
      const input = JSON.stringify(part.state?.input ?? {});

      tools.push({ name: part.tool, alias: TOOL_ALIASES[part.tool] ?? part.tool, input });
      trace.push(`${TOOL_ALIASES[part.tool] ?? part.tool} ${input}`);
      if (typeof part.state?.output === 'string') trace.push(part.state.output.slice(0, 4000));
      texts = [];
    } else if (event.type === 'text' && typeof part.text === 'string') {
      texts.push(part.text);
      trace.push(part.text);
    } else if (event.type === 'error' || part.reason === 'error') {
      error = JSON.stringify(event.error ?? part.error ?? event).slice(0, 500);
    }
  }

  return { tools, trace: trace.join('\n'), lastMessage: texts.join('\n'), error, usage };
}

function createdFiles(workDir) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);

      if (relative(workDir, full) === '.claude') continue;
      if (entry.isDirectory()) walk(full);
      else files.push(relative(workDir, full));
    }
  };

  walk(workDir);

  return files.sort();
}

function judgeWith(runRoot) {
  return async (criteria, output) => {
    const work = join(runRoot, 'judge');

    mkdirSync(work, { recursive: true });

    const prompt = `You grade an AI agent's output against one criterion.\n\nCriterion:\n${criteria}\n\nAgent output:\n${output.slice(0, 20000)}\n\nRespond with exactly one word: PASS or FAIL.`;
    const r = spawnSync('bwrap', sandboxed(runRoot, work, { HOME: join(runRoot, 'judge-home') }, ['opencode', 'run', '--standalone', '-m', settings.judgeModel, '--format', 'json', prompt]), { encoding: 'utf8', timeout: 180000 });
    const text = parseEvents(r.stdout ?? '').lastMessage.trim().toUpperCase();

    return { ok: /^(PASS|FAIL)\b/.test(text), passed: text.startsWith('PASS'), text: text.slice(0, 80) || 'no verdict' };
  };
}

async function runCase(theCase, skillDir, arm, index, sha) {
  const runRoot = join(cacheRoot, sha.slice(0, 12), theCase.name, `${arm}-${index}`);
  const workDir = join(runRoot, 'work');
  const home = join(runRoot, 'home');

  rmSync(runRoot, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  mkdirSync(home, { recursive: true });

  // No update notice: a run on an older commit would see one the reference run did not, and the pair would differ.
  const env = { HOME: home, THREE_EZ_FORGE_CONFIG_DIR: join(home, '.config', 'three.ez', 'forge'), THREE_EZ_FORGE_NO_UPDATE_CHECK: '1' };

  // A decision case starts from a frozen state: fixture/work is the project, fixture/home the user's config.
  if (theCase.fixture !== null) {
    const work = join(theCase.fixture, 'work');
    const userHome = join(theCase.fixture, 'home');

    if (existsSync(work) || existsSync(userHome)) {
      if (existsSync(work)) cpSync(work, workDir, { recursive: true });
      if (existsSync(userHome)) cpSync(userHome, home, { recursive: true });
    } else cpSync(theCase.fixture, workDir, { recursive: true });
  }

  // Less variance where the CLI allows it: a fixed temperature for opencode's default agent.
  if (typeof settings.temperature === 'number') {
    mkdirSync(join(home, '.config', 'opencode'), { recursive: true });
    writeFileSync(join(home, '.config', 'opencode', 'opencode.json'), `${JSON.stringify({ $schema: 'https://opencode.ai/config.json', agent: { build: { temperature: settings.temperature } } }, null, 2)}\n`);
  }

  if (arm === 'plugin') {
    // A copy inside the run folder: the session cannot reach the worktree it came from, nor the cases next to it.
    const skillCopy = join(runRoot, 'skill');

    cpSync(skillDir, skillCopy, { recursive: true, dereference: true, filter: (src) => basename(src) !== 'node_modules' });
    mkdirSync(join(workDir, '.claude', 'skills'), { recursive: true });
    symlinkSync(skillCopy, join(workDir, '.claude', 'skills', 'forge'));
    env.CLAUDE_SKILL_DIR = skillCopy;
  }

  const timeout = (theCase.timeoutSeconds ?? settings.timeoutSeconds) * 1000;
  const started = Date.now();
  const r = spawnSync('bwrap', sandboxed(runRoot, workDir, env, ['opencode', 'run', '--standalone', '--auto', '-m', settings.model, '--format', 'json', theCase.prompt]), { encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 });
  const events = parseEvents(r.stdout ?? '');
  const files = createdFiles(workDir);
  const timedOut = r.error?.code === 'ETIMEDOUT';
  let failure = timedOut ? 'timeout' : r.status !== 0 ? `opencode exited ${r.status}: ${((r.stderr ?? '').trim() || events.error || (r.stdout ?? '')).slice(-300)}` : events.error;
  const run = { lastMessage: events.lastMessage, trace: events.trace, files, tools: events.tools };
  const graders = [];

  writeFileSync(join(runRoot, 'events.jsonl'), r.stdout ?? '');

  if (failure === null || failure === undefined) {
    const judge = judgeWith(runRoot);
    // Oracle checks run in the same sandbox, on what the session left; $FORGE is the CLI under test.
    const exec = async (script, { timeoutSeconds }) => {
      const c = spawnSync('bwrap', sandboxed(runRoot, workDir, { ...env, FORGE: join(skillDir, 'scripts', 'forge') }, ['sh', '-c', script], { session: false }), { encoding: 'utf8', timeout: timeoutSeconds * 1000 });

      return { status: c.error?.code === 'ETIMEDOUT' ? 'timeout' : c.status, output: `${c.stdout ?? ''}${c.stderr ?? ''}` };
    };

    for (const g of theCase.graders) graders.push(await grade(g, run, { judge, exec }));
  } else if (timedOut) {
    // Cut off after the wrong move (it scaffolded instead of asking, say): a valid 0, not an error.
    const decided = await decidedBeforeTimeout(theCase, run);

    if (decided !== null) {
      graders.push(...decided);
      failure = null;
    }
  }

  const score = scoreOf(graders);

  return { score, valid: (failure === null || failure === undefined) && score !== null, error: failure ?? null, ...(timedOut ? { timedOut: true } : {}), seconds: Math.round((Date.now() - started) / 1000), usage: events.usage, graders: graders.map(({ name, passed, score: part, counted: c }) => ({ name, passed, ...(typeof part === 'number' ? { score: part } : {}), counted: c !== false })) };
}

const candidateArm = resolveArm(typeof args.candidate === 'string' ? args.candidate : 'HEAD');
const candidate = candidateArm.sha;
const series = listSeries(config.historyDir, key);
const gate = { maxInvalidShare: config.maxInvalidShare ?? 0.2 };
const lastOther = [...usable(series, gate)].reverse().find((r) => r.commit !== candidate && !r.commit.endsWith('-dirty'));
const referenceArm = typeof args.reference === 'string' ? resolveArm(args.reference) : lastOther === undefined ? null : resolveArm(lastOther.commit);
const reference = referenceArm?.sha ?? null;
const ablation = args.ablation === 'none' || args.ablation === 'with-without' ? args.ablation : hasUsableBaseline(series, gate) ? 'none' : 'with-without';
const runs = typeof args.runs === 'string' ? Number(args.runs) : settings.runs;

log(`${key.cli}, model ${settings.model}; candidate ${candidate.slice(0, 10)}${reference === null ? '' : `, reference ${reference.slice(0, 10)}`}; ${runs} run(s) per case; ablation ${ablation}`);

if (args['dry-run'] === true) process.exit(0);

let quota = false;
let invalidSessions = 0;

for (const { sha, dir, date } of [candidateArm, ...(referenceArm !== null && reference !== candidate ? [referenceArm] : [])]) {
  if (quota) break;

  const pluginDir = join(dir, 'plugins', plugin);
  const skillDir = join(pluginDir, 'skills', plugin);
  // evals/: shared with `claude plugin eval`. evals-decisions/: decision cases with fixtures, this runner only.
  // evals-release/: long end-to-end demos for the release gate (QA_BEFORE_RELEASES.md), with --release or --case.
  const caseDirs = { ...listCases(join(pluginDir, 'evals')), ...listCases(join(pluginDir, 'evals-decisions')) };

  if (args.release === true || typeof args.case === 'string') Object.assign(caseDirs, listCases(join(pluginDir, 'evals-release')));
  const record = { format: FORMAT, ...key, commit: sha, commitDate: date, pluginVersion: pluginVersion(pluginDir), judgeModel: settings.judgeModel, startedAt: new Date().toISOString(), costUsd: 0, sessions: 1, cases: {} };
  const arms = sha === candidate && ablation === 'with-without' ? ['plugin', 'baseline'] : ['plugin'];

  for (const [name, caseDir] of Object.entries(caseDirs)) {
    if (typeof args.case === 'string' && name !== args.case) continue;

    const theCase = readCase(caseDir, name);


    const hash = caseHash(caseDir);

    for (const arm of arms) {
      const results = [];

      const caseRuns = typeof args.runs === 'string' ? runs : theCase.runs ?? runs;

      for (let i = 0; i < caseRuns && !quota; i++) {
        const result = await runCase(theCase, skillDir, arm, i, sha);

        log(`${sha.slice(0, 8)} ${name} ${arm} #${i + 1}: ${result.valid ? `score ${result.score.toFixed(2)}` : `invalid (${result.error})`} in ${result.seconds}s`);
        results.push(result);
        if (!result.valid && isQuotaError(result.error)) quota = true;
      }

      if (arm === 'plugin') record.cases[name] = { hash, runs: results };
      else (record.baseline ??= {})[name] = { hash, runs: results };
    }
  }

  // The validity gate: a session where too many runs errored measured the setup, not the harness.
  const check = validity(record, gate);

  if (!check.ok) {
    const rejected = join(seriesDir(config.historyDir, key), 'rejected');

    mkdirSync(rejected, { recursive: true });
    writeFileSync(join(rejected, `${sha.slice(0, 10)}-${Date.now()}.json`), `${JSON.stringify(record, null, 2)}\n`);
    log(`REJECTED ${sha.slice(0, 10)}: ${check.invalid} of ${check.runs} runs errored (${Object.entries(check.reasons).map(([why, n]) => `${n}× ${why}`).join('; ')}). Not saved to the series; kept in ${rejected}.`);
    invalidSessions++;
    continue;
  }

  saveRecord(config.historyDir, record);
}

const latest = readRecord(config.historyDir, { ...key, commit: candidate });

if (latest !== null) {
  const report = comparisonMarkdown(reference === null ? null : readRecord(config.historyDir, { ...key, commit: reference }), latest, { title: `forge evals (opencode, free): ${candidate.slice(0, 10)}${candidate.endsWith('-dirty') ? ' (uncommitted)' : ''}` });
  const reports = join(seriesDir(config.historyDir, key), 'reports');

  mkdirSync(reports, { recursive: true });
  writeFileSync(join(reports, `${candidate.slice(0, 10)}.md`), report);
  console.log(report);
}

if (quota) log('stopped at a rate limit of the free provider; the saved runs count, the next window continues.');
if (invalidSessions > 0) process.exitCode = 2;
