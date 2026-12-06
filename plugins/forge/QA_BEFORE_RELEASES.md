# QA before releases

The release gate for forge. Run it on the release commit, before main moves (CI tags and publishes after). It does
not prove every path; it exercises the ones that regress: what the agent is told, what the CLI and the bake produce,
and what an agent actually does with them.

Keep this file procedural: commands, pass criteria, reference bands. Write each run's results, retries and every
skipped check with its reason in `qa/<version>.md`, never here. Record the commit, the model and CLI versions, and
the machine for every AI run. A smoke test is not QA.

Public actions (tags, pushes, publishing) follow the user's rules on timing; the gate itself is local.

## 1. Deterministic gates (no model)

- `npm test` and `npm run test:evals`: all pass. They include the render budgets, the bare-skill install test, the
  agent-role sync, the MCP server and the grader examples of every case.
- `node plugins/forge/skills/forge/scripts/dev/bake-templates.mjs` then
  `git diff --exit-code -- 'plugins/forge/skills/forge/templates/**/*.glb'`: the starter models rebake to the shipped
  bytes (pinned Construct, needs Python 3.10+).
- The scaffold matrix of CI (`tools/ci/profiles.json`) is green on the release commit.
- Note the render budget headroom (SKILL.md, references, context, MCP tools) in the QA report; a budget raised since
  the last release needs its reason there.

## 2. Eval series (models, not deterministic)

Run on free opencode models, or on Claude quota nobody would use; never on development quota without asking.

- `node tools/evals/run-opencode.mjs --candidate <release commit>` against the last release: no case **regressed**
  (interval below zero) unless the release notes call out an intentional trade-off. Decision cases count most.
- The session must pass the validity gate (at most 20% errored runs). A rejected session is re-run, not explained.
- The efficiency track: tokens and steps per run against the last release. A rise above 15% with no score gain
  needs a reason in the report.
- The Claude series (`run-claude.mjs`), when quota allows: the same rules. Never compare it with the opencode one.

Reference bands, from the last valid series of each runner (update after each release, with the commit):

| Series | Overall | Decision cases | Tokens per run | Commit |
| --- | --- | --- | --- | --- |
| opencode · deepseek-v4.1-flash-free | — | — | — | first valid series pending |
| claude · sonnet 5.5 (CLI 2.1.335) | 84.2% (±8.2 pt) | 100% (1 case, 3 runs) | not stored ($0.06-0.10 per run) | `85c93b8` |

## 3. End-to-end demo (release only)

`node tools/evals/run-opencode.mjs --candidate <release commit> --case demo-forest` (or a Claude agent on night
quota, in a sandbox folder, following `evals-release/demo-forest/prompt.md`). It builds a whole project from a brief
with every forge step and every three.ez library forge integrates. Its checks are the pass criteria:

- `npm run check`, `forge bake --check` and `forge check src` pass;
- InstancedMesh2 with `addLOD` and BVH culling, `@three.ez/stats` in the app, LOD levels from simplify-geometry at
  bake time, no model built from primitives;
- library models (with `source.json`) and a Construct model (with `scene.json`), all baked;
- `npm run test:browser` passes; the report names the backend (WebGPU or the WebGL2 fallback).

Record what the agent stumbled on in forge itself: those are the release's bug list.

## 4. Manual checks

- Install the skill alone in one other harness (copy `skills/forge/` or `npx skills add`) and run `forge doctor`
  and one `/forge` turn: the skill loads, the CLI runs, no hook or MCP is needed.
- Claude Code plugin: `claude --plugin-dir plugins/forge`, open a forge project: the SessionStart context appears,
  an edit with an allocation in `update()` gets the detector finding, the `forge-models` tools list three tools.
- The models MCP dialogs, once, with a library that needs a key: the key never appears in the conversation.
- Every provider the release notes name, live: one search, one fetch and one bake each; for 3D Valley also one
  priced generation (`forge model generate`, 5 credits, `--confirm` only after the price). Not run: the report says
  which and why, and the notes do not present it as working.

## 5. Publishing

`main` is the release channel: Claude Code and the skills CLI install from it, so pushing a new version to main
publishes it; forge's update notice announces it once CI has written the GitHub release. Main moves only through
`tools/ci/release.mjs`:

1. On the release branch, write what changed under `## Unreleased` in `plugins/forge/CHANGELOG.md` (the release
   notes) and commit it, then `npm run release -- bump <version>` (it refuses a dirty tree): every version file,
   the README link and the changelog heading follow, in one commit `Release forge <version>`.
2. Run this gate on that commit; commit `qa/<version>.md`. After the release commit only the QA report, the
   changelog and the READMEs may change, or step 3 refuses.
3. Push the branch (the nightly job, or by hand off-hours), then `npm run release -- main`: it checks the gate and
   fast-forwards local main. The next push of main publishes; once the ci workflow passes on it, the release workflow
   tags `v<version>` and writes the GitHub release from the changelog section, the QA link and the install commands.

The release workflow fails, as an alarm, when main ships changes under a version already released.

Docs and tooling (the READMEs, `docs/`, `tools/`, the eval cases) reach main with no new version: from a pushed branch
that contains main, `npm run release -- main` moves it when nothing that ships changed since the last tag, and CI
tags nothing. No QA run is needed for that move.

## 6. Sign-off

Do not sign off until sections 1–3 passed, or the QA report says which item was not validated and why. Skipped
items are listed one per line with the reason.
