import { BoxGeometry, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import type { App } from '../core/app';
import type { System } from '../core/system';
import { config } from '../config';
import { type BodyTransform, initPhysics, Simulation } from '../physics/simulation';
import { createRandom } from '../world/random';

const HALF = 0.5;

/** Steps Rapier in fixedUpdate and copies body transforms to an InstancedMesh in update. */
export class PhysicsSystem implements System {
  public readonly name = 'physics';
  public simulation: Simulation | null = null;
  private _mesh: InstancedMesh | null = null;
  private readonly _transform: BodyTransform = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
  private readonly _matrix = new Matrix4();
  private readonly _position = new Vector3();
  private readonly _quaternion = new Quaternion();
  private readonly _scale = new Vector3(1, 1, 1);

  public async init(app: App): Promise<void> {
    await initPhysics();

    const simulation = new Simulation(app.loop.step);
    const random = createRandom(13);
    const count = config.physics.bodies;
    const geometry = app.disposables.add(new BoxGeometry(HALF * 2, HALF * 2, HALF * 2));
    const material = app.disposables.add(new MeshStandardMaterial({ color: 0xe0a458, roughness: 0.6 }));
    const mesh = new InstancedMesh(geometry, material, count);

    simulation.addGround(config.world.size / 2);

    for (let i = 0; i < count; i++) simulation.addBox((random() - 0.5) * 6, 4 + i * 1.2, (random() - 0.5) * 6, HALF);
    mesh.frustumCulled = false;
    app.scene.add(mesh);
    app.disposables.add(mesh);
    this.simulation = simulation;
    this._mesh = mesh;
    this.sync();
  }

  public fixedUpdate(): void {
    this.simulation?.step();
  }

  public update(): void {
    this.sync();
  }

  public dispose(): void {
    this.simulation?.dispose();
    this.simulation = null;
  }

  private sync(): void {
    const simulation = this.simulation;
    const mesh = this._mesh;

    if (simulation === null || mesh === null) return;

    const t = this._transform;

    for (let i = 0, l = simulation.bodyCount; i < l; i++) {
      simulation.readTransform(i, t);
      this._position.set(t.x, t.y, t.z);
      this._quaternion.set(t.qx, t.qy, t.qz, t.qw);
      mesh.setMatrixAt(i, this._matrix.compose(this._position, this._quaternion, this._scale));
    }

    mesh.instanceMatrix.needsUpdate = true;
  }
}
