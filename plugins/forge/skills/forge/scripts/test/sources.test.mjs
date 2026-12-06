import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { readBakedInfo } from '../lib/bake.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs');
const sandbox = mkdtempSync(join(process.env.THREE_EZ_FORGE_TEST_TMP ?? tmpdir(), 'forge-sources-test-'));
const config = join(sandbox, 'config');
const files = new Map();
let server;
let base;

/* ---------- glTF fixtures, built here: a textured scan with fragmented UVs, and a model with a tiny second part ---------- */

const PNG_1x1 = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000' + '1f15c4890000000d49444154789c63f8cfc0f01f0005000201' + 'e2b3d0b50000000049454e44ae426082', 'hex');

function grid(n, { islands = 0, lift = (x, z) => Math.sin(x * 3) * Math.cos(z * 2) * 0.05 } = {}) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const vertex = (x, z, u, v) => {
    positions.push(x, lift(x, z), z);
    normals.push(0, 1, 0);
    uvs.push(u, v);

    return positions.length / 3 - 1;
  };

  if (islands > 0) {
    // Every `islands`×`islands` block of quads is its own UV island: seams everywhere, like a scan's atlas.
    for (let bi = 0; bi < n; bi += islands) {
      for (let bj = 0; bj < n; bj += islands) {
        const index = new Map();
        const at = (i, j) => {
          const key = `${i},${j}`;

          if (!index.has(key)) index.set(key, vertex(i / n, j / n, (i - bi) / islands, (j - bj) / islands));

          return index.get(key);
        };

        for (let i = bi; i < Math.min(n, bi + islands); i++) {
          for (let j = bj; j < Math.min(n, bj + islands); j++) indices.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
        }
      }
    }
  } else {
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) vertex(i / n, j / n, i / n, j / n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const a = i * (n + 1) + j;

        indices.push(a, a + n + 1, a + n + 2, a, a + n + 2, a + 1);
      }
    }
  }

  return { positions: new Float32Array(positions), normals: new Float32Array(normals), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) };
}

/** A glTF with one mesh per entry of `parts` ({ geometry, material: { name, texture } }) and its .bin, as served files. */
function gltf(name, parts) {
  const chunks = [];
  const views = [];
  const accessors = [];
  const meshes = [];
  const materials = [];
  let offset = 0;
  const add = (array, type, componentType, target, minmax) => {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);

    chunks.push(bytes);
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target });
    offset += bytes.length;
    accessors.push({ bufferView: views.length - 1, componentType, count: array.length / { VEC3: 3, VEC2: 2, SCALAR: 1 }[type], type, ...minmax });

    return accessors.length - 1;
  };
  const textured = parts.some((p) => p.material.texture);

  for (const part of parts) {
    const g = part.geometry;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];

    for (let i = 0; i < g.positions.length; i++) {
      min[i % 3] = Math.min(min[i % 3], g.positions[i]);
      max[i % 3] = Math.max(max[i % 3], g.positions[i]);
    }

    const attributes = { POSITION: add(g.positions, 'VEC3', 5126, 34962, { min, max }), NORMAL: add(g.normals, 'VEC3', 5126, 34962), TEXCOORD_0: add(g.uvs, 'VEC2', 5126, 34962) };
    const indices = add(g.indices, 'SCALAR', 5125, 34963);

    materials.push({ name: part.material.name, pbrMetallicRoughness: part.material.texture ? { baseColorTexture: { index: 0 } } : { baseColorFactor: [0.5, 0.5, 0.5, 1] } });
    meshes.push({ name: part.material.name, primitives: [{ attributes, indices, material: materials.length - 1 }] });
  }

  const bin = Buffer.concat(chunks);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: meshes.map((_, i) => i) }],
    nodes: meshes.map((m, i) => ({ name: m.name, mesh: i })),
    meshes,
    materials,
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: bin.length, uri: `${name}.bin` }],
    ...(textured ? { images: [{ uri: 'textures/t.png' }], textures: [{ source: 0 }] } : {})
  };

  return { gltf: Buffer.from(JSON.stringify(json)), bin, textured };
}

function publish(slug, model, extra = {}) {
  const md5 = (b) => createHash('md5').update(b).digest('hex');
  const include = { [`${slug}.bin`]: { url: `${base}/dl/${slug}/${slug}.bin`, md5: md5(model.bin), size: model.bin.length } };

  files.set(`/dl/${slug}/main.gltf`, model.gltf);
  files.set(`/dl/${slug}/${slug}.bin`, model.bin);

  if (model.textured) {
    files.set(`/dl/${slug}/t.png`, PNG_1x1);
    include['textures/t.png'] = { url: `${base}/dl/${slug}/t.png`, md5: md5(PNG_1x1), size: PNG_1x1.length };
  }

  return { slug, files: { gltf: { '1k': { gltf: { url: `${base}/dl/${slug}/main.gltf`, md5: md5(model.gltf), size: model.gltf.length, include, ...extra } } } } };
}

const catalogue = {};
const fileIndex = {};
const seen = { sketchfabAuth: null, polypizzaAuth: null, polypizzaTricount: null };

/** The same model as a .glb (one buffer, no textures), as Sketchfab, Smithsonian and Poly Pizza serve them. */
function glb(model) {
  const json = JSON.parse(model.gltf.toString());

  delete json.buffers[0].uri;

  let text = Buffer.from(JSON.stringify(json));

  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);

  const bin = Buffer.concat([model.bin, Buffer.alloc((4 - (model.bin.length % 4)) % 4)]);
  const header = Buffer.alloc(12);
  const chunk = (data, type) => {
    const h = Buffer.alloc(8);

    h.writeUInt32LE(data.length, 0);
    h.write(type, 4, 'ascii');

    return Buffer.concat([h, data]);
  };
  const body = Buffer.concat([chunk(text, 'JSON'), chunk(bin, 'BIN\0')]);

  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + body.length, 8);

  return Buffer.concat([header, body]);
}

function register(slug, model, meta, extra) {
  const entry = publish(slug, model, extra);

  catalogue[slug] = { name: meta.name, categories: meta.categories ?? ['rocks'], polycount: meta.polycount, dimensions: [1000, 500, 800], authors: { 'Test Author': 'All' } };
  fileIndex[slug] = entry.files;
}

