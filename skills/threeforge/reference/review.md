# review: code review against the decisions

Scope: the files waiting for review (`threeforge context` → `REVIEW_PENDING`, list in `.threeforge/state.json`), the paths the user named, or the git diff. Never the whole repository unless asked.

## Protocol

1. **Mechanical pass.** `threeforge check <paths>` (detector, all severities) and `npm run lint` + `npm run typecheck` if the project has them. Keep the output; do not fix yet.
2. **Reviewer.** Dispatch the `threeforge-reviewer` agent with this packet:
   - the user's request that led to the change, in one or two sentences;
   - the paths to review;
   - `threeforge.json` path, `AGENTS.md` path, `docs/decisions/` path;
   - the detector, lint and typecheck output from step 1;
   - the user level (it decides whether the reviewer adds a `teach` section);
   - the path of [floor.md](floor.md) and of the CLI, with `${CLAUDE_SKILL_DIR}` resolved: `<skill>/reference/floor.md`, `<skill>/scripts/threeforge` (the reviewer may run `threeforge check`).
3. **Act on the disposition**, reported verbatim:
   - `ship`: nothing material; report it.
   - `fix`: apply every material fix in order. A fix that would change a decision goes through [decide.md](decide.md) with the user, not into the code.
   - `rethink`: the change fights a decision or the architecture. Stop, explain in two lines, and propose the decision change or the restructure before editing.
4. **Tests.** For behavior the reviewer listed under `tests_missing`, run [test.md](test.md). Then run the project tests (`npm test`; `npm run test:browser` when the change touches rendering and a browser is available).
5. **Close.** `threeforge mark-reviewed` (or with the reviewed paths only), then report: disposition, fixes applied, tests run with results, anything left open. Guided users get the reviewer's `teach` notes, each with its lab scene or topic link; experts get none.

## Re-review

After fixes, send the reviewer the same packet plus the list of fixes applied; it scores them (resolved / partial / unresolved) and names at most three regressions. Do not loop more than twice: after the second round, report what remains open.
