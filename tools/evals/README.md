# Harness evals: is forge getting better or worse?

Two layers, so that nothing billed runs in CI and development quota is never spent on tests.

| Layer | Where | Cost | What it tells you |
| --- | --- | --- | --- |
| **CI** (`.github/workflows/ci.yml`) | GitHub Actions, on push and pull request | free (no model calls) | the code works: unit tests, the bake against the pinned Construct, the lab build, five generated projects through typecheck, lint, tests, build, browser tests, detector and `forge bake --check` |
| **AI evals** (this folder) | this machine, at night | opencode free models: nothing; Claude: subscription quota nobody was using | whether the agent does the job better with this version of the harness than with the previous one |

## The two eval series

Both run the same cases (`plugins/forge/evals/<case>/prompt.md` + `graders/*.md`) and keep separate histories, never pooled: they measure different systems.

- **opencode, free** (`run-opencode.mjs`): a free model (`config.json` → `opencode.model`) runs each case inside a bubblewrap sandbox with a fresh HOME that only sees the forge skill (your skills, agent configs, SSH/GPG keys and tokens are masked). No hooks and no plugin agents, so it measures the skill and the CLI. Deterministic graders run on the transcript and the files the run created; `llm` graders are judged by a free model. Prompts go to opencode's free model providers.
- **Claude** (`run-claude.mjs`): `claude plugin eval` in its own sandbox, on your subscription (no API key), with the model and the judge pinned in `config.json`. It measures the whole plugin: skill, hooks, agents.

## The statistic

- A run scores the weighted share of its graders that passed; a grader with `gate: true` that fails makes it 0 (the wrong move scores nothing, whatever the message says). A case is the mean of its valid runs; the overall score is the mean over cases.
- Every night compares the **candidate** (the tip of `main`) with the **reference** (the last commit evaluated in the same series), on the same CLI version and models. A change of CLI or model starts a new series.
- Only cases whose prompt and graders are byte-identical in both commits are compared (each case is hashed), so adding a case never moves the number by itself.
- Runs that errored (usage limit, cost ceiling, timeout) are dropped, never counted as failures.
- The delta B − A comes with a 95% hierarchical bootstrap interval (cases, then runs within each case). **improved** or **regressed** only when the interval excludes zero; otherwise "no detectable change", printed with the smallest change this much data could detect. With a handful of cases and 3–5 runs that floor is wide: more nights on the same pair add runs and narrow it.
- The first run of a series (and every new CLI or model) also runs the no-plugin arm: the **lift** says how much the plugin helps at all.
- `node --test tools/evals/test/` checks the statistic on synthetic data: no verdict on a null effect (false positives under 5% across 40 trials), a real ±30 pt effect detected, errored runs excluded.

## Quota: only what nobody would use

Nothing reports how much of a Claude subscription is left, so the Claude runner uses proxies, all in `config.json`:

- **night window** (`window`, default 02:00–07:00): the 5-hour usage windows that would otherwise reset unused;
- **no interactive session**: if a Claude Code or opencode session is open in a terminal, it skips;
- **budgets**: `nightlyMaxCostUsd` per night and `weeklyMaxCostUsd` over 7 days, counted from the local ledger (API-equivalent dollars as reported by `claude plugin eval`, a proxy for quota);
  a hand run with an explicit `--max-cost-usd` is the operator's budget and skips the weekly cap (its spend still counts
  for the nightly job). `--concurrency n` (1-8) runs that many sessions at once; they share one rate limit;
- **stop at the first usage-limit error**, no retry loop;
- **nothing new, nothing run**: a pair already compared within `targetMde` is not rerun.

The opencode series costs no Claude quota; it is still limited to the window.

## Commands

```sh
node tools/evals/run-opencode.mjs --candidate working --case bake-when --runs 1   # try a case on uncommitted work, free
node tools/evals/run-claude.mjs --dry-run                                         # what tonight would run
node tools/evals/run-claude.mjs --candidate HEAD --reference HEAD~3 --runs 3       # on demand (uses quota)
node tools/evals/report.mjs --runner opencode                                      # trend of a series
node tools/evals/nightly.mjs install                                              # write the systemd timer (not enabled)
systemctl --user enable --now three-ez-evals.timer                                # enable it
systemctl --user disable --now three-ez-evals.timer                               # stop it
```

History, raw results and reports live in `~/.local/share/three.ez/evals/` (never in the repository, so the nightly push never finds a dirty tree); the nightly log in `~/.local/state/three-ez-evals.log`.

## Writing cases

The rules are in [AGENTS.md](../../AGENTS.md#testing-never-judge-from-one-sampled-answer). In short:

- **Three suites** per plugin. `evals/`: cases both runners run (`claude plugin eval` reads only this folder and only `graders/`). `evals-decisions/`: decision cases, this runner only. `evals-release/`: long end-to-end demos for the release gate (`--release`, or `--case <name>`).
- **Decision cases** (`kind: decision`): `fixture/work/` is the frozen project the run starts in, `fixture/home/` the user's config (a stored level, say). The prompt asks for one move; the graders read that move (`target: first_action` or `target: tools`). They are short, so they run many times (`runs: 8`) and their score reads as a probability. A run cut off by the timeout after a prohibition gate already failed (it scaffolded instead of asking) is a valid 0, not an error. `run-claude.mjs --eval-dir evals-decisions --case <name>` runs one under Claude Code, only if its fixture is an empty project (claude plugin eval does not lay out `fixture/`). Prefer many small decision cases to a few long tasks: the variance between cases dominates.
- **Oracles over transcript regexes.** `checks/*.md` with `type: command` runs a shell script in the run's work directory after the session, in the same sandbox; `$FORGE` is the CLI of the skill under test; exit 0 passes. Check the outcome (`forge bake --check`, `npm run check`, a file with the right content), not that a word appeared.
- **Partial credit.** `type: milestones` lists one regex per line, expected in order; the score is the share of the longest in-order prefix found.
- **Test the graders.** `examples/good.json` and `examples/bad.json` (`commands`, `tools`, `files`, `message`) are synthetic runs: `npm run test:evals` requires the counted graders to pass the good one and score the bad one under 0.5. Required for decision cases; add them to any case you touch. `examples/` is not part of the case hash.
- Prefer deterministic graders; add an `llm` grader only for what a pattern or an oracle cannot check.
- State the user's level in the prompt ("I'm fluent with three.js") or freeze it in `fixture/home/`: an unanswered level question fails the run.
- A case that needs the network (fetching Construct, the bake toolchain, a model library) says so; it fails in a sandbox without network.
- Changing a case's prompt, graders, checks or fixture starts its comparison over (its hash changes): improve cases deliberately, in their own commit.

## Validity and efficiency

- **Validity gate.** A session where more than `maxInvalidShare` (config, 0.2) of the runs errored is rejected: not saved to the series, kept under `<series>/rejected/` with the reasons, exit code 2. A quota error stops the session at once (it is read from stdout too). Reports open with "Not valid evidence" when a record has too many errored runs.
- **Efficiency track.** Each opencode run records its tokens (input + output + reasoning), cache reads, steps and tool calls. Reports compare tokens and steps per run with the reference, per shared case (geometric mean). Read it with the score: cheaper and worse is no win.
- **Temperature.** `opencode.temperature` in the config writes `agent.build.temperature` into the sandbox's opencode config. Off (`null`) by default and not verified on opencode 2.x: enable it for one session and check that session is valid before relying on it.