const jobsByKey = new Map();

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (body, type = 'application/json') => {
      res.writeHead(200, { 'Content-Type': type });
      res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };

    if (url.pathname.startsWith('/dl/')) seen.downloadAuth = req.headers.authorization ?? null;

    if (url.pathname === '/search') return send({ results: Object.keys(catalogue).filter((s) => s.includes(url.searchParams.get('q').split(' ')[0])).map((slug) => ({ slug, score: 0.9 })) });
    if (url.pathname === '/assets') return send(catalogue);
    if (url.pathname.startsWith('/info/')) return send(catalogue[url.pathname.slice(6)]);
    if (url.pathname.startsWith('/files/')) return send(fileIndex[url.pathname.slice(7)]);
    if (files.has(url.pathname)) return send(files.get(url.pathname), 'application/octet-stream');

    // Sketchfab
    if (url.pathname === '/sf/v3/search') {
      const license = url.searchParams.get('license');
      const all = [
        { uid: 'sfcc0', name: 'Pine CC0', license: { label: 'CC0 Public Domain' }, isDownloadable: true, archives: { glb: { faceCount: 32 } }, faceCount: 32, user: { displayName: 'Ana' }, viewerUrl: 'https://sketchfab.com/3d-models/pine-sfcc0', categories: [{ name: 'Nature & plants' }] },
        { uid: 'sfby', name: 'Pine BY', license: { label: 'CC Attribution' }, isDownloadable: true, archives: { glb: { faceCount: 32 } }, user: { displayName: 'Bo' }, viewerUrl: 'https://sketchfab.com/3d-models/pine-sfby' },
        { uid: 'sfnd', name: 'Pine ND', license: { label: 'CC Attribution-NoDerivs' }, isDownloadable: true, archives: { glb: { faceCount: 32 } }, user: { displayName: 'Cy' }, viewerUrl: 'https://sketchfab.com/3d-models/pine-sfnd' },
        { uid: 'sfnoglb', name: 'Pine zip only', license: { label: 'CC0 Public Domain' }, isDownloadable: true, archives: { glb: null }, user: { displayName: 'Di' } }
      ];

      return send({ results: license === 'cc0' ? all.filter((m) => m.license.label === 'CC0 Public Domain') : all });
    }
    if (url.pathname === '/sf/v3/me') {
      if (req.headers.authorization !== 'Token good-token') {
        res.writeHead(401);

        return res.end('{}');
      }

      return send({ username: 'ana' });
    }
    if (url.pathname.startsWith('/sf/v3/models/') && url.pathname.endsWith('/download')) {
      seen.sketchfabAuth = req.headers.authorization ?? null;
      if (req.headers.authorization !== 'Token test-token') {
        res.writeHead(401);

        return res.end('{}');
      }

      return send({ glb: { url: `${base}/dl/sf/pine.glb`, size: files.get('/dl/sf/pine.glb').length, expires: 300 } });
    }
    if (url.pathname.startsWith('/sf/v3/models/')) return send({ uid: 'sfcc0', name: 'Pine CC0', license: { label: 'CC0 Public Domain' }, user: { displayName: 'Ana' }, viewerUrl: 'https://sketchfab.com/3d-models/pine-sfcc0', archives: { glb: { faceCount: 32 } } });

    // Smithsonian 3D and Open Access
    if (url.pathname === '/si3d/api/v1.0/content/file/search') {
      const pkg = (id, title, names) => names.map((n) => ({ title, content: { file_type: 'glb', model_url: `3d_package:${id}`, quality: n.q, uri: `${base}/dl/si/${id}-${n.t}-${n.q}.glb` } }));

      return send({ rows: [...pkg('aaa-111', 'Fossil skull', [{ q: 'thumb', t: '20k' }, { q: 'low', t: '150k' }, { q: 'medium', t: '500k' }]), ...pkg('bbb-222', 'Restricted vase', [{ q: 'thumb', t: '20k' }])] });
    }
    if (url.pathname === '/sioa/openaccess/api/v1.0/search') {
      const q = url.searchParams.get('q');
      const access = q.includes('aaa-111') ? 'CC0' : 'Usage conditions apply';

      return send({ response: { rows: [{ content: { descriptiveNonRepeating: { metadata_usage: { access }, record_link: 'https://collections.si.edu/x', data_source: 'NMNH' } } }] } });
    }
    if (url.pathname.startsWith('/dl/si/')) return send(files.get('/dl/sf/pine.glb'), 'model/gltf-binary');
    if (url.pathname === '/dl/concept.png') return send(Buffer.from('png'), 'image/png');

    // 3dassets.dev, Polyfork, 3D Valley: only "pine" matches, so the other tests see nothing from them.
    const pine = url.searchParams.get('q')?.includes('pine') === true;
    const asset3da = { slug: 'pine-3da', title: 'Stylized pine', status: 'published', url: 'https://3dassets.dev/assets/pine-3da', cdnUrl: `${base}/dl/sf/pine.glb`, thumbnailUrl: 'https://cdn.3dassets.dev/assets/1/v1/thumb.webp', category: { slug: 'nature' }, tags: [{ slug: 'stylized' }], license: { slug: 'cc0-1.0', attributionRequired: false }, contributor: { name: '3D Assets' }, stats: { triangles: 32, fileSize: 2000, sizeMeters: [1, 2, 1] } };
    const assetPf = { id: 'pine-pf', title: 'Pine', triangles: 32, free: true, page: 'https://polyfork.dev/asset/pine-pf', thumbnail: 'https://polyfork.dev/files/pine-pf/renders/hero.png', size_m: { x: 1, y: 2, z: 1 }, download: { glb: `${base}/dl/sf/pine.glb` } };
    const asset3dv = (id) => ({ id, name: 'Valley pine', license: 'CC0-1.0', tris: 32, size_m: [1, 2, 1], preview: `https://3dvalley.com/assets/${id}/preview`, download: id === 'evil' ? 'https://evil.example/steal' : `${base}/3dv/assets/${id}/download`, credit: '"Valley pine" by Kenney, CC0, via 3D Valley' });

    if (url.pathname === '/3da/assets') {
      seen.threedassetsStyle = url.searchParams.get('style');

      return send({ data: pine ? [asset3da] : [], page: 1, totalPages: 1, total: pine ? 1 : 0 });
    }
    if (url.pathname === '/3da/assets/pine-3da') return send({ data: asset3da });
    if (url.pathname === '/pf/assets') return send({ total: pine ? 1 : 0, assets: pine ? [assetPf] : [] });
    if (url.pathname === '/pf/assets/pine-pf') return send(assetPf);
    if (url.pathname.startsWith('/3dv/')) {
      seen.threedvalleyAuth = req.headers.authorization ?? null;
      if (url.pathname === '/3dv/account') return send({ email: 'ana@example.com' });
      if (url.pathname === '/3dv/tools') {
        const models = [{ id: 'trellis-2', name: 'TRELLIS.2 Standard', ...('price' in seen ? (seen.price === undefined ? {} : { credits: seen.price }) : { credits: 5 }), seconds: 60, default: true }, { id: 'tripo-3-1', name: 'Tripo 3.1', credits: 50, seconds: 90, default: false }];

        return send({ tools: [{ id: 'image-to-3d', name: 'Image to 3D', models }, { id: 'text-to-3d', name: 'Text to 3D', models }] });
      }
      if (url.pathname === '/3dv/jobs' && req.method === 'POST') {
        let body = '';

        req.on('data', (d) => (body += d));
        req.on('end', () => {
          seen.job = { body: JSON.parse(body), prefer: req.headers.prefer, idempotency: req.headers['idempotency-key'], auth: req.headers.authorization };
          (seen.keys ??= []).push(seen.job.idempotency);

          // Like 3D Valley: the same key returns the same job, a failed one too.
          const again = jobsByKey.get(seen.job.idempotency);

          if (again !== undefined) {
            res.writeHead(200, { 'Content-Type': 'application/json' });

            return res.end(JSON.stringify(again));
          }

          const prompt = seen.job.body.input.prompt ?? '';
          const slow = prompt.includes('slow');

          if (prompt.includes('flaky') && !seen.flakyFailed) {
            seen.flakyFailed = true;

            const failed = { id: 'job_failed', status: 'failed', credits: { price: 5, charged: 0 }, output: null, error: { message: 'the picture stage refused it' } };

            jobsByKey.set(seen.job.idempotency, failed);
            res.writeHead(201, { 'Content-Type': 'application/json' });

            return res.end(JSON.stringify(failed));
          }

          const done = { id: slow ? 'job_slow' : 'job_1', status: slow ? 'running' : 'succeeded', progress: slow ? 0.4 : 1, credits: { price: 5, charged: 5 }, output: slow ? null : { glb: { url: `${base}/dl/sf/pine.glb` }, ...(seen.job.body.input.prompt ? { image: { url: `${base}/dl/${prompt.includes('broken') ? 'missing' : 'concept'}.png` } } : {}), stats: { tris: 32, size_m: [1, 2, 1] } }, finished_at: slow ? null : '2026-12-05T10:00:00Z' };

          jobsByKey.set(seen.job.idempotency, done);
          res.writeHead(slow ? 202 : 201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(done));
        });

        return;
      }
      if (url.pathname === '/3dv/jobs/job_slow') return send({ id: 'job_slow', status: 'succeeded', credits: { price: 5, charged: 5 }, output: { glb: { url: `${base}/dl/sf/pine.glb` }, stats: { tris: 32 } }, finished_at: '2026-12-05T10:01:00Z' });
      if (url.pathname === '/3dv/assets') {
        seen.threedvalleyStyle = url.searchParams.get('style');

        return send({ results: pine ? [asset3dv('pv1')] : [], total: pine ? 1 : 0, next_cursor: null });
      }
      if (url.pathname.endsWith('/download')) {
        res.writeHead(302, { Location: `${base}/dl/sf/pine.glb` });

        return res.end();
      }
      if (url.pathname.startsWith('/3dv/assets/')) return send(asset3dv(url.pathname.split('/')[3]));
    }

    // Poly Pizza
    if (url.pathname.startsWith('/pp/search/')) {
      seen.polypizzaAuth = req.headers['x-auth-token'] ?? null;
      seen.polypizzaTricount = url.searchParams.get('tricount');

      return send({ cursor: null, results: [
        { ID: 'pp1', Title: 'Toon pine', Licence: 'CC0 1.0', 'Tri Count': 32, Category: 'Nature', Creator: { Username: 'quat' }, Download: `${base}/dl/sf/pine.glb`, Tags: ['tree'] },
        { ID: 'pp2', Title: 'Toon rock', Licence: 'CC-BY 3.0', 'Tri Count': 32, Creator: { Username: 'kay' }, Download: `${base}/dl/sf/pine.glb`, Tags: ['rock'], Attribution: '"Toon rock" by kay' }
      ] });
    }
    if (url.pathname.startsWith('/pp/model/')) return send({ ID: 'pp2', Title: 'Toon rock', Licence: 'CC-BY 3.0', 'Tri Count': 32, Creator: { Username: 'kay' }, Download: `${base}/dl/sf/pine.glb`, Attribution: '"Toon rock" by kay' });

    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;

  files.set('/dl/sf/pine.glb', glb(gltf('pine', [{ geometry: grid(4), material: { name: 'needles' } }])));
  register('rock_scan', gltf('rock_scan', [{ geometry: grid(60, { islands: 6 }), material: { name: 'scan', texture: true } }]), { name: 'Rock scan', polycount: 7200 });
  register('rock_parts', gltf('rock_parts', [{ geometry: grid(40), material: { name: 'big' } }, { geometry: grid(1, { lift: () => 0.3 }), material: { name: 'small' } }]), { name: 'Rock parts', polycount: 3202 });
  register('rock_heavy', gltf('rock_heavy', [{ geometry: grid(4), material: { name: 'm' } }]), { name: 'Rock heavy', polycount: 9_000_000 });
  register('rock_corrupt', gltf('rock_corrupt', [{ geometry: grid(4), material: { name: 'm' } }]), { name: 'Rock corrupt', polycount: 32 });
  files.set('/dl/rock_corrupt/rock_corrupt.bin', Buffer.from('tampered'));
  register('rock_escape', gltf('rock_escape', [{ geometry: grid(4), material: { name: 'm' } }]), { name: 'Rock escape', polycount: 32 });
  fileIndex.rock_escape.gltf['1k'].gltf.include['../../outside.txt'] = { url: `${base}/dl/rock_escape/rock_escape.bin`, size: 4 };
});

