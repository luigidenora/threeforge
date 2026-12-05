# No-argument routing

The user typed `/forge` with nothing else: they are asking "what should I do now?". The forge context printed at session start may be stale: run `forge context --json` once if files changed since then or you need the structured signals. Lead with the **2-3 highest-value next commands**, each with the exact command and a one-line reason drawn from the signals, then the Commands table from SKILL.md. Never auto-run anything.

Reason over the directives:

- `NO_BLUEPRINT` and an empty directory → `/forge new` (with an example one-line brief for experts: `/forge new "50k trees, wide world, ground snapping, mobile"`).
- `NO_BLUEPRINT` in an existing three.js codebase (package.json lists `three`) → `/forge new` in adopt mode: capture the profile from the code, record the decisions the code already embodies, and review against them.
- `UNDECIDED` → `/forge explore <lab>` for the closest call (the decision whose recommendation hinges on a threshold the profile sits near), or `/forge decide` to confirm the rest.
- `CONFLICT` → `/forge decide` naming the conflicting pair.
- `NOT_SCAFFOLDED` with all decisions recorded → `/forge scaffold`.
- `EXISTING_CODE_UNSCAFFOLDED` → `/forge scaffold --only-new` to add the missing structure without touching their files.
- `ART_UNSET` → ask once for references or inspiration and store the answer ([new.md](new.md#4-art-direction)), before any model.
- `BAKE_PENDING` → `/forge bake` naming the stale models (it rebakes only those).
- `REVIEW_PENDING` → `/forge review` naming how many files wait.
- Scaffolded, nothing pending → `/forge audit` (measure against budgets) or `/forge judge` before a release; for guided users, `/forge teach <topic>` on the decision they changed last.

At guided level, add one sentence on what the lab is and why it helps. At expert level, the picks alone, no prose.

## Workflow questions

"How does forge work?", "what is the order?": explain the loop in five lines: profile → decisions (catalog rules, lab evidence) → scaffold → models (from a library, baked to glb, only what changed) → review/test/audit/judge, with `forge.json`, `docs/decisions/` and the baked files as the contract. Execute nothing unless asked.
