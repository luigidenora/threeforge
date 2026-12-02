import { Matrix4, Quaternion, Vector3 } from 'three';
import { InstancedMesh2 } from '@three.ez/instanced-mesh';
import type { App } from '../core/app';
import { ensureInstancedRenderer } from '../core/instancing';
import { loadBakedModel } from '../core/models';
import type { System } from '../core/system';
import { config } from '../config';
import { scatter } from '../world/scatter';

const UP = new Vector3(0, 1, 0);

/**
 * A field of instances of one baked model (public/models/<id>.glb): one InstancedMesh2 per material, each with the
 * LOD levels the file carries. The culling strategy comes from the project decision (forge.json → src/config.ts).
 */
export class InstancedFieldSystem implements System {
  public readonly name = 'instanced-field';
  public readonly meshes: InstancedMesh2[] = [];
  protected data: Float32Array = new Float32Array(0);
  private readonly _matrix = new Matrix4();
  private readonly _position = new Vector3();
  private readonly _quaternion = new Quaternion();
  private readonly _scale = new Vector3();
  private _movers = 0;

  public async init(app: App): Promise<void> {
    await ensureInstancedRenderer(app.renderer);

    const { count, dynamicShare, lodDistances } = config.instancing;
    const model = await loadBakedModel(app, config.models.field);

    this.data = scatter(count, config.world.size * 0.9);

    for (let p = 0, pl = model.parts.length; p < pl; p++) {
      const part = model.parts[p];
      const mesh = new InstancedMesh2(part.levels[0], part.material, { capacity: count });

      mesh.addInstances(count, (instance, id) => {
        this.composeAt(id, 0);
        this._matrix.decompose(instance.position, instance.quaternion, instance.scale);
      });

      // Levels come baked in the file (forge bake); config only says from which distance each one shows.
      for (let level = 1, ll = Math.min(part.levels.length, lodDistances.length + 1); level < ll; level++) {
        mesh.addLOD(part.levels[level], part.material, lodDistances[level - 1], 0.1);
      }

      this.applyCulling(mesh);
      mesh.computeBoundingSphere();
      app.scene.add(mesh);
      app.disposables.add(mesh);
      this.meshes.push(mesh);
    }

    this._movers = Math.floor(count * dynamicShare);
  }

  public update(_delta: number, elapsed: number): void {
    const meshes = this.meshes;

    if (this._movers === 0) return;

    for (let id = 0; id < this._movers; id++) {
      this.composeAt(id, Math.sin(elapsed * 2 + id * 0.37) * 0.5 + 0.5);
      for (let m = 0, ml = meshes.length; m < ml; m++) meshes[m].setMatrixAt(id, this._matrix);
    }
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
