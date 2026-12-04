import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { checksFor, conflicts, decisionById, modulesFor, optionById, recommend, text } from '../../catalog/engine.mjs';
import { readBakedInfoFromBuffer } from './bake.mjs';
import { acceptRecommendations, readBlueprint, writeBlueprint } from './blueprint.mjs';
import { loadCatalog, pluginVersion, TEMPLATES_DIR } from './paths.mjs';

const MODULE_ORDER = ['renderer-webgpu', 'renderer-webgl', 'instanced', 'batched', 'lod', 'bvh', 'physics', 'assets', 'post'];
const BASE_SYSTEMS = [
  { file: './world', export: 'WorldSystem', order: 0 },
  { file: './controls', export: 'ControlsSystem', order: 10 },
  { file: './stats', export: 'StatsSystem', order: 100 }
];
const ALLOWED_EXISTING = new Set(['forge.json', '.forge', '.git', '.gitignore', 'README.md', 'LICENSE', '.claude']);
const DEMO_TRIANGLES = { instanced: 24, batched: 150 };
const DEV_DEPENDENCIES = [
  '@types/three', 'typescript', 'vite', 'vitest', '@vitest/browser-playwright', '@vitest/coverage-v8', 'playwright',
  'eslint', '@eslint/js', 'typescript-eslint', '@stylistic/eslint-plugin', '@types/node'
];

const TEXT_FILE = /\.(?:ts|tsx|js|mjs|cjs|json|md|html|css|txt|yml|yaml)$|(?:^|\/)_?gitignore$/;

/** Template files: text gets the project name filled in, binaries (baked models) are copied byte for byte. */
function templateContent(file, name) {
  return TEXT_FILE.test(file) ? readFileSync(file, 'utf8').replaceAll('{{name}}', name) : readFileSync(file);
}

/** The models the generated systems load, by role. */
function modelsFor(picks, moduleIds) {
  const models = {};

  if (picks.assets !== 'gltf') return models;
  if (moduleIds.includes('instanced')) models.field = 'starter-tree';
  if (picks.lod === 'object-lod') models.hero = 'starter-hero';

  return models;
}

function walk(dir) {
  const out = [];

  if (!existsSync(dir)) return out;

  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);

    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }

  return out;
}

function readModule(id) {
  const dir = join(TEMPLATES_DIR, 'modules', id);

  return { id, dir, ...JSON.parse(readFileSync(join(dir, 'module.json'), 'utf8')) };
}

/** Folders `files` (always) and `files@<decision>=<option>` (when that option is picked). */
function moduleFileRoots(module, picks) {
  const roots = [];

  // `files` first, then the variants in a stable order: a variant's file replaces the plain one.
  const entries = readdirSync(module.dir).sort((a, b) => (a === 'files' ? -1 : b === 'files' ? 1 : a.localeCompare(b)));

  for (const entry of entries) {
    if (entry === 'files') roots.push(join(module.dir, entry));

    const m = /^files@([\w-]+)=([\w-]+)$/.exec(entry);

    if (m !== null && picks[m[1]] === m[2]) roots.push(join(module.dir, entry));
  }

  return roots;
}

function whenMatches(when, picks) {
  if (when === undefined) return true;

  return Object.entries(when).every(([decision, option]) => picks[decision] === option);
}

function budgetsFor(catalog, profile) {
  return profile.targets === 'desktop' ? catalog.budgets.desktop : catalog.budgets.mobile;
}

/** Demo populations are sized to stay inside the triangle budget even with nothing culled. */
function demoCount(requested, fallback, trianglesEach, budget) {
  const cap = Math.max(100, Math.floor((budget.triangles * 0.5) / trianglesEach));
  const wanted = requested > 0 ? requested : fallback;

  return Math.min(wanted, cap);
}

function worldSize(profile) {
  if (profile.worldScale === 'compact') return 240;

  return Math.min(4000, Math.max(800, Math.round(Math.sqrt(Math.max(1, profile.copies)) * 6)));
}

const CULLING = { none: 'none', object: 'object', 'instanced-linear': 'linear', 'instanced-bvh': 'bvh' };

