#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decisionById, optionById, text } from '../catalog/engine.mjs';
import { acceptRecommendations, evaluate, initBlueprint, readBlueprint, recordDecision } from './lib/blueprint.mjs';
import { contextText, signals } from './lib/context.mjs';
import { detectPaths, formatFindings } from './lib/detect.mjs';
import { runHook } from './lib/hook.mjs';
import { bake, formatBake } from './lib/bake.mjs';
import { CONSTRUCT, constructStatus, ensureConstruct, findPython, runConstruct } from './lib/construct.mjs';
import { parsePort, startLab, stopLab } from './lib/lab.mjs';
import { findProjectRoot, loadCatalog, pluginVersion } from './lib/paths.mjs';
import { LEVELS, readUserProfile, writeUserProfile } from './lib/profile.mjs';
import { scaffold } from './lib/scaffold.mjs';
import { markReviewed } from './lib/state.mjs';

const HELP = `forge ${pluginVersion()} (three.ez AI plugins)

Usage: forge <command> [options]

  context [--json]                     Session context and directives
  level [guided|fluent|expert]         Read or set the user level (stored once per user)
  lang [it|en]                         Read or set the language for lab and lessons
  init [--dir d] [--name n] [--answers json|@file] [--set key=value ...] [--accept]
                                       Create or update forge.json from profile answers
  recommend [--dir d] [--json] [--lang it|en]
                                       Evaluate the catalog rules against the profile
  decide <decision> <option> [--source interview|lab|user] [--note text] [--dir d]
  accept [--dir d]                     Record the recommendation for every open decision
  lab [--project d] [--lab id] [--open] [--port n] | lab --stop | lab --status
  scaffold [--dir d] [--dry-run] [--force | --only-new]
                                       Generate the project from forge.json. --only-new never
                                       overwrites: new files are written, changed hubs proposed in
                                       .forge/proposed/
  bake [ids...] [--check] [--force] [--json]
                                       Bake models/<id>/ (Construct scene or source.glb) into
                                       public/models/<id>.glb: only what changed; --check writes
                                       nothing and fails when a model is stale
  construct <args...> | construct --where
                                       Run the pinned Construct (${CONSTRUCT.tag}); --where prints its
                                       skill folder (SKILL.md, references)
  check [paths...] [--json] [--min error|warn|info]
                                       Run the three.js/WebGPU detector
  mark-reviewed [paths...]             Clear files waiting for review
  catalog [--json] [--lang it|en]      List decisions and options
  doctor                               Check node, npm, browser and WebGPU tooling
  hook                                 Hook entry point (reads the event JSON on stdin)`;

function parse(argv) {
  const positional = [];
  const flags = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }

    const [key, inline] = arg.slice(2).split(/=(.*)/s, 2);
    const next = argv[i + 1];
    const value = inline ?? (next !== undefined && !next.startsWith('--') ? (i++, next) : true);

    if (key === 'set') (flags.set ??= []).push(value);
    else flags[key] = value;
  }

  return { positional, flags };
}

function readJsonArg(value) {
  if (value === undefined || value === true) return {};

  const raw = String(value).startsWith('@') ? readFileSync(String(value).slice(1), 'utf8') : String(value);

  return JSON.parse(raw);
}

function parseSets(sets = []) {
  const answers = {};

  for (const pair of sets) {
    const [key, value] = String(pair).split(/=(.*)/s, 2);

    answers[key] = value;
  }

  return answers;
}

function projectDir(flags) {
  if (typeof flags.dir === 'string') return resolve(flags.dir);
  if (typeof flags.project === 'string') return resolve(flags.project);

  return findProjectRoot() ?? process.cwd();
}

function lang(flags) {
  return typeof flags.lang === 'string' ? flags.lang : readUserProfile().lang ?? 'en';
}

