import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MODELS_DIR, USES } from '../bake.mjs';
import { configDir, pluginVersion } from '../paths.mjs';
import { hasSecret, loadSecrets, setSecret } from './credentials.mjs';

/**
 * Model sources: libraries forge can search and download models from. A source is a small module with two calls,
 * `search(query, filters)` and `files(id, options)`; everything that keeps a download safe and honest lives here, once:
 * HTTPS only, safe paths, a size cap, md5 checks, the license allowlist, atomic writes, provenance and credits.
 *
 * Built-in sources live in ./providers/. Your own go in ~/.config/three.ez/forge/sources/<id>.mjs. Settings (allowed
 * licenses, disabled sources, MCP servers to probe) come only from ~/.config/three.ez/forge/sources.json, never from a
 * project, so cloning a project can never make forge run a command or send a key.
 */
const BUILT_IN = join(dirname(fileURLToPath(import.meta.url)), 'providers');
/** Triangles a shipped LOD0 may keep, by use, unless --max-triangles says otherwise. */
export const DEFAULT_CAP = { instanced: 4000, static: 40000, animated: 40000 };
/** Sources heavier than cap × this are not offered: the download and the reduction would cost more than they give. */
const SOURCE_FACTOR = 60;
const SEARCH_TIMEOUT_MS = 15000;

