import { type Intersection, Mesh, MeshStandardMaterial, type Object3D, Raycaster, SphereGeometry, TorusKnotGeometry, Vector2 } from 'three';
import type { App } from '../core/app';
import { installBVH } from '../core/bvh';
import type { System } from '../core/system';

/**
 * Pointer picking accelerated by three-mesh-bvh. Rays go against an explicit list of pickable
 * meshes, never the whole scene, and stop at the first hit.
 */
export class PickingSystem implements System {
  public readonly name = 'picking';
  public readonly pickables: Object3D[] = [];
  private readonly _raycaster = new Raycaster();
  private readonly _pointer = new Vector2();
  private readonly _hits: Intersection[] = [];
  private _marker: Mesh | null = null;
  private _app: App | null = null;
  private _dirty = false;

  public init(app: App): void {
    installBVH();
    this._app = app;
    this._raycaster.firstHitOnly = true;
    this.pickables.push(createTarget(app));
    this._marker = createMarker(app);
    this.listen(app);
  }

  /** One raycast per frame at most, only when the pointer moved. */
  public update(): void {
    const app = this._app;
    const marker = this._marker;

    if (!this._dirty || app === null || marker === null) return;

    this._dirty = false;
    this._hits.length = 0;
    this._raycaster.setFromCamera(this._pointer, app.camera);
    this._raycaster.intersectObjects(this.pickables, false, this._hits);
    marker.visible = this._hits.length > 0;

    if (this._hits.length > 0) marker.position.copy(this._hits[0].point);
  }

  private listen(app: App): void {
    const onMove = (event: PointerEvent): void => {
      const rect = app.canvas.getBoundingClientRect();

      this._pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
      this._dirty = true;
    };

    app.canvas.addEventListener('pointermove', onMove);
    app.disposables.defer(() => {
      app.canvas.removeEventListener('pointermove', onMove);
    });
  }
}

/** A heavy mesh (76.8k triangles) with a BVH: picking stays cheap however detailed it is. */
function createTarget(app: App): Mesh {
  const geometry = app.disposables.add(new TorusKnotGeometry(8, 2.4, 600, 64));
  const material = app.disposables.add(new MeshStandardMaterial({ color: 0x7c8a96, roughness: 0.5 }));
  const target = new Mesh(geometry, material);

  geometry.computeBoundsTree();
  app.disposables.defer(() => {
    geometry.disposeBoundsTree();
  });
  target.position.set(0, 12, 0);
  app.scene.add(target);

  return target;
}

function createMarker(app: App): Mesh {
  const geometry = app.disposables.add(new SphereGeometry(0.5, 16, 12));
  const material = app.disposables.add(new MeshStandardMaterial({ color: 0xc6f432 }));
  const marker = new Mesh(geometry, material);

  marker.visible = false;
  app.scene.add(marker);

  return marker;
}
