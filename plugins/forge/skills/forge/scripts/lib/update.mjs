// Tells the user, once per version, that a newer forge release is out. At most one request a day, to the repo's
// releases on GitHub (CI writes one only after the version reached main and passed; nothing about the user or the
// project is sent), 1.2 s at most, the answer cached in the forge cache folder. Someone on a prerelease hears of every
// newer release, someone on a stable version only of stable ones. Announced again only after 7 days.
// Off with THREE_EZ_FORGE_NO_UPDATE_CHECK=1; off on CI and under the test runner unless THREE_EZ_FORGE_UPDATE_URL
// points somewhere, so no test and no eval ever reaches the network or sees a notice it did not ask for.
import { Resolver } from 'node:dns';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request as httpGet } from 'node:http';
import { request as httpsGet } from 'node:https';
import { join, resolve, sep } from 'node:path';
import { cacheDir, pluginVersion, SKILL_DIR } from './paths.mjs';

const RELEASES_URL = 'https://api.github.com/repos/luigidenora/threeforge/releases?per_page=10';
const CHECK_EVERY_MS = 24 * 3600 * 1000;
const RENOTIFY_MS = 7 * 24 * 3600 * 1000;
const TIMEOUT_MS = 1200;

export const UPDATE_COMMANDS = {
  claude: 'claude plugin marketplace update three.ez && claude plugin update forge@three.ez',
  codex: 'codex plugin marketplace upgrade three-ez && codex plugin add forge@three-ez',
  skills: 'npx skills update forge'
};

/** Semver precedence: a release ranks above its prereleases; prerelease parts compare numbers numerically, below words. */
export function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(v).trim());

    return m === null ? null : { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] === undefined ? [] : m[4].split('.') };
  };
  const x = parse(a);
  const y = parse(b);

  if (x === null || y === null) return 0;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return Math.sign(x.core[i] - y.core[i]);
  if (x.pre.length === 0 || y.pre.length === 0) return Math.sign(y.pre.length - x.pre.length);
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];

    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;

    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);

    if (pn && qn) return Math.sign(Number(p) - Number(q));
    if (pn !== qn) return pn ? -1 : 1;

    return p < q ? -1 : 1;
  }

  return 0;
}

/** How this copy was installed, from where the skill folder lives (a Bash call may not see the harness's env). */
// The harness paths come first: a marketplace snapshot is a clone of this repo too.
export function installKind(skillDir = SKILL_DIR, env = process.env) {
  if (skillDir.includes(`${sep}.claude${sep}plugins${sep}`) || (env.CLAUDE_PLUGIN_ROOT && skillDir.startsWith(env.CLAUDE_PLUGIN_ROOT))) return 'claude';
  if (skillDir.includes(`${sep}.codex${sep}`)) return 'codex';
  if (existsSync(join(skillDir, '..', '..', '..', '..', '.git')) && existsSync(join(skillDir, '..', '..', '.claude-plugin'))) return 'git';

  return 'skills';
}

/** The command that updates this copy. A checkout is named by path: the agent's directory is the user's project. */
export function updateCommand(skillDir = SKILL_DIR, env = process.env) {
  const kind = installKind(skillDir, env);

  // Single quotes: a path is run as written, never expanded by the shell.
  return kind === 'git' ? `git -C '${resolve(skillDir, '..', '..', '..', '..').replaceAll("'", "'\\''")}' pull --ff-only` : UPDATE_COMMANDS[kind];
}

/** True when no check may run: the user said no, or this is CI or a test run that did not point the check anywhere. */
export function updateCheckOff(env = process.env) {
  if (env.THREE_EZ_FORGE_NO_UPDATE_CHECK) return true;
  if (env.THREE_EZ_FORGE_UPDATE_URL) return false;

  return Boolean(env.CI || env.NODE_TEST_CONTEXT);
}

