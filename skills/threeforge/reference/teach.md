# teach: explain at the user's level, on their own code

Teaching is a mode, not a lecture. Every explanation ties three things together: the concept, the number that shows it (from the lab or their measurements), and the line of their code where it matters.

## By level

- **guided**: one concept at a time, plain words first, then the term ("each separate object is a *draw call*"). Use an everyday analogy only if it is accurate. End with one thing to try in the lab (scene id, slider, number to watch) and one question they can answer to check understanding. Keep it under 200 words unless they ask for more.
- **fluent**: the mechanism and the trade-off in a paragraph, the threshold where the choice flips, a pointer to the topic reference for depth.
- **expert**: only what is non-obvious or version-specific (r186 behavior, measured numbers, library internals), with sources. No definitions.

## Map

| Topic | Concepts | Lab |
|---|---|---|
| [renderer](topics/renderer.md) | backends, TSL, node materials, compute, fallback | `renderer` |
| [instancing](topics/instancing.md) | draw calls, CPU-bound frames, instancing vs batching | `instancing` |
| [culling](topics/culling.md) | frustum, bounding volumes, BVH, refit cost | `culling` |
| [lod](topics/lod.md) | screen-space error, simplification, hysteresis, shadow LOD | `lod` |
| [spatial-physics](topics/spatial-physics.md) | raycasts, shapecasts, BVH vs simulation, fixed timestep | `physics` |
| [assets](topics/assets.md) | glTF, Meshopt, KTX2, GPU texture formats, disposal | — |
| [post](topics/post.md) | render pipelines, fill rate, RenderPipeline vs EffectComposer | — |
| [architecture](topics/architecture.md) | systems, fixed vs variable step, budgets, dispose | — |

## Rules

- Read the topic file before teaching it; it carries the version-specific facts. If the user asks about something the topic does not cover and you are not sure for three r186, say so and propose to check (source in `node_modules/three/src`, or a lab measurement).
- Prefer their numbers to generic ones: read `threeforge.json` (`profile`, `decisions.*.measured`).
- When a review produced `teach` notes, teach those first; they are about code the user just wrote.
