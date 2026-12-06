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
import { compareVersions, UPDATE_COMMANDS } from '../../plugins/forge/skills/forge/scripts/lib/update.mjs';

const REPO = process.env.GITHUB_REPOSITORY ?? 'luigidenora/threeforge';
const CHANGELOG = 'plugins/forge/CHANGELOG.md';
const qaReport = (version) => `plugins/forge/qa/${version}.md`;
// What users get: changing any of it on main without a new version ships it unannounced, under an old number. The
// marketplaces install the whole plugin folder (its .mcp.json too) and a clone applies .gitattributes, so everything
// there ships except the plugin's own docs, QA reports and eval cases.
export const SHIPPED = [
  'plugins/forge',
  '.claude-plugin',
  '.agents/plugins',
  '.gitattributes',
  ...['qa', 'evals', 'evals-decisions', 'evals-release', 'specs', 'README.md', 'CHANGELOG.md', 'QA_BEFORE_RELEASES.md'].map((p) => `:(exclude)plugins/forge/${p}`)
];
// What may change after the release commit: the QA report and text, never what ships.
const AFTER_RELEASE = (version) => [qaReport(version), CHANGELOG, 'README.md', 'plugins/forge/README.md'];

const json = (text) => JSON.parse(text);
// Strict semver: no leading v, no leading zeros, no build metadata (the tag is v<version>).
const ID = '(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)';
export const VERSION = new RegExp(`^(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)(?:-${ID}(?:\\.${ID})*)?$`);
const topVersion = (t, v) => t.replace(/^(\{\s*(?:"[^"]*"\s*:\s*(?:"[^"]*"|[^{}\[\],]+)\s*,\s*)*"version"\s*:\s*")[^"]+"/, `$1${v}"`);
// Each setter edits the text in place (formatting kept); `expect` says what the parsed file must become, so a setter
// that hits the wrong field is caught before anything is written.
const FILES = {
  skill: { path: 'plugins/forge/skills/forge/SKILL.md', get: (t) => /^version:[ \t]*(\S+)[ \t]*$/m.exec(t)?.[1], set: (t, v) => t.replace(/^version:[ \t]*\S+[ \t]*$/m, `version: ${v}`) },
  plugin: { path: 'plugins/forge/.claude-plugin/plugin.json', get: (t) => json(t).version, set: topVersion, expect: (o, v) => ({ ...o, version: v }) },
  marketplace: {
    path: '.claude-plugin/marketplace.json',
    get: (t) => json(t).plugins.find((p) => p.name === 'forge')?.version,
    set: (t, v) => t.replace(/(\{[^{}]*?"name"\s*:\s*"forge"[^{}]*?"version"\s*:\s*")[^"]+"|(\{[^{}]*?"version"\s*:\s*")[^"]+("[^{}]*?"name"\s*:\s*"forge")/, (m, a, b, c) => (a ? `${a}${v}"` : `${b}${v}${c}`)),
    expect: (o, v) => ({ ...o, plugins: o.plugins.map((p) => (p.name === 'forge' ? { ...p, version: v } : p)) })
  },
  package: { path: 'package.json', get: (t) => json(t).version, set: topVersion, expect: (o, v) => ({ ...o, version: v }) }
};
// The current release link, on the README line that starts the status: "**Alpha**: [x](…)" or "**Latest**: […]".
const README_LINK = /(^.*\*\*(?:Alpha|Beta|Latest)\*\*: )\[\d+\.\d+\.\d+[^\]]*\]\(https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/tag\/v[^)]+\)/m;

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
  if (!VERSION.test(distinct[0])) throw new Error(`The version ${distinct[0]} is not plain semver (no leading v): the tag would be v${distinct[0]}.`);

  return distinct[0];
}

/** Released versions, from the v* tags, highest first. */
export function releasedVersions(root) {
  return git(root, ['tag', '-l', 'v*']).out.split('\n').filter((t) => /^v\d+\.\d+\.\d+/.test(t)).map((t) => t.slice(1)).sort((a, b) => compareVersions(b, a));
}

// No rename detection: a shipped file moved onto an allowed path is a deletion of a shipped file, and is listed.
function changedSince(root, ref, paths) {
  return git(root, ['diff', '--no-renames', '--name-only', ref, 'HEAD', '--', ...paths]).out.split('\n').filter(Boolean);
}

