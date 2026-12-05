import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { bump, ciPlan, currentVersion, toMain, versions } from '../release.mjs';

// Every git call here, ours and the script's, ignores the user's git config and hooks.
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com'
});

const sandbox = mkdtempSync(join(process.env.THREE_EZ_FORGE_TEST_TMP ?? tmpdir(), 'forge-release-test-'));
let count = 0;

function git(dir, ...args) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });

  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);

  return r.stdout.trim();
}

function write(dir, path, text) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

/** A released repo at `version` (tag, QA report, pushed), on a fresh "release" branch. */
function repo(version = '0.1.0-alpha.2') {
  const dir = join(sandbox, `r${++count}`);
  const remote = join(sandbox, `r${count}.git`);

  mkdirSync(dir, { recursive: true });
  git(sandbox, 'init', '-q', '--bare', remote);
  git(dir, 'init', '-q', '-b', 'main');
  write(dir, 'plugins/forge/skills/forge/SKILL.md', `---\nname: forge\nversion: ${version}\n---\n# forge\n`);
  write(dir, 'plugins/forge/.claude-plugin/plugin.json', `{\n  "name": "forge",\n  "version": "${version}"\n}\n`);
  write(dir, '.claude-plugin/marketplace.json', `{\n  "name": "three.ez",\n  "plugins": [\n    { "name": "forge", "source": "./plugins/forge", "version": "${version}" }\n  ]\n}\n`);
  write(dir, 'package.json', `{\n  "name": "x",\n  "version": "${version}"\n}\n`);
  write(dir, 'README.md', `**Alpha**: [${version}](https://github.com/o/r/releases/tag/v${version}).\n`);
  write(dir, 'plugins/forge/CHANGELOG.md', `# forge changelog\n\n## ${version}\n\nThe first one.\n`);
  write(dir, `plugins/forge/qa/${version}.md`, '# QA\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', `Release forge ${version}`);
  git(dir, 'tag', `v${version}`);
  git(dir, 'remote', 'add', 'origin', remote);
  git(dir, 'push', '-q', 'origin', 'main', '--tags');
  git(dir, 'checkout', '-q', '-b', 'release');

  return dir;
}

function shipChange(dir, changelog = '## Unreleased\n\nA new thing.\n\n') {
  write(dir, 'plugins/forge/skills/forge/SKILL.md', readFileSync(join(dir, 'plugins/forge/skills/forge/SKILL.md'), 'utf8').replace('# forge', '# forge, better'));
  if (changelog !== null) write(dir, 'plugins/forge/CHANGELOG.md', readFileSync(join(dir, 'plugins/forge/CHANGELOG.md'), 'utf8').replace('## ', `${changelog}## `));
  git(dir, 'commit', '-q', '-am', 'A shipped change');
}

test('the version files must agree', () => {
  const dir = repo();

  assert.equal(currentVersion(dir), '0.1.0-alpha.2');
  write(dir, 'package.json', '{ "name": "x", "version": "0.1.0-alpha.9" }\n');
  assert.throws(() => currentVersion(dir), /disagree: .*package\.json 0\.1\.0-alpha\.9/);
});

test('bump refuses what is not a release: a bad or lower version, a dirty tree, nothing shipped, no notes', () => {
  const dir = repo();

  assert.throws(() => bump(dir, 'next'), /Usage/);
  assert.throws(() => bump(dir, '0.1.0-alpha.3'), /Nothing that ships changed since v0\.1\.0-alpha\.2/);
  shipChange(dir, null);
  assert.throws(() => bump(dir, '0.1.0-alpha.3'), /needs a "## Unreleased" section/);
  assert.throws(() => bump(dir, '0.1.0-alpha.2'), /not above the current version/);
  assert.throws(() => bump(dir, '0.1.0-alpha.1'), /not above the current version/);
  write(dir, 'README.md', 'dirty\n');
  assert.throws(() => bump(dir, '0.1.0-alpha.3'), /Commit or stash/);
  git(dir, 'checkout', '-q', '--', 'README.md');
  git(dir, 'checkout', '-q', 'main');
  git(dir, 'merge', '-q', '--ff-only', 'release');
  assert.throws(() => bump(dir, '0.1.0-alpha.3'), /Bump on a release branch, not on main/);
  git(dir, 'checkout', '-q', '-b', 'tracks-main', '--track', 'origin/main');
  assert.throws(() => bump(dir, '0.1.0-alpha.3'), /not on main/, 'a branch that pushes to main is main');
});

