/**
 * Statistics for harness evals: is version B better than version A, and by how much can we tell?
 *
 * A record holds, per case, the score of each run (the weighted share of graders passed, 0..1). Runs that errored
 * (rate limit, cost ceiling, crash) are not failures of the harness and never enter the numbers. Two records are
 * compared only on the cases they share with the same content hash, with a hierarchical bootstrap (cases, then runs
 * within each case) so the interval reflects both how many cases there are and how noisy each one is.
 */

/** Seeded PRNG (mulberry32): the same data and seed always give the same interval. */
export function rng(seed) {
  let a = seed >>> 0;

  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;

    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function mean(values) {
  if (values.length === 0) return null;

  let sum = 0;

  for (const v of values) sum += v;

  return sum / values.length;
}

function quantile(sorted, q) {
  if (sorted.length === 0) return null;

  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);

  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function sd(values) {
  const m = mean(values);
  let sum = 0;

  for (const v of values) sum += (v - m) ** 2;

  return values.length > 1 ? Math.sqrt(sum / (values.length - 1)) : 0;
}

/** Valid run scores of a case. */
export function validScores(caseResult) {
  return (caseResult?.runs ?? []).filter((r) => r.valid !== false && typeof r.score === 'number').map((r) => r.score);
}

/** Per-case means and the overall mean of a record, valid runs only. */
export function summarize(record) {
  const cases = {};

  for (const [name, c] of Object.entries(record.cases)) {
    const scores = validScores(c);
    const runs = c.runs?.length ?? 0;

    cases[name] = { hash: c.hash ?? null, mean: mean(scores), valid: scores.length, invalid: runs - scores.length };
  }

  const means = Object.values(cases).map((c) => c.mean).filter((m) => m !== null);

  return { overall: mean(means), cases };
}

/** Cases both records can be compared on: present in both, same content hash, at least one valid run each. */
export function sharedCases(a, b) {
  const shared = [];
  const skipped = [];

  for (const name of Object.keys(a.cases).sort()) {
    const ca = a.cases[name];
    const cb = b.cases[name];

    if (cb === undefined) skipped.push({ name, reason: 'only in A' });
    else if ((ca.hash ?? null) !== (cb.hash ?? null)) skipped.push({ name, reason: 'case changed between A and B' });
    else if (validScores(ca).length === 0 || validScores(cb).length === 0) skipped.push({ name, reason: 'no valid run in one arm' });
    else shared.push(name);
  }

  for (const name of Object.keys(b.cases).sort()) if (a.cases[name] === undefined) skipped.push({ name, reason: 'only in B' });

  return { shared, skipped };
}

function resample(values, random) {
  const out = new Array(values.length);

  for (let i = 0; i < values.length; i++) out[i] = values[Math.floor(random() * values.length)];

  return out;
}

/**
 * B − A on the shared cases. `delta` is the observed difference of overall means; `ci` its 95% hierarchical
 * bootstrap interval; `verdict` is `improved` / `regressed` only when the interval excludes 0; `mde` is the
 * smallest difference this much data could detect (80% power, two-sided 5%).
 */
export function compare(a, b, { iterations = 4000, seed = 1, confidence = 0.95 } = {}) {
  const { shared, skipped } = sharedCases(a, b);

  if (shared.length === 0) return { shared, skipped, delta: null, ci: null, verdict: 'no-data', mde: null, perCase: {} };

  const perArm = shared.map((name) => [validScores(a.cases[name]), validScores(b.cases[name])]);
  const delta = mean(perArm.map(([sa, sb]) => mean(sb) - mean(sa)));
  const random = rng(seed);
  const draws = new Array(iterations);

  for (let i = 0; i < iterations; i++) {
    let sum = 0;

    for (let k = 0; k < perArm.length; k++) {
      const [sa, sb] = perArm[Math.floor(random() * perArm.length)];

      sum += mean(resample(sb, random)) - mean(resample(sa, random));
    }

    draws[i] = sum / perArm.length;
  }

  draws.sort((x, y) => x - y);

  const tail = (1 - confidence) / 2;
  const ci = [quantile(draws, tail), quantile(draws, 1 - tail)];
  // A difference exactly on the edge is not evidence: a tie counts as no change.
  const verdict = ci[0] > 1e-9 ? 'improved' : ci[1] < -1e-9 ? 'regressed' : 'no-change';
  const mde = 2.8 * sd(draws);
  const perCase = {};

  for (let k = 0; k < shared.length; k++) {
    const [sa, sb] = perArm[k];

    perCase[shared[k]] = { a: mean(sa), b: mean(sb), delta: mean(sb) - mean(sa), runsA: sa.length, runsB: sb.length };
  }

  return { shared, skipped, delta, ci, verdict, mde, perCase };
}

/** Plugin lift inside one record: the plugin arm against the no-plugin arm of the same run. */
export function lift(record, options) {
  if (record.baseline === undefined) return null;

  return compare({ cases: record.baseline }, { cases: record.cases }, options);
}

/** Merges more runs of the same pair into an existing record (same commit, CLI, model and case hash). */
export function accumulate(into, more) {
  const merged = { ...into, cases: { ...into.cases }, costUsd: (into.costUsd ?? 0) + (more.costUsd ?? 0), sessions: (into.sessions ?? 1) + (more.sessions ?? 1) };

  for (const [name, c] of Object.entries(more.cases)) {
    const existing = merged.cases[name];

    if (existing === undefined) merged.cases[name] = c;
    else if ((existing.hash ?? null) === (c.hash ?? null)) merged.cases[name] = { ...existing, runs: [...existing.runs, ...c.runs] };
    else merged.cases[name] = c;
  }

  return merged;
}

/**
 * How many runs of a record errored, and why. A session where many runs errored measured the setup (quota, a
 * broken CLI, a bad config), not the harness: it is rejected, never saved as a point of the series.
 */
export function validity(record, { maxInvalidShare = 0.2 } = {}) {
  const reasons = {};
  let runs = 0;
  let invalid = 0;

  for (const arm of [record.cases, record.baseline ?? {}]) {
    for (const c of Object.values(arm)) {
      for (const r of c.runs ?? []) {
        runs++;
        if (r.valid !== false && typeof r.score === 'number') continue;
        invalid++;

        const why = String(r.error ?? 'no score').replace(/\s+/g, ' ').trim().slice(0, 80) || 'no output';

        reasons[why] = (reasons[why] ?? 0) + 1;
      }
    }
  }

  const share = runs === 0 ? 1 : invalid / runs;

  return { runs, invalid, share, ok: runs > 0 && share <= maxInvalidShare, reasons };
}

/** Mean tokens and steps per valid run of each case, over the runs that recorded their usage. */
export function usage(record) {
  const cases = {};

  for (const [name, c] of Object.entries(record.cases)) {
    const used = (c.runs ?? []).filter((r) => r.valid !== false && typeof r.usage?.tokens === 'number');

    if (used.length > 0) cases[name] = { tokens: mean(used.map((r) => r.usage.tokens)), steps: mean(used.map((r) => r.usage.steps ?? 0)), runs: used.length };
  }

  return cases;
}

/**
 * The second regression track: what the harness costs. B / A per shared case (same hash), geometric mean over
 * cases: tokens 0.9 means B spends 10% fewer tokens per run. Read it with the score: cheaper and worse is no win.
 */
export function efficiency(a, b) {
  const { shared } = sharedCases(a, b);
  const ua = usage(a);
  const ub = usage(b);
  const perCase = {};
  const logs = { tokens: [], steps: [] };

  for (const name of shared) {
    if (ua[name] === undefined || ub[name] === undefined) continue;
    perCase[name] = { a: ua[name], b: ub[name] };
    for (const k of ['tokens', 'steps']) if (ua[name][k] > 0 && ub[name][k] > 0) logs[k].push(Math.log(ub[name][k] / ua[name][k]));
  }

  const geo = (values) => (values.length === 0 ? null : Math.exp(mean(values)));

  return { cases: Object.keys(perCase).length, tokens: geo(logs.tokens), steps: geo(logs.steps), perCase };
}

/** Records that are evidence: the validity gate applied on read too, so an old mostly-errored record steers nothing. */
export function usable(series, options) {
  return series.filter((r) => validity(r, options).ok);
}

/** Whether a usable record already holds a valid no-plugin arm (then the plugin lift needs no new baseline). */
export function hasUsableBaseline(series, options) {
  return series.some((r) => r.baseline !== undefined && validity(r, options).ok && validity({ cases: r.baseline }, options).ok);
}
