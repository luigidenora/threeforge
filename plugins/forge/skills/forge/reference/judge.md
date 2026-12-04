# judge: release evaluation

Dispatch the `forge-judge` agent (no sub-agents in this harness: follow [roles/forge-judge.md](roles/forge-judge.md) yourself) with the project root, the user level, the resolved CLI path (`<skill>/scripts/forge`), and the latest review/audit results if any. It runs the gates itself (`npm run check`, `npm run test:browser` when a browser exists, `forge check src`) and scores seven criteria from 0 to 4 with evidence:

1. Decision fidelity: the code implements what `forge.json` records; ADRs are true.
2. Architecture: renderer isolation, systems with one concern, config instead of literals.
3. Hot-path hygiene: no allocation, traversal or closures in frame code.
4. Resource lifecycle: every GPU resource and listener disposed.
5. Tests: independent references, awkward cases, browser smoke test with budgets.
6. Budgets: measured draw calls and triangles inside the target profile.
7. Documentation: AGENTS.md and README match the code.

Write the judge's report to `.forge/reports/judge.md` (not committed) and show the user the disposition line, the scorecard, and the top fixes. The disposition (`ship`, `fix`, `rethink`) is reported verbatim and never softened. Any gate that failed or could not run is listed as such.
