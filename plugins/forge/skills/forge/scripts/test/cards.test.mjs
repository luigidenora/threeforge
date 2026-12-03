import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardLevel, cardPlan, isCardShape, pieces } from '../../bake/cards.mjs';

/** Separate pieces laid out on a grid: each a flat quad (2 triangles) or a bent strip of `segments` quads. */
function foliage(count, segments = 1) {
  const positions = [];
  const uvs = [];
  const index = [];

  for (let c = 0; c < count; c++) {
    const x = (c % 10) * 2;
    const z = Math.floor(c / 10) * 2;
    const base = positions.length / 3;

    for (let s = 0; s <= segments; s++) {
      // A strip bends down along its length, like a pine branch card.
      const along = s / segments;

      positions.push(x + along, 1 - along * along * 0.3, z, x + along, 1 - along * along * 0.3, z + 0.5);
      uvs.push(along, 0, along, 1);
    }

    for (let s = 0; s < segments; s++) {
      const a = base + s * 2;

      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  return {
    index: new Uint32Array(index),
    attributes: {
      position: { array: new Float32Array(positions), itemSize: 3, normalized: false },
      uv: { array: new Float32Array(uvs), itemSize: 2, normalized: false }
    }
  };
}

const vertexCount = (mesh) => mesh.attributes.position.array.length / 3;
const triangles = (mesh) => mesh.index.length / 3;

function bounds(array) {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];

  for (let i = 0; i < array.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      box[k] = Math.min(box[k], array[i + k]);
      box[k + 3] = Math.max(box[k + 3], array[i + k]);
    }
  }

  return box;
}

test('leaf cards are foliage; a glass pane, a few panes or a closed solid are not', () => {
  const leaves = foliage(100);
  const strips = foliage(60, 11);
  const pane = foliage(1);
  const windows = foliage(4);
  // A box: 8 shared corners, 12 triangles, one piece.
  const box = new Uint32Array([0, 1, 2, 2, 1, 3, 4, 6, 5, 5, 6, 7, 0, 4, 1, 1, 4, 5, 2, 3, 6, 6, 3, 7, 0, 2, 4, 4, 2, 6, 1, 5, 3, 3, 5, 7]);

  assert.equal(isCardShape(leaves.index, vertexCount(leaves)), true);
  assert.equal(isCardShape(strips.index, vertexCount(strips)), true, 'pine strips of 22 triangles are still cards');
  assert.equal(isCardShape(pane.index, vertexCount(pane)), false);
  assert.equal(isCardShape(windows.index, vertexCount(windows)), false);
  assert.equal(isCardShape(box, 8), false);
  assert.equal(pieces(box, 8).count, 1);
});

test('a level keeps whole cards, spread evenly, about the share asked for', () => {
  const leaves = foliage(200);
  const level = cardLevel(leaves, 0.3, 1);
  const kept = pieces(level.index, vertexCount(level));

  // Every kept card is complete: 2 triangles on 4 vertices, never a lone triangle of a torn card.
  assert.equal(triangles(level), kept.count * 2);
  assert.equal(vertexCount(level), kept.count * 4);
  assert.ok(Math.abs(kept.count - 60) <= 3, `kept ${kept.count} of 200 cards for a 0.3 share`);
  // The UVs travel with their vertices.
  assert.equal(level.attributes.uv.array.length / 2, vertexCount(level));

  // Evenly spread: each half of the card order keeps its share (the golden-ratio sequence has no clumps).
  const firstHalf = cardLevel(foliage(100), 0.3, 1);

  assert.ok(Math.abs(pieces(firstHalf.index, vertexCount(firstHalf)).count - 30) <= 2);
});

test('flat cards grow about their centre, inside the original bounds; bent strips never grow and are kept more', () => {
  const leaves = foliage(100);
  const grown = cardLevel(leaves, 0.25, 1.6);
  const p = grown.attributes.position.array;
  let width = 0;

  // Kept cards stay in order, 4 vertices each; cards on the border are clamped, so take the widest.
  for (let v = 0; v < p.length; v += 12) width = Math.max(width, p[v + 6] - p[v]);

  const original = bounds(leaves.attributes.position.array);
  const after = bounds(p);

  assert.ok(width > 1.5 && width < 1.7, `a 1 m quad grows to about 1.6 m (got ${width.toFixed(2)})`);
  for (let k = 0; k < 3; k++) {
    assert.ok(after[k] >= original[k] - 1e-6);
    assert.ok(after[k + 3] <= original[k + 3] + 1e-6);
  }

  const strips = foliage(100, 11);
  const level = cardLevel(strips, 0.25, 2);
  const kept = pieces(level.index, vertexCount(level)).count;
  const stripBox = bounds(level.attributes.position.array.subarray(0, 24 * 3));
  const sourceBox = bounds(strips.attributes.position.array.subarray(0, 24 * 3));

  assert.ok(Math.abs(kept - 50) <= 3, `strips keep the square root of the share: ${kept} of 100 for 0.25`);
  assert.deepEqual(stripBox.map((v) => v.toFixed(4)), sourceBox.map((v) => v.toFixed(4)), 'a strip keeps its exact shape');

  const exact = cardLevel(strips, 0.25, 2, false);

  assert.ok(Math.abs(pieces(exact.index, vertexCount(exact)).count - 25) <= 2, 'without compensation the share is exact (a triangle cap)');
});

test('far levels keep about half the crown coverage with fewer and fewer cards', () => {
  let previous = 1;

  for (const ratio of [0.25, 0.06, 0.015]) {
    const { keep, scale } = cardPlan(ratio);
    const coverage = keep * scale * scale;

    assert.ok(keep < previous, `ratio ${ratio} keeps fewer cards than the level before`);
    assert.ok(coverage > 0.4 && coverage < 0.75, `ratio ${ratio} covers ${coverage.toFixed(2)} of the crown`);
    assert.ok(scale <= 2.6);
    previous = keep;
  }
});
