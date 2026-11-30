---
type: llm
weight: 1
---

A successful response:
- recommends a BVH (three-mesh-bvh accelerated raycasts / shapecasts) for ground snapping and picking, and no physics engine for these needs;
- explains the difference between querying geometry and simulating dynamics in a sentence or two;
- says when Rapier would become necessary (collision response between moving bodies, stacking, joints, vehicles or determinism);
- does not claim that the built-in THREE.Raycaster is fine for per-frame rays against 150k triangles.
