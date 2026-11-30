import { AmbientLight, Color, DirectionalLight, Fog, Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';
import type { App } from '../core/app';
import type { System } from '../core/system';
import { config } from '../config';

/** Ground, light, fog and the starting camera. */
export class WorldSystem implements System {
  public readonly name = 'world';

  public init(app: App): void {
    const size = config.world.size;
    const geometry = app.disposables.add(new PlaneGeometry(size, size));
    const material = app.disposables.add(new MeshStandardMaterial({ color: 0x1c1f22, roughness: 1 }));
    const ground = new Mesh(geometry, material);
    const sun = new DirectionalLight(0xffffff, 2.4);

    ground.rotation.x = -Math.PI / 2;
    ground.matrixAutoUpdate = false;
    ground.updateMatrix();
    sun.position.set(60, 100, 35);
    app.scene.background = new Color(0x0b0c0d);
    app.scene.fog = new Fog(0x0b0c0d, size * 0.2, size * 0.75);
    app.scene.add(ground, sun, new AmbientLight(0x9aa3ad, 0.8));
    app.camera.far = size * 2;
    app.camera.position.set(size * 0.18, size * 0.1, size * 0.18);
    app.camera.lookAt(0, 0, 0);
    app.camera.updateProjectionMatrix();
  }
}
