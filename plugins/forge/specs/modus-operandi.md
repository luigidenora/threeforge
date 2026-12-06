# forge: modus operandi (POC / Production, roles, forge/ folder, code rules)

Source: "3 Heads Forge — Analisi del modus operandi" (4 Dec 2026). The pasted text stops at "Anatomia di un file
feature"; the rest is still to come.

## Decisions taken (4 Dec 2026)

- **JSON, current files.** No YAML: the CLI is Node-only with no dependencies. `forge.json` gets `mode`
  (`poc` | `production`), `projectId` (UUID, committed) and project `roles`; the user profile stays
  `~/.config/three.ez/forge/profile.json` (mode 600, no secrets) and gets `projects: { <projectId>: { name, role } }`.
- **Roles replace levels.** One question per user and project: junior (was guided), senior (was expert; fluent maps
  here), owner / project manager, artist. Projects may declare extra roles. The role changes how forge explains,
  never the code rules or the benchmark truth.
- **three.js projects only.** The rules apply to the apps forge creates or follows; examples are 3D (RenderPass, LOD,
  assets), not generic business apps.
- **Same in every harness** (Claude Code, Codex, Copilot, OpenCode): it lives in the skill and the CLI, hooks optional.

## Art direction (every mode, decided 5 Dec 2026)

forge asks for the look before any model, the designer or art director first: reference images, moodboard,
storyboard, drawings or concept art, a style word (lowpoly, stylized, realistic, voxel) and notes (palette, mood).
They are project data, committed: `forge.json` `art` and `art/references/` (`forge art`). Model search filters and
ranks by the style; generation starts from the references. In production the artist role reviews models against them.

## Models: library first, then generation, never primitives (decided 5 Dec 2026)

1. Libraries, ranked together by the query and the project style, each candidate shown with its link and preview.
2. Nothing fits: generate. First an image (the user's reference or drawing, the host's image tool such as Codex
   `$imagegen`, or a provider's text-to-image), shown and approved; then image-to-3D through a provider (default
   3D Valley: one key for library and generation; API runs use bought credits, from 5 per model), with the cost asked
   before any spend;
   the result is baked like any source.glb. No Python.
3. Construct only when the user names it. Never a model assembled from primitives.

## Precedence

1. local override `forge/.local/` (gitignored), 2. the user's role/preferences for this projectId, 3. profile
defaults, 4. project defaults in `forge.json`. Unknown project in the profile: onboarding, then the entry is added.

## Phases

1. **Mode POC / Production.** `forge init` asks POC or production (no answer possible: POC, said once) and writes
   `mode` + `projectId` into forge.json. POC: no spec, no benchmark, no onboarding, short technical answers, minimal
   structure. `forge promote`: sets production, creates `forge/`, proposes keep / refactor / rewrite for the POC code,
   turns findings and measurements into the first specs and benchmark entries. No way back (experiments on a branch).
   Files: `scripts/lib/blueprint.mjs` (initBlueprint), `scripts/lib/context.mjs` (directives), `scripts/cli.mjs`,
   `reference/new.md`, SKILL.md; decision case in `evals-decisions/` for "init asks the mode".
2. **Roles and profile.** `scripts/lib/profile.mjs` (`LEVELS` → `ROLES`, per-project roles, migration
   guided→junior, fluent/expert→senior), `context.mjs` (`LEVEL_UNSET` → `ROLE_UNSET`, production only),
   `blueprint.mjs` (review on Stop blocks for junior, as for guided today), `forge level` → `forge role`, export /
   import of the profile, SKILL.md lines on level; one role table in a reference (junior tutor, senior diff-first,
   owner from INDEX.md without code, artist: textures, models, shaders, draw calls / triangles / texture budgets).
3. **forge/ folder (production).** `forge/project/` (architecture, conventions, glossary), `forge/features/<area>/
   <feature>.md` (frontmatter for tools with `code:` paths, body for people) with `<feature>.bench/` (run.ts,
   results/), generated `forge/INDEX.md`. The benchmark is the source of truth: a decision born from a measurement
   is not overwritten without new numbers that beat it (also fixes the culling lab overwriting the repetition
   decision). Map today's `docs/decisions` and lab results into it.
4. **Code rules (production).** OOP TypeScript: one responsibility per unit, ≤ 20–30 lines, ≤ 3 params, constructor
   injection behind interfaces, `readonly` / `private`, open-closed, inheritance only for real "is a" with Liskov,
   ≤ 2–3 levels, abstract base + template method, explicit `override`; tsconfig `strict`, `noImplicitOverride`,
   `noUncheckedIndexedAccess`; no `any`; typed errors from a project base; ESLint thresholds (max-lines-per-function,
   max-params, complexity, no-explicit-any) in the production template; one file per public class, folders by
   feature mirroring `forge/features/`; unit tests per class, contract tests per hierarchy; the pre-delivery
   checklist in `reference/review.md` and the reviewer role. POC: clear names and small functions only.

Every phase follows AGENTS.md: deterministic tests first, render budgets for any text the model sees, a decision case
for each changed decision point.
