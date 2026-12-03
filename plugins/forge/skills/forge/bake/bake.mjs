// forge bake step 2: a raw glb (Construct export or editor file) → the compressed glb an app loads.
// Runs from the forge cache next to its pinned node_modules. Input: one job as JSON (argv[2] is its path).
// Output: the glb at job.output, its images beside it in textures/<content hash>.<ext> (shared by every model that
// uses the same image), and a JSON report on stdout. Deterministic: the same job writes the same bytes.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join as joinPath } from 'node:path';
import { Format, Logger, NodeIO, Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { clearNodeTransform, dedup, flatten, join, prune, quantize, reorder, unpartition, weld } from '@gltf-transform/functions';
import { simplifyGeometry, simplifyGeometryLOD, simplifyReady } from '@three.ez/simplify-geometry';
import draco3d from 'draco3dgltf';
import { MeshoptEncoder } from 'meshoptimizer';
import { BufferAttribute, BufferGeometry } from 'three';
import { cardLevel as cardLevelArrays, cardPlan, isCardShape } from './cards.mjs';

const job = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const notes = [];

await MeshoptEncoder.ready;

// Draco is read (Smithsonian and other libraries ship it) and never written: the output is meshopt.
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'draco3d.decoder': await draco3d.createDecoderModule() });
const doc = (await io.read(job.input)).setLogger(new Logger(Logger.Verbosity.ERROR));
const root = doc.getRoot();
const scene = root.getDefaultScene() ?? root.listScenes()[0];

for (const ext of root.listExtensionsUsed()) if (ext.extensionName === 'KHR_draco_mesh_compression') ext.dispose();

function triangles(document) {
  let count = 0;

  for (const mesh of document.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const indices = prim.getIndices();
      const position = prim.getAttribute('POSITION');

      count += Math.floor((indices === null ? position.getCount() : indices.getCount()) / 3);
    }
  }

  return count;
}

function dropExtension(name) {
  for (const ext of root.listExtensionsUsed()) if (ext.extensionName === name) ext.dispose();
}

/* ---------- strip what the use does not need ---------- */

if (job.use !== 'animated') for (const animation of root.listAnimations()) animation.dispose();

for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    // Construct's build phase drives its assembly reveal; an app that is not replaying it pays for it per vertex.
    if (prim.getAttribute('_PHASE') !== null) prim.setAttribute('_PHASE', null);
    // Line art and points (wire, motes) are not part of a solid model.
    if (prim.getMode() !== Primitive.Mode.TRIANGLES) prim.dispose();
  }
}

if (job.glass === 'alpha') {
  // Transmission costs three.js an extra opaque pass per frame; repeated props get the blended base colour instead.
  let changed = 0;

  for (const material of root.listMaterials()) {
    if (material.getExtension('KHR_materials_transmission') === null) continue;
    material.setExtension('KHR_materials_transmission', null);
    material.setExtension('KHR_materials_ior', null);
    if (material.getAlphaMode() === 'OPAQUE') {
      const [r, g, b] = material.getBaseColorFactor();

      material.setBaseColorFactor([r, g, b, 0.35]);
    }
    material.setAlphaMode('BLEND');
    changed++;
  }

  if (changed > 0) {
    dropExtension('KHR_materials_transmission');
    dropExtension('KHR_materials_ior');
    notes.push(`${changed} glass material(s) baked as alpha blend instead of transmission`);
  }
}

/* ---------- authored LOD levels: kept as they are ---------- */

// A source that brings its own levels (root nodes LOD0, LOD1, ... or Name_LOD0, Name_LOD1, ...) is never re-simplified.
function authoredLevels() {
  const children = scene.listChildren();
  const levelOf = (node) => {
    const match = /(?:^|[_.\-])LOD(\d+)$/i.exec(node.getName());

    return match === null ? -1 : Number(match[1]);
  };

  if (children.length < 2 || children.some((child) => levelOf(child) < 0)) return null;

  const groups = new Map();

  for (const child of children) {
    const level = levelOf(child);

    if (!groups.has(level)) groups.set(level, []);
    groups.get(level).push(child);
  }

  if (groups.size < 2 || !groups.has(0)) return null;

  return [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([, nodes]) => nodes);
}

const authored = job.use === 'animated' ? null : authoredLevels();
let levelGroups = null;

if (authored !== null) {
  levelGroups = authored.map((nodes, i) => {
    const group = doc.createNode(`LOD${i}`);

    for (const node of nodes) {
      scene.removeChild(node);
      group.addChild(node);
    }

    scene.addChild(group);

    return group;
  });
  notes.push(`kept the ${authored.length} LOD levels the source brings; nothing simplified`);
}

