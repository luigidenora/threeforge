import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * One record per (runner, commit, CLI, model) holding every run of every case, in a shape both runners write:
 *   { format, runner, plugin, commit, pluginVersion, cli, model, judgeModel, startedAt, costUsd, sessions,
 *     cases: { name: { hash, runs: [{ score, valid, error }] } }, baseline?: { same shape as cases } }
 */
export const FORMAT = 'three.ez-eval/1';

/**
 * Content hash of an eval case (prompt, graders, checks, fixture): a changed case is never compared with its old
 * self. examples/ is left out: it only tests the graders and never reaches the model.
 */
export function caseHash(caseDir, { skip = ['examples'] } = {}) {
  const hash = createHash('sha256');
  const files = [];
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);

      if (prefix === '' && skip.includes(entry)) continue;
      if (statSync(full).isDirectory()) walk(full, `${prefix}${entry}/`);
      else files.push([`${prefix}${entry}`, full]);
    }
  };

  walk(caseDir, '');
  for (const [rel, full] of files) hash.update(`${rel}\n`).update(readFileSync(full)).update('\n');

  return hash.digest('hex').slice(0, 16);
}

/** Case directories of a suite: every folder holding prompt.md or case.yaml. */
export function listCases(evalDir) {
  const cases = {};

  if (!existsSync(evalDir)) return cases;

  for (const entry of readdirSync(evalDir).sort()) {
    const dir = join(evalDir, entry);

    if (entry === 'results' || !statSync(dir).isDirectory()) continue;
    if (existsSync(join(dir, 'prompt.md')) || existsSync(join(dir, 'case.yaml'))) cases[entry] = dir;
  }

  return cases;
}

function num(...values) {
  for (const v of values) if (typeof v === 'number' && Number.isFinite(v)) return v;

  return null;
}

/** Score of one run: the runner's own score, else the weighted share of graders passed; 0 when a gate grader failed. */
function runScore(run, gates = []) {
  const graders = (run.graders ?? []).filter((g) => g.counted !== false && g.scored !== false && g.display_only !== true && g.displayOnly !== true);

  if (graders.some((g) => gates.includes(String(g.name ?? '').replace(/\.md$/, '')) && g.passed !== true)) return 0;
  if (graders.length > 0) {
    let total = 0;
    let passed = 0;

    for (const g of graders) {
      const weight = num(g.weight) ?? 1;

      total += weight;
      if (g.passed === true) passed += weight;
    }

    if (total > 0) return passed / total;
  }

  return num(run.score);
}

function normalizeRun(run, gates = []) {
  const error = run.error ?? null;
  const skipped = run.skippedPaidGraders === true || run.skipped_paid_graders === true;

  // An errored run, or one whose paid graders were skipped at the cost ceiling, says nothing about the harness.
  return { score: runScore(run, gates), valid: error === null && !skipped, error: error ?? (skipped ? 'paid graders skipped (cost ceiling)' : null), costUsd: num(run.cost_usd, run.costUsd) ?? 0 };
}

/**
 * Reads `claude plugin eval --json` output (aggregate-result.json) tolerantly: cases[] with arms.with[] and
 * arms.without[] (schemaVersion 1), or the older runs[] and runs_without[]. `hashes` maps case name → caseHash.
 */
export function fromClaudeEval(aggregate, { hashes = {}, gates = {}, meta = {} } = {}) {
  const record = { format: FORMAT, runner: 'claude-plugin-eval', ...meta, cli: meta.cli ?? aggregate.claudeVersion ?? aggregate.claude_version ?? null, startedAt: meta.startedAt ?? aggregate.startedAt ?? aggregate.started_at ?? null, costUsd: num(aggregate.cost_usd, aggregate.costUsd) ?? 0, sessions: 1, partial: aggregate.partial === true ? aggregate.partialReason ?? aggregate.partial_reason ?? 'partial' : null, cases: {} };
  let baseline = null;

  for (const report of aggregate.cases ?? []) {
    const name = report.name ?? report.case ?? report.id;

    if (typeof name !== 'string') continue;

    const withPlugin = report.arms?.with ?? report.runs ?? [];
    const without = report.arms?.without ?? report.runs_without ?? [];

    record.cases[name] = { hash: hashes[name] ?? null, runs: withPlugin.map((run) => normalizeRun(run, gates[name])) };

    if (Array.isArray(without) && without.length > 0) {
      baseline ??= {};
      baseline[name] = { hash: hashes[name] ?? null, runs: without.map((run) => normalizeRun(run, gates[name])) };
    }
  }

  if (baseline !== null) record.baseline = baseline;

  return record;
}
