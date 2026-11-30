import { BatchedMesh, BoxGeometry, type BufferGeometry, ConeGeometry, CylinderGeometry, DodecahedronGeometry, IcosahedronGeometry, Matrix4, MeshStandardMaterial, OctahedronGeometry, Quaternion, TorusGeometry, Vector3 } from 'three';
import type { App } from '../core/app';
import type { System } from '../core/system';
import { config } from '../config';
import { createRandom } from '../world/random';

/** Different geometries sharing one material, drawn with multi-draw by a single BatchedMesh. */
export class BatchedPropsSystem implements System {
  public readonly name = 'batched-props';
  public mesh: BatchedMesh | null = null;

  public init(app: App): void {
    const { count, variety } = config.batched;
    const geometries = createGeometries(variety);
    let vertices = 0;
    let indices = 0;

    for (let i = 0, l = geometries.length; i < l; i++) {
      vertices += geometries[i].attributes['position'].count;
      indices += geometries[i].index?.count ?? 0;
    }

    const material = app.disposables.add(new MeshStandardMaterial({ color: 0xc9b38a, roughness: 0.7 }));
    const mesh = new BatchedMesh(count, vertices, indices, material);
    const ids: number[] = [];

    for (let i = 0, l = geometries.length; i < l; i++) {
      ids.push(mesh.addGeometry(geometries[i]));
      geometries[i].dispose();
    }

    placeInstances(mesh, ids, count, config.world.size * 0.9);
    mesh.computeBoundingSphere();
    app.scene.add(mesh);
    app.disposables.add(mesh);
    this.mesh = mesh;
  }
}

function createGeometries(variety: number): BufferGeometry[] {
  const factories = [
    (): BufferGeometry => new BoxGeometry(1.4, 1.4, 1.4),
    (): BufferGeometry => new ConeGeometry(0.9, 2.2, 10),
    (): BufferGeometry => new CylinderGeometry(0.6, 0.8, 1.8, 12),
    (): BufferGeometry => new TorusGeometry(0.8, 0.3, 10, 20),
    (): BufferGeometry => new IcosahedronGeometry(1, 1),
    (): BufferGeometry => new OctahedronGeometry(1.1, 0),
    (): BufferGeometry => new DodecahedronGeometry(1, 0)
  ];
  const list: BufferGeometry[] = [];

  for (let i = 0; i < variety; i++) {
    const source = factories[i % factories.length]();
    // BatchedMesh needs every geometry indexed or every one non-indexed: polyhedra are non-indexed.
    const geometry = source.index === null ? source : source.toNonIndexed();

    if (geometry !== source) source.dispose();
    geometry.computeBoundingBox();
    geometry.translate(0, -(geometry.boundingBox?.min.y ?? 0), 0);
    list.push(geometry);
  }

  return list;
}

function placeInstances(mesh: BatchedMesh, geometryIds: readonly number[], count: number, size: number): void {
  const random = createRandom(5);
  const matrix = new Matrix4();
  const position = new Vector3();
  const quaternion = new Quaternion();
  const scale = new Vector3();
  const up = new Vector3(0, 1, 0);

  for (let i = 0; i < count; i++) {
    const instance = mesh.addInstance(geometryIds[i % geometryIds.length]);

    position.set((random() - 0.5) * size, 0, (random() - 0.5) * size);
    quaternion.setFromAxisAngle(up, random() * Math.PI * 2);
    scale.setScalar(0.7 + random() * 0.8);
    mesh.setMatrixAt(instance, matrix.compose(position, quaternion, scale));
  }
}
