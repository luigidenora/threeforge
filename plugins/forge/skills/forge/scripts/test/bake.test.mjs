import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { bakedTextures, inputHash, modelAt, readBakedInfo } from '../lib/bake.mjs';
import { TEMPLATE_BAKES } from '../lib/template-bakes.mjs';
import { cacheDir, SKILL_DIR } from '../lib/paths.mjs';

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
      writeFileSync(join(dir, 'models', id, file), typeof content === 'string' || Buffer.isBuffer(content) ? content : `${JSON.stringify(content, null, 2)}\n`);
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

// The toolchain cache is shared by every bake on the machine; rewriting bake.mjs on each run let a concurrent bake
// read it half-written (an empty script exits 0 with no report).
test('a bake leaves the shared toolchain alone when it has not changed', () => {
  const dir = project('toolchain', { box: { 'scene.json': { tone: 'oak' } } });

  assert.equal(forge(['bake'], dir).code, 0);

  const lockHash = createHash('sha256').update(readFileSync(join(SKILL_DIR, 'bake', 'package-lock.json'))).digest('hex').slice(0, 12);
  const file = join(cacheDir(), `bake-${lockHash}`, 'bake.mjs');
  const before = statSync(file).mtimeMs;

  writeFileSync(join(dir, 'models/box/scene.json'), JSON.stringify({ tone: 'pine' }));
  assert.equal(forge(['bake'], dir).code, 0);
  assert.equal(statSync(file).mtimeMs, before, 'bake.mjs is not rewritten');
  assert.ok(!readdirSync(dirname(file)).some((name) => name.endsWith('.tmp')), 'no temporary file is left behind');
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

    const rebake = forge(['bake'], dir);

    assert.equal(rebake.code, 0, `${what}: ${rebake.out}${rebake.err}`);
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

/** A 2x2 RGBA PNG of four colours (a solid image would be folded into the material colour by the bake). */
function png(pixels) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    const crc = Buffer.alloc(4);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);

    length.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));

    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);

  header.writeUInt32BE(2, 0);
  header.writeUInt32BE(2, 4);
  header.set([8, 6, 0, 0, 0], 8);

  const rows = Buffer.from([0, ...pixels.slice(0, 8), 0, ...pixels.slice(8, 16)]);

  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

// Two different images, as a library kit ships the same leaves in every model.
const LEAVES = png([30, 120, 40, 255, 60, 160, 50, 255, 20, 90, 30, 255, 80, 180, 70, 255]);
const BARK = png([90, 60, 40, 255, 120, 80, 50, 255, 70, 45, 30, 255, 100, 70, 45, 255]);

/** A one-triangle glb whose material samples `png`, embedded as an editor or a library exports it. */
function texturedGlb(png) {
  const pad = (b, fill = 0) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
  const views = [Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer), Buffer.from(new Float32Array([0, 0, 1, 0, 0, 1]).buffer), pad(Buffer.from(new Uint16Array([0, 1, 2]).buffer)), pad(png)];
  const bufferViews = [];
  let offset = 0;

  for (const [i, view] of views.entries()) {
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: i === 3 ? png.length : i === 2 ? 6 : view.length });
    offset += view.length;
  }

  const json = pad(Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
    materials: [{ name: 'leaf', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }], images: [{ bufferView: 3, mimeType: 'image/png' }],
    buffers: [{ byteLength: offset }], bufferViews,
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' }
    ]
  })), 0x20);
  const bin = Buffer.concat(views);
  const header = Buffer.alloc(12);
  const chunk = (data, type) => {
    const h = Buffer.alloc(8);

    h.writeUInt32LE(data.length, 0);
    h.writeUInt32LE(type, 4);

    return Buffer.concat([h, data]);
  };

  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);

  return Buffer.concat([header, chunk(json, 0x4e4f534a), chunk(bin, 0x004e4942)]);
}