function printRecommendations(dir, flags) {
  const evaluation = evaluate(dir);

  if (evaluation === null) throw new Error(`No forge.json in ${dir}. Run forge init first.`);
  if (flags.json === true) {
    console.log(JSON.stringify({ profile: evaluation.profile, results: evaluation.results, conflicts: evaluation.conflicts }, null, 2));

    return;
  }

  const catalog = loadCatalog();
  const l = lang(flags);

  for (const r of evaluation.results) {
    const decision = decisionById(catalog, r.id);
    const rec = optionById(decision, r.recommended);
    const head = `${text(decision.title, l)}: ${text(rec.label, l)}`;
    const chosen = r.chosen === null ? '' : r.agrees ? `  [decided: ${r.source}]` : `  [decided otherwise: ${text(optionById(decision, r.chosen).label, l)}]`;

    console.log(`${head}${chosen}`);
    if (r.because !== null) console.log(`  ${text(r.because, l)}`);
  }

  for (const c of evaluation.conflicts) console.log(`CONFLICT: ${text(c, l)}`);
}

function printCatalog(flags) {
  const catalog = loadCatalog();
  const l = lang(flags);

  if (flags.json === true) {
    console.log(JSON.stringify(catalog, null, 2));

    return;
  }

  for (const d of catalog.decisions) {
    console.log(`${d.id} — ${text(d.question, l)}${d.lab === null ? '' : `  (lab: ${d.lab})`}`);
    for (const o of d.options) console.log(`  ${o.id}: ${text(o.label, l)}`);
  }
}

