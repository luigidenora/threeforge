/**
 * Decision engine shared by the CLI, the lab page and the scaffold generator.
 * Pure ES module with no Node or DOM imports, so the browser and Node load the same file.
 */

const OPERATORS = {
  '==': (a, b) => a === b,
  '!=': (a, b) => a !== b,
  '<': (a, b) => a < b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '>=': (a, b) => a >= b,
  has: (a, b) => Array.isArray(a) && a.includes(b),
  lacks: (a, b) => !Array.isArray(a) || !a.includes(b)
};

/** Returns the string for `lang` from a `{ en, it }` object, falling back to English. */
export function text(value, lang = 'en') {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;

  return value[lang] ?? value.en ?? '';
}

/** Fills defaults, clamps numbers, drops unknown values and adds the derived fields the rules read. */
export function normalizeProfile(catalog, partial = {}) {
  const profile = {};
  const fields = Object.keys(catalog.profile);

  for (let i = 0; i < fields.length; i++) {
    const key = fields[i];

    profile[key] = normalizeField(catalog.profile[key], partial[key]);
  }

  return profile;
}

function normalizeField(spec, value) {
  switch (spec.type) {
    case 'number': {
      const n = Number(value);

      if (value === undefined || value === null || value === '' || !Number.isFinite(n)) return spec.default;

      return Math.min(spec.max, Math.max(spec.min, n));
    }
    case 'boolean':
      if (typeof value === 'boolean') return value;
      if (value === 'true' || value === 'yes' || value === '1' || value === 1) return true;
      if (value === 'false' || value === 'no' || value === '0' || value === 0) return false;

      return spec.default;
    case 'enum':
      return spec.values.includes(value) ? value : spec.default;
    case 'set': {
      const raw = Array.isArray(value) ? value : typeof value === 'string' && value !== '' ? value.split(',') : [];
      const list = raw.map((v) => String(v).trim());

      return spec.values.filter((v) => list.includes(v));
    }
    default:
      throw new Error(`Unknown profile field type "${spec.type}".`);
  }
}

/** Fields the rules can read besides the profile: derived values and the picks of earlier decisions. */
function facts(profile, picks) {
  const result = { ...profile };

  result.copiesPerGeometry = profile.copies / Math.max(1, profile.uniqueGeometries);
  result.needsAny = profile.needs.length > 0;

  const ids = Object.keys(picks);

  for (let i = 0; i < ids.length; i++) result[`decision.${ids[i]}`] = picks[ids[i]];

  return result;
}

function matches(conditions, values) {
  for (let i = 0; i < conditions.length; i++) {
    const [field, op, expected] = conditions[i];
    const compare = OPERATORS[op];

    if (compare === undefined) throw new Error(`Unknown operator "${op}" in a catalog rule.`);
    if (!compare(values[field], expected)) return false;
  }

  return true;
}

/**
 * Evaluates every decision in catalog order. A decision recorded by the user (`decided[id].choice`)
 * wins over the recommendation and feeds the rules of the decisions after it.
 */
export function recommend(catalog, partialProfile = {}, decided = {}) {
  const profile = normalizeProfile(catalog, partialProfile);
  const picks = {};
  const results = [];

  for (let i = 0; i < catalog.decisions.length; i++) {
    const decision = catalog.decisions[i];
    const values = facts(profile, picks);
    const rule = decision.rules.find((r) => matches(r.when, values));
    const recommended = rule === undefined ? decision.default : rule.pick;
    const recorded = decided[decision.id];
    const chosen = recorded !== undefined && optionById(decision, recorded.choice) !== undefined ? recorded.choice : null;
    const final = chosen ?? recommended;

    picks[decision.id] = final;
    results.push({
      id: decision.id,
      recommended,
      because: rule === undefined ? null : rule.because,
      chosen,
      final,
      agrees: chosen === null || chosen === recommended,
      source: recorded?.source ?? null
    });
  }

  return { profile, picks, results };
}

export function decisionById(catalog, id) {
  return catalog.decisions.find((d) => d.id === id);
}

export function optionById(decision, optionId) {
  return decision.options.find((o) => o.id === optionId);
}

/** The scaffold modules implied by a set of picks, always including the base ones. */
export function modulesFor(catalog, picks) {
  const modules = new Set(['core', 'stats']);
  const ids = Object.keys(picks);

  for (let i = 0; i < ids.length; i++) {
    const decision = decisionById(catalog, ids[i]);
    const option = decision === undefined ? undefined : optionById(decision, picks[ids[i]]);

    if (option !== undefined) for (const m of option.modules) modules.add(m);
  }

  return [...modules];
}

/** Detector rule ids that the picks make relevant. */
export function checksFor(catalog, picks) {
  const checks = new Set();
  const ids = Object.keys(picks);

  for (let i = 0; i < ids.length; i++) {
    const decision = decisionById(catalog, ids[i]);
    const option = decision === undefined ? undefined : optionById(decision, picks[ids[i]]);

    if (option !== undefined) for (const c of option.checks) checks.add(c);
  }

  return [...checks];
}

/** Picks that contradict each other, as readable problems. Empty when the set is coherent. */
export function conflicts(picks) {
  const problems = [];

  if ((picks.culling === 'instanced-linear' || picks.culling === 'instanced-bvh') && picks.repetition !== 'instanced-mesh2') {
    problems.push({ en: 'Per-instance culling needs InstancedMesh2 as the repetition strategy.', it: 'Il culling per istanza richiede InstancedMesh2 come strategia per gli oggetti ripetuti.' });
  }

  if (picks.lod !== undefined && picks.lod !== 'none' && picks.assets === 'procedural') {
    problems.push({ en: 'LOD levels are baked into model files: LOD needs model files (assets: gltf).', it: 'I livelli LOD si bakeano nei file dei modelli: il LOD richiede file di modello (assets: gltf).' });
  }

  if (picks.lod === 'instanced-lod' && picks.repetition !== 'instanced-mesh2') {
    problems.push({ en: 'Instanced LOD needs InstancedMesh2 as the repetition strategy.', it: 'Il LOD istanziato richiede InstancedMesh2 come strategia per gli oggetti ripetuti.' });
  }

  return problems;
}
