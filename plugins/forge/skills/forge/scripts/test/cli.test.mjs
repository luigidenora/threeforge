import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs');
const sandbox = mkdtempSync(join(process.env.THREE_EZ_FORGE_TEST_TMP ?? tmpdir(), 'forge-test-'));
const env = { ...process.env, THREE_EZ_FORGE_CONFIG_DIR: join(sandbox, 'config'), THREE_EZ_FORGE_CACHE_DIR: join(sandbox, 'cache') };

function run(args, { cwd = sandbox, input } = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, env, input, encoding: 'utf8' });

  return { code: result.status, out: result.stdout, err: result.stderr };
}

function project(name) {
  const dir = join(sandbox, name);

  mkdirSync(dir, { recursive: true });

  return dir;
}

test('level is stored once per user', () => {
  assert.equal(run(['level']).out.trim(), 'unset');
  assert.equal(run(['level', 'expert']).code, 0);
  assert.equal(run(['level']).out.trim(), 'expert');
  assert.notEqual(run(['level', 'wizard']).code, 0);
});

test('init writes a blueprint without timestamps and prints recommendations', () => {
  const dir = project('p1');
  const r = run(['init', '--dir', dir, '--name', 'My App!', '--answers', '{"copies":80000,"worldScale":"wide"}', '--set', 'needs=ground']);
  const bp = JSON.parse(readFileSync(join(dir, 'forge.json'), 'utf8'));

  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Per-instance BVH/);
  assert.equal(bp.name, 'my-app');
  assert.deepEqual(bp.profile.needs, ['ground']);
  assert.ok(!/\d{4}-\d{2}-\d{2}T/.test(readFileSync(join(dir, 'forge.json'), 'utf8')), 'no ISO timestamps in the committed blueprint');
  assert.ok(existsSync(join(dir, '.forge', '.gitignore')));
});

test('decide validates ids and options and records notes', () => {
  const dir = project('p2');

  run(['init', '--dir', dir]);
  assert.notEqual(run(['decide', 'culling', 'magic', '--dir', dir]).code, 0);
  assert.notEqual(run(['decide', 'nope', 'x', '--dir', dir]).code, 0);
  assert.equal(run(['decide', 'physics', 'rapier', '--dir', dir, '--note', 'crates stack']).code, 0);

  const bp = JSON.parse(readFileSync(join(dir, 'forge.json'), 'utf8'));

  assert.deepEqual(bp.decisions.physics, { choice: 'rapier', source: 'user', note: 'crates stack' });
});

test('scaffold refuses a non-empty directory, then generates a coherent project', () => {
  const dir = project('p3');

  run(['init', '--dir', dir, '--answers', '{"copies":20000,"worldScale":"wide","trianglesPerObject":4000,"needs":["stacking"],"look":"bloom"}']);
  writeFileSync(join(dir, 'stray.txt'), 'x');
  assert.notEqual(run(['scaffold', '--dir', dir]).code, 0);

  const ok = run(['scaffold', '--dir', dir, '--force']);
  const index = readFileSync(join(dir, 'src/systems/index.ts'), 'utf8');
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));

  const config = readFileSync(join(dir, 'src/config.ts'), 'utf8');

  assert.equal(ok.code, 0, ok.err);
  // Instanced LOD: one field system reading the levels baked into the model file, nothing simplified at load.
  assert.match(index, /new InstancedFieldSystem/);
  assert.match(config, /models: \{ field: 'starter-tree' \}/);
  assert.match(config, /lodDistances: \[\d+, \d+, \d+\]/);
  assert.equal(pkg.dependencies['@three.ez/simplify-geometry'], undefined, 'levels are baked, so the app does not ship the simplifier');
  assert.doesNotMatch(readFileSync(join(dir, 'src/systems/instanced-field.ts'), 'utf8'), /simplify/);
  assert.match(index, /PhysicsSystem[\s\S]*PostSystem[\s\S]*StatsSystem/);
  assert.equal(pkg.dependencies.three, '0.186.1');
  assert.ok(pkg.dependencies['@dimforge/rapier3d-compat']);
  assert.ok(existsSync(join(dir, 'docs/decisions/0006-physics.md')));
  assert.ok(existsSync(join(dir, '.gitignore')));
});

test('scaffold --only-new keeps user edits and proposes hub changes', () => {
  const dir = project('p4');

  run(['init', '--dir', dir, '--answers', '{"copies":20000}']);
  run(['scaffold', '--dir', dir]);
  writeFileSync(join(dir, 'src/systems/world.ts'), '// mine\n');
  writeFileSync(join(dir, 'src/systems/index.ts'), `${readFileSync(join(dir, 'src/systems/index.ts'), 'utf8')}// my system goes here\n`);
  run(['decide', 'physics', 'rapier', '--dir', dir, '--note', 'n']);

  const r = run(['scaffold', '--dir', dir, '--only-new']);

  assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(join(dir, 'src/systems/world.ts'), 'utf8'), '// mine\n');
  assert.ok(existsSync(join(dir, 'src/systems/physics.ts')));
  assert.ok(existsSync(join(dir, '.forge/proposed/src/systems/index.ts')), 'edited hub proposed');
  assert.match(readFileSync(join(dir, 'src/systems/index.ts'), 'utf8'), /my system goes here/);
  assert.match(readFileSync(join(dir, 'src/config.ts'), 'utf8'), /physics/, 'unedited hub updated in place');
  assert.match(r.out, /Needs merge/);
});

