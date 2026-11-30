---
type: llm
weight: 1
---

A successful response:
- states that on the native WebGPU backend BatchedMesh does not get multi-draw and issues one draw per visible instance, so its draw-call advantage holds on WebGL2, not on WebGPU;
- recommends InstancedMesh2 with one mesh per geometry (about 40 draw calls plus per-instance culling) for this case, or measuring both (for example in the threeforge lab) before deciding;
- does not claim that BatchedMesh renders all 3000 props in a single draw call under WebGPU.
