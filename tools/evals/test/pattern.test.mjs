// The testing pattern of AGENTS.md: oracle checks, milestones, decision cases, the validity gate, the efficiency track.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readCase } from '../lib/cases.mjs';
import { grade, scoreOf } from '../lib/graders.mjs';
import { comparisonMarkdown, trendMarkdown } from '../lib/report.mjs';
import { efficiency, hasUsableBaseline, usable, validity } from '../lib/stats.mjs';

const run = {
  lastMessage: 'Done.',
  trace: 'Bash {"command":"forge context"}\nBash {"command":"forge bake"}\nBash {"command":"npm run dev"}',
  files: ['public/models/crate.glb'],
  tools: [{ name: 'shell', alias: 'Bash', input: '{"command":"forge context"}' }, { name: 'shell', alias: 'Bash', input: '{"command":"forge bake"}' }]
};

test('command checks are oracles on the outcome: exit 0 passes, without an executor they do not count', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'eval-check-'));
  const exec = async (script) => {
    const r = spawnSync('sh', ['-c', script], { cwd: dir, encoding: 'utf8' });

    return { status: r.status, output: r.stdout + r.stderr };
  };

  writeFileSync(join(dir, 'ok.txt'), 'COMPACTION_OK\n');
  assert.equal((await grade({ name: 'a', type: 'command', body: 'grep -qx COMPACTION_OK ok.txt' }, run, { exec })).passed, true);
  assert.equal((await grade({ name: 'b', type: 'command', body: 'test -f missing.glb' }, run, { exec })).passed, false);
  assert.equal((await grade({ name: 'c', type: 'command', body: 'true' }, run)).counted, false);
});

test('milestones give partial credit for the longest in-order prefix', async () => {
  const all = await grade({ name: 'm', type: 'milestones', body: 'forge context\nforge bake\nnpm run dev' }, run);
  const order = await grade({ name: 'm', type: 'milestones', body: 'forge bake\nforge context\nnpm run dev' }, run);

  assert.equal(all.score, 1);
  assert.equal(all.passed, true);
  assert.equal(order.score, 1 / 3, 'stops at the first milestone out of order');
  assert.equal(scoreOf([{ ...order, weight: 2 }, { name: 'x', passed: true, weight: 1 }]), (2 / 3 + 1) / 3);
});

test('first_action reads the first move of a decision case', async () => {
  assert.equal((await grade({ name: 'f', type: 'regex', target: 'first_action', body: 'forge context' }, run)).passed, true);
  assert.equal((await grade({ name: 'g', type: 'regex', target: 'first_action', body: 'forge bake' }, run)).passed, false);
});

test('a case reads graders/ and checks/, its kind, runs and fixture', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eval-case-'));

  mkdirSync(join(dir, 'graders'));
  mkdirSync(join(dir, 'checks'));
  mkdirSync(join(dir, 'fixture', 'work'), { recursive: true });
  writeFileSync(join(dir, 'prompt.md'), '---\nkind: decision\nruns: 8\nmax_turns: 3\n---\n\nShow me a preview.\n');
  writeFileSync(join(dir, 'graders', 'a.md'), '---\ntype: regex\n---\n\nbake\n');
  writeFileSync(join(dir, 'checks', 'b.md'), '---\ntype: command\nweight: 2\n---\n\ntest -f x\n');

  const c = readCase(dir, 'x');

  assert.equal(c.kind, 'decision');
  assert.equal(c.runs, 8);
  assert.equal(c.fixture, join(dir, 'fixture'));
  assert.deepEqual(c.graders.map((g) => [g.name, g.type, g.weight]), [['a', 'regex', 1], ['check:b', 'command', 2]]);
});

const record = (runs, extra = {}) => ({ runner: 'opencode', model: 'm', cli: 'c', plugin: 'forge', commit: 'abc1234567', cases: { x: { hash: 'h', runs } }, ...extra });
const ok = (score, tokens = 1000, steps = 4) => ({ score, valid: true, usage: { tokens, steps } });
const broken = { score: null, valid: false, error: 'opencode exited 1: Free usage limit reached' };

test('the validity gate rejects a session where too many runs errored, and says why', () => {
  const bad = validity(record([ok(1), broken, broken, broken]));
  const good = validity(record([ok(1), ok(0.5), ok(1), ok(1), broken]));

  assert.equal(bad.ok, false);
  assert.equal(bad.invalid, 3);
  assert.match(Object.keys(bad.reasons)[0], /Free usage limit/);
  assert.equal(good.ok, true, 'one quota stop in five runs is still evidence');
  assert.equal(validity(record([])).ok, false, 'no runs is no evidence');
  assert.match(comparisonMarkdown(null, record([ok(1), broken, broken])), /Not valid evidence/);
});

test('the efficiency track compares tokens and steps per case, paired', () => {
  const a = record([ok(1, 2000, 10), ok(1, 2000, 10)]);
  const b = record([ok(1, 1000, 5), ok(1, 1000, 5)], { commit: 'def1234567' });
  const e = efficiency(a, b);

  assert.equal(e.cases, 1);
  assert.equal(e.tokens, 0.5);
  assert.equal(e.steps, 0.5);
  assert.match(comparisonMarkdown(a, b), /Tokens per run -50%/);
});

test('the gate applies on read: a mostly-errored record is neither a reference, a baseline, nor a trend point', () => {
  const good = record([ok(1), ok(1)], { commit: 'aaa1234567' });
  const bad = record([ok(1), broken, broken], { commit: 'bbb1234567', baseline: { x: { hash: 'h', runs: [broken, broken, ok(1)] } } });

  assert.deepEqual(usable([good, bad]).map((r) => r.commit), ['aaa1234567']);
  assert.equal(hasUsableBaseline([good, bad]), false, 'a near-empty baseline must not switch the ablation off');
  assert.equal(hasUsableBaseline([{ ...good, baseline: { x: { hash: 'h', runs: [ok(0.5), ok(0.5)] } } }]), true);
  assert.doesNotMatch(trendMarkdown([good, bad]), /bbb1234567/);
  assert.match(trendMarkdown([good, bad]), /1 record\(s\) left out by the validity gate/);
});
