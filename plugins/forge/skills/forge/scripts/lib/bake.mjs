import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { ensureStateDir } from './blueprint.mjs';
import { constructIdentity, runConstruct } from './construct.mjs';
import { cacheDir, SKILL_DIR } from './paths.mjs';

/**
 * Models are files. Sources live in models/<id>/ (a Construct scene, or a glb/glTF from an editor) and are baked
 * once into public/models/<id>.glb: one mesh per material, LOD levels, meshopt compression. The app only loads the
 * baked file; nothing is rebuilt or simplified at runtime. Each baked file carries the hash of everything that
 * made it (scene, materials, artwork, options from forge.json, tool versions), so a bake redoes only what changed.
 */
export const MODELS_DIR = 'models';
export const BAKED_DIR = join('public', 'models');
export const USES = ['instanced', 'static', 'animated'];
export const WIRES = ['none', 'seams'];
export const GLASS = ['alpha', 'transmission'];
const BAKE_FORMAT = 1;
const BAKE_DIR = join(SKILL_DIR, 'bake');
const SOURCES = [
  { file: 'scene.json', kind: 'construct' },
  { file: 'source.glb', kind: 'glb' },
  { file: 'source.gltf', kind: 'gltf' }
];
// Construct's own lookup order for a finish map beside the scene (export.py MAP_NAMES, stem "scene").
const MATERIAL_MAPS = ['scene.materials.json', 'maps/finish.json', 'materials.json'];
export const DEFAULT_LOD_RATIOS = [0.25, 0.06, 0.015];

let toolchainCache = null;

/** Identity of the bake step itself: the pinned lockfile and the scripts. A change rebakes every model. */
export function toolchainIdentity() {
  toolchainCache ??= createHash('sha256')
    .update(readFileSync(join(BAKE_DIR, 'package-lock.json')))
    .update(readFileSync(join(BAKE_DIR, 'bake.mjs')))
    .update(readFileSync(join(BAKE_DIR, 'cards.mjs')))
    .digest('hex')
    .slice(0, 12);

  return toolchainCache;
}

/** The model whose source is in `dir`, baked to `output`; null when the folder holds no source. */
export function modelAt(dir, id, output) {
  const source = SOURCES.find((s) => existsSync(join(dir, s.file)));

  return source === undefined ? null : { id, dir, kind: source.kind, source: join(dir, source.file), output };
}

/** Every model folder under models/ that holds a source. */
export function listModels(root) {
  const base = join(root, MODELS_DIR);

  if (!existsSync(base)) return [];

  const models = [];

  for (const id of readdirSync(base).sort()) {
    const dir = join(base, id);

    if (id.startsWith('.') || !statSync(dir).isDirectory()) continue;

    const source = SOURCES.find((s) => existsSync(join(dir, s.file)));

    if (source === undefined) continue;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`Model folder "${id}": use lowercase letters, digits and dashes (it becomes public/models/${id}.glb).`);
    models.push({ id, dir, kind: source.kind, source: join(dir, source.file), output: join(root, BAKED_DIR, `${id}.glb`) });
  }

  return models;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function modelConfig(model) {
  const path = join(model.dir, 'bake.json');

  if (!existsSync(path)) return {};

  const config = readJson(path);

  if (config.use !== undefined && !USES.includes(config.use)) throw new Error(`${model.id}/bake.json: "use" must be one of ${USES.join(', ')}.`);
  if (config.wire !== undefined && !WIRES.includes(config.wire)) throw new Error(`${model.id}/bake.json: "wire" must be one of ${WIRES.join(', ')}.`);
  if (config.glass !== undefined && !GLASS.includes(config.glass)) throw new Error(`${model.id}/bake.json: "glass" must be one of ${GLASS.join(', ')}.`);
  if (config.lod !== undefined && config.lod !== false && !(Array.isArray(config.lod) && config.lod.every((r) => typeof r === 'number' && r > 0 && r < 1))) {
    throw new Error(`${model.id}/bake.json: "lod" is false or a list of ratios between 0 and 1.`);
  }
  if (config.maxTriangles !== undefined && !(Number.isInteger(config.maxTriangles) && config.maxTriangles >= 12)) {
    throw new Error(`${model.id}/bake.json: "maxTriangles" is a whole number of triangles (at least 12).`);
  }

  return config;
}

/**
 * The options a model bakes with: its bake.json, completed from the project's decisions. LOD levels follow the lod
 * decision (instanced-lod → instanced models, object-lod → static models), so `forge decide lod ...` rebakes.
 */
