#!/usr/bin/env node
// forge-models: the forge plugin's MCP server for model libraries. Choosing sources and logging in happen in Claude
// Code's own dialogs (MCP elicitation): a key goes from the dialog to this server and into the user's credentials
// file, never into the conversation. Without elicitation, every tool says which terminal command does the same.
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { configDir, findProjectRoot, pluginVersion } from '../lib/paths.mjs';
import { chooseSources, fetchModel, formatSearch, listSources, login, saveSettings, searchModels, waitingForKey, DEFAULT_CAP } from '../lib/sources/registry.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs');
const sourcesChosen = () => existsSync(join(configDir(), 'sources.json'));

const pending = new Map();
let nextId = 1;
let client = { form: false, url: false };

function send(message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
}

function request(method, params) {
  const id = `forge-${nextId++}`;

  return new Promise((resolvePromise, reject) => {
    pending.set(id, { resolve: resolvePromise, reject });
    send({ id, method, params });
  });
}

const text = (body, structured) => ({ content: [{ type: 'text', text: body }], ...(structured === undefined ? {} : { structuredContent: structured }) });

/* ---------- dialogs ---------- */

async function ask(message, properties, required = []) {
  if (!client.form) return null;

  const result = await request('elicitation/create', { mode: 'form', message, requestedSchema: { type: 'object', properties, required } });

  return result.action === 'accept' ? result.content ?? {} : null;
}

async function openPage(message, url) {
  if (!client.url) return false;

  const result = await request('elicitation/create', { mode: 'url', message, url, elicitationId: `forge-${Date.now()}` });

  return result.action === 'accept';
}

/** Opens the source's key page, asks for the key in a dialog, checks it, stores it. The key never leaves this process. */
async function loginFlow(source) {
  if (!client.form) return `${source.name} needs a key. Run this in your terminal (it opens the page and asks for the key without echoing it): forge model login ${source.id}`;

  await openPage(`${source.name}: ${source.keyHelp ?? 'get your API key'} The page opens in your browser.`, source.keyUrl);

  const answer = await ask(`Paste your ${source.name} key. It is checked against ${source.name} and stored only for you (${source.keyName}, ~/.config/three.ez/forge/credentials.json); it never enters the conversation.`, {
    key: { type: 'string', title: `${source.name} key`, description: source.keyHelp ?? '' }
  }, ['key']);

  if (answer === null || typeof answer.key !== 'string' || answer.key.trim() === '') return `Not logged in to ${source.name}.`;

  try {
    const result = await login(source.id, answer.key);

    return `Logged in to ${source.name}${result.who && result.who !== 'ok' ? ` as ${result.who}` : ''}.`;
  } catch (error) {
    return `${source.name} refused the key: ${error.message}`;
  }
}

/* ---------- tools ---------- */

async function sourcesTable() {
  const { config, rows } = await listSources();
  const lines = [`Allowed licenses: ${config.licenses.join(', ')}`, ...rows.map((r) => `${r.id}: ${r.state}${r.note ? ` (${r.note})` : ''}`)];

  return { config, rows, body: lines.join('\n') };
}

/** The library dialog: one checkbox per library and the licenses. Returns the choice, or null if dismissed or no dialogs. */
async function chooseDialog(message) {
  const { rows, config } = await sourcesTable();
  const libraries = rows.filter((r) => r.module !== null && r.state !== 'failed');
  const properties = {};

  for (const r of libraries) {
    properties[r.id] = { type: 'boolean', title: r.name, description: r.module.keyName && r.state === 'missing key' ? `${r.module.homepage ?? ''} (needs a free key: you will be asked next)` : r.module.homepage ?? '', default: r.state !== 'disabled' };
  }

  properties.licenses = { type: 'string', title: 'Licenses', enum: ['CC0 only', 'CC0 and CC-BY (the app must credit CC-BY models)'], default: config.licenses.includes('CC-BY-4.0') ? 'CC0 and CC-BY (the app must credit CC-BY models)' : 'CC0 only' };

  const answer = await ask(message, properties);

  if (answer === null) return null;

  return {
    use: libraries.filter((r) => answer[r.id] === true).map((r) => r.id),
    licenses: String(answer.licenses ?? '').startsWith('CC0 and CC-BY') ? ['CC0-1.0', 'CC-BY-4.0'] : ['CC0-1.0']
  };
}