after(() => server.close());

/** Every built-in source pointed at the fake server, with no keys: no test ever reaches a real library. */
const fakeApis = () => ({
  THREE_EZ_FORGE_POLYHAVEN_API: base,
  THREE_EZ_FORGE_SKETCHFAB_API: `${base}/sf`,
  THREE_EZ_FORGE_SMITHSONIAN_3D_API: `${base}/si3d`,
  THREE_EZ_FORGE_SMITHSONIAN_OA_API: `${base}/sioa`,
  THREE_EZ_FORGE_POLYPIZZA_API: `${base}/pp`,
  THREE_EZ_FORGE_3DASSETS_API: `${base}/3da`,
  THREE_EZ_FORGE_POLYFORK_API: `${base}/pf`,
  THREE_EZ_FORGE_3DVALLEY_API: `${base}/3dv`,
  SKETCHFAB_API_TOKEN: '',
  POLY_PIZZA_API_KEY: '',
  THREE_D_VALLEY_API_KEY: ''
});

function forge(args, { cwd = sandbox, env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd,
      env: {
        ...process.env,
        THREE_EZ_FORGE_CONFIG_DIR: config,
        ...fakeApis(),
        ...env
      }
    });
    let out = '';
    let err = '';

    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

function project(name) {
  const dir = join(sandbox, name);

  mkdirSync(dir, { recursive: true });

  return dir;
}

function glbJson(file) {
  const b = readFileSync(file);

  return JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)));
}

test('search reads the catalogue, hides sources too heavy for the cap, and names where results come from', async () => {
  const r = await forge(['model', 'search', 'rock', '--max-triangles', '1000']);

  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /polyhaven:rock_scan/);
  assert.doesNotMatch(r.out, /rock_heavy/, '9M triangles is over 60× the cap');
  assert.match(r.out, /heavier match\(es\) hidden/);
  assert.match(r.out, /polyhaven:rock_scan .*Rock scan\n\s+https:\/\/polyhaven.com\/a\/rock_scan/, 'each result names its source and links its page');
  assert.match(r.out, /preview: https:\/\/cdn\.polyhaven\.com\/asset_img\/thumbs\/rock_scan\.png/, 'and shows a preview image');
});

