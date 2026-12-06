import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { bump, ciPlan, cli, currentVersion, releasedVersions, toMain, versions } from '../release.mjs';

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
  assert.throws(() => ciPlan(dir), /reached main without/, 'a report on disk but not committed is no report');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'QA report');

  const plan = ciPlan(dir);

  assert.equal(plan.publish, true);
  assert.equal(plan.prerelease, true);
  assert.match(plan.notes, /^A new thing\.\n\nQA report: \[plugins\/forge\/qa\/0\.1\.0-alpha\.3\.md\]\(https:\/\/github\.com\/[^)]+\/blob\/v0\.1\.0-alpha\.3\/plugins\/forge\/qa\/0\.1\.0-alpha\.3\.md\)/);
  assert.match(plan.notes, /claude plugin update forge@three\.ez/);
  assert.match(plan.notes, /npx skills add luigidenora\/threeforge/);
  assert.match(plan.notes, /codex plugin marketplace upgrade three-ez/);
  assert.match(plan.notes, /npx skills update forge/);

  // The command line release.yml parses.
  const notesFile = join(dir, 'notes.md');

  assert.equal(cli(dir, ['ci', '--notes', notesFile]), 'version=0.1.0-alpha.3\npublish=true\nprerelease=true');
  assert.equal(readFileSync(notesFile, 'utf8'), plan.notes);

  // Main moved by a merge that skipped `release main`: CI runs the same gate and refuses what QA did not test.
  write(dir, 'plugins/forge/skills/forge/SKILL.md', `${readFileSync(join(dir, 'plugins/forge/skills/forge/SKILL.md'), 'utf8')}after QA\n`);
  git(dir, 'commit', '-q', '-am', 'After QA');
  assert.throws(() => ciPlan(dir), /Changed after the release commit/);
});

