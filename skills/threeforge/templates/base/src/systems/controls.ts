import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { App } from '../core/app';
import type { System } from '../core/system';

export class ControlsSystem implements System {
  public readonly name = 'controls';
  private _controls: OrbitControls | null = null;

  public init(app: App): void {
    const controls = new OrbitControls(app.camera, app.canvas);

    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.49;
    this._controls = app.disposables.add(controls);
  }

  public update(): void {
    this._controls?.update();
  }
}
