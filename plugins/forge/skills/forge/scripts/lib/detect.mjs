/**
 * Static detector for three.js / WebGPU pitfalls. Heuristic by design: it strips comments and string
 * contents, finds frame functions and loop bodies by brace matching, and reports what it can prove
 * from the text. No dependencies, so the hook stays fast.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

export const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts'];
export const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.forge', '.vite', 'public']);

const FRAME_NAMES = ['update', 'tick', 'animate', 'render', 'loop', 'frame', 'onFrame', 'fixedUpdate', 'onBeforeRender', 'onAfterRender', 'step', 'draw'];
const FIXED_NAMES = ['fixedUpdate', 'step', 'fixedStep', 'physicsStep'];
const MATH_CLASSES = 'Vector2|Vector3|Vector4|Quaternion|Matrix3|Matrix4|Euler|Color|Box2|Box3|Sphere|Ray|Plane|Line3|Triangle|Raycaster|Frustum|Spherical|Cylindrical';
const GPU_CLASSES = '\\w*Geometry|\\w*Material|\\w*Texture|WebGLRenderTarget|RenderTarget|Mesh|InstancedMesh|InstancedMesh2|BatchedMesh';

export const RULES = {
  'alloc-in-frame': { severity: 'error', fix: 'Hoist the object to a class field or module-level scratch created once, and reuse it with .set()/.copy().' },
  'gpu-resource-in-frame': { severity: 'error', fix: 'Create geometries, materials, textures and meshes once in init(); in the frame only change their properties.' },
  'clone-in-frame': { severity: 'warn', fix: '.clone() allocates every frame: copy into a preallocated object instead.' },
  'traverse-in-frame': { severity: 'warn', fix: 'Cache the objects you need in init() instead of walking the scene graph every frame.' },
  'physics-variable-step': { severity: 'warn', fix: 'Step the physics world from a fixed-step loop (accumulator), not from the variable frame update.' },
  'glsl-under-webgpu': { severity: 'error', fix: 'WebGPURenderer ignores GLSL ShaderMaterial and onBeforeCompile: write the shader as a TSL node material (three/tsl).' },
  'effectcomposer-under-webgpu': { severity: 'error', fix: 'EffectComposer is WebGL-only: use RenderPipeline with TSL nodes (three/webgpu, three/tsl).' },
  'deprecated-postprocessing': { severity: 'warn', fix: 'PostProcessing was renamed RenderPipeline in r183: use new RenderPipeline(renderer).' },
  'raf-with-webgpu': { severity: 'warn', fix: 'Drive WebGPURenderer with renderer.setAnimationLoop(): it waits for backend init and supports XR.' },
  'uncapped-pixel-ratio': { severity: 'warn', fix: 'Cap the pixel ratio: renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)).' },
  'mesh-in-loop': { severity: 'warn', fix: 'Meshes created in a loop are one draw call each: use InstancedMesh2 (same geometry) or BatchedMesh (different geometries).' },
  'raycast-scene-recursive': { severity: 'warn', fix: 'Raycast against an explicit list of pickable meshes, accelerated with three-mesh-bvh, not the whole scene recursively.' },
  'im2-without-prepare': { severity: 'error', fix: 'Await prepareInstancedRenderer(renderer) once before constructing any InstancedMesh2.' },
  'runtime-simplify': { severity: 'error', fix: 'LOD levels are baked into the model file by forge bake (@three.ez/simplify-geometry, once per model change): load them with loadBakedModel() and never simplify at runtime. Set the ratios in models/<id>/bake.json.' },
  'runtime-model-build': { severity: 'error', fix: 'Models are files: load the baked public/models/<id>.glb with loadBakedModel(). Never import or fetch a model source (models/<id>/scene.json, source.glb) or the Construct runtime in app code.' },
  'missing-dispose': { severity: 'info', fix: 'This file creates GPU resources and never disposes them: register them in the app DisposeBag.' }
};

/** Replaces comments and string contents with spaces, keeping newlines and offsets. */
export function stripCode(source) {
  const out = source.split('');
  const n = source.length;
  let i = 0;
  let lastSignificant = '';

  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ';
  };

  while (i < n) {
    const c = source[i];
    const next = source[i + 1];

    if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? n : end;

      blank(i, stop);
      i = stop;
      continue;
    }

    if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;

      blank(i, stop);
      i = stop;
      continue;
    }

    if (c === '"' || c === '\'' || c === '`') {
      const stop = skipString(source, i, c);

      blank(i + 1, stop - 1);
      i = stop;
      lastSignificant = c;
      continue;
    }

    if (c === '/' && isRegexStart(lastSignificant)) {
      const stop = skipRegex(source, i);

      blank(i + 1, stop - 1);
      i = stop;
      lastSignificant = '/';
      continue;
    }

    if (!/\s/.test(c)) lastSignificant = c;
    i++;
  }

  return out.join('');
}

