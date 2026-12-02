import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { inputHash, modelAt, readBakedInfo } from '../lib/bake.mjs';
import { TEMPLATE_BAKES } from '../lib/template-bakes.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs');
const sandbox = mkdtempSync(join(process.env.THREE_EZ_FORGE_TEST_TMP ?? tmpdir(), 'forge-bake-test-'));
const fake = join(sandbox, 'fake-construct');

// A stand-in for Construct (no network, no real compiler): `check` fails a scene that says "fail": true, `export`
// writes a one-triangle glb whose material carries the scene's "tone". Every call is logged.
mkdirSync(join(fake, 'runtime'), { recursive: true });
writeFileSync(join(fake, 'runtime', 'cli.py'), `import json, os, struct, sys
here = os.path.dirname(os.path.abspath(__file__))
args = sys.argv[1:]
with open(os.path.join(here, 'calls.log'), 'a') as log:
    log.write(' '.join(args[:2]) + '\\n')
scene = json.load(open(args[1]))
if args[0] == 'check':
    bad = scene.get('fail', False)
    print(json.dumps({'ok': not bad, 'errors': 1 if bad else 0, 'warnings': 0, 'diagnostics': [], 'repair_text': 'make it not fail' if bad else 'clean'}))
    sys.exit(0)
if args[0] == 'export':
    out = args[args.index('--out') + 1]
    size = float(scene.get('size', 1.0))
    positions = struct.pack('<9f', 0, 0, 0, size, 0, 0, 0, size, 0)
    indices = struct.pack('<3H', 0, 1, 2) + b'\\x00\\x00'
    binary = positions + indices
    gltf = {'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0, 'name': 'part'}],
            'meshes': [{'primitives': [{'attributes': {'POSITION': 0}, 'indices': 1, 'material': 0}]}],
            'materials': [{'name': scene.get('tone', 'plain')}],
            'buffers': [{'byteLength': len(binary)}],
            'bufferViews': [{'buffer': 0, 'byteOffset': 0, 'byteLength': 36}, {'buffer': 0, 'byteOffset': 36, 'byteLength': 6}],
            'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': 3, 'type': 'VEC3', 'min': [0, 0, 0], 'max': [size, size, 0]},
                          {'bufferView': 1, 'componentType': 5123, 'count': 3, 'type': 'SCALAR'}]}
    text = json.dumps(gltf).encode()
    text += b' ' * ((4 - len(text) % 4) % 4)
    body = struct.pack('<I4s', len(text), b'JSON') + text + struct.pack('<I4s', len(binary), b'BIN\\x00') + binary
    with open(out, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, 12 + len(body)) + body)
    print('wrote ' + out)
    sys.exit(0)
sys.exit(2)
`);

const env = { ...process.env, THREE_EZ_FORGE_CONFIG_DIR: join(sandbox, 'config'), THREE_EZ_FORGE_CONSTRUCT: fake };

function forge(args, cwd) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env, encoding: 'utf8' });

  return { code: r.status, out: r.stdout, err: r.stderr };
}

function calls() {
  const file = join(fake, 'runtime', 'calls.log');

  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean) : [];
}

function project(name, models) {
  const dir = join(sandbox, name);

  mkdirSync(dir, { recursive: true });
  assert.equal(forge(['init', '--dir', dir, '--answers', '{"copies":50000,"worldScale":"wide","trianglesPerObject":5000}'], dir).code, 0);

  for (const [id, files] of Object.entries(models)) {
    mkdirSync(join(dir, 'models', id), { recursive: true });
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, 'models', id, file)), { recursive: true });
      writeFileSync(join(dir, 'models', id, file), typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
    }
  }

  return dir;
}

const bytes = (dir, id) => readFileSync(join(dir, 'public', 'models', `${id}.glb`));

test('bake writes each model once, then skips what did not change', () => {
  const dir = project('fresh', { crate: { 'scene.json': { tone: 'oak' } }, lamp: { 'scene.json': { tone: 'brass' } } });

  assert.equal(forge(['bake', '--check'], dir).code, 1, 'never baked: --check fails');

  const first = forge(['bake'], dir);

  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /baked\s+crate/);
  assert.match(first.out, /baked\s+lamp/);
  assert.equal(readBakedInfo(join(dir, 'public/models/crate.glb')).levels[0].triangles, 1);

  const before = calls().length;
  const second = forge(['bake'], dir);

  assert.equal(second.code, 0);
  assert.match(second.out, /up to date\s+crate/);
  assert.match(second.out, /up to date\s+lamp/);
  assert.equal(calls().length, before, 'an up-to-date model never reaches Construct');
  assert.equal(forge(['bake', '--check'], dir).code, 0);
});

test('each input invalidates only its own model', () => {
  const dir = project('inputs', {
    crate: { 'scene.json': { tone: 'oak', assets: [{ id: 'label', path: 'art/label.png' }] }, 'art/.keep': '' },
    lamp: { 'scene.json': { tone: 'brass' } }
  });

  mkdirSync(join(dir, 'models/crate/art'), { recursive: true });
  writeFileSync(join(dir, 'models/crate/art/label.png'), 'v1');
  assert.equal(forge(['bake'], dir).code, 0);

  const stale = () => JSON.parse(forge(['bake', '--check', '--json'], dir).out).filter((r) => r.outcome !== 'fresh').map((r) => r.id);
  const changes = [
    ['material map', () => writeFileSync(join(dir, 'models/crate/scene.materials.json'), '{"materials":[]}\n')],
    ['bake.json', () => writeFileSync(join(dir, 'models/crate/bake.json'), '{ "use": "instanced" }\n')],
    ['artwork', () => writeFileSync(join(dir, 'models/crate/art/label.png'), 'v2')],
    ['scene', () => writeFileSync(join(dir, 'models/crate/scene.json'), JSON.stringify({ tone: 'pine', assets: [{ id: 'label', path: 'art/label.png' }] }))]
  ];

  for (const [what, change] of changes) {
    change();
    assert.deepEqual(stale(), ['crate'], `${what} makes only crate stale`);
    assert.equal(forge(['bake'], dir).code, 0);
    assert.deepEqual(stale(), [], `${what}: rebaked`);
  }

  // An unrelated file in the folder (a README, a Construct review) is not an input.
  writeFileSync(join(dir, 'models/crate/NOTES.md'), 'thoughts');
  assert.deepEqual(stale(), []);
});