/** Saves the choice, then logs in to every chosen library still missing a key. */
async function applyChoice({ use, licenses }) {
  await chooseSources({ use, licenses });

  const messages = [];

  for (const source of await waitingForKey(use)) messages.push(await loginFlow(source));

  return messages;
}

/** Runs `forge bake <id>` in a child process: the bake (and its first npm ci) must not block this server's reader. */
function bakeModel(root, id) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [CLI, 'bake', id], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';

    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (error) => done({ ok: false, out: '', err: error.message }));
    child.on('close', (code) => done({ ok: code === 0, out: out.trim(), err: err.trim().split('\n').slice(-8).join('\n') }));
  });
}

const TOOLS = [
  {
    name: 'models_search',
    description: 'Search the model libraries (Poly Haven, Smithsonian 3D, Sketchfab, Poly Pizza, your own) for models light enough to bake to a triangle cap. The first time, it asks the user which libraries to use; a chosen library without a key asks to log in. Returns `provider:id` refs for models_fetch.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        category: { type: 'string', description: 'e.g. trees, rocks, plants (Poly Haven categories).' },
        use: { type: 'string', enum: ['instanced', 'static', 'animated'], description: 'Sets the default cap: 4,000 triangles instanced, 40,000 otherwise.' },
        max_triangles: { type: 'integer' },
        sources: { type: 'array', items: { type: 'string' } },
        limit: { type: 'integer' }
      },
      required: ['query']
    },
    async run(args) {
      const only = Array.isArray(args.sources) ? args.sources : null;
      const notes = [];

      if (client.form && !sourcesChosen()) {
        const choice = await chooseDialog('First model search: which libraries should forge use?');

        // Dismissed: keep the defaults and do not ask again on every search (models_setup changes them later).
        if (choice === null) saveSettings({});
        else notes.push(...(await applyChoice(choice)));
      } else if (client.form) {
        for (const source of await waitingForKey(only)) {
          const answer = await ask(`${source.name} is chosen but needs a key. Log in now?`, { login: { type: 'boolean', title: `Log in to ${source.name}`, default: true } });

          if (answer?.login === true) notes.push(await loginFlow(source));
        }
      }

      const cap = Number.isInteger(args.max_triangles) ? args.max_triangles : DEFAULT_CAP[args.use ?? 'instanced'];
      const result = await searchModels(args.query, { category: args.category ?? null, maxTriangles: cap, limit: args.limit ?? 8, only });

      return text([...notes, formatSearch(result)].join('\n'), { rows: result.rows, notes: result.notes, maxTriangles: cap });
    }
  },
  {
    name: 'models_fetch',
    description: 'Download a model (a `provider:id` from models_search) into models/<id>/ of the forge project, with provenance, license and bake settings, then bake it to public/models/<id>.glb (bake: false to skip).',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        project_dir: { type: 'string', description: 'Absolute path of the forge project (pass it; the fallback is the project holding this server\'s start directory).' },
        as: { type: 'string' },
        use: { type: 'string', enum: ['instanced', 'static', 'animated'] },
        max_triangles: { type: 'integer' },
        resolution: { type: 'string', enum: ['1k', '2k', '4k', '8k'] },
        bake: { type: 'boolean', description: 'Default true.' }
      },
      required: ['ref']
    },
    async run(args) {
      const root = typeof args.project_dir === 'string' ? resolve(args.project_dir) : findProjectRoot();

      if (root === null) return { ...text('No forge project here (no forge.json in the current directory or above): pass project_dir.'), isError: true };
      if (!existsSync(root)) return { ...text(`${root} does not exist.`), isError: true };

      const result = await fetchModel(root, args.ref, { id: args.as ?? null, use: args.use ?? 'instanced', maxTriangles: args.max_triangles ?? null, resolution: args.resolution ?? null });
      const p = result.provenance;
      const fetched = `Fetched ${p.name} from ${p.source} (${p.license}${p.attributionRequired ? ', credit required: see models/CREDITS.md' : ''}) into models/${result.id}/.`;
      const structured = { id: result.id, license: p.license, attributionRequired: p.attributionRequired, url: p.url };

      if (args.bake === false) return text(`${fetched} Next: forge bake ${result.id}`, structured);

      const baked = await bakeModel(root, result.id);

      if (!baked.ok) return text(`${fetched}\nThe bake failed:\n${baked.err || baked.out}\nFix it, then run: forge bake ${result.id}`, { ...structured, baked: false });

      return text(`${fetched}\n${baked.out}`, { ...structured, baked: true, file: `public/models/${result.id}.glb` });
    }
  },
  {
    name: 'models_setup',
    description: 'Change which model libraries forge uses and which licenses it allows (a dialog with one checkbox per library), then log in to the chosen ones that need a key; the key never enters the conversation. Returns every library\'s state. Pass `use`/`licenses` to set them without a dialog, `login` to log in to one library.',
    inputSchema: {
      type: 'object',
      properties: {
        use: { type: 'array', items: { type: 'string' }, description: 'Source ids to use; the others are disabled.' },
        licenses: { type: 'array', items: { type: 'string' }, description: 'SPDX ids, e.g. ["CC0-1.0"] or ["CC0-1.0","CC-BY-4.0"].' },
        login: { type: 'string', description: 'Source id to log in to (e.g. sketchfab), without changing the choice.' }
      }
    },
    async run(args) {
      const messages = [];

      if (typeof args.login === 'string') {
        const { rows } = await listSources();
        const source = rows.find((r) => r.id === args.login && r.module !== null);

        if (source === undefined) return { ...text(`No model source "${args.login}".`), isError: true };

        messages.push(typeof source.module.keyName === 'string'
          ? await loginFlow({ id: source.id, name: source.name, keyName: source.module.keyName, keyUrl: source.module.keyUrl, keyHelp: source.module.keyHelp })
          : `${source.name} needs no key.`);
      } else if (Array.isArray(args.use) || Array.isArray(args.licenses)) {
        messages.push(...(await applyChoice({ use: Array.isArray(args.use) ? args.use : null, licenses: Array.isArray(args.licenses) ? args.licenses : null })));
      } else {
        const choice = await chooseDialog('Which model libraries should forge search?');

        if (choice === null) messages.push(client.form ? 'Nothing changed.' : 'This client cannot show dialogs. Choose with: forge model sources use <ids> [--licenses cc0|cc0,cc-by]; log in with: forge model login <id>');
        else messages.push(...(await applyChoice(choice)));
      }

      const { rows, config, body } = await sourcesTable();

      return text([...messages, body].join('\n'), { licenses: config.licenses, sources: rows.map(({ id, name, state, note }) => ({ id, name, state, note })) });
    }
  }
];