test('bump writes one version everywhere, names the notes and commits only that', () => {
  const dir = repo();

  shipChange(dir);
  assert.match(bump(dir, '0.1.0-alpha.3'), /run QA_BEFORE_RELEASES\.md on it, commit plugins\/forge\/qa\/0\.1\.0-alpha\.3\.md/);
  assert.deepEqual(new Set(Object.values(versions(dir))), new Set(['0.1.0-alpha.3']));
  assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), /\[0\.1\.0-alpha\.3\]\(https:\/\/github\.com\/[^)]+\/releases\/tag\/v0\.1\.0-alpha\.3\)/);
  assert.match(readFileSync(join(dir, 'plugins/forge/CHANGELOG.md'), 'utf8'), /## 0\.1\.0-alpha\.3\n\nA new thing\./);
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'Release forge 0.1.0-alpha.3');
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.deepEqual(git(dir, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort(), ['.claude-plugin/marketplace.json', 'README.md', 'package.json', 'plugins/forge/.claude-plugin/plugin.json', 'plugins/forge/CHANGELOG.md', 'plugins/forge/skills/forge/SKILL.md']);
});

test('main moves only to a pushed release whose QA report covers what ships', () => {
  const dir = repo();

  shipChange(dir);
  bump(dir, '0.1.0-alpha.3');
  assert.throws(() => toMain(dir), /No QA report/);
  write(dir, 'plugins/forge/qa/0.1.0-alpha.3.md', '# QA 0.1.0-alpha.3\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'QA report for 0.1.0-alpha.3');
  assert.throws(() => toMain(dir), /Push this branch first/);
  git(dir, 'push', '-q', 'origin', 'release');

  const mainBefore = git(dir, 'rev-parse', 'main');

  write(dir, 'plugins/forge/skills/forge/SKILL.md', `${readFileSync(join(dir, 'plugins/forge/skills/forge/SKILL.md'), 'utf8')}one more line\n`);
  git(dir, 'commit', '-q', '-am', 'Sneaked in after QA', '-m', 'Release forge 0.1.0-alpha.3 needed one more line.');
  git(dir, 'push', '-q', 'origin', 'release');
  assert.throws(() => toMain(dir), /Changed after the release commit, so not what QA tested: plugins\/forge\/skills\/forge\/SKILL\.md/);
  git(dir, 'revert', '--no-edit', 'HEAD');
  write(dir, 'plugins/forge/CHANGELOG.md', `${readFileSync(join(dir, 'plugins/forge/CHANGELOG.md'), 'utf8')}A typo fixed.\n`);
  git(dir, 'commit', '-q', '-am', 'Notes typo');
  git(dir, 'push', '-q', 'origin', 'release');
  assert.equal(git(dir, 'rev-parse', 'main'), mainBefore);
  assert.match(toMain(dir), /main now points at forge 0\.1\.0-alpha\.3\. Pushing main publishes it/);
  assert.equal(git(dir, 'rev-parse', 'main'), git(dir, 'rev-parse', 'HEAD'));
});

test('main never moves backwards or sideways: the published main must be in the release', () => {
  const dir = repo();

  git(dir, 'checkout', '-q', 'main');
  write(dir, 'README.md', 'a fix straight on main\n');
  git(dir, 'commit', '-q', '-am', 'Hotfix on main');
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'reset', '-q', '--hard', 'HEAD~1');
  git(dir, 'checkout', '-q', 'release');
  shipChange(dir);
  bump(dir, '0.1.0-alpha.3');
  write(dir, 'plugins/forge/qa/0.1.0-alpha.3.md', '# QA\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'QA report');
  git(dir, 'push', '-q', 'origin', 'release');
  assert.throws(() => toMain(dir), /origin\/main is not an ancestor of HEAD/);
});

test('CI publishes a new version once, with its notes, and raises the alarm on changes under a released one', () => {
  const dir = repo();

  assert.deepEqual(ciPlan(dir), { version: '0.1.0-alpha.2', publish: false }, 'a released version on main: nothing to do');
  write(dir, 'README.md', 'docs only\n');
  git(dir, 'commit', '-q', '-am', 'Docs');
  assert.equal(ciPlan(dir).publish, false, 'text changes need no release');
  shipChange(dir);
  assert.throws(() => ciPlan(dir), /ships changes under the released version 0\.1\.0-alpha\.2 \(plugins\/forge\/skills\/forge\/SKILL\.md\)/);
  bump(dir, '0.1.0-alpha.3');
  assert.throws(() => ciPlan(dir), /reached main without plugins\/forge\/qa\/0\.1\.0-alpha\.3\.md/);
  write(dir, 'plugins/forge/qa/0.1.0-alpha.3.md', '# QA\n');

  const plan = ciPlan(dir);

  assert.equal(plan.publish, true);
  assert.equal(plan.prerelease, true);
  assert.match(plan.notes, /^A new thing\.\n\nQA report: \[plugins\/forge\/qa\/0\.1\.0-alpha\.3\.md\]\(https:\/\/github\.com\/[^)]+\/blob\/v0\.1\.0-alpha\.3\/plugins\/forge\/qa\/0\.1\.0-alpha\.3\.md\)/);
  assert.match(plan.notes, /claude plugin update forge@three\.ez/);
  assert.match(plan.notes, /npx skills add luigidenora\/threeforge/);
});
