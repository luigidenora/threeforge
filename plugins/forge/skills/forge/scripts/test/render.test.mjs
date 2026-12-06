// What the model sees, tested without a model: the skill text, the context and hook output, the MCP tool list.
// Each has a byte budget. Over budget is a failure, not a warning: trim the text, or raise the budget here on
// purpose and say why in the commit (AGENTS.md, Testing). A missing directive or tool is a failure too.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { UPDATE_COMMANDS, updateDirective } from '../lib/update.mjs';

const SKILL = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(SKILL, 'scripts', 'cli.mjs');
const sandbox = mkdtempSync(join(process.env.THREE_EZ_FORGE_TEST_TMP ?? tmpdir(), 'forge-render-'));
const env = { ...process.env, THREE_EZ_FORGE_CONFIG_DIR: join(sandbox, 'config'), THREE_EZ_FORGE_CACHE_DIR: join(sandbox, 'cache') };

const BUDGET = {
  description: 250, // characters: in every session's skill list, on every harness
  skill: 8200,
  reference: 4500,
  referenceOverrides: { 'models.md': 10800, 'new.md': 8200 },
  role: 6000,
  context: 900, // `forge context` and the SessionStart hook, fresh project
  mcpTools: 2600, // tools/list JSON: names, descriptions, schemas
  updateNotice: 500 // UPDATE_AVAILABLE with the release notes link, appended to the context once per new release
};

const bytes = (text) => Buffer.byteLength(text);

test('the skill text stays within its budgets', () => {
  const skill = readFileSync(join(SKILL, 'SKILL.md'), 'utf8');
  const description = /^description:\s*"(.*)"$/m.exec(skill)?.[1] ?? '';

  assert.ok(description.length > 0 && description.length <= BUDGET.description, `description: ${description.length} > ${BUDGET.description} characters`);
  assert.ok(bytes(skill) <= BUDGET.skill, `SKILL.md: ${bytes(skill)} > ${BUDGET.skill} B`);
  // Read in every session, not only on /forge new: a failed dialog never turns into assumed answers.
  assert.match(skill, /No dialog tool, or it fails: ask in a plain message and end the turn, never assume answers\./);
  for (const directive of ['LEVEL_UNSET', 'NO_BLUEPRINT', 'UNDECIDED', 'CONFLICT', 'ART_UNSET', 'BAKE_PENDING', 'REVIEW_PENDING']) assert.ok(skill.includes(`\`${directive}\``), `SKILL.md says what to do with ${directive}`);

  for (const file of readdirSync(join(SKILL, 'reference')).filter((f) => f.endsWith('.md'))) {
    const size = statSync(join(SKILL, 'reference', file)).size;
    const cap = BUDGET.referenceOverrides[file] ?? BUDGET.reference;

    assert.ok(size <= cap, `reference/${file}: ${size} > ${cap} B`);
  }

  for (const file of readdirSync(join(SKILL, 'reference', 'roles'))) {
    const size = statSync(join(SKILL, 'reference', 'roles', file)).size;

    assert.ok(size <= BUDGET.role, `reference/roles/${file}: ${size} > ${BUDGET.role} B`);
  }
});

test('the context and the SessionStart hook say the same, every directive included, within budget', () => {
  const dir = join(sandbox, 'p');

  mkdirSync(dir, { recursive: true });
  spawnSync(process.execPath, [CLI, 'init', '--dir', dir], { cwd: dir, env });

  const context = spawnSync(process.execPath, [CLI, 'context'], { cwd: dir, env, encoding: 'utf8' }).stdout;
  const hook = spawnSync(process.execPath, [CLI, 'hook'], { cwd: dir, env, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: dir }) }).stdout;
  const directives = (text) => /^Directives: (.*)$/m.exec(text)?.[1];

  assert.equal(directives(context), 'LEVEL_UNSET UNDECIDED NOT_SCAFFOLDED ART_UNSET');
  assert.equal(directives(hook), directives(context), 'the hook must carry every directive: SKILL.md tells the agent not to rerun forge context');
  assert.ok(bytes(context) <= BUDGET.context, `forge context: ${bytes(context)} > ${BUDGET.context} B`);
  assert.ok(bytes(hook) <= BUDGET.context, `SessionStart hook: ${bytes(hook)} > ${BUDGET.context} B`);
});

test('the MCP tool list is the three model tools, within budget', () => {
  const lines = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }
  ].map((m) => JSON.stringify(m)).join('\n');
  const r = spawnSync(process.execPath, [join(SKILL, 'scripts', 'mcp', 'models-server.mjs')], { env, input: `${lines}\n`, encoding: 'utf8', timeout: 10000 });
  const tools = JSON.parse(r.stdout.trim().split('\n').pop()).result.tools;

  assert.deepEqual(tools.map((t) => t.name).sort(), ['models_fetch', 'models_search', 'models_setup']);
  assert.ok(bytes(JSON.stringify(tools)) <= BUDGET.mcpTools, `tools/list: ${bytes(JSON.stringify(tools))} > ${BUDGET.mcpTools} B`);
});

test('the update notice is short and says not to update in the same turn', () => {
  const notice = updateDirective('0.1.0-alpha.2', '0.1.0-alpha.10', UPDATE_COMMANDS.claude, 'https://github.com/luigidenora/threeforge/releases/tag/v0.1.0-alpha.10');

  assert.ok(bytes(notice) <= BUDGET.updateNotice, `update notice: ${bytes(notice)} > ${BUDGET.updateNotice} B`);
  assert.match(notice, /Tell the user once/);
  assert.match(notice, /Do not run it in this turn/);
});
