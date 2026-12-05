# Agent notes

Skills, agents and tools that help AI coding agents build three.js / WebGPU apps with the three.ez libraries. One
plugin per folder under `plugins/` (today `plugins/forge/`); the eval tooling is in `tools/evals/`, the CI in
`.github/` and `tools/ci/`. Read the plugin's own README before changing it.

## Testing: never judge from one sampled answer

Models are not deterministic, so nothing here is judged from one sampled answer. Every change follows these layers,
cheapest first. A layer you skip is written down in the commit or the QA report, never left implicit.

1. **Deterministic first, no model.** Everything around the model is plain code and is tested as such: the CLI, the
   detector, the hooks, the MCP server, the catalog, the bake, the eval tooling itself. Every behaviour change ships
   with `node --test` coverage. `npm test` and `npm run test:evals` must pass; CI runs them and never calls a model.
2. **What the model sees is tested too.** `plugins/forge/skills/forge/scripts/test/render.test.mjs` holds byte
   budgets for the skill description, SKILL.md, each reference and role, the `forge context` and SessionStart hook
   output, and the MCP tool list, plus the directives and tools they must carry. Over budget fails: trim the text,
   or raise the budget on purpose and say why in the commit.
3. **The graders are tested before any model time is spent.** Every eval case can carry `examples/good.json` and
   `examples/bad.json`; `npm run test:evals` requires its graders to pass the good run and fail the bad one.
   Required for decision cases; add them to any case you touch. Every `command` check must fail on the state a
   run starts from (the fixture, or an empty folder), and pass on a solved state where one is cheap to build
   (`tools/evals/test/oracles.test.mjs`): an oracle that passes before the agent acts measures nothing.
4. **Decision points, not whole sessions.** The workhorse is the decision case (`plugins/*/evals-decisions/`): a
   frozen project state in `fixture/`, one user message, one expected move, sampled many times so its score reads
   as a probability. It is the agent equivalent of scoring a fixed continuation instead of one sampled answer.
   When you change what the skill tells the agent to do at a decision point (a directive, a routing rule, a
   reference step), add or update the decision case that pins it.
5. **Oracles on the outcome.** Whole-task cases are graded by what they leave behind (`checks/` with
   `type: command`: `forge bake --check`, `npm run check`, a file with the right content), with `milestones` for
   partial credit, not by a regex that a word appeared in the transcript.
6. **End-to-end demos only at release** (`plugins/*/evals-release/`), run by the release gate below.

How to write cases and checks: [tools/evals/README.md](tools/evals/README.md#writing-cases).

## Reading eval numbers

- **Never mix series.** A series is one runner, one harness CLI version, one model, one plugin; two records are
  compared only on cases with the same content hash. A number from another series is not a regression.
- **Paired, with an interval.** Compare candidate and reference case by case (`stats.compare`: hierarchical
  bootstrap, 95% interval, the smallest detectable change). Claim "better" or "worse" only when the interval
  excludes zero; otherwise say "no detectable change" and how big a change the data could have seen.
- **Invalid is not a score.** A session with more than 20% errored runs is rejected by the validity gate and
  reported as such. Never present a percentage from a rejected or mostly-errored session.
- **Two tracks.** Report quality (score) and cost (tokens and steps per run) together. Cheaper and worse is no win;
  a token saving is a result only when the score holds.
- **Quota.** AI evals run on free opencode models or on Claude quota nobody would use (the night window, no
  interactive session, weekly cap). Ask before any run that spends development quota. CI stays deterministic.

## Writing skill and plugin text

- One release path. No per-harness variants of the skill: the skill folder alone is a complete install (a test
  runs the CLI and the MCP server from a bare copy); hooks, sub-agents and MCP tools are optional extras, and the
  skill says what to do without them.
- The agent roles live in `skills/forge/reference/roles/`; the Claude Code `agents/` files are copies
  (`scripts/dev/sync-agents.mjs`, checked by a test).
- Keep text short: every byte of SKILL.md, of a hook message or of a tool description is paid in every session.

## Releases

Follow [plugins/forge/QA_BEFORE_RELEASES.md](plugins/forge/QA_BEFORE_RELEASES.md). `main` is the release channel (users
install from it): it moves only through `npm run release`, after the gate. Record the run (commit, model,
CLI versions, numbers, every skipped check with its reason) in `plugins/forge/qa/<version>.md`, never in the gate
file itself. A smoke test is not QA.
