import { afterEach, expect, test } from 'vitest';
import { bootstrap } from '../../src/bootstrap';
import type { App } from '../../src/core/app';
import { rendererInfo } from '../../src/core/renderer';
import { config } from '../../src/config';

let app: App | null = null;

afterEach(() => {
  app?.dispose();
  app = null;
});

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

    for (let i = 0; i < 30; i++) app.frame(i * (1000 / 60));

    // WebGPURenderer resets its counters in the animation loop, which tests do not run: measure one frame.
    app.renderer.info.reset();
    app.frame(30 * (1000 / 60));

    const info = rendererInfo(app.renderer);

    console.info(`backend: ${info.backend}, draw calls: ${info.drawCalls}, triangles: ${info.triangles}`);
    expect(info.drawCalls).toBeGreaterThan(0);
    expect(info.drawCalls).toBeLessThanOrEqual(config.budgets.drawCalls);
    expect(info.triangles).toBeLessThanOrEqual(config.budgets.triangles);
  } finally {
    console.error = original;
  }

  expect(errors).toEqual([]);
});
