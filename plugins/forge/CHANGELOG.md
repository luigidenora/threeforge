# forge changelog

Newest first. `## Unreleased` collects what changes until `npm run release -- bump <version>` turns it into that
version's section; CI publishes the section as the release notes (tools/ci/release.mjs).

## 0.1.0-alpha.4

### Fixed
- When the question dialog is missing or fails (a non-interactive run, a harness without one), forge asks the same
  questions in a plain message and waits for the answer, instead of going on with assumed answers. The rule was read
  only on `/forge new`; it is now in every session.

## 0.1.0-alpha.3

Models in your project's style: more libraries, art direction kept in the project, and a model generated from a
picture when nothing fits.

### What changed
- **More libraries, one ranked search.** 3dassets.dev (CC0, no key), 3D Valley (CC0, free key; experimental, see
  below) and Polyfork (CC BY 4.0, shown once you allow that license) join Poly Haven, Smithsonian 3D, Sketchfab and
  Poly Pizza. Results from all of them are ranked together by your words and the project's style, at most 12, each
  with its page and a preview where the library has one.
- **Art direction, asked at the start.** As soon as you describe the idea, forge asks once for reference images
  (moodboard, storyboard, drawings) or just inspiration (links, games, films you like) and a style word, the designer
  or art director first; with nothing yet it proposes a style. `forge art` keeps them in the project.
- **A model from a picture when no library fits.** `forge model generate` turns an approved picture, or a
  description, into a glb with 3D Valley. It shows the price first (from 5 credits, $0.05) and spends only with
  `--confirm`. Construct runs only when you name it; forge never installs Python and never builds models from
  primitives.
- **Experimental: 3D Valley.** Its search, download and generation follow its API documentation and are tested
  against a fake server; they have not run with a live key yet.
- **Update notice.** At most once a day forge reads the latest release; when a newer one is out, the agent tells you
  once, with the update command for your install. `forge doctor` checks now; `THREE_EZ_FORGE_NO_UPDATE_CHECK=1` turns
  it off. If you installed forge 0.1.0 before the alphas, uninstall it and install again once: semver ranks 0.1.0 above
  every 0.1.0-alpha, so it is never offered one.

### Fixed
- Generation spends at most the price you were shown: `--confirm` needs that price first, and stops if the price went
  up, another model was asked for, or the price list has no valid price. A picture that cannot be downloaded no longer
  loses the paid model; `--resume` takes only a model id.
- Search: "tree" no longer matches "street", and a query with no model says so instead of listing unrelated ones.
  Number flags (`--max-triangles`, `--limit`) are checked before anything is downloaded.
- The session start: a hand-edited `art` in forge.json, a corrupt update cache or a dead DNS server no longer break
  or hold it.

## 0.1.0-alpha.2

Second alpha of **forge**: models you can see before you pick them, a login that works in the agent's UI, and nothing to install but Node.

### What changed
- **Library models with previews.** Search results carry a preview image (Poly Haven, Sketchfab, Poly Pizza) and the page link; the agent shows 2–4 candidates with them, never names alone.
- **Only Node is needed.** Construct (model creation, Python 3.10+) is used only when you ask forge to *create* a model, and forge asks before anything is installed. New projects carry only baked glb files.
- **Log in to a library from a page.** Keys go into a one-time page on your computer (127.0.0.1, password field, valid 10 minutes), never into the conversation: Claude Code opens it from its dialog, Codex and other agents in the browser, `forge model login <library>` from a terminal (`--terminal` over SSH).
- **Fixes.** Concurrent bakes could read a half-written toolchain script; the browser test now runs WebGL2 on a software WebGPU adapter (CI); the MCP server answers with a protocol version it speaks.

## 0.1.0-alpha.1

First alpha of **forge**: decide, scaffold, review and teach three.js / WebGPU apps, with a local lab that measures the trade-offs, models baked to glb (LOD with `@three.ez/simplify-geometry`), `@three.ez/instanced-mesh`, `@three.ez/stats`, and review / test / audit / judge roles.