test('fetch downloads, checks and records a model; the bake keeps a textured scan off the sloppy path', async () => {
  const dir = project('scan');
  const f = await forge(['model', 'fetch', 'polyhaven:rock_scan', '--as', 'rock', '--max-triangles', '1200'], { cwd: dir });

  assert.equal(f.code, 0, f.err);
  assert.ok(existsSync(join(dir, 'models/rock/source.gltf')));
  assert.ok(existsSync(join(dir, 'models/rock/textures/t.png')));

  const provenance = JSON.parse(readFileSync(join(dir, 'models/rock/source.json'), 'utf8'));

  assert.equal(provenance.license, 'CC0-1.0');
  assert.equal(provenance.attributionRequired, false);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'models/rock/bake.json'), 'utf8')), { use: 'instanced', maxTriangles: 1200 });
  assert.match(readFileSync(join(dir, 'models/CREDITS.md'), 'utf8'), /Rock scan/);

  const b = await forge(['bake', '--json'], { cwd: dir });
  const [report] = JSON.parse(b.out);

  assert.equal(report.outcome, 'baked', b.out + b.err);
  assert.ok(report.levels[0].triangles < 7200, 'LOD0 reduced');
  assert.ok(report.notes.some((n) => /LOD0 reduced/.test(n)));
  assert.ok(!report.notes.some((n) => /sloppy/.test(n)), `a textured model never takes the sloppy path: ${report.notes.join(' | ')}`);
});

test('a part that cannot simplify is never repeated across levels and never left empty', async () => {
  const dir = project('parts');

  assert.equal((await forge(['model', 'fetch', 'polyhaven:rock_parts', '--as', 'parts', '--use', 'static', '--resolution', '1k'], { cwd: dir })).code, 0);
  writeFileSync(join(dir, 'models/parts/bake.json'), '{ "use": "static", "lod": [0.25, 0.06] }\n');

  const b = await forge(['bake', '--json'], { cwd: dir });
  const [report] = JSON.parse(b.out);

  assert.equal(report.outcome, 'baked', b.out + b.err);
  assert.ok(report.levels.length > 1, 'the big part gets levels');

  const json = glbJson(join(dir, 'public/models/parts.glb'));
  const seen = new Map();

  for (const node of json.nodes) {
    if (!/^LOD\d+$/.test(node.name ?? '')) continue;

    const stack = [...(node.children ?? [])];

    while (stack.length > 0) {
      const child = json.nodes[stack.pop()];

      stack.push(...(child.children ?? []));
      if (child.mesh === undefined) continue;

      for (const prim of json.meshes[child.mesh].primitives) {
        const material = json.materials[prim.material].name;
        const key = `${material}:${prim.indices}`;

        assert.ok(json.accessors[prim.indices].count >= 3, `${node.name} ${material}: empty primitive`);
        assert.ok(!seen.has(key), `${material} repeats the same geometry in ${seen.get(key)} and ${node.name}`);
        seen.set(key, node.name);
      }
    }
  }

  assert.equal(readBakedInfo(join(dir, 'public/models/parts.glb')).use, 'static');
});

test('a corrupted download, an unsafe path or an over-size model leaves nothing behind', async () => {
  const dir = project('failures');
  const corrupt = await forge(['model', 'fetch', 'polyhaven:rock_corrupt'], { cwd: dir });

  assert.notEqual(corrupt.code, 0);
  assert.match(corrupt.err, /md5 does not match/);
  assert.ok(!existsSync(join(dir, 'models/rock-corrupt')));

  const escape = await forge(['model', 'fetch', 'polyhaven:rock_escape'], { cwd: dir });

  assert.notEqual(escape.code, 0);
  assert.match(escape.err, /unsafe file path/);
  assert.ok(!existsSync(join(dir, 'outside.txt')));

  const big = await forge(['model', 'fetch', 'polyhaven:rock_scan', '--max-download-mb', '0.0001'], { cwd: dir });

  assert.notEqual(big.code, 0);
  assert.match(big.err, /over --max-download-mb/);
  assert.ok(!existsSync(join(dir, 'models/rock-scan')));
});

test('your own sources: a failing one is a note, a keyed one waits for its key, CC-BY needs your opt-in and a credit', async () => {
  const sources = join(config, 'sources');

  mkdirSync(sources, { recursive: true });
  writeFileSync(join(sources, 'broken.mjs'), "export default { id: 'broken', name: 'Broken', search() { throw new Error('down for maintenance'); }, files() { throw new Error('no'); } };\n");
  writeFileSync(join(sources, 'keyed.mjs'), "export default { id: 'keyed', name: 'Keyed', requires: ['FORGE_TEST_KEY'], async search() { return []; }, async files() { return {}; } };\n");
  writeFileSync(join(sources, 'byshop.mjs'), `export default {
  id: 'byshop', name: 'BY Shop',
  async search() { return [{ id: 'rock', name: 'BY rock', license: 'CC-BY-4.0', polycount: 32, url: 'https://example.invalid/rock' }]; },
  async files() { return { files: [{ path: 'source.gltf', url: '${base}/dl/rock_corrupt/main.gltf' }, { path: 'rock_corrupt.bin', url: '${base}/dl/rock_parts/rock_parts.bin' }], meta: { name: 'BY rock', license: 'CC-BY-4.0', authors: ['Someone'], url: 'https://example.invalid/rock' } }; }
};\n`);

  const list = await forge(['model', 'sources']);

  assert.match(list.out, /broken\s+enabled/);
  assert.match(list.out, /keyed\s+missing key/);

  const search = await forge(['model', 'search', 'rock']);

  assert.equal(search.code, 0, search.err);
  assert.match(search.out, /note: Broken: down for maintenance/);
  assert.match(search.out, /polyhaven:rock_scan/, 'the other sources still answer');
  assert.match(search.out, /hidden for their license/);
  assert.doesNotMatch(search.out, /byshop:rock/);

  const refused = await forge(['model', 'fetch', 'byshop:rock'], { cwd: project('by') });

  assert.notEqual(refused.code, 0);
  assert.match(refused.err, /not in your allowed licenses/);

  writeFileSync(join(config, 'sources.json'), JSON.stringify({ licenses: ['CC0-1.0', 'CC-BY-4.0'] }));

  const allowed = await forge(['model', 'search', 'rock']);

  assert.match(allowed.out, /byshop:rock/);
});

test('an MCP server from your sources.json can be probed for its tools', async () => {
  const fake = join(sandbox, 'fake-mcp.mjs');

  writeFileSync(fake, `import { createInterface } from 'node:readline';
const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n');
  if (m.method === 'initialize') reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } });
  else if (m.method === 'tools/list') reply({ tools: [{ name: 'search_models', description: 'Search CC0 models', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }] });
});
`);
  writeFileSync(join(config, 'sources.json'), JSON.stringify({ licenses: ['CC0-1.0'], mcp: { fakelib: { command: process.execPath, args: [fake] } } }));

  const list = await forge(['model', 'sources']);

  assert.match(list.out, /fakelib\s+probe only/);

  const probe = await forge(['model', 'sources', 'probe', 'fakelib']);

  assert.equal(probe.code, 0, probe.err);
  assert.match(probe.out, /search_models: Search CC0 models/);
  assert.match(probe.out, /"query"/);
});

