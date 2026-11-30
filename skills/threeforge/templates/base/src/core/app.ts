import { PerspectiveCamera, Scene } from 'three';
import { DisposeBag } from './dispose-bag';
import { FixedStepLoop } from './loop';
import { type AppRenderer, disposeRenderer, startAnimationLoop, stopAnimationLoop } from './renderer';
import type { System } from './system';

export interface AppOptions {
  readonly fixedStep: number;
  readonly maxSubSteps: number;
  readonly maxPixelRatio: number;
}

/** Owns the scene, the camera and the systems; drives them from the renderer's animation loop. */
export class App {
  public readonly scene = new Scene();
  public readonly camera = new PerspectiveCamera(55, 1, 0.1, 2000);
  public readonly disposables = new DisposeBag();
  public readonly loop: FixedStepLoop;
  public readonly renderer: AppRenderer;
  private readonly _systems: readonly System[];
  private readonly _maxPixelRatio: number;
  private _elapsed = 0;
  private _lastTime = -1;
  private _resizeObserver: ResizeObserver | null = null;

  public constructor(renderer: AppRenderer, systems: readonly System[], options: AppOptions) {
    this.renderer = renderer;
    this._systems = systems;
    this._maxPixelRatio = options.maxPixelRatio;
    this.loop = new FixedStepLoop(options.fixedStep, options.maxSubSteps);
  }

  public get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public get systems(): readonly System[] {
    return this._systems;
  }

  /** Initializes every system in order, then sizes the canvas. */
  public async init(): Promise<void> {
    for (let i = 0, l = this._systems.length; i < l; i++) {
      const system = this._systems[i];

      if (system.init !== undefined) await system.init(this);
    }

    this._resizeObserver = new ResizeObserver(() => {
      this.resize();
    });
    this._resizeObserver.observe(this.canvas);
    this.resize();
  }

  public start(): void {
    startAnimationLoop(this.renderer, (time) => {
      this.frame(time);
    });
  }

  public stop(): void {
    stopAnimationLoop(this.renderer);
    this._lastTime = -1;
  }

  /** Runs one frame at `time` milliseconds. Public so tests can step the app deterministically. */
  public frame(time: number): void {
    const delta = this._lastTime < 0 ? 0 : Math.min((time - this._lastTime) / 1000, 0.25);

    this._lastTime = time;
    this._elapsed += delta;
    this.beginSystems();
    this.fixedUpdateSystems(this.loop.advance(delta));
    this.updateSystems(delta);
    this.renderFrame();
    this.endSystems();
  }

  public resize(): void {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this._maxPixelRatio));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    for (let i = 0, l = this._systems.length; i < l; i++) this._systems[i].resize?.(width, height);
  }

  public dispose(): void {
    this.stop();
    this._resizeObserver?.disconnect();

    for (let i = this._systems.length - 1; i >= 0; i--) this._systems[i].dispose?.();
    this.disposables.dispose();
    disposeRenderer(this.renderer);
  }

  private beginSystems(): void {
    for (let i = 0, l = this._systems.length; i < l; i++) this._systems[i].beginFrame?.();
  }

  private fixedUpdateSystems(steps: number): void {
    const step = this.loop.step;

    for (let s = 0; s < steps; s++) {
      for (let i = 0, l = this._systems.length; i < l; i++) this._systems[i].fixedUpdate?.(step);
    }
  }

  private updateSystems(delta: number): void {
    const alpha = this.loop.alpha;

    for (let i = 0, l = this._systems.length; i < l; i++) this._systems[i].update?.(delta, this._elapsed, alpha);
  }

  private endSystems(): void {
    for (let i = 0, l = this._systems.length; i < l; i++) this._systems[i].endFrame?.();
  }

  private renderFrame(): void {
    for (let i = 0, l = this._systems.length; i < l; i++) {
      const system = this._systems[i];

      if (system.render !== undefined && system.render()) return;
    }

    this.renderer.render(this.scene, this.camera);
  }
}
