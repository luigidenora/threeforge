import { compare, efficiency, lift, summarize, usable, validity } from './stats.mjs';

const short = (sha) => (sha.endsWith('-dirty') ? `${sha.slice(0, 10)} (uncommitted)` : sha.slice(0, 10));
const pct = (v) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(1)}%`);
const pp = (v) => (v === null || v === undefined ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)} pt`);
const VERDICT = { improved: 'improved', regressed: '**regressed**', 'no-change': 'no detectable change', 'no-data': 'no shared cases' };

function runs(record) {
  let valid = 0;
  let invalid = 0;

  for (const c of Object.values(record.cases)) {
    for (const r of c.runs) {
      if (r.valid === false) invalid++;
      else valid++;
    }
  }

  return { valid, invalid };
}

/** Markdown for one comparison: candidate against reference, plus the plugin lift when a no-plugin arm ran. */
export function comparisonMarkdown(reference, candidate, { title = 'Eval comparison' } = {}) {
  const lines = [`# ${title}`, ''];
  const c = summarize(candidate);
  const counts = runs(candidate);

  lines.push(`Series: ${candidate.runner} · ${candidate.model} · CLI ${candidate.cli} · plugin ${candidate.plugin} ${candidate.pluginVersion ?? ''}`.trim());
  const v = validity(candidate);

  if (!v.ok) lines.push(`**Not valid evidence:** ${v.invalid} of ${v.runs} runs errored (${Object.entries(v.reasons).map(([why, n]) => `${n}× ${why}`).join('; ')}).`, '');
  lines.push(`Candidate ${short(candidate.commit)}: overall ${pct(c.overall)} over ${Object.keys(c.cases).length} cases, ${counts.valid} valid runs${counts.invalid > 0 ? `, ${counts.invalid} errored runs left out` : ''}, cost $${(candidate.costUsd ?? 0).toFixed(2)}.`);

  if (reference !== null) {
    const r = compare(reference, candidate);

    lines.push('', `## Against ${short(reference.commit)}`, '');
    lines.push(`Delta ${pp(r.delta)} (95% CI ${pp(r.ci?.[0])} … ${pp(r.ci?.[1])}): ${VERDICT[r.verdict]}. With this much data a change smaller than about ${pp(r.mde).replace('+', '±')} cannot be told from noise.`);

    if (r.shared.length > 0) {
      lines.push('', '| Case | Reference | Candidate | Delta | Runs |', '| --- | --- | --- | --- | --- |');
      for (const [name, x] of Object.entries(r.perCase)) lines.push(`| ${name} | ${pct(x.a)} | ${pct(x.b)} | ${pp(x.delta)} | ${x.runsA} / ${x.runsB} |`);
    }

    if (r.skipped.length > 0) lines.push('', `Not compared: ${r.skipped.map((s) => `${s.name} (${s.reason})`).join(', ')}.`);

    const e = efficiency(reference, candidate);

    if (e.cases > 0) {
      const ratio = (v) => (v === null ? '—' : `${v >= 1 ? '+' : ''}${((v - 1) * 100).toFixed(0)}%`);

      lines.push('', '## Efficiency (what the harness costs)', '');
      lines.push(`Tokens per run ${ratio(e.tokens)}, steps per run ${ratio(e.steps)} (geometric mean over ${e.cases} shared cases; read with the score: cheaper and worse is no win).`);
    }
  }

  const l = lift(candidate);

  if (l !== null) {
    lines.push('', '## Plugin lift (same session, with vs without the plugin)', '');
    lines.push(`Lift ${pp(l.delta)} (95% CI ${pp(l.ci?.[0])} … ${pp(l.ci?.[1])}): ${l.verdict === 'improved' ? 'the plugin helps' : l.verdict === 'regressed' ? '**the plugin hurts**' : 'no detectable effect'}.`);
  }

  lines.push('', 'Scores are the weighted share of graders passed per run, averaged per case, then over cases. Runs that errored (quota, cost ceiling, crash) are excluded, never counted as failures.');

  return `${lines.join('\n')}\n`;
}

/** Markdown trend of a series: one row per evaluated commit, each compared with the one before. */
export function trendMarkdown(all) {
  // Rejected or mostly-errored records are not points of the trend.
  const series = usable(all);
  const dropped = all.length - series.length;

  if (series.length === 0) return `No valid eval history for this series yet${dropped > 0 ? ` (${dropped} record(s) left out by the validity gate)` : ''}.\n`;

  const head = series[series.length - 1];
  const lines = [`# Trend: ${head.runner} · ${head.model} · CLI ${head.cli}`, '', '| Commit | Date | Overall | Runs | vs previous | Verdict | Lift |', '| --- | --- | --- | --- | --- | --- | --- |'];

  for (let i = 0; i < series.length; i++) {
    const record = series[i];
    const s = summarize(record);
    const prev = i > 0 ? compare(series[i - 1], record) : null;
    const l = lift(record);

    lines.push(`| ${short(record.commit)} | ${String(record.commitDate ?? record.startedAt ?? '').slice(0, 10)} | ${pct(s.overall)} | ${runs(record).valid} | ${prev === null ? '—' : `${pp(prev.delta)} (±${pp(prev.mde).replace('+', '')})`} | ${prev === null ? '—' : VERDICT[prev.verdict]} | ${l === null ? '—' : pp(l.delta)} |`);
  }

  if (dropped > 0) lines.push('', `${dropped} record(s) left out by the validity gate (too many errored runs).`);

  return `${lines.join('\n')}\n`;
}