function configSource(name, profile, picks, modules, budget, models, modelTriangles) {
  const size = worldSize(profile);
  const types = [
    "export type CullingStrategy = 'none' | 'object' | 'linear' | 'bvh';",
    '',
    'export interface AppConfig {',
    '  readonly name: string;',
    '  readonly loop: { readonly fixedStep: number; readonly maxSubSteps: number; readonly maxPixelRatio: number };',
    '  readonly budgets: { readonly drawCalls: number; readonly triangles: number; readonly frameMs: number };',
    '  readonly world: { readonly size: number };'
  ];
  const values = [
    `  name: '${name}',`,
    `  loop: { fixedStep: 1 / 60, maxSubSteps: 5, maxPixelRatio: ${profile.targets === 'desktop' ? 2 : 1.5} },`,
    `  budgets: { drawCalls: ${budget.drawCalls}, triangles: ${budget.triangles}, frameMs: ${budget.frameMs} },`,
    `  world: { size: ${size} },`
  ];

  const lodDistances = [Math.round(size * 0.05), Math.round(size * 0.15), Math.round(size * 0.35)];

  if (modules.includes('assets')) {
    const keys = Object.keys(models);

    types.push('  /** Baked models (public/models/<id>.glb, from models/<id>/ by forge bake) each system loads. */');
    types.push(keys.length > 0 ? `  readonly models: { ${keys.map((k) => `readonly ${k}: string`).join('; ')} };` : '  readonly models: Readonly<Record<string, never>>;');
    values.push(keys.length > 0 ? `  models: { ${Object.entries(models).map(([k, v]) => `${k}: '${v}'`).join(', ')} },` : '  models: {},');
  }

  if (modules.includes('instanced')) {
    const trianglesEach = models.field === undefined ? DEMO_TRIANGLES.instanced : modelTriangles.field ?? DEMO_TRIANGLES.instanced;
    const count = demoCount(profile.copies, 10000, trianglesEach, budget);
    const distances = models.field !== undefined && picks.lod === 'instanced-lod' ? lodDistances : [];

    types.push('  /** Demo population, sized to fit the triangle budget unculled: replace with your content. lodDistances: from where each baked LOD level shows. */');
    types.push('  readonly instancing: { readonly count: number; readonly culling: CullingStrategy; readonly dynamicShare: number; readonly lodDistances: readonly number[] };');
    values.push(`  instancing: { count: ${count}, culling: '${CULLING[picks.culling] ?? 'linear'}', dynamicShare: ${profile.dynamicShare}, lodDistances: [${distances.join(', ')}] },`);
  }

  if (modules.includes('batched')) {
    // Native WebGPU has no multi-draw: BatchedMesh issues one draw per visible instance, so the draw-call budget caps the demo.
    const byTriangles = demoCount(profile.copies, 2000, DEMO_TRIANGLES.batched, budget);
    const count = picks.renderer === 'webgpu' ? Math.min(byTriangles, Math.floor(budget.drawCalls * 0.8)) : byTriangles;
    const variety = Math.min(32, Math.max(2, profile.uniqueGeometries));

    types.push('  readonly batched: { readonly count: number; readonly variety: number };');
    values.push(`  batched: { count: ${count}, variety: ${variety} },`);
  }

  if (modules.includes('lod')) {
    types.push('  /** From where each baked LOD level shows. The levels themselves are baked into the model file (bake.json "lod" ratios). */');
    types.push('  readonly lod: { readonly distances: readonly number[] };');
    values.push(`  lod: { distances: [${lodDistances.join(', ')}] },`);
  }

  if (modules.includes('physics')) {
    types.push('  readonly physics: { readonly bodies: number };');
    values.push('  physics: { bodies: 48 },');
  }

  if (modules.includes('post')) {
    types.push('  readonly post: { readonly strength: number; readonly radius: number; readonly threshold: number };');
    values.push('  post: { strength: 0.6, radius: 0.4, threshold: 0.85 },');
  }

  types.push('}');
  values[values.length - 1] = values[values.length - 1].replace(/,$/, '');

  return [
    '/** Generated by forge (three.ez AI plugins) from forge.json. Numbers are yours to tune; strategies follow the recorded decisions. */',
    ...types,
    '',
    'export const config: AppConfig = {',
    ...values,
    '};',
    ''
  ].join('\n');
}

function systemsSource(systems) {
  const imports = ["import type { System } from '../core/system';"];
  const sorted = [...systems].sort((a, b) => a.order - b.order);

  for (const s of sorted) imports.push(`import { ${s.export} } from '${s.file}';`);

  return [
    ...imports,
    '',
    '/** Systems in run order. Generated by forge; add your own here. */',
    'export function createSystems(): System[] {',
    '  return [',
    sorted.map((s) => `    new ${s.export}()`).join(',\n'),
    '  ];',
    '}',
    ''
  ].join('\n');
}

