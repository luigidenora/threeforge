# test: tests that can fail for the right reason

Dispatch the `forge-test-writer` agent (no sub-agents in this harness: follow [roles/forge-test-writer.md](roles/forge-test-writer.md) yourself) with: the behavior to cover (from the request, the reviewer's `tests_missing`, or the user's target), the source paths, `AGENTS.md`, the existing tests directory, and whether a browser is available (`forge doctor`).

What the project expects (also in the generated AGENTS.md):

- **Unit tests** (`tests/unit`, Vitest, node): pure logic. Simulation in `src/physics/`, scatter and data layout in `src/world/`, the loop, config invariants, BVH raycasts against the brute-force raycast captured before the patch.
- **Browser tests** (`tests/browser`, Vitest browser mode + Playwright Chromium): anything that needs a renderer. Boot the real app with `bootstrap(canvas, { autoStart: false })`, step `app.frame(t)` for behavior; measure budgets in the real loop (`app.start()`, then `rendererInfo()` after a few animation frames, as the smoke test does), never on hand-stepped frames, which miss a post-processing scene pass. Assert on scene state too. Report the backend the run used.
- **Independent references**: compare against a different computation (three's own raycast, `Box3.setFromObject`, `Matrix4.compose`, a second identical simulation run), never against the code under test.
- **Never mock the GPU** to certify rendering. A mocked renderer can test wiring, never pixels or budgets.
- **Awkward cases**: empty populations, removed and reused instance IDs, zero and negative scales, resize to 1×1, dispose twice, the first frame (delta 0), a frame after a long stall (delta clamp).
- **A regression test fails without the fix.** Prove it by running it against the old code or explaining which assertion would have failed.

After the agent returns, run the suites yourself and report pass/fail with the counts. A test the agent could not make pass is reported, not deleted.
