// The command checks are tested without a model too: every oracle must fail on the state a run starts from (the
// untouched fixture, or an empty folder), and where a solved state is cheap to build, it must pass on it. An oracle
// that passes on the starting state measures nothing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readCase } from '../lib/cases.mjs';
import { REPO_DIR } from '../lib/config.mjs';
import { listCases } from '../lib/normalize.mjs';

const FORGE = join(REPO_DIR, 'plugins', 'forge', 'skills', 'forge', 'scripts', 'forge');
const cases = [];

for (const suite of ['evals', 'evals-decisions', 'evals-release']) {
  for (const [name, dir] of Object.entries(listCases(join(REPO_DIR, 'plugins', 'forge', suite)))) cases.push({ suite, name, dir });
}

/** A fresh copy of the state a run of this case starts from, with its own forge config. */
function startState(theCase) {
  const root = mkdtempSync(join(tmpdir(), 'eval-oracle-'));
  const work = join(root, 'work');
  const home = join(root, 'home');
  const fixture = theCase.fixture;

  if (fixture !== null && existsSync(join(fixture, 'work'))) cpSync(join(fixture, 'work'), work, { recursive: true });
  else mkdirSync(work, { recursive: true });
  if (fixture !== null && existsSync(join(fixture, 'home'))) cpSync(join(fixture, 'home'), home, { recursive: true });

  return { work, env: { ...process.env, FORGE, HOME: home, THREE_EZ_FORGE_CONFIG_DIR: join(home, '.config', 'three.ez', 'forge') } };
}

const run = (script, { work, env }) => spawnSync('sh', ['-c', script], { cwd: work, env, encoding: 'utf8', timeout: 60000 }).status;
const commandChecks = (theCase) => theCase.graders.filter((g) => g.type === 'command');

for (const { suite, name, dir } of cases) {
  const theCase = readCase(dir, name);

  if (commandChecks(theCase).length === 0) continue;

  test(`${suite}/${name}: every command check fails on the starting state`, () => {
    for (const check of commandChecks(theCase)) {
      const state = startState(theCase);

      assert.notEqual(run(check.body, state), 0, `${check.name} passes before the agent did anything`);
    }
  });
}

test('solved states pass their oracles: a hoisted allocation, an 80k-tree blueprint', () => {
  const review = readCase(join(REPO_DIR, 'plugins', 'forge', 'evals-decisions', 'decide-small-review-inline'), 'decide-small-review-inline');
  const state = startState(review);

  writeFileSync(join(state.work, 'src', 'systems', 'spin.ts'), [
    "import * as THREE from 'three/webgpu';",
    "import type { System } from '../core/systems';",
    '',
    'const axis = new THREE.Vector3(0, 1, 0);',
    'const turn = new THREE.Quaternion();',
    '',
    'export const spinSystem: System = {',
    "  name: 'spin',",
    '  update(app, dt) {',
    '    app.hero.quaternion.multiply(turn.setFromAxisAngle(axis, dt * 0.5));',
    '  }',
    '};',
    ''
  ].join('\n'));
  assert.equal(run(review.graders.find((g) => g.name === 'check:fixed').body, state), 0);

  const blueprint = readCase(join(REPO_DIR, 'plugins', 'forge', 'evals', 'expert-blueprint'), 'expert-blueprint');
  const solved = startState(blueprint);

  assert.equal(run(`mkdir -p forest && "$FORGE" init --dir forest --answers '{"copies":80000}' >/dev/null`, solved), 0);
  assert.equal(run(blueprint.graders.find((g) => g.name === 'check:blueprint-oracle').body, solved), 0);
});

test('every suite folder is known to the runner and the tests', () => {
  for (const entry of readdirSync(join(REPO_DIR, 'plugins', 'forge')).filter((e) => e.startsWith('evals'))) {
    assert.ok(['evals', 'evals-decisions', 'evals-release'].includes(entry), `unknown suite folder ${entry}`);
  }
});
