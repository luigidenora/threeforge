# Level of detail

## Why

A distant object covering a few pixels still costs all its triangles (vertex work, and on dense meshes, quad overdraw from sub-pixel triangles). LOD swaps in simplified geometry by distance or screen size.

Measured in the lab (3,000 torus knots of 8k triangles, camera flying through): 4.5M triangles without LOD, 167k with three generated levels; draw calls went from 3 to 6 (one per level).

## Generating levels: @three.ez/simplify-geometry

- meshoptimizer in WebAssembly: `await simplifyReady()` once.
- `simplifyGeometryLOD(geometry, [{ ratio: 0.25 }, { ratio: 0.06 }, { ratio: 0.015 }], { attributes: { normal: 1 } })` returns `[source, level1, level2, level3]` (index 0 is the source).
- Attribute weights preserve normals/UVs; `protectSeams` with `permissive` protects UV seams.
- Input with geometry **groups is rejected** (`"geometry" must not have groups`): `clearGroups()` on single-material geometry first (three's `ConeGeometry`, `CylinderGeometry`, `BoxGeometry` have groups).
- It returns new geometries and never mutates the source.

## Applying them

- **InstancedMesh2**: `mesh.addLOD(geometry, material, distance, hysteresis)`; levels share the owner's instance data and culling bounds (level geometry must fit inside the base: simplified levels do). `useDistanceForLOD: false` at construction switches to a screen-size metric. `addShadowLOD` for cheaper shadows.
- **THREE.LOD**: for a few hero objects: `lod.addLevel(new Mesh(levelGeometry, material), distance)`.

## Tuning

- Distances scale with the world and the camera FOV; start around 5%, 15%, 35% of the world size and look at the level colors.
- Hysteresis (0.05-0.15) prevents popping back and forth at a threshold.
- Light objects (< ~2k triangles) rarely gain: LOD adds draw calls and memory for little saving.

## Lab

`lod`: count, detail per object, level colors; compare triangles and CPU ms.
