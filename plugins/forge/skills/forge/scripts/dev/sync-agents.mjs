#!/usr/bin/env node
// The agent roles live in the skill (reference/roles/), so a skill-only install on any harness has them; the Claude
// Code plugin's agents/ folder is a copy. Run after editing a role; --check fails when a copy is stale.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const roles = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'reference', 'roles');
const agents = join(roles, '..', '..', '..', '..', 'agents');
const check = process.argv.includes('--check');
let stale = 0;

for (const name of readdirSync(roles).filter((f) => f.endsWith('.md'))) {
  const body = readFileSync(join(roles, name), 'utf8');
  const target = join(agents, name);

  if (existsSync(target) && readFileSync(target, 'utf8') === body) continue;
  stale++;
  if (check) console.error(`stale: agents/${name}`);
  else writeFileSync(target, body);
}

if (check && stale > 0) process.exit(1);
console.log(check ? 'agents/ matches reference/roles/' : `synced ${stale} agent file(s)`);
