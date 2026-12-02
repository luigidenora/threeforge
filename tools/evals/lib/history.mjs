import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { accumulate } from './stats.mjs';

/**
 * Local, untracked eval history: one file per (runner, plugin, CLI, model, commit), merged across nights, plus a
 * spend ledger for the weekly cap. Kept outside the repository so the nightly push never sees a dirty tree.
 */
export function slug(value) {
  return String(value ?? 'unknown').toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'unknown';
}

export function seriesDir(historyDir, { runner, plugin, cli, model }) {
  return join(historyDir, runner, plugin, `${slug(cli)}__${slug(model)}`);
}

export function recordPath(historyDir, record) {
  return join(seriesDir(historyDir, record), `${record.commit}.json`);
}

export function readRecord(historyDir, key) {
  const path = recordPath(historyDir, key);

  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}

/** Stores a record, adding its runs to the record of the same commit when one exists. */
export function saveRecord(historyDir, record) {
  const path = recordPath(historyDir, record);
  const existing = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
  let merged = existing === null ? record : accumulate(existing, record);

  if (existing?.baseline !== undefined || record.baseline !== undefined) {
    const baseline = existing?.baseline === undefined ? record.baseline : record.baseline === undefined ? existing.baseline : accumulate({ cases: existing.baseline }, { cases: record.baseline }).cases;

    merged = { ...merged, baseline };
  }

  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, `${JSON.stringify(merged, null, 2)}\n`);

  return merged;
}

/** Every record of a series, oldest commit first (by commit date). */
export function listSeries(historyDir, key) {
  const dir = seriesDir(historyDir, key);

  if (!existsSync(dir)) return [];

  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')))
    .sort((a, b) => String(a.commitDate ?? a.startedAt).localeCompare(String(b.commitDate ?? b.startedAt)));
}

export function logSpend(historyDir, entry) {
  mkdirSync(historyDir, { recursive: true });
  appendFileSync(join(historyDir, 'ledger.jsonl'), `${JSON.stringify(entry)}\n`);
}

/** Spend of `runner` in the 7 days before `now`. */
export function weeklySpend(historyDir, runner, now = new Date()) {
  const file = join(historyDir, 'ledger.jsonl');

  if (!existsSync(file)) return 0;

  const since = now.getTime() - 7 * 24 * 3600 * 1000;
  let total = 0;

  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.trim() === '') continue;

    try {
      const entry = JSON.parse(line);

      if (entry.runner === runner && Date.parse(entry.at) >= since) total += entry.costUsd ?? 0;
    } catch {
      // a torn line from an interrupted run
    }
  }

  return total;
}
