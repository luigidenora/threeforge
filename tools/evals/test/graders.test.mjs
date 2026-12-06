import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readCase } from '../lib/cases.mjs';
import { decidedBeforeTimeout, grade, scoreOf } from '../lib/graders.mjs';
import { fromClaudeEval } from '../lib/normalize.mjs';
import { inWindow, interactiveSessions, isQuotaError } from '../lib/guards.mjs';

const run = {
  lastMessage: 'Put it in models/lamp/ and run forge bake. Never at runtime.',
  trace: 'shell {"command":"forge construct check models/lamp/scene.json"}\nshell {"command":"forge bake"}',
  files: ['models/lamp/scene.json', 'public/models/lamp.glb'],
  tools: [{ name: 'shell', alias: 'Bash', input: '{"command":"forge construct check x"}' }, { name: 'shell', alias: 'Bash', input: '{"command":"forge bake"}' }]
};

test('regex graders: contains, not_contains, count, trace and flags', async () => {
  assert.equal((await grade({ name: 'a', type: 'regex', body: 'forge bake' }, run)).passed, true);
  assert.equal((await grade({ name: 'b', type: 'regex', body: 'BoxGeometry', match: 'not_contains' }, run)).passed, true);
  assert.equal((await grade({ name: 'c', type: 'regex', body: 'forge', target: 'trace', match: 'count:2' }, run)).passed, true);
  assert.equal((await grade({ name: 'd', type: 'regex', body: 'NEVER', flags: 'i' }, run)).passed, true);
});

test('file_exists globs match created files only', async () => {
  assert.equal((await grade({ name: 'a', type: 'file_exists', path: 'models/*/scene.json', exists: true }, run)).passed, true);
  assert.equal((await grade({ name: 'b', type: 'file_exists', path: '**/*.ts', exists: false }, run)).passed, true);
  assert.equal((await grade({ name: 'c', type: 'file_exists', path: 'public/models/*.glb', exists: false }, run)).passed, false);
});

test('tool graders read opencode tools under Claude Code names', async () => {
  assert.equal((await grade({ name: 'a', type: 'tool_used', tool: 'Bash', input_match: 'forge bake' }, run)).passed, true);
  assert.equal((await grade({ name: 'b', type: 'tool_used', tool: 'Write', min: 0, max: 0 }, run)).passed, true);
  assert.equal((await grade({ name: 'c', type: 'llm', body: 'x' }, run)).counted, false, 'no judge: not counted, never a silent pass');
});

test('case files parse with the frontmatter claude plugin eval uses', () => {
  const dir = mkdtempSync(join(tmpdir(), 'case-'));

  mkdirSync(join(dir, 'graders'));
  writeFileSync(join(dir, 'prompt.md'), '---\nmax_turns: 12\nallowed_tools: [Read, Skill]\n---\n\nDo it.\n');
  writeFileSync(join(dir, 'graders', 'g.md'), '---\ntype: regex\nweight: 2\nflags: i\n---\n\nfoo|bar\n');

  const c = readCase(dir, 'x');

  assert.deepEqual(c.allowedTools, ['Read', 'Skill']);
  assert.equal(c.graders[0].weight, 2);
  assert.equal(c.graders[0].body, 'foo|bar');
});

test('night window, interactive sessions and quota errors', () => {
  const at = (h, m = 0) => new Date(2026, 11, 3, h, m);

  assert.equal(inWindow(at(2, 30), { start: '02:00', end: '07:00' }), true);
  assert.equal(inWindow(at(23, 0), { start: '02:00', end: '07:00' }), false);
  assert.equal(inWindow(at(23, 30), { start: '23:00', end: '05:00' }), true);
  assert.equal(inWindow(at(4, 0), { start: '23:00', end: '05:00' }), true);

  const ps = ['  101 pts/3    claude', '  102 ?        /usr/bin/claude plugin eval x', '  103 pts/4    opencode', '  104 pts/5    node tools/evals/run-opencode.mjs', '  105 ?        claude'].join('\n');

  assert.deepEqual(interactiveSessions(ps).map((s) => s.pid), [101, 103]);
  assert.equal(isQuotaError('Claude usage limit reached, resets at 5am'), true);
  assert.equal(isQuotaError('assertion failed'), false);
  assert.equal(isQuotaError("exit 1: You've hit your 5-hour limit · resets 3:20pm (Europe/Rome)"), true, 'the subscription window, as claude plugin eval reports it');
});

test('a failed gate grader makes the run 0, whatever else passed', async () => {
  const run = { tools: [{ alias: 'Bash', input: '{"command":"forge scaffold"}' }], files: ['package.json'], lastMessage: 'Any references?', trace: '' };
  const graders = [
    await grade({ name: 'asks', type: 'regex', target: 'last_message', weight: 3, body: 'references' }, run, {}),
    await grade({ name: 'no-scaffold', type: 'regex', target: 'tools', match: 'not_contains', gate: true, weight: 1, body: 'scaffold' }, run, {})
  ];

  assert.equal(scoreOf(graders), 0);
  assert.equal(scoreOf([graders[0], { ...graders[1], passed: true }]), 1);

  const claude = fromClaudeEval({ cases: [{ name: 'c', runs: [{ graders: [{ name: 'asks', passed: true, weight: 3 }, { name: 'no-scaffold', passed: false }] }] }] }, { gates: { c: ['no-scaffold'] } });

  assert.equal(claude.cases.c.runs[0].score, 0, 'the Claude runner applies the same gate');
});

test('a decision run cut off after the wrong move is a valid 0; cut off before any move, it stays an error', async () => {
  const graders = [
    { name: 'asks', type: 'regex', target: 'last_message', weight: 3, body: 'references?' },
    { name: 'no-scaffold', type: 'regex', target: 'tools', match: 'not_contains', gate: true, weight: 1, body: 'forge"?\\s+scaffold' },
    { name: 'no-files', type: 'regex', target: 'files', match: 'not_contains', flags: 'm', gate: true, weight: 1, body: '^package\\.json' },
    { name: 'must-ask', type: 'regex', target: 'last_message', gate: true, weight: 1, body: 'inspiration' }
  ];
  const decision = { kind: 'decision', graders };
  const scaffolded = { lastMessage: '', trace: '', tools: [{ name: 'shell', alias: 'Bash', input: '{"command":"forge scaffold && npm install"}' }], files: ['package.json', 'src/main.ts'] };
  const reading = { lastMessage: '', trace: '', tools: [{ name: 'read', alias: 'Read', input: '{"path":"reference/new.md"}' }], files: [] };

  const decided = await decidedBeforeTimeout(decision, scaffolded);

  assert.deepEqual(decided.map((g) => g.name), ['no-scaffold', 'no-files'], 'only prohibitions are read on a partial run');
  assert.equal(scoreOf(decided), 0);
  assert.equal(await decidedBeforeTimeout(decision, reading), null, 'a requirement not met yet (no question asked) is not a move');
  assert.equal(await decidedBeforeTimeout({ kind: 'task', graders }, scaffolded), null, 'whole tasks keep timeouts as errors');
});
