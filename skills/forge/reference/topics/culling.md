# Culling: what is not seen is not drawn

## Levels

1. **Per object (three.js default)**: each object's bounding sphere is tested against the camera frustum. Free for plain meshes. An InstancedMesh is one object: in a wide world its sphere is nearly always visible, so every instance is drawn.
2. **Per instance, linear (InstancedMesh2)**: every instance is tested each frame. O(total) CPU, zero maintenance, unaffected by movement.
3. **Per instance, BVH (InstancedMesh2 `computeBVH`)**: a hierarchy of bounding volumes; whole off-screen subtrees are rejected at once. Cost follows the visible set. Moving instances must be refitted (`autoUpdateBVH`, `margin` > 0 makes refits cheaper and queries slightly slower). The same BVH accelerates raycasts on the instances.
4. **None**: correct only when everything is always on screen.

Measured in the lab (50,000 cones, 1,600 m world, camera at walking height, WebGL2 fallback): none and whole-mesh drew 700k triangles; per-instance culling drew ~136k (9.7k instances). With the minimap tracking on, linear and BVH CPU time were close at this size; the BVH pulls ahead as the total grows and the visible share shrinks, and loses ground as the moving share grows. Measure the user's numbers rather than quoting these.

## Rules of thumb (catalog)

- Compact world, < 20k instances → none (testing costs CPU and rejects nothing).
- > 30% of instances moving every frame → linear.
- ≥ 10k mostly static instances in a wide world → BVH.
- Otherwise → linear.

## Pitfalls

- Building the BVH before the matrices are set (build after `addInstances`, rebuild after bulk edits).
- Whole-mesh culling with a stale bounding sphere: instances vanish at the screen edge. Call `computeBoundingSphere()` after large changes.
- Shadows: the shadow camera culls separately; shadow LOD (`addShadowLOD`) reduces that cost too.
- Custom rejection: `onFrustumEnter(id, camera)` returns false to skip an instance (distance fades, gameplay visibility); it runs per visible candidate, keep it cheap.

## Lab

`culling`: instances, world size, moving share; the 2D map shows drawn (green) vs culled instances and the frustum.
