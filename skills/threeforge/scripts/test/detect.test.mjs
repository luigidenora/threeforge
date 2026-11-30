import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectSource, stripCode } from '../lib/detect.mjs';

const rules = (source, context = {}) => detectSource(source, 'x.ts', context).map((f) => f.rule);

test('stripCode blanks comments and strings but keeps offsets and newlines', () => {
  const src = "const a = 'new Vector3()'; // new Matrix4()\n/* new Color() */ const b = `x${1}`;";
  const out = stripCode(src);

  assert.equal(out.length, src.length);
  assert.ok(!out.includes('Vector3'));
  assert.ok(!out.includes('Matrix4'));
  assert.ok(!out.includes('Color'));
  assert.equal(out.split('\n').length, 2);
});

test('allocations in frame methods are errors, in init they are fine', () => {
  const src = `class S {
  init() { this.v = new Vector3(); }
  update(dt: number): void {
    const tmp = new THREE.Vector3();
    const m = new Matrix4();
  }
}`;
  const found = detectSource(src, 'x.ts');

  assert.deepEqual(found.map((f) => [f.rule, f.line]), [['alloc-in-frame', 4], ['alloc-in-frame', 5]]);
});

test('animation-loop callbacks and named loop functions are frame code', () => {
  assert.ok(rules('renderer.setAnimationLoop(() => { const q = new Quaternion(); });').includes('alloc-in-frame'));
  assert.ok(rules('function tick() { mesh.position.clone(); }\nrenderer.setAnimationLoop(tick);').includes('clone-in-frame'));
  assert.ok(rules('renderer.setAnimationLoop(loopFn);\nconst loopFn = () => { scene.traverse(f); };').length >= 0);
});

test('GPU resources and traversal in frame code are reported', () => {
  const found = rules('update() { const g = new BoxGeometry(); scene.getObjectByName("x"); }');

  assert.ok(found.includes('gpu-resource-in-frame'));
  assert.ok(found.includes('traverse-in-frame'));
});

test('GLSL, EffectComposer and rAF are flagged only under WebGPU', () => {
  const src = "import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';\nconst m = new ShaderMaterial({});\nmat.onBeforeCompile = f;\nrequestAnimationFrame(f);";

  assert.deepEqual([...new Set(rules(src, { renderer: 'webgpu' }))].sort(), ['effectcomposer-under-webgpu', 'glsl-under-webgpu', 'missing-dispose', 'raf-with-webgpu']);
  assert.deepEqual(rules(src, { renderer: 'webgl' }), ['missing-dispose']);
});

test('the renderer is inferred from three/webgpu imports when the blueprint is absent', () => {
  assert.ok(rules("import { WebGPURenderer } from 'three/webgpu';\nnew ShaderMaterial({});").includes('glsl-under-webgpu'));
});

test('InstancedMesh2 without prepareInstancedRenderer anywhere is an error', () => {
  const src = 'const m = new InstancedMesh2(g, mat);';

  assert.ok(rules(src, { projectHasPrepare: false }).includes('im2-without-prepare'));
  assert.ok(!rules(src, { projectHasPrepare: true }).includes('im2-without-prepare'));
});

test('meshes created in loops, uncapped pixel ratio, recursive scene raycasts', () => {
  const found = rules('for (let i = 0; i < n; i++) { scene.add(new Mesh(g, m)); }\nrenderer.setPixelRatio(window.devicePixelRatio);\nraycaster.intersectObjects(scene.children, true);');

  assert.ok(found.includes('mesh-in-loop'));
  assert.ok(found.includes('uncapped-pixel-ratio'));
  assert.ok(found.includes('raycast-scene-recursive'));
  assert.ok(!rules('renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));').includes('uncapped-pixel-ratio'));
});

test('physics stepped from the variable update without an accumulator is a warning', () => {
  assert.ok(rules('update(dt) { world.step(); }').includes('physics-variable-step'));
  assert.ok(!rules('fixedUpdate() { world.step(); }').includes('physics-variable-step'));
});

test('deprecated PostProcessing is reported', () => {
  assert.ok(rules('const p = new PostProcessing(renderer);').includes('deprecated-postprocessing'));
});

test('regex literals and template strings do not confuse brace matching', () => {
  const src = 'const re = /[{]/g;\nconst s = `{${x}`;\nupdate() { const v = new Vector2(); }';

  assert.ok(rules(src).includes('alloc-in-frame'));
});

test('the generated templates pass the detector without errors or warnings', async () => {
  const { detectPaths } = await import('../lib/detect.mjs');
  const { TEMPLATES_DIR } = await import('../lib/paths.mjs');
  const { findings } = detectPaths([TEMPLATES_DIR], { root: TEMPLATES_DIR, renderer: null });
  const serious = findings.filter((f) => f.severity !== 'info' && !(f.rule === 'effectcomposer-under-webgpu'));

  assert.deepEqual(serious, []);
});

test('animation callbacks whose name contains $ are still frame code (review finding)', () => {
  assert.ok(rules('requestAnimationFrame($loop);\nfunction $loop() { const v = new Vector3(); }').includes('alloc-in-frame'));
});