function packageSource(name, stack, modules, scripts) {
  const dependencies = { three: stack.three, '@three.ez/stats': stack['@three.ez/stats'] };
  const devDependencies = {};

  for (const m of modules) for (const dep of m.dependencies) dependencies[dep] = stack[dep];
  for (const dep of DEV_DEPENDENCIES) devDependencies[dep] = stack[dep];

  const sortKeys = (obj) => Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));

  return `${JSON.stringify({
    name,
    private: true,
    version: '0.0.0',
    type: 'module',
    scripts: {
      dev: 'vite',
      build: 'vite build',
      preview: 'vite preview',
      typecheck: 'tsc -p tsconfig.app.json && tsc -p tsconfig.node.json',
      lint: 'eslint . --max-warnings=0',
      'lint:fix': 'eslint . --fix --max-warnings=0',
      'lint:style': 'eslint -c eslint.style.config.js src',
      test: 'vitest run',
      'test:browser': 'vitest run --config vitest.browser.config.ts',
      'test:coverage': 'vitest run --coverage',
      check: 'npm run typecheck && npm run lint && npm test && npm run build',
      ...scripts
    },
    dependencies: sortKeys(dependencies),
    devDependencies: sortKeys(devDependencies),
    devEngines: { runtime: { name: 'node', version: '>=22.18.0' } }
  }, null, 2)}\n`;
}

function ruleFields(decision) {
  const fields = new Set();

  for (const rule of decision.rules) {
    for (const [field] of rule.when) if (!field.startsWith('decision.') && field !== 'needsAny' && field !== 'copiesPerGeometry') fields.add(field);
  }

  return [...fields];
}

function adrSource(index, decision, result, recorded, profile, catalog) {
  const option = optionById(decision, result.final);
  const recommended = optionById(decision, result.recommended);
  const number = String(index + 1).padStart(4, '0');
  const fields = ruleFields(decision);
  const lines = [
    `# ${number}. ${text(decision.title)}: ${text(option.label)}`,
    '',
    '- Status: accepted',
    `- Source: ${recorded?.source ?? 'recommended'}`,
    '',
    '## Context',
    '',
    text(decision.question),
    ''
  ];

  for (const f of fields) lines.push(`- ${text(catalog.profile[f].label)}: \`${JSON.stringify(profile[f])}\``);
  lines.push('', '## Decision', '', `${text(option.label)}. ${text(option.summary)}`, '', '## Why', '');

  if (result.agrees) {
    lines.push(text(result.because));
  } else {
    lines.push(`This differs from the catalog recommendation (${text(recommended.label)}: ${text(result.because)}).`);
    lines.push('', recorded?.note ?? 'No reason was recorded: add one with `forge decide <id> <option> --note "..."`.');
  }

  if (result.agrees && recorded?.note !== undefined) lines.push('', recorded.note);
  lines.push(...evidenceLines(recorded?.measured));
  lines.push('', '## Consequences', '', text(option.tradeoffs));
  if (option.checks.length > 0) lines.push('', `Checked by the reviewer and the detector: ${option.checks.map((c) => `\`${c}\``).join(', ')}.`);
  lines.push('', '## Alternatives considered', '');

  for (const other of decision.options) {
    if (other.id === option.id) continue;
    lines.push(`- **${text(other.label)}**: ${text(other.summary)} ${text(other.tradeoffs) === '-' ? '' : text(other.tradeoffs)}`.trimEnd());
  }

  return `${lines.join('\n')}\n`;
}

function evidenceLines(measured) {
  if (measured === undefined || measured === null || measured.results === null || measured.results === undefined) return [];

  const lines = ['', '## Evidence', '', `Measured in the forge lab (\`${measured.lab}\`, ${measured.backend}), parameters \`${JSON.stringify(measured.params)}\`:`, ''];

  lines.push('| Approach | CPU ms | Draw calls | Triangles | Visible | Query ms |', '| --- | --- | --- | --- | --- | --- |');

  for (const [id, r] of Object.entries(measured.results)) {
    lines.push(`| ${id} | ${r.cpuMs ?? '—'} | ${r.drawCalls ?? '—'} | ${r.triangles ?? '—'} | ${r.visible ?? '—'} | ${r.queryMs ?? '—'} |`);
  }

  lines.push('', 'CPU ms is JavaScript time per frame on the measuring machine, not GPU time.');

  return lines;
}