test('the gate reads what is committed, not the working tree, and every shipped path counts', () => {
  const dir = repo();

  write(dir, 'plugins/forge/skills/forge/reference/guide.md', '# guide\n\nA long enough reference text, so git would call a move of it a rename.\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'A reference');
  shipChange(dir);
  bump(dir, '0.1.0-alpha.3');
  git(dir, 'push', '-q', 'origin', 'release');
  write(dir, 'plugins/forge/qa/0.1.0-alpha.3.md', '# QA\n');
  assert.throws(() => toMain(dir), /No QA report committed/, 'an untracked report is not on main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'QA report');
  git(dir, 'push', '-q', 'origin', 'release');

  // The notes heading edited after the release: CI could not find its notes.
  const changelog = readFileSync(join(dir, 'plugins/forge/CHANGELOG.md'), 'utf8');

  write(dir, 'plugins/forge/CHANGELOG.md', changelog.replace('## 0.1.0-alpha.3', '## 0.1.0-alpha.3 (2026-12-06)'));
  git(dir, 'commit', '-q', '-am', 'Date the notes');
  git(dir, 'push', '-q', 'origin', 'release');
  assert.throws(() => toMain(dir), /has no "## 0\.1\.0-alpha\.3" section/);
  write(dir, 'plugins/forge/CHANGELOG.md', changelog);
  assert.throws(() => toMain(dir), /as committed has no "## 0\.1\.0-alpha\.3" section/, 'the fix on disk only is not on main');
  git(dir, 'commit', '-q', '-am', 'Undate');

  // A shipped file renamed onto the QA report is a deleted shipped file.
  write(dir, 'plugins/forge/skills/forge/extra.md', 'x\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'Extra');
  assert.throws(() => toMain(dir), /extra\.md/);
  git(dir, 'reset', '-q', '--hard', 'HEAD~1');
  git(dir, 'rm', '-q', 'plugins/forge/qa/0.1.0-alpha.3.md');
  git(dir, 'mv', 'plugins/forge/skills/forge/reference/guide.md', 'plugins/forge/qa/0.1.0-alpha.3.md');
  git(dir, 'commit', '-q', '-m', 'Sneaky rename');
  git(dir, 'push', '-q', 'origin', 'release');
  assert.throws(() => toMain(dir), /Changed after the release commit.*guide\.md/);

  // What the marketplaces install beyond skills/: the plugin's .mcp.json, and .gitattributes.
  for (const path of ['plugins/forge/.mcp.json', '.gitattributes']) {
    const released = repo();

    write(released, path, '{}\n');
    git(released, 'add', '-A');
    git(released, 'commit', '-q', '-m', `Change ${path}`);
    assert.throws(() => ciPlan(released), new RegExp(`ships changes under the released version .*${path.replace(/\./g, '\\.')}`), path);
  }
});

test('bump writes only what it checked: odd JSON, a second plugin, fenced headings, strict versions', () => {
  const dir = repo();

  write(dir, '.claude-plugin/marketplace.json', '{"name":"three.ez","plugins":[{"version":"0.1.0-alpha.2","name":"forge","source":"./plugins/forge"},{"name":"other","version":"0.1.0-alpha.2"}]}\n');
  write(dir, 'plugins/forge/.claude-plugin/plugin.json', '{"name":"forge","author":{"name":"a","version":"9"},"version" : "0.1.0-alpha.2"}\n');
  git(dir, 'commit', '-q', '-am', 'Odd JSON');
  shipChange(dir, '```md\n## Unreleased\n```\n\n## Unreleased\n\nThe real notes.\n\n');
  for (const bad of ['00.2.0', '0.2.0-01', 'v0.2.0', '0.2.0+build']) assert.throws(() => bump(dir, bad), /Usage/, bad);

  // A nested "version" before the top-level one: refused, and nothing written.
  assert.throws(() => bump(dir, '0.1.0-alpha.3'), /Could not set the version in plugins\/forge\/\.claude-plugin\/plugin\.json safely/);
  assert.equal(git(dir, 'status', '--porcelain'), '', 'a refused bump writes nothing');
  write(dir, 'plugins/forge/.claude-plugin/plugin.json', '{"name":"forge","version" : "0.1.0-alpha.2","author":{"name":"a","version":"9"}}\n');
  git(dir, 'commit', '-q', '-am', 'Top-level version first');
  bump(dir, '0.1.0-alpha.3');

  const market = JSON.parse(readFileSync(join(dir, '.claude-plugin/marketplace.json'), 'utf8'));

  assert.equal(market.plugins.find((p) => p.name === 'forge').version, '0.1.0-alpha.3');
  assert.equal(market.plugins.find((p) => p.name === 'other').version, '0.1.0-alpha.2', 'the other plugin is left alone');

  const plugin = JSON.parse(readFileSync(join(dir, 'plugins/forge/.claude-plugin/plugin.json'), 'utf8'));

  assert.equal(plugin.version, '0.1.0-alpha.3');
  assert.equal(plugin.author.version, '9');

  const changelog = readFileSync(join(dir, 'plugins/forge/CHANGELOG.md'), 'utf8');

  assert.match(changelog, /```md\n## Unreleased\n```/, 'a heading inside a code block is text');
  assert.match(changelog, /## 0\.1\.0-alpha\.3\n\nThe real notes\./);
});

test('a hand-set "v" version, a stable release, and tags in semver order', () => {
  const dir = repo('0.9.0');

  assert.equal(currentVersion(dir), '0.9.0');
  shipChange(dir);
  bump(dir, '1.0.0');
  write(dir, 'plugins/forge/qa/1.0.0.md', '# QA\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'QA');
  assert.equal(ciPlan(dir).prerelease, false, 'a stable version is a stable release');
  for (const tag of ['v0.9.0-alpha.9', 'v0.9.0-alpha.10', 'v0.10.0-rc.1']) git(dir, 'tag', tag);
  assert.deepEqual(releasedVersions(dir).slice(0, 3), ['0.10.0-rc.1', '0.9.0', '0.9.0-alpha.10']);

  for (const f of ['plugins/forge/.claude-plugin/plugin.json', 'package.json']) write(dir, f, readFileSync(join(dir, f), 'utf8').replace('"1.0.0"', '"v1.0.0"'));
  write(dir, 'plugins/forge/skills/forge/SKILL.md', readFileSync(join(dir, 'plugins/forge/skills/forge/SKILL.md'), 'utf8').replace('version: 1.0.0', 'version: v1.0.0'));
  write(dir, '.claude-plugin/marketplace.json', readFileSync(join(dir, '.claude-plugin/marketplace.json'), 'utf8').replace('"1.0.0"', '"v1.0.0"'));
  assert.throws(() => currentVersion(dir), /not plain semver/);
});

test('docs and tooling reach main without a new version, only while nothing that ships changed', () => {
  const dir = repo();

  write(dir, 'README.md', 'A clearer README.\n');
  write(dir, 'tools/evals/run.mjs', '// a runner fix\n');
  write(dir, 'docs/images/lab.png', 'png');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'Docs and tooling');
  assert.throws(() => toMain(dir), /Push this branch first/);
  git(dir, 'push', '-q', 'origin', 'release');
  assert.match(toMain(dir), /docs and tooling only, forge stays 0\.1\.0-alpha\.2 .*CI tags nothing/);
  assert.equal(git(dir, 'rev-parse', 'main'), git(dir, 'rev-parse', 'HEAD'));
  assert.deepEqual(ciPlan(dir), { version: '0.1.0-alpha.2', publish: false }, 'CI on that main: no tag, no alarm');

  shipChange(dir, null);
  git(dir, 'push', '-q', 'origin', 'release');
  assert.throws(() => toMain(dir), /0\.1\.0-alpha\.2 is already released and what ships changed since \(plugins\/forge\/skills\/forge\/SKILL\.md\): bump first/);
});

test('a docs-only move still needs the published main in the branch', () => {
  const dir = repo();

  git(dir, 'checkout', '-q', 'main');
  write(dir, 'README.md', 'a fix straight on main\n');
  git(dir, 'commit', '-q', '-am', 'Hotfix on main');
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'reset', '-q', '--hard', 'HEAD~1');
  git(dir, 'checkout', '-q', 'release');
  write(dir, 'README.md', 'another README\n');
  git(dir, 'commit', '-q', '-am', 'Docs');
  git(dir, 'push', '-q', 'origin', 'release');
  assert.throws(() => toMain(dir), /origin\/main is not an ancestor of HEAD/);
});
