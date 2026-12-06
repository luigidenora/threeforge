import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { compareVersions, installKind, latestRelease, parseReleases, UPDATE_COMMANDS, updateCheckOff, updateCommand } from '../lib/update.mjs';
import { pluginVersion, SKILL_DIR } from '../lib/paths.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs');
const REPO = resolve(SKILL_DIR, '..', '..', '..', '..');
const GIT_UPDATE = `git -C '${REPO}' pull --ff-only`;
const sandbox = mkdtempSync(join(process.env.THREE_EZ_FORGE_TEST_TMP ?? tmpdir(), 'forge-update-test-'));
const served = { version: '9.0.0', hang: false };
const notes = (version) => `https://github.com/luigidenora/threeforge/releases/tag/v${version}`;
let requests = 0;
let server;
let base;

before(async () => {
  server = createServer((req, res) => {
    requests++;
    if (served.hang) return; // never answers: the check must give up on its own
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([
      { tag_name: 'v99.0.0', html_url: notes('99.0.0'), draft: true, prerelease: false }, // a draft is not a release
      { tag_name: `v${served.version}`, html_url: notes(served.version), draft: false, prerelease: served.version.includes('-') },
      { tag_name: 'v0.0.1', html_url: notes('0.0.1'), draft: false, prerelease: false }
    ]));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}/releases`;
});

after(() => server.closeAllConnections?.() ?? server.close());

function forge(args, { cache = 'cache', input, env = {} } = {}) {
  return new Promise((done) => {
    const started = Date.now();
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: sandbox,
      env: { ...process.env, THREE_EZ_FORGE_CONFIG_DIR: join(sandbox, 'config'), THREE_EZ_FORGE_CACHE_DIR: join(sandbox, cache), THREE_EZ_FORGE_UPDATE_URL: base, ...env }
    });
    let out = '';

    child.stdout.on('data', (d) => (out += d));
    child.stdin.end(input ?? '');
    child.on('close', (code) => done({ code, out, ms: Date.now() - started }));
  });
}

test('versions compare by semver precedence, prereleases included', () => {
  const ordered = ['0.1.0-alpha.2', '0.1.0-alpha.10', '0.1.0-beta.1', '0.1.0', '0.1.1', '1.0.0'];

  for (let i = 0; i < ordered.length - 1; i++) {
    assert.equal(compareVersions(ordered[i], ordered[i + 1]), -1, `${ordered[i]} < ${ordered[i + 1]}`);
    assert.equal(compareVersions(ordered[i + 1], ordered[i]), 1, `${ordered[i + 1]} > ${ordered[i]}`);
  }
  assert.equal(compareVersions('0.1.0-alpha.2', '0.1.0-alpha.2'), 0);
  assert.equal(compareVersions('0.1.0-alpha', '0.1.0-alpha.1'), -1);
  assert.equal(compareVersions('garbage', '0.1.0'), 0, 'an unreadable version never claims an update');
});

test('the latest release counts, not main: drafts and stray tags are ignored, prereleases only for prerelease users', () => {
  const releases = parseReleases([
    { tag_name: 'v1.1.0-beta.1', html_url: notes('1.1.0-beta.1'), prerelease: true },
    { tag_name: 'v1.0.1', html_url: notes('1.0.1'), prerelease: false },
    { tag_name: 'v2.0.0', html_url: notes('2.0.0'), draft: true },
    { tag_name: 'forge--v1.0.2-rc.1', html_url: 'http://evil.example/x', prerelease: true },
    { tag_name: 'nightly', html_url: notes('nightly') },
    { tag_name: 'v1.0.3', html_url: 'https://github.com.evil.example/r', prerelease: true },
    { tag_name: 'v1.0.4-rc.1', html_url: 'http://github.com/r', prerelease: false },
    { tag_name: 'xv9.0.0', html_url: notes('9.0.0') },
    { tag_name: 'v9.0.0x', html_url: notes('9.0.0') },
    null
  ]);

  assert.deepEqual(releases.map((r) => r.version), ['1.1.0-beta.1', '1.0.4-rc.1', '1.0.3', '1.0.2-rc.1', '1.0.1']);
  assert.equal(releases[3].url, null, 'only a github.com link is passed on');
  assert.equal(releases[2].url, null, 'a look-alike host is not github.com');
  assert.equal(releases[1].url, null, 'nor plain http');
  assert.deepEqual(latestRelease(releases, '1.0.0'), { version: '1.0.1', url: notes('1.0.1'), prerelease: false }, 'a stable install hears only of stable releases: marked prerelease (1.0.3) or named one (1.0.4-rc.1)');
  assert.equal(latestRelease([null, { url: 'x' }, ...releases], '1.0.0').version, '1.0.1', 'a corrupt cached entry is skipped');
  assert.equal(latestRelease(releases, '1.0.0-rc.1').version, '1.1.0-beta.1', 'a prerelease install hears of every newer release');
  assert.equal(parseReleases({ message: 'API rate limit exceeded' }), null);
});

test('the update command follows how forge was installed', () => {
  assert.equal(installKind('/home/u/.claude/plugins/cache/three.ez/forge/0.1.0/skills/forge', {}), 'claude');
  assert.equal(installKind('/opt/cfg/plugins/forge/skills/forge', { CLAUDE_PLUGIN_ROOT: '/opt/cfg/plugins/forge' }), 'claude');
  assert.equal(installKind('/home/u/.codex/plugins/cache/three-ez/forge/skills/forge', {}), 'codex');
  assert.equal(installKind('/home/u/project/.agents/skills/forge', {}), 'skills');
  assert.equal(installKind(SKILL_DIR, {}), 'git', 'this checkout');
  assert.equal(updateCommand(SKILL_DIR, {}), GIT_UPDATE, 'a checkout is named by path: the agent stands in the user\'s project, not here');
  assert.equal(installKind(SKILL_DIR, { CLAUDE_PLUGIN_ROOT: resolve(SKILL_DIR, '..', '..') }), 'claude', 'a plugin loaded from a clone is still the harness\'s');
  assert.match(UPDATE_COMMANDS.claude, /claude plugin update forge@three\.ez/, 'refreshing the marketplace alone does not update the plugin');
  assert.equal(UPDATE_COMMANDS.codex, 'codex plugin marketplace upgrade three-ez && codex plugin add forge@three-ez');
  assert.equal(UPDATE_COMMANDS.skills, 'npx skills update forge');

  // The agent runs the command as written: a checkout path is never expanded by the shell.
  const odd = join(sandbox, `it's $(touch pwned) \`x\``);

  mkdirSync(join(odd, '.git'), { recursive: true });
  mkdirSync(join(odd, 'plugins', 'forge', '.claude-plugin'), { recursive: true });
  mkdirSync(join(odd, 'plugins', 'forge', 'skills', 'forge'), { recursive: true });

  const command = updateCommand(join(odd, 'plugins', 'forge', 'skills', 'forge'), {});
  const words = spawnSync('sh', ['-c', command.replace(/^git /, "printf '%s\\n' ")], { cwd: sandbox, encoding: 'utf8' }).stdout.split('\n');

  assert.deepEqual(words.slice(0, 4), ['-C', odd, 'pull', '--ff-only'], command);
  assert.ok(!existsSync(join(sandbox, 'pwned')));
});

