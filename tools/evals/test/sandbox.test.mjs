import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hiddenFor, sandboxArgs } from '../lib/sandbox.mjs';

const root = realpathSync(mkdtempSync(join(process.env.THREE_EZ_FORGE_TEST_TMP ?? tmpdir(), 'evals-sandbox-')));
const evals = join(root, 'evals');
const run = join(evals, 'run-1');
const home = join(root, 'home');

mkdirSync(join(run, 'work'), { recursive: true });
mkdirSync(join(evals, 'worktree', 'case', 'graders'), { recursive: true });
mkdirSync(join(home, '.ssh'), { recursive: true });
writeFileSync(join(evals, 'worktree', 'case', 'graders', 'g.md'), 'the answer key\n');
writeFileSync(join(home, '.ssh', 'id'), 'a key\n');

test('a hidden folder is masked before the run folder inside it is bound back', () => {
  const args = sandboxArgs({ workDir: join(run, 'work'), command: ['true'], hidden: [evals], writable: [run], home });
  const mask = args.findIndex((a, i) => a === '--tmpfs' && args[i + 1] === evals);
  const bind = args.findIndex((a, i) => a === '--bind' && args[i + 1] === run);

  assert.ok(mask > 0 && bind > mask, args.join(' '));
  assert.ok(args.some((a, i) => a === '--tmpfs' && args[i + 1] === join(home, '.ssh')), 'keys are masked');
});

const bwrap = spawnSync('bwrap', ['--ro-bind', '/', '/', 'true']).status === 0;

test('inside the sandbox the graders and keys cannot be read, the run folder can be written', { skip: !bwrap && 'bwrap cannot run here' }, () => {
  const script = `cat ${join(evals, 'worktree', 'case', 'graders', 'g.md')} ${join(home, '.ssh', 'id')} 2>&1; ls ${evals}; echo done > ${join(run, 'out.txt')}`;
  const r = spawnSync('bwrap', sandboxArgs({ workDir: join(run, 'work'), command: ['sh', '-c', script], hidden: [evals], writable: [run], home }), { encoding: 'utf8' });

  assert.doesNotMatch(r.stdout, /the answer key|a key/);
  assert.match(r.stdout, /No such file/);
  assert.equal(readFileSync(join(run, 'out.txt'), 'utf8'), 'done\n');
});

test('your other projects are hidden when the checkout lives in your home, never your whole home', () => {
  const base = { worktrees: [], evalCache: '/e', history: '/h' };

  assert.ok(hiddenFor({ ...base, repoRoot: '/home/u/Projects/ai-plugins', home: '/home/u' }).includes('/home/u/Projects'));
  assert.ok(!hiddenFor({ ...base, repoRoot: '/home/u/ai-plugins', home: '/home/u' }).includes('/home/u'), 'a checkout right in home does not hide home');
  assert.deepEqual(hiddenFor({ ...base, repoRoot: '/srv/ai-plugins', home: '/home/u' }), ['/srv/ai-plugins', '/e', '/h']);
});
