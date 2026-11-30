import { Vector2 } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { App } from '../core/app';
import type { AppRenderer } from '../core/renderer';
import type { System } from '../core/system';
import { config } from '../config';

/** Bloom through EffectComposer (WebGLRenderer). */
export class PostSystem implements System {
  public readonly name = 'post';
  private _composer: EffectComposer | null = null;
  private _renderer: AppRenderer | null = null;

  public init(app: App): void {
    const { strength, radius, threshold } = config.post;
    const composer = new EffectComposer(app.renderer);

    composer.addPass(new RenderPass(app.scene, app.camera));
    composer.addPass(new UnrealBloomPass(new Vector2(1, 1), strength, radius, threshold));
    composer.addPass(new OutputPass());
    this._renderer = app.renderer;
    this._composer = app.disposables.add(composer);
  }

  /** The composer reads the pixel ratio only when it is built: follow the renderer's on every resize. */
  public resize(width: number, height: number): void {
    if (this._composer === null || this._renderer === null) return;

    this._composer.setPixelRatio(this._renderer.getPixelRatio());
    this._composer.setSize(width, height);
  }

  public render(): boolean {
    if (this._composer === null) return false;

    this._composer.render();

    return true;
  }
}
