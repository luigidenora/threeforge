import { LOD, Mesh, MeshStandardMaterial, TorusKnotGeometry } from 'three';
import { simplifyGeometryLOD, simplifyReady } from '@three.ez/simplify-geometry';
import type { App } from '../core/app';
import type { System } from '../core/system';
import { config } from '../config';

/** A detailed hero mesh whose geometry switches by camera distance (THREE.LOD). */
export class HeroLodSystem implements System {
  public readonly name = 'hero-lod';

  public async init(app: App): Promise<void> {
    await simplifyReady();

    const source = app.disposables.add(new TorusKnotGeometry(6, 1.8, 400, 64));
    const material = app.disposables.add(new MeshStandardMaterial({ color: 0xd8dcd6, roughness: 0.35, metalness: 0.6 }));
    const { ratios, distances } = config.lod;
    const params: { ratio: number }[] = [];

    for (let i = 0, l = ratios.length; i < l; i++) params.push({ ratio: ratios[i] });

    const levels = simplifyGeometryLOD(source, params, { attributes: { normal: 1 } });
    const lod = new LOD();

    lod.addLevel(new Mesh(source, material), 0);

    for (let i = 1, l = levels.length; i < l; i++) lod.addLevel(new Mesh(app.disposables.add(levels[i].geometry), material), distances[i - 1]);
    lod.position.set(0, 10, 0);
    app.scene.add(lod);
  }
}
