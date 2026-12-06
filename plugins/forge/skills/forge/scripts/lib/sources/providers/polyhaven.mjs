/**
 * Poly Haven (polyhaven.com): CC0 scans and models, public API, no key. Its terms ask for a User-Agent naming the tool
 * (the registry sends one) and for showing where results come from (every result carries its page URL and source).
 * Models are scans, often hundreds of thousands of triangles: polycounts are indicative, the bake enforces the cap.
 */
const api = () => (process.env.THREE_EZ_FORGE_POLYHAVEN_API ?? 'https://api.polyhaven.com').replace(/\/$/, '');
const RESOLUTIONS = ['1k', '2k', '4k', '8k'];

let catalogue = null;

async function json(http, path, signal) {
  return http.json(`${api()}${path}`, { signal });
}

function size(asset) {
  return Array.isArray(asset.dimensions) ? asset.dimensions.map((d) => Math.round(d) / 1000) : null;
}

export default {
  id: 'polyhaven',
  name: 'Poly Haven',
  homepage: 'https://polyhaven.com',
  styles: ['realistic'],
  requires: [],
  // Its search is semantic: it returns the nearest models to any query, unrelated ones included.
  semantic: true,

  async search(query, { category = null, limit = 10, signal, http }) {
    const [found, assets] = await Promise.all([json(http, `/search?q=${encodeURIComponent(query)}&t=models`, signal), catalogue ?? json(http, '/assets?type=models', signal)]);

    catalogue = assets;

    const rows = [];

    for (const hit of found.results ?? []) {
      const asset = assets[hit.slug];

      if (asset === undefined) continue;
      if (category !== null && !(asset.categories ?? []).includes(category)) continue;
      rows.push({
        id: hit.slug,
        name: asset.name,
        license: 'CC0-1.0',
        polycount: asset.polycount ?? null,
        size: size(asset),
        categories: (asset.categories ?? []).filter((c) => !c.startsWith('collection:')),
        authors: Object.keys(asset.authors ?? {}),
        url: `https://polyhaven.com/a/${hit.slug}`,
        preview: asset.thumbnail_url ?? `https://cdn.polyhaven.com/asset_img/thumbs/${hit.slug}.png?width=256&height=256`
      });
      if (rows.length >= limit * 4) break;
    }

    return rows;
  },

  async files(id, { resolution = '1k', signal, http }) {
    if (!RESOLUTIONS.includes(resolution)) throw new Error(`resolution must be one of ${RESOLUTIONS.join(', ')}`);

    const [info, files] = await Promise.all([json(http, `/info/${encodeURIComponent(id)}`, signal), json(http, `/files/${encodeURIComponent(id)}`, signal)]);
    const entry = files.gltf?.[resolution]?.gltf;

    if (entry === undefined) throw new Error(`${id} has no glTF at ${resolution} (available: ${Object.keys(files.gltf ?? {}).join(', ') || 'none'})`);

    const list = [{ path: 'source.gltf', url: entry.url, md5: entry.md5, size: entry.size }];

    for (const [path, file] of Object.entries(entry.include ?? {})) list.push({ path, url: file.url, md5: file.md5, size: file.size });

    return {
      files: list,
      meta: { name: info.name, authors: Object.keys(info.authors ?? {}), license: 'CC0-1.0', url: `https://polyhaven.com/a/${id}`, polycount: info.polycount ?? null, size: size(info), resolution }
    };
  }
};
