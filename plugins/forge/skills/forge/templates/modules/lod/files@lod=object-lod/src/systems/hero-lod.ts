import { LOD } from 'three';
import type { App } from '../core/app';
import { loadBakedModel } from '../core/models';
import type { System } from '../core/system';
import { config } from '../config';

/**
 * A detailed hero model whose level switches by camera distance (THREE.LOD). The levels are baked into
 * public/models/<id>.glb by `forge bake`; nothing is simplified at load.
 */
export class HeroLodSystem implements System {
  public readonly name = 'hero-lod';
  public lod: LOD | null = null;

  public async init(app: App): Promise<void> {
    const model = await loadBakedModel(app, config.models.hero);
    const { distances } = config.lod;
    const lod = new LOD();

    for (let i = 0, l = Math.min(model.levels.length, distances.length + 1); i < l; i++) {
      lod.addLevel(model.levels[i], i === 0 ? 0 : distances[i - 1]);
    }

    app.scene.add(lod);
    this.lod = lod;
  }
}
