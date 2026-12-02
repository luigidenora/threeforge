#!/usr/bin/env node
// Trend of an eval series from the local history.
//   node tools/evals/report.mjs [--runner claude-plugin-eval|opencode] [--cli <version>] [--model <id>]
// Without --cli/--model it shows the most recent series of the runner.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from './lib/config.mjs';
import { listSeries } from './lib/history.mjs';
import { trendMarkdown } from './lib/report.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);

  return i >= 0 ? argv[i + 1] : fallback;
};
const config = loadConfig();
const runner = opt('runner', 'claude-plugin-eval');
const base = join(config.historyDir, runner, config.plugin);

if (!existsSync(base)) {
  console.log(`No ${runner} history yet in ${config.historyDir}.`);
  process.exit(0);
}

const dirs = readdirSync(base).filter((d) => statSync(join(base, d)).isDirectory()).sort((a, b) => statSync(join(base, b)).mtimeMs - statSync(join(base, a)).mtimeMs);
const wanted = dirs.find((d) => (opt('cli') === undefined || d.startsWith(opt('cli'))) && (opt('model') === undefined || d.includes(opt('model').toLowerCase().replace(/[^a-z0-9.]+/g, '-'))));

if (wanted === undefined) {
  console.log(`No series matches. Known: ${dirs.join(', ')}`);
  process.exit(0);
}

const [cliSlug] = wanted.split('__');
const sample = listSeries(config.historyDir, { runner, plugin: config.plugin, cli: cliSlug, model: wanted.split('__')[1] });

console.log(trendMarkdown(sample));
