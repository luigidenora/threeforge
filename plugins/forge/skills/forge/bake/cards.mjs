// Card foliage for the bake: leaves drawn as many small textured cut-out cards (leaf quads, branch strips). A mesh
// simplifier destroys cards, so their LOD levels keep whole cards instead. Plain arrays in and out (no three.js), so the
// rules are testable on their own: { index, attributes: { name: { array, itemSize, normalized } } }.

/** Connected pieces (union-find over the triangles): the root of each vertex's piece, and how many pieces. */
export function pieces(index, vertexCount) {
  const root = new Int32Array(vertexCount);

  for (let i = 0; i < vertexCount; i++) root[i] = i;

  const find = (i) => {
    while (root[i] !== i) {
      root[i] = root[root[i]];
      i = root[i];
    }

    return i;
  };

  for (let t = 0; t < index.length; t += 3) {
    const a = find(index[t]);

    root[find(index[t + 1])] = a;
    root[find(index[t + 2])] = a;
  }

  let count = 0;

  for (let i = 0; i < vertexCount; i++) {
    root[i] = find(i);
    if (root[i] === i) count++;
  }

  return { root, count };
}

/**
 * Whether a transparent textured primitive is card foliage: many small separate pieces. The shape decides, not the
 * material alone: a glass pane or a decal is transparent and textured too, but one or a few pieces.
 */
export function isCardShape(index, vertexCount) {
  const { count } = pieces(index, vertexCount);

  return count >= 32 && index.length / 3 / count <= 24;
}

/**
 * Cards a level keeps for a simplifier ratio, and how much each flat card grows: far crowns keep about half their
 * coverage (kept share × scale²) instead of turning into bare branches. Bigger cards far away are hidden by size and fog.
 */
export function cardPlan(ratio) {
  const keep = Math.min(1, Math.max(0.05, Math.sqrt(ratio) * 0.6));

  return { keep, scale: Math.max(1, Math.min(2.6, 0.8 / Math.sqrt(keep))) };
}

/**
 * A level of card foliage: whole cards (connected pieces) are kept or dropped, never deformed. A golden-ratio sequence
 * spreads the kept cards evenly; each flat card (a leaf quad, at most 4 triangles) is enlarged about its centre by
 * `scale` to keep the crown's coverage. A bent strip (a pine branch) is never enlarged, it would stick out of the crown
 * like a flag: with `compensate`, more of those are kept instead (the square root of the share). Everything stays
 * inside the original bounds.
 */
export function cardLevel(mesh, keepShare, scale, compensate = true) {
  const { index } = mesh;
  const position = mesh.attributes.position.array;
  const vertexCount = position.length / 3;
  const { root } = pieces(index, vertexCount);
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  // Per card: bounds (6), centre sum (3), vertex count (1).
  const cards = new Map();

  for (let i = 0; i < vertexCount; i++) {
    let card = cards.get(root[i]);

    if (card === undefined) {
      card = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity, 0, 0, 0, 0];
      cards.set(root[i], card);
    }

    for (let k = 0; k < 3; k++) {
      const v = position[i * 3 + k];

      if (v < box[k]) box[k] = v;
      if (v > box[k + 3]) box[k + 3] = v;
      if (v < card[k]) card[k] = v;
      if (v > card[k + 3]) card[k + 3] = v;
      card[6 + k] += v;
    }

    card[9]++;
  }

  const cardTriangles = new Map();

  for (let t = 0; t < index.length; t += 3) cardTriangles.set(root[index[t]], (cardTriangles.get(root[index[t]]) ?? 0) + 1);

  // Per card: [keep threshold, scale].
  const plan = new Map();

  for (const r of cards.keys()) {
    const flat = (cardTriangles.get(r) ?? 0) <= 4;

    plan.set(r, flat ? [keepShare, scale] : [compensate ? Math.sqrt(keepShare) : keepShare, 1]);
  }

  const kept = new Map();
  const keep = [];

  for (let t = 0; t < index.length; t += 3) {
    const r = root[index[t]];

    if (!kept.has(r)) kept.set(r, ((kept.size * 0.6180339887) % 1) < plan.get(r)[0]);
    if (kept.get(r)) keep.push(t);
  }

  if (keep.length === 0 && index.length > 0) keep.push(0);

  // Compact the kept triangles into their own vertex buffers.
  const remap = new Int32Array(vertexCount).fill(-1);
  const used = [];
  const newIndex = new Uint32Array(keep.length * 3);

  for (let n = 0; n < keep.length; n++) {
    for (let c = 0; c < 3; c++) {
      const v = index[keep[n] + c];

      if (remap[v] < 0) {
        remap[v] = used.length;
        used.push(v);
      }

      newIndex[n * 3 + c] = remap[v];
    }
  }

  const attributes = {};

  for (const [name, attribute] of Object.entries(mesh.attributes)) {
    const size = attribute.itemSize;
    const array = new attribute.array.constructor(used.length * size);

    for (let n = 0; n < used.length; n++) for (let c = 0; c < size; c++) array[n * size + c] = attribute.array[used[n] * size + c];
    attributes[name] = { array, itemSize: size, normalized: attribute.normalized === true };
  }

  const p = attributes.position.array;

  for (let n = 0; n < used.length; n++) {
    const r = root[used[n]];
    const card = cards.get(r);
    const grow = plan.get(r)[1];

    for (let k = 0; k < 3; k++) {
      const centre = card[6 + k] / card[9];

      p[n * 3 + k] = Math.min(box[k + 3], Math.max(box[k], centre + (p[n * 3 + k] - centre) * grow));
    }
  }

  return { index: newIndex, attributes };
}