test('the check stays off when the user, CI or a test run says so; only an explicit URL turns it on', () => {
  assert.equal(updateCheckOff({}), false);
  assert.equal(updateCheckOff({ CI: 'true' }), true);
  assert.equal(updateCheckOff({ NODE_TEST_CONTEXT: 'child-v8' }), true);
  assert.equal(updateCheckOff({ NODE_TEST_CONTEXT: 'child-v8', THREE_EZ_FORGE_UPDATE_URL: 'http://x' }), false);
  assert.equal(updateCheckOff({ THREE_EZ_FORGE_NO_UPDATE_CHECK: '1', THREE_EZ_FORGE_UPDATE_URL: 'http://x' }), true, 'the user\'s no wins');
});

test('the published version is what every update command delivers: SKILL.md, plugin.json, the marketplace and package.json agree', () => {
  const plugin = JSON.parse(readFileSync(join(SKILL_DIR, '..', '..', '.claude-plugin', 'plugin.json'), 'utf8'));
  const market = JSON.parse(readFileSync(join(REPO, '.claude-plugin', 'marketplace.json'), 'utf8')).plugins.find((p) => p.name === 'forge');

  assert.equal(plugin.version, pluginVersion());
  assert.equal(market.version ?? plugin.version, pluginVersion());
  assert.equal(JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).version, pluginVersion());
});