function doctor() {
  const rows = [];
  const major = Number(process.versions.node.split('.')[0]);

  rows.push([major >= 22 ? 'ok' : 'fail', `node ${process.versions.node} (need >= 22)`]);

  const npm = spawnSync('npm', ['--version'], { encoding: 'utf8' });

  rows.push([npm.status === 0 ? 'ok' : 'fail', `npm ${npm.stdout?.trim() ?? 'missing'}`]);

  const browsers = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  const found = process.env.CHROMIUM_PATH ?? browsers.find((b) => existsSync(b));

  rows.push([found === undefined ? 'warn' : 'ok', found === undefined ? 'no Chromium found: set CHROMIUM_PATH for browser tests' : `browser for tests: ${found}`]);
  const python = findPython();
  const git = spawnSync('git', ['--version'], { encoding: 'utf8' });
  const construct = constructStatus();

  rows.push([python === null ? 'warn' : 'ok', python === null ? 'no Python 3.10+: needed by Construct to make models (forge bake)' : `python ${python.version} (Construct)`]);
  rows.push([git.status === 0 ? 'ok' : 'warn', git.status === 0 ? git.stdout.trim() : 'no git: needed once to fetch Construct']);
  rows.push([construct.installed ? 'ok' : 'info', construct.installed ? `construct ${construct.override ? 'override' : CONSTRUCT.tag}: ${construct.skillDir}` : `construct ${CONSTRUCT.tag}: fetched on first use (forge construct --where)`]);
  rows.push(['info', 'WebGPU in headless Chromium needs --enable-unsafe-webgpu and a GPU; without it the WebGL2 fallback runs. The fallback never certifies WebGPU.']);

  for (const [status, message] of rows) console.log(`${status.padEnd(4)} ${message}`);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { positional, flags } = parse(rest);

  switch (command) {
    case undefined:
    case 'help':
    case '--help':
      console.log(HELP);

      return;
    case 'context':
      console.log(flags.json === true ? JSON.stringify(signals(), null, 2) : contextText());

      return;
    case 'level':
      if (positional[0] === undefined) console.log(readUserProfile().level ?? 'unset');
      else console.log(`level: ${writeUserProfile({ level: positional[0] }).level}`);

      return;
    case 'lang':
      if (positional[0] === undefined) console.log(readUserProfile().lang ?? 'unset');
      else console.log(`lang: ${writeUserProfile({ lang: positional[0] }).lang}`);

      return;
    case 'init': {
      const dir = typeof flags.dir === 'string' ? resolve(flags.dir) : process.cwd();
      const answers = { ...readJsonArg(flags.answers), ...parseSets(flags.set) };
      const level = readUserProfile().level;

      initBlueprint(dir, { answers, name: typeof flags.name === 'string' ? flags.name : undefined, level });
      if (flags.accept === true) acceptRecommendations(dir);
      printRecommendations(dir, flags);

      return;
    }
    case 'recommend':
      printRecommendations(projectDir(flags), flags);

      return;
    case 'decide': {
      const [id, choice] = positional;

      if (id === undefined || choice === undefined) throw new Error('Usage: forge decide <decision> <option>');

      const dir = projectDir(flags);

      recordDecision(dir, id, choice, {
        source: typeof flags.source === 'string' ? flags.source : 'user',
        note: typeof flags.note === 'string' ? flags.note : null,
        measured: flags.measured === undefined ? null : readJsonArg(flags.measured)
      });
      printRecommendations(dir, flags);

      return;
    }
    case 'accept': {
      const dir = projectDir(flags);

      acceptRecommendations(dir);
      printRecommendations(dir, flags);

      return;
    }
    case 'lab': {
      const dir = projectDir(flags);

      if (flags.stop === true) {
        console.log(await stopLab(dir) ? 'Lab stopped.' : 'No lab running for this project.');

        return;
      }

      if (flags.status === true) {
        console.log(JSON.stringify(signals(dir).project?.lab ?? null));

        return;
      }

      if (readBlueprint(dir) === null) initBlueprint(dir, { level: readUserProfile().level });

      const result = await startLab({
        project: dir,
        lab: typeof flags.lab === 'string' ? flags.lab : null,
        open: flags.open === true,
        port: parsePort(typeof flags.port === 'string' ? flags.port : null),
        log: (m) => console.error(m)
      });

      console.log(`${result.reused ? 'Lab already running' : 'Lab started'}: ${result.url}`);
      console.log('Stop it with: forge lab --stop');

      return;
    }
    case 'scaffold': {
      const result = scaffold(projectDir(flags), { dryRun: flags['dry-run'] === true, force: flags.force === true, onlyNew: flags['only-new'] === true });

      console.log(result.summary);

      return;
    }
    case 'bake': {
      const root = projectDir(flags);
      const picks = evaluate(root)?.picks ?? {};
      const results = bake(root, {
        ids: positional.length > 0 ? positional : null,
        force: flags.force === true,
        check: flags.check === true,
        picks,
        log: (m) => console.error(m)
      });

      console.log(flags.json === true ? JSON.stringify(results, null, 2) : formatBake(results, root));
      if (results.some((r) => r.outcome === 'failed' || (flags.check === true && r.outcome !== 'fresh'))) process.exitCode = 1;

      return;
    }
    case 'construct': {
      if (flags.where === true) {
        const construct = ensureConstruct({ log: (m) => console.error(m) });

        console.log(construct.skillDir);

        return;
      }

      const result = runConstruct(process.argv.slice(3), { inherit: true, log: (m) => console.error(m) });

      process.exitCode = result.status ?? 1;

      return;
    }
    case 'check': {
      const root = findProjectRoot() ?? process.cwd();
      const evaluation = evaluate(root);
      const paths = positional.length > 0 ? positional.map((p) => resolve(p)) : [resolve(root, existsSync(resolve(root, 'src')) ? 'src' : '.')];
      const result = detectPaths(paths, { root, renderer: evaluation?.picks.renderer ?? null });

      if (flags.json === true) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        const out = formatFindings(result.findings, { minSeverity: typeof flags.min === 'string' ? flags.min : 'info' });

        console.log(out === '' ? `No findings in ${result.files} file(s).` : out);
      }

      if (result.findings.some((f) => f.severity === 'error')) process.exitCode = 1;

      return;
    }
    case 'mark-reviewed': {
      const root = findProjectRoot();

      if (root === null) throw new Error('No forge.json in this directory tree.');

      const state = markReviewed(root, positional.length > 0 ? positional : null);

      if (positional.length > 0 && state.cleared < positional.length) {
        console.error(`Cleared ${state.cleared} of ${positional.length} path(s); still waiting: ${state.dirty.join(', ') || 'none'}.`);
      }

      console.log(`Waiting for review: ${state.dirty.length} file(s).`);

      return;
    }
    case 'catalog':
      printCatalog(flags);

      return;
    case 'doctor':
      doctor();

      return;
    case 'hook':
      runHook();

      return;
    default:
      throw new Error(`Unknown command "${command}". Run forge help. Levels: ${LEVELS.join(', ')}.`);
  }
}

main().catch((error) => {
  console.error(`forge: ${error.message}`);
  process.exitCode = 1;
});
