#!/usr/bin/env node
// Releases of forge. `main` is the release channel: Claude Code and the skills CLI install from it, so a version on
// main reaches users as soon as main is pushed. The gate therefore runs here, before main moves. CI then tags it and
// writes the GitHub release, and forge's update notice announces only releases, so nobody is told before CI passed.
//
//   npm run release -- bump <version>   on the release branch: CHANGELOG "## Unreleased" becomes the version, every
//                                       version file follows, one commit "Release forge <version>". Then run QA on
//                                       it (QA_BEFORE_RELEASES.md) and commit plugins/forge/qa/<version>.md.
//   npm run release -- main             once that branch is pushed: checks the gate, fast-forwards local main. The
//                                       next push of main (the nightly job, or by hand off-hours) publishes it.
//   node tools/ci/release.mjs ci        CI on main, after the ci workflow passed: prints version=, publish=,
//                                       prerelease= for $GITHUB_OUTPUT and writes the notes with --notes <file>.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareVersions } from '../../plugins/forge/skills/forge/scripts/lib/update.mjs';

const REPO = process.env.GITHUB_REPOSITORY ?? 'luigidenora/threeforge';
const CHANGELOG = 'plugins/forge/CHANGELOG.md';
const qaReport = (version) => `plugins/forge/qa/${version}.md`;
// What users get: changing any of it on main without a new version ships it unannounced, under an old number.
export const SHIPPED = ['plugins/forge/skills', 'plugins/forge/agents', 'plugins/forge/hooks', 'plugins/forge/.claude-plugin', '.claude-plugin', '.agents/plugins'];
// What may change after the release commit: the QA report and text, never what ships.
const AFTER_RELEASE = (version) => [qaReport(version), CHANGELOG, 'README.md', 'plugins/forge/README.md'];

const json = (text) => JSON.parse(text);
const FILES = {
  skill: { path: 'plugins/forge/skills/forge/SKILL.md', get: (t) => /^version:[ \t]*(\S+)[ \t]*$/m.exec(t)?.[1], set: (t, v) => t.replace(/^version:[ \t]*\S+[ \t]*$/m, `version: ${v}`) },
  plugin: { path: 'plugins/forge/.claude-plugin/plugin.json', get: (t) => json(t).version, set: (t, v) => t.replace(/("version":\s*")[^"]+"/, `$1${v}"`) },
  marketplace: {
    path: '.claude-plugin/marketplace.json',
    get: (t) => json(t).plugins.find((p) => p.name === 'forge')?.version,
    set: (t, v) => t.replace(/("name":\s*"forge"[\s\S]*?"version":\s*")[^"]+"/, `$1${v}"`)
  },
  package: { path: 'package.json', get: (t) => json(t).version, set: (t, v) => t.replace(/("version":\s*")[^"]+"/, `$1${v}"`) }
};
const README_LINK = /\[\d+\.\d+\.\d+[^\]]*\]\(https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/tag\/v[^)]+\)/;

function git(root, args, { check = true } = {}) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });

  if (check && r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim()}`);

  return { ok: r.status === 0, out: r.stdout.trim() };
}

const read = (root, path) => readFileSync(join(root, path), 'utf8');

/** The version each file carries; they must all agree. */
export function versions(root) {
  return Object.fromEntries(Object.entries(FILES).map(([key, f]) => [key, f.get(read(root, f.path)) ?? null]));
}

export function currentVersion(root) {
  const all = versions(root);
  const distinct = [...new Set(Object.values(all))];

  if (distinct.length !== 1 || distinct[0] === null) throw new Error(`The version files disagree: ${Object.entries(all).map(([k, v]) => `${FILES[k].path} ${v}`).join(', ')}.`);

  return distinct[0];
}

/** Released versions, from the v* tags, highest first. */
export function releasedVersions(root) {
  return git(root, ['tag', '-l', 'v*']).out.split('\n').filter((t) => /^v\d+\.\d+\.\d+/.test(t)).map((t) => t.slice(1)).sort((a, b) => compareVersions(b, a));
}

function changedSince(root, ref, paths) {
  return git(root, ['diff', '--name-only', ref, 'HEAD', '--', ...paths]).out.split('\n').filter(Boolean);
}

/** The text under "## <heading>" in the CHANGELOG, up to the next "## ", or null. */
export function changelogSection(root, heading) {
  if (!existsSync(join(root, CHANGELOG))) return null;

  const lines = read(root, CHANGELOG).split('\n');
  const start = lines.findIndex((l) => l.trim() === `## ${heading}`);

  if (start === -1) return null;

  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  const body = lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim();

  return body === '' ? null : body;
}

/** Step 1, on the release branch. */
export function bump(root, version) {
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version ?? '')) throw new Error('Usage: release bump <version>, e.g. 0.1.0-alpha.3.');
  if (git(root, ['status', '--porcelain', '--untracked-files=no']).out !== '') throw new Error('Commit or stash your changes first: the release commit holds the version and nothing else.');

  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).out;
  const upstream = git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { check: false }).out;

  if (branch === 'main' || upstream.endsWith('/main')) throw new Error('Bump on a release branch, not on main: a version on main is published at its next push, before any QA.');

  const current = currentVersion(root);
  const last = releasedVersions(root)[0] ?? null;

  if (compareVersions(version, current) <= 0) throw new Error(`${version} is not above the current version ${current}.`);
  if (last !== null && compareVersions(version, last) <= 0) throw new Error(`${version} is not above the last release ${last}.`);
  if (last !== null && changedSince(root, `v${last}`, SHIPPED).length === 0) throw new Error(`Nothing that ships changed since v${last}: no release needed.`);
  if (changelogSection(root, 'Unreleased') === null) throw new Error(`${CHANGELOG} needs a "## Unreleased" section saying what changed, for the release notes.`);

  for (const f of Object.values(FILES)) writeFileSync(join(root, f.path), f.set(read(root, f.path), version));
  writeFileSync(join(root, CHANGELOG), read(root, CHANGELOG).replace(/^## Unreleased[ \t]*$/m, `## ${version}`));
  if (existsSync(join(root, 'README.md'))) writeFileSync(join(root, 'README.md'), read(root, 'README.md').replace(README_LINK, `[${version}](https://github.com/${REPO}/releases/tag/v${version})`));
  currentVersion(root);
  git(root, ['add', ...Object.values(FILES).map((f) => f.path), CHANGELOG, ...(existsSync(join(root, 'README.md')) ? ['README.md'] : [])]);
  git(root, ['commit', '-q', '-m', `Release forge ${version}`]);

  return `Release commit for ${version}. Next: run QA_BEFORE_RELEASES.md on it, commit ${qaReport(version)} (only that file), push the branch, then npm run release -- main.`;
}

/** Step 2, once the branch with the release and its QA report is pushed. Moves only local main. */
export function toMain(root) {
  const version = currentVersion(root);
  const last = releasedVersions(root)[0] ?? null;

  if (last !== null && compareVersions(version, last) <= 0) throw new Error(`${version} is already released: bump first (npm run release -- bump <version>).`);

  // The exact subject, oldest first: a later message that only mentions the release must not narrow the window.
  const release = git(root, ['log', '--reverse', '--format=%H %s', 'HEAD']).out.split('\n').find((line) => line.slice(41) === `Release forge ${version}`)?.slice(0, 40) ?? '';

  if (release === '') throw new Error(`No "Release forge ${version}" commit on this branch: npm run release -- bump ${version}.`);
  if (!existsSync(join(root, qaReport(version)))) throw new Error(`No QA report: run QA_BEFORE_RELEASES.md on the release commit and commit ${qaReport(version)}.`);

  const after = changedSince(root, release, ['.']).filter((p) => !AFTER_RELEASE(version).includes(p));

  if (after.length > 0) throw new Error(`Changed after the release commit, so not what QA tested: ${after.join(', ')}. Bump again, or move these to the next release.`);
  if (git(root, ['branch', '-r', '--contains', 'HEAD']).out === '') throw new Error('Push this branch first: main must only move to commits already published, so nothing on it is rewritten later.');
  for (const ref of ['main', 'origin/main']) {
    if (!git(root, ['rev-parse', '--verify', '--quiet', ref], { check: false }).ok) continue;
    if (!git(root, ['merge-base', '--is-ancestor', ref, 'HEAD'], { check: false }).ok) throw new Error(`${ref} is not an ancestor of HEAD: merge it into this branch first (fetch first), then release.`);
  }

  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).out;

  if (branch === 'main') throw new Error('Run this from the release branch, not from main.');
  git(root, ['branch', '-f', 'main', 'HEAD']);

  return `main now points at forge ${version}. Pushing main publishes it: the nightly job does, or git push origin main off-hours. CI then tags v${version} and writes the GitHub release.`;
}

