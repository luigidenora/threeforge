/**
 * 3dassets.dev: 22,000+ web-ready GLB models (low-poly, stylized, realistic, voxel; kits that share a palette), CC0.
 * No key. Fields checked against the live API v1 (2026-12-05): `slug`, `title`, `cdnUrl` (direct GLB),
 * `thumbnailUrl`, `stats.triangles`, `stats.fileSize`, `stats.sizeMeters`, `license.slug`; one asset comes in `data`. Terms: fetch what a
 * project uses, never mirror the catalogue.
 */
const api = () => (process.env.THREE_EZ_FORGE_3DASSETS_API ?? 'https://3dassets.dev/api/v1').replace(/\/$/, '');
/** forge styles → the catalogue's `style` filter (checked live: low-poly, stylized, realistic, voxel). */
const STYLE = { lowpoly: 'low-poly', stylized: 'stylized', realistic: 'realistic', voxel: 'voxel' };

/** "cc0-1.0" → CC0-1.0, "cc-by-4.0" → CC-BY-4.0. */
const spdx = (slug) => (typeof slug === 'string' && slug !== '' ? slug.toUpperCase() : null);

function row(a) {
  return {
    id: a.slug,
    name: a.title,
    license: spdx(a.license?.slug),
    polycount: a.stats?.triangles ?? null,
    size: Array.isArray(a.stats?.sizeMeters) ? a.stats.sizeMeters : null,
    bytes: a.stats?.fileSize ?? null,
    categories: [a.category?.slug, ...(a.tags ?? []).map((t) => t.slug)].filter(Boolean).slice(0, 4),
    attribution: a.license?.attributionRequired ? (a.license.attributionText ?? null) : null,
    authors: [a.contributor?.name ?? a.contributor?.username].filter(Boolean),
    url: a.url,
    preview: a.thumbnailUrl ?? a.posterUrl ?? null,
    download: a.cdnUrl ?? null
  };
}

export default {
  id: '3dassets',
  name: '3dassets.dev',
  homepage: 'https://3dassets.dev',

  async search(query, { limit = 8, maxSourceTriangles, style, signal, http }) {
    const params = new URLSearchParams({ q: query, limit: String(Math.min(100, limit * 3)), sort: 'relevance' });

    if (STYLE[style] !== undefined) params.set('style', STYLE[style]);

    const found = await http.json(`${api()}/assets?${params}`, { signal });

    return (found.data ?? [])
      .filter((a) => a.status === undefined || a.status === 'published')
      .map((a) => ({ ...row(a), ...(STYLE[style] !== undefined ? { style } : {}) }))
      .filter((r) => !Number.isFinite(maxSourceTriangles) || r.polycount === null || r.polycount <= maxSourceTriangles);
  },

  async files(id, { signal, http }) {
    const found = await http.json(`${api()}/assets/${encodeURIComponent(id)}`, { signal });
    const m = row(found.data ?? found);

    if (typeof m.download !== 'string') throw new Error(`${m.name ?? id} has no glb download`);

    return {
      files: [{ path: 'source.glb', url: m.download, size: m.bytes ?? undefined }],
      meta: { name: m.name, license: m.license, authors: m.authors, url: m.url, polycount: m.polycount, size: m.size, resolution: null, attribution: m.attribution }
    };
  }
};
