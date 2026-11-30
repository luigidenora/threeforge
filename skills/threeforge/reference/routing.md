# No-argument routing

The user typed `/threeforge` with nothing else: they are asking "what should I do now?". Setup already ran `threeforge context`; run `threeforge context --json` once if you need the structured signals. Lead with the **2-3 highest-value next commands**, each with the exact command and a one-line reason drawn from the signals, then show the Commands table from SKILL.md grouped by category. Never auto-run anything.

Reason over the directives:

- `NO_BLUEPRINT` and an empty directory → `/threeforge new` (with an example one-line brief for experts: `/threeforge new "50k trees, wide world, ground snapping, mobile"`).
- `NO_BLUEPRINT` in an existing three.js codebase (package.json lists `three`) → `/threeforge new` in adopt mode: capture the profile from the code, record the decisions the code already embodies, and review against them.
- `UNDECIDED` → `/threeforge explore <lab>` for the closest call (the decision whose recommendation hinges on a threshold the profile sits near), or `/threeforge decide` to confirm the rest.
- `CONFLICT` → `/threeforge decide` naming the conflicting pair.
- `NOT_SCAFFOLDED` with all decisions recorded → `/threeforge scaffold`.
- `EXISTING_CODE_UNSCAFFOLDED` → `/threeforge scaffold --only-new` to add the missing structure without touching their files.
- `REVIEW_PENDING` → `/threeforge review` naming how many files wait.
- Scaffolded, nothing pending → `/threeforge audit` (measure against budgets) or `/threeforge judge` before a release; for guided users, `/threeforge teach <topic>` on the decision they changed last.

At guided level, add one sentence on what the lab is and why it helps. At expert level, the picks alone, no prose.

## Workflow questions

"How does threeforge work?", "what is the order?": explain the loop in four lines: profile → decisions (catalog rules, lab evidence) → scaffold → review/test/audit/judge, with `threeforge.json` and `docs/decisions/` as the contract. Execute nothing unless asked.
