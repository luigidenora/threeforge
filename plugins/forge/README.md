# forge

`forge@three.ez`: the cross-library plugin of [three.ez AI plugins](../../README.md). A Claude Code plugin that takes a three.js / WebGPU app from "what do I want to build" to a well-structured, tested project, and keeps it honest afterwards.

- **Decide with evidence.** A short interview (or a one-line brief for experts) fills a scene profile; a decision catalog turns it into recommendations for renderer, repeated objects, culling, LOD, spatial queries, physics, assets and post-processing, each with the rule that decided it.
- **See the trade-offs.** A local lab page runs the same scene with each approach (Mesh vs InstancedMesh vs InstancedMesh2 vs BatchedMesh, no culling vs whole mesh vs per instance vs BVH, LOD on/off, Raycaster vs three-mesh-bvh vs Rapier, WebGPU vs WebGL2 with a TSL compute demo), shows live numbers and a benchmark on an identical camera path, and writes your choice, with the measurements, back to the project.
- **Generate a solid base.** Strict TypeScript, Vite, the three.ez libraries (`@three.ez/instanced-mesh`, `@three.ez/stats`, `@three.ez/simplify-geometry`), three-mesh-bvh and Rapier where chosen, an app core with ordered systems and a fixed-step loop, unit tests with independent references, a browser test that boots the real app and enforces draw-call and triangle budgets, ADRs for every decision, and an AGENTS.md for contributors and agents.
- **Keep it honest.** A detector runs after every edit (allocations in frame code, GLSL under WebGPU, InstancedMesh2 without `prepareInstancedRenderer`...), a reviewer agent checks changes against the recorded decisions, a test writer covers behavior, a performance auditor measures, and a judge scores the project before a release.
- **Fit the user.** Guided users get explanations, the lab for every close call and enforced reviews; experts get a one-line brief, one confirmation and no friction.

## Names

| Where | Name |
| --- | --- |
| npm package | ships inside `@three.ez/ai-plugins` (no package of its own) |
| Claude Code marketplace | `three.ez` |
| Claude Code plugin and skill | `forge` → install `forge@three.ez`, command `/forge`, agents `forge:forge-reviewer`, `forge:forge-test-writer`, `forge:forge-perf-auditor`, `forge:forge-judge` |
| In a project | `forge.json` (decisions, committed), `.forge/` (local state, ignored) |
| CLI | `skills/forge/scripts/forge` (npm bin: `three-ez-forge`) |

`forge` is a cross-library plugin, so its name is one that no three.ez library will ever use (see the naming standard in the [repository README](../../README.md#naming-standard)).

## Install

Try it for one session:

```sh
claude --plugin-dir /path/to/ai-plugins/plugins/forge
```

Or install it through its marketplace (a local path, or the GitHub repo):

```sh
claude plugin marketplace add /path/to/ai-plugins     # or: luigidenora/ai-plugins
claude plugin install forge@three.ez
```

Requires Node.js >= 22 and npm. The lab installs its pinned dependencies once into `~/.cache/three.ez/forge/` on first start (network needed once).

## Use

```
/forge                       context-aware menu
/forge new                   interview → blueprint → (lab) → scaffold
/forge new "open world, 50k trees, ground snapping, mobile"   expert one-liner
/forge explore culling       open the lab on a scene
/forge decide physics rapier change a decision (with a reason)
/forge add physics           add a capability to a generated project
/forge review | test | audit | judge
/forge teach culling         explanation at your level, on your code
/forge level expert          stored once per user
```

## Layout

| Path | What |
|---|---|
| `skills/forge/SKILL.md` | The skill: principles, levels, commands, routing |
| `skills/forge/catalog/decisions.json` | The single source of truth: profile fields, decisions, options, rules, pinned stack, budgets |
| `skills/forge/catalog/engine.mjs` | Rule engine shared by the CLI, the lab and the generator |
| `skills/forge/scripts/forge` | CLI: context, level, init, recommend, decide, lab, scaffold, check, hook |
| `skills/forge/lab/` | The lab (Vite app) with five scenes |
| `skills/forge/templates/` | Base project and modules (`files@<decision>=<option>` for variants) |
| `skills/forge/reference/` | Playbooks per command, the code floor, topic references |
| `agents/` | `forge-reviewer`, `forge-test-writer`, `forge-perf-auditor`, `forge-judge` |
| `hooks/hooks.json` | SessionStart context, PostToolUse detector, Stop review reminder |
| `evals/` | `claude plugin eval` cases |

## Develop

From this directory (`plugins/forge`):

```sh
node --test skills/forge/scripts/test/        # CLI, engine, detector, generator
claude plugin validate .
claude plugin eval . --runs 1                 # runs Claude on your account: costs tokens
```

The stack is pinned exactly in the catalog (three 0.186.1, because `@three.ez/instanced-mesh` 1.0.0-beta.1 requires three 0.186.x). Updating a version means updating `catalog/decisions.json` → `stack`, `lab/package.json` and its lockfile, then regenerating a project per module combination and running `npm run check` and `npm run test:browser` on each.

## License

MIT
