import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { emptyFixture, toClaudeCase, toClaudeSuite } from '../lib/claude-case.mjs';

function makeCase(root, { work = ['README.md'], home = false } = {}) {
  const dir = join(root, 'case');

  mkdirSync(join(dir, 'graders'), { recursive: true });
  mkdirSync(join(dir, 'fixture', 'work'), { recursive: true });
  for (const f of work) writeFileSync(join(dir, 'fixture', 'work', f), 'x\n');
  if (home) mkdirSync(join(dir, 'fixture', 'home'), { recursive: true });
  writeFileSync(join(dir, 'prompt.md'), '---\nkind: decision\nruns: 6\n---\n\nAsk me.\n');
  writeFileSync(join(dir, 'graders', 'asks.md'), '---\ntype: regex\ntarget: last_message\nweight: 3\n---\n\nreferences?\n');
  writeFileSync(join(dir, 'graders', 'no-scaffold.md'), '---\ntype: regex\ntarget: tools\nmatch: not_contains\ngate: true\n---\n\nscaffold\n');
  writeFileSync(join(dir, 'graders', 'no-files.md'), '---\ntype: regex\ntarget: files\nmatch: not_contains\ngate: true\n---\n\n^package\\.json\n');

  return dir;
}

test('a decision case is copied in the form claude plugin eval accepts, the gates applied later by name', () => {
  const root = mkdtempSync(join(tmpdir(), 'claude-case-'));
  const out = join(root, 'out');
  const dropped = toClaudeCase(makeCase(root), out);

  assert.deepEqual(dropped, ['no-scaffold'], 'claude plugin eval reads a regex on last_message, trace or files, not tools');
  assert.equal(readFileSync(join(out, 'prompt.md'), 'utf8'), '---\nruns: 6\n---\n\nAsk me.\n');
  assert.deepEqual(readdirSync(join(out, 'graders')).sort(), ['asks.md', 'no-files.md']);
  assert.doesNotMatch(readFileSync(join(out, 'graders', 'no-files.md'), 'utf8'), /gate/);
  assert.match(readFileSync(join(out, 'graders', 'no-files.md'), 'utf8'), /target: files\nmatch: not_contains\n/);
});

test('only a case that starts from an empty project runs under claude plugin eval', () => {
  assert.equal(emptyFixture(makeCase(mkdtempSync(join(tmpdir(), 'claude-case-')))), true);
  assert.equal(emptyFixture(makeCase(mkdtempSync(join(tmpdir(), 'claude-case-')), { work: ['README.md', 'forge.json'] })), false);
  assert.equal(emptyFixture(makeCase(mkdtempSync(join(tmpdir(), 'claude-case-')), { home: true })), false, 'a stored level would be missing');
  assert.throws(() => toClaudeCase(makeCase(mkdtempSync(join(tmpdir(), 'claude-case-')), { work: ['forge.json'] }), join(tmpdir(), 'never')), /not an empty project/);
});

test('a suite converts the cases that start empty and says why it skipped the others', () => {
  const root = mkdtempSync(join(tmpdir(), 'claude-suite-'));
  const empty = makeCase(join(root, 'a'));
  const project = makeCase(join(root, 'b'), { work: ['forge.json'] });
  const out = join(root, 'out');
  const result = toClaudeSuite({ empty, project }, out);

  assert.deepEqual(result.converted, ['empty']);
  assert.deepEqual(Object.keys(result.skipped), ['project']);
  assert.deepEqual(result.dropped, { empty: ['no-scaffold'] });
  assert.deepEqual(readdirSync(out), ['empty']);
});
