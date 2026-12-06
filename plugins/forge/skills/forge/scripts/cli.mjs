#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { decisionById, optionById, text } from '../catalog/engine.mjs';
import { acceptRecommendations, evaluate, initBlueprint, readBlueprint, recordDecision } from './lib/blueprint.mjs';
import { contextText, signals } from './lib/context.mjs';
import { detectPaths, formatFindings } from './lib/detect.mjs';
import { runHook, trackEdit } from './lib/hook.mjs';
import { addReferences, artLine, readArt, setArt } from './lib/art.mjs';
import { bake, formatBake } from './lib/bake.mjs';
import { CONSTRUCT, constructStatus, ensureConstruct, findPython, runConstruct } from './lib/construct.mjs';
import { connectMcp } from './lib/sources/mcp-client.mjs';
import { isRemoteSession, openBrowser, startKeyPage } from './lib/sources/key-page.mjs';
import { chooseSources, DEFAULT_CAP, fetchModel, formatSearch, listSources, login, logout, searchModels, settings, writeCredits } from './lib/sources/registry.mjs';
import { generateModel, resumeGeneration } from './lib/sources/generate.mjs';
import { parsePort, startLab, stopLab } from './lib/lab.mjs';
import { findProjectRoot, loadCatalog, pluginVersion } from './lib/paths.mjs';
import { LEVELS, readUserProfile, writeUserProfile } from './lib/profile.mjs';
import { scaffold } from './lib/scaffold.mjs';
import { markReviewed } from './lib/state.mjs';
import { updateNotice, updateStatus } from './lib/update.mjs';

