# review: code review against the decisions

Scope: the files waiting for review (`forge context` → `REVIEW_PENDING`, list in `.forge/state.json`), the paths the user named, or the git diff. Never the whole repository unless asked.

## Protocol

0. **Size.** A small change (3 files or fewer, detector clean after step 1, no decision touched) needs no sub-agent: review it yourself against [floor.md](floor.md), `forge.json` and AGENTS.md, apply what is material, run the tests, then step 5. Use the `forge-reviewer` agent for anything larger, or when the user asks for it.
1. **Mechanical pass.** `forge check <paths>` (detector, all severities) and `npm run lint` + `npm run typecheck` if the project has them. Keep the output; do not fix yet.
2. **Reviewer.** Dispatch the `forge-reviewer` agent with this packet (no sub-agents in this harness: follow [roles/forge-reviewer.md](roles/forge-reviewer.md) yourself with it):
   - the user's request that led to the change, in one or two sentences;
   - the paths to review;
   - `forge.json` path, `AGENTS.md` path, `docs/decisions/` path;
   - the detector, lint and typecheck output from step 1;
   - the user level (it decides whether the reviewer adds a `teach` section);
   - the path of [floor.md](floor.md) and of the CLI, with `${CLAUDE_SKILL_DIR}` resolved: `<skill>/reference/floor.md`, `<skill>/scripts/forge` (the reviewer may run `forge check`).
3. **Act on the disposition**, reported verbatim:
   - `ship`: nothing material; report it.
   - `fix`: apply every material fix in order. A fix that would change a decision goes through [decide.md](decide.md) with the user, not into the code.
   - `rethink`: the change fights a decision or the architecture. Stop, explain in two lines, and propose the decision change or the restructure before editing.
4. **Tests.** Only for behavior the reviewer listed under `tests_missing`, run [test.md](test.md). Then run the project tests (`npm test`; `npm run test:browser` when the change touches rendering and a browser is available).
5. **Close.** `forge mark-reviewed` (or with the reviewed paths only), then report: disposition, fixes applied, tests run with results, anything left open. Guided users get the reviewer's `teach` notes, each with its lab scene or topic link; experts get none.

## Re-review

Only when the fixes were substantial: send the reviewer the same packet plus the list of fixes applied; it scores them (resolved / partial / unresolved) and names at most three regressions. One round at most; a few small fixes you check yourself. Then report what remains open.
