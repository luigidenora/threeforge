import { createRandom } from './random';

/**
 * Scatters `count` points on a square of side `size` centered on the origin.
 * Layout per point: x, z, rotation (radians), scale. Data lives in one typed array so systems can
 * rebuild matrices without allocating.
 */
export function scatter(count: number, size: number, seed = 1): Float32Array {
  if (!Number.isInteger(count) || count < 0) throw new RangeError('"count" must be a non-negative integer.');
  if (!(size > 0)) throw new RangeError('"size" must be positive.');

  const random = createRandom(seed);
  const out = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    out[i * 4] = (random() - 0.5) * size;
    out[i * 4 + 1] = (random() - 0.5) * size;
    out[i * 4 + 2] = random() * Math.PI * 2;
    out[i * 4 + 3] = 0.7 + random() * 0.8;
  }

  return out;
}
