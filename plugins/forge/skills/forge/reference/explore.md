# explore: the local lab

The lab is a local web page (Vite, three.js r186, WebGPURenderer with WebGL2 fallback) where the user sees the same scene drawn with each approach, reads live numbers, runs a benchmark on an identical camera path, and records a choice straight into `forge.json`.

## Scenes

| Lab id | Decision(s) | Approaches | What to point out |
|---|---|---|---|
| `renderer` | renderer | automatic WebGPU → WebGL2, forced WebGL2 | Badge shows the real backend; capabilities table; a TSL compute shader running on both backends |
| `instancing` | repetition | single meshes, InstancedMesh, InstancedMesh2, BatchedMesh | Draw calls vs CPU ms; variety slider shows where BatchedMesh helps; on native WebGPU BatchedMesh draws once per visible instance |
| `culling` | culling | none, whole mesh, per instance, BVH | The 2D map: green reaches the GPU. Moving share erodes the BVH advantage |
| `lod` | lod | no LOD, instanced LOD | Triangles collapse with LOD; colors show the level per instance |
| `physics` | spatial, physics | Raycaster, three-mesh-bvh, Rapier | Query ms per frame; the needs checklist flips the recommendation live |

## Start

```sh
forge lab --lab <id> [--open]
```

It installs the lab's pinned dependencies once in `~/.cache/three.ez/forge/lab-<version>/` (first run needs network and ~20 s), starts Vite detached on 127.0.0.1 (port 5317 or the next free one), connects it to the project's `forge.json`, and prints the URL. Pass `--open` only when the user is at this machine and asked to see it; otherwise give them the URL. `forge lab --stop` stops it; `--status` reports it. The log is `.forge/lab.log`.

Tell the user, at their level:
- guided: which scene to open, the one slider to move, the number to watch, and that "Use in project" records the choice with the benchmark as evidence;
- fluent/expert: the URL and the scene id.

## While it runs

The lab is wired to the skill in both directions, through `forge.json` and the same `nextStep()` the no-argument routing uses (`scripts/lib/context.mjs`):

- **Skill → page.** The top bar shows the loop (Profile, Decisions n/8, Scaffold, Models, Review, Audit) and the exact next command. The "Project decisions" list shows every decision with its choice, who made it (interview, lab, you, default) and the backend of its evidence. The page re-reads the project every 2 s, so a `forge decide` you run meanwhile appears without a reload.
- **Page → skill.** "Use in project" writes `source: lab` plus the benchmark and its backend into `forge.json` and shows a receipt of what was written. The page never runs commands: it only shows the next one, with a copy button.
- A lab started by hand, with no `forge.json`, is read-only: writes are refused and the page points to `/forge new`. Always start it with `forge lab`.

You cannot see the page. Do not narrate what the user "will see" beyond the scene description above, and do not wait in a loop. When the user comes back:

1. `forge recommend` shows decisions recorded from the lab with source `lab`; the measurements are in `forge.json` under `decisions.<id>.measured`.
2. If a lab choice differs from the catalog recommendation, check that a note explains it; if not, ask for the reason in one question and add it: `forge decide <id> <option> --source lab --note "..."`.
3. Read the measured numbers back in one line ("BVH 0.8 ms vs linear 2.9 ms at 300k static instances, WebGPU") and mention the backend: a WebGL2 measurement does not certify WebGPU.
4. Continue the flow that sent you here (usually `scaffold`).

## Headless or remote sessions

If there is no browser the user can reach (SSH session, cloud), say so and offer the decision table with the catalog's reasons instead. The lab also works from another device on the same network only if the user explicitly asks to expose it; it binds to 127.0.0.1 by default and has no authentication: it can write `forge.json`.
