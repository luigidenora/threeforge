import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checksFor, conflicts, modulesFor, normalizeProfile, recommend } from '../../catalog/engine.mjs';
import { CATALOG_DIR, TEMPLATES_DIR } from '../lib/paths.mjs';
import { RULES } from '../lib/detect.mjs';

const catalog = JSON.parse(readFileSync(join(CATALOG_DIR, 'decisions.json'), 'utf8'));
const pick = (profile, decided = {}) => recommend(catalog, profile, decided).picks;

test('every rule list ends with a catch-all and every pick names a real option', () => {
  for (const d of catalog.decisions) {
    assert.deepEqual(d.rules.at(-1).when, [], `${d.id} needs a final rule without conditions`);
    for (const r of d.rules) assert.ok(d.options.some((o) => o.id === r.pick), `${d.id}: rule picks unknown "${r.pick}"`);
    assert.ok(d.options.some((o) => o.id === d.default), `${d.id}: unknown default`);
  }
});

test('every module and check referenced by the catalog exists', () => {
  for (const d of catalog.decisions) {
    for (const o of d.options) {
      for (const m of o.modules) assert.doesNotThrow(() => readFileSync(join(TEMPLATES_DIR, 'modules', m, 'module.json')), `module ${m}`);
      for (const c of o.checks) assert.ok(RULES[c] !== undefined, `detector rule ${c}`);
    }
  }
});

test('every pinned package has an exact version', () => {
  for (const [name, version] of Object.entries(catalog.stack)) assert.match(version, /^\d+\.\d+\.\d+(-[\w.]+)?$/, name);
});

test('normalizeProfile fills defaults, clamps and filters', () => {
  const p = normalizeProfile(catalog, { copies: -5, dynamicShare: 3, needs: 'picking,flying,ground', kind: 'nope' });

  assert.equal(p.copies, 0);
  assert.equal(p.dynamicShare, 1);
  assert.deepEqual(p.needs, ['picking', 'ground']);
  assert.equal(p.kind, catalog.profile.kind.default);
});

test('few objects stay plain meshes with per-object culling', () => {
  const p = pick({ copies: 50 });

  assert.equal(p.repetition, 'meshes');
  assert.equal(p.culling, 'object');
});

test('a wide static world with many instances gets InstancedMesh2 and BVH culling', () => {
  const p = pick({ copies: 100000, uniqueGeometries: 2, worldScale: 'wide', dynamicShare: 0 });

  assert.equal(p.repetition, 'instanced-mesh2');
  assert.equal(p.culling, 'instanced-bvh');
});

test('many movers switch culling to linear', () => {
  assert.equal(pick({ copies: 100000, worldScale: 'wide', dynamicShare: 0.6 }).culling, 'instanced-linear');
});

test('BatchedMesh is recommended on WebGL for varied props, not for many props on WebGPU', () => {
  assert.equal(pick({ copies: 1200, uniqueGeometries: 40, legacyShaders: true }).repetition, 'batched-mesh');
  assert.equal(pick({ copies: 1200, uniqueGeometries: 40 }).repetition, 'instanced-mesh2');
  assert.equal(pick({ copies: 300, uniqueGeometries: 40 }).repetition, 'batched-mesh');
});

test('queries need a BVH, dynamics need Rapier', () => {
  const ground = pick({ needs: ['ground'] });
  const stacking = pick({ needs: ['picking', 'stacking'], queryMeshTriangles: 100 });

  assert.equal(ground.spatial, 'bvh');
  assert.equal(ground.physics, 'none');
  assert.equal(stacking.physics, 'rapier');
  assert.equal(stacking.spatial, 'raycaster');
});

test('legacy shaders or XR pick WebGLRenderer', () => {
  assert.equal(pick({ legacyShaders: true }).renderer, 'webgl');
  assert.equal(pick({ xr: true }).renderer, 'webgl');
  assert.equal(pick({}).renderer, 'webgpu');
});

test('a recorded decision wins and feeds later rules', () => {
  const result = recommend(catalog, { copies: 100000, worldScale: 'wide' }, { repetition: { choice: 'meshes', source: 'user' } });

  assert.equal(result.picks.repetition, 'meshes');
  assert.equal(result.picks.culling, 'object');
  assert.equal(result.results.find((r) => r.id === 'repetition').agrees, false);
});

test('conflicts are reported when per-instance culling lacks InstancedMesh2', () => {
  assert.equal(conflicts({ repetition: 'meshes', culling: 'instanced-bvh', lod: 'none' }).length, 1);
  assert.equal(conflicts({ repetition: 'instanced-mesh2', culling: 'instanced-bvh', lod: 'instanced-lod' }).length, 0);
});

test('modules and checks follow the picks', () => {
  const p = pick({ copies: 100000, worldScale: 'wide', trianglesPerObject: 5000, needs: ['ground', 'stacking'], look: 'bloom' });
  const modules = modulesFor(catalog, p);

  for (const m of ['core', 'stats', 'renderer-webgpu', 'instanced', 'lod', 'bvh', 'physics', 'post']) assert.ok(modules.includes(m), m);
  assert.ok(checksFor(catalog, p).includes('glsl-under-webgpu'));
});

test('set values tolerate spaces and booleans accept "1"/"0" strings (review finding)', () => {
  const p = normalizeProfile(catalog, { needs: 'picking, ground', xr: '1', legacyShaders: '0' });

  assert.deepEqual(p.needs, ['picking', 'ground']);
  assert.equal(p.xr, true);
  assert.equal(p.legacyShaders, false);
  assert.equal(pick({ needs: 'picking, ground' }).spatial, 'bvh');
});
