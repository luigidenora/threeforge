import { prepareInstancedRenderer } from '@three.ez/instanced-mesh';
import type { AppRenderer } from './renderer';

let preparedFor: AppRenderer | null = null;
let preparing: Promise<void> = Promise.resolve();

/**
 * InstancedMesh2 throws if it is constructed before prepareInstancedRenderer(renderer) resolves.
 * Every system awaits this helper instead of calling prepare itself, so it runs once per renderer.
 */
export async function ensureInstancedRenderer(renderer: AppRenderer): Promise<void> {
  if (preparedFor !== renderer) {
    preparedFor = renderer;
    preparing = prepareInstancedRenderer(renderer);
  }

  return preparing;
}