function agentsSource(name, catalog, evaluation, blueprint, modules) {
  const decisions = evaluation.results.map((r, i) => {
    const d = decisionById(catalog, r.id);
    const number = String(i + 1).padStart(4, '0');

    return `- **${text(d.title)}**: ${text(optionById(d, r.final).label)} ([ADR ${number}](docs/decisions/${number}-${r.id}.md))`;
  });
  const notes = modules.flatMap((m) => m.agents ?? []).map((n) => `- ${n}`);
  const checks = checksFor(catalog, evaluation.picks);

  return `# ${name}

three.js app scaffolded by forge ${pluginVersion()} (three.ez AI plugins). The decisions in \`forge.json\` and \`docs/decisions/\` are the contract that reviews check code against.

## Commands

- \`npm run dev\`: development server with the @three.ez/stats overlay.
- \`npm run check\`: typecheck, lint, unit tests, production build. Run it before declaring work done.
- \`npm run test:browser\`: boots the real app in Chromium and enforces the budgets in \`src/config.ts\`. Set \`CHROMIUM_PATH\` to a system Chromium, or run \`npx playwright install chromium\` once. Headless Chromium without a GPU runs the WebGL2 fallback.
- \`npm run lint:style\`: size and complexity limits (warnings).

## Architecture

- \`src/core/renderer.ts\` is the only file that knows which renderer runs; everything else imports \`AppRenderer\`.
- \`src/core/app.ts\` owns scene, camera and systems and runs the frame: beginFrame, fixedUpdate (fixed step, \`src/core/loop.ts\`), update, render, endFrame.
- \`src/systems/\`: one \`System\` per concern, registered in run order in \`src/systems/index.ts\`.
- \`src/config.ts\`: counts, budgets and strategies derived from \`forge.json\`.
- \`src/core/dispose-bag.ts\`: every GPU resource and listener is registered in \`app.disposables\` or disposed by its owner.

## Decisions

${decisions.join('\n')}

Changing one is a decision, not a refactor: run \`/forge decide <id> <option>\` (or choose it in the lab), regenerate the ADR, then change the code. Never let code drift from \`forge.json\` silently.

## Rules

- Hot paths are everything reached from \`update\`, \`fixedUpdate\` and \`render\`: no allocations (\`new Vector3\`, \`.clone()\`, literals, closures), no scene traversal, indexed \`for\` loops with a precomputed length. ESLint enforces the syntax part in \`src/\`.
- Preallocate math objects as fields; per-instance data lives in typed arrays.
- Raycast explicit lists of objects, never \`scene.children\` recursively.
- Renderer-specific code only in \`src/core/renderer.ts\` and renderer-variant systems.
- Pixel ratio is capped (\`config.loop.maxPixelRatio\`).
- Budgets (${blueprint.profile.targets === 'desktop' ? 'desktop' : 'mobile'} profile): ${evaluation.budget.drawCalls} draw calls, ${evaluation.budget.triangles.toLocaleString('en')} triangles, ${evaluation.budget.frameMs} ms per frame. \`tests/browser/smoke.test.ts\` enforces the first two.
${checks.length > 0 ? `- Detector rules tied to these decisions: ${checks.map((c) => `\`${c}\``).join(', ')}.\n` : ''}
## Module notes

${notes.join('\n')}

## Tests

- Every runtime change ships with tests; every bug fix with a regression test that fails without it.
- Use independent references (brute-force raycast, \`Matrix4\`/\`Box3\` math, a second simulation run) and real renderers for GPU behavior. Never mock GPU operations to certify rendering.
- Cover the awkward cases: empty populations, removed and reused instance IDs, zero and negative scales, resize to 1×1, dispose twice.

## Review workflow

After a change, \`/forge review\` runs the \`forge-reviewer\` agent against these decisions, \`/forge test\` has \`forge-test-writer\` cover new behavior, \`/forge audit\` measures frame cost with \`forge-perf-auditor\`, and \`forge-judge\` scores the project before a release.

## Conventions

- TypeScript strict; English for code and docs; no comments except API JSDoc and the reason behind a non-obvious constraint.
- Do not edit generated output (\`dist/\`).
- Never commit, push or publish without explicit authorization.
`;
}

