# scaffold: generate the project

```sh
forge scaffold --dry-run     # list what would be written
forge scaffold               # empty directory (forge.json, .git, README, LICENSE allowed)
forge scaffold --only-new    # existing project: never overwrites
forge scaffold --force       # overwrite template files (only when the user asks)
```

The generator is deterministic: the same `forge.json` and plugin version produce the same files. It refuses conflicting decisions and non-empty directories before touching anything, then records every open recommendation (source `recommended`) and writes the files below. `forge.json` → `scaffold.files` keeps a hash of every generated file, so a later scaffold knows which files you edited: unedited files are updated in place (even with `--only-new`), edited hubs are proposed in `.forge/proposed/`, and files of a module you deselected are removed if unedited or listed for you to handle if edited.

| Path | What |
|---|---|
| `src/core/renderer.ts` | The only file that knows the renderer: create, animation loop, dispose, info. WebGPURenderer or WebGLRenderer variant |
| `src/core/app.ts`, `loop.ts`, `system.ts`, `dispose-bag.ts` | App with ordered systems, fixed-step loop, lifecycle |
| `src/systems/*.ts` | One system per concern: world, controls, stats, plus the modules chosen (instanced field, batched props, hero LOD, picking, physics, post) |
| `src/systems/index.ts` | Generated registry in run order |
| `src/config.ts` | Typed numbers from the profile: counts (demo sized to the budget), budgets, culling strategy, the models each system loads, LOD distances |
| `public/models/` | With model files (`assets: gltf`): the baked starter models (`public/models/starter-tree.glb` for the instanced field, `starter-hero.glb` for object LOD), fresh for the picked decisions; their sources stay in forge. Replace them with the project's own models ([models.md](models.md)) |
| `tests/unit/*`, `tests/browser/smoke.test.ts` | Unit tests with independent references; a browser test that boots the real app and enforces the budgets |
| `docs/decisions/NNNN-*.md` | One ADR per decision, with the deciding rule, the user's note and the lab evidence |
| `AGENTS.md` (+ `CLAUDE.md` → `@AGENTS.md`) | Rules for agents and contributors, decisions, module notes |
| `eslint.config.js`, `eslint.style.config.js`, `tsconfig.*` | Strict TypeScript, typescript-eslint strictTypeChecked, stylistic, hot-path syntax rules in `src/` |

All dependency versions are exact and come from `catalog.stack` (three 0.186.1 because @three.ez/instanced-mesh 1.0.0-beta.1 requires three 0.186.x).

## After generating

1. `npm install` (the assets module copies the Basis transcoder to `public/basis` on postinstall).
2. `npm run check`: typecheck, lint, unit tests, build. It must pass; if it does not, the fault is in the templates: fix the generated file, and tell the user which template needs the same fix.
3. `npm run test:browser` when `forge doctor` finds a browser (`CHROMIUM_PATH`). Report the backend line it prints: with the flags in `vitest.browser.config.ts` headless Chromium can run native WebGPU on the real GPU; without a usable adapter it runs the WebGL2 fallback.
4. `npm run dev` only if the user wants to see it now.

The demo content (cones, props, boxes, a torus knot) exists to prove each system works within budget. Say so, and point to where the user's real content plugs in: models from `/forge model` into `config.models.*` (`createGeometry()` in the instanced field only in a code-only scene).

## add

`/forge add physics` (or bvh, lod, assets, post, instancing): adding a capability is changing a decision.

1. Map the capability to the decision and option (`physics` → `physics: rapier`; `bvh`/`picking` → `spatial: bvh`; `lod` → `lod: instanced-lod` or `object-lod` by profile; `assets` → `assets: gltf`; `bloom`/`post` → `post: bloom`; `instancing` → `repetition: instanced-mesh2`).
2. Follow [decide.md](decide.md): record with a note, `scaffold --only-new`, merge the proposed hubs, `npm install`, `npm run check`.
3. Run `review` on the merged files.
