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

/**
 * Creates WebGPURenderer (WebGPU, automatic WebGL2 fallback) and waits for its backend. A software WebGPU adapter
 * also runs the WebGL2 backend (see `onlyFallbackAdapter`).
 */
export async function createRenderer(canvas: HTMLCanvasElement, options: RendererOptions = {}): Promise<AppRenderer> {
  const renderer = new WebGPURenderer({
    canvas,
    antialias: true,
    forceWebGL: options.forceWebGL === true || (await onlyFallbackAdapter()),
    trackTimestamp: import.meta.env.DEV
  });

  await renderer.init();

  return renderer;
}

/**
 * True when the only WebGPU adapter is a software fallback. Chromium started with --enable-unsafe-webgpu on a machine
 * without a GPU (CI runners, containers) offers SwiftShader, which renders but cannot back a canvas swap chain: the first
 * present loses the WebGPU context and every pending GPU promise rejects ("Instance dropped"). Asks with the options
 * WebGPUBackend uses; a missing adapter is left to three's own fallback.
 */
async function onlyFallbackAdapter(): Promise<boolean> {
  const gpu = (navigator as { readonly gpu?: GPU }).gpu;

  if (gpu === undefined) return false;

  try {
    const request: GPURequestAdapterOptions & { featureLevel: string } = { featureLevel: 'compatibility' };
    const adapter = await gpu.requestAdapter(request);

    return adapter?.info.isFallbackAdapter === true;
  } catch {
    return false;
  }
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
