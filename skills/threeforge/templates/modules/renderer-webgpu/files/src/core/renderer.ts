import { WebGPURenderer } from 'three/webgpu';

/** The only file that knows which renderer runs: everything else imports this type. */
export type AppRenderer = WebGPURenderer;

export interface RendererInfo {
  readonly drawCalls: number;
  readonly triangles: number;
  readonly backend: 'webgpu' | 'webgl2';
}

export interface RendererOptions {
  /** Use the WebGL2 backend even where WebGPU exists (tests, comparisons). */
  readonly forceWebGL?: boolean;
}

/** Creates WebGPURenderer (WebGPU, automatic WebGL2 fallback) and waits for its backend. */
export async function createRenderer(canvas: HTMLCanvasElement, options: RendererOptions = {}): Promise<AppRenderer> {
  const renderer = new WebGPURenderer({
    canvas,
    antialias: true,
    forceWebGL: options.forceWebGL === true,
    trackTimestamp: import.meta.env.DEV
  });

  await renderer.init();

  return renderer;
}

/** setAnimationLoop waits for the backend and supports XR; never drive WebGPURenderer with requestAnimationFrame. */
export function startAnimationLoop(renderer: AppRenderer, frame: (time: number) => void): void {
  void renderer.setAnimationLoop(frame);
}

export function stopAnimationLoop(renderer: AppRenderer): void {
  void renderer.setAnimationLoop(null);
}

export function disposeRenderer(renderer: AppRenderer): void {
  renderer.dispose().catch((error: unknown) => {
    console.error(error);
  });
}

export function rendererInfo(renderer: AppRenderer): RendererInfo {
  const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;

  return {
    drawCalls: renderer.info.render.drawCalls,
    triangles: renderer.info.render.triangles,
    backend: isWebGPU ? 'webgpu' : 'webgl2'
  };
}