/* ---------- shape the hierarchy for its use ---------- */

if (job.use === 'instanced' || job.use === 'static') {
  // One mesh per material, transforms in the vertices: an instanced source is handed straight to InstancedMesh2,
  // so nothing may live in a node transform.
  if (levelGroups === null) {
    await doc.transform(flatten());
    for (const node of root.listNodes()) if (node.getMesh() !== null) clearNodeTransform(node);
  } else {
    for (const group of levelGroups) {
      const meshNodes = [];

      group.traverse((node) => {
        if (node.getMesh() !== null) meshNodes.push([node, node.getWorldMatrix()]);
      });

      for (const [node, world] of meshNodes) {
        node.setMatrix(world);
        group.addChild(node);
      }

      group.setMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      for (const [node] of meshNodes) clearNodeTransform(node);
    }
  }

  await doc.transform(join({ keepNamed: false }));
}

await doc.transform(dedup(), weld());

for (const node of root.listNodes()) {
  const mesh = node.getMesh();

  if (mesh === null || job.use === 'animated') continue;

  const material = mesh.listPrimitives()[0]?.getMaterial();
  const name = material?.getName() || mesh.getName() || 'mesh';

  mesh.setName(name);
  node.setName(name);
}

/* ---------- generated LOD levels: @three.ez/simplify-geometry, once here instead of at every load ---------- */

