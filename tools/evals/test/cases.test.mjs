// Every eval case is itself tested, deterministically: its graders must pass a known-good run and fail a known-bad
// one (examples/good.json, examples/bad.json) before any model time is spent on it. Command checks need a real
// session and do not count here.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readCase } from '../lib/cases.mjs';
import { REPO_DIR } from '../lib/config.mjs';
import { grade, scoreOf } from '../lib/graders.mjs';
import { caseHash, listCases } from '../lib/normalize.mjs';

const SUITES = ['evals', 'evals-decisions', 'evals-release'];
const plugins = readdirSync(join(REPO_DIR, 'plugins'));
const cases = [];

for (const plugin of plugins) {
  for (const suite of SUITES) {
    for (const [name, dir] of Object.entries(listCases(join(REPO_DIR, 'plugins', plugin, suite)))) cases.push({ suite, name, dir });
  }
}

/** An example as the runner would record it: shell commands become Bash tool calls, all of it in the trace. */
function exampleRun(file) {
  const e = JSON.parse(readFileSync(file, 'utf8'));
  const tools = [
    ...(e.commands ?? []).map((command) => ({ name: 'shell', alias: 'Bash', input: JSON.stringify({ command }) })),
    ...(e.tools ?? []).map((t) => ({ name: t.alias.toLowerCase(), alias: t.alias, input: JSON.stringify(t.input ?? {}) }))
  ];

  return { tools, files: e.files ?? [], lastMessage: e.message ?? '', trace: [...tools.map((t) => `${t.alias} ${t.input}`), e.message ?? ''].join('\n') };
}

async function score(theCase, run) {
  const graders = [];

  for (const g of theCase.graders) graders.push(await grade(g, run));

  return { score: scoreOf(graders), failed: graders.filter((g) => g.counted !== false && !g.passed).map((g) => g.name) };
}

test('every case has graders, and every decision case has a fixture and examples', () => {
  assert.ok(cases.length > 0);

  for (const { suite, name, dir } of cases) {
    const c = readCase(dir, name);

    assert.ok(c.graders.length > 0, `${suite}/${name} has no graders`);
    if (suite === 'evals-decisions') {
      assert.equal(c.kind, 'decision', `${name}: kind: decision`);
      assert.ok(c.fixture !== null, `${name} needs a fixture/`);
      assert.ok(existsSync(join(dir, 'examples', 'good.json')) && existsSync(join(dir, 'examples', 'bad.json')), `${name} needs examples/good.json and bad.json`);
    }
  }
});

for (const { suite, name, dir } of cases.filter((c) => existsSync(join(c.dir, 'examples')))) {
  test(`${suite}/${name}: the graders pass the good example and fail the bad one`, async () => {
    const theCase = readCase(dir, name);
    const good = await score(theCase, exampleRun(join(dir, 'examples', 'good.json')));
    const bad = await score(theCase, exampleRun(join(dir, 'examples', 'bad.json')));

    assert.equal(good.score, 1, `good example failed: ${good.failed.join(', ')}`);
    assert.ok(bad.score < 0.5, `bad example scored ${bad.score} (failed only: ${bad.failed.join(', ')})`);
  });
}

test('examples do not change a case hash: they never reach the model', () => {
  const withExamples = cases.find((c) => existsSync(join(c.dir, 'examples')));

  assert.ok(withExamples);
  assert.notEqual(caseHash(withExamples.dir), caseHash(withExamples.dir, { skip: [] }), 'examples/ is left out by default');
});