const INSTALL = `## Install (Node.js >= 22)

**Claude Code** (skill, hooks, agents, models MCP):
\`\`\`sh
claude plugin marketplace add luigidenora/threeforge
claude plugin install forge@three.ez
\`\`\`
Already installed: \`claude plugin marketplace update three.ez\`, then \`claude plugin update forge@three.ez\` (or turn on auto-update for three.ez in \`/plugin\` → Marketplaces).

**Codex** (skill, models MCP):
\`\`\`sh
codex plugin marketplace add luigidenora/threeforge
codex plugin add forge@three-ez
\`\`\`

**Any other agent** (opencode, Cursor, Gemini CLI, Amp, Copilot CLI...):
\`\`\`sh
npx skills add luigidenora/threeforge
\`\`\``;

export function releaseNotes(root, version) {
  const section = changelogSection(root, version);

  if (section === null) throw new Error(`${CHANGELOG} has no "## ${version}" section.`);

  return `${section}\n\nQA report: [${qaReport(version)}](https://github.com/${REPO}/blob/v${version}/${qaReport(version)}).\n\n${INSTALL}\n`;
}

/** CI on main: what to publish, if anything. Throws when main ships changes under a released version. */
export function ciPlan(root) {
  const version = currentVersion(root);
  const released = releasedVersions(root);

  if (released.includes(version)) {
    const changed = changedSince(root, `v${version}`, SHIPPED);

    if (changed.length > 0) throw new Error(`main ships changes under the released version ${version} (${changed.slice(0, 5).join(', ')}): users never get them as an update. Release them with npm run release -- bump <version>.`);

    return { version, publish: false };
  }
  if (released.length > 0 && compareVersions(version, released[0]) < 0) throw new Error(`main carries ${version}, below the last release ${released[0]}.`);
  if (!existsSync(join(root, qaReport(version)))) throw new Error(`${version} reached main without ${qaReport(version)}: the release gate was skipped.`);

  return { version, publish: true, prerelease: version.includes('-'), notes: releaseNotes(root, version) };
}

function main([command, ...args]) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

  switch (command) {
    case 'bump':
      return console.log(bump(root, args[0]));
    case 'main':
      return console.log(toMain(root));
    case 'ci': {
      const plan = ciPlan(root);
      const notes = args[args.indexOf('--notes') + 1];

      if (plan.publish && args.includes('--notes')) writeFileSync(notes, plan.notes);
      console.log(`version=${plan.version}\npublish=${plan.publish}\nprerelease=${plan.prerelease === true}`);

      return undefined;
    }
    default:
      throw new Error('Usage: release bump <version> | release main | release ci [--notes <file>]');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`release: ${error.message}`);
    process.exit(1);
  }
}
