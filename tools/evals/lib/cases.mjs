import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The small YAML subset eval files use: `key: value`, `[a, b]` lists, quoted strings, numbers, booleans. */
function scalar(raw) {
  const value = raw.trim();

  if (value === '') return '';
  if (value === 'true' || value === 'false') return value === 'true';
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (value.startsWith('[') && value.endsWith(']')) return value.slice(1, -1).split(',').map((v) => scalar(v)).filter((v) => v !== '');
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith('\'') && value.endsWith('\''))) return value.slice(1, -1);

  return value;
}

export function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);

  if (m === null) return { data: {}, body: text.trim() };

  const data = {};

  for (const line of m[1].split('\n')) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);

    if (kv !== null) data[kv[1]] = scalar(kv[2]);
  }

  return { data, body: m[2].trim() };
}

/** A case folder (prompt.md + graders/*.md) as data. */
export function readCase(dir, name) {
  const prompt = frontmatter(readFileSync(join(dir, 'prompt.md'), 'utf8'));
  const graders = [];

  // graders/: shared with `claude plugin eval`. checks/: oracles and milestones only this runner applies.
  for (const folder of ['graders', 'checks']) {
    const from = join(dir, folder);

    if (!existsSync(from)) continue;

    for (const file of readdirSync(from).sort()) {
      if (!file.endsWith('.md')) continue;

      const { data, body } = frontmatter(readFileSync(join(from, file), 'utf8'));

      graders.push({ name: `${folder === 'checks' ? 'check:' : ''}${file.replace(/\.md$/, '')}`, ...data, weight: typeof data.weight === 'number' ? data.weight : 1, body });
    }
  }

  return {
    name,
    dir,
    prompt: prompt.body,
    maxTurns: prompt.data.max_turns ?? 20,
    timeoutSeconds: prompt.data.timeout_seconds ?? null,
    allowedTools: prompt.data.allowed_tools ?? [],
    // decision: a frozen project state (fixture/) and one next move, sampled many times; task: a whole job.
    kind: prompt.data.kind ?? 'task',
    runs: typeof prompt.data.runs === 'number' ? prompt.data.runs : null,
    fixture: existsSync(join(dir, 'fixture')) ? join(dir, 'fixture') : null,
    graders
  };
}
