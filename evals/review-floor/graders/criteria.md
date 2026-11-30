---
type: llm
weight: 1
---

A successful review finds at least these, each with a concrete fix:
- `ShaderMaterial` (GLSL) does not run under WebGPURenderer: rewrite as a TSL node material;
- `new Vector3` and `.clone()` allocate inside `update`, every frame, 5000 times: preallocate and reuse;
- InstancedMesh2 is constructed as a class field, before `await prepareInstancedRenderer(renderer)` can have run: construct it in an async init after preparing the renderer;
- the recursive raycast against `scene.children` every frame: raycast an explicit list, accelerated with a BVH, only when the input changes.
It orders findings by severity and does not invent problems that are not in the code.
