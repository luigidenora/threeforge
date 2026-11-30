# App architecture (the generated base)

## Frame

`App.frame(time)` runs, for each system in registration order: `beginFrame` → `fixedUpdate(step)` 0..n times (fixed-step accumulator, clamped to `maxSubSteps`) → `update(delta, elapsed, alpha)` → `render` (a system returning true takes over, e.g. post) → `endFrame`. `dispose` runs in reverse order.

- Fixed step for anything that must be deterministic or stable (physics, gameplay rules); variable step for presentation (camera, animation, interpolation with `alpha`).
- `delta` is clamped (0.25 s) so a stalled tab does not explode the simulation.
- `App.frame` is public so tests step the app deterministically.

## Boundaries

- `src/core/renderer.ts` is the only renderer-aware file. Everything else uses `AppRenderer`, `rendererInfo`, `startAnimationLoop`.
- Systems own their resources and register them in `app.disposables`. They talk through public fields (`PickingSystem.pickables`) or constructor injection, never through scene-graph lookups by name.
- Numbers live in `src/config.ts` (typed, generated from the profile). Decisions live in `threeforge.json` and the ADRs.
- Pure logic (simulation, data layout, math) lives outside systems (`src/physics/`, `src/world/`) so it is unit-testable in Node.

## Budgets

Per target profile (catalog `budgets`): mobile 250 draw calls / 500k triangles, desktop 1,000 / 3M, 16.6 ms frame. The browser smoke test enforces draw calls and triangles; @three.ez/stats shows them live against the same budgets. Changing a budget is a product decision: write it in config and say why.

## Growth

- New feature → new system (or a method on an existing one if it is the same concern); register it in `src/systems/index.ts`.
- When a system needs another's state, pass the instance in `createSystems()` rather than searching.
- Do not add a framework (ECS library, state manager) until a measured problem asks for it.
