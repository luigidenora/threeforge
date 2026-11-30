import { BufferGeometry, Mesh } from 'three';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';

let installed = false;

/**
 * Patches three.js once: geometries gain computeBoundsTree/disposeBoundsTree and Mesh raycasts use
 * the BVH when the geometry has one (and fall back to the brute-force test when it does not).
 */
export function installBVH(): void {
  if (installed) return;
  installed = true;
  BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
  BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
  Mesh.prototype.raycast = acceleratedRaycast;
}
