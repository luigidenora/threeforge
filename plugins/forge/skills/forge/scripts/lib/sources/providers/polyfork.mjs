/**
 * Polyfork (polyfork.dev): 3,850 free low-poly models in kits that share one palette and one scale (medieval, city,
 * space, pirate...). No key. Free mesh files are CC BY 4.0 (credit "<name> by Polyfork (<page>), CC BY 4.0", plus the change), so they
 * show only when CC-BY is allowed. Only the GLB is used: the .mjs modules build meshes at run time, and forge ships
 * baked files. Fields checked against the live API (2026-12-05): `assets[].id`, `title`, `triangles`, `free`,
 * `thumbnail`, `size_m`, `download.glb`, `page`, `kit`.
 */
const api = () => (process.env.THREE_EZ_FORGE_POLYFORK_API ?? 'https://polyfork.dev/api').replace(/\/$/, '');

function row(a) {
  const page = a.page ?? `https://polyfork.dev/asset/${a.id}`;
  const name = a.title ?? a.id;

  return {
    id: a.id,
    name,
    license: 'CC-BY-4.0',
    polycount: a.triangles ?? null,
    size: a.size_m ? [a.size_m.x, a.size_m.y, a.size_m.z] : null,
    categories: [a.kit?.name ?? a.kit, a.class].filter((c) => typeof c === 'string').slice(0, 4),
    attribution: `${name} by Polyfork (${page}), CC BY 4.0, modified (baked to glb with LOD levels)`,
    authors: ['Polyfork'],
    url: page,
    preview: a.thumbnail ?? null,
    download: a.download?.glb ?? null,
    free: a.free !== false
  };
}

export default {
  id: 'polyfork',
  name: 'Polyfork',
  homepage: 'https://polyfork.dev',
  styles: ['lowpoly'],

  async search(query, { limit = 8, maxSourceTriangles, signal, http }) {
    const params = new URLSearchParams({ q: query, free: '1' });

    if (Number.isFinite(maxSourceTriangles)) params.set('max_triangles', String(maxSourceTriangles));

    const found = await http.json(`${api()}/assets?${params}`, { signal });

    return (found.assets ?? []).map(row).filter((r) => r.free && typeof r.download === 'string').slice(0, limit * 3);
  },

  async files(id, { signal, http }) {
    const found = await http.json(`${api()}/assets/${encodeURIComponent(id)}`, { signal });
    const m = row(found.asset ?? found);

    if (!m.free || typeof m.download !== 'string') throw new Error(`${m.name} has no free glb`);

    return {
      files: [{ path: 'source.glb', url: m.download }],
      meta: { name: m.name, license: m.license, authors: m.authors, url: m.url, polycount: m.polycount, size: m.size, resolution: null, attribution: m.attribution }
    };
  }
};
