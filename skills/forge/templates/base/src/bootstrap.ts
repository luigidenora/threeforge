import { App } from './core/app';
import { createRenderer } from './core/renderer';
import { config } from './config';
import { createSystems } from './systems';

export interface BootstrapOptions {
  /** Start the animation loop. Tests pass false and call app.frame() themselves. */
  readonly autoStart?: boolean;
}

/** Creates the renderer, the app and its systems, and initializes them. */
export async function bootstrap(canvas: HTMLCanvasElement, options: BootstrapOptions = {}): Promise<App> {
  const renderer = await createRenderer(canvas);
  const app = new App(renderer, createSystems(), config.loop);

  await app.init();
  if (options.autoStart !== false) app.start();

  return app;
}
