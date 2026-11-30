import { Stats } from '@three.ez/stats/dev';
import type { App } from '../core/app';
import type { System } from '../core/system';
import { config } from '../config';

/** @three.ez/stats overlay in development; the `./dev` entry is a no-op in production builds. */
export class StatsSystem implements System {
  public readonly name = 'stats';
  private _stats: Stats | null = null;

  public init(app: App): void {
    this._stats = new Stats(app.renderer, {
      scene: app.scene,
      budget: config.budgets.frameMs,
      budgets: { calls: config.budgets.drawCalls, triangles: config.budgets.triangles }
    });
  }

  public beginFrame(): void {
    this._stats?.begin();
  }

  public endFrame(): void {
    this._stats?.end();
  }

  public dispose(): void {
    this._stats?.dispose();
    this._stats = null;
  }
}
