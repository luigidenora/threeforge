# Repeated objects: Mesh, InstancedMesh, InstancedMesh2, BatchedMesh

## The cost model

A draw call costs CPU: state validation, binding, uniform upload, and in three.js the per-object work of projecting, sorting and building render lists. Past a few thousand objects, frames are CPU-bound long before the GPU is busy. Measured in the threeforge lab (5,000 copies, WebGL2 fallback, software GPU): 4,579 draw calls and 13.3 ms CPU per frame as single meshes, 3 draw calls and 0.32 ms as InstancedMesh2.

## Options

- **Mesh per object**: simplest; fine below ~200 objects. Each object can have its own material.
- **THREE.InstancedMesh**: one draw per geometry. The whole set is one object: no per-instance culling (it is drawn whole or not at all), any matrix change sets `instanceMatrix.needsUpdate` and re-uploads the full buffer. In the lab it drew 400k triangles where InstancedMesh2 drew 366k for the same view: the difference is the off-screen instances.
- **InstancedMesh2** (`@three.ez/instanced-mesh`): one draw per geometry (per LOD level), per-instance frustum culling (linear or BVH), sorting, LOD and shadow LOD, raycasting with stable instance IDs, per-instance uniforms (`instancedUniform` in TSL), skinning and morphs, partial buffer uploads. Same API on WebGLRenderer and WebGPURenderer. Await `prepareInstancedRenderer(renderer)` before constructing one; peer `three >=0.186.0 <0.187.0` for 1.0.0-beta.1.
- **BatchedMesh**: many different geometries with one material in one object. On WebGL2 it uses multi-draw (`WEBGL_multi_draw`): a handful of draw calls for thousands of distinct objects. **On native WebGPU (r186) there is no multi-draw**, so it issues one draw per visible instance: measured 584 draws for 1,200 props in the threeforge browser test, and 45,566 draws for 50,000 props in the lab on an AMD RDNA 3 GPU (InstancedMesh2: 4). Capacity (instances, vertices, indices) is fixed at construction; all geometries must be indexed or all non-indexed.

## Choosing

| Situation | Pick |
|---|---|
| < ~200 objects | Mesh per object |
| Many copies of a few geometries | InstancedMesh2 (one mesh per geometry) |
| Many distinct geometries, few copies each, WebGLRenderer | BatchedMesh |
| Many distinct geometries, few copies each, WebGPURenderer, < ~500 objects | BatchedMesh is acceptable |
| Many distinct geometries and many objects on WebGPURenderer | InstancedMesh2 per geometry, or merge static geometry (`mergeGeometries`) where it never moves or culls |

## Pitfalls

- Storing the temporary entity passed to `addInstances`/`updateInstances` callbacks (it is reused unless `createEntityArray: true`).
- Updating every instance through `updateInstances` each frame when only a few move: write only the movers with `setMatrixAt`.
- Forgetting `computeBoundingSphere()` after bulk transform changes when whole-mesh culling is on.

## Lab

`instancing`: count, variety and moving share; compare draw calls and CPU ms, benchmark all four.
