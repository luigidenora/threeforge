# models: make a model, bake it, load the file

**Models are files.** Anything with an identity (a tree, a car, a lamp, a building) is a model: it has a source in `models/<id>/`, a baked file in `public/models/<id>.glb`, and the app loads that file as it is. Never invent a model as code (a pile of `BoxGeometry` and `CylinderGeometry` dressed up as a tree), never compile a scene at runtime, never simplify or merge geometry at load. Code-built geometry is only for ground, sky and debug shapes.

## Where a model comes from

| Source | When | Folder |
| --- | --- | --- |
| **A model library** (`forge model search` / `fetch`) | The default when the result must look good: natural things (trees, rocks, plants), props, furniture. Poly Haven is built in (CC0 scans, no key) | `models/<id>/source.gltf` + its files + `source.json` (provenance, license) + `bake.json` |
| **Construct** (agent-authored) | Prototypes and blockouts, things made to measure, anything no library has | `models/<id>/scene.json` + `scene.materials.json` + `bake.json` |
| **Editor file** | The user has a glb/glTF from Blender, a store, a scan | `models/<id>/source.glb` (or `source.gltf` with its files) + `bake.json` |

Construct builds from a vocabulary of solids: the result is stylized (puffball crowns, lathe conifers, ellipsoid rocks), right for a prototype or a deliberate low-poly look, not for realism. One project, one look: do not mix library scans with Construct shapes in the same scene unless the user asks.

## Models from a library

With the plugin's `forge-models` MCP tools (two calls):

