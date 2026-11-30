import { describe, expect, test } from 'vitest';
import { FixedStepLoop } from '../../src/core/loop';

describe('FixedStepLoop', () => {
  test('runs one step per elapsed step and keeps the remainder', () => {
    const loop = new FixedStepLoop(1 / 60, 5);

    expect(loop.advance(1 / 60)).toBe(1);
    expect(loop.advance(1 / 120)).toBe(0);
    expect(loop.alpha).toBeCloseTo(0.5, 6);
    expect(loop.advance(1 / 120)).toBe(1);
  });

  test('clamps a long frame to maxSubSteps instead of spiralling', () => {
    const loop = new FixedStepLoop(1 / 60, 5);

    expect(loop.advance(2)).toBe(5);
    expect(loop.advance(0)).toBe(0);
  });

  test('is frame-rate independent: the same time gives the same number of steps', () => {
    const fast = new FixedStepLoop(1 / 60, 8);
    const slow = new FixedStepLoop(1 / 60, 8);
    let fastSteps = 0;
    let slowSteps = 0;

    for (let i = 0; i < 240; i++) fastSteps += fast.advance(1 / 240);
    for (let i = 0; i < 30; i++) slowSteps += slow.advance(1 / 30);

    expect(Math.abs(fastSteps - slowSteps)).toBeLessThanOrEqual(1);
  });

  test('ignores negative deltas and rejects invalid configuration', () => {
    const loop = new FixedStepLoop(0.01, 2);

    expect(loop.advance(-1)).toBe(0);
    expect(() => new FixedStepLoop(0, 2)).toThrow(RangeError);
    expect(() => new FixedStepLoop(0.01, 0)).toThrow(RangeError);
  });
});