function meshTriangles(nodes) {
  let count = 0;

  for (const top of nodes) {
    top.traverse((node) => {
      for (const prim of node.getMesh()?.listPrimitives() ?? []) count += Math.floor((prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION').getCount()) / 3);
    });
  }

  return count;
}

const levels = levelGroups === null
  ? [{ ratio: 1, triangles: triangles(doc) }]
  : levelGroups.map((group, i) => ({ ratio: i === 0 ? 1 : null, triangles: meshTriangles([group]) }));

// Below this a simplified level saves fewer triangles than its extra draw call costs. An instanced model is drawn
// thousands of times (a grass tuft, a pebble), so its levels pay off much sooner than a single object's.
const MIN_LOD_TRIANGLES = job.use === 'instanced' ? 100 : 300;
const wantsLod = levelGroups === null && Array.isArray(job.lod) && job.lod.length > 0 && job.use !== 'animated';
const THREE_NAME = { POSITION: 'position', NORMAL: 'normal', TANGENT: 'tangent', TEXCOORD_0: 'uv', TEXCOORD_1: 'uv1', COLOR_0: 'color' };
const ACCESSOR_TYPE = { 1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4' };

function toThree(prim) {
  const geometry = new BufferGeometry();

  for (const semantic of prim.listSemantics()) {
    const accessor = prim.getAttribute(semantic);

    geometry.setAttribute(THREE_NAME[semantic] ?? semantic, new BufferAttribute(accessor.getArray(), accessor.getElementSize(), accessor.getNormalized()));
  }

  geometry.setIndex(new BufferAttribute(prim.getIndices().getArray(), 1));

  return geometry;
}

/** Whether the primitive's material samples a texture: only then do its UVs matter (Construct exports UVs without textures). */
function isTextured(prim) {
  const m = prim.getMaterial();

  return m !== null && (m.getBaseColorTexture() ?? m.getNormalTexture() ?? m.getMetallicRoughnessTexture() ?? m.getOcclusionTexture() ?? m.getEmissiveTexture()) !== null;
}

/** Attribute weights for the simplifier, naming only attributes the geometry has (it refuses a missing one, even at weight 0). */
function weightsFor(geometry, { normal, uv }) {
  const weights = {};

  if (normal > 0 && geometry.getAttribute('normal') !== undefined) weights.normal = normal;
  if (uv > 0 && geometry.getAttribute('uv') !== undefined) weights.uv = uv;

  return weights;
}

/** Card foliage (bake/cards.mjs): a textured, transparent material on many small separate pieces. */
function isCardFoliage(prim, geometry) {
  const m = prim.getMaterial();

  if (m === null || m.getAlphaMode() === 'OPAQUE' || m.getBaseColorTexture() === null) return false;

  return isCardShape(geometry.getIndex().array, geometry.getAttribute('position').count);
}

/** A level of card foliage as a geometry: whole cards kept, thinned and enlarged (bake/cards.mjs). */
function cardLevel(geometry, keepShare, scale, compensate = true) {
  const attributes = {};

  for (const [name, a] of Object.entries(geometry.attributes)) attributes[name] = { array: a.array, itemSize: a.itemSize, normalized: a.normalized };

  const level = cardLevelArrays({ index: geometry.getIndex().array, attributes }, keepShare, scale, compensate);
  const out = new BufferGeometry();

  for (const [name, a] of Object.entries(level.attributes)) out.setAttribute(name, new BufferAttribute(a.array, a.itemSize, a.normalized));
  out.setIndex(new BufferAttribute(level.index, 1));

  return { geometry: out, error: 0 };
}

function accessorFrom(attribute, buffer) {
  return doc.createAccessor().setType(ACCESSOR_TYPE[attribute.itemSize]).setArray(attribute.array).setNormalized(attribute.normalized).setBuffer(buffer);
}

/* ---------- triangle cap: a heavy source (a scan) is reduced once, here, before its levels are made ---------- */

if (Number.isInteger(job.maxTriangles) && levels[0].triangles > job.maxTriangles) {
  if (levelGroups !== null) {
    notes.push(`over the ${job.maxTriangles}-triangle cap, but the source brings its own LOD levels: kept as authored`);
  } else {
    await simplifyReady();

    const before = levels[0].triangles;
    const ratio = job.maxTriangles / before;
    let mode = 'regular';

    for (const node of scene.listChildren()) {
      for (const prim of node.getMesh()?.listPrimitives() ?? []) {
        const geometry = toThree(prim);
        const hasUv = isTextured(prim) && geometry.getAttribute('uv') !== undefined;
        const weights = weightsFor(geometry, { normal: hasUv ? 0.5 : 1, uv: hasUv ? 1 : 0 });
        const target = (geometry.getIndex().count / 3) * ratio;
        const cards = isCardFoliage(prim, geometry);
        let result = cards ? cardLevel(geometry, ratio, Math.min(1.25, 1 / Math.sqrt(ratio)), false) : simplifyGeometry(geometry, { ratio, error: 1, vertices: 'compact', optimizeMemory: false, attributes: weights });

        if (cards) mode = 'foliage cards thinned, regular elsewhere';

        if (!cards && result.geometry.getIndex().count / 3 > target * 1.3) {
          if (hasUv) {
            // Scans have fragmented UVs: the regular simplifier stops at every seam. Permissive collapses across
            // attribute discontinuities while keeping UV seams in place, so the texture never smears. Never sloppy
            // on a textured model: it ignores UVs and tears the texture apart.
            const permissive = simplifyGeometry(geometry, { ratio, error: 1, vertices: 'compact', optimizeMemory: false, attributes: weights, permissive: true, protectSeams: ['uv'] });

            if (permissive.geometry.getIndex().count >= 3 && permissive.geometry.getIndex().count < result.geometry.getIndex().count) {
              result = permissive;
              mode = 'permissive, UV seams kept';
            }
          } else {
            const sloppy = simplifyGeometry(geometry, { ratio, error: 1, sloppy: true, vertices: 'compact', optimizeMemory: false });

            if (sloppy.geometry.getIndex().count >= 3 && sloppy.geometry.getIndex().count < result.geometry.getIndex().count) {
              result = sloppy;
              mode = 'sloppy';
            }
          }
        }

        const buffer = root.listBuffers()[0] ?? doc.createBuffer();

        for (const semantic of prim.listSemantics()) prim.setAttribute(semantic, accessorFrom(result.geometry.getAttribute(THREE_NAME[semantic] ?? semantic), buffer));
        prim.setIndices(accessorFrom(result.geometry.getIndex(), buffer));
      }
    }

    levels[0].triangles = triangles(doc);
    notes.push(`LOD0 reduced from ${before.toLocaleString('en')} to ${levels[0].triangles.toLocaleString('en')} triangles (cap ${job.maxTriangles.toLocaleString('en')}, ${mode})`);
    if (levels[0].triangles > job.maxTriangles * 1.3) notes.push(`LOD0 stays above the cap: its UV seams cannot be collapsed without tearing the texture; pick a lighter model or raise maxTriangles`);
  }
}

if (wantsLod && levels[0].triangles < MIN_LOD_TRIANGLES) notes.push(`no LOD levels: ${levels[0].triangles} triangles is under ${MIN_LOD_TRIANGLES}, a level would cost more than it saves`);

if (wantsLod && levels[0].triangles >= MIN_LOD_TRIANGLES) {
  await simplifyReady();

  const meshNodes = scene.listChildren().filter((node) => node.getMesh() !== null);
  const simplified = [];
  const sloppyLevels = new Set();
  const permissiveLevels = new Set();
  let cardParts = 0;

  for (const node of meshNodes) {
    for (const prim of node.getMesh().listPrimitives()) {
      const geometry = toThree(prim);
      const textured = isTextured(prim) && geometry.getAttribute('uv') !== undefined;
      const weights = weightsFor(geometry, { normal: 1, uv: textured ? 0.5 : 0 });

      if (isCardFoliage(prim, geometry)) {
        const levelsOfCards = job.lod.map((ratio) => {
          const { keep, scale } = cardPlan(ratio);

          return cardLevel(geometry, keep, scale);
        });

        simplified.push({ node, prim, results: [{ geometry }, ...levelsOfCards] });
        cardParts++;
        continue;
      }

      // Far levels may deviate more: the error bound grows as the target ratio shrinks.
      const results = simplifyGeometryLOD(geometry, job.lod.map((ratio) => ({ ratio, error: Math.min(0.1, 0.005 / ratio) })), {
        // Each level gets its own compact vertex buffer: meshopt reorders every primitive for its own fetch order,
        // which compresses far better than levels sharing one buffer (measured: 182 KB vs 233 KB for the hero).
        vertices: 'compact',
        optimizeMemory: false,
        attributes: weights
      });

      // A model made of many separate shells (Construct builds parts as closed solids) cannot collapse far under a
      // topology-preserving simplifier. A level that misses its target by half or more is redone with the sloppy
      // simplifier, which merges disconnected parts; far levels are small on screen, where that is invisible.
      const baseTriangles = geometry.getIndex().count / 3;

      for (let k = 1; k < results.length; k++) {
        const ratio = job.lod[k - 1];

        if (results[k].geometry.getIndex().count / 3 <= baseTriangles * ratio * 1.5) continue;

        // Textured parts keep their UV seams (permissive); untextured ones may merge shells (sloppy).
        const retry = textured
          ? simplifyGeometry(geometry, { ratio, error: 1, vertices: 'compact', optimizeMemory: false, attributes: weights, permissive: true, protectSeams: ['uv'] })
          : simplifyGeometry(geometry, { ratio, error: 1, sloppy: true, vertices: 'compact', optimizeMemory: false });

        // A part simplified to nothing would leave an empty buffer: keep the regular level for it instead.
        if (retry.geometry.getIndex().count >= 3 && retry.geometry.getIndex().count < results[k].geometry.getIndex().count) {
          results[k] = retry;
          (textured ? permissiveLevels : sloppyLevels).add(k);
        }
      }

      simplified.push({ node, prim, results });
    }
  }

  // A level that does not drop a real share of the previous one costs memory and a draw call for nothing.
  const minSaving = job.minSaving ?? 0.3;
  const kept = [];
  let previous = levels[0].triangles;

  for (let k = 1; k <= job.lod.length; k++) {
    let count = 0;

    for (const entry of simplified) count += entry.results[k].geometry.getIndex().count / 3;

    if (count > previous * (1 - minSaving)) {
      notes.push(`LOD ratio ${job.lod[k - 1]} skipped: ${count} triangles vs ${previous} (saves less than ${Math.round(minSaving * 100)}%)`);
      continue;
    }

    kept.push(k);
    levels.push({ ratio: job.lod[k - 1], triangles: count });
    previous = count;
  }

  for (const k of sloppyLevels) if (kept.includes(k)) notes.push(`LOD ratio ${job.lod[k - 1]} simplified sloppy (the model is many separate shells)`);
  for (const k of permissiveLevels) if (kept.includes(k)) notes.push(`LOD ratio ${job.lod[k - 1]} simplified permissive, UV seams kept`);
  if (cardParts > 0 && kept.length > 0) notes.push(`${cardParts} foliage part(s): levels keep whole cards (thinned and enlarged), never simplified`);

  if (kept.length > 0) {
    const buffer = root.listBuffers()[0] ?? doc.createBuffer();
    const lod0 = doc.createNode('LOD0');

    for (const child of scene.listChildren()) {
      scene.removeChild(child);
      lod0.addChild(child);
    }

    scene.addChild(lod0);

    const groups = kept.map((_, i) => {
      const group = doc.createNode(`LOD${i + 1}`);

      scene.addChild(group);

      return group;
    });
    const levelMeshes = new Map();

    for (const { node, prim, results } of simplified) {
      const semantics = prim.listSemantics();

      kept.forEach((k, i) => {
        const key = `${i}:${node.getName()}`;

        if (!levelMeshes.has(key)) {
          const mesh = doc.createMesh(node.getName());

          groups[i].addChild(doc.createNode(node.getName()).setMesh(mesh));
          levelMeshes.set(key, mesh);
        }

        const level = results[k].geometry;
        const previous = results[kept[i - 1] ?? 0].geometry;

        // Nothing left, or nothing simplified for this part at this level: the part keeps its previous level.
        if (level.getIndex().count < 3 || level.getIndex().count >= previous.getIndex().count) return;

        const levelPrim = doc.createPrimitive().setMaterial(prim.getMaterial()).setIndices(accessorFrom(level.getIndex(), buffer));

        for (const semantic of semantics) levelPrim.setAttribute(semantic, accessorFrom(level.getAttribute(THREE_NAME[semantic] ?? semantic), buffer));
        levelMeshes.get(key).addPrimitive(levelPrim);
      });
    }
  }
}

/* ---------- compress ---------- */

await doc.transform(
  unpartition(),
  dedup(),
  prune({ keepExtras: true }),
  reorder({ encoder: MeshoptEncoder, target: 'size' }),
  // Instanced sources keep float positions: InstancedMesh2 takes the geometry without its node, and every level
  // must stay inside the base geometry's bounds. Everything else shares one quantization volume, so every level
  // is dequantized by the same transform.
  job.use === 'instanced' ? quantize({ pattern: /^(NORMAL|TANGENT|TEXCOORD_\d+|COLOR_\d+)$/ }) : quantize({ quantizationVolume: 'scene' })
);

// Meshopt compression of what is there. gltf-transform's meshopt() would quantize every attribute again, positions
// included, with a volume per mesh: that breaks both rules above.
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });

const textures = root.listTextures();

if (textures.length > 0) {
  notes.push(`${textures.length} texture(s) in public/models/textures/, one file per image shared by every model that uses it, kept as ${[...new Set(textures.map((t) => t.getMimeType()))].join('/')}: KTX2 needs the KTX-Software CLI, which forge does not install`);
}

scene.setExtras({ ...scene.getExtras(), forge: { input: job.inputHash, use: job.use, levels } });

/* ---------- write: geometry in the glb, each image once in textures/ ---------- */

const EXTENSION = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/ktx2': 'ktx2', 'image/avif': 'avif' };
const shared = [];

/** Writes a content-named file unless it is already there (same name, same bytes); true when it was written. */
function writeOnce(file, bytes) {
  if (existsSync(file)) return false;

  const temp = `${file}.${process.pid}.tmp`;

  writeFileSync(temp, bytes);
  renameSync(temp, file);

  return true;
}

/** A GLB from a JSON document whose first buffer is the binary chunk (images are external, by URI). */
function packGlb(json, bin) {
  const pad = (length) => (4 - (length % 4)) % 4;
  const jsonBytes = Buffer.from(JSON.stringify(json));
  const jsonChunk = Buffer.concat([jsonBytes, Buffer.alloc(pad(jsonBytes.length), 0x20)]);
  const binChunk = Buffer.concat([Buffer.from(bin), Buffer.alloc(pad(bin.byteLength), 0)]);
  const header = Buffer.alloc(12);
  const jsonHeader = Buffer.alloc(8);
  const binHeader = Buffer.alloc(8);

  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);

  return Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);
}