1. `models_search` with a few words (`category`, `use: instanced|static`, `max_triangles` optional). The first time, it asks the user in a dialog which libraries to use and logs in to those that need a key; the key never enters the conversation. The cap is what the shipped LOD0 may keep (4,000 instanced, 40,000 static); source triangle counts are indicative.
2. Pick by fit, not by rank: the right size (metres are listed), a reduction factor near 1 for instanced props, the categories.
3. `models_fetch` with the `provider:id` and `project_dir` (the project's absolute path; `as`, `use`, `max_triangles`, `resolution: 1k` for instanced props). It downloads into `models/<id>/` with every check, records provenance and license, regenerates `models/CREDITS.md`, then runs `forge bake <id>` for you into `public/models/<id>.glb`. Report the bake line (see Reporting). After a timeout, a failed bake or an edit to `bake.json`, run `forge bake <id>` yourself; do not fetch again. A CC-BY model must be credited where users can see it: tell the user.

`models_setup` only when the user wants other libraries, other licenses (CC0 only by default) or to log in again. No MCP tools (another harness): `forge model search <words>`, `forge model fetch <provider:id>`, then `forge bake <id>`; setup, login and flags in [model-sources.md](model-sources.md).

A textured model is reduced with its UV seams kept, never sloppily; if the seams stop it above the cap the bake says so: pick a lighter model or raise the cap. Textures stay JPEG/PNG (KTX2 needs KTX-Software): prefer 1k for instanced props. NoDerivatives licenses are never accepted.

## Making a Construct model

[Construct](https://github.com/rtmandreyev/construct) (Apache-2.0) turns a researched description into an exact, checked scene: named parts at their real size in metres, how each part is known (verified, traced, inferred), joints. forge pins one release (`forge construct --where` fetches it once, about 5 MB, and prints its skill folder) and runs it with `forge construct <command>`; nothing is installed system-wide and Construct itself never downloads anything.

1. `forge construct --where` and **read the `SKILL.md` it points to**, then the references it names for the job (`vocabulary.md` always, `composition.md` and `craft.md` for anything beyond a simple object). Follow its rules: research a named subject first, facts with their certainty, never invent precision, never choose colours in the scene.
2. Mode: **fast** for generic props (a crate, a lamp, a pine), **masterpiece** only when the user names a subject whose likeness matters (a specific car, a landmark) and accepts the time. Announce the mode as the Construct skill says.
3. Write `models/<id>/scene.json` (id: lowercase and dashes; it becomes `public/models/<id>.glb`). Start from `forge construct new <category> --output models/<id>/scene.json`, an archetype (`forge construct params --list`) or an example in the Construct skill folder.
4. `forge construct check models/<id>/scene.json --json` and repair until `ok` with no warnings a viewer would notice (`detached`, `thin`, `no-surface`). Keep Construct's own outputs (`build`, `review`) outside the model folder: `--out .forge/construct/<id>`.
5. Colours and finishes go in `models/<id>/scene.materials.json` (Construct's material map: `paint`, `chrome`, `wood`, `rubber`, `plastic`, `glass`, `light`, ...), never in the scene. One map per model.
6. `models/<id>/bake.json` says how the app uses it (below).

Keep everything a model needs in its folder: artwork the scene references must be inside `models/<id>/`.

## bake.json

```json
{ "use": "instanced", "lod": [0.25, 0.06], "wire": "none", "glass": "alpha" }
```

| Field | Values | Default |
| --- | --- | --- |
| `use` | `instanced`: many copies (InstancedMesh2, BatchedMesh): transforms baked into the vertices, one mesh per material · `static`: one placed object, one mesh per material · `animated`: keeps Construct's nodes, joints and `open`/`idle` animations (configurators, doors) | `static` |
| `lod` | ratios of the levels to generate, or `false` | from the `lod` decision: `instanced-lod` → instanced models, `object-lod` → static models get `[0.25, 0.06, 0.015]`; otherwise none |
| `wire` | `none`, or `seams` (Construct's design lines as thin tubes, for a finished look; costs triangles) | `none` |
| `glass` | `alpha` (blended base colour) or `transmission` (physical glass: one extra render pass in three.js) | `alpha` for instanced, `transmission` otherwise |
| `minSaving` | a level is kept only if it drops at least this share of the previous one | `0.3` |

## The bake

`forge bake [ids...]`: for each model whose inputs changed, `construct check` (a failing scene is skipped and **its previous file kept**), `construct export` with the map passed explicitly, then the bake toolchain (pinned in the forge cache, never in the project):

- strips what the use does not need: Construct's `_PHASE` build attribute, line art, animations (unless `animated`), transmission for `alpha` glass;
- one mesh per material, node transforms baked into the vertices (`instanced`, `static`);
- **LOD levels**: a source that brings its own (root nodes `LOD0`, `LOD1`, ... or `Name_LOD0`, `Name_LOD1`, ...) keeps them untouched; otherwise **`@three.ez/simplify-geometry`** generates them, once, here. Card foliage (many small transparent textured pieces: leaf quads, branch cards) is never simplified: its levels keep whole cards, thinned evenly and enlarged so a far crown keeps about half its coverage. A level that saves less than `minSaving`, or any level of a model under 300 triangles (100 for `instanced`, drawn thousands of times), is dropped;
- quantization (instanced sources keep float positions: InstancedMesh2 takes the geometry without its node) and meshopt compression;
- **images once, by content**: each image goes to `public/models/textures/<sha256 prefix>.<ext>` and the glb points at it, so every model that uses the same image shares one file (a forest kit: 41 MB of embedded copies became 13 MB). A deleted texture makes its models stale; textures no baked model uses any more are removed after a bake;
- writes `public/models/<id>.glb` with, in its scene extras, the hash of everything that made it.

The hash covers the scene, the material map, `bake.json`, every artwork file, the options derived from `forge.json`, the pinned Construct and the bake toolchain. So:

- an unchanged model is skipped in milliseconds (`up to date`);
- changing one model's material map rebakes that model only;
- `forge decide lod ...` rebakes exactly the models whose levels depend on it;
- the same inputs always give the same bytes.

`forge bake --check` writes nothing and fails while a model is stale or missing (use it in review and CI). `--force` rebakes everything.

## When to bake

- **Not at every edit.** While you iterate on a scene, run `forge construct check`; bake once the scene is clean and the work on it is done.
- **Before anything looks at the model**: before a preview, `npm run test:browser`, `/forge audit` or a review.
- **Never in `npm run dev`, `npm run build` or at runtime.** Baked files are committed with their sources, so the app builds without Python or Construct.
- The Stop hook asks once per set of stale models (`automation.bakeOnStop`: `block` by default, `remind` or `off`). `forge context` lists them (`BAKE_PENDING`), and the lab's flow bar shows the step.

## Loading in the app

`loadBakedModel(app, id)` (`src/core/models.ts`, assets module): one shared GLTFLoader (Meshopt + KTX2) per app, every geometry, material and texture registered in `app.disposables` once. Textures are shared by image URL across models (`src/core/assets.ts`): an image the bake wrote once is downloaded, decoded and uploaded to the GPU once, whichever model needs it first. It only references what the file holds:

- `model.parts`: one per material, each with one geometry per LOD level: `new InstancedMesh2(part.levels[0], part.material)`, then `addLOD(part.levels[i], part.material, distance)`;
- `model.levels`: the level groups as loaded, for `THREE.LOD` (`lod.addLevel(model.levels[i], distance)`) or a single placed object (`levels[0]`).

Distances live in `src/config.ts`; the levels themselves only change through `bake.json` and `forge bake`. The detector reports `runtime-simplify` and `runtime-model-build` when app code tries to do the bake's work.

## Reporting

After a bake, read the numbers back in one line per model from the `forge bake` output: triangles per level, draw calls (materials) per level, bytes. Mention what was dropped (a skipped level, transmission baked as alpha, textures left PNG/JPEG because KTX-Software is not installed).
