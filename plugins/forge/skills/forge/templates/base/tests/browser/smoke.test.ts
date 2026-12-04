import { afterEach, expect, test } from 'vitest';
import { bootstrap } from '../../src/bootstrap';
import type { App } from '../../src/core/app';
import { rendererInfo, type RendererInfo } from '../../src/core/renderer';
import { config } from '../../src/config';

let app: App | null = null;

afterEach(() => {
  app?.dispose();
  app = null;
});

/**
 * Lets the real animation loop run `frames` frames, then reads the counters of the last one. Never step `app.frame()`
 * by hand to measure: a post-processing pipeline renders its scene pass only when node frames advance, in the
 * animation loop, so hand-stepped frames count the full-screen pass alone and pass any budget. This rAF callback runs
 * after three's in the same tick, so it sees a whole frame.
 */
async function measure(frames: number): Promise<RendererInfo> {
  for (let i = 0; i < frames; i++) await new Promise((resolve) => requestAnimationFrame(resolve));

  return new Promise((resolve, reject) => {
    requestAnimationFrame(() => {
      if (app === null) reject(new Error('app disposed'));
      else resolve(rendererInfo(app.renderer));
    });
  });
}

test('boots every system, renders within the budgets and logs no errors', async () => {
  const errors: unknown[] = [];
  const original = console.error;

  console.error = (...args: unknown[]) => {
    errors.push(args);
    original(...args);
  };

  try {
    const canvas = document.createElement('canvas');

    canvas.style.width = '960px';
    canvas.style.height = '540px';
    document.body.append(canvas);
    app = await bootstrap(canvas, { autoStart: false });
    app.start();

    const info = await measure(30);

    console.info(`backend: ${info.backend}, draw calls: ${info.drawCalls}, triangles: ${info.triangles}`);
    expect(info.drawCalls).toBeGreaterThan(0);
    expect(info.triangles, 'the scene was counted, not only a full-screen pass').toBeGreaterThan(2);
    expect(info.drawCalls).toBeLessThanOrEqual(config.budgets.drawCalls);
    expect(info.triangles).toBeLessThanOrEqual(config.budgets.triangles);
  } finally {
    console.error = original;
  }

  expect(errors).toEqual([]);
});
