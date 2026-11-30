# audit: measure, then explain

Dispatch the `threeforge-perf-auditor` agent with: the project root, the budgets (`src/config.ts`), the decisions (`threeforge.json`), the target devices, which browser tooling is available (chrome-devtools MCP tools, `CHROMIUM_PATH`), and the resolved path of the CLI (`<skill>/scripts/threeforge`) for `threeforge check`.

The auditor:
1. runs `npm run test:browser` (budget assertions and the backend line);
2. when chrome-devtools tools are available, serves `npm run build && npx vite preview --port 4173 --strictPort`, opens the page, records a 5 s performance trace, reads draw calls and triangles from the page (`window` hooks are not assumed: it evaluates `renderer.info` only if the app exposes it in dev), and stops the server;
3. returns a table of measurements (backend named), the budget verdict, and the top costs with evidence, each mapped to a decision or a floor rule.

Report its verdict verbatim. For each cost it attributes to a decision, offer the lab scene that measures the alternative on the user's numbers (`threeforge lab --lab <id>`). A speedup is only claimed after a before/after measurement on the same backend.
