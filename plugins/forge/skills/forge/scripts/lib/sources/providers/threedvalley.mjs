/**
 * 3D Valley (3dvalley.com): 10,000+ CC0 models gathered from Kenney, KayKit, Quaternius, Poly Haven and others, in
 * metres, +Y up, filterable by style (realistic, stylized, lowpoly, scan). Needs a free API key (THREE_D_VALLEY_API_KEY,
 * from 3dvalley.com/account/api). Fields from its OpenAPI 3.1 (2026-12-05): `results[]` with `id`, `name`, `license`,
 * `tris`, `size_m`, `preview`, `download`. The download endpoint needs the key and redirects to a CDN file: the
 * signed URL is resolved here, so the file itself is fetched without the key. Not yet checked with a live key.
 */
const api = () => (process.env.THREE_EZ_FORGE_3DVALLEY_API ?? 'https://3dvalley.com/api/v1').replace(/\/$/, '');
const STYLES = ['realistic', 'stylized', 'lowpoly', 'scan'];

function auth(key = process.env.THREE_D_VALLEY_API_KEY) {
  return { Authorization: `Bearer ${key}` };
}

function row(a) {
  return {
    id: a.id,
    name: a.name,
    license: a.license ?? null,
    polycount: a.tris ?? null,
    size: Array.isArray(a.size_m) ? a.size_m : null,
    categories: [a.category, ...(a.tags ?? [])].filter(Boolean).slice(0, 4),
    attribution: a.credit ?? null,
    authors: [],
    url: `https://3dvalley.com/assets/${encodeURIComponent(a.id)}`,
    preview: a.preview ? `${a.preview}${a.preview.includes('?') ? '&' : '?'}size=256` : null,
    download: a.download ?? null
  };
}

export default {
  id: '3dvalley',
  name: '3D Valley',
  homepage: 'https://3dvalley.com',
  verified: false,
  requires: ['THREE_D_VALLEY_API_KEY'],
  keyName: 'THREE_D_VALLEY_API_KEY',
  keyUrl: 'https://3dvalley.com/account/api',
  keyHelp: 'Sign in to 3D Valley (free, email code, Google or GitHub), open Account → API and create a key (3dv_live_...).',

  async validate(key, { http, signal }) {
    const account = await http.json(`${api()}/account`, { signal, headers: auth(key) });

    return account.email ?? account.name ?? 'ok';
  },

  async search(query, { limit = 8, maxSourceTriangles, style, signal, http }) {
    const params = new URLSearchParams({ q: query, type: 'model', format: 'glb', limit: String(Math.min(100, limit * 3)) });

    if (Number.isFinite(maxSourceTriangles)) params.set('max_tris', String(maxSourceTriangles));
    if (STYLES.includes(style)) params.set('style', style);

    const found = await http.json(`${api()}/assets?${params}`, { signal, headers: auth() });

    return (found.results ?? []).map((a) => ({ ...row(a), ...(STYLES.includes(style) ? { style } : {}) }));
  },

  async files(id, { signal, http }) {
    const m = row(await http.json(`${api()}/assets/${encodeURIComponent(id)}`, { signal, headers: auth() }));
    const download = new URL(m.download ?? `${api()}/assets/${encodeURIComponent(id)}/download`);
    const base = new URL(api());

    // The key goes only to the API's own host, over HTTPS (plain HTTP only on this machine, for tests).
    if (download.host !== base.host || (download.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(download.hostname))) {
      throw new Error(`3D Valley listed a download outside ${base.host}: refused`);
    }
    download.searchParams.set('format', 'glb');

    const res = await fetch(download, { signal, redirect: 'manual', headers: { ...auth(), 'User-Agent': 'three.ez-forge' } });
    const location = res.headers.get('location');

    if (res.status < 300 || res.status >= 400 || location === null) throw new Error(`3D Valley did not hand out a download for ${m.name} (HTTP ${res.status})`);

    return {
      files: [{ path: 'source.glb', url: new URL(location, download).href }],
      meta: { name: m.name, license: m.license, authors: m.authors, url: m.url, polycount: m.polycount, size: m.size, resolution: null, attribution: m.attribution ?? `${m.name}, CC0, via 3D Valley (https://3dvalley.com)` }
    };
  }
};
