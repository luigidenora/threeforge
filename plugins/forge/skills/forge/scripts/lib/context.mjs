import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decisionById, optionById, text } from '../../catalog/engine.mjs';
import { artLine, artUnset, normalizeArt } from './art.mjs';
import { modelStatus } from './bake.mjs';
import { evaluate } from './blueprint.mjs';
import { findProjectRoot, loadCatalog, pluginVersion } from './paths.mjs';
import { readUserProfile } from './profile.mjs';
import { readState } from './state.mjs';

export function labInfo(root) {
  try {
    return JSON.parse(readFileSync(join(root, '.forge', 'lab.json'), 'utf8'));
  } catch {
    return null;
  }
}

/** Machine-readable state of the session: what exists, what is missing, what to do next. */
export function signals(start = process.cwd()) {
  const root = findProjectRoot(start);
  const user = readUserProfile();
  const result = {
    plugin: pluginVersion(),
    user,
    project: null,
    directives: []
  };

  if (user.level === null) result.directives.push('LEVEL_UNSET');

  if (root === null) {
    result.directives.push('NO_BLUEPRINT');

    return result;
  }

  const evaluation = evaluate(root);
  const state = readState(root);
  const pkg = existsSync(join(root, 'package.json'));
  const undecided = evaluation.results.filter((r) => r.chosen === null).map((r) => r.id);
  const disagreements = evaluation.results.filter((r) => !r.agrees).map((r) => r.id);
  let models;

  try {
    models = modelStatus(root, evaluation.picks);
  } catch (error) {
    models = [{ id: 'models', state: 'invalid', error: error.message }];
  }

  const unbaked = models.filter((m) => m.state !== 'fresh');

  result.project = {
    root,
    name: evaluation.blueprint.name,
    picks: evaluation.picks,
    undecided,
    disagreements,
    conflicts: evaluation.conflicts.map((c) => c.en),
    scaffolded: evaluation.blueprint.scaffold !== null,
    hasPackageJson: pkg,
    dirty: state.dirty,
    lab: labInfo(root),
    automation: evaluation.blueprint.automation,
    art: normalizeArt(evaluation.blueprint.art ?? null),
    models: { total: models.length, stale: unbaked.map((m) => m.id), invalid: models.filter((m) => m.state === 'invalid').map((m) => `${m.id}: ${m.error}`) }
  };

  if (undecided.length > 0) result.directives.push('UNDECIDED');
  if (evaluation.conflicts.length > 0) result.directives.push('CONFLICT');
  if (evaluation.blueprint.scaffold === null) result.directives.push(pkg ? 'EXISTING_CODE_UNSCAFFOLDED' : 'NOT_SCAFFOLDED');
  // Asked once: any answer writes `art` (a style, references, inspiration, or a note that there are none yet); an
  // empty answer writes nothing, so the question stays.
  if (artUnset(result.project.art) && evaluation.picks.assets !== 'procedural') result.directives.push('ART_UNSET');
  if (unbaked.length > 0) result.directives.push('BAKE_PENDING');
  if (state.dirty.length > 0) result.directives.push('REVIEW_PENDING');

  return result;
}

/** Short human-readable context for the session start and the skill setup step. */
export function contextText(start = process.cwd(), { compact = false } = {}) {
  const s = signals(start);
  const catalog = loadCatalog();
  const lines = [`forge ${s.plugin} · level: ${s.user.level ?? 'unset'}${s.user.lang === null ? '' : ` · lang: ${s.user.lang}`}`];

  if (s.project === null) {
    lines.push('No forge.json in this directory tree: a new project starts with /forge new.');
    lines.push(`Directives: ${s.directives.join(' ')}`);

    return lines.join('\n');
  }

  const p = s.project;

  lines.push(`Project "${p.name}" at ${p.root}`);

  for (const [id, pick] of Object.entries(p.picks)) {
    const decision = decisionById(catalog, id);
    const option = optionById(decision, pick);
    const status = p.undecided.includes(id) ? 'recommended, not confirmed' : 'decided';
    const disagree = p.disagreements.includes(id) ? ' (differs from the recommendation)' : '';

    lines.push(`- ${id}: ${text(option.label)} [${status}]${disagree}`);
  }

  if (p.conflicts.length > 0) lines.push(`Conflicts: ${p.conflicts.join(' ')}`);
  if (artLine(p.art) !== null) lines.push(artLine(p.art));
  if (p.models.total > 0) lines.push(`Models: ${p.models.total}${p.models.stale.length > 0 ? `, not baked or stale: ${p.models.stale.join(', ')} (run forge bake: it bakes only these)` : ', all baked'}`);
  for (const problem of p.models.invalid) lines.push(`Model problem: ${problem}`);
  if (p.dirty.length > 0) lines.push(`Waiting for review: ${p.dirty.length} file(s).`);
  if (p.lab !== null && !compact) lines.push(`Lab: ${p.lab.url}`);
  lines.push(`Directives: ${s.directives.length === 0 ? 'none' : s.directives.join(' ')}`);

  return lines.join('\n');
}

