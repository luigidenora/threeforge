# models: find a model, bake it, load the file

**Models are files.** Anything with an identity (a tree, a car, a lamp, a building) is a model: it has a source in `models/<id>/`, a baked file in `public/models/<id>.glb`, and the app loads that file as it is. Never invent a model as code (a pile of `BoxGeometry` and `CylinderGeometry` dressed up as a tree), never compile a scene at runtime, never simplify or merge geometry at load. Code-built geometry is only for ground, sky and debug shapes.

## Where a model comes from

| Source | When | Folder |
| --- | --- | --- |
| **A model library** (below) | Always first, unless the user brings a file: trees, rocks, plants, props, furniture, vehicles, characters. Seven libraries, CC0 by default | `models/<id>/source.gltf` + its files + `source.json` (provenance, license) + `bake.json` |
| **Editor file** | The user has a glb/glTF from Blender, a store, a scan | `models/<id>/source.glb` (or `source.gltf` with its files) + `bake.json` |
| **Generated** ([below](#generating-a-model)) | No library candidate fits the look, or the user asks to create one | `models/<id>/source.glb` + `source.json` (how it was made) + `bake.json` |

Everything here needs only Node. [construct.md](construct.md) (Python) only when the user names Construct; never mention it otherwise.

## Models from a library

With the plugin's `forge-models` MCP tools (two calls):

1. `models_search` with a few words and `style` from the context's Art line (`category`, `use: instanced|static`, `max_triangles` optional): every library at once, best matches first. No art direction yet: collect the user's references first ([new.md](new.md#4-art-direction)). The first time, it asks the user in a dialog which libraries to use and logs in to those that need a key; the key never enters the conversation. The cap is what the shipped LOD0 may keep (4,000 instanced, 40,000 static); source triangle counts are indicative.
2. **Show, never just list.** Propose 2-4 candidates, each with its preview image (`![name](preview)`) and its page link, plus size, triangles and license; a candidate without a preview gets its page link. Pick by fit, not by rank: the right size (metres are listed), a reduction factor near 1 for instanced props, the categories. Let the user choose when the look matters.
3. `models_fetch` with the `provider:id` and `project_dir` (the project's absolute path; `as`, `use`, `max_triangles`, `resolution: 1k` for instanced props). It downloads into `models/<id>/` with every check, records provenance and license, regenerates `models/CREDITS.md`, then runs `forge bake <id>` for you into `public/models/<id>.glb`. Report the bake line (see Reporting) with the model's preview and page link. After a timeout, a failed bake or an edit to `bake.json`, run `forge bake <id>` yourself; do not fetch again. A CC-BY model must be credited where users can see it: tell the user.

`models_setup` only when the user wants other libraries, other licenses (CC0 only by default) or to log in again. No MCP tools (another harness): `forge model search <words>`, `forge model fetch <provider:id>`, then `forge bake <id>`; setup, login and flags in [model-sources.md](model-sources.md).

A textured model is reduced with its UV seams kept, never sloppily; if the seams stop it above the cap the bake says so: pick a lighter model or raise the cap. Textures stay JPEG/PNG (KTX2 needs KTX-Software): prefer 1k for instanced props. NoDerivatives licenses are never accepted.

## Generating a model

From a picture, never from primitives. 3D Valley makes it (key: `forge model login 3dvalley`, a page with a password field).

1. **The picture first.** One object alone on a plain background, in the project's look: the user's drawing or render of it (ask), else the host's image tool if it has one (Codex `$imagegen`) prompted with the art notes and guided by `art/references/`, saved with `forge art add`. A moodboard or storyboard sets the look; it is never the input. Show the picture and get a yes. No picture possible: `--prompt "<one object, the art notes>"`, and 3D Valley paints it (kept as `concept.png`).
2. **The price.** `forge model generate --image <file> --as <id> --use instanced|static` prints what it costs (TRELLIS.2: 5 credits, $0.05; API runs always use bought credits) and spends nothing. Tell the user; only on their yes run it again with `--confirm` (capped at that price). A long job: `--resume <id>`.
3. `forge bake <id>`, then show it in the app. Not right: a better picture, not more polygons.

## bake.json

```json
{ "use": "instanced", "lod": [0.25, 0.06], "wire": "none", "glass": "alpha" }
```

| Field | Values | Default |
| --- | --- | --- |
| `use` | `instanced`: many copies (InstancedMesh2, BatchedMesh): transforms baked into the vertices, one mesh per material · `static`: one placed object, one mesh per material · `animated`: keeps the nodes, joints and animations (configurators, doors) | `static` |
| `lod` | ratios of the levels to generate, or `false` | from the `lod` decision: `instanced-lod` → instanced models, `object-lod` → static models get `[0.25, 0.06, 0.015]`; otherwise none |
| `glass` | `alpha` (blended base colour) or `transmission` (physical glass: one extra render pass in three.js) | `alpha` for instanced, `transmission` otherwise |
| `minSaving` | a level is kept only if it drops at least this share of the previous one | `0.3` |

## The bake

`forge bake [ids...]`: for each model whose inputs changed, the bake toolchain (pinned in the forge cache, never in the project); a model that fails keeps **its previous file**:

- strips what the use does not need: build attributes, line art, animations (unless `animated`), transmission for `alpha` glass;
- one mesh per material, node transforms baked into the vertices (`instanced`, `static`);
- **LOD levels**: a source that brings its own (root nodes `LOD0`, `LOD1`, ... or `Name_LOD0`, `Name_LOD1`, ...) keeps them untouched; otherwise **`@three.ez/simplify-geometry`** generates them, once, here. Card foliage (many small transparent textured pieces: leaf quads, branch cards) is never simplified: its levels keep whole cards, thinned evenly and enlarged so a far crown keeps about half its coverage. A level that saves less than `minSaving`, or any level of a model under 300 triangles (100 for `instanced`, drawn thousands of times), is dropped;
- quantization (instanced sources keep float positions: InstancedMesh2 takes the geometry without its node) and meshopt compression;
- **images once, by content**: each image goes to `public/models/textures/<sha256 prefix>.<ext>` and the glb points at it, so every model that uses the same image shares one file (a forest kit: 41 MB of embedded copies became 13 MB). A deleted texture makes its models stale; textures no baked model uses any more are removed after a bake;
- writes `public/models/<id>.glb` with, in its scene extras, the hash of everything that made it.

The hash covers the source and its files, `bake.json`, the options derived from `forge.json` and the bake toolchain. So:

- an unchanged model is skipped in milliseconds (`up to date`);
- changing one model's material map rebakes that model only;
- `forge decide lod ...` rebakes exactly the models whose levels depend on it;
- the same inputs always give the same bytes.

`forge bake --check` writes nothing and fails while a model is stale or missing (use it in review and CI). `--force` rebakes everything.

## When to bake

- **Once per model**, when its source is final (a fetch bakes by itself).
- **Before anything looks at the model**: before a preview, `npm run test:browser`, `/forge audit` or a review.
- **Never in `npm run dev`, `npm run build` or at runtime.** Baked files are committed with their sources, so the app builds without the bake toolchain.
- The Stop hook asks once per set of stale models (`automation.bakeOnStop`: `block` by default, `remind` or `off`). `forge context` lists them (`BAKE_PENDING`), and the lab's flow bar shows the step.

## Loading in the app

`loadBakedModel(app, id)` (`src/core/models.ts`, assets module): one shared GLTFLoader (Meshopt + KTX2) per app, every geometry, material and texture registered in `app.disposables` once. Textures are shared by image URL across models (`src/core/assets.ts`): an image the bake wrote once is downloaded, decoded and uploaded to the GPU once, whichever model needs it first. It only references what the file holds:

- `model.parts`: one per material, each with one geometry per LOD level: `new InstancedMesh2(part.levels[0], part.material)`, then `addLOD(part.levels[i], part.material, distance)`;
- `model.levels`: the level groups as loaded, for `THREE.LOD` (`lod.addLevel(model.levels[i], distance)`) or a single placed object (`levels[0]`).

Distances live in `src/config.ts`; the levels themselves only change through `bake.json` and `forge bake`. The detector reports `runtime-simplify` and `runtime-model-build` when app code tries to do the bake's work.

## Reporting

After a bake, read the numbers back in one line per model from the `forge bake` output: triangles per level, draw calls (materials) per level, bytes. Mention what was dropped (a skipped level, transmission baked as alpha, textures left PNG/JPEG because KTX-Software is not installed).