function readmeSource(name, catalog, evaluation) {
  const rows = evaluation.results.map((r) => {
    const d = decisionById(catalog, r.id);

    return `| ${text(d.title)} | ${text(optionById(d, r.final).label)} |`;
  });

  return `# ${name}

A three.js app scaffolded by [forge](https://github.com/luigidenora/threeforge/tree/main/plugins/forge), from the three.ez AI plugins.

\`\`\`sh
npm install
npm run dev      # http://localhost:5173
npm run check    # typecheck, lint, tests, build
\`\`\`

| Decision | Choice |
| --- | --- |
${rows.join('\n')}

Why each choice was made, with the measurements behind it: [docs/decisions](docs/decisions). Rules for contributors and agents: [AGENTS.md](AGENTS.md).
`;
}

function existingConflicts(dir) {
  if (!existsSync(dir)) return [];

  return readdirSync(dir).filter((entry) => !ALLOWED_EXISTING.has(entry));
}

/** Generates the project described by forge.json into `dir`. */
export function scaffold(dir, { dryRun = false, force = false, onlyNew = false } = {}) {
  const root = resolve(dir);

  const current = readBlueprint(root);

  if (current === null) throw new Error(`No forge.json in ${root}. Run /forge new first.`);

  const catalog = loadCatalog();
  const problems = conflicts(recommend(catalog, current.profile, current.decisions).picks);

  if (problems.length > 0) throw new Error(`Decisions conflict: ${problems.map((p) => p.en).join(' ')} Fix them with forge decide.`);

  const clashes = existingConflicts(root);

  if (clashes.length > 0 && !force && !onlyNew) {
    throw new Error(`${root} already contains ${clashes.slice(0, 5).join(', ')}${clashes.length > 5 ? '…' : ''}. Scaffold into an empty directory, pass --only-new to add to existing code, or --force to overwrite template files.`);
  }

  // Refusals above leave forge.json untouched; open decisions are recorded only once generation goes ahead.
  const blueprint = dryRun ? current : acceptRecommendations(root);
  const evaluation = recommend(catalog, blueprint.profile, blueprint.decisions);
  const moduleIds = modulesFor(catalog, evaluation.picks).filter((m) => m !== 'core' && m !== 'stats');
  const modules = MODULE_ORDER.filter((id) => moduleIds.includes(id)).map(readModule);
  const name = blueprint.name;
  const files = new Map();
  const budget = budgetsFor(catalog, blueprint.profile);

  evaluation.budget = budget;

  for (const file of walk(join(TEMPLATES_DIR, 'base'))) {
    const rel = relative(join(TEMPLATES_DIR, 'base'), file).replace(/(^|\/)_gitignore$/, '$1.gitignore');

    files.set(rel, templateContent(file, name));
  }

  let systems = [...BASE_SYSTEMS];
  const scripts = {};

  for (const module of modules) {
    for (const fileRoot of moduleFileRoots(module, evaluation.picks)) {
      for (const file of walk(fileRoot)) files.set(relative(fileRoot, file), templateContent(file, name));
    }

    for (const s of module.systems) {
      if (!whenMatches(s.when, evaluation.picks)) continue;
      if (s.replaces !== undefined) systems = systems.filter((x) => x.export !== s.replaces);
      systems.push(s);
    }

    Object.assign(scripts, module.scripts ?? {});
  }

  files.set('package.json', packageSource(name, catalog.stack, modules, scripts));
  const models = modelsFor(evaluation.picks, moduleIds);
  const modelTriangles = {};

  for (const [role, id] of Object.entries(models)) {
    const baked = files.get(`public/models/${id}.glb`);

    if (!Buffer.isBuffer(baked)) throw new Error(`Template is missing the baked starter model public/models/${id}.glb.`);
    modelTriangles[role] = readBakedInfoFromBuffer(baked)?.levels?.[0]?.triangles ?? null;
  }

  files.set('src/config.ts', configSource(name, evaluation.profile, evaluation.picks, moduleIds, budget, models, modelTriangles));
  files.set('src/systems/index.ts', systemsSource(systems));
  files.set('AGENTS.md', agentsSource(name, catalog, evaluation, blueprint, modules));
  // A README the user wrote before scaffolding is theirs; one we generated earlier is ours to update.
  const ownReadme = existsSync(join(root, 'README.md')) && previousManifest(blueprint)['README.md'] === undefined;

  if (!ownReadme || force) files.set('README.md', readmeSource(name, catalog, evaluation));

  evaluation.results.forEach((r, i) => {
    const decision = decisionById(catalog, r.id);

    files.set(`docs/decisions/${String(i + 1).padStart(4, '0')}-${r.id}.md`, adrSource(i, decision, r, blueprint.decisions[r.id], evaluation.profile, catalog));
  });

  const paths = [...files.keys()].sort();
  const previous = previousManifest(blueprint);
  const plan = planWrites(root, paths, files, onlyNew, previous);

  if (!dryRun) {
    rmSync(join(root, '.forge', 'proposed'), { recursive: true, force: true });
    for (const rel of plan.write) writeAt(root, rel, files.get(rel));
    for (const rel of plan.propose) writeAt(join(root, '.forge', 'proposed'), rel, files.get(rel));
    for (const rel of plan.remove) rmSync(join(root, rel), { force: true });

    const manifest = {};

    for (const rel of paths) manifest[rel] = hash(files.get(rel));
    writeBlueprint(root, { ...blueprint, scaffold: { modules: ['core', 'stats', ...moduleIds], files: manifest } });
  }

  const summary = [
    `${dryRun ? 'Would write' : 'Wrote'} ${plan.write.length} files to ${root}`,
    `Modules: core, stats${moduleIds.length > 0 ? `, ${moduleIds.join(', ')}` : ''}`,
    `Systems: ${[...systems].sort((a, b) => a.order - b.order).map((s) => s.export).join(' → ')}`,
    plan.propose.length > 0 ? `Needs merge (proposed versions in .forge/proposed/): ${plan.propose.join(', ')}` : null,
    plan.kept.length > 0 ? `Kept your version of: ${plan.kept.join(', ')}` : null,
    plan.remove.length > 0 ? `${dryRun ? 'Would remove' : 'Removed'} files of modules no longer selected (unchanged since generated): ${plan.remove.join(', ')}` : null,
    plan.orphaned.length > 0 ? `No longer generated but edited by you, so kept: ${plan.orphaned.join(', ')}. Remove or adapt them: they belong to a module that is no longer selected.` : null,
    dryRun ? plan.write.map((p) => `  ${p}`).join('\n') : 'Next: npm install && npm run dev   ·   npm run check   ·   npm run test:browser'
  ].filter((line) => line !== null).join('\n');

  return { root, files: paths, written: plan.write, proposed: plan.propose, kept: plan.kept, removed: plan.remove, orphaned: plan.orphaned, modules: moduleIds, systems, summary };
}