/** The loop the skill drives, in order. `audit` is never "done": nothing records it. */
export const FLOW = ['profile', 'decide', 'scaffold', 'models', 'review', 'audit'];

/**
 * Where the project is in the loop and what to run next, from `signals()`. One mapping shared by
 * `routing.md`, the CLI and the lab, so the three cannot drift apart.
 */
export function nextStep(s, catalog = loadCatalog()) {
  if (s.project === null) {
    return {
      step: 'profile',
      command: '/forge new',
      reason: { it: 'Nessun forge.json: il profilo e le decisioni nascono da /forge new.', en: 'No forge.json: the profile and decisions start with /forge new.' }
    };
  }

  const p = s.project;

  if (p.undecided.length > 0) {
    const open = p.undecided.map((id) => decisionById(catalog, id));
    const withLab = open.find((d) => d.lab !== null && d.lab !== undefined);
    const command = withLab === undefined ? `/forge decide ${open[0].id}` : `/forge explore ${withLab.lab}`;

    return {
      step: 'decide',
      command,
      reason: {
        it: `${p.undecided.length} decisioni sono solo raccomandate, non confermate.`,
        en: `${p.undecided.length} decision(s) are only recommended, not confirmed.`
      }
    };
  }

  if (p.conflicts.length > 0) {
    return { step: 'decide', command: '/forge decide', reason: { it: 'Due scelte si contraddicono: rivedine una.', en: 'Two choices contradict each other: revisit one.' } };
  }

  if (!p.scaffolded) {
    return {
      step: 'scaffold',
      command: p.hasPackageJson ? '/forge scaffold --only-new' : '/forge scaffold',
      reason: { it: 'Tutte le decisioni sono registrate: genera il progetto.', en: 'Every decision is recorded: generate the project.' }
    };
  }

  if (p.models.stale.length > 0) {
    return {
      step: 'models',
      command: '/forge bake',
      reason: {
        it: `${p.models.stale.length} modelli cambiati dall'ultimo bake (${p.models.stale.join(', ')}): si rifanno solo quelli.`,
        en: `${p.models.stale.length} model(s) changed since their last bake (${p.models.stale.join(', ')}): only those are redone.`
      }
    };
  }

  if (p.dirty.length > 0) {
    return {
      step: 'review',
      command: '/forge review',
      reason: { it: `${p.dirty.length} file modificati aspettano una review.`, en: `${p.dirty.length} changed file(s) wait for a review.` }
    };
  }

  return { step: 'audit', command: '/forge audit', reason: { it: 'Misura frame, draw call e triangoli contro i budget.', en: 'Measure frames, draw calls and triangles against the budgets.' } };
}

/** Flow strip: each step done, current or todo. */
export function flowStatus(s, next = nextStep(s)) {
  const p = s.project;
  const done = {
    profile: p !== null,
    decide: p !== null && p.undecided.length === 0,
    scaffold: p?.scaffolded === true,
    models: p !== null && p.models.stale.length === 0,
    review: p?.scaffolded === true && p.dirty.length === 0,
    audit: false
  };

  return FLOW.map((id) => ({ id, status: id === next.step ? 'current' : done[id] ? 'done' : 'todo' }));
}

/** What the lab shows about the skill: flow, next command and every decision with its evidence. */
export function labSnapshot(root) {
  const blueprint = evaluate(root);

  if (blueprint === null) {
    const s = signals(root);
    const next = nextStep({ ...s, project: null });

    return { connected: false, next, flow: flowStatus({ project: null }, next), decisions: [], conflicts: [], dirty: 0 };
  }

  const s = signals(root);
  const next = nextStep(s);

  return {
    connected: true,
    next,
    flow: flowStatus(s, next),
    conflicts: s.project.conflicts,
    dirty: s.project.dirty.length,
    scaffolded: s.project.scaffolded,
    models: s.project.models,
    decisions: blueprint.results.map((r) => {
      const recorded = blueprint.blueprint.decisions[r.id];

      return {
        id: r.id,
        recommended: r.recommended,
        chosen: r.chosen,
        source: r.chosen === null ? null : r.source,
        agrees: r.agrees,
        backend: recorded?.measured?.backend ?? null,
        lab: recorded?.measured?.lab ?? null
      };
    })
  };
}