function skipString(source, start, quote) {
  let i = start + 1;

  while (i < source.length) {
    const c = source[i];

    if (c === '\\') {
      i += 2;
      continue;
    }

    if (c === quote) return i + 1;
    if (c === '\n' && quote !== '`') return i;
    i++;
  }

  return source.length;
}

function isRegexStart(prev) {
  return prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev);
}

function skipRegex(source, start) {
  let i = start + 1;
  let inClass = false;

  while (i < source.length) {
    const c = source[i];

    if (c === '\\') {
      i += 2;
      continue;
    }

    if (c === '\n') return i;
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) return i + 1;
    i++;
  }

  return source.length;
}

/** Index of the brace closing the one at `open`, or the end of the code. */
function matchBrace(code, open) {
  let depth = 0;

  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}' && --depth === 0) return i;
  }

  return code.length;
}

function lineAt(code, index) {
  let line = 1;

  for (let i = 0; i < index; i++) if (code[i] === '\n') line++;

  return line;
}

/** Bodies of functions that run every frame: named frame methods and animation-loop callbacks. */
export function frameBodies(code) {
  const names = new Set(FRAME_NAMES);
  const loopCall = /\b(?:setAnimationLoop|requestAnimationFrame)\s*\(\s*(?:this\.)?([A-Za-z_$][\w$]*)\s*[,)]/g;
  let m;

  while ((m = loopCall.exec(code)) !== null) names.add(m[1]);

  // Identifiers may contain `$`, which is special in a RegExp.
  const list = [...names].map((n) => n.replace(/\$/g, '\\$')).join('|');
  const heads = [
    new RegExp(`\\bfunction\\s+(${list})\\s*\\([^)]*\\)[^{;]*\\{`, 'g'),
    new RegExp(`(?:^|[\\s;{}])(?:(?:public|private|protected|static|override|async)\\s+)*(${list})\\s*\\([^)]*\\)\\s*(?::\\s*[^={;]+)?\\{`, 'gm'),
    new RegExp(`\\b(${list})\\s*[:=]\\s*(?:async\\s*)?(?:function\\s*)?\\([^)]*\\)\\s*(?::\\s*[^={;]+)?(?:=>)?\\s*\\{`, 'g'),
    /\b(setAnimationLoop|requestAnimationFrame)\s*\(\s*(?:async\s*)?(?:function\s*\w*\s*)?\(?[^)]*\)?\s*(?:=>)?\s*\{/g
  ];
  const bodies = [];
  const seen = new Set();

  for (let h = 0; h < heads.length; h++) {
    const re = heads[h];

    while ((m = re.exec(code)) !== null) {
      const open = m.index + m[0].length - 1;

      if (seen.has(open)) continue;
      seen.add(open);
      bodies.push({ name: m[1], start: open, end: matchBrace(code, open) });
    }
  }

  return bodies;
}

/** Index of the parenthesis closing the one at `open`. */
function matchParen(code, open) {
  let depth = 0;

  for (let i = open; i < code.length; i++) {
    if (code[i] === '(') depth++;
    else if (code[i] === ')' && --depth === 0) return i;
  }

  return code.length;
}

/** Bodies of for/while loops (braced or single statement) and array-callback loops (the call's arguments). */
function loopBodies(code) {
  const bodies = [];
  const re = /\b(?:for|while)\s*\(|\.(?:forEach|map|flatMap)\s*\(/g;
  let m;

  while ((m = re.exec(code)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = matchParen(code, open);

    if (m[0].startsWith('.')) {
      bodies.push({ start: open, end: close });
      continue;
    }

    let next = close + 1;

    while (next < code.length && /\s/.test(code[next])) next++;

    if (code[next] === '{') {
      bodies.push({ start: next, end: matchBrace(code, next) });
    } else {
      const end = code.indexOf(';', next);

      bodies.push({ start: next, end: end === -1 ? code.length : end });
    }
  }

  return bodies;
}

function scan(code, re, from, to, push) {
  re.lastIndex = from;
  let m;

  while ((m = re.exec(code)) !== null && m.index < to) push(m);
}

function inferRenderer(code, context) {
  if (context.renderer !== undefined && context.renderer !== null) return context.renderer;
  if (/['"]three\/webgpu['"]/.test(context.raw) || /\bWebGPURenderer\b/.test(code)) return 'webgpu';

  return null;
}

/**
 * Findings for one file. `context.renderer` ('webgpu' | 'webgl' | null) comes from the blueprint;
 * `context.projectHasPrepare` tells whether any project file calls prepareInstancedRenderer.
 */
export function detectSource(source, file = '<source>', context = {}) {
  const code = stripCode(source);
  const findings = [];
  const renderer = inferRenderer(code, { ...context, raw: source });
  const add = (rule, index, message) => {
    findings.push({ rule, severity: RULES[rule].severity, file, line: lineAt(code, index), message, fix: RULES[rule].fix });
  };

  checkFrameBodies(code, add);
  checkLoops(code, add);
  checkFileLevel(code, source, renderer, context, add);

  return findings.sort((a, b) => a.line - b.line);
}

function checkFrameBodies(code, add) {
  const bodies = frameBodies(code);
  const hasAccumulator = /accumulat|fixedStep|FixedStepLoop/i.test(code);

  for (let i = 0; i < bodies.length; i++) {
    const { name, start, end } = bodies[i];

    scan(code, new RegExp(`\\bnew\\s+(?:THREE\\.)?(${MATH_CLASSES})\\s*\\(`, 'g'), start, end, (m) => {
      add('alloc-in-frame', m.index, `new ${m[1]}() inside "${name}", which runs every frame.`);
    });
    scan(code, new RegExp(`\\bnew\\s+(?:THREE\\.)?(${GPU_CLASSES})\\s*\\(`, 'g'), start, end, (m) => {
      add('gpu-resource-in-frame', m.index, `new ${m[1]}() inside "${name}", which runs every frame.`);
    });
    scan(code, /\.clone\s*\(\s*\)/g, start, end, (m) => add('clone-in-frame', m.index, `.clone() inside "${name}".`));
    scan(code, /\.(traverse|traverseVisible|getObjectByName|getObjectById|getObjectByProperty)\s*\(/g, start, end, (m) => {
      add('traverse-in-frame', m.index, `.${m[1]}() inside "${name}".`);
    });

    if (!FIXED_NAMES.includes(name) && !hasAccumulator) {
      scan(code, /\b\w*[wW]orld\.step\s*\(/g, start, end, (m) => {
        add('physics-variable-step', m.index, `world.step() inside "${name}" without a fixed-step accumulator.`);
      });
    }
  }
}

function checkLoops(code, add) {
  const loops = loopBodies(code);
  const reported = new Set();

  for (let i = 0; i < loops.length; i++) {
    // One mesh per THREE.LOD level is how LOD works, not a repetition problem.
    if (code.slice(loops[i].start, loops[i].end).includes('addLevel(')) continue;

    scan(code, /\bnew\s+(?:THREE\.)?Mesh\s*\(/g, loops[i].start, loops[i].end, (m) => {
      if (reported.has(m.index)) return;
      reported.add(m.index);
      add('mesh-in-loop', m.index, 'new Mesh() inside a loop.');
    });
  }
}

function checkFileLevel(code, source, renderer, context, add) {
  const each = (re, rule, message) => {
    re.lastIndex = 0;
    let m;

    while ((m = re.exec(code)) !== null) add(rule, m.index, typeof message === 'function' ? message(m) : message);
  };

  if (renderer === 'webgpu') {
    each(/\bnew\s+(?:THREE\.)?(ShaderMaterial|RawShaderMaterial)\s*\(/g, 'glsl-under-webgpu', (m) => `${m[1]} under WebGPURenderer.`);
    each(/\.onBeforeCompile\s*=/g, 'glsl-under-webgpu', 'onBeforeCompile under WebGPURenderer.');
    each(/\brequestAnimationFrame\s*\(/g, 'raf-with-webgpu', 'requestAnimationFrame with WebGPURenderer.');
    eachImport(source, /EffectComposer|UnrealBloomPass|\/postprocessing\/|^postprocessing$/, (index) => {
      add('effectcomposer-under-webgpu', index, 'WebGL post-processing imported under WebGPURenderer.');
    });
  }

  each(/\bnew\s+(?:THREE\.)?PostProcessing\s*\(/g, 'deprecated-postprocessing', 'new PostProcessing() (renamed RenderPipeline).');
  each(/setPixelRatio\s*\(\s*(?:window\.)?devicePixelRatio\s*\)/g, 'uncapped-pixel-ratio', 'Pixel ratio follows devicePixelRatio without a cap.');
  each(/\bintersectObjects?\s*\(\s*(?:this\.)?(?:\w+\.)*scene(?:\.children)?\s*,\s*true/g, 'raycast-scene-recursive', 'Recursive raycast against the whole scene.');

  if (/\bnew\s+InstancedMesh2\s*\(/.test(code) && !/prepareInstancedRenderer/.test(code) && context.projectHasPrepare === false) {
    each(/\bnew\s+InstancedMesh2\s*\(/g, 'im2-without-prepare', 'InstancedMesh2 created, but no project file calls prepareInstancedRenderer.');
  }

  each(/\b(simplifyGeometryLOD|simplifyGeometry|simplifySloppy)\s*\(/g, 'runtime-simplify', (m) => `${m[1]}() in app code: LOD levels are generated at load instead of baked once.`);
  each(/\bnew\s+(?:THREE\.)?SimplifyModifier\s*\(/g, 'runtime-simplify', 'SimplifyModifier in app code: LOD levels are generated at load instead of baked once.');
  each(/\bMeshoptSimplifier\.simplify\w*\s*\(/g, 'runtime-simplify', 'MeshoptSimplifier in app code: LOD levels are generated at load instead of baked once.');
  eachImport(source, /(?:^|\/)models\/[^/]+\/|(?:^|\/)(?:scene|geometry)\.json$|construct-three|construct_hologram|hologram\.js$/, (index) => {
    add('runtime-model-build', index, 'A model source or the Construct runtime is imported into app code.');
  });

  const sourceUrl = /['"`][^'"`\n]*\bmodels\/[\w-]+\/(?:scene\.json|source\.gl(?:b|tf)|geometry\.json)['"`]/g;
  let urlMatch;

  while ((urlMatch = sourceUrl.exec(source)) !== null) {
    // An import of the same source is already reported on its line.
    const lineStart = source.lastIndexOf('\n', urlMatch.index) + 1;

    if (/^\s*import\b/.test(source.slice(lineStart, urlMatch.index))) continue;
    add('runtime-model-build', urlMatch.index, 'A model source is loaded at runtime instead of its baked public/models/<id>.glb.');
  }

  const createsResources = new RegExp(`\\bnew\\s+(?:THREE\\.)?(\\w*Geometry|\\w*Material|\\w*Texture|WebGLRenderTarget|RenderTarget)\\s*\\(`).exec(code);

  if (createsResources !== null && !/\.dispose\s*\(|DisposeBag|disposables/.test(code)) {
    add('missing-dispose', createsResources.index, `Creates ${createsResources[1]} and never disposes GPU resources.`);
  }
}

/** Calls `onMatch(index)` for each import whose specifier or names match `re`. */
function eachImport(source, re, onMatch) {
  const imports = /\bimport\s+([^'"]*?)\s*from\s*['"]([^'"]+)['"]/g;
  let m;

  while ((m = imports.exec(source)) !== null) {
    if (re.test(m[2]) || re.test(m[1])) onMatch(m.index);
  }
}

/** Source files under `dir`, skipping dependencies and build output. */
export function listSourceFiles(dir, limit = 2000) {
  const skip = SKIPPED_DIRS;
  const files = [];
  const walk = (current) => {
    if (files.length >= limit) return;

    let entries;

    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.') continue;
      if (skip.has(entry.name)) continue;

      const full = join(current, entry.name);

      if (entry.isDirectory()) walk(full);
      else if (SOURCE_EXTENSIONS.includes(extname(entry.name)) && !entry.name.endsWith('.d.ts')) files.push(full);
    }
  };

  walk(dir);

  return files;
}

export function projectHasPrepare(root) {
  const src = existsSync(join(root, 'src')) ? join(root, 'src') : root;
  const files = listSourceFiles(src, 500);

  for (let i = 0; i < files.length; i++) {
    if (readFileSync(files[i], 'utf8').includes('prepareInstancedRenderer')) return true;
  }

  return false;
}

/** Runs the detector over files or directories. */
export function detectPaths(paths, { root = process.cwd(), renderer = null } = {}) {
  const files = [];

  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];

    if (!existsSync(p)) continue;
    if (statSync(p).isDirectory()) files.push(...listSourceFiles(p));
    else files.push(p);
  }

  const hasPrepare = projectHasPrepare(root);
  const findings = [];

  for (let i = 0; i < files.length; i++) {
    const rel = relative(root, files[i]) || files[i];

    findings.push(...detectSource(readFileSync(files[i], 'utf8'), rel, { renderer, projectHasPrepare: hasPrepare }));
  }

  return { files: files.length, findings };
}

export function formatFindings(findings, { minSeverity = 'info' } = {}) {
  const order = { error: 0, warn: 1, info: 2 };
  const kept = findings.filter((f) => order[f.severity] <= order[minSeverity]);

  return kept.map((f) => `${f.file}:${f.line} ${f.severity} [${f.rule}] ${f.message} Fix: ${f.fix}`).join('\n');
}