export function bakeOptions(model, picks = {}) {
  const config = modelConfig(model);
  const use = config.use ?? 'static';
  const lodByDecision = (picks.lod === 'instanced-lod' && use === 'instanced') || (picks.lod === 'object-lod' && use === 'static');
  const lod = use === 'animated' ? [] : config.lod === false ? [] : Array.isArray(config.lod) ? config.lod : lodByDecision ? DEFAULT_LOD_RATIOS : [];

  return {
    use,
    lod,
    wire: config.wire ?? 'none',
    glass: config.glass ?? (use === 'instanced' ? 'alpha' : 'transmission'),
    minSaving: typeof config.minSaving === 'number' ? config.minSaving : 0.3,
    maxTriangles: config.maxTriangles ?? null
  };
}

function materialMap(model) {
  if (model.kind !== 'construct') return null;

  const found = MATERIAL_MAPS.find((name) => existsSync(join(model.dir, name)));

  return found === undefined ? null : join(model.dir, found);
}

function inside(dir, path) {
  const rel = relative(dir, path);

  return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..';
}

/** The files a bake of this model reads: exactly these feed its hash. */
export function modelInputs(model) {
  const files = [model.source];
  const map = materialMap(model);

  if (map !== null) files.push(map);
  if (existsSync(join(model.dir, 'bake.json'))) files.push(join(model.dir, 'bake.json'));

  if (model.kind === 'construct') {
    const scene = readJson(model.source);

    for (const asset of scene.assets ?? []) {
      if (typeof asset.path !== 'string') continue;

      const path = resolve(model.dir, asset.path);

      if (!inside(model.dir, path)) throw new Error(`${model.id}: artwork "${asset.path}" is outside models/${model.id}/. Keep everything a model needs in its folder.`);
      if (existsSync(path)) files.push(path);
    }
  }

  if (model.kind === 'gltf') {
    const gltf = readJson(model.source);

    for (const ref of [...(gltf.buffers ?? []), ...(gltf.images ?? [])]) {
      if (typeof ref.uri !== 'string' || ref.uri.startsWith('data:')) continue;

      const path = resolve(model.dir, decodeURIComponent(ref.uri));

      if (!inside(model.dir, path)) throw new Error(`${model.id}: "${ref.uri}" is outside models/${model.id}/.`);
      files.push(path);
    }
  }

  return [...new Set(files)];
}

/** Hash of everything that makes the baked file: inputs, options and tool versions. */
export function inputHash(model, picks = {}) {
  const hash = createHash('sha256');

  hash.update(`forge-bake/${BAKE_FORMAT}\n`);
  hash.update(`construct ${model.kind === 'construct' ? constructIdentity() : '-'}\n`);
  hash.update(`toolchain ${toolchainIdentity()}\n`);
  hash.update(`options ${JSON.stringify(bakeOptions(model, picks))}\n`);

  for (const file of modelInputs(model).map((f) => relative(model.dir, f)).sort()) {
    hash.update(`file ${file.split(sep).join('/')}\n`);
    hash.update(readFileSync(join(model.dir, file)));
    hash.update('\n');
  }

  return hash.digest('hex');
}

/** The forge extras in a glb's JSON chunk, or null. */
export function readBakedInfoFromBuffer(buffer) {
  try {
    if (buffer.length < 20 || buffer.toString('ascii', 0, 4) !== 'glTF' || buffer.toString('ascii', 16, 20) !== 'JSON') return null;

    const gltf = JSON.parse(buffer.toString('utf8', 20, 20 + buffer.readUInt32LE(12)));

    return gltf.scenes?.[gltf.scene ?? 0]?.extras?.forge ?? null;
  } catch {
    return null;
  }
}

