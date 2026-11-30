import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs');
const sandbox = mkdtempSync(join(process.env.THREEFORGE_TEST_TMP ?? tmpdir(), 'threeforge-review-'));
const env = { ...process.env, THREEFORGE_CONFIG_DIR: join(sandbox, 'config'), THREEFORGE_CACHE_DIR: join(sandbox, 'cache') };
const run = (args, opts = {}) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: opts.cwd ?? sandbox, env, input: opts.input, encoding: 'utf8' });

  return { code: r.status, out: r.stdout, err: r.stderr };
};
const project = (name) => {
  const dir = join(sandbox, name);

  mkdirSync(dir, { recursive: true });

  return dir;
};
const blueprint = (dir) => JSON.parse(readFileSync(join(dir, 'threeforge.json'), 'utf8'));

test('a refused scaffold leaves threeforge.json untouched', () => {
  const dir = project('refused');

  run(['init', '--dir', dir, '--set', 'copies=5000']);
  writeFileSync(join(dir, 'notes.txt'), 'x');

  const before = readFileSync(join(dir, 'threeforge.json'), 'utf8');

  assert.notEqual(run(['scaffold', '--dir', dir]).code, 0);
  assert.equal(readFileSync(join(dir, 'threeforge.json'), 'utf8'), before);
  assert.deepEqual(blueprint(dir).decisions, {});
});

test('deselecting a module removes its unedited files and reports edited ones', () => {
  const dir = project('deselect');

  run(['init', '--dir', dir, '--answers', '{"copies":20000,"needs":["stacking"]}']);
  run(['scaffold', '--dir', dir]);
  assert.ok(existsSync(join(dir, 'src/physics/simulation.ts')));
  writeFileSync(join(dir, 'tests/unit/physics.test.ts'), '// edited\n');
  run(['decide', 'physics', 'none', '--dir', dir, '--note', 'dropped']);

  const r = run(['scaffold', '--dir', dir, '--only-new']);

  assert.equal(r.code, 0, r.err);
  assert.ok(!existsSync(join(dir, 'src/physics/simulation.ts')), 'unedited module file removed');
  assert.ok(!existsSync(join(dir, 'src/systems/physics.ts')));
  assert.ok(existsSync(join(dir, 'tests/unit/physics.test.ts')), 'edited orphan kept');
  assert.match(r.out, /edited by you, so kept: tests\/unit\/physics\.test\.ts/);
  assert.doesNotMatch(readFileSync(join(dir, 'src/config.ts'), 'utf8'), /physics/, 'pristine hub updated in place');
  assert.doesNotMatch(readFileSync(join(dir, 'src/systems/index.ts'), 'utf8'), /PhysicsSystem/);
  assert.ok(!existsSync(join(dir, '.threeforge/proposed/src/config.ts')));
});

test('a README written before scaffolding is never treated as generated', () => {
  const dir = project('readme');

  run(['init', '--dir', dir]);
  writeFileSync(join(dir, 'README.md'), '# mine\n');
  run(['scaffold', '--dir', dir]);
  run(['scaffold', '--dir', dir, '--only-new']);

  assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), '# mine\n');
});

test('lab --stop never signals a pid whose lab no longer answers', async () => {
  const dir = project('stale-lab');
  const bystander = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { detached: true, stdio: 'ignore' });

  run(['init', '--dir', dir]);
  writeFileSync(join(dir, '.threeforge/lab.json'), JSON.stringify({ pid: bystander.pid, port: 1, url: 'http://127.0.0.1:1/' }));

  const r = run(['lab', '--stop'], { cwd: dir });
  let alive = true;

  try {
    process.kill(bystander.pid, 0);
  } catch {
    alive = false;
  }

  process.kill(bystander.pid, 'SIGKILL');
  assert.match(r.out, /No lab running/);
  assert.ok(alive, 'the unrelated process survived');
  assert.ok(!existsSync(join(dir, '.threeforge/lab.json')), 'stale lab.json removed');
});

test('lab rejects an invalid port before starting anything', () => {
  const dir = project('port');

  run(['init', '--dir', dir]);

  const r = run(['lab', '--port', 'abc'], { cwd: dir });

  assert.notEqual(r.code, 0);
  assert.match(r.err, /"--port" must be an integer/);
});

test('mark-reviewed accepts absolute and cwd-relative paths, and a miss keeps the reminder', () => {
  const dir = project('mark');

  run(['init', '--dir', dir]);
  mkdirSync(join(dir, 'src/systems'), { recursive: true });
  writeFileSync(join(dir, 'src/systems/world.ts'), 'export {};\n');
  writeFileSync(join(dir, 'src/systems/sky.ts'), 'export {};\n');

  for (const f of ['world.ts', 'sky.ts']) {
    run(['hook'], { input: JSON.stringify({ hook_event_name: 'PostToolUse', cwd: dir, tool_input: { file_path: join(dir, 'src/systems', f) } }) });
  }

  assert.match(run(['hook'], { input: JSON.stringify({ hook_event_name: 'Stop', cwd: dir }) }).out, /2 file/);
  assert.match(run(['mark-reviewed', 'nope.ts'], { cwd: dir }).err, /Cleared 0 of 1/);
  assert.equal(run(['hook'], { input: JSON.stringify({ hook_event_name: 'Stop', cwd: dir }) }).out, '', 'a miss does not re-arm the reminder');
  assert.match(run(['mark-reviewed', join(dir, 'src/systems/world.ts')], { cwd: dir }).out, /Waiting for review: 1/);
  assert.match(run(['mark-reviewed', 'sky.ts'], { cwd: join(dir, 'src/systems') }).out, /Waiting for review: 0/);
});

test('the PostToolUse hook ignores nested node_modules and build output', () => {
  const dir = project('nested');

  run(['init', '--dir', dir]);

  for (const rel of ['packages/viewer/node_modules/foo/index.js', 'dist/main.js']) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), 'function update() { const v = new Vector3(); }\n');
    assert.equal(run(['hook'], { input: JSON.stringify({ hook_event_name: 'PostToolUse', cwd: dir, tool_input: { file_path: join(dir, rel) } }) }).out, '');
  }

  assert.match(run(['context'], { cwd: dir }).out, /Directives: (?!.*REVIEW_PENDING)/);
});
