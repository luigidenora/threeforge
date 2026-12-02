import { Box3, type BufferGeometry, Matrix4, type Mesh, Vector3 } from 'three';
import { afterEach, expect, test } from 'vitest';
import { bootstrap } from '../../src/bootstrap';
import type { App } from '../../src/core/app';
import { loadBakedModel } from '../../src/core/models';
import { config } from '../../src/config';

let app: App | null = null;

afterEach(() => {
  app?.dispose();
  app = null;
});

const IDENTITY = new Matrix4();
const models: Record<string, string | undefined> = config.models;
const ids = Object.values(models).filter((id): id is string => id !== undefined);

function bounds(geometry: BufferGeometry): Box3 {
  geometry.computeBoundingBox();

  return geometry.boundingBox ?? new Box3();
}

test('every model the app uses is baked, sized in metres, with levels inside the base level', async () => {
  const canvas = document.createElement('canvas');

  document.body.append(canvas);
  app = await bootstrap(canvas, { autoStart: false });

  for (const id of ids) {
    const model = await loadBakedModel(app, id);

    expect(model.parts.length, `${id}: no meshes`).toBeGreaterThan(0);

    for (const part of model.parts) {
      const base = bounds(part.levels[0]);
      const size = base.getSize(new Vector3());

      // Positions of an instanced source are metres; other models may be quantized (their node scales them back).
      expect(Math.max(size.x, size.y, size.z), `${id}/${part.name}: empty geometry`).toBeGreaterThan(0);
      if (id === models['field']) expect(Math.max(size.x, size.y, size.z), `${id}/${part.name}: size in metres`).toBeLessThan(1000);

      for (let level = 1; level < part.levels.length; level++) {
        const box = bounds(part.levels[level]);

        // InstancedMesh2 culls every level with the base level's bounds.
        expect(base.clone().expandByScalar(1e-3).containsBox(box), `${id}/${part.name}: LOD${level} outside LOD0`).toBe(true);
      }
    }

    if (id === models['field']) {
      // Instanced sources reach InstancedMesh2 without their node: every transform must be baked into the vertices.
      model.levels[0].updateMatrixWorld(true);
      model.levels[0].traverse((object) => {
        if ((object as Partial<Mesh>).isMesh === true) expect(object.matrixWorld.equals(IDENTITY), `${id}: ${object.name} has a node transform`).toBe(true);
      });
    }
  }
});
