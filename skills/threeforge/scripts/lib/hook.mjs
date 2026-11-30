import { readFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { evaluate } from './blueprint.mjs';
import { detectSource, formatFindings, projectHasPrepare, SKIPPED_DIRS, SOURCE_EXTENSIONS } from './detect.mjs';
import { findProjectRoot } from './paths.mjs';
import { contextText } from './context.mjs';
import { markDirty, readState, writeState } from './state.mjs';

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

/** Entry point for every hook event; silent outside threeforge projects. */
export function runHook() {
  const input = readStdin();
  const event = input.hook_event_name ?? process.env.THREEFORGE_HOOK_EVENT ?? '';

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

function onSessionStart(input) {
  const root = findProjectRoot(input.cwd ?? process.cwd());

  if (root === null) return;
  process.stdout.write(`${contextText(root, { compact: true })}\n`);
}

function onPostToolUse(input) {
  const raw = input.tool_input?.file_path;

  if (typeof raw !== 'string') return;

  const file = isAbsolute(raw) ? raw : join(input.cwd ?? process.cwd(), raw);
  const root = findProjectRoot(dirname(file));

  if (root === null || !SOURCE_EXTENSIONS.includes(extname(file))) return;

  const rel = relative(root, file);
  const segments = rel.split(sep);

  if (segments[0] === '..' || isAbsolute(rel) || segments.some((s) => SKIPPED_DIRS.has(s))) return;
  markDirty(root, rel);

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
  const more = findings.length > MAX_REPORTED ? `\n(+${findings.length - MAX_REPORTED} more: run threeforge check ${rel})` : '';

  emit({
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext: `threeforge floor findings in ${rel} (fix them before moving on unless the user decided otherwise):\n${formatFindings(shown)}${more}`
    }
  });
}

function onStop(input) {
  if (input.stop_hook_active === true) return;

  const root = findProjectRoot(input.cwd ?? process.cwd());

  if (root === null) return;

  const evaluation = evaluate(root);
  const mode = evaluation?.blueprint.automation?.reviewOnStop ?? 'remind';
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
      reason: `threeforge: ${state.dirty.length} source file(s) changed since the last review (${list}). Follow /threeforge review: run the threeforge-reviewer agent on them, apply its material fixes, have threeforge-test-writer cover new behavior, run the tests, then run "threeforge mark-reviewed". If the user explicitly said to skip review this time, run "threeforge mark-reviewed" and stop.`
    });

    return;
  }

  emit({ systemMessage: `threeforge: ${state.dirty.length} file(s) changed since the last review (${list}). Run /threeforge review when you are ready.` });
}
