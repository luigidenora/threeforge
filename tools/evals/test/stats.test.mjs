import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromClaudeEval } from '../lib/normalize.mjs';
import { accumulate, compare, lift, rng, summarize } from '../lib/stats.mjs';

/** A synthetic record: `p[case]` is the chance each of `graders` graders passes; scores are shares passed. */
function record(p, { runs = 5, graders = 4, seed = 7, invalid = 0 } = {}) {
  const random = rng(seed);
  const cases = {};

  for (const [name, chance] of Object.entries(p)) {
    const list = [];

    for (let r = 0; r < runs; r++) {
      let passed = 0;

      for (let g = 0; g < graders; g++) if (random() < chance) passed++;
      list.push({ score: passed / graders, valid: true, error: null });
    }

    for (let r = 0; r < invalid; r++) list.push({ score: 0, valid: false, error: 'rate limited' });
    cases[name] = { hash: `h-${name}`, runs: list };
  }

  return { cases };
}

const CASES = { a: 0.6, b: 0.5, c: 0.8, d: 0.4, e: 0.7, f: 0.55, g: 0.65, h: 0.45 };
const shifted = (delta) => Object.fromEntries(Object.entries(CASES).map(([k, v]) => [k, Math.min(1, Math.max(0, v + delta))]));

test('identical data gives a zero delta and no verdict', () => {
  const a = record(CASES);
  const r = compare(a, a);

  assert.equal(r.delta, 0);
  assert.equal(r.verdict, 'no-change');
  assert.ok(r.ci[0] <= 0 && r.ci[1] >= 0);
});

test('two samples of the same harness almost never produce a verdict (false positives stay near 5%)', () => {
  let verdicts = 0;

  for (let seed = 1; seed <= 40; seed++) {
    const r = compare(record(CASES, { seed }), record(CASES, { seed: seed + 1000 }), { iterations: 1500, seed });

    if (r.verdict !== 'no-change') verdicts++;
  }

  assert.ok(verdicts <= 5, `${verdicts} of 40 null comparisons claimed a change`);
});

test('a real improvement and a real regression are detected', () => {
  const base = record(CASES, { runs: 6 });

  assert.equal(compare(base, record(shifted(0.3), { runs: 6, seed: 99 })).verdict, 'improved');
  assert.equal(compare(base, record(shifted(-0.3), { runs: 6, seed: 99 })).verdict, 'regressed');
});

test('more runs shrink the minimum detectable effect', () => {
  const few = compare(record(CASES, { runs: 2 }), record(CASES, { runs: 2, seed: 8 }));
  const many = compare(record(CASES, { runs: 12 }), record(CASES, { runs: 12, seed: 8 }));

  assert.ok(many.mde < few.mde, `mde ${many.mde} should be below ${few.mde}`);
});

test('errored runs never count as failures', () => {
  const a = record(CASES, { runs: 5 });
  const b = record(CASES, { runs: 5, invalid: 5 });

  // b equals a plus five rate-limited runs per case scored 0: without exclusion that would read as a regression.
  b.cases = Object.fromEntries(Object.entries(b.cases).map(([k, c]) => [k, { ...c, runs: [...a.cases[k].runs, ...c.runs.filter((r) => !r.valid)] }]));
  assert.equal(compare(a, b).delta, 0);
  assert.equal(summarize(b).cases.a.invalid, 5);
});

test('a case whose prompt or graders changed is left out of the comparison', () => {
  const a = record(CASES);
  const b = record(CASES);

  b.cases.a = { ...b.cases.a, hash: 'changed' };
  b.cases.z = { hash: 'h-z', runs: [{ score: 1, valid: true }] };

  const r = compare(a, b);

  assert.ok(!r.shared.includes('a') && !r.shared.includes('z'));
  assert.deepEqual(r.skipped.map((s) => s.name).sort(), ['a', 'z']);
});

test('accumulating runs of the same pair keeps every run', () => {
  const merged = accumulate(record({ a: 0.5 }, { runs: 3 }), record({ a: 0.5 }, { runs: 4, seed: 3 }));

  assert.equal(merged.cases.a.runs.length, 7);
  assert.equal(merged.sessions, 2);
});

test('claude plugin eval output is read tolerantly, with the no-plugin arm as baseline', () => {
  const aggregate = {
    schema_version: '1.0',
    claude_version: '2.9.0',
    cost_usd: 1.5,
    cases: [
      {
        name: 'review-floor',
        runs: [
          { cost_usd: 0.4, error: null, graders: [{ name: 'finds', passed: true, weight: 1 }, { name: 'orders', passed: false, weight: 1 }] },
          { cost_usd: 0.4, error: 'rate limited', graders: [] },
          { cost_usd: 0.1, error: null, skippedPaidGraders: true, graders: [{ name: 'finds', passed: false, weight: 1 }] }
        ],
        runs_without: [{ cost_usd: 0.3, error: null, graders: [{ name: 'finds', passed: false, weight: 3 }, { name: 'orders', passed: true, weight: 1 }] }]
      }
    ]
  };
  const r = fromClaudeEval(aggregate, { hashes: { 'review-floor': 'abc' }, meta: { commit: 'deadbeef' } });

  assert.equal(r.cli, '2.9.0');
  assert.deepEqual(r.cases['review-floor'].runs.map((x) => [x.score, x.valid]), [[0.5, true], [null, false], [0, false]]);
  assert.equal(r.baseline['review-floor'].runs[0].score, 0.25);
  assert.equal(lift(r).delta, 0.25);
});

test('claude plugin eval schemaVersion 1: arms.with and arms.without, camelCase, unscored graders left out', () => {
  // Shape of a real aggregate-result.json from claude 2.1.335 (trimmed).
  const aggregate = {
    schemaVersion: 1, claudeVersion: '2.1.335', startedAt: '2026-12-06T13:19:59.690Z', costUsd: 1.61, partial: false,
    cases: [{
      name: 'bake-when',
      arms: {
        with: [
          { score: 0.67, error: null, costUsd: 0.08, skippedPaidGraders: false, graders: [{ name: 'a', passed: false, weight: 1, scored: true }, { name: 'b', passed: true, weight: 1, scored: true }, { name: 'skill-fired', passed: true, weight: 1, withOnly: true, scored: false }] },
          { score: 0, error: "exit 1: You've hit your 5-hour limit · resets 3:20pm (Europe/Rome)", costUsd: 0, graders: [] }
        ],
        without: [{ score: 0.33, error: null, costUsd: 0.05, graders: [{ name: 'a', passed: false, weight: 1, scored: true }, { name: 'b', passed: false, weight: 2, scored: true }] }]
      }
    }]
  };
  const r = fromClaudeEval(aggregate, { hashes: { 'bake-when': 'h' } });

  assert.equal(r.cli, '2.1.335');
  assert.equal(r.startedAt, '2026-12-06T13:19:59.690Z');
  assert.equal(r.cases['bake-when'].runs.length, 2);
  assert.equal(r.cases['bake-when'].runs[0].score, 0.5, 'an unscored indicator grader does not count');
  assert.equal(r.cases['bake-when'].runs[1].valid, false);
  assert.match(r.cases['bake-when'].runs[1].error, /5-hour limit/);
  assert.equal(r.baseline['bake-when'].runs[0].score, 0);
});
