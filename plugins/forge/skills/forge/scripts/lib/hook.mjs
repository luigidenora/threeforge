import { readFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { modelStatus } from './bake.mjs';
import { evaluate } from './blueprint.mjs';
import { detectSource, formatFindings, projectHasPrepare, SKIPPED_DIRS, SOURCE_EXTENSIONS } from './detect.mjs';
import { findProjectRoot } from './paths.mjs';
import { contextText } from './context.mjs';
import { markDirty, readState, writeState } from './state.mjs';
import { updateNotice } from './update.mjs';

const MAX_REPORTED = 8;

function readStdin() {
  try {
    return JSON.parse(readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
}

function emit(object) {
  process.stdout.write(`${JSON.stringify(object)}\n`);
}

/** Entry point for every hook event; silent outside forge projects. */
export async function runHook() {
  const input = readStdin();
  const event = input.hook_event_name ?? process.env.THREE_EZ_FORGE_HOOK_EVENT ?? '';

  switch (event) {
    case 'SessionStart':
      return onSessionStart(input);
    case 'PostToolUse':
      return onPostToolUse(input);
    case 'Stop':
      return onStop(input);
    default:
      return undefined;
  }
}

async function onSessionStart(input) {
  const root = findProjectRoot(input.cwd ?? process.cwd());

  if (root === null) return;
  process.stdout.write(`${contextText(root, { compact: true })}\n`);

  const notice = await updateNotice();

  if (notice !== null) process.stdout.write(`${notice}\n`);
}

/**
 * Records an edited source file as waiting for review; returns { root, rel }, or null when it is not a project source.
 * The PostToolUse hook calls it, and so does `forge check <file>` on harnesses without hooks.
 */
export function trackEdit(file) {
  const root = findProjectRoot(dirname(file));

  if (root === null || !SOURCE_EXTENSIONS.includes(extname(file))) return null;

  const rel = relative(root, file);
  const segments = rel.split(sep);

  if (segments[0] === '..' || isAbsolute(rel) || segments.some((s) => SKIPPED_DIRS.has(s))) return null;
  markDirty(root, rel);

  return { root, rel };
}

function onPostToolUse(input) {
  const raw = input.tool_input?.file_path;

  if (typeof raw !== 'string') return;

  const file = isAbsolute(raw) ? raw : join(input.cwd ?? process.cwd(), raw);
  const tracked = trackEdit(file);

  if (tracked === null) return;

  const { root, rel } = tracked;

  const evaluation = evaluate(root);

  if (evaluation?.blueprint.automation?.detectOnEdit === false) return;

  let source;

  try {
    source = readFileSync(file, 'utf8');
  } catch {
    return;
  }

  const needsPrepareScan = source.includes('InstancedMesh2');
  const findings = detectSource(source, rel, {
    renderer: evaluation?.picks.renderer ?? null,
    projectHasPrepare: needsPrepareScan ? projectHasPrepare(root) : true
  }).filter((f) => f.severity !== 'info');

  if (findings.length === 0) return;

  const shown = findings.slice(0, MAX_REPORTED);
  const more = findings.length > MAX_REPORTED ? `\n(+${findings.length - MAX_REPORTED} more: run forge check ${rel})` : '';

  emit({
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext: `forge floor findings in ${rel} (fix them before moving on unless the user decided otherwise):\n${formatFindings(shown)}${more}`
    }
  });
}

function onStop(input) {
  if (input.stop_hook_active === true) return;

  const root = findProjectRoot(input.cwd ?? process.cwd());

  if (root === null) return;

  const evaluation = evaluate(root);

  if (evaluation === null) return;
  if (onStopBake(root, evaluation)) return;

  const mode = evaluation.blueprint.automation?.reviewOnStop ?? 'remind';
  /** Up to this many files a review needs no sub-agent (reference/review.md). */
  const SMALL_REVIEW = 3;
  const state = readState(root);

  if (mode === 'off' || state.dirty.length === 0) return;

  const key = state.dirty.slice().sort().join('|');

  if (state.remindedFor === key) return;
  state.remindedFor = key;
  writeState(root, state);

  const list = state.dirty.slice(0, 6).join(', ') + (state.dirty.length > 6 ? `, +${state.dirty.length - 6}` : '');

  if (mode === 'block') {
    emit({
      decision: 'block',
      reason: `forge: ${state.dirty.length} source file(s) changed since the last review (${list}). ${state.dirty.length <= SMALL_REVIEW
        ? 'A small change: run "forge check" on them, review them yourself against floor.md and the decisions, fix what is material, run the tests'
        : 'Follow /forge review (the forge-reviewer agent, its material fixes, the tests)'}, then run "forge mark-reviewed". If the user explicitly said to skip review this time, run "forge mark-reviewed" and stop.`
    });

    return;
  }

  emit({ systemMessage: `forge: ${state.dirty.length} file(s) changed since the last review (${list}). Run /forge review when you are ready.` });
}

/**
 * Models changed since their last bake: ask once per set of stale models, at the end of a turn, so the scene is
 * baked when the work on it is done rather than at every edit. Only hashes are compared here: no Construct, no Python.
 */
function onStopBake(root, evaluation) {
  const mode = evaluation.blueprint.automation?.bakeOnStop ?? 'block';

  if (mode === 'off') return false;

  let stale;

  try {
    stale = modelStatus(root, evaluation.picks).filter((m) => m.state !== 'fresh');
  } catch {
    return false;
  }

  if (stale.length === 0) return false;

  const state = readState(root);
  const key = stale.map((m) => `${m.id}:${m.state}`).sort().join('|');

  if (state.bakeRemindedFor === key) return false;
  state.bakeRemindedFor = key;
  writeState(root, state);

  const list = stale.map((m) => m.id).join(', ');

  if (mode === 'block') {
    emit({
      decision: 'block',
      reason: `forge: ${stale.length} model(s) changed since their last bake or were never baked (${list}). If you are done editing them, run "forge bake" now: it rebakes only these into public/models/. If a model fails, fix its source or tell the user what is open. If you are still in the middle of authoring, say so and stop.`
    });

    return true;
  }

  emit({ systemMessage: `forge: model(s) to bake: ${list}. Run forge bake when they are ready.` });

  return true;
}