test('a newer version is announced once, with the command, and GitHub is asked at most once a day', async () => {
  served.version = '9.0.0';
  served.hang = false;
  requests = 0;

  const first = await forge(['context'], { cache: 'once' });

  assert.equal(first.code, 0);
  assert.match(first.out, /Directives: /, 'the context comes first, as always');
  assert.ok(first.out.includes(`UPDATE_AVAILABLE: forge 9.0.0 is out (installed ${pluginVersion()})`), first.out);
  assert.ok(first.out.includes(`(what's new: ${notes('9.0.0')})`), 'the notice links the release notes');
  assert.doesNotMatch(first.out, /99\.0\.0/, 'a draft is not announced');
  assert.ok(first.out.includes(`It runs \`${GIT_UPDATE}\``), first.out);
  assert.match(first.out, /Do not run it in this turn/);
  assert.equal(requests, 1);

  const second = await forge(['context'], { cache: 'once' });

  assert.doesNotMatch(second.out, /UPDATE_AVAILABLE/, 'once per version');
  assert.equal(requests, 1, 'the answer is cached for a day');

  const file = join(sandbox, 'once', 'update-check.json');
  const cache = JSON.parse(readFileSync(file, 'utf8'));

  writeFileSync(file, JSON.stringify({ ...cache, lastCheck: Date.now() - 23 * 3600 * 1000, notifiedAt: Date.now() - 6 * 24 * 3600 * 1000 }));

  const later = await forge(['context'], { cache: 'once' });

  assert.doesNotMatch(later.out, /UPDATE_AVAILABLE/, 'not again within the week');
  assert.equal(requests, 1, 'not asked again within the day');

  writeFileSync(file, JSON.stringify({ ...cache, lastCheck: Date.now() - 25 * 3600 * 1000, notifiedAt: Date.now() - 8 * 24 * 3600 * 1000 }));

  const week = await forge(['context'], { cache: 'once' });

  assert.match(week.out, /UPDATE_AVAILABLE: forge 9\.0\.0/, 'announced again after a week');
  assert.equal(requests, 2, 'asked again after a day');
});

test('no notice when the latest release is the installed version or older', async () => {
  served.hang = false;
  for (const version of [pluginVersion(), '0.0.1']) {
    served.version = version;

    const run = await forge(['context'], { cache: `same-${version}` });

    assert.equal(run.code, 0);
    assert.doesNotMatch(run.out, /UPDATE_AVAILABLE/, version);
  }
});

test('offline or slow GitHub never holds the session start: the context prints and the check gives up in about a second', async () => {
  served.hang = true;
  requests = 0;

  const slow = await forge(['context'], { cache: 'hang' });

  assert.equal(slow.code, 0);
  assert.match(slow.out, /Directives: /);
  assert.doesNotMatch(slow.out, /UPDATE_AVAILABLE/);
  assert.ok(slow.ms < 4000, `gave up after ${slow.ms} ms (hook timeout is 5 s)`);
  await forge(['context'], { cache: 'hang' });
  assert.equal(requests, 1, 'offline costs one try a day, not one per session');

  const down = await forge(['context'], { cache: 'down', env: { THREE_EZ_FORGE_UPDATE_URL: 'http://127.0.0.1:9/releases' } });

  assert.equal(down.code, 0);
  assert.doesNotMatch(down.out, /UPDATE_AVAILABLE/);
  served.hang = false;
  served.version = '9.0.0';

  const quick = await forge(['context'], { cache: 'quick' });

  assert.match(quick.out, /UPDATE_AVAILABLE/);
  assert.ok(quick.ms < 2500, `a prompt answer must not keep the process alive: ${quick.ms} ms`);
});