test('Sketchfab: CC0 by default, NoDerivatives never, zip-only models skipped, the token only on the download call', async () => {
  writeFileSync(join(config, 'sources.json'), JSON.stringify({ licenses: ['CC0-1.0'] }));

  const off = await forge(['model', 'sources']);

  assert.match(off.out, /sketchfab\s+missing key/);

  const env = { SKETCHFAB_API_TOKEN: 'test-token' };
  const cc0 = await forge(['model', 'search', 'pine', '--source', 'sketchfab'], { env });

  assert.match(cc0.out, /sketchfab:sfcc0/);
  assert.doesNotMatch(cc0.out, /sfby|sfnd|sfnoglb/);

  writeFileSync(join(config, 'sources.json'), JSON.stringify({ licenses: ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-ND-4.0'] }));

  const wide = await forge(['model', 'search', 'pine', '--source', 'sketchfab'], { env });

  assert.match(wide.out, /sketchfab:sfby/);
  assert.doesNotMatch(wide.out, /sketchfab:sfnd/, 'NoDerivatives never fits: the bake modifies models');

  const dir = project('sketchfab');
  const f = await forge(['model', 'fetch', 'sketchfab:sfcc0', '--as', 'pine'], { cwd: dir, env });

  assert.equal(f.code, 0, f.err);
  assert.equal(seen.sketchfabAuth, 'Token test-token');
  assert.ok(existsSync(join(dir, 'models/pine/source.glb')));
  assert.equal(JSON.parse(readFileSync(join(dir, 'models/pine/source.json'), 'utf8')).license, 'CC0-1.0');
  assert.equal((await forge(['bake'], { cwd: dir })).code, 0);
  writeFileSync(join(config, 'sources.json'), JSON.stringify({ licenses: ['CC0-1.0'] }));
});

test('Smithsonian 3D: CC0 from Open Access, restricted packages hidden, the glb quality picked for the cap', async () => {
  const { pickFile, trianglesFromName } = await import('../lib/sources/providers/smithsonian.mjs');
  const qualities = [{ url: 'a-20k-thumb.glb', triangles: 20000 }, { url: 'a-150k-low.glb', triangles: 150000 }, { url: 'a-500k-medium.glb', triangles: 500000 }];

  assert.equal(trianglesFromName('whale-mpc-675-150k-1024-low.glb'), 150000);
  assert.equal(pickFile(qualities, 4000).triangles, 20000, 'nothing within 4× of a small cap: the lightest');
  assert.equal(pickFile(qualities, 40000).triangles, 150000, 'the most detailed within 4× of the cap');

  const search = await forge(['model', 'search', 'skull', '--source', 'smithsonian']);

  assert.equal(search.code, 0, search.err);
  assert.match(search.out, /smithsonian:aaa-111/);
  assert.match(search.out, /Fossil skull/);
  assert.doesNotMatch(search.out, /bbb-222/, 'not CC0: hidden');
  assert.match(search.out, /hidden for their license/);

  const dir = project('smithsonian');
  const f = await forge(['model', 'fetch', 'smithsonian:aaa-111', '--as', 'skull', '--use', 'static'], { cwd: dir });

  assert.equal(f.code, 0, f.err);

  const p = JSON.parse(readFileSync(join(dir, 'models/skull/source.json'), 'utf8'));

  assert.equal(p.license, 'CC0-1.0');
  assert.equal(p.polycount, 150000, 'static cap 40,000: the 150k web glb');
});

test('Poly Pizza: the key travels as X-Auth-Token, the triangle range is asked for, CC-BY needs your opt-in', async () => {
  const env = { POLY_PIZZA_API_KEY: 'pp-key' };
  const sources = await forge(['model', 'sources'], { env });

  assert.match(sources.out, /polypizza\s+enabled/);

  const search = await forge(['model', 'search', 'toon', '--source', 'polypizza', '--max-triangles', '1000'], { env });

  assert.equal(seen.polypizzaAuth, 'pp-key');
  assert.equal(seen.polypizzaTricount, '0-60000');
  assert.match(search.out, /polypizza:pp1/);
  assert.doesNotMatch(search.out, /polypizza:pp2/);

  writeFileSync(join(config, 'sources.json'), JSON.stringify({ licenses: ['CC0-1.0', 'CC-BY-3.0'] }));

  const dir = project('polypizza');
  const f = await forge(['model', 'fetch', 'polypizza:pp2', '--as', 'rock'], { cwd: dir, env });

  assert.equal(f.code, 0, f.err);
  assert.match(f.out, /the app must credit it/);
  assert.match(readFileSync(join(dir, 'models/CREDITS.md'), 'utf8'), /must show their credit[\s\S]*Toon rock[\s\S]*\*\*yes: show it in the app\*\*/);
  writeFileSync(join(config, 'sources.json'), JSON.stringify({ licenses: ['CC0-1.0'] }));
});

const SERVER = join(dirname(fileURLToPath(import.meta.url)), '..', 'mcp', 'models-server.mjs');

/** A scripted MCP client: initializes with or without dialogs and answers each elicitation from `answers`, in order. */
function mcpSession({ dialogs = true, answers = [], env = {}, cwd = sandbox, clientName = 'test' } = {}) {
  const child = spawn(process.execPath, [SERVER], {
    cwd,
    env: { ...process.env, THREE_EZ_FORGE_CONFIG_DIR: config, ...fakeApis(), FORGE_NO_OPEN: '1', SSH_CONNECTION: '', SSH_TTY: '', ...env }
  });
  const waiting = new Map();
  const asked = [];
  const notified = [];
  let buffer = '';
  let id = 1;

  child.stdout.on('data', (chunk) => {
    buffer += chunk;

    let nl;

    while ((nl = buffer.indexOf('\n')) >= 0) {
      const message = JSON.parse(buffer.slice(0, nl));

      buffer = buffer.slice(nl + 1);
      if (message.method === 'elicitation/create') {
        asked.push(message.params);

        // An answer may be a function: it plays the user (e.g. fills in the login page) and returns the dialog result.
        const next = answers.shift() ?? { action: 'cancel' };

        void Promise.resolve(typeof next === 'function' ? next(message.params) : next).then((answer) => {
          child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: answer })}\n`);
        });
      } else if (message.method !== undefined && message.id === undefined) {
        notified.push(message);
      } else if (waiting.has(message.id)) {
        waiting.get(message.id)(message);
        waiting.delete(message.id);
      }
    }
  });

  const call = (method, params) => new Promise((resolvePromise) => {
    const n = id++;

    waiting.set(n, resolvePromise);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`);
  });

  return {
    asked,
    notified,
    ready: call('initialize', { protocolVersion: '2025-11-25', capabilities: dialogs ? { elicitation: { form: {}, url: {} } } : {}, clientInfo: { name: clientName, version: '1' } }),
    tool: async (name, args = {}) => (await call('tools/call', { name, arguments: args })).result,
    tools: async () => (await call('tools/list', {})).result.tools.map((t) => t.name),
    close: () => child.kill()
  };
}

/** Plays the user on the one-time login page: posts a key the way the page's form does. */
async function postKey(url, key) {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ key }) });

  return { status: response.status, text: await response.text() };
}

