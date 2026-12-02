import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defineConfig } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const catalogDir = resolve(process.env.THREE_EZ_FORGE_CATALOG_DIR ?? join(here, '..', 'catalog'));
const scriptsDir = resolve(process.env.THREE_EZ_FORGE_SCRIPTS_DIR ?? join(here, '..', 'scripts'));
const projectDir = resolve(process.env.THREE_EZ_FORGE_PROJECT ?? process.cwd());

async function readBody(req) {
  const chunks = [];

  for await (const chunk of req) chunks.push(chunk);

  const raw = Buffer.concat(chunks).toString('utf8');

  return raw === '' ? {} : JSON.parse(raw);
}

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/;

/**
 * The API writes forge.json and the user profile, so only the lab page itself may call it:
 * the Host must be loopback (no DNS rebinding), a present Origin must be the lab's own, and POSTs must be
 * JSON (a cross-site JSON POST needs a preflight this server never grants).
 */
function trusted(req) {
  const host = req.headers.host ?? '';
  const origin = req.headers.origin;

  if (!LOCAL_HOST.test(host)) return false;
  if (origin !== undefined && origin !== `http://${host}`) return false;
  if (req.method === 'POST' && !String(req.headers['content-type'] ?? '').startsWith('application/json')) return false;

  return true;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

/** Local API: the page reads the project blueprint and writes profile answers and decisions back. */
function blueprintApi() {
  return {
    name: 'forge-blueprint-api',
    async configureServer(server) {
      const bp = await import(pathToFileURL(join(scriptsDir, 'lib', 'blueprint.mjs')).href);
      const profile = await import(pathToFileURL(join(scriptsDir, 'lib', 'profile.mjs')).href);
      const context = await import(pathToFileURL(join(scriptsDir, 'lib', 'context.mjs')).href);
      const snapshot = () => ({ project: projectDir, blueprint: bp.readBlueprint(projectDir), user: profile.readUserProfile(), skill: context.labSnapshot(projectDir) });
      // Writes never create a forge.json: that is /forge new's job, and a lab started by hand would otherwise
      // drop one into whatever directory it runs from.
      const requireBlueprint = () => {
        if (bp.readBlueprint(projectDir) === null) throw new Error('No forge.json in this project. Start with /forge new in Claude Code.');
      };

      server.middlewares.use('/api', async (req, res) => {
        if (!trusted(req)) return send(res, 403, { error: 'Only the lab page may use this API.' });

        try {
          if (req.method === 'GET' && req.url === '/state') return send(res, 200, snapshot());

          const body = req.method === 'POST' ? await readBody(req) : {};

          if (req.method === 'POST' && req.url === '/profile') {
            requireBlueprint();
            bp.initBlueprint(projectDir, { answers: body.answers ?? {} });

            return send(res, 200, snapshot());
          }

          if (req.method === 'POST' && req.url === '/decision') {
            requireBlueprint();
            bp.recordDecision(projectDir, body.id, body.choice, { source: 'lab', note: body.note ?? null, measured: body.measured ?? null });

            return send(res, 200, snapshot());
          }

          if (req.method === 'POST' && req.url === '/user') {
            const patch = {};

            if (profile.LEVELS.includes(body.level)) patch.level = body.level;
            if (body.lang === 'it' || body.lang === 'en') patch.lang = body.lang;
            profile.writeUserProfile(patch);

            return send(res, 200, snapshot());
          }

          return send(res, 404, { error: `No route ${req.method} ${req.url}` });
        } catch (error) {
          return send(res, 400, { error: error.message });
        }
      });
    }
  };
}

export default defineConfig({
  root: here,
  cacheDir: join(here, 'node_modules', '.vite'),
  resolve: { alias: { '@catalog': catalogDir } },
  server: { fs: { allow: [here, catalogDir] }, cors: false },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
  plugins: [blueprintApi()]
});