const MERGE_FILES = new Set(['package.json', 'src/config.ts', 'src/systems/index.ts', 'AGENTS.md', 'README.md']);

function hash(content) {
  return createHash('sha256').update(content).digest('hex').slice(0, 12);
}

/** Path → hash of the content the previous scaffold generated (empty for blueprints scaffolded before manifests existed). */
function previousManifest(blueprint) {
  const files = blueprint.scaffold?.files;

  return files !== null && typeof files === 'object' ? files : {};
}

function hashOnDisk(root, rel) {
  const target = join(root, rel);

  return existsSync(target) ? hash(readFileSync(target)) : null;
}

/**
 * Decides per file: write, propose (generated hub the user edited), keep (other file the user edited), skip (identical).
 * A file still identical to what the previous scaffold generated is pristine and safe to overwrite or remove.
 * --force overwrites everything generated; it never removes edited orphans. ADRs are derived and always refreshed.
 */
function planWrites(root, paths, files, onlyNew, previous) {
  const plan = { write: [], propose: [], kept: [], remove: [], orphaned: [] };
  const generated = new Set(paths);

  for (const rel of paths) {
    const onDisk = hashOnDisk(root, rel);
    const pristine = onDisk !== null && previous[rel] === onDisk;

    if (!onlyNew || onDisk === null || pristine || rel.startsWith('docs/decisions/')) {
      if (onDisk !== hash(files.get(rel))) plan.write.push(rel);
      continue;
    }

    if (onDisk === hash(files.get(rel))) continue;
    if (MERGE_FILES.has(rel)) plan.propose.push(rel);
    else plan.kept.push(rel);
  }

  for (const rel of Object.keys(previous).sort()) {
    if (generated.has(rel)) continue;

    const onDisk = hashOnDisk(root, rel);

    if (onDisk === null) continue;
    if (onDisk === previous[rel]) plan.remove.push(rel);
    else plan.orphaned.push(rel);
  }

  return plan;
}

function writeAt(base, rel, content) {
  const target = join(base, rel);

  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}
