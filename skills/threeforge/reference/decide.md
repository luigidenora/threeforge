# decide: record or change a decision

```sh
threeforge catalog                       # decisions and their options
threeforge recommend [--json]            # current recommendation per decision, with the deciding rule
threeforge decide <decision> <option> --source user|interview|lab --note "reason"
threeforge accept                        # record every open recommendation as-is
```

## Rules

- A decision that differs from the recommendation always carries a note in the user's words. Ask for it in one short question if missing.
- Order matters: later decisions read earlier picks (`culling` depends on `repetition`, `lod` on `repetition`). After changing an early decision, run `threeforge recommend` and surface any later decision whose recommendation changed or that now conflicts (`CONFLICT` directive). Never leave a conflict silently: per-instance culling and instanced LOD require InstancedMesh2.
- Changing a decision in a scaffolded project is a code change too:
  1. `threeforge decide ...`
  2. `threeforge scaffold --only-new`: new module files are written, ADRs refreshed, and changed hubs (`package.json`, `src/config.ts`, `src/systems/index.ts`, `AGENTS.md`) are proposed in `.threeforge/proposed/`. Merge them by hand, keeping the user's edits.
  3. Remove code the old option needed (the old system, its dependency) when nothing else uses it.
  4. `npm install && npm run check`, then `review` on the touched files.
- Explain the consequence of a change at the user's level before applying it: what gets faster or slower, what code moves, which detector checks start or stop applying (`checks` in the catalog option).

## When the user's request contradicts a decision

Example: the blueprint says `physics: none`, and the user asks for crates that stack. Do not quietly add Rapier. Say that stacking needs a physics engine (catalog rule), propose `threeforge decide physics rapier --note "stacking crates"`, and continue once they agree. At expert level this is one sentence; at guided level add why a BVH cannot do it.
