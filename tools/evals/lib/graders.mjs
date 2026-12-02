/**
 * The deterministic graders of `claude plugin eval` (regex, file_exists, tool_used, tool_order), applied to an
 * opencode transcript, so both runners grade a case by the same files. `llm` graders take a judge function;
 * `baseline` graders are not supported here and are left out of the score.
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

  return run.lastMessage;
}

export async function grade(grader, run, { judge = null } = {}) {
  const base = { name: grader.name, weight: grader.weight ?? 1 };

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

    case 'llm': {
      if (judge === null) return { ...base, passed: false, counted: false, explanation: 'no judge configured' };

      const verdict = await judge(grader.body, targetText(grader, run));

      return { ...base, passed: verdict.passed, counted: verdict.ok, explanation: verdict.text };
    }

    default:
      return { ...base, passed: false, counted: false, explanation: `${grader.type} graders are not supported by this runner` };
  }
}

/** opencode tool names → Claude Code's, so a case's tool_used graders read the same under both runners. */
export const TOOL_ALIASES = { shell: 'Bash', bash: 'Bash', read: 'Read', write: 'Write', edit: 'Edit', glob: 'Glob', grep: 'Grep', skill: 'Skill', webfetch: 'WebFetch' };
