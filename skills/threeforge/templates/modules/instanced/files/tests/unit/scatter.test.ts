import { describe, expect, test } from 'vitest';
import { createRandom } from '../../src/world/random';
import { scatter } from '../../src/world/scatter';

describe('scatter', () => {
  test('is deterministic for a seed and differs across seeds', () => {
    expect(scatter(100, 50, 3)).toEqual(scatter(100, 50, 3));
    expect(scatter(100, 50, 3)).not.toEqual(scatter(100, 50, 4));
  });

  test('keeps every point inside the square and every scale in range', () => {
    const size = 80;
    const data = scatter(5000, size, 9);

    for (let i = 0; i < 5000; i++) {
      expect(Math.abs(data[i * 4])).toBeLessThanOrEqual(size / 2);
      expect(Math.abs(data[i * 4 + 1])).toBeLessThanOrEqual(size / 2);
      expect(data[i * 4 + 3]).toBeGreaterThanOrEqual(0.7);
      expect(data[i * 4 + 3]).toBeLessThanOrEqual(1.5);
    }
  });

  test('handles an empty population and rejects invalid input', () => {
    expect(scatter(0, 10)).toHaveLength(0);
    expect(() => scatter(-1, 10)).toThrow(RangeError);
    expect(() => scatter(1.5, 10)).toThrow(RangeError);
    expect(() => scatter(10, 0)).toThrow(RangeError);
  });

  test('random values stay in [0, 1)', () => {
    const random = createRandom(42);

    for (let i = 0; i < 10000; i++) {
      const v = random();

      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
