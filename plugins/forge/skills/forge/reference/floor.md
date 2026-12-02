# The floor: three.js / WebGPU code that ships

Read before writing or editing app code. The detector (`forge check`, and the PostToolUse hook) catches the mechanical part; the rest is on you.

## Hot paths

Hot = anything reached from `update`, `fixedUpdate`, `render`, `onBeforeRender`, animation-loop callbacks, per-instance loops.

- No allocation: no `new Vector3/Matrix4/Quaternion/Color/Box3/Raycaster`, no `.clone()`, no object or array literals, no closures, no spread or destructuring of new objects. Preallocate as class fields; reuse with `.set()`/`.copy()`.
- No geometry, material, texture, render target or mesh creation. Create in `init()`, change properties per frame.
- No scene traversal (`traverse`, `getObjectByName`): cache references in `init()`.
- Indexed `for` loops with a precomputed length; no `forEach`/`map`/`filter` (ESLint enforces it in `src/`).
- Per-instance data in typed arrays; write matrices with `setMatrixAt` from preallocated math objects.
- Raycast explicit lists, at most once per frame per purpose, only when the input changed; `firstHitOnly` with three-mesh-bvh.

## Lifecycle

- Every geometry, material, texture, render target, controls object and event listener is registered in `app.disposables` (or disposed by the system that owns it in `dispose()`).
- Loaded glTF content is disposed when it leaves the scene (geometries, materials, textures, including KTX2 textures).
- Models are files: loaded from `public/models/<id>.glb` with `loadBakedModel`, never assembled from primitives, compiled from a source or simplified at runtime (detector: `runtime-model-build`, `runtime-simplify`). After editing a model source, `forge bake` before previewing or testing.
- `dispose()` is idempotent; disposing twice must not throw.

## Renderer

- Renderer detection and renderer-specific calls live only in `src/core/renderer.ts` (and renderer-variant systems like post).
- **WebGPURenderer**: `import ... from 'three/webgpu'` for renderer classes, TSL from `three/tsl`. No GLSL `ShaderMaterial`/`RawShaderMaterial`, no `onBeforeCompile` (write node materials in TSL), no `EffectComposer` (use `RenderPipeline`; `PostProcessing` was renamed in r183). Drive frames with `renderer.setAnimationLoop`. `await renderer.init()` before reading capabilities.
- **InstancedMesh2**: `await prepareInstancedRenderer(renderer)` (in the project: `ensureInstancedRenderer`) before constructing any. Exactly one prepared renderer per page.
- Pixel ratio is capped (`Math.min(devicePixelRatio, config.loop.maxPixelRatio)`).
- `renderer.info` counters on WebGPURenderer reset in the animation loop: when stepping frames by hand (tests), call `renderer.info.reset()` before the measured frame.
- The WebGL2 fallback never certifies WebGPU, and native WebGPU behaves differently in places (BatchedMesh issues one draw per visible instance on WebGPU in r186). Name the backend of every measurement.

## Decisions

- Code implements the recorded decisions. If a task needs a different option, stop and route through `decide`; never add a physics engine, a second renderer path or a different repetition strategy silently.
- Numbers belong in `src/config.ts`, not as literals scattered through systems.

## Correctness reflexes the detector cannot see

- After changing instance transforms a lot, recompute `computeBoundingSphere()` (whole-mesh culling) and keep the BVH valid (`autoUpdateBVH`, or rebuild after bulk edits).
- Matrices: objects with `matrixAutoUpdate = false` need `updateMatrix()` after edits; parents need `updateMatrixWorld()` before reading world positions outside the render.
- Color management: textures with color data are `SRGBColorSpace`; data textures (normal, roughness) stay linear.
- Fixed step: physics steps only in `fixedUpdate`; rendering interpolates or copies, never steps.
- Transparent instances need sorting (`sortObjects`) and usually `depthWrite = false`.
- Async init order: WASM modules (`RAPIER.init()`) and `prepareInstancedRenderer` are awaited before use, in `init()`, never lazily in the frame.

## Never

- Claim a speedup without a before/after measurement on the same backend.
- Mock the GPU to certify rendering.
- Leave a detector `error` in place without a recorded reason.