/** Writes the user's source settings (which sources to use, allowed licenses), keeping what it does not change. */
export function saveSettings(patch) {
  const path = join(configDir(), 'sources.json');
  const current = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};

  mkdirSync(configDir(), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ ...current, ...patch }, null, 2)}\n`);

  return settings();
}

export function settings() {
  const path = join(configDir(), 'sources.json');
  const base = { licenses: ['CC0-1.0'], disabled: [], mcp: {} };

  if (!existsSync(path)) return base;

  const user = JSON.parse(readFileSync(path, 'utf8'));

  return { ...base, ...user, licenses: user.licenses ?? base.licenses, disabled: user.disabled ?? [], mcp: user.mcp ?? {} };
}

/** HTTPS, or plain HTTP on this machine only (tests, local mirrors). */
export function allowedUrl(url) {
  const u = new URL(url);

  return u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname));
}

/** What sources fetch with: HTTPS only, forge's User-Agent, extra headers (API keys) only where a source adds them. */
export const http = {
  async json(url, { signal, headers = {} } = {}) {
    if (!allowedUrl(url)) throw new Error(`refusing ${url}: HTTPS only`);

    const res = await fetch(url, { signal, headers: { 'User-Agent': `three.ez-forge/${pluginVersion()}`, Accept: 'application/json', ...headers } });

    if (res.status === 401 || res.status === 403) throw new Error(`${new URL(url).host}: HTTP ${res.status} (missing or invalid key)`);
    if (res.status === 429) throw new Error(`${new URL(url).host}: rate limited (HTTP 429), try again later`);
    if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);

    return res.json();
  },
  async bytes(url, { signal, headers = {} } = {}) {
    if (!allowedUrl(url)) throw new Error(`refusing ${url}: HTTPS only`);

    const res = await fetch(url, { signal, headers: { 'User-Agent': `three.ez-forge/${pluginVersion()}`, ...headers } });

    if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);

    return Buffer.from(await res.arrayBuffer());
  }
};

async function loadModules(dir, origin) {
  if (!existsSync(dir)) return [];

  const out = [];

  for (const file of readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort()) {
    try {
      const mod = (await import(pathToFileURL(join(dir, file)).href)).default;

      if (typeof mod?.id !== 'string' || typeof mod.search !== 'function' || typeof mod.files !== 'function') throw new Error('a source exports default { id, name, search, files }');
      out.push({ ...mod, origin });
    } catch (error) {
      out.push({ id: file.replace(/\.mjs$/, ''), name: file, origin, loadError: error.message });
    }
  }

  return out;
}

/** Every known source with its state: enabled, disabled by you, missing a key, failed to load, or an MCP to probe. */
export async function listSources() {
  loadSecrets();

  const config = settings();
  const modules = [...(await loadModules(BUILT_IN, 'built-in')), ...(await loadModules(join(configDir(), 'sources'), 'yours'))];
  const rows = modules.map((m) => {
    const missing = (m.requires ?? []).filter((name) => process.env[name] === undefined || process.env[name] === '');
    const state = m.loadError !== undefined ? 'failed' : config.disabled.includes(m.id) ? 'disabled' : missing.length > 0 ? 'missing key' : 'enabled';
    const caveats = [typeof m.status === 'function' ? m.status() : null, m.verified === false ? 'unverified against the live API' : null].filter(Boolean);
    const note = m.loadError ?? (missing.length > 0 ? `set ${missing.join(', ')}${m.keyUrl ? ` (${m.keyUrl})` : ''}` : [m.homepage, ...caveats].filter(Boolean).join('; '));

    return { id: m.id, name: m.name, origin: m.origin, state, note, module: m };
  });

  for (const [id, server] of Object.entries(config.mcp)) {
    if (rows.some((r) => r.id === id)) continue;
    rows.push({ id, name: `MCP: ${server.command} ${(server.args ?? []).join(' ')}`.trim(), origin: 'yours', state: 'probe only', note: 'no adapter yet: forge model sources probe ' + id, module: null });
  }

  return { config, rows };
}

/** Checks a key against its source, then stores it for this user (never in a project). Returns who it belongs to. */
export async function login(sourceId, key) {
  const { rows } = await listSources();
  const source = rows.find((r) => r.id === sourceId && r.module !== null);

  if (source === undefined) throw new Error(`No model source "${sourceId}".`);
  if (typeof source.module.keyName !== 'string') throw new Error(`${source.name} needs no key.`);
  if (typeof key !== 'string' || key.trim() === '') throw new Error('Empty key.');

  const who = typeof source.module.validate === 'function' ? await source.module.validate(key.trim(), { http, signal: AbortSignal.timeout(20000) }) : 'stored unchecked';

  setSecret(source.module.keyName, key.trim());
  process.env[source.module.keyName] = key.trim();

  return { source: source.name, keyName: source.module.keyName, who };
}

export async function logout(sourceId) {
  const { rows } = await listSources();
  const source = rows.find((r) => r.id === sourceId && r.module !== null);

  if (source === undefined || typeof source.module.keyName !== 'string') throw new Error(`No model source "${sourceId}" with a key.`);
  setSecret(source.module.keyName, null);

  return { source: source.name, keyName: source.module.keyName, stillInEnvironment: process.env[source.module.keyName] !== undefined && process.env[source.module.keyName] !== '' };
}

/** Uses exactly these sources (the others are disabled); null keeps the current choice. Licenses likewise. */
export async function chooseSources({ use = null, licenses = null } = {}) {
  const { rows } = await listSources();
  const known = rows.filter((r) => r.module !== null).map((r) => r.id);

  if (use !== null) {
    const unknown = use.filter((id) => !known.includes(id));

    if (unknown.length > 0) throw new Error(`Unknown source(s): ${unknown.join(', ')} (known: ${known.join(', ')}).`);
  }

  return saveSettings({
    ...(use === null ? {} : { disabled: known.filter((id) => !use.includes(id)) }),
    ...(licenses === null ? {} : { licenses })
  });
}

/** Sources that are chosen but wait for a key: what a login prompt should offer. */
export async function waitingForKey(only = null) {
  const { rows } = await listSources();

  return rows.filter((r) => r.state === 'missing key' && (only === null || only.includes(r.id))).map((r) => ({ id: r.id, name: r.name, keyName: r.module.keyName, keyUrl: r.module.keyUrl, keyHelp: r.module.keyHelp }));
}

export { hasSecret };

/** Allowed when listed by you; NoDerivatives never, even if listed: the bake modifies every model (reduction, LOD, compression). */
export function licenseAllowed(license, allowed) {
  return typeof license === 'string' && allowed.includes(license) && !/-ND\b/i.test(license);
}

export function attributionRequired(license) {
  return typeof license === 'string' && /^CC-BY/i.test(license);
}

/**
 * Searches every enabled source at once. A source that fails or times out becomes a note; the others still answer.
 * Results keep their source's own order (scores are not comparable across sources) and carry a provider column.
 */
/** The art styles forge knows: a project's `art.style`, a search filter, a ranking signal. */
export const STYLES = ['lowpoly', 'stylized', 'realistic', 'voxel'];
const STYLE_WORDS = { lowpoly: ['low-poly', 'lowpoly', 'low poly', 'flat'], stylized: ['stylized', 'stylised', 'toon', 'cartoon', 'hand-painted'], realistic: ['realistic', 'photoreal', 'scan', 'pbr'], voxel: ['voxel'] };

/** Query words worth matching: lower case, three letters or more, plural s dropped. */
const queryWords = (query) => String(query).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w));

// A query word matches a word that starts or ends with it ("tree" in "trees", "boat" in "rowboat"), never one that
// merely contains it ("tree" in "street").
const wordsOf = (text) => String(text ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const hits = (textWords, w) => textWords.some((t) => t.startsWith(w) || t.endsWith(w));

/** Query words in the name (2 each) or the tags (1 each), averaged; 0 when none matches. */
function wordScore(row, words) {
  const name = wordsOf(row.name);
  const tags = wordsOf((row.categories ?? []).join(' '));

  return words.length === 0 ? 0 : words.reduce((sum, w) => sum + (hits(name, w) ? 2 : hits(tags, w) ? 1 : 0), 0) / words.length;
}

/**
 * How well a row fits: query words in the name (twice as much as in tags), a penalty for heavy reductions, and the
 * project style (a row or source of that style gains, a known other style loses). Comparable across sources.
 */
function relevance(row, words, style, sourceStyles) {
  const name = String(row.name ?? '').toLowerCase();
  const tags = (row.categories ?? []).join(' ').toLowerCase();
  let score = wordScore(row, words);

  if (row.reduction > 1) score -= Math.min(1, Math.log10(row.reduction) / 2);
  if (style !== null) {
    const text = `${name} ${tags}`;

    const other = STYLES.some((s) => s !== style && STYLE_WORDS[s].some((w) => text.includes(w)));

    if (row.style === style || sourceStyles?.includes(style) || STYLE_WORDS[style].some((w) => text.includes(w))) score += other ? 0.5 : 1;
    else if (other || row.style !== undefined || sourceStyles?.length > 0) score -= 0.5;
  }

  return score;
}

/**
 * Searches every enabled source at once and returns the best `limit` rows across all of them, best first, with no
 * source taking more than a third of the list while others have matches: few rows, so few tokens, and a varied pick.
 */
export async function searchModels(query, { category = null, maxTriangles = DEFAULT_CAP.instanced, limit = 12, only = null, style = null, artMissing = false } = {}) {
  const { config, rows: sources } = await listSources();
  const enabled = sources.filter((s) => s.state === 'enabled' && (only === null || only.includes(s.id)));
  const maxSource = maxTriangles * SOURCE_FACTOR;
  const wanted = STYLES.includes(style) ? style : null;
  const words = queryWords(query);
  const notes = [];
  // Promise.resolve().then(): a source that throws synchronously is isolated like one that rejects.
  const options = { category, limit, licenses: config.licenses, maxSourceTriangles: maxSource, style: wanted, http };
  const results = await Promise.allSettled(enabled.map((s) => Promise.resolve().then(() => s.module.search(query, { ...options, signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) }))));
  const found = [];
  let tooHeavy = 0;
  let wrongLicense = 0;

  results.forEach((result, i) => {
    const source = enabled[i];

    if (result.status === 'rejected') {
      notes.push(`${source.name}: ${result.reason?.message ?? result.reason}`);

      return;
    }

    for (const row of result.value) {
      if (!licenseAllowed(row.license, config.licenses)) {
        wrongLicense++;
        continue;
      }
      if (typeof row.polycount === 'number' && row.polycount > maxSource) {
        tooHeavy++;
        continue;
      }

      // A semantic search answers every query with its nearest models: a row that shares no word with the query is
      // not a match, so a query with no model says so instead of listing unrelated ones.
      if (source.module.semantic === true && words.length > 0 && wordScore(row, words) === 0) continue;

      const ranked = { ...row, provider: source.id, ref: `${source.id}:${row.id}`, reduction: typeof row.polycount === 'number' && row.polycount > maxTriangles ? Math.round((row.polycount / maxTriangles) * 10) / 10 : 1 };

      found.push({ ...ranked, score: relevance(ranked, words, wanted, source.module.styles), order: found.length });
    }
  });

  found.sort((a, b) => b.score - a.score || a.order - b.order);

  const perSource = Math.max(2, Math.ceil(limit / 3));
  const taken = new Map();
  const picked = new Set();

  for (const pass of [true, false]) {
    for (const row of found) {
      if (picked.size >= limit) break;
      if (picked.has(row) || (pass && (taken.get(row.provider) ?? 0) >= perSource)) continue;
      picked.add(row);
      taken.set(row.provider, (taken.get(row.provider) ?? 0) + 1);
    }
  }

  const rows = found.filter((row) => picked.has(row)).map(({ score, order, ...row }) => row);

  for (const s of sources) if (s.state !== 'enabled' && s.state !== 'disabled' && (only === null || only.includes(s.id))) notes.push(`${s.name}: ${s.state}${s.note ? ` (${s.note})` : ''}`);

  return { query, style: wanted, artMissing, maxTriangles, maxSource, licenses: config.licenses, rows, more: found.length - rows.length, tooHeavy, wrongLicense, notes, searched: enabled.map((s) => s.id) };
}

function safeRelative(path) {
  const segments = String(path).split('/');

  if (path.startsWith('/') || segments.some((s) => s === '' || s === '.' || s === '..')) throw new Error(`unsafe file path from the source: ${path}`);

  return segments.join(sep);
}

/**
 * Downloads `provider:id` into models/<id>/: the main file as source.gltf or source.glb with what it references, each
 * file checked, plus source.json (provenance and license) and bake.json (use and triangle cap). Nothing is left behind
 * when a check fails.
 */
export async function fetchModel(root, ref, { id = null, use = 'instanced', maxTriangles = null, resolution = null, maxDownloadMb = 200, force = false, log = () => {} } = {}) {
  if (!USES.includes(use)) throw new Error(`--use must be one of ${USES.join(', ')}.`);
  // The bake refuses a cap under 12 triangles: refused here, before anything is downloaded (the MCP tool comes here too).
  if (maxTriangles !== null && !(Number.isInteger(maxTriangles) && maxTriangles >= 12)) throw new Error('--max-triangles must be a whole number, at least 12.');

  const [providerId, slug] = ref.includes(':') ? [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)] : ['polyhaven', ref];
  const { config, rows } = await listSources();
  const source = rows.find((r) => r.id === providerId);

  if (source === undefined || source.module === null) throw new Error(`No model source "${providerId}" (known: ${rows.filter((r) => r.module !== null).map((r) => r.id).join(', ')}).`);
  if (source.state !== 'enabled') throw new Error(`${source.name} is ${source.state}${source.note ? `: ${source.note}` : ''}.`);

  const modelId = (id ?? slug).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const target = join(root, MODELS_DIR, modelId);

  if (existsSync(target) && !force) throw new Error(`models/${modelId} already exists: pass --force to replace it, or --as <id> for another name.`);

  const cap = maxTriangles ?? DEFAULT_CAP[use];
  const { files, meta } = await source.module.files(slug, { resolution: resolution ?? (use === 'instanced' ? '1k' : '2k'), maxTriangles: cap, signal: AbortSignal.timeout(60000), http });

  if (!licenseAllowed(meta.license, config.licenses)) {
    throw new Error(`${meta.name} is ${meta.license ?? 'unlicensed'}, not in your allowed licenses (${config.licenses.join(', ')}). Add it to "licenses" in ${join(configDir(), 'sources.json')} to allow it.`);
  }

  const main = files[0];

  if (main === undefined || !['source.gltf', 'source.glb'].includes(main.path)) throw new Error(`${source.name} did not list source.gltf or source.glb first.`);

  const total = files.reduce((sum, f) => sum + (f.size ?? 0), 0);

  if (total > maxDownloadMb * 1048576) throw new Error(`${meta.name} is ${Math.round(total / 1048576)} MB, over --max-download-mb ${maxDownloadMb}. Pick a lighter model or a lower --resolution.`);

  const work = `${target}.tmp-${process.pid}`;

  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });

  try {
    log(`Downloading ${meta.name} from ${source.name} (${(total / 1048576).toFixed(1)} MB)...`);

    const hashes = {};
    let downloaded = 0;

    for (const file of files) {
      const path = safeRelative(file.path);
      // Downloads never carry a source's key: their URLs are signed or public.
      const bytes = await http.bytes(file.url, { signal: AbortSignal.timeout(120000) });

      if (typeof file.md5 === 'string' && createHash('md5').update(bytes).digest('hex') !== file.md5) throw new Error(`${file.path}: md5 does not match ${source.name}'s (download corrupted or changed).`);
      if (bytes.length > maxDownloadMb * 1048576) throw new Error(`${file.path}: larger than --max-download-mb ${maxDownloadMb}.`);
      mkdirSync(dirname(join(work, path)), { recursive: true });
      writeFileSync(join(work, path), bytes);
      hashes[file.path] = createHash('sha256').update(bytes).digest('hex');
      downloaded += bytes.length;
      if (downloaded > maxDownloadMb * 1048576) throw new Error(`${meta.name}: downloads exceed --max-download-mb ${maxDownloadMb}.`);
    }

    const provenance = {
      provider: source.id,
      source: source.name,
      id: slug,
      name: meta.name,
      url: meta.url,
      license: meta.license,
      attributionRequired: attributionRequired(meta.license),
      authors: meta.authors ?? [],
      polycount: meta.polycount ?? null,
      sizeMetres: meta.size ?? null,
      resolution: meta.resolution ?? null,
      ...(typeof meta.attribution === 'string' ? { attribution: meta.attribution } : {}),
      sha256: hashes
    };

    writeFileSync(join(work, 'source.json'), `${JSON.stringify(provenance, null, 2)}\n`);
    writeFileSync(join(work, 'bake.json'), `${JSON.stringify({ use, maxTriangles: cap })}\n`);
    rmSync(target, { recursive: true, force: true });
    renameSync(work, target);
    writeCredits(root);

    return { id: modelId, dir: target, provenance, bytes: downloaded, cap };
  } catch (error) {
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
}

