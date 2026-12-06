// Generating a model when no library has one, without Python: a picture (the user's reference or drawing, or one
// from the host's image tool) becomes a 3D model through 3D Valley's job API, or a description does (the provider paints
// the picture first). Every run is priced first (the quote is kept in .forge/jobs) and spends only with `confirm`, for
// the same request and model, capped at the quoted price, so the user agrees to each spend. The result is models/<id>/source.glb like a library model, with a source.json that records how it was
// made; the bake does the rest. Fields from 3D Valley's OpenAPI, API docs (output.glb.url, output.stats) and live /tools
// list (2026-12-05); output.image is inferred from the tool's outputs. Not yet run with a live key; API runs cost credits.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative } from 'node:path';
import { ensureStateDir } from '../blueprint.mjs';
import { MODELS_DIR, USES } from '../bake.mjs';
import { pluginVersion } from '../paths.mjs';
import { loadSecrets } from './credentials.mjs';
import { allowedUrl, DEFAULT_CAP, http, writeCredits } from './registry.mjs';

const api = () => (process.env.THREE_EZ_FORGE_3DVALLEY_API ?? 'https://3dvalley.com/api/v1').replace(/\/$/, '');
const KEY = 'THREE_D_VALLEY_API_KEY';
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const MAX_IMAGE = 10 * 1048576;
/** Styles the picture stage of text-to-3d knows. */
const PICTURE_STYLES = ['realistic', 'lowpoly', 'stylized'];

