# Renderer: WebGPURenderer or WebGLRenderer

## Facts (three r186)

- `WebGPURenderer` (`three/webgpu`) has two backends: native WebGPU, and WebGL2 when WebGPU or an adapter is missing (`forceWebGL: true` forces it). Same scene code for both.
- Materials are node materials. Built-in materials (`MeshStandardMaterial`...) are converted automatically; custom shading is written in **TSL** (`three/tsl`), which compiles to WGSL or GLSL. GLSL `ShaderMaterial`, `RawShaderMaterial` and `onBeforeCompile` do not run.
- Post-processing: `RenderPipeline` (renamed from `PostProcessing` in r183; the old name still works with a deprecation warning) with TSL display nodes from `three/addons/tsl/display/` (BloomNode, FXAANode, SMAANode, GTAONode, SSGINode...). `EffectComposer` is WebGL-only.
- Compute: `Fn(...)().compute(count)` with `renderer.compute()` / `computeAsync()`. In the forge lab a TSL compute particle system (200k sprites) ran on both backends on the same GPU: about 1.3 ms GPU on WebGPU, 2.0 ms on WebGL2.
- WGSL is stricter than GLSL: `smoothstep(low, high, x)` with `low > high` is undefined in WGSL (it happened to work in GLSL). Write `1 - smoothstep(0, 0.5, d)` instead of `smoothstep(0.5, 0, d)`.
- Integrated motion (velocity += ...) in compute must be stable at any frame rate; a demo that looked fine at 1 fps on a software GPU diverged in one second at 60 fps on real hardware. Prefer closed forms of time, or a fixed step.
- `await renderer.init()` before reading `renderer.backend` or capabilities; `renderer.setAnimationLoop` handles init and XR.
- `renderer.info` counters reset in the animation loop: stepping frames manually accumulates them.
- Timestamps: `trackTimestamp: true` enables GPU timing where `timestamp-query` exists; @three.ez/stats reads it.
- `three.core.js` is shared by `three` and `three/webgpu` since r171: importing core classes from `three` in a WebGPU app does not duplicate the library.

## Choose WebGLRenderer when

- existing GLSL, `onBeforeCompile` patches or an EffectComposer chain must keep working;
- WebXR is a hard requirement and you need the most mature path (XR on WebGPURenderer runs through its WebGL2 backend and is newer: verify on target devices);
- a dependency you cannot replace only supports WebGLRenderer.

Otherwise WebGPURenderer: one codebase, WebGPU where available, compute and TSL.

## Testing consequences

- Headless Chromium with `--enable-unsafe-webgpu --enable-features=Vulkan --use-angle=vulkan` can get a real WebGPU adapter (on the machine this plugin was built on: the AMD RDNA 3 GPU through Vulkan); without those flags it runs the WebGL2 fallback, often on a software GPU. Log the backend in every test and measurement.
- With those flags but no GPU (CI runners, containers) Chromium offers a SwiftShader adapter (`adapter.info.isFallbackAdapter`) that renders but cannot back a canvas swap chain: the first present loses the WebGPU context, and pending `mapAsync` (timestamp queries) and `popErrorScope` calls reject with "Instance dropped". The scaffold's `createRenderer` runs the WebGL2 backend on a fallback adapter.
- The fallback never certifies WebGPU and vice versa: behavior differs (BatchedMesh draw counts, precision, limits).

## Lab

`renderer`: shows the active backend, adapter features and limits, and the compute demo; "Force WebGL2" reloads on the fallback.