/** A file as committed in `ref`, or as on disk without one; null when missing. */
function fileAt(root, path, ref = null) {
  if (ref === null) return existsSync(join(root, path)) ? read(root, path) : null;

  const r = git(root, ['show', `${ref}:${path}`], { check: false });

  return r.ok ? r.out : null;
}

/** Index of the "## <heading>" line (exactly that, outside code fences), or -1. */
function headingIndex(lines, heading) {
  let fenced = false;

  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) fenced = !fenced;
    else if (!fenced && lines[i].replace(/[ \t\r]+$/, '') === `## ${heading}`) return i;
  }

  return -1;
}

/** The text under "## <heading>" in the CHANGELOG (on disk, or in `ref`), up to the next "## ", or null. */
export function changelogSection(root, heading, { ref = null } = {}) {
  const text = fileAt(root, CHANGELOG, ref);

  if (text === null) return null;

  const lines = text.split('\n');
  const start = headingIndex(lines, heading);

  if (start === -1) return null;

  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  const body = lines.slice(start + 1, end === -1 ? undefined : end).join('\n').replace(/<!--[\s\S]*?-->/g, '').trim();

  return body === '' ? null : lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim();
}

/** Step 1, on the release branch. */
export function bump(root, version) {
  if (!VERSION.test(version ?? '')) throw new Error('Usage: release bump <version>, plain semver, e.g. 0.1.0-alpha.3.');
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

  // Every new text is computed and checked before any file is written: a failed bump leaves the tree as it was.
  const writes = Object.values(FILES).map((f) => {
    const before = read(root, f.path);
    const after = f.set(before, version);

    if (f.get(after) !== version || (f.expect && JSON.stringify(json(after)) !== JSON.stringify(f.expect(json(before), version)))) {
      throw new Error(`Could not set the version in ${f.path} safely: set it to ${version} by hand, commit, and bump again.`);
    }

    return [f.path, after];
  });
  const changelog = read(root, CHANGELOG).split('\n');

  changelog[headingIndex(changelog, 'Unreleased')] = `## ${version}`;
  writes.push([CHANGELOG, changelog.join('\n')]);
  if (existsSync(join(root, 'README.md'))) writes.push(['README.md', read(root, 'README.md').replace(README_LINK, `$1[${version}](https://github.com/${REPO}/releases/tag/v${version})`)]);
  for (const [path, text] of writes) writeFileSync(join(root, path), text);
  currentVersion(root);
  releaseNotes(root, version);
  git(root, ['add', ...Object.values(FILES).map((f) => f.path), CHANGELOG, ...(existsSync(join(root, 'README.md')) ? ['README.md'] : [])]);
  git(root, ['commit', '-q', '-m', `Release forge ${version}`]);

  return `Release commit for ${version}. Next: run QA_BEFORE_RELEASES.md on it, commit ${qaReport(version)} (after the release commit only the QA report, the CHANGELOG and the READMEs may change), push the branch, then npm run release -- main.`;
}

/**
 * What CI and `main` both check on HEAD: the release commit of `version`, the QA report and the notes section as
 * committed, and nothing but text changed after the release commit. Returns the release commit.
 */
function checkRelease(root, version) {
  // The exact subject, oldest first: a later message that only mentions the release must not narrow the window.
  const release = git(root, ['log', '--reverse', '--format=%H %s', 'HEAD']).out.split('\n').find((line) => line.slice(41) === `Release forge ${version}`)?.slice(0, 40) ?? '';

  if (release === '') throw new Error(`No "Release forge ${version}" commit on this branch: npm run release -- bump ${version}.`);
  if (fileAt(root, qaReport(version), 'HEAD') === null) throw new Error(`No QA report committed: run QA_BEFORE_RELEASES.md on the release commit and commit ${qaReport(version)}.`);
  if (changelogSection(root, version, { ref: 'HEAD' }) === null) throw new Error(`${CHANGELOG} as committed has no "## ${version}" section: CI writes the release notes from it.`);

  const after = changedSince(root, release, ['.']).filter((p) => !AFTER_RELEASE(version).includes(p));

  if (after.length > 0) throw new Error(`Changed after the release commit, so not what QA tested: ${after.join(', ')}. Bump again, or move these to the next release.`);

  return release;
}