test('a decision that changes the levels makes exactly the affected models stale', () => {
  const dir = project('decide', {
    tree: { 'scene.json': { tone: 'needles' }, 'bake.json': { use: 'instanced' } },
    statue: { 'scene.json': { tone: 'marble' }, 'bake.json': { use: 'static' } }
  });

  assert.equal(forge(['decide', 'lod', 'none', '--dir', dir], dir).code, 0);
  assert.equal(forge(['bake'], dir).code, 0);
  assert.equal(forge(['decide', 'lod', 'instanced-lod', '--dir', dir], dir).code, 0);

  const report = JSON.parse(forge(['bake', '--check', '--json'], dir).out);

  assert.deepEqual(report.filter((r) => r.outcome !== 'fresh').map((r) => r.id), ['tree']);
});

test('a scene that fails construct check keeps its previous file', () => {
  const dir = project('failing', { crate: { 'scene.json': { tone: 'oak' } } });

  assert.equal(forge(['bake'], dir).code, 0);

  const good = bytes(dir, 'crate');

  writeFileSync(join(dir, 'models/crate/scene.json'), JSON.stringify({ tone: 'oak', fail: true }));

  const r = forge(['bake'], dir);

  assert.equal(r.code, 1);
  assert.match(r.out, /FAILED\s+crate/);
  assert.match(r.out, /make it not fail/);
  assert.deepEqual(bytes(dir, 'crate'), good, 'previous glb untouched');
  assert.equal(forge(['bake', '--check'], dir).code, 1, 'still stale');
});

test('a hand-edited or deleted glb is stale', () => {
  const dir = project('tamper', { crate: { 'scene.json': { tone: 'oak' } } });

  assert.equal(forge(['bake'], dir).code, 0);
  writeFileSync(join(dir, 'public/models/crate.glb'), 'not a glb');
  assert.equal(forge(['bake', '--check'], dir).code, 1);
  assert.equal(forge(['bake'], dir).code, 0);
  assert.equal(forge(['bake', '--check'], dir).code, 0);
});

test('the same inputs bake to the same bytes', () => {
  const dir = project('determinism', { crate: { 'scene.json': { tone: 'oak' } } });

  assert.equal(forge(['bake'], dir).code, 0);

  const first = bytes(dir, 'crate');

  assert.equal(forge(['bake', '--force'], dir).code, 0);
  assert.deepEqual(bytes(dir, 'crate'), first);
});

test('stale models surface in context, the next step and the Stop hook, once per set', () => {
  const dir = project('signals', { crate: { 'scene.json': { tone: 'oak' } } });
  const context = JSON.parse(forge(['context', '--json'], dir).out);

  assert.ok(context.directives.includes('BAKE_PENDING'));
  assert.deepEqual(context.project.models.stale, ['crate']);

  const hook = (input) => spawnSync(process.execPath, [CLI, 'hook'], { cwd: dir, env, input: JSON.stringify(input), encoding: 'utf8' }).stdout;
  const first = JSON.parse(hook({ hook_event_name: 'Stop', cwd: dir }));

  assert.equal(first.decision, 'block');
  assert.match(first.reason, /forge bake/);
  assert.equal(hook({ hook_event_name: 'Stop', cwd: dir }).trim(), '', 'asked once for the same stale set');
});

test('the starter models shipped in the templates are fresh for their variant', () => {
  // Without the override: the shipped files must match the pinned Construct.
  const saved = process.env.THREE_EZ_FORGE_CONSTRUCT;

  delete process.env.THREE_EZ_FORGE_CONSTRUCT;

  try {
    for (const target of TEMPLATE_BAKES) {
      const model = modelAt(target.source, target.id, target.output);

      assert.equal(readBakedInfo(target.output)?.input, inputHash(model, target.picks), `${target.output} is stale: run node scripts/dev/bake-templates.mjs`);
    }
  } finally {
    if (saved !== undefined) process.env.THREE_EZ_FORGE_CONSTRUCT = saved;
  }
});

test('a scaffolded project starts with every model fresh', () => {
  const dir = join(sandbox, 'scaffolded');

  mkdirSync(dir, { recursive: true });
  forge(['init', '--dir', dir, '--answers', '{"copies":50000,"worldScale":"wide","trianglesPerObject":5000}'], dir);
  forge(['decide', 'lod', 'instanced-lod', '--dir', dir], dir);

  const scaffold = forge(['scaffold', '--dir', dir], dir);

  assert.equal(scaffold.code, 0, scaffold.err);
  assert.ok(existsSync(join(dir, 'models/starter-tree/scene.json')));
  assert.equal(readBakedInfo(join(dir, 'public/models/starter-tree.glb')).levels.length > 1, true, 'instanced LOD ships baked levels');

  const check = spawnSync(process.execPath, [CLI, 'bake', '--check'], { cwd: dir, env: { ...env, THREE_EZ_FORGE_CONSTRUCT: '' }, encoding: 'utf8' });

  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.match(readFileSync(join(dir, 'src/config.ts'), 'utf8'), /models: \{ field: 'starter-tree' \}/);
});
