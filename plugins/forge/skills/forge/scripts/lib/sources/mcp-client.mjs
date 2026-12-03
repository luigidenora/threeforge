import { spawn } from 'node:child_process';

/**
 * A minimal MCP client over stdio (JSON-RPC 2.0, newline-delimited): enough to list a server's tools and call them.
 * Servers come only from the user's own config, run with a minimal environment plus the variables it names.
 */
export function connectMcp({ command, args = [], env = [] }, { timeoutMs = 20000 } = {}) {
  const childEnv = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', LANG: process.env.LANG ?? 'C.UTF-8' };

  for (const name of env) if (process.env[name] !== undefined) childEnv[name] = process.env[name];

  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], env: childEnv });
  const pending = new Map();
  let buffer = '';
  let nextId = 1;
  let stderr = '';

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;

    let newline;

    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();

      buffer = buffer.slice(newline + 1);
      if (line === '') continue;

      let message;

      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }

      const waiter = pending.get(message.id);

      if (waiter === undefined) continue;
      pending.delete(message.id);
      if (message.error !== undefined) waiter.reject(new Error(`MCP error ${message.error.code}: ${message.error.message}`));
      else waiter.resolve(message.result);
    }
  });
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-2000);
  });

  const failAll = (error) => {
    for (const waiter of pending.values()) waiter.reject(error);
    pending.clear();
  };

  child.on('error', (error) => failAll(new Error(`cannot start ${command}: ${error.message}`)));
  child.on('exit', (code) => failAll(new Error(`${command} exited (${code}) ${stderr.trim()}`.trim())));

  function request(method, params) {
    const id = nextId++;

    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        rejectPromise(new Error(`${method}: no answer in ${timeoutMs} ms`));
      }, timeoutMs);

      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolvePromise(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          rejectPromise(error);
        }
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  const ready = request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'three.ez-forge', version: '1' } }).then((result) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

    return result;
  });

  return {
    ready,
    async listTools() {
      await ready;

      return (await request('tools/list', {})).tools ?? [];
    },
    /** Calls a tool and returns its structured content, or its text content parsed as JSON when it is JSON. */
    async callTool(name, args) {
      await ready;

      const result = await request('tools/call', { name, arguments: args });

      if (result.isError === true) throw new Error(`${name}: ${(result.content ?? []).map((c) => c.text ?? '').join(' ').slice(0, 300)}`);
      if (result.structuredContent !== undefined) return result.structuredContent;

      const text = (result.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');

      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    },
    close() {
      child.stdin.end();
      child.kill();
    }
  };
}