test('3dassets.dev and Polyfork need no key; 3D Valley filters by style and sends its key only to its own host', async () => {
  const env = { THREE_D_VALLEY_API_KEY: 'v-key' };
  const search = await forge(['model', 'search', 'pine', '--style', 'lowpoly', '--source', '3dassets,polyfork,3dvalley'], { env });

  assert.equal(search.code, 0, search.err);
  assert.match(search.out, /in a lowpoly style/);
  assert.match(search.out, /3dassets:pine-3da .*CC0-1\.0\s+Stylized pine\n\s+https:\/\/3dassets\.dev\/assets\/pine-3da\s+preview: https:\/\/cdn\.3dassets\.dev\//);
  assert.match(search.out, /3dvalley:pv1 [\s\S]*preview: https:\/\/3dvalley\.com\/assets\/pv1\/preview\?size=256/);
  assert.doesNotMatch(search.out, /polyfork:/, 'Polyfork is CC BY: hidden while only CC0 is allowed');
  assert.equal(seen.threedassetsStyle, 'low-poly');
  assert.equal(seen.threedvalleyStyle, 'lowpoly');
  assert.equal(seen.threedvalleyAuth, 'Bearer v-key');

  writeFileSync(join(config, 'sources.json'), JSON.stringify({ licenses: ['CC0-1.0', 'CC-BY-4.0'] }));

  const dir = project('newlibs');

  for (const [ref, as] of [['3dassets:pine-3da', 'pine-a'], ['polyfork:pine-pf', 'pine-p'], ['3dvalley:pv1', 'pine-v']]) {
    const f = await forge(['model', 'fetch', ref, '--as', as], { cwd: dir, env });

    assert.equal(f.code, 0, `${ref}: ${f.err}`);
    assert.ok(existsSync(join(dir, 'models', as, 'source.glb')), ref);
  }

  assert.equal(seen.downloadAuth, null, 'the file itself is fetched without the key');

  const credits = readFileSync(join(dir, 'models/CREDITS.md'), 'utf8');

  assert.match(credits, /Pine by Polyfork \(https:\/\/polyfork\.dev\/asset\/pine-pf\), CC BY 4\.0, modified/);
  assert.match(credits, /pine-v[\s\S]*3D Valley/);

  const evil = await forge(['model', 'fetch', '3dvalley:evil', '--as', 'evil'], { cwd: dir, env });

  assert.notEqual(evil.code, 0);
  assert.match(evil.err, /outside 127\.0\.0\.1:\d+: refused/);
  writeFileSync(join(config, 'sources.json'), JSON.stringify({ licenses: ['CC0-1.0'] }));
});

test('generate: priced first, spends only with --confirm and capped at the price, a long job resumes, the result is a source like any other', async () => {
  const dir = project('generate');
  const env = { THREE_D_VALLEY_API_KEY: 'v-key' };
  const picture = join(dir, 'lighthouse.png');

  writeFileSync(picture, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake png')]));
  seen.job = null;

  const unpriced = await forge(['model', 'generate', '--image', picture, '--as', 'lighthouse', '--use', 'static', '--confirm'], { cwd: dir, env });

  assert.match(unpriced.err, /Price it first: run the same command without --confirm/);
  assert.equal(seen.job, null, '--confirm without a price shown spends nothing');

  const priced = await forge(['model', 'generate', '--image', picture, '--as', 'lighthouse', '--use', 'static'], { cwd: dir, env });

  assert.equal(priced.code, 0, priced.err);
  assert.match(priced.out, /Image to 3D with TRELLIS\.2 Standard: 5 credits \(\$0\.05\)/);
  assert.match(priced.out, /run again with --confirm only once they agree/);
  assert.equal(seen.job, null, 'no job without --confirm');
  assert.ok(!existsSync(join(dir, 'models/lighthouse')));

  const made = await forge(['model', 'generate', '--image', picture, '--as', 'lighthouse', '--use', 'static', '--confirm'], { cwd: dir, env });

  assert.equal(made.code, 0, made.err);
  assert.equal(seen.job.auth, 'Bearer v-key');
  assert.equal(seen.job.body.tool, 'image-to-3d');
  assert.equal(seen.job.body.max_credits, 5, 'never more than the price the user agreed to');
  assert.equal(seen.job.body.options.max_faces, 80000, 'twice the static cap: the bake reduces it');
  assert.match(seen.job.body.input.image, /^data:image\/png;base64,/);
  assert.match(seen.job.idempotency, /^[0-9a-f]{64}$/, 'a retried request never pays twice');
  assert.equal(seen.downloadAuth, null, 'the result is fetched without the key');

  const source = JSON.parse(readFileSync(join(dir, 'models/lighthouse/source.json'), 'utf8'));

  assert.equal(source.license, 'LicenseRef-Generated');
  assert.equal(source.generated.tool, 'image-to-3d');
  assert.equal(source.generated.image.file, 'lighthouse.png');
  assert.equal(source.generated.credits, 5);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'models/lighthouse/bake.json'), 'utf8')), { use: 'static', maxTriangles: 40000 });
  assert.match(readFileSync(join(dir, 'models/CREDITS.md'), 'utf8'), /generated ones belong to the user/);

  const price = (...args) => forge(['model', 'generate', ...args], { cwd: dir, env });

  await price('--prompt', 'a stylized barrel', '--style', 'stylized');

  const described = await forge(['model', 'generate', '--prompt', 'a stylized barrel', '--style', 'stylized', '--confirm'], { cwd: dir, env });

  assert.equal(described.code, 0, described.err);
  assert.equal(seen.job.body.tool, 'text-to-3d');
  assert.equal(seen.job.body.options.style, 'stylized');
  assert.ok(existsSync(join(dir, 'models/a-stylized-barrel/concept.png')), 'the painted picture is kept to show the user');

  await price('--prompt', 'a slow tower', '--as', 'tower');

  const slow = await forge(['model', 'generate', '--prompt', 'a slow tower', '--as', 'tower', '--confirm'], { cwd: dir, env });

  assert.match(slow.out, /Still generating \(running, 40%\): forge model generate --resume tower/);
  assert.ok(!existsSync(join(dir, 'models/tower')));
  await price('--prompt', 'a slow tower', '--as', 'tower');
  assert.match((await price('--prompt', 'a slow tower', '--as', 'tower', '--confirm')).err, /still running: forge model generate --resume tower/, 'a second job would lose the paid one');
  writeFileSync(join(dir, 'keep.json'), '{}');
  assert.match((await price('--resume', '../../keep')).err, /not a model id/);
  assert.ok(existsSync(join(dir, 'keep.json')), 'a resume id is never a path: .forge/jobs/../../keep.json stays');

  const resumed = await forge(['model', 'generate', '--resume', 'tower'], { cwd: dir, env });

  assert.equal(resumed.code, 0, resumed.err);
  assert.ok(existsSync(join(dir, 'models/tower/source.glb')));
  assert.match(resumed.out, /Next: forge bake tower/);

  await price('--prompt', 'a flaky well', '--as', 'well');

  const failed = await forge(['model', 'generate', '--prompt', 'a flaky well', '--as', 'well', '--confirm'], { cwd: dir, env });

  assert.notEqual(failed.code, 0);
  assert.match(failed.err, /failed the job: the picture stage refused it .*running the same command again starts a new one/);

  const retried = await forge(['model', 'generate', '--prompt', 'a flaky well', '--as', 'well', '--confirm'], { cwd: dir, env });

  assert.equal(retried.code, 0, `a retry after a failure is a new job, not the failed one again: ${retried.err}`);
  assert.notEqual(seen.keys.at(-1), seen.keys.at(-2));
  assert.ok(existsSync(join(dir, 'models/well/source.glb')));

  const keyBefore = seen.keys.at(-1);

  await price('--prompt', 'a flaky well', '--as', 'well', '--force');

  const forced = await forge(['model', 'generate', '--prompt', 'a flaky well', '--as', 'well', '--confirm', '--force'], { cwd: dir, env });

  assert.equal(forced.code, 0, forced.err);
  assert.notEqual(seen.keys.at(-1), keyBefore, '--force asks for a new generation, not the old result');

  await forge(['model', 'generate', '--prompt', 'a crate'], { cwd: dir });

  const noKey = await forge(['model', 'generate', '--prompt', 'a crate', '--confirm'], { cwd: dir });

  assert.match(noKey.err, /needs a 3D Valley key \(free account\): forge model login 3dvalley/);
  writeFileSync(join(dir, 'notes.txt'), 'x');
  assert.match((await forge(['model', 'generate', '--image', join(dir, 'notes.txt'), '--confirm'], { cwd: dir, env })).err, /PNG, JPEG or WebP/);
  assert.match((await forge(['model', 'generate', '--image', picture, '--as', 'lighthouse'], { cwd: dir, env })).err, /already exists/);
  writeFileSync(join(dir, 'fake.png'), 'text');
  assert.match((await price('--image', join(dir, 'fake.png'))).err, /not a PNG picture/, 'checked when priced, not after');
  assert.match((await price('--prompt', '   ')).err, /needs a description/);

  // The price shown is the most that can be spent: a higher price, another model or no valid price stop the run.
  const jobsBefore = seen.keys.length;

  await price('--prompt', 'a red buoy', '--as', 'buoy');
  seen.price = 40;
  assert.match((await price('--prompt', 'a red buoy', '--as', 'buoy', '--confirm')).err, /price went up from 5 to 40 credits/);
  seen.price = undefined;
  assert.match((await price('--prompt', 'a red buoy', '--as', 'buoy')).err, /no valid price for trellis-2: nothing was spent/);
  delete seen.price;
  assert.match((await price('--prompt', 'a red buoy', '--as', 'buoy', '--model', 'tripo-3-1', '--confirm')).err, /Price it first/);
  assert.match((await price('--prompt', 'a red buoy', '--as', 'buoy', '--max-triangles', 'abc', '--confirm')).err, /--max-triangles must be a whole number, at least 12/);
  assert.equal(seen.keys.length, jobsBefore, 'none of these sent a job');

  // A picture that cannot be downloaded does not cost the paid model.
  await price('--prompt', 'a broken picture', '--as', 'broken');

  const broken = await price('--prompt', 'a broken picture', '--as', 'broken', '--confirm');

  assert.equal(broken.code, 0, broken.err);
  assert.ok(existsSync(join(dir, 'models/broken/source.glb')));
  assert.ok(!existsSync(join(dir, 'models/broken/concept.png')));
  assert.doesNotMatch(broken.out, /picture it was built from/);
});

