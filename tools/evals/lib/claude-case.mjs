// Cases under `claude plugin eval`: it refuses keys it does not know (`kind` in prompt.md, `gate` in graders), reads a
// regex only on `last_message`, `trace` or `files`, and does not lay out `fixture/`. toClaudeSuite() writes copies it
// accepts. The gates are applied afterwards from the original cases (normalize.mjs), so dropping the key loses nothing;
// a grader it cannot read (`target: tools`, `first_action`) is dropped and logged.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CLAUDE_TARGETS = new Set(['last_message', 'trace', 'files']);

/** Only a case whose project starts empty (fixture/work holds at most a README, no fixture/home) runs the same there. */
export function emptyFixture(caseDir) {
  const work = join(caseDir, 'fixture', 'work');

  if (existsSync(join(caseDir, 'fixture', 'home'))) return false;
  if (existsSync(join(caseDir, 'fixture')) && !existsSync(work)) return false;

  return !existsSync(work) || readdirSync(work).every((f) => f === 'README.md');
}

/** Writes the Claude-compatible copy of caseDir into outDir. Returns the graders it had to drop. */
export function toClaudeCase(caseDir, outDir) {
  if (!emptyFixture(caseDir)) throw new Error(`${caseDir}: its fixture is not an empty project; claude plugin eval would start it from nothing`);

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, 'graders'), { recursive: true });
  writeFileSync(join(outDir, 'prompt.md'), readFileSync(join(caseDir, 'prompt.md'), 'utf8').replace(/^kind:.*\n/m, ''));

  const dropped = [];

  for (const file of readdirSync(join(caseDir, 'graders')).filter((f) => f.endsWith('.md')).sort()) {
    const text = readFileSync(join(caseDir, 'graders', file), 'utf8');
    const head = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
    const target = /^target:\s*(\S+)\s*$/m.exec(head)?.[1];

    if (/^type:\s*regex\s*$/m.test(head) && target !== undefined && !CLAUDE_TARGETS.has(target)) {
      dropped.push(file.replace(/\.md$/, ''));
      continue;
    }

    writeFileSync(join(outDir, 'graders', file), text.replace(/^gate:.*\n/m, ''));
  }

  return dropped;
}

/**
 * Converts the cases of one suite (`cases`: name → dir) into outDir, one folder each. A case with a project fixture is
 * skipped with its reason. Returns { converted: [names], skipped: { name: reason }, dropped: { name: [graders] } }.
 */
export function toClaudeSuite(cases, outDir) {
  const result = { converted: [], skipped: {}, dropped: {} };

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  for (const [name, caseDir] of Object.entries(cases)) {
    if (!emptyFixture(caseDir)) {
      result.skipped[name] = 'its fixture is a project claude plugin eval does not lay out';
      continue;
    }

    const dropped = toClaudeCase(caseDir, join(outDir, name));

    result.converted.push(name);
    if (dropped.length > 0) result.dropped[name] = dropped;
  }

  return result;
}
