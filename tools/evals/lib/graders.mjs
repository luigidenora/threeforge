/**
 * The deterministic graders of `claude plugin eval` (regex, file_exists, tool_used, tool_order), applied to an
 * opencode transcript, so both runners grade a case by the same files. `llm` graders take a judge function;
 * `baseline` graders are not supported here and are left out of the score.
 *
 * Two more types live in a case's `checks/` folder, which `claude plugin eval` never reads:
 * - `command`: an oracle on the outcome. A shell script runs in the run's work directory after the session
 *   (`$FORGE` is the CLI of the skill under test); exit 0 passes. Prefer it to a regex on the transcript.
 * - `milestones`: one regex per line, expected in this order in the target; the score is the share of the
 *   longest in-order prefix found (partial credit, like a greedy-prefix length), not pass/fail.
 */
function globToRegExp(glob) {
  let re = '';

  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];

    if (c === '*' && glob[i + 1] === '*') {
      re += '.*';
      i++;
      if (glob[i + 1] === '/') i++;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }

  return new RegExp(`^${re}$`);
}

function targetText(grader, run) {
  const target = grader.target ?? grader.focus ?? 'last_message';

  if (target === 'trace') return run.trace;
  if (target === 'files') return run.files.join('\n');
  // Only the tool calls, in order (no prose): for "which command came first" questions.
  if (target === 'tools') return run.tools.map((t) => `${t.alias} ${t.input}`).join('\n');
  // The first move of a decision-point case: its first tool call, or its answer if it called none.
  if (target === 'first_action') return run.tools.length > 0 ? `${run.tools[0].alias} ${run.tools[0].input}` : run.lastMessage;

  return run.lastMessage;
}

export async function grade(grader, run, { judge = null, exec = null } = {}) {
  const base = { name: grader.name, weight: grader.weight ?? 1, ...(grader.gate === true ? { gate: true } : {}) };

  switch (grader.type) {
    case 'regex': {
      const pattern = new RegExp(grader.body, String(grader.flags ?? '').replace(/[^imsu]/g, '') + 'g');
      const count = (targetText(grader, run).match(pattern) ?? []).length;
      const match = String(grader.match ?? 'contains');
      const passed = match === 'not_contains' ? count === 0 : match.startsWith('count:') ? count === Number(match.slice(6)) : count > 0;

      return { ...base, passed, explanation: `${count} match(es) of /${grader.body}/ (${match})` };
    }

    case 'file_exists': {
      const re = globToRegExp(String(grader.path));
      const found = run.files.some((f) => re.test(f));
      const wanted = grader.exists !== false;

      return { ...base, passed: found === wanted, explanation: `${grader.path} ${found ? 'created' : 'not created'} (expected ${wanted ? 'created' : 'absent'})` };
    }

    case 'tool_used': {
      const input = grader.input_match === undefined ? null : new RegExp(grader.input_match);
      const uses = run.tools.filter((t) => (grader.tool === undefined || t.name === grader.tool || t.alias === grader.tool) && (input === null || input.test(t.input))).length;
      const min = grader.min ?? 1;
      const max = grader.max ?? Infinity;

      return { ...base, passed: uses >= min && uses <= max, explanation: `${grader.tool ?? 'any tool'} used ${uses} time(s) (want ${min}..${max})` };
    }

    case 'tool_order': {
      const index = (name) => run.tools.findIndex((t) => t.name === name || t.alias === name);
      const before = index(grader.before);
      const after = index(grader.after);

      return { ...base, passed: before >= 0 && after >= 0 && before < after, explanation: `${grader.before} at ${before}, ${grader.after} at ${after}` };
    }

    case 'command': {
      if (exec === null) return { ...base, passed: false, counted: false, explanation: 'no executor for command checks' };

      const r = await exec(grader.body, { timeoutSeconds: grader.timeout_seconds ?? 120 });

      return { ...base, passed: r.status === 0, explanation: `exit ${r.status}${r.output ? `: ${r.output.trim().slice(-200)}` : ''}` };
    }

    case 'milestones': {
      const steps = grader.body.split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));
      const text = targetText({ target: 'trace', ...grader }, run);
      let at = 0;
      let reached = 0;

      for (const step of steps) {
        const m = new RegExp(step, String(grader.flags ?? '').replace(/[^imsu]/g, '')).exec(text.slice(at));

        if (m === null) break;
        at += m.index + m[0].length;
        reached++;
      }

      const score = steps.length === 0 ? 0 : reached / steps.length;

      return { ...base, passed: score === 1, score, explanation: `${reached}/${steps.length} milestones in order` };
    }

    case 'llm': {
      if (judge === null) return { ...base, passed: false, counted: false, explanation: 'no judge configured' };

      const verdict = await judge(grader.body, targetText(grader, run));

      return { ...base, passed: verdict.passed, counted: verdict.ok, explanation: verdict.text };
    }

    default:
      return { ...base, passed: false, counted: false, explanation: `${grader.type} graders are not supported by this runner` };
  }
}

/**
 * A decision run cut off by the timeout already made its move when a prohibition gate (a `not_contains` regex, a
 * `file_exists: false`) fails on what it left: that is final, unlike a requirement not met yet. Such a run is a valid
 * 0, not an error: dropping it would hide the wrong move from the score. Returns those graders, or null when the
 * timeout stays an error.
 */
export async function decidedBeforeTimeout(theCase, run) {
  if (theCase.kind !== 'decision') return null;

  const prohibitions = theCase.graders.filter((g) => g.gate === true && ((g.type === 'regex' && g.match === 'not_contains') || (g.type === 'file_exists' && g.exists === false)));
  const graded = [];

  for (const g of prohibitions) graded.push(await grade(g, run, {}));

  return graded.some((g) => g.counted !== false && !g.passed) ? graded : null;
}

/** opencode tool names → Claude Code's, so a case's tool_used graders read the same under both runners. */
export const TOOL_ALIASES = { shell: 'Bash', bash: 'Bash', read: 'Read', write: 'Write', edit: 'Edit', glob: 'Glob', grep: 'Grep', skill: 'Skill', webfetch: 'WebFetch', task: 'Task' };

/**
 * A run's score: the weighted mean of its counted graders, a milestone counting its fraction. Null if none counted.
 * A failed `gate` grader (the wrong move, whatever was said) makes the run 0.
 */
export function scoreOf(graders) {
  const counted = graders.filter((g) => g.counted !== false);
  const total = counted.reduce((s, g) => s + g.weight, 0);

  if (total > 0 && counted.some((g) => g.gate === true && !g.passed)) return 0;

  return total > 0 ? counted.reduce((s, g) => s + g.weight * (typeof g.score === 'number' ? g.score : g.passed ? 1 : 0), 0) / total : null;
}