const slug = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'model';
const jobsDir = (root) => {
  const dir = join(ensureStateDir(root), 'jobs');

  mkdirSync(dir, { recursive: true });

  return dir;
};
const jobFile = (root, id) => join(jobsDir(root), `${id}.json`);
const quoteFile = (root, id) => join(jobsDir(root), `${id}.quote.json`);
const failuresFile = (root) => join(jobsDir(root), 'failures.json');
const MODEL_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PICTURE_MAGIC = { 'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, 'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' };
const readFailures = (root) => (existsSync(failuresFile(root)) ? JSON.parse(readFileSync(failuresFile(root), 'utf8')) : {});

/** A failed job is remembered by its request, so the next try gets a new idempotency key instead of the failed job. */
function rememberFailure(root, base, jobId) {
  writeFileSync(failuresFile(root), `${JSON.stringify({ ...readFailures(root), [base]: jobId }, null, 2)}\n`);
}

/** What a run would do and cost, from the provider's public price list (no key needed). */
export async function generationPlan({ image = null, prompt = null, model = null }) {
  if ((image === null) === (prompt === null)) throw new Error('Give one of --image <file or https URL> or --prompt "<description>".');

  const tool = image !== null ? 'image-to-3d' : 'text-to-3d';
  const list = await http.json(`${api()}/tools`, { signal: AbortSignal.timeout(20000) });
  const entry = (Array.isArray(list) ? list : (list.tools ?? list.data ?? [])).find((t) => t.id === tool);

  if (entry === undefined) throw new Error(`3D Valley does not list the ${tool} tool any more.`);

  const chosen = model === null ? (entry.models.find((m) => m.default) ?? entry.models[0]) : entry.models.find((m) => m.id === model);

  if (chosen === undefined) throw new Error(`No ${tool} model "${model}": ${entry.models.map((m) => `${m.id} (${m.credits} credits)`).join(', ')}.`);

  // No valid price, no cap: nothing is sent without one.
  if (!Number.isInteger(chosen.credits) || chosen.credits <= 0) throw new Error(`3D Valley lists no valid price for ${chosen.id ?? 'its model'}: nothing was spent.`);

  return { tool, toolName: entry.name, model: chosen.id, modelName: chosen.name, credits: chosen.credits, seconds: chosen.seconds ?? null };
}

export function formatPlan(plan, { image, prompt, id, maxFaces }) {
  return [
    `${plan.toolName} with ${plan.modelName}: ${plan.credits} credits ($${(plan.credits / 100).toFixed(2)}), about ${plan.seconds ?? '?'} s, into models/${id}/ (at most ${maxFaces.toLocaleString('en')} triangles before the bake).`,
    image !== null ? `From the picture ${image}.` : `From the description "${prompt}" (3D Valley paints the picture first and returns it too).`,
    `The result belongs to the user under 3D Valley's terms. Show the user ${image !== null ? 'the picture and ' : ''}this price; run again with --confirm only once they agree.`
  ].join('\n');
}

/** A local picture as a data: URI (checked type and size), or an https URL as it is. */
function pictureInput(image) {
  if (/^https:\/\//i.test(image)) return { value: image, record: { url: image } };

  const type = IMAGE_TYPES[extname(image).toLowerCase()];

  if (type === undefined) throw new Error(`${image}: the picture must be PNG, JPEG or WebP.`);
  if (!existsSync(image)) throw new Error(`${image}: not found.`);
  if (statSync(image).size > MAX_IMAGE) throw new Error(`${image}: over 10 MB; export a smaller picture.`);

  const bytes = readFileSync(image);

  if (!PICTURE_MAGIC[type](bytes)) throw new Error(`${image}: not a ${type.slice(6).toUpperCase()} picture.`);

  return { value: `data:${type};base64,${bytes.toString('base64')}`, record: { file: basename(image), sha256: createHash('sha256').update(bytes).digest('hex') } };
}

function auth() {
  loadSecrets();

  const key = process.env[KEY];

  if (key === undefined || key === '') throw new Error('Generating needs a 3D Valley key (free account): forge model login 3dvalley.');

  return { Authorization: `Bearer ${key}`, 'User-Agent': `three.ez-forge/${pluginVersion()}`, 'Content-Type': 'application/json', Accept: 'application/json' };
}

async function call(method, path, { body, headers = {}, signal } = {}) {
  const res = await fetch(`${api()}${path}`, { method, signal, headers: { ...auth(), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));

  if (!res.ok) throw new Error(`3D Valley: ${data.error?.message ?? data.error?.code ?? `HTTP ${res.status}`}${res.status === 402 ? ' (not enough credits)' : ''}`);

  return data;
}

/**
 * Starts a generation (only with confirm). A job that finishes within the wait is written at once; a longer one is
 * remembered in .forge/jobs/ and finished by resumeGeneration.
 */
export async function generateModel(root, { image = null, prompt = null, id = null, model = null, style = null, use = 'instanced', maxTriangles = null, confirm = false, force = false, waitSeconds = 50 } = {}) {
  if (!USES.includes(use)) throw new Error(`--use must be one of ${USES.join(', ')}.`);
  if (prompt !== null && prompt.trim() === '') throw new Error('--prompt needs a description of the object.');
  if (maxTriangles !== null && !(Number.isInteger(maxTriangles) && maxTriangles >= 12)) throw new Error('--max-triangles must be a whole number, at least 12.');

  const modelId = slug(id ?? prompt ?? basename(image ?? 'model', extname(image ?? '')));
  const target = join(root, MODELS_DIR, modelId);
  const cap = maxTriangles ?? DEFAULT_CAP[use];
  const maxFaces = Math.min(1_000_000, Math.max(5000, cap * 2));
  if (existsSync(target) && !force) throw new Error(`models/${modelId} already exists: pass --force to replace it, or --as <id> for another name.`);

  const picture = image === null ? null : pictureInput(image);
  const request = picture === null ? { prompt } : { image: picture.record };

  if (!confirm) {
    const plan = await generationPlan({ image, prompt, model });

    writeFileSync(quoteFile(root, modelId), `${JSON.stringify({ request, tool: plan.tool, model: plan.model, credits: plan.credits, at: new Date().toISOString() }, null, 2)}\n`);

    return { state: 'priced', id: modelId, plan, text: formatPlan(plan, { image, prompt, id: modelId, maxFaces }) };
  }

  // A paid job still running under this name would be lost to --resume: finish it first.
  if (existsSync(jobFile(root, modelId)) && !force) throw new Error(`A generation of ${modelId} is still running: forge model generate --resume ${modelId} (or --as <id> for another one).`);

  const quote = existsSync(quoteFile(root, modelId)) ? JSON.parse(readFileSync(quoteFile(root, modelId), 'utf8')) : null;

  if (quote === null || JSON.stringify(quote.request) !== JSON.stringify(request) || (model !== null && model !== quote.model)) {
    throw new Error('Price it first: run the same command without --confirm and show the user the price. Nothing was spent.');
  }

  const plan = await generationPlan({ image, prompt, model: quote.model });

  if (plan.credits > quote.credits) throw new Error(`The price went up from ${quote.credits} to ${plan.credits} credits since it was shown: show the user the new price (run without --confirm) and ask again. Nothing was spent.`);
  const options = { max_faces: maxFaces, ...(plan.tool === 'text-to-3d' && PICTURE_STYLES.includes(style) ? { style } : {}) };
  const body = { tool: plan.tool, model: plan.model, input: picture === null ? { prompt } : { image: picture.value }, options, max_credits: quote.credits };
  // Same request, same key: a retry after a lost answer reattaches to the job already paid for (3D Valley keeps keys
  // 24 hours). A new key after a failure (or with --force), or 3D Valley would hand back the same failed job.
  const base = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  const salt = force ? randomBytes(8).toString('hex') : (readFailures(root)[base] ?? '');
  const idempotency = salt === '' ? base : createHash('sha256').update(`${base}:${salt}`).digest('hex');
  let job;

  try {
    job = await call('POST', '/jobs', { body, headers: { 'Idempotency-Key': idempotency, Prefer: `wait=${Math.min(50, waitSeconds)}` }, signal: AbortSignal.timeout((waitSeconds + 30) * 1000) });
  } catch (error) {
    if (error.name !== 'TimeoutError' && error.name !== 'AbortError') throw error;
    throw new Error('3D Valley did not answer in time. Run the same command again, without --force: the same request reattaches to the job if it started and is never paid twice.');
  }

  const record = { id: modelId, job: job.id, base, tool: plan.tool, model: plan.model, prompt, image: picture?.record ?? null, style: options.style ?? null, use, cap, force, startedAt: new Date().toISOString() };

  if (job.status === 'succeeded') {
    rmSync(quoteFile(root, modelId), { force: true });

    return finish(root, record, job, force);
  }
  if (job.status === 'failed' || job.status === 'canceled') {
    rememberFailure(root, base, job.id);
    throw new Error(`3D Valley ${job.status} the job: ${job.error?.message ?? 'no reason given'} (failed runs are refunded; running the same command again starts a new one).`);
  }

  writeFileSync(jobFile(root, modelId), `${JSON.stringify(record, null, 2)}\n`);
  rmSync(quoteFile(root, modelId), { force: true });

  return { state: 'running', id: modelId, job: job.id, text: `Still generating (${job.status}, ${Math.round((job.progress ?? 0) * 100)}%): forge model generate --resume ${modelId} in a minute.` };
}

/** Finishes a remembered job: waits up to `waitSeconds` for it, then writes the model. */
export async function resumeGeneration(root, id, { waitSeconds = 50, force = false } = {}) {
  // A model id, never a path: the record file is deleted when the job ends.
  if (!MODEL_ID.test(String(id))) throw new Error(`"${id}" is not a model id (lowercase letters, digits and dashes).`);

  const file = jobFile(root, id);

  if (!existsSync(file)) throw new Error(`No generation running for "${id}" (.forge/jobs/${id}.json).`);

  const record = JSON.parse(readFileSync(file, 'utf8'));

  if (typeof record.job !== 'string' || record.id !== id) throw new Error(`.forge/jobs/${id}.json is not a generation record.`);
  force = force || record.force === true;
  const job = await call('GET', `/jobs/${encodeURIComponent(record.job)}`, { headers: { Prefer: `wait=${Math.min(50, waitSeconds)}` }, signal: AbortSignal.timeout((waitSeconds + 30) * 1000) });

  if (job.status === 'succeeded') {
    const done = await finish(root, record, job, force);

    rmSync(file, { force: true });

    return done;
  }
  if (job.status === 'failed' || job.status === 'canceled') {
    rmSync(file, { force: true });
    if (record.base) rememberFailure(root, record.base, job.id);
    throw new Error(`3D Valley ${job.status} the job: ${job.error?.message ?? 'no reason given'} (failed runs are refunded; generate again to start a new one).`);
  }

  return { state: 'running', id, job: job.id, text: `Still generating (${job.status}, ${Math.round((job.progress ?? 0) * 100)}%): forge model generate --resume ${id} again in a minute.` };
}

const outputUrl = (output, kind) => (typeof output?.[kind] === 'string' ? output[kind] : output?.[kind]?.url ?? null);

async function finish(root, record, job, force) {
  const target = join(root, MODELS_DIR, record.id);
  const glbUrl = outputUrl(job.output, 'glb');

  if (glbUrl === null || !allowedUrl(glbUrl)) throw new Error('3D Valley finished the job but gave no HTTPS glb link.');

  const work = `${target}.tmp-${process.pid}`;

  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });

  try {
    // The signed links need no key.
    const glb = await http.bytes(glbUrl, { signal: AbortSignal.timeout(120000) });
    const pictureUrl = outputUrl(job.output, 'image');
    const hashes = { 'source.glb': createHash('sha256').update(glb).digest('hex') };

    writeFileSync(join(work, 'source.glb'), glb);
    // The picture is a bonus: the paid model is kept even when it cannot be downloaded.
    if (pictureUrl !== null && allowedUrl(pictureUrl)) {
      try {
        const picture = await http.bytes(pictureUrl, { signal: AbortSignal.timeout(60000) });

        writeFileSync(join(work, 'concept.png'), picture);
        hashes['concept.png'] = createHash('sha256').update(picture).digest('hex');
      } catch {
        // No concept.png; the text below does not mention one.
      }
    }

    const stats = job.output?.stats ?? {};
    const provenance = {
      provider: '3dvalley',
      source: '3D Valley',
      id: job.id,
      name: record.prompt ?? record.image?.file ?? record.image?.url ?? record.id,
      url: 'https://3dvalley.com',
      license: 'LicenseRef-Generated',
      attributionRequired: false,
      authors: [],
      polycount: stats.tris ?? null,
      sizeMetres: stats.size_m ?? null,
      resolution: null,
      generated: { tool: record.tool, model: record.model, prompt: record.prompt, image: record.image, style: record.style, credits: job.credits?.charged ?? null, finishedAt: job.finished_at ?? null, terms: 'owned by the user under 3D Valley terms' },
      sha256: hashes
    };

    writeFileSync(join(work, 'source.json'), `${JSON.stringify(provenance, null, 2)}\n`);
    writeFileSync(join(work, 'bake.json'), `${JSON.stringify({ use: record.use, maxTriangles: record.cap })}\n`);
    if (existsSync(target) && !force) throw new Error(`models/${record.id} already exists.`);
    rmSync(target, { recursive: true, force: true });
    renameSync(work, target);
    writeCredits(root);

    return {
      state: 'done',
      id: record.id,
      dir: target,
      provenance,
      text: `Generated models/${record.id}/source.glb (${stats.tris?.toLocaleString('en') ?? '?'} triangles, ${job.credits?.charged ?? '?'} credits)${hashes['concept.png'] ? `, with the picture it was built from in ${relative(root, join(target, 'concept.png'))}` : ''}. Next: forge bake ${record.id}, then show the user the result in the app.`
    };
  } catch (error) {
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
}
