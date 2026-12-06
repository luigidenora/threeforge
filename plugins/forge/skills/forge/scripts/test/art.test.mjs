import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { formatSearch } from '../lib/sources/registry.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs');
const sandbox = mkdtempSync(join(process.env.THREE_EZ_FORGE_TEST_TMP ?? tmpdir(), 'forge-art-test-'));
const env = { ...process.env, THREE_EZ_FORGE_CONFIG_DIR: join(sandbox, 'config'), THREE_EZ_FORGE_CACHE_DIR: join(sandbox, 'cache') };

function run(args, cwd) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, env, encoding: 'utf8' });

  return { code: result.status, out: result.stdout, err: result.stderr };
}

function project(name) {
  const dir = join(sandbox, name);

  mkdirSync(dir, { recursive: true });
  assert.equal(run(['init', '--dir', dir, '--answers', '{"copies":500,"worldScale":"room","trianglesPerObject":2000}'], dir).code, 0);

  return dir;
}

test('art direction: style, notes and reference images live in the project, committed', () => {
  const dir = project('look');
  const blueprint = () => JSON.parse(readFileSync(join(dir, 'forge.json'), 'utf8'));

  assert.match(run(['art'], dir).out, /No art direction yet/);
  assert.equal(blueprint().art, undefined, 'a project without art direction keeps forge.json as it was');

  const set = run(['art', '--style', 'lowpoly', '--notes', 'warm dusk palette, chunky shapes'], dir);

  assert.equal(set.code, 0, set.err);
  assert.match(set.out, /Art: lowpoly · 0 reference\(s\) · warm dusk palette/);

  const outside = join(sandbox, 'Mood Board.PNG');

  writeFileSync(outside, 'png');
  writeFileSync(join(sandbox, 'storyboard.pdf'), 'pdf');
  mkdirSync(join(sandbox, 'other'), { recursive: true });
  writeFileSync(join(sandbox, 'other', 'Mood Board.png'), 'another');

  const added = run(['art', 'add', outside, join(sandbox, 'storyboard.pdf'), join(sandbox, 'other', 'Mood Board.png')], dir);

  assert.equal(added.code, 0, added.err);
  assert.deepEqual(blueprint().art.references, ['art/references/mood-board.png', 'art/references/storyboard.pdf', 'art/references/mood-board-2.png'], 'safe names, never overwriting another reference');
  assert.equal(readFileSync(join(dir, 'art/references/mood-board-2.png'), 'utf8'), 'another');
  assert.equal(run(['art', 'add', outside], dir).code, 0);
  assert.equal(blueprint().art.references.length, 4, 'a second copy of a file is a new reference');
  assert.equal(blueprint().art.style, 'lowpoly', 'adding references keeps the style');

  writeFileSync(join(sandbox, 'notes.txt'), 'x');
  assert.match(run(['art', 'add', join(sandbox, 'notes.txt')], dir).err, /a reference is an image or a PDF/);
  assert.match(run(['art', '--style', 'baroque'], dir).err, /"style" must be one of lowpoly, stylized, realistic, voxel/);

  assert.match(run(['context'], dir).out, /Art: lowpoly · 4 reference\(s\) in art\/references\//, 'every session sees the look');
  assert.equal(run(['init', '--dir', dir], dir).code, 0);
  assert.equal(blueprint().art.style, 'lowpoly', 'forge init keeps the art direction');
  assert.ok(existsSync(join(dir, 'art/references/storyboard.pdf')));
});

test('art direction outside a project, and the search reminder when a project has none', () => {
  const lonely = join(sandbox, 'lonely');

  mkdirSync(lonely, { recursive: true });
  assert.match(run(['art'], lonely).err, /run forge init first/);

  const result = { query: 'pine', style: null, artMissing: true, maxTriangles: 4000, maxSource: 240000, licenses: ['CC0-1.0'], rows: [], more: 0, tooHeavy: 0, wrongLicense: 0, notes: [], searched: ['polyhaven'] };

  assert.match(formatSearch(result), /No art direction in this project yet: ask the user \(the designer or art director first\) for references, a storyboard, drawings/);
  assert.doesNotMatch(formatSearch({ ...result, artMissing: false }), /No art direction/);
});

test('inspiration (links or names) is kept without duplicates, and the art question is asked once', () => {
  const dir = project('inspired');
  const directivesOf = (d) => /^Directives: (.*)$/m.exec(run(['context'], d).out)?.[1] ?? '';
  const directives = () => directivesOf(dir);

  assert.match(directives(), /ART_UNSET/, 'a project with models and no art direction asks for it');

  const added = run(['art', '--inspiration', 'https://www.artstation.com/artwork/abc', '--inspiration', 'A Short Hike', '--inspiration', 'A Short Hike'], dir);

  assert.equal(added.code, 0, added.err);
  assert.match(added.out, /Art: no style yet · 0 reference\(s\) · 2 inspiration/);
  assert.match(added.out, /inspiration: A Short Hike/);
  assert.doesNotMatch(directives(), /ART_UNSET/, 'any answer is stored, so the question does not come back');
  run(['art', '--inspiration', 'Alto\'s Odyssey', '--style', 'stylized'], dir);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'forge.json'), 'utf8')).art.inspiration, ['https://www.artstation.com/artwork/abc', 'A Short Hike', 'Alto\'s Odyssey']);

  run(['art', '--inspiration', 'a short hike', '--inspiration', 'https://www.artstation.com/artwork/abc/'], dir);
  assert.equal(JSON.parse(readFileSync(join(dir, 'forge.json'), 'utf8')).art.inspiration.length, 3, 'case and a trailing slash make no new entry');

  // An empty answer stores nothing, so it is no answer: the question stays.
  const empty = project('empty-answer');

  for (const args of [['--notes', ''], ['--inspiration', '   '], ['--inspiration'], ['--notes'], ['--style', '']]) assert.equal(run(['art', ...args], empty).code, 0, args.join(' '));
  assert.match(directivesOf(empty), /ART_UNSET/);

  // A hand-edited, partial art in forge.json never breaks the session context.
  const partial = project('partial-art');
  const blueprint = JSON.parse(readFileSync(join(partial, 'forge.json'), 'utf8'));

  writeFileSync(join(partial, 'forge.json'), JSON.stringify({ ...blueprint, art: { style: 'voxel', references: 'moodboard.png' } }));

  const context = run(['context'], partial);

  assert.equal(context.code, 0, context.err);
  assert.match(context.out, /Art: voxel · 0 reference/);
  assert.doesNotMatch(context.out, /ART_UNSET/);

  // One missing file: nothing copied.
  const refs = project('refs-atomic');

  writeFileSync(join(refs, 'good.png'), 'png');
  assert.notEqual(run(['art', 'add', join(refs, 'good.png'), join(refs, 'missing.png')], refs).code, 0);
  assert.ok(!existsSync(join(refs, 'art', 'references', 'good.png')));

  const none = project('none-yet');

  assert.equal(run(['art', '--notes', 'no references yet'], none).code, 0);
  assert.doesNotMatch(directivesOf(none), /ART_UNSET/, '"none yet" is an answer too');

  const code = join(sandbox, 'code-only');

  mkdirSync(code, { recursive: true });
  assert.equal(run(['init', '--dir', code, '--answers', '{"copies":50,"assets":"procedural"}'], code).code, 0);
  run(['decide', 'assets', 'procedural', '--source', 'user', '--note', 'debug scene'], code);
  assert.doesNotMatch(directivesOf(code), /ART_UNSET/, 'a code-only scene has no models to direct');
});