test('models that share an image share one texture file: written once, restored if deleted, pruned when unused', () => {
  const dir = project('textures', { leaf: { 'source.glb': texturedGlb(LEAVES) }, fern: { 'source.glb': texturedGlb(LEAVES) } });
  const folder = join(dir, 'public/models/textures');
  const files = () => (existsSync(folder) ? readdirSync(folder).sort() : []);
  const glbJson = (id) => {
    const b = bytes(dir, id);

    return JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)));
  };

  const first = forge(['bake'], dir);

  assert.equal(first.code, 0, first.err);
  assert.equal(files().length, 1, 'one file for the image both models use');
  assert.match(files()[0], /^[0-9a-f]{16}\.png$/);
  assert.deepEqual(readFileSync(join(folder, files()[0])), LEAVES, 'the image bytes, unchanged');
  assert.deepEqual(bakedTextures(join(dir, 'public/models/leaf.glb')), [`textures/${files()[0]}`]);
  assert.deepEqual(bakedTextures(join(dir, 'public/models/fern.glb')), [`textures/${files()[0]}`]);
  assert.equal(glbJson('leaf').images[0].bufferView, undefined, 'the glb no longer embeds the image');
  assert.equal(glbJson('leaf').buffers.length >= 1 && glbJson('leaf').buffers[0].uri, undefined, 'geometry stays in the glb');
  assert.match(first.out, /glb [\d,]+ KB \+ 1 texture [\d,]+ KB/, 'the reported size counts the texture');
  assert.equal(forge(['bake', '--check'], dir).code, 0);

  // Same inputs, same bytes: the glb and its texture.
  const glb = bytes(dir, 'leaf');
  const image = readFileSync(join(folder, files()[0]));

  assert.match(forge(['bake', '--force'], dir).out, /\(all shared\)/);
  assert.deepEqual(bytes(dir, 'leaf'), glb);
  assert.deepEqual(readFileSync(join(folder, files()[0])), image);

  rmSync(join(folder, files()[0]));
  assert.equal(forge(['bake', '--check'], dir).code, 1, 'a deleted texture makes its models stale');
  assert.equal(forge(['bake'], dir).code, 0);
  assert.equal(files().length, 1, 'written again');
  assert.equal(forge(['bake', '--check'], dir).code, 0);

  writeFileSync(join(dir, 'models/leaf/source.glb'), texturedGlb(BARK));
  assert.equal(forge(['bake'], dir).code, 0);
  assert.equal(files().length, 2, 'the fern still uses the leaves');

  writeFileSync(join(dir, 'models/fern/source.glb'), texturedGlb(BARK));
  assert.equal(forge(['bake'], dir).code, 0);
  assert.equal(files().length, 1, 'the leaves image is used by no model any more: removed');
  assert.deepEqual(readFileSync(join(folder, files()[0])), BARK);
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

test('a scaffolded project starts with every model fresh and no Construct source', () => {
  const dir = join(sandbox, 'scaffolded');

  mkdirSync(dir, { recursive: true });
  forge(['init', '--dir', dir, '--answers', '{"copies":50000,"worldScale":"wide","trianglesPerObject":5000}'], dir);
  forge(['decide', 'lod', 'instanced-lod', '--dir', dir], dir);

  const scaffold = forge(['scaffold', '--dir', dir], dir);

  assert.equal(scaffold.code, 0, scaffold.err);
  assert.ok(!existsSync(join(dir, 'models')), 'only the baked starter files: nothing in a new project needs Construct or Python');
  assert.equal(readBakedInfo(join(dir, 'public/models/starter-tree.glb')).levels.length > 1, true, 'instanced LOD ships baked levels');

  const check = spawnSync(process.execPath, [CLI, 'bake', '--check'], { cwd: dir, env: { ...env, THREE_EZ_FORGE_CONSTRUCT: '' }, encoding: 'utf8' });

  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.match(readFileSync(join(dir, 'src/config.ts'), 'utf8'), /models: \{ field: 'starter-tree' \}/);
});