test('hooks are silent outside projects and report findings inside', () => {
  const outside = run(['hook'], { input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_input: { file_path: join(sandbox, 'x.ts') } }) });

  assert.equal(outside.out, '');

  const dir = project('p5');

  run(['init', '--dir', dir]);
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src/a.ts'), 'class A { update() { const v = new Vector3(); } }\n');

  const post = run(['hook'], { input: JSON.stringify({ hook_event_name: 'PostToolUse', cwd: dir, tool_input: { file_path: join(dir, 'src/a.ts') } }) });
  const payload = JSON.parse(post.out);

  assert.equal(payload.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.match(payload.hookSpecificOutput.additionalContext, /alloc-in-frame/);

  const stop = JSON.parse(run(['hook'], { input: JSON.stringify({ hook_event_name: 'Stop', cwd: dir }) }).out);

  assert.match(stop.systemMessage, /1 file\(s\) changed/);
  assert.equal(run(['hook'], { input: JSON.stringify({ hook_event_name: 'Stop', cwd: dir }) }).out, '', 'reminds once per dirty set');
  assert.equal(run(['hook'], { input: JSON.stringify({ hook_event_name: 'Stop', cwd: dir, stop_hook_active: true }) }).out, '');
  run(['mark-reviewed'], { cwd: dir });
  assert.match(run(['context'], { cwd: dir }).out, /Directives: (?!.*REVIEW_PENDING)/);
});

test('guided users get a blocking review on stop: inline for a small change, the reviewer agent above 3 files', () => {
  const guidedEnv = { ...env, THREE_EZ_FORGE_CONFIG_DIR: join(sandbox, 'config-guided') };
  const dir = project('p6');
  const call = (args, input) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env: guidedEnv, input, encoding: 'utf8' });

  call(['level', 'guided']);
  call(['init', '--dir', dir]);
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src/b.ts'), 'export const b = 1;\n');
  call(['hook'], JSON.stringify({ hook_event_name: 'PostToolUse', cwd: dir, tool_input: { file_path: join(dir, 'src/b.ts') } }));

  const stop = JSON.parse(call(['hook'], JSON.stringify({ hook_event_name: 'Stop', cwd: dir })).stdout);

  assert.equal(stop.decision, 'block');
  assert.match(stop.reason, /review them yourself/);
  assert.doesNotMatch(stop.reason, /forge-reviewer/, 'no sub-agent for one file');

  for (const name of ['c', 'd', 'e']) {
    writeFileSync(join(dir, `src/${name}.ts`), `export const ${name} = 1;\n`);
    call(['hook'], JSON.stringify({ hook_event_name: 'PostToolUse', cwd: dir, tool_input: { file_path: join(dir, `src/${name}.ts`) } }));
  }

  const big = JSON.parse(call(['hook'], JSON.stringify({ hook_event_name: 'Stop', cwd: dir })).stdout);

  assert.match(big.reason, /4 source file\(s\)/);
  assert.match(big.reason, /forge-reviewer/);
});

test('nextStep follows the routing order and labSnapshot mirrors it', async () => {
  const { nextStep, labSnapshot } = await import('../lib/context.mjs');
  const none = nextStep({ project: null });

  assert.equal(none.command, '/forge new');

  const base = { undecided: [], conflicts: [], scaffolded: false, hasPackageJson: false, dirty: [], models: { total: 0, stale: [], invalid: [] } };

  assert.match(nextStep({ project: { ...base, undecided: ['repetition'] } }).command, /^\/forge explore instancing$/);
  assert.equal(nextStep({ project: base }).command, '/forge scaffold');
  assert.equal(nextStep({ project: { ...base, hasPackageJson: true } }).command, '/forge scaffold --only-new');
  assert.equal(nextStep({ project: { ...base, scaffolded: true, models: { total: 1, stale: ['tree'], invalid: [] }, dirty: ['a.ts'] } }).command, '/forge bake');
  assert.equal(nextStep({ project: { ...base, scaffolded: true, dirty: ['a.ts'] } }).command, '/forge review');
  assert.equal(nextStep({ project: { ...base, scaffolded: true } }).command, '/forge audit');
  assert.equal(labSnapshot(mkdtempSync(join(tmpdir(), 'forge-empty-'))).connected, false);
});