/**
 * Step 2, once the branch with the release and its QA report is pushed. Moves only local main. With the version
 * already released and nothing that ships changed since its tag (README, docs, tools), main moves without a new
 * version: CI publishes nothing (ciPlan), installs stay on the released files.
 */
export function toMain(root) {
  const version = currentVersion(root);
  const last = releasedVersions(root)[0] ?? null;
  let docsOnly = false;

  if (last !== null && compareVersions(version, last) < 0) throw new Error(`${version} is below the last release ${last}.`);
  if (last !== null && compareVersions(version, last) === 0) {
    const shipped = changedSince(root, `v${version}`, SHIPPED);

    if (shipped.length > 0) throw new Error(`${version} is already released and what ships changed since (${shipped.slice(0, 5).join(', ')}): bump first (npm run release -- bump <version>).`);
    docsOnly = true;
  } else checkRelease(root, version);
  if (git(root, ['branch', '-r', '--contains', 'HEAD']).out === '') throw new Error('Push this branch first: main must only move to commits already published, so nothing on it is rewritten later.');
  for (const ref of ['main', 'origin/main']) {
    if (!git(root, ['rev-parse', '--verify', '--quiet', ref], { check: false }).ok) continue;
    if (!git(root, ['merge-base', '--is-ancestor', ref, 'HEAD'], { check: false }).ok) throw new Error(`${ref} is not an ancestor of HEAD: merge it into this branch first (fetch first), then release.`);
  }

  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).out;

  if (branch === 'main') throw new Error('Run this from the release branch, not from main.');
  git(root, ['branch', '-f', 'main', 'HEAD']);

  if (docsOnly) return `main now points at ${git(root, ['rev-parse', '--short', 'HEAD']).out}: docs and tooling only, forge stays ${version} (nothing that ships changed since v${version}), so CI tags nothing. Push main to publish it.`;

  return `main now points at forge ${version}. Pushing main publishes it: the nightly job does, or git push origin main off-hours. CI then tags v${version} and writes the GitHub release.`;
}

const INSTALL = `## Install (Node.js >= 22)

**Claude Code** (skill, hooks, agents, models MCP):
\`\`\`sh
claude plugin marketplace add luigidenora/threeforge
claude plugin install forge@three.ez
\`\`\`
Already installed: \`${UPDATE_COMMANDS.claude}\` (or turn on auto-update for three.ez in \`/plugin\` → Marketplaces).

**Codex** (skill, models MCP):
\`\`\`sh
codex plugin marketplace add luigidenora/threeforge
codex plugin add forge@three-ez
\`\`\`
Already installed: \`${UPDATE_COMMANDS.codex}\`.

**Any other agent** (opencode, Cursor, Gemini CLI, Amp, Copilot CLI...):
\`\`\`sh
npx skills add luigidenora/threeforge
\`\`\`
Already installed: \`${UPDATE_COMMANDS.skills}\`.`;

export function releaseNotes(root, version, { ref = null } = {}) {
  const section = changelogSection(root, version, { ref });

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
  if (fileAt(root, qaReport(version), 'HEAD') === null) throw new Error(`${version} reached main without ${qaReport(version)}: the release gate was skipped.`);
  // The same gate as `main`: main can also move by a merge or a push that skipped it.
  checkRelease(root, version);

  return { version, publish: true, prerelease: version.includes('-'), notes: releaseNotes(root, version, { ref: 'HEAD' }) };
}

/** The command line, on `root`: returns what it prints. */
export function cli(root, [command, ...args]) {
  switch (command) {
    case 'bump':
      return bump(root, args[0]);
    case 'main':
      return toMain(root);
    case 'ci': {
      const plan = ciPlan(root);

      if (plan.publish && args.includes('--notes')) writeFileSync(args[args.indexOf('--notes') + 1], plan.notes);

      return `version=${plan.version}\npublish=${plan.publish}\nprerelease=${plan.prerelease === true}`;
    }
    default:
      throw new Error('Usage: release bump <version> | release main | release ci [--notes <file>]');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(cli(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), process.argv.slice(2)));
  } catch (error) {
    console.error(`release: ${error.message}`);
    process.exit(1);
  }
}
