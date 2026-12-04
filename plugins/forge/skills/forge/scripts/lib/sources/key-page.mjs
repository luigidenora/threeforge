// A one-time login page on this machine: the user pastes a library key into a password field in their browser, and
// the key goes from the page to forge's credentials file, never into the conversation, a project or a tool result.
// The MCP spec asks for exactly this (URL-mode elicitation for sensitive data, never a form field), and the same
// page serves Codex and the `forge model login` command on any other agent.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { login } from './registry.mjs';

const TTL_MS = 10 * 60 * 1000;
const MAX_BODY = 4096;

const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#1b1b1b}h1{font-size:1.4rem}input{width:100%;padding:.6rem;font:inherit;border:1px solid #999;border-radius:6px;box-sizing:border-box}button{margin-top:1rem;padding:.6rem 1.4rem;font:inherit;border:0;border-radius:6px;background:#1b1b1b;color:#fff;cursor:pointer}.note{color:#555;font-size:.9rem}.error{color:#b00020}</style></head><body>${body}</body></html>`;
}

function form(source, error = null) {
  return page(`Log in to ${source.name}`, `<h1>Log in to ${escape(source.name)}</h1>
<p>${escape(source.keyHelp ?? 'Paste your API key.')}${source.keyUrl ? ` <a href="${escape(source.keyUrl)}" target="_blank" rel="noopener">Get your key</a>.` : ''}</p>
${error === null ? '' : `<p class="error">${escape(error)}</p>`}
<form method="post"><label for="key">${escape(source.name)} key</label><input id="key" name="key" type="password" autocomplete="off" autofocus required><button type="submit">Save</button></form>
<p class="note">The key is checked against ${escape(source.name)} and stored only for you on this computer (${escape(source.keyName ?? 'credentials.json')}); it never reaches the AI conversation or your project.</p>`);
}

/** Opens a URL in the user's browser; best effort, never throws. FORGE_NO_OPEN=1 turns it off (tests, headless). */
export function openBrowser(url) {
  if (process.env.FORGE_NO_OPEN === '1') return false;

  const [command, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];

  try {
    spawn(command, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();

    return true;
  } catch {
    return false;
  }
}

/** A browser on another machine cannot reach this machine's loopback page (SSH, a remote shell). */
export const isRemoteSession = () => Boolean(process.env.SSH_CONNECTION || process.env.SSH_TTY);

/**
 * Starts the page for one source. Returns { url, done, close }: `done` resolves with { ok, message } once a key is
 * saved (single use), or { ok: false } when the page expires or is closed. A refused key shows the error on the page
 * and lets the user try again.
 */
export async function startKeyPage(source, { ttlMs = TTL_MS, keepAlive = false } = {}) {
  const nonce = randomBytes(32).toString('hex');
  const path = `/login/${encodeURIComponent(source.id)}/${nonce}`;
  let finish;
  const done = new Promise((resolve) => { finish = resolve; });
  let settled = false;
  let origin = '';

  const server = createServer((req, res) => {
    const send = (status, html) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' });
      res.end(html);
    };

    // Only this machine's page, at its secret path, from itself.
    if (req.headers.host !== origin.slice('http://'.length) || req.url !== path || settled) return send(404, page('Not found', '<p>This login link is not valid any more. Ask forge for a new one.</p>'));
    if (req.method === 'GET') return send(200, form(source));
    if (req.method !== 'POST' || (req.headers.origin !== undefined && req.headers.origin !== origin)) return send(403, page('Refused', '<p>Refused.</p>'));

    let body = '';

    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > MAX_BODY) req.destroy();
    });
    req.on('end', async () => {
      const key = new URLSearchParams(body).get('key')?.trim() ?? '';

      if (key === '') return send(400, form(source, 'Paste a key first.'));

      try {
        const result = await login(source.id, key);
        const message = `Logged in to ${source.name}${result.who && result.who !== 'ok' ? ` as ${result.who}` : ''}.`;

        settled = true;
        send(200, page('Logged in', `<h1>${escape(message)}</h1><p>You can close this tab and go back to your agent.</p>`));
        finish({ ok: true, message });
        setTimeout(close, 100).unref();
      } catch (error) {
        send(200, form(source, `${source.name} refused the key: ${error.message}`));
      }
    });
  });

  const timer = setTimeout(() => close(), ttlMs);

  // The MCP server lives on its stdin; the CLI waits on this page, so there it must keep the process alive.
  if (!keepAlive) timer.unref();

  function close() {
    clearTimeout(timer);
    server.close();
    if (!settled) {
      settled = true;
      finish({ ok: false, message: `Not logged in to ${source.name}.` });
    }
  }

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  if (!keepAlive) server.unref();
  origin = `http://127.0.0.1:${server.address().port}`;

  return { url: `${origin}${path}`, done, close };
}