const HELP = `forge ${pluginVersion()} (three.ez AI plugins)

Usage: forge <command> [options]

  context [--json]                     Session context and directives
  level [guided|fluent|expert]         Read or set the user level (stored once per user)
  art [--style lowpoly|stylized|realistic|voxel] [--notes text] [--inspiration <link|name>]... [add <image...>]
                                       The project's art direction in forge.json: style, notes, inspiration
                                       links or names, and reference images copied to art/references/ (committed)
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
                                       Bake models/<id>/ (a library model or source.glb) into
                                       public/models/<id>.glb: only what changed; --check writes
                                       nothing and fails when a model is stale
  model search <query...> [--style lowpoly|stylized|realistic|voxel] [--use instanced|static] [--max-triangles n]
               [--source a,b] [--limit n] [--json]
                                       Search every enabled model library at once, best first, for
                                       models light enough to reduce to the triangle cap
  model fetch <provider:id> [--as id] [--use instanced|static|animated] [--max-triangles n]
              [--resolution 1k|2k|4k|8k] [--max-download-mb n] [--force]
                                       Download a model into models/<id>/ (checked), with source.json,
                                       bake.json and models/CREDITS.md; then forge bake
  model sources [use <ids> [--licenses cc0|cc0,cc-by]] [probe <id>]
                                       List the model sources and their state; choose which to use;
                                       probe an MCP server from your sources.json to see its tools
  model login <source> [--terminal] | model logout <source>
                                       Store (or remove) a source's API key for this user: a one-time
                                       page on this machine with a password field (--terminal: asks
                                       here without echoing); the key is checked with the source
  model generate (--image <png|jpg|webp|https> | --prompt "<object>") [--as id] [--model m]
               [--style lowpoly|stylized|realistic] [--use ...] [--confirm] | --resume <id>
                                       No library model fits: make one with 3D Valley (key: model
                                       login 3dvalley). Without --confirm it only prints the price.
  model credits                        Rewrite models/CREDITS.md from every source.json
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

    if (key === 'set' || key === 'inspiration') (flags[key] ??= []).push(value);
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

/** A secret from the terminal without echo, or the first line of stdin when it is not a terminal. */
function readSecret(prompt) {
  return new Promise((resolvePromise) => {
    const input = process.stdin;

    if (!input.isTTY) {
      let data = '';

      input.setEncoding('utf8');
      input.on('data', (chunk) => (data += chunk));
      input.on('end', () => resolvePromise(data.split('\n')[0].trim()));

      return;
    }

    process.stderr.write(prompt);
    input.setRawMode(true);
    input.setEncoding('utf8');

    let value = '';
    const onData = (char) => {
      if (char === '\r' || char === '\n' || char === '\u0004') {
        input.setRawMode(false);
        input.pause();
        input.off('data', onData);
        process.stderr.write('\n');
        resolvePromise(value.trim());
      } else if (char === '\u0003') {
        input.setRawMode(false);
        process.exit(130);
      } else if (char === '\u007f') {
        value = value.slice(0, -1);
      } else {
        value += char;
      }
    };

    input.on('data', onData);
    input.resume();
  });
}

/**
 * Construct (and the Python it needs) is only for users who ask to create models: its rows show only with --construct
 * or in a project that already has Construct scenes, so no agent goes installing Python for anything else.
 */
async function doctor({ construct = false } = {}) {
  const rows = [];
  const major = Number(process.versions.node.split('.')[0]);

  rows.push([major >= 22 ? 'ok' : 'fail', `node ${process.versions.node} (need >= 22)`]);

  const npm = spawnSync('npm', ['--version'], { encoding: 'utf8' });

  rows.push([npm.status === 0 ? 'ok' : 'fail', `npm ${npm.stdout?.trim() ?? 'missing'}`]);

  const browsers = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  const found = process.env.CHROMIUM_PATH ?? browsers.find((b) => existsSync(b));

  rows.push([found === undefined ? 'warn' : 'ok', found === undefined ? 'no Chromium found: set CHROMIUM_PATH for browser tests' : `browser for tests: ${found}`]);
  const root = findProjectRoot();
  const hasScenes = root !== null && existsSync(join(root, 'models')) && readdirSync(join(root, 'models')).some((id) => existsSync(join(root, 'models', id, 'scene.json')));

  if (construct || hasScenes) {
    const python = findPython();
    const git = spawnSync('git', ['--version'], { encoding: 'utf8' });
    const status = constructStatus();

    rows.push([python === null ? 'warn' : 'ok', python === null ? 'no Python 3.10+: needed only to create models with Construct' : `python ${python.version} (Construct)`]);
    rows.push([git.status === 0 ? 'ok' : 'warn', git.status === 0 ? git.stdout.trim() : 'no git: needed once to fetch Construct']);
    rows.push([status.installed ? 'ok' : 'info', status.installed ? `construct ${status.override ? 'override' : CONSTRUCT.tag}: ${status.skillDir}` : `construct ${CONSTRUCT.tag}: fetched on first use (forge construct --where)`]);
  }
  const update = await updateStatus({ force: true });

  rows.push({
    off: ['info', `forge ${update.installed}: update check off (THREE_EZ_FORGE_NO_UPDATE_CHECK, CI or a test run)`],
    unknown: ['warn', `forge ${update.installed}: could not read the releases on GitHub to look for a newer one`],
    current: ['ok', `forge ${update.installed}, the latest release`],
    newer: ['warn', `forge ${update.installed}: ${update.latest} is out${update.url ? ` (${update.url})` : ''}, update with: ${update.command}`]
  }[update.state]);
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
    case 'context': {
      if (flags.json === true) {
        console.log(JSON.stringify(signals(), null, 2));

        return;
      }
      console.log(contextText());

      const notice = await updateNotice();

      if (notice !== null) console.log(notice);

      return;
    }
    case 'level':
      if (positional[0] === undefined) console.log(readUserProfile().level ?? 'unset');
      else console.log(`level: ${writeUserProfile({ level: positional[0] }).level}`);

      return;
    case 'art': {
      const root = findProjectRoot();

      if (root === null) throw new Error('No forge.json in this directory tree: run forge init first.');
      if (positional[0] === 'add') {
        if (positional.length < 2) throw new Error('Usage: forge art add <image...>');
        addReferences(root, positional.slice(1).map((f) => resolve(f)));
      }
      if (typeof flags.style === 'string' || typeof flags.notes === 'string' || Array.isArray(flags.inspiration)) {
        setArt(root, { style: flags.style, notes: typeof flags.notes === 'string' ? flags.notes : undefined, inspiration: (flags.inspiration ?? []).filter((v) => typeof v === 'string') });
      }

      const art = readArt(root);

      console.log(art === null ? 'No art direction yet: forge art --style <lowpoly|stylized|realistic|voxel> [--notes "..."] [--inspiration "<link or name>"], forge art add <images...>' : [artLine(art), ...art.references.map((r) => `  ${r}`), ...(art.inspiration ?? []).map((i) => `  inspiration: ${i}`)].join('\n'));

      return;
    }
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
    case 'model': {
      const [action, ...rest] = positional;
      // A number flag is a whole number in range or an error, never NaN or a cap the bake refuses after a download.
      const intFlag = (name, min, fallback, { whole = true } = {}) => {
        if (flags[name] === undefined) return fallback;

        const n = Number(flags[name]);

        if (typeof flags[name] !== 'string' || flags[name].trim() === '' || !Number.isFinite(n) || (whole && !Number.isInteger(n)) || n < min || (!whole && n <= 0)) {
          throw new Error(`--${name} must be ${whole ? `a whole number, at least ${min}` : 'a number above 0'}.`);
        }

        return n;
      };
      const root = projectDir(flags);
      const use = typeof flags.use === 'string' ? flags.use : 'instanced';
      const maxTriangles = intFlag('max-triangles', 12, null);
      const cap = maxTriangles ?? DEFAULT_CAP[use] ?? DEFAULT_CAP.instanced;

      if (action === 'search') {
        if (rest.length === 0) throw new Error('Usage: forge model search <query...>');

        const result = await searchModels(rest.join(' '), {
          category: typeof flags.category === 'string' ? flags.category : null,
          maxTriangles: cap,
          limit: intFlag('limit', 1, 12),
          only: typeof flags.source === 'string' ? flags.source.split(',') : null,
          style: typeof flags.style === 'string' ? flags.style : (readArt(findProjectRoot())?.style ?? null),
          artMissing: findProjectRoot() !== null && readArt(findProjectRoot()) === null
        });

        console.log(flags.json === true ? JSON.stringify(result, null, 2) : formatSearch(result));

        return;
      }

      if (action === 'generate') {
        const result = typeof flags.resume === 'string'
          ? await resumeGeneration(root, flags.resume, { force: flags.force === true })
          : await generateModel(root, {
            image: typeof flags.image === 'string' ? (/^https:\/\//i.test(flags.image) ? flags.image : resolve(flags.image)) : null,
            prompt: typeof flags.prompt === 'string' ? flags.prompt : null,
            id: typeof flags.as === 'string' ? flags.as : null,
            model: typeof flags.model === 'string' ? flags.model : null,
            style: typeof flags.style === 'string' ? flags.style : (readArt(root)?.style ?? null),
            use,
            maxTriangles,
            confirm: flags.confirm === true,
            force: flags.force === true
          });

        console.log(result.text);

        return;
      }

      if (action === 'fetch') {
        if (rest.length !== 1) throw new Error('Usage: forge model fetch <provider:id> [--as id]');

        const result = await fetchModel(root, rest[0], {
          id: typeof flags.as === 'string' ? flags.as : null,
          use,
          maxTriangles,
          resolution: typeof flags.resolution === 'string' ? flags.resolution : null,
          maxDownloadMb: intFlag('max-download-mb', 0, 200, { whole: false }),
          force: flags.force === true,
          log: (m) => console.error(m)
        });

        const p = result.provenance;

        console.log(`Fetched ${p.name} from ${p.source} (${p.url}, ${p.license}${p.attributionRequired ? ': the app must credit it, see models/CREDITS.md' : ''}) into models/${result.id}/: ${(result.bytes / 1048576).toFixed(1)} MB, ${p.polycount?.toLocaleString('en') ?? '?'} source triangles, cap ${result.cap.toLocaleString('en')}.\nNext: forge bake ${result.id}`);

        return;
      }

      if (action === 'sources' && rest[0] === 'use') {
        const licenses = typeof flags.licenses === 'string' ? flags.licenses.split(',').map((l) => ({ cc0: 'CC0-1.0', 'cc-by': 'CC-BY-4.0' })[l.trim().toLowerCase()] ?? l.trim()) : null;

        await chooseSources({ use: rest[1] === undefined ? null : rest[1].split(','), licenses });

        const { config, rows } = await listSources();

        console.log(`Allowed licenses: ${config.licenses.join(', ')}`);
        for (const r of rows) console.log(`${r.id.padEnd(14)} ${r.state}`);

        return;
      }

      if (action === 'login' || action === 'logout') {
        const id = rest[0];

        if (id === undefined) throw new Error(`Usage: forge model ${action} <source>`);
        if (action === 'logout') {
          const r = await logout(id);

          console.log(`Removed the stored ${r.source} key (${r.keyName}).${r.stillInEnvironment ? ` ${r.keyName} is still set in your environment.` : ''}`);

          return;
        }

        const { rows } = await listSources();
        const source = rows.find((r) => r.id === id && r.module !== null);

        if (source === undefined || typeof source.module.keyName !== 'string') throw new Error(`No model source "${id}" with a key.`);

        // Default: a one-time page on this machine with a password field. --terminal (or a remote shell, whose
        // browser cannot reach this machine) asks in the terminal instead.
        if (flags.terminal !== true && !isRemoteSession()) {
          const keyPage = await startKeyPage({ id: source.id, name: source.name, keyName: source.module.keyName, keyUrl: source.module.keyUrl, keyHelp: source.module.keyHelp }, { keepAlive: true });

          console.log(`Paste your ${source.name} key in this page${openBrowser(keyPage.url) ? ' (opening it in your browser)' : ''}:\n${keyPage.url}\nWaiting for it (10 minutes; Ctrl+C to stop, --terminal to type it here instead)...`);

          const outcome = await keyPage.done;

          console.log(outcome.message);
          if (!outcome.ok) process.exitCode = 1;

          return;
        }

        if (process.stdin.isTTY && source.module.keyUrl) {
          console.error(`${source.module.keyHelp ?? ''}\nOpening ${source.module.keyUrl}`);
          spawnSync(process.platform === 'darwin' ? 'open' : 'xdg-open', [source.module.keyUrl], { stdio: 'ignore' });
        }

        const key = await readSecret(`${source.name} key: `);
        const r = await login(id, key);

        console.log(`Logged in to ${r.source}${r.who && r.who !== 'ok' ? ` as ${r.who}` : ''}: key stored for you only (${r.keyName}).`);

        return;
      }

      if (action === 'sources' && rest[0] === 'probe') {
        const server = settings().mcp[rest[1]];

        if (server === undefined) throw new Error(`No MCP server "${rest[1]}" in your sources.json ("mcp": { "<id>": { "command": ..., "args": [...], "env": ["KEY_VAR"] } }).`);

        const client = connectMcp(server);

        try {
          const tools = await client.listTools();

          console.log(flags.json === true ? JSON.stringify(tools, null, 2) : tools.map((t) => `${t.name}: ${(t.description ?? '').split('\n')[0]}\n  input: ${JSON.stringify(t.inputSchema?.properties ?? {})}`).join('\n'));
        } finally {
          client.close();
        }

        return;
      }

      if (action === 'sources') {
        const { config, rows } = await listSources();

        console.log(`Allowed licenses: ${config.licenses.join(', ')}\n`);
        for (const r of rows) console.log(`${r.id.padEnd(14)} ${r.state.padEnd(12)} ${r.origin.padEnd(9)} ${r.name}${r.note ? `  (${r.note})` : ''}`);

        return;
      }

      if (action === 'credits') {
        console.log(writeCredits(root) ?? 'No library models (no models/*/source.json).');

        return;
      }

      throw new Error('Usage: forge model search <query...> | forge model fetch <provider:id> | forge model sources [probe <id>] | forge model credits');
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

      // Named files count as edited: without hooks, this is what marks them for review (REVIEW_PENDING).
      for (const path of paths) if (existsSync(path) && statSync(path).isFile()) trackEdit(path);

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
      await doctor({ construct: flags.construct === true });

      return;
    case 'hook':
      await runHook();

      return;
    default:
      throw new Error(`Unknown command "${command}". Run forge help. Levels: ${LEVELS.join(', ')}.`);
  }
}

main().catch((error) => {
  console.error(`forge: ${error.message}`);
  process.exitCode = 1;
});