test('a query word matches whole words: "tree" is not in "street", and a semantic hit with no shared word is dropped', async () => {
  catalogue.street_lamp = { name: 'Street Lamp', categories: ['furniture'], polycount: 500, dimensions: [300, 300, 3000], authors: { a: 'All' } };
  catalogue.tree_stump = { name: 'Tree Stump', categories: ['nature'], polycount: 800, dimensions: [800, 800, 400], authors: { a: 'All' } };
  catalogue.rowboat = { name: 'Rowboat', categories: ['props'], polycount: 900, dimensions: [3000, 1200, 800], authors: { a: 'All' } };

  try {
    const tree = JSON.parse((await forge(['model', 'search', 'tree', '--source', 'polyhaven', '--json'])).out);

    assert.deepEqual(tree.rows.map((r) => r.id), ['tree_stump']);

    const boat = JSON.parse((await forge(['model', 'search', 'boat', '--source', 'polyhaven', '--json'])).out);

    assert.ok(boat.rows.some((r) => r.id === 'rowboat'), 'a compound word ending with the query word matches');
    assert.match((await forge(['model', 'search', 'tree', '--limit', 'abc'])).err, /--limit must be a whole number, at least 1/);
    assert.match((await forge(['model', 'search', 'tree', '--max-triangles', '5'])).err, /--max-triangles must be a whole number, at least 12/);
  } finally {
    for (const slug of ['street_lamp', 'tree_stump', 'rowboat']) delete catalogue[slug];
  }
});

test('search ranks every source together: the best few rows, no source filling the list', async () => {
  const search = await forge(['model', 'search', 'pine', '--limit', '3', '--json'], { env: { POLY_PIZZA_API_KEY: 'pp-key', THREE_D_VALLEY_API_KEY: 'v-key' } });
  const result = JSON.parse(search.out);

  assert.equal(result.rows.length, 3);
  assert.ok(result.more > 0, 'the rest is counted, not printed');
  assert.ok(new Set(result.rows.map((r) => r.provider)).size >= 2, `varied: ${result.rows.map((r) => r.ref).join(', ')}`);
});

test('MCP: choose the libraries in a dialog, then log in to the chosen one that needs a key; the key never comes back', async () => {
  rmSync(join(config, 'credentials.json'), { force: true });
  writeFileSync(join(config, 'sources.json'), JSON.stringify({ licenses: ['CC0-1.0'] }));

  const mcp = mcpSession({
    answers: [
      { action: 'accept', content: { polyhaven: true, smithsonian: false, sketchfab: true, polypizza: false, licenses: 'CC0 only' } },
      (params) => {
        setTimeout(() => void postKey(params.url, 'good-token'), 50);

        return { action: 'accept' };
      }
    ]
  });

  await mcp.ready;

  const result = await mcp.tool('models_setup');
  const body = result.content[0].text;

  mcp.close();
  assert.equal(mcp.asked[0].mode, 'form');
  assert.ok('sketchfab' in mcp.asked[0].requestedSchema.properties, 'one checkbox per library');
  assert.equal(mcp.asked[1].mode, 'url', 'the key goes through a page, never a form field');
  assert.match(mcp.asked[1].url, /^http:\/\/127\.0\.0\.1:\d+\/login\/sketchfab\/[0-9a-f]{64}$/);
  assert.equal(mcp.asked.length, 2, 'no form asks for the key');
  assert.deepEqual(mcp.notified.filter((n) => n.method === 'notifications/elicitation/complete').map((n) => n.params.elicitationId), [mcp.asked[1].elicitationId], 'the completion notification closes the waiting dialog');
  assert.match(body, /Logged in to Sketchfab as ana/);
  assert.doesNotMatch(body + JSON.stringify(result), /good-token/, 'the key never enters a tool result');

  const credentials = join(config, 'credentials.json');

  assert.equal(statSync(credentials).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(credentials, 'utf8')).SKETCHFAB_API_TOKEN, 'good-token');
  const disabled = JSON.parse(readFileSync(join(config, 'sources.json'), 'utf8')).disabled;

  assert.ok(disabled.includes('smithsonian') && disabled.includes('polypizza'), 'unchecked libraries are disabled');
  assert.ok(!disabled.includes('sketchfab') && !disabled.includes('polyhaven'), 'checked libraries stay enabled');

  const list = await forge(['model', 'sources']);

  assert.match(list.out, /sketchfab\s+enabled/, 'the stored key enables Sketchfab for the CLI too');
  assert.match(list.out, /smithsonian\s+disabled/);
});

