import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { conflicts, decisionById, normalizeProfile, optionById, recommend } from '../../catalog/engine.mjs';
import { BLUEPRINT_FILE, loadCatalog, pluginVersion, STATE_DIR } from './paths.mjs';

export const DECISION_SOURCES = ['recommended', 'interview', 'lab', 'user'];

const AUTOMATION_DEFAULTS = { detectOnEdit: true, reviewOnStop: 'remind' };

export function blueprintPath(dir) {
  return join(resolve(dir), BLUEPRINT_FILE);
}

export function readBlueprint(dir) {
  const path = blueprintPath(dir);

  if (!existsSync(path)) return null;

  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Writes the blueprint with stable key order. No timestamps: the file is committed. */
export function writeBlueprint(dir, blueprint) {
  const ordered = {
    forge: 1,
    name: blueprint.name,
    plugin: blueprint.plugin,
    profile: blueprint.profile,
    ...(blueprint.art ? { art: blueprint.art } : {}),
    decisions: blueprint.decisions,
    automation: blueprint.automation,
    scaffold: blueprint.scaffold ?? null
  };

  writeFileSync(blueprintPath(dir), `${JSON.stringify(ordered, null, 2)}\n`);
  ensureStateDir(dir);

  return ordered;
}

export function ensureStateDir(dir) {
  const state = join(resolve(dir), STATE_DIR);

  if (!existsSync(state)) mkdirSync(state, { recursive: true });
  if (!existsSync(join(state, '.gitignore'))) writeFileSync(join(state, '.gitignore'), '*\n');

  return state;
}

function sanitizeName(name) {
  const clean = String(name).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');

  return clean === '' ? 'three-app' : clean;
}

/** Creates or updates the blueprint from profile answers, keeping decisions already recorded. */
export function initBlueprint(dir, { answers = {}, name, level } = {}) {
  const catalog = loadCatalog();
  const existing = readBlueprint(dir);
  const profile = normalizeProfile(catalog, { ...existing?.profile, ...answers });
  const automation = { ...AUTOMATION_DEFAULTS, ...existing?.automation };

  if (existing === null && level === 'guided') automation.reviewOnStop = 'block';

  return writeBlueprint(dir, {
    name: sanitizeName(name ?? existing?.name ?? basename(resolve(dir))),
    plugin: pluginVersion(),
    profile,
    art: existing?.art ?? null,
    decisions: existing?.decisions ?? {},
    automation,
    scaffold: existing?.scaffold ?? null
  });
}

/** Records a decision. `measured` is an optional object of lab numbers kept as evidence. */
export function recordDecision(dir, id, choice, { source = 'user', note = null, measured = null } = {}) {
  const catalog = loadCatalog();
  const decision = decisionById(catalog, id);

  if (decision === undefined) throw new Error(`Unknown decision "${id}". Known: ${catalog.decisions.map((d) => d.id).join(', ')}.`);
  if (optionById(decision, choice) === undefined) {
    throw new Error(`Unknown option "${choice}" for "${id}". Known: ${decision.options.map((o) => o.id).join(', ')}.`);
  }

  if (!DECISION_SOURCES.includes(source)) throw new Error(`"source" must be one of ${DECISION_SOURCES.join(', ')}.`);

  const blueprint = readBlueprint(dir) ?? initBlueprint(dir);
  const entry = { choice, source };

  if (note !== null && note !== '') entry.note = note;
  if (measured !== null) entry.measured = measured;
  blueprint.decisions = { ...blueprint.decisions, [id]: entry };

  return writeBlueprint(dir, blueprint);
}

/** Fills every decision the user has not recorded with the current recommendation. */
export function acceptRecommendations(dir) {
  const catalog = loadCatalog();
  const blueprint = readBlueprint(dir) ?? initBlueprint(dir);
  const { results } = recommend(catalog, blueprint.profile, blueprint.decisions);
  const decisions = { ...blueprint.decisions };

  for (let i = 0; i < results.length; i++) {
    const r = results[i];

    if (decisions[r.id] === undefined) decisions[r.id] = { choice: r.recommended, source: 'recommended' };
  }

  blueprint.decisions = decisions;

  return writeBlueprint(dir, blueprint);
}

export function evaluate(dir) {
  const catalog = loadCatalog();
  const blueprint = readBlueprint(dir);

  if (blueprint === null) return null;

  const result = recommend(catalog, blueprint.profile, blueprint.decisions);

  return { blueprint, ...result, conflicts: conflicts(result.picks) };
}
