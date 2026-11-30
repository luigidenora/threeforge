import { type Intersection, Mesh, MeshBasicMaterial, Raycaster, SphereGeometry, TorusKnotGeometry, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { installBVH } from '../../src/core/bvh';
import { createRandom } from '../../src/world/random';

// Independent reference: the brute-force raycast three.js ships, captured before the BVH patch.
const bruteForce = Mesh.prototype.raycast;

installBVH();

function nearest(hits: readonly Intersection[]): number {
  let best = Infinity;

  for (const hit of hits) best = Math.min(best, hit.distance);

  return best;
}

describe('three-mesh-bvh raycast', () => {
  const geometry = new TorusKnotGeometry(4, 1.2, 300, 40);
  const mesh = new Mesh(geometry, new MeshBasicMaterial());

  mesh.position.set(1, 2, -3);
  mesh.rotation.set(0.3, 0.7, 0.1);
  mesh.updateMatrixWorld(true);
  geometry.computeBoundsTree();

  test('finds the same nearest hit as the brute-force raycast', () => {
    const random = createRandom(7);
    const raycaster = new Raycaster();
    const origin = new Vector3();
    const target = new Vector3();
    let compared = 0;

    raycaster.firstHitOnly = true;

    for (let i = 0; i < 300; i++) {
      origin.set((random() - 0.5) * 40, (random() - 0.5) * 40, (random() - 0.5) * 40);
      target.set((random() - 0.5) * 6 + 1, (random() - 0.5) * 6 + 2, (random() - 0.5) * 6 - 3);
      raycaster.set(origin, target.sub(origin).normalize());

      const fast: Intersection[] = [];
      const slow: Intersection[] = [];

      mesh.raycast(raycaster, fast);
      bruteForce.call(mesh, raycaster, slow);

      expect(fast.length > 0).toBe(slow.length > 0);
      if (slow.length === 0) continue;
      expect(nearest(fast)).toBeCloseTo(nearest(slow), 4);
      compared++;
    }

    expect(compared).toBeGreaterThan(50);
  });

  test('falls back to brute force for geometries without a bounds tree', () => {
    const plain = new Mesh(new SphereGeometry(2, 32, 16), new MeshBasicMaterial());
    const raycaster = new Raycaster(new Vector3(0, 0, 20), new Vector3(0, 0, -1));
    const hits: Intersection[] = [];

    plain.updateMatrixWorld(true);
    plain.raycast(raycaster, hits);

    expect(plain.geometry.boundsTree).toBeUndefined();
    expect(hits.length).toBeGreaterThan(0);
    expect(nearest(hits)).toBeCloseTo(18, 1);
  });
});