test('MCP: a wrong key is refused on the page and not stored; Codex and clients without dialogs get the page opened directly', async () => {
  rmSync(join(config, 'credentials.json'), { force: true });

  let refused = null;
  const mcp = mcpSession({
    answers: [
      (params) => {
        setTimeout(async () => {
          refused = await postKey(params.url, 'bad-token');
          await postKey(params.url, 'good-token');
        }, 50);

        return { action: 'accept' };
      }
    ]
  });

  await mcp.ready;

  const result = await mcp.tool('models_setup', { login: 'sketchfab' });

  mcp.close();
  assert.match(refused.text, /refused the key/, 'the page shows the error and lets the user try again');
  assert.match(result.content[0].text, /Logged in to Sketchfab/);
  assert.ok(!readFileSync(join(config, 'credentials.json'), 'utf8').includes('bad-token'), 'a refused key is never stored');

  for (const [name, options] of [['plain', { dialogs: false }], ['codex', { clientName: 'codex-mcp-client' }]]) {
    rmSync(join(config, 'credentials.json'), { force: true });

    const session = mcpSession(options);

    await session.ready;

    const hint = (await session.tool('models_setup', { login: 'sketchfab' })).content[0].text;
    const url = /http:\/\/127\.0\.0\.1:\d+\/login\/sketchfab\/[0-9a-f]{64}/.exec(hint)?.[0];

    assert.equal(session.asked.length, 0, `${name}: no dialog`);
    assert.ok(url !== undefined, `${name}: the page link is in the answer: ${hint}`);
    assert.match(hint, /forge model login sketchfab/);
    assert.equal((await fetch(url)).status, 200, `${name}: the page is served`);
    assert.match((await postKey(url, 'good-token')).text, /Logged in to Sketchfab/);
    assert.equal((await fetch(url)).status, 404, `${name}: the link works once`);
    session.close();
    assert.equal(JSON.parse(readFileSync(join(config, 'credentials.json'), 'utf8')).SKETCHFAB_API_TOKEN, 'good-token');
  }
});

test('MCP: three tools; the first search asks for the libraries once, a dismissed dialog keeps the defaults', async () => {
  rmSync(join(config, 'sources.json'), { force: true });

  const mcp = mcpSession({ answers: [{ action: 'cancel' }] });

  await mcp.ready;
  assert.deepEqual((await mcp.tools()).sort(), ['models_fetch', 'models_search', 'models_setup']);

  const first = await mcp.tool('models_search', { query: 'rock', sources: ['polyhaven'] });

  assert.equal(mcp.asked.length, 1);
  assert.ok('polyhaven' in mcp.asked[0].requestedSchema.properties, 'the library dialog, before the first search');
  assert.ok(!first.isError, first.content[0].text);
  assert.ok(existsSync(join(config, 'sources.json')), 'a dismissed dialog is remembered');

  await mcp.tool('models_search', { query: 'rock', sources: ['polyhaven'] });
  mcp.close();
  assert.equal(mcp.asked.length, 1, 'never asked again');
  writeFileSync(join(config, 'sources.json'), JSON.stringify({ licenses: ['CC0-1.0'] }));
});

test('MCP: models_fetch downloads and bakes in one call; outside a project it asks for project_dir', async () => {
  const dir = project('mcp-fetch');
  const mcp = mcpSession({ dialogs: false });

  await mcp.ready;

  const lost = await mcp.tool('models_fetch', { ref: 'polyhaven:rock_scan' });
  const done = await mcp.tool('models_fetch', { ref: 'polyhaven:rock_scan', project_dir: dir, as: 'rock', max_triangles: 1200 });

  mcp.close();
  assert.equal(lost.isError, true);
  assert.match(lost.content[0].text, /project_dir/);
  assert.ok(!done.isError, done.content[0].text);
  assert.equal(done.structuredContent.baked, true, done.content[0].text);
  assert.ok(existsSync(join(dir, 'public/models/rock.glb')), 'the baked file is there');
});

test('CLI: login checks and stores a key for this user only, logout removes it, sources use picks the libraries', async () => {
  rmSync(join(config, 'credentials.json'), { force: true });

  const pageRun = await new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [CLI, 'model', 'login', 'sketchfab'], { env: { ...process.env, THREE_EZ_FORGE_CONFIG_DIR: config, ...fakeApis(), FORGE_NO_OPEN: '1', SSH_CONNECTION: '', SSH_TTY: '' } });
    let out = '';
    let posted = false;

    child.stdout.on('data', (d) => {
      out += d;

      const url = /http:\/\/127\.0\.0\.1:\d+\/login\/sketchfab\/[0-9a-f]{64}/.exec(out)?.[0];

      if (url !== undefined && !posted) {
        posted = true;
        void postKey(url, 'good-token');
      }
    });
    child.on('close', (code) => resolvePromise({ code, out }));
  });

  assert.equal(pageRun.code, 0, pageRun.out);
  assert.match(pageRun.out, /Logged in to Sketchfab as ana/, 'the default login is the page, with its password field');
  rmSync(join(config, 'credentials.json'), { force: true });

  const loginRun = await new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [CLI, 'model', 'login', 'sketchfab', '--terminal'], { env: { ...process.env, THREE_EZ_FORGE_CONFIG_DIR: config, ...fakeApis() } });
    let out = '';

    child.stdout.on('data', (d) => (out += d));
    child.on('close', (code) => resolvePromise({ code, out }));
    child.stdin.end('good-token\n');
  });

  assert.equal(loginRun.code, 0);
  assert.match(loginRun.out, /Logged in to Sketchfab as ana/);
  assert.doesNotMatch(loginRun.out, /good-token/);

  const use = await forge(['model', 'sources', 'use', 'polyhaven,sketchfab', '--licenses', 'cc0,cc-by']);

  assert.match(use.out, /CC0-1.0, CC-BY-4.0/);
  assert.match(use.out, /polypizza\s+disabled/);
  assert.match(use.out, /sketchfab\s+enabled/);

  const out = await forge(['model', 'logout', 'sketchfab']);

  assert.match(out.out, /Removed the stored Sketchfab key/);
  assert.match((await forge(['model', 'sources'])).out, /sketchfab\s+missing key/);
  writeFileSync(join(config, 'sources.json'), JSON.stringify({ licenses: ['CC0-1.0'] }));
});