/* ---------- protocol ---------- */

async function handle(message) {
  if (message.method === undefined && message.id !== undefined) {
    const waiter = pending.get(message.id);

    if (waiter !== undefined) {
      pending.delete(message.id);
      if (message.error !== undefined) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result ?? {});
    }

    return;
  }

  const { id, method, params = {} } = message;

  try {
    if (method === 'initialize') {
      const elicitation = params.capabilities?.elicitation;

      // An empty elicitation capability means form support (the original spec); `url` must be declared.
      client = { form: elicitation !== undefined && (elicitation.form !== undefined || Object.keys(elicitation).length === 0), url: elicitation?.url !== undefined };
      send({ id, result: { protocolVersion: params.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'forge-models', version: pluginVersion() }, instructions: 'Models for forge projects: models_search, then models_fetch (downloads and bakes to public/models/<id>.glb). models_setup only to change libraries, licenses or log in.' } });
    } else if (method === 'tools/list') {
      send({ id, result: { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
    } else if (method === 'tools/call') {
      const tool = TOOLS.find((t) => t.name === params.name);

      if (tool === undefined) send({ id, error: { code: -32602, message: `Unknown tool ${params.name}` } });
      else send({ id, result: await tool.run(params.arguments ?? {}) });
    } else if (method === 'ping') {
      send({ id, result: {} });
    } else if (id !== undefined) {
      send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (error) {
    if (id !== undefined) send({ id, result: { ...text(`forge: ${error.message}`), isError: true } });
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (line.trim() === '') return;

  let message;

  try {
    message = JSON.parse(line);
  } catch {
    return;
  }

  // Tool calls may wait on a dialog: never block the reader that delivers the dialog's answer.
  void handle(message);
});