/** models/CREDITS.md from every source.json: where each library model comes from, its license, and whether the app must credit it. */
export function writeCredits(root) {
  const base = join(root, MODELS_DIR);

  if (!existsSync(base)) return null;

  const rows = [];
  let mustCredit = false;

  for (const id of readdirSync(base).sort()) {
    const file = join(base, id, 'source.json');

    if (!existsSync(file)) continue;

    const s = JSON.parse(readFileSync(file, 'utf8'));

    mustCredit ||= s.attributionRequired === true;
    rows.push(`| ${id} | [${s.name}](${s.url}) | ${s.source ?? s.provider} | ${(s.authors ?? []).join(', ')} | ${s.license} | ${s.attributionRequired ? `**yes: show it in the app**${s.attribution ? ` (${s.attribution.replace(/\|/g, '/')})` : ''}` : 'no'} |`);
  }

  if (rows.length === 0) return null;

  const path = join(base, 'CREDITS.md');
  const generated = rows.some((r) => r.includes('LicenseRef-Generated'));
  const intro = mustCredit
    ? 'Some models below are CC-BY: the app must show their credit (author, title, license) where users can see it.'
    : generated
      ? 'No model below requires a credit: library ones are public domain (CC0), generated ones belong to the user under the provider\'s terms.'
      : 'Every model below is public domain (CC0): no credit is required, they are listed anyway.';

  writeFileSync(path, `# Model credits\n\n${intro}\n\n| Model | Source | From | Authors | License | Credit required |\n| --- | --- | --- | --- | --- | --- |\n${rows.join('\n')}\n`);

  return relative(root, path);
}

