import { WebGLRenderer } from 'three';

/** The only file that knows which renderer runs: everything else imports this type. */
export type AppRenderer = WebGLRenderer;

export interface RendererInfo {
  readonly drawCalls: number;
  readonly triangles: number;
  readonly backend: 'webgl2';
}

export interface RendererOptions {
  readonly preserveDrawingBuffer?: boolean;
}

/** Creates the classic WebGLRenderer. Async for symmetry with the WebGPU variant. */
export async function createRenderer(canvas: HTMLCanvasElement, options: RendererOptions = {}): Promise<AppRenderer> {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: options.preserveDrawingBuffer === true });

  return Promise.resolve(renderer);
}

export function startAnimationLoop(renderer: AppRenderer, frame: (time: number) => void): void {
  renderer.setAnimationLoop(frame);
}

export function stopAnimationLoop(renderer: AppRenderer): void {
  renderer.setAnimationLoop(null);
}

export function disposeRenderer(renderer: AppRenderer): void {
  renderer.dispose();
}

export function rendererInfo(renderer: AppRenderer): RendererInfo {
  return { drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, backend: 'webgl2' };
}
