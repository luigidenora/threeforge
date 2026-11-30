# Spatial queries (BVH) or a physics engine

## The distinction

- A **query** answers a question about geometry: what does this ray hit, how high is the ground here, does this capsule overlap the level. Nothing moves because of it.
- A **simulation** integrates motion under forces and resolves contacts between bodies: falling, bouncing, pushing, stacking, joints, vehicles.

Most apps that "need physics" need queries: picking, ground snapping, a character walking on static geometry (shapecast + slide). Those are three-mesh-bvh jobs. Contacts between moving bodies, stacking, joints, vehicles, ragdolls or deterministic replays are a physics engine's job.

## three-mesh-bvh (0.10)

- `BufferGeometry.prototype.computeBoundsTree = computeBoundsTree`, `Mesh.prototype.raycast = acceleratedRaycast` (falls back to brute force when a geometry has no tree). In the project: `installBVH()`.
- `geometry.computeBoundsTree()` on static query meshes; `raycaster.firstHitOnly = true` when only the nearest hit matters.
- `geometry.boundsTree.shapecast(...)` for capsule/sphere character collision; `bvhcast` between meshes.
- Measured in the lab on a 131,072-triangle terrain (WebGL2 fallback machine, CPU-side): 300 downward rays per frame cost 1.1 ms with the BVH; the brute-force Raycaster cost ~4.6 ms per ray (projected 1.38 s for 300).
- InstancedMesh2 has its own BVH for instance-level raycasts (`computeBVH`); it overrides `raycast`, so three-mesh-bvh's patch does not affect it.

## Rapier (@dimforge/rapier3d-compat 0.21)

- WASM inlined as base64: `await RAPIER.init()` (no arguments) before use.
- `world.timestep = 1 / 60`; step only from a fixed-step loop (accumulator, clamp substeps); copy body transforms to meshes after stepping.
- Static level geometry: `ColliderDesc.trimesh(vertices, indices)` or `heightfield`; dynamic bodies use primitives (ball, cuboid, capsule, convex hull).
- Character controller: Rapier's `KinematicCharacterController`, or a BVH shapecast controller if nothing else needs simulation.
- `world.free()` on dispose.
- Determinism: same inputs, same step sequence, same platform → same results (the generated project tests this).

## Choosing (catalog)

| Needs | Pick |
|---|---|
| none | no queries, no physics |
| occasional picking on light geometry | THREE.Raycaster |
| ground snapping, character, rays on heavy meshes | three-mesh-bvh |
| stacking, joints, vehicles, collision response, determinism | Rapier (often together with a BVH for picking) |

## Lab

`physics`: agents on a heavy terrain; Raycaster vs three-mesh-bvh vs Rapier, with the needs checklist that recomputes both decisions live.