test('a corrupt or read-only cache never breaks the session and never repeats the notice', async () => {
  served.hang = false;
  served.version = '9.0.0';
  mkdirSync(join(sandbox, 'corrupt'), { recursive: true });
  for (const text of ['null', '5', '"x"', '[1]', `{"lastCheck":${Date.now()},"releases":[null,{"url":1}]}`]) {
    writeFileSync(join(sandbox, 'corrupt', 'update-check.json'), text);

    const run = await forge(['context'], { cache: 'corrupt' });

    assert.equal(run.code, 0, text);
    assert.match(run.out, /Directives: /, text);
  }

  if (process.getuid?.() === 0) return; // root writes anywhere

  const locked = join(sandbox, 'locked');

  mkdirSync(locked, { recursive: true });
  chmodSync(locked, 0o500);
  requests = 0;
  for (let i = 0; i < 2; i++) assert.doesNotMatch((await forge(['context'], { cache: 'locked' })).out, /UPDATE_AVAILABLE/, 'a cache that cannot remember the notice never shows it');
  assert.equal(requests, 0, 'nor asks GitHub every session');
  chmodSync(locked, 0o700);
});

const canUnshare = spawnSync('unshare', ['-rnm', 'true']).status === 0;

test('a DNS server that never answers does not hold the session past a second or two', { skip: !canUnshare && 'needs unshare -rnm' }, () => {
  // Loopback only, the resolver pointed at a UDP socket that reads and never replies: a dead VPN or upstream DNS.
  const dir = join(sandbox, 'dns');

  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'resolv.conf'), 'nameserver 127.0.0.1\n');
  writeFileSync(join(dir, 'nsswitch.conf'), 'hosts: files dns\n');
  writeFileSync(join(dir, 'sink.mjs'), "import { createSocket } from 'node:dgram'; createSocket('udp4').on('message', () => {}).bind(53, '127.0.0.1');\n");

  const script = [
    'ip link set lo up',
    `mount --bind ${join(dir, 'resolv.conf')} /etc/resolv.conf`,
    `mount --bind ${join(dir, 'nsswitch.conf')} /etc/nsswitch.conf`,
    `${process.execPath} ${join(dir, 'sink.mjs')} & sleep 0.3`,
    `start=$(date +%s%N); ${process.execPath} ${CLI} context > /dev/null; echo $(( ($(date +%s%N) - start) / 1000000 ))`
  ].join('; ');
  const env = { ...process.env, THREE_EZ_FORGE_CONFIG_DIR: join(dir, 'config'), THREE_EZ_FORGE_CACHE_DIR: join(dir, 'cache'), THREE_EZ_FORGE_UPDATE_URL: 'https://api.github.com/repos/luigidenora/threeforge/releases' };
  const r = spawnSync('unshare', ['-rnm', 'sh', '-c', script], { cwd: sandbox, env, encoding: 'utf8', timeout: 30000 });
  const ms = Number(r.stdout.trim().split('\n').at(-1));

  assert.ok(ms > 0 && ms < 3000, `the context took ${ms} ms with a silent DNS server: ${r.stderr}`);
});

test('the SessionStart hook carries the notice; edits and stops never ask GitHub', async () => {
  served.hang = false;
  served.version = '9.0.0';

  const project = join(sandbox, 'project');

  mkdirSync(project, { recursive: true });
  await forge(['init', '--dir', project, '--answers', '{"copies":500}'], { cache: 'hook' });
  requests = 0;

  for (const event of ['PostToolUse', 'Stop']) await forge(['hook'], { cache: 'hook', input: JSON.stringify({ hook_event_name: event, cwd: project, tool_input: { file_path: join(project, 'src/main.ts') } }) });
  assert.equal(requests, 0);

  const start = await forge(['hook'], { cache: 'hook', input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: project }) });

  assert.match(start.out, /Directives: [\s\S]*UPDATE_AVAILABLE: forge 9\.0\.0/);
  assert.equal(requests, 1);

  const outside = await forge(['hook'], { cache: 'hook-outside', input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: sandbox }) });

  assert.equal(outside.out, '', 'silent outside forge projects, update or not');
});

test('forge doctor asks now, and says when the check is off', async () => {
  served.hang = false;
  served.version = '9.0.0';

  const doctor = await forge(['doctor'], { cache: 'once' });

  assert.ok(doctor.out.includes(`9.0.0 is out (${notes('9.0.0')}), update with: ${GIT_UPDATE}`), doctor.out);

  const off = await forge(['doctor'], { cache: 'off', env: { THREE_EZ_FORGE_NO_UPDATE_CHECK: '1' } });

  assert.match(off.out, /update check off/);
  assert.equal(existsSync(join(sandbox, 'off', 'update-check.json')), false, 'nothing asked, nothing written');
});