export function formatSearch(result) {
  const lines = [];

  if (result.rows.length === 0) {
    lines.push(`No model for "${result.query}" in ${result.searched.join(', ') || 'no enabled source'} under ${result.maxSource.toLocaleString('en')} source triangles with licenses ${result.licenses.join(', ')}.`);
  } else {
    lines.push(`Models for "${result.query}"${result.style ? ` in a ${result.style} style` : ''}, best first (licenses ${result.licenses.join(', ')}; cap ${result.maxTriangles.toLocaleString('en')} triangles per LOD0; source counts are indicative):`, '');

    for (const r of result.rows) {
      const size = r.size === null || r.size === undefined ? '' : `  ${r.size.join(' × ')} m`;
      const reduce = r.reduction > 1 ? `  bake reduces ×${r.reduction}` : '';

      lines.push(`${r.ref}  ${r.polycount?.toLocaleString('en') ?? '?'} tris${reduce}${size}  ${r.license}  ${r.name}`);
      lines.push(`  ${r.url}${r.preview ? `  preview: ${r.preview}` : ''}`);
    }
  }

  if (result.more > 0) lines.push('', `${result.more} lower match(es) not shown: other words${result.style ? '' : ', a style (lowpoly, stylized, realistic, voxel)'} or --limit for more.`);
  if (result.tooHeavy > 0) lines.push(`${result.tooHeavy} heavier match(es) hidden (over ${result.maxSource.toLocaleString('en')} source triangles: raise --max-triangles).`);
  if (result.wrongLicense > 0) lines.push(`${result.wrongLicense} match(es) hidden for their license.`);
  for (const note of result.notes) lines.push(`note: ${note}`);
  if (result.artMissing) lines.push('', 'No art direction in this project yet: ask the user (the designer or art director first) for references, a storyboard, drawings or a style word, store them with forge art, then search again in that style.');
  if (result.rows.length > 0) lines.push('', 'Show the user each candidate you propose with its preview image and page link, never the names alone.', 'Fetch one: forge model fetch <provider:id> [--as <id>] [--use instanced|static] [--max-triangles n], then forge bake');
  lines.push(`${result.rows.length > 0 ? 'None fits the look' : 'Nothing here'}: generate one from a picture (forge model generate, reference/models.md#generating-a-model), never from primitives.`);

  return lines.join('\n');
}
