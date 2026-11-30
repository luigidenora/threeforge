import { RenderPipeline } from 'three/webgpu';
import { pass } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { App } from '../core/app';
import type { System } from '../core/system';
import { config } from '../config';

/** Bloom through RenderPipeline and TSL nodes (WebGPURenderer). EffectComposer does not run here. */
export class PostSystem implements System {
  public readonly name = 'post';
  private _pipeline: RenderPipeline | null = null;

  public init(app: App): void {
    const scenePass = pass(app.scene, app.camera);
    const color = scenePass.getTextureNode('output');
    const { strength, radius, threshold } = config.post;
    const pipeline = new RenderPipeline(app.renderer);

    pipeline.outputNode = color.add(bloom(color, strength, radius, threshold));
    this._pipeline = app.disposables.add(pipeline);
  }

  public render(): boolean {
    if (this._pipeline === null) return false;

    this._pipeline.render();

    return true;
  }
}
