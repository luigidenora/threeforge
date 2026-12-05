# construct: create a model from scratch

Read this only when the user names Construct. To create a model otherwise, generate it from a picture ([models.md](models.md#generating-a-model)). Construct is the only part of forge that needs Python 3.10+ and git; if they are missing, say so and offer the other routes instead of installing them unasked.

[Construct](https://github.com/rtmandreyev/construct) (Apache-2.0) turns a researched description into an exact, checked scene: named parts at their real size in metres, how each part is known (verified, traced, inferred), joints. forge pins one release (`forge construct --where` fetches it once, about 5 MB, and prints its skill folder) and runs it with `forge construct <command>`; nothing is installed system-wide and Construct itself never downloads anything.

1. `forge construct --where` and **read the `SKILL.md` it points to**, then the references it names for the job (`vocabulary.md` always, `composition.md` and `craft.md` for anything beyond a simple object). Follow its rules: research a named subject first, facts with their certainty, never invent precision, never choose colours in the scene.
2. Mode: **fast** for generic props (a crate, a lamp, a pine), **masterpiece** only when the user names a subject whose likeness matters (a specific car, a landmark) and accepts the time. Announce the mode as the Construct skill says.
3. Write `models/<id>/scene.json` (id: lowercase and dashes; it becomes `public/models/<id>.glb`). Start from `forge construct new <category> --output models/<id>/scene.json`, an archetype (`forge construct params --list`) or an example in the Construct skill folder.
4. `forge construct check models/<id>/scene.json --json` and repair until `ok` with no warnings a viewer would notice (`detached`, `thin`, `no-surface`). Keep Construct's own outputs (`build`, `review`) outside the model folder: `--out .forge/construct/<id>`.
5. Colours and finishes go in `models/<id>/scene.materials.json` (Construct's material map: `paint`, `chrome`, `wood`, `rubber`, `plastic`, `glass`, `light`, ...), never in the scene. One map per model.
6. `models/<id>/bake.json` says how the app uses it (below).

Keep everything a model needs in its folder: artwork the scene references must be inside `models/<id>/`.


Construct builds from a vocabulary of solids: the result is stylized (puffball crowns, lathe conifers, ellipsoid rocks), right for a prototype or a deliberate low-poly look, not for realism. One project, one look: do not mix library scans with Construct shapes unless the user asks.

Construct-only fields in `bake.json`: `"wire": "seams"` adds the design lines as thin tubes (a finished look; costs triangles), default `none`. `forge bake` runs `construct check` and `construct export` first; a failing scene is skipped and keeps its previous file. While iterating on a scene, run `forge construct check`, and bake once it is clean. Then follow [models.md](models.md#bakejson) for `bake.json`, the bake and loading.