/** The JSON chunk of a glb (the binary chunk is never read), or null. */
function readGlbJson(file) {
  if (!existsSync(file)) return null;

  const fd = openSync(file, 'r');

  try {
    const header = Buffer.alloc(20);

    if (readSync(fd, header, 0, 20, 0) < 20 || header.toString('ascii', 0, 4) !== 'glTF' || header.toString('ascii', 16, 20) !== 'JSON') return null;

    const json = Buffer.alloc(header.readUInt32LE(12));

    readSync(fd, json, 0, json.length, 20);

    return JSON.parse(json.toString('utf8'));
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** The forge extras of a baked glb (read from its JSON chunk only), or null. */
export function readBakedInfo(file) {
  const gltf = readGlbJson(file);

  return gltf?.scenes?.[gltf.scene ?? 0]?.extras?.forge ?? null;
}

/** The images a baked glb references beside it (textures/<content hash>.<ext>, shared between models). */
export function bakedTextures(file) {
  const gltf = readGlbJson(file);
  const uris = [];

  for (const image of gltf?.images ?? []) if (typeof image.uri === 'string' && !image.uri.startsWith('data:')) uris.push(image.uri);

  return uris;
}

const TEXTURE_NAME = /^[0-9a-f]{16}\.[a-z0-9]+$/;

/** Removes the shared textures no baked glb references any more (a model rebaked with other images). */
export function pruneTextures(root) {
  const dir = join(root, BAKED_DIR);
  const folder = join(dir, 'textures');

  if (!existsSync(folder)) return [];

  const used = new Set();

  for (const name of readdirSync(dir)) if (name.endsWith('.glb')) for (const uri of bakedTextures(join(dir, name))) used.add(uri);

  const removed = [];

  for (const name of readdirSync(folder)) {
    if (!TEXTURE_NAME.test(name) || used.has(`textures/${name}`)) continue;
    rmSync(join(folder, name), { force: true });
    removed.push(name);
  }

  return removed;
}

/** Fresh, stale or missing per model, from hashes alone: no Python, no Construct, cheap enough for hooks. */
export function modelStatus(root, picks = {}) {
  return listModels(root).map((model) => {
    try {
      const wanted = inputHash(model, picks);
      const baked = readBakedInfo(model.output);
      // A deleted shared texture makes the model stale: the bake writes it again.
      const complete = baked !== null && bakedTextures(model.output).every((uri) => existsSync(join(dirname(model.output), uri)));
      const state = baked === null ? (existsSync(model.output) ? 'stale' : 'missing') : baked.input === wanted && complete ? 'fresh' : 'stale';

      return { id: model.id, kind: model.kind, state, file: relative(root, model.output), levels: baked?.levels ?? null };
    } catch (error) {
      return { id: model.id, kind: model.kind, state: 'invalid', file: relative(root, model.output), error: error.message };
    }
  });
}

/** Copies the bake toolchain next to its pinned dependencies in the user cache; installs them once per lockfile. */
function ensureBakeToolchain({ log }) {
  const lock = readFileSync(join(BAKE_DIR, 'package-lock.json'));
  const lockHash = createHash('sha256').update(lock).digest('hex').slice(0, 12);
  const target = join(cacheDir(), `bake-${lockHash}`);
  const marker = join(target, 'node_modules', '.forge-lock');

  mkdirSync(target, { recursive: true });
  // The cache is shared by every bake on this machine (two projects, the MCP fetch and a hook): a file is replaced only
  // when it changed, and atomically, so a bake running at that moment never reads a half-written bake.mjs.
  for (const file of ['package.json', 'package-lock.json', 'bake.mjs', 'cards.mjs']) {
    const content = readFileSync(join(BAKE_DIR, file));
    const destination = join(target, file);

    if (existsSync(destination) && readFileSync(destination).equals(content)) continue;

    const temporary = `${destination}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`;

    writeFileSync(temporary, content);
    renameSync(temporary, destination);
  }

  if (!existsSync(marker) || readFileSync(marker, 'utf8').trim() !== lockHash) {
    log('Installing the bake toolchain (first run only)...');

    const result = spawnSync('npm', ['ci', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: target, stdio: ['ignore', 'ignore', 'inherit'] });

    if (result.status !== 0) throw new Error(`npm ci failed in ${target} (exit ${result.status}).`);
    writeFileSync(marker, `${lockHash}\n`);
  }

  return target;
}

function constructCheck(model, log) {
  const result = runConstruct(['check', model.source, '--json'], { cwd: model.dir, log });
  let report;

  try {
    report = JSON.parse(result.stdout);
  } catch {
    throw new Error(`construct check did not answer in JSON: ${(result.stderr || result.stdout).trim().slice(0, 400)}`);
  }

  return report;
}

function constructExport(model, options, out, log) {
  const args = ['export', model.source, '--out', out, '--wire', options.wire, '--pose', 'closed'];
  const map = materialMap(model);

  // Pass the map explicitly: the hash covers exactly the map Construct uses.
  if (map !== null) args.push('--materials', map);
  if (options.use !== 'animated') args.push('--merge');

  const result = runConstruct(args, { cwd: model.dir, log });

  if (result.status !== 0 || !existsSync(out)) throw new Error(`construct export failed: ${(result.stderr || result.stdout).trim().slice(0, 600)}`);

  return result.stdout.trim().split('\n')[0];
}

/**
 * Bakes the models that need it. `ids` limits the run; `force` rebakes fresh ones; `check` writes nothing and
 * reports what is not fresh. A model whose scene fails construct check keeps its previous file.
 */
export function bake(root, { ids = null, force = false, check = false, picks = {}, log = () => {} } = {}) {
  const all = listModels(root);
  const unknown = ids === null ? [] : ids.filter((id) => !all.some((m) => m.id === id));

  if (unknown.length > 0) throw new Error(`No model ${unknown.join(', ')} in ${MODELS_DIR}/ (known: ${all.map((m) => m.id).join(', ') || 'none'}).`);

  const selected = ids === null ? all : all.filter((m) => ids.includes(m.id));
  const status = new Map(modelStatus(root, picks).map((s) => [s.id, s]));
  const results = [];
  let toolchain = null;

  for (const model of selected) {
    const current = status.get(model.id);

    if (current.state === 'invalid') {
      results.push({ id: model.id, outcome: 'failed', reason: current.error });
      continue;
    }

    if (current.state === 'fresh' && !force) {
      results.push({ id: model.id, outcome: 'fresh', levels: current.levels });
      continue;
    }

    if (check) {
      results.push({ id: model.id, outcome: current.state });
      continue;
    }

    const started = Date.now();
    const options = bakeOptions(model, picks);
    const work = join(ensureStateDir(root), 'bake', model.id);

    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });

    try {
      let input = model.source;
      let exported = null;
      let warnings = 0;

      if (model.kind === 'construct') {
        const report = constructCheck(model, log);

        if (report.ok !== true || report.errors > 0) {
          results.push({ id: model.id, outcome: 'failed', reason: `construct check: ${report.errors} error(s)`, repair: report.repair_text ?? null });
          continue;
        }

        warnings = report.warnings ?? 0;
        input = join(work, 'raw.glb');
        exported = constructExport(model, options, input, log);
      }

      toolchain ??= ensureBakeToolchain({ log });

      // Images go straight to their shared folder beside the final glb; the glb itself is moved there once it is complete.
      const job = { input, output: join(work, 'baked.glb'), textures: join(dirname(model.output), 'textures'), inputHash: inputHash(model, picks), ...options };
      const jobFile = join(work, 'job.json');

      writeFileSync(jobFile, JSON.stringify(job));

      const ran = spawnSync(process.execPath, [join(toolchain, 'bake.mjs'), jobFile], { cwd: toolchain, encoding: 'utf8' });

      if (ran.status !== 0) throw new Error(`bake step failed: ${(ran.stderr || ran.stdout).trim().slice(0, 600)}`);

      const report = JSON.parse(ran.stdout.trim().split('\n').pop());

      mkdirSync(dirname(model.output), { recursive: true });
      renameSync(job.output, model.output);
      results.push({ id: model.id, outcome: 'baked', ms: Date.now() - started, bytes: statSync(model.output).size, warnings, exported, ...report });
    } catch (error) {
      results.push({ id: model.id, outcome: 'failed', reason: error.message });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  if (!check && results.some((r) => r.outcome === 'baked')) {
    const removed = pruneTextures(root);

    if (removed.length > 0) log(`Removed ${removed.length} shared texture(s) no baked model uses any more.`);
  }

  return results;
}

function kb(bytes) {
  return `${Math.round(bytes / 1024).toLocaleString('en')} KB`;
}

/** What a baked model weighs: its glb, plus the shared textures it points at (and how many this bake wrote). */
export function modelSize(r) {
  const textures = r.sharedTextures ?? [];

  if (textures.length === 0) return kb(r.bytes);

  let bytes = 0;
  let written = 0;

  for (const t of textures) {
    bytes += t.bytes;
    if (t.written) written++;
  }

  return `glb ${kb(r.bytes)} + ${textures.length} texture${textures.length === 1 ? '' : 's'} ${kb(bytes)} (${written === 0 ? 'all shared' : `${written} new`})`;
}

export function formatBake(results, root) {
  if (results.length === 0) return `No models in ${MODELS_DIR}/: a model is a folder models/<id>/ with a source: a library model (forge model fetch) or a source.glb.`;

  const lines = [];

  for (const r of results) {
    const file = join(BAKED_DIR, `${r.id}.glb`);

    if (r.outcome === 'fresh') lines.push(`up to date  ${r.id}  (${file})`);
    else if (r.outcome === 'missing' || r.outcome === 'stale') lines.push(`${r.outcome.padEnd(10)}  ${r.id}  → run forge bake ${r.id}`);
    else if (r.outcome === 'failed') lines.push(`FAILED      ${r.id}: ${r.reason}${r.repair ? `\n${r.repair}` : ''}\n            the previous ${file} is kept`);
    else {
      const levels = r.levels.map((l, i) => `LOD${i} ${l.triangles.toLocaleString('en')}`).join(' · ');

      lines.push(`baked       ${r.id}  ${file}  ${modelSize(r)}  ${r.use}  triangles ${levels}  draw calls ${r.drawCallsPerLevel ?? 'per node'}  ${r.ms} ms`);
      for (const note of r.notes ?? []) lines.push(`            ${note}`);
      if (r.warnings > 0) lines.push(`            construct check: ${r.warnings} warning(s) (forge construct check ${relative(root, join(root, MODELS_DIR, r.id, 'scene.json'))})`);
    }
  }

  return lines.join('\n');
}
