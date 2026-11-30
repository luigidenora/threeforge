import { type BufferGeometry, ConeGeometry, type Material, Matrix4, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { InstancedMesh2 } from '@three.ez/instanced-mesh';
import type { App } from '../core/app';
import { ensureInstancedRenderer } from '../core/instancing';
import type { System } from '../core/system';
import { config } from '../config';
import { scatter } from '../world/scatter';

const UP = new Vector3(0, 1, 0);

/**
 * A field of instances drawn by one InstancedMesh2. The culling strategy comes from the project
 * decision (threeforge.json → src/config.ts): none, object, linear or bvh.
 */
export class InstancedFieldSystem implements System {
  public readonly name = 'instanced-field';
  public mesh: InstancedMesh2 | null = null;
  protected data: Float32Array = new Float32Array(0);
  private readonly _matrix = new Matrix4();
  private readonly _position = new Vector3();
  private readonly _quaternion = new Quaternion();
  private readonly _scale = new Vector3();
  private _movers = 0;

  public async init(app: App): Promise<void> {
    await ensureInstancedRenderer(app.renderer);

    const { count, dynamicShare } = config.instancing;
    const geometry = app.disposables.add(this.createGeometry());
    const material = app.disposables.add(new MeshStandardMaterial({ color: 0x9fb86a, roughness: 0.85 }));
    const mesh = new InstancedMesh2(geometry, material, { capacity: count });

    this.data = scatter(count, config.world.size * 0.9);
    mesh.addInstances(count, (instance, id) => {
      this.composeAt(id, 0);
      this._matrix.decompose(instance.position, instance.quaternion, instance.scale);
    });
    await this.addLevels(app, mesh, geometry, material);
    this.applyCulling(mesh);
    mesh.computeBoundingSphere();
    app.scene.add(mesh);
    app.disposables.add(mesh);
    this.mesh = mesh;
    this._movers = Math.floor(count * dynamicShare);
  }

  public update(_delta: number, elapsed: number): void {
    const mesh = this.mesh;

    if (mesh === null || this._movers === 0) return;

    for (let id = 0; id < this._movers; id++) {
      this.composeAt(id, Math.sin(elapsed * 2 + id * 0.37) * 0.5 + 0.5);
      mesh.setMatrixAt(id, this._matrix);
    }
  }

  /** Override to change what the field is made of. The geometry rests on y = 0. */
  protected createGeometry(): BufferGeometry {
    const geometry = new ConeGeometry(1.2, 4.5, 8);

    // One material: the side/cap groups serve no purpose, and simplify-geometry rejects grouped input.
    geometry.clearGroups();
    geometry.translate(0, 2.25, 0);

    return geometry;
  }

  /** LOD hook: the LOD module overrides it to add simplified levels. */
  protected async addLevels(_app: App, _mesh: InstancedMesh2, _geometry: BufferGeometry, _material: Material): Promise<void> {
    return Promise.resolve();
  }

  private applyCulling(mesh: InstancedMesh2): void {
    const strategy = config.instancing.culling;

    mesh.frustumCulled = strategy !== 'none';
    mesh.perObjectFrustumCulled = strategy === 'linear' || strategy === 'bvh';
    // The BVH is built after the matrices are set; a margin makes moving instances cheaper to refit.
    if (strategy === 'bvh') mesh.computeBVH({ margin: config.instancing.dynamicShare > 0 ? 1 : 0 });
  }

  private composeAt(id: number, lift: number): void {
    const data = this.data;

    this._position.set(data[id * 4], lift, data[id * 4 + 1]);
    this._quaternion.setFromAxisAngle(UP, data[id * 4 + 2]);
    this._scale.setScalar(data[id * 4 + 3]);
    this._matrix.compose(this._position, this._quaternion, this._scale);
  }
}
