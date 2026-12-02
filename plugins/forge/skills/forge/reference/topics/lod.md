# Level of detail

## Why

A distant object covering a few pixels still costs all its triangles (vertex work, and on dense meshes, quad overdraw from sub-pixel triangles). LOD swaps in simplified geometry by distance or screen size.

Measured in the lab (3,000 torus knots of 8k triangles, camera flying through): 4.5M triangles without LOD, 167k with three generated levels; draw calls went from 3 to 6 (one per level).

## Generating levels: @three.ez/simplify-geometry, in the bake

Levels are generated **once, when the model is baked** (`forge bake`, [models.md](../models.md#the-bake)), and stored in the model's glb. The app never simplifies at load: that would redo the same work on every start and on every device.

- A source that brings its own levels (root nodes `LOD0`, `LOD1`, ... or `Name_LOD0`, ...) keeps them; only sources without levels are simplified.
- The bake runs `simplifyGeometryLOD(geometry, [{ ratio: 0.25 }, { ratio: 0.06 }, { ratio: 0.015 }], { attributes: { normal: 1, uv: 0.5 } })` per material after merging, so a level collapses the whole model and not part by part. Ratios come from `bake.json` (`lod`), defaulting from the `lod` decision.
- It keeps a level only if it drops at least 30% of the previous one (`minSaving`), and gives a model under 300 triangles none.
- simplify-geometry rejects geometry with groups and never mutates its source; meshoptimizer is WebAssembly (`await simplifyReady()`), which only the bake awaits.
- In the lab, levels are generated live on purpose: the lab exists to compare ratios, a project ships them baked.

## Applying them

- **InstancedMesh2**: `loadBakedModel(app, id)` gives `parts[i].levels`; `mesh.addLOD(part.levels[i], part.material, distance, hysteresis)`. Levels share the owner's instance data and culling bounds (level geometry must fit inside the base: simplified levels do, and the generated browser test checks it). `useDistanceForLOD: false` at construction switches to a screen-size metric. `addShadowLOD` for cheaper shadows.
- **THREE.LOD**: for a few hero objects: `lod.addLevel(model.levels[i], distance)`.

## Tuning

- Distances scale with the world and the camera FOV; start around 5%, 15%, 35% of the world size and look at the level colors.
- Hysteresis (0.05-0.15) prevents popping back and forth at a threshold.
- Light objects (< ~2k triangles) rarely gain: LOD adds draw calls and memory for little saving.

## Lab

`lod`: count, detail per object, level colors; compare triangles and CPU ms.