export function updateDirective(installed, latest, command, url = null) {
  return `UPDATE_AVAILABLE: forge ${latest} is out (installed ${installed}). Tell the user once: "forge ${latest} is available${url ? ` (what's new: ${url})` : ''}. Update? It runs \`${command}\`." Do not run it in this turn: it rewrites the skill this session is reading and works from the next session. Run it later only if the user asks; go on with the task.`;
}

/** Published releases as { version, url, prerelease }, newest first; drafts and tags that are not versions left out. */
export function parseReleases(list) {
  if (!Array.isArray(list)) return null;

  return list
    .filter((r) => r !== null && typeof r === 'object' && r.draft !== true && typeof r.tag_name === 'string')
    .map((r) => ({
      version: /^(?:forge--)?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(r.tag_name)?.[1],
      url: typeof r.html_url === 'string' && r.html_url.startsWith('https://github.com/') ? r.html_url : null,
      prerelease: r.prerelease === true
    }))
    .filter((r) => r.version !== undefined)
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** The newest release for this install: prereleases count only for someone already on one. */
export function latestRelease(releases, installed) {
  const onPrerelease = String(installed).includes('-');

  return releases.find((r) => typeof r?.version === 'string' && (onPrerelease || !(r.prerelease || r.version.includes('-')))) ?? null;
}

/**
 * The repo's releases, or null (offline, slow, rate-limited). No keep-alive: the CLI exits right after. The name is
 * resolved with a resolver that can be cancelled: the system lookup cannot, and a dead DNS server would keep the
 * hook alive for 10 s or more, past its own timeout.
 */
function fetchReleases(url) {
  return new Promise((done) => {
    const get = url.startsWith('https:') ? httpsGet : httpGet;
    const headers = { 'User-Agent': 'forge-update-check', Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    const resolver = new Resolver({ timeout: TIMEOUT_MS, tries: 1 });
    const lookup = (hostname, options, callback) => resolver.resolve4(hostname, (error, addresses) => {
      if (error || addresses.length === 0) return callback(error ?? new Error(`${hostname}: no address`));
      if (options?.all) return callback(null, addresses.map((address) => ({ address, family: 4 })));
      callback(null, addresses[0], 4);
    });
    const req = get(url, { agent: false, headers, timeout: TIMEOUT_MS, lookup }, (res) => {
      let body = '';

      if (res.statusCode !== 200) {
        res.resume();

        return done(null);
      }
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length > 1048576) req.destroy();
      });
      res.on('end', () => {
        try {
          done(parseReleases(JSON.parse(body)));
        } catch {
          done(null);
        }
      });
      res.on('error', () => done(null));
    });
    const timer = setTimeout(() => {
      resolver.cancel();
      req.destroy();
      done(null);
    }, TIMEOUT_MS);

    req.on('error', () => done(null));
    req.on('close', () => clearTimeout(timer));
    req.end();
  });
}

const cacheFile = () => join(cacheDir(), 'update-check.json');

/** The cached answer, or {} for a missing, unreadable or corrupt file (a corrupt one is replaced at the next check). */
function readCache() {
  try {
    const cache = JSON.parse(readFileSync(cacheFile(), 'utf8'));

    return cache !== null && typeof cache === 'object' && !Array.isArray(cache) ? cache : {};
  } catch {
    return {};
  }
}

/** False when the cache cannot be written: then nothing is asked or announced, or it would happen every session. */
function writeCache(cache) {
  try {
    mkdirSync(cacheDir(), { recursive: true });
    writeFileSync(cacheFile(), `${JSON.stringify(cache)}\n`);

    return true;
  } catch {
    return false;
  }
}

/**
 * { installed, latest, url, command, state: 'off' | 'unknown' | 'current' | 'newer' }. `force` (forge doctor) asks
 * GitHub now instead of trusting a recent answer.
 */
export async function updateStatus({ force = false, env = process.env, now = Date.now() } = {}) {
  const installed = pluginVersion();
  const command = updateCommand(SKILL_DIR, env);

  if (updateCheckOff(env)) return { installed, latest: null, url: null, command, state: 'off' };

  const cache = readCache();

  if (force || !(now - (cache.lastCheck ?? 0) < CHECK_EVERY_MS)) {
    cache.lastCheck = now;
    // The time of the check is written first: a cache that cannot remember it is never asked from.
    if (!writeCache(cache) && !force) return { installed, latest: null, url: null, command, state: 'unknown', cache };

    const releases = await fetchReleases(env.THREE_EZ_FORGE_UPDATE_URL || RELEASES_URL);

    if (releases !== null) cache.releases = releases;
    writeCache(cache);
  }

  const latest = Array.isArray(cache.releases) ? latestRelease(cache.releases, installed) : null;

  if (latest === null) return { installed, latest: null, url: null, command, state: 'unknown', cache };

  return { installed, latest: latest.version, url: latest.url, command, state: compareVersions(latest.version, installed) > 0 ? 'newer' : 'current', cache };
}

/** The UPDATE_AVAILABLE directive for the session start, or null: once per version, again after 7 days. */
export async function updateNotice({ env = process.env, now = Date.now() } = {}) {
  const status = await updateStatus({ env, now });

  if (status.state !== 'newer') return null;

  const { cache } = status;

  if (cache.notified === status.latest && now - (cache.notifiedAt ?? 0) < RENOTIFY_MS) return null;
  if (!writeCache({ ...cache, notified: status.latest, notifiedAt: now })) return null;

  return updateDirective(status.installed, status.latest, status.command, status.url);
}
