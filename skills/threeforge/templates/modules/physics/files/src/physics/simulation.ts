import RAPIER from '@dimforge/rapier3d-compat';

let ready: Promise<void> | null = null;

/** Loads the Rapier WebAssembly module once. Await it before creating a Simulation. */
export async function initPhysics(): Promise<void> {
  ready ??= RAPIER.init();

  return ready;
}

export interface BodyTransform {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}

/**
 * A Rapier world stepped at a fixed timestep. Rendering never reads Rapier objects directly:
 * it copies transforms out with readTransform, so the simulation stays testable without a renderer.
 */
export class Simulation {
  public readonly world: RAPIER.World;
  private readonly _bodies: RAPIER.RigidBody[] = [];

  public constructor(step: number, gravity = -9.81) {
    this.world = new RAPIER.World({ x: 0, y: gravity, z: 0 });
    this.world.timestep = step;
  }

  public get bodyCount(): number {
    return this._bodies.length;
  }

  /** A static box whose top face is at y = 0. */
  public addGround(halfSize: number): void {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));

    this.world.createCollider(RAPIER.ColliderDesc.cuboid(halfSize, 0.5, halfSize), body);
  }

  /** A dynamic box; returns its index for readTransform. */
  public addBox(x: number, y: number, z: number, halfExtent: number): number {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z));

    this.world.createCollider(RAPIER.ColliderDesc.cuboid(halfExtent, halfExtent, halfExtent).setFriction(0.8).setRestitution(0.1), body);
    this._bodies.push(body);

    return this._bodies.length - 1;
  }

  public step(): void {
    this.world.step();
  }

  public readTransform(index: number, out: BodyTransform): BodyTransform {
    const body = this._bodies[index];
    const t = body.translation();
    const r = body.rotation();

    out.x = t.x;
    out.y = t.y;
    out.z = t.z;
    out.qx = r.x;
    out.qy = r.y;
    out.qz = r.z;
    out.qw = r.w;

    return out;
  }

  public dispose(): void {
    this.world.free();
    this._bodies.length = 0;
  }
}