if (textures.length === 0) {
  await io.write(job.output, doc);
} else {
  // Libraries ship the same leaves, bark and rock textures in every model of a kit: written once by content, the
  // browser downloads, decodes and uploads each image once (the app's loader shares textures by URL).
  const folder = job.textures ?? joinPath(dirname(job.output), 'textures');

  mkdirSync(folder, { recursive: true });

  for (const texture of textures) {
    const image = texture.getImage();
    const extension = EXTENSION[texture.getMimeType()] ?? 'bin';
    const name = `${createHash('sha256').update(image).digest('hex').slice(0, 16)}.${extension}`;

    const written = writeOnce(joinPath(folder, name), image);

    texture.setURI(`textures/${name}`);
    shared.push({ uri: `textures/${name}`, bytes: image.byteLength, written });
  }

  const { json, resources } = await io.writeJSON(doc, { format: Format.GLTF });
  const main = json.buffers[0];
  const bin = resources[main.uri];

  delete main.uri;
  for (const image of json.images ?? []) if (resources[image.uri] === undefined) throw new Error(`image ${image.uri} has no data`);
  writeFileSync(job.output, packGlb(json, bin));
}

const materials = root.listMaterials().length;

process.stdout.write(`${JSON.stringify({
  use: job.use,
  levels,
  materials,
  drawCallsPerLevel: job.use === 'animated' ? null : materials,
  textures: textures.length,
  sharedTextures: shared,
  notes
})}\n`);
