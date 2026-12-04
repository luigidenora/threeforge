/**
 * Sketchfab (sketchfab.com): a large mixed library. Search is public; downloading needs your API token
 * (SKETCHFAB_API_TOKEN, from sketchfab.com/settings/password). Only downloadable models with a glb are offered; the
 * license is per model and mapped to SPDX ids so forge's allowlist decides (CC0 by default; NoDerivatives never fits,
 * since the bake modifies every model).
 */
const api = () => (process.env.THREE_EZ_FORGE_SKETCHFAB_API ?? 'https://api.sketchfab.com').replace(/\/$/, '');

const LICENSES = {
  'CC0 Public Domain': 'CC0-1.0',
  'CC Attribution': 'CC-BY-4.0',
  'CC Attribution-ShareAlike': 'CC-BY-SA-4.0',
  'CC Attribution-NoDerivs': 'CC-BY-ND-4.0',
  'CC Attribution-NonCommercial': 'CC-BY-NC-4.0',
  'CC Attribution-NonCommercial-ShareAlike': 'CC-BY-NC-SA-4.0',
  'CC Attribution-NonCommercial-NoDerivs': 'CC-BY-NC-ND-4.0'
};
const SLUGS = { 'CC0-1.0': 'cc0', 'CC-BY-4.0': 'by', 'CC-BY-SA-4.0': 'by-sa', 'CC-BY-NC-4.0': 'by-nc', 'CC-BY-NC-SA-4.0': 'by-nc-sa' };

function license(model) {
  const label = model.license?.label ?? model.license?.fullName ?? null;

  return LICENSES[label] ?? (label === null ? null : `LicenseRef-Sketchfab-${label.replace(/[^A-Za-z0-9]+/g, '-')}`);
}

function auth() {
  return { Authorization: `Token ${process.env.SKETCHFAB_API_TOKEN}` };
}

export default {
  id: 'sketchfab',
  name: 'Sketchfab',
  homepage: 'https://sketchfab.com',
  requires: ['SKETCHFAB_API_TOKEN'],
  keyName: 'SKETCHFAB_API_TOKEN',
  keyUrl: 'https://sketchfab.com/settings/password',
  keyHelp: 'Log in to Sketchfab, open Settings → Password & API, and copy your API token.',

  /** A token is good when Sketchfab says who it belongs to. */
  async validate(token, { http, signal }) {
    const me = await http.json(`${api()}/v3/me`, { signal, headers: { Authorization: `Token ${token}` } });

    return me.username ?? me.displayName ?? 'ok';
  },

  async search(query, { limit = 8, licenses = ['CC0-1.0'], maxSourceTriangles, signal, http }) {
    const params = new URLSearchParams({ type: 'models', q: query, downloadable: 'true', count: String(Math.min(24, limit * 3)) });
    const slugs = licenses.map((l) => SLUGS[l]).filter(Boolean);

    // One allowed license: let Sketchfab filter; several: filter here, after mapping.
    if (slugs.length === 1) params.set('license', slugs[0]);
    if (Number.isFinite(maxSourceTriangles)) params.set('max_face_count', String(maxSourceTriangles));

    const found = await http.json(`${api()}/v3/search?${params}`, { signal });

    return (found.results ?? []).filter((m) => m.isDownloadable !== false && m.archives?.glb !== null && m.archives?.glb !== undefined).map((m) => ({
      id: m.uid,
      name: m.name,
      license: license(m),
      polycount: m.archives?.glb?.faceCount ?? m.faceCount ?? null,
      size: null,
      categories: (m.categories ?? []).map((c) => c.name ?? c.slug).filter(Boolean),
      authors: [m.user?.displayName ?? m.user?.username].filter(Boolean),
      url: m.viewerUrl ?? `https://sketchfab.com/3d-models/${m.uid}`,
      // The smallest thumbnail at least 256 px wide (or the largest there is).
      preview: [...(m.thumbnails?.images ?? [])].sort((a, b) => a.width - b.width).find((t) => t.width >= 256)?.url ?? m.thumbnails?.images?.at(-1)?.url ?? null
    }));
  },

  async files(id, { signal, http }) {
    const [model, download] = await Promise.all([
      http.json(`${api()}/v3/models/${encodeURIComponent(id)}`, { signal }),
      http.json(`${api()}/v3/models/${encodeURIComponent(id)}/download`, { signal, headers: auth() })
    ]);

    if (download.glb?.url === undefined) throw new Error(`${model.name ?? id} offers no glb download (only ${Object.keys(download).join(', ') || 'nothing'}): not supported`);

    return {
      files: [{ path: 'source.glb', url: download.glb.url, size: download.glb.size }],
      meta: { name: model.name, license: license(model), authors: [model.user?.displayName ?? model.user?.username].filter(Boolean), url: model.viewerUrl ?? `https://sketchfab.com/3d-models/${id}`, polycount: model.archives?.glb?.faceCount ?? model.faceCount ?? null, size: null, resolution: null }
    };
  }
};
