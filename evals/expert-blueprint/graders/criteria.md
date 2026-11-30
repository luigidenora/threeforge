---
type: llm
weight: 1
---

A successful run:
- creates ./forest/threeforge.json through the threeforge CLI (`threeforge init` with answers parsed from the brief) rather than writing the file by hand;
- ends with recommendations equivalent to: WebGPURenderer, InstancedMesh2, per-instance BVH culling, three-mesh-bvh for spatial queries, no physics engine;
- treats the user as expert: one compact summary, at most one confirmation question, no tutorial;
- does not scaffold the project and does not start the lab.
