/**
 * Poly Pizza (poly.pizza): low-poly models (Quaternius, Kenney and many others), CC0 and CC-BY. Needs a free API key
 * (POLY_PIZZA_API_KEY, from poly.pizza/settings/api). Fields checked against the live API v1.1: `Tri Count`,
 * `Licence` ("CC0 1.0", "CC-BY 3.0"...), `Download` (glb), `Attribution` (a ready-made credit line).
 */
const api = () => (process.env.THREE_EZ_FORGE_POLYPIZZA_API ?? 'https://api.poly.pizza/v1').replace(/\/$/, '');

/** "CC0 1.0" → CC0-1.0, "CC-BY 3.0" → CC-BY-3.0; anything else stays out of the allowlist. */
function spdx(licence) {
  const text = String(licence ?? '');

  if (/^CC0/i.test(text)) return 'CC0-1.0';

  const by = /^CC[- ]BY(?:[- ](SA|NC|ND|NC[- ]SA|NC[- ]ND))?\s*(\d\.\d)?/i.exec(text);

  if (by !== null) return `CC-BY${by[1] ? `-${by[1].toUpperCase().replace(' ', '-')}` : ''}-${by[2] ?? '4.0'}`;

  return text === '' ? null : `LicenseRef-PolyPizza-${text.replace(/[^A-Za-z0-9]+/g, '-')}`;
}

function auth() {
  return { 'X-Auth-Token': process.env.POLY_PIZZA_API_KEY };
}

function row(m) {
  return {
    id: m.ID,
    name: m.Title,
    license: spdx(m.Licence),
    polycount: m['Tri Count'] ?? m.TriangleCount ?? null,
    size: null,
    categories: [m.Category, ...(m.Tags ?? [])].filter(Boolean).slice(0, 4),
    attribution: m.Attribution ?? null,
    authors: [m.Creator?.Username].filter(Boolean),
    url: `https://poly.pizza/m/${m.ID}`,
    preview: m.Thumbnail ?? null,
    download: m.Download
  };
}

export default {
  id: 'polypizza',
  name: 'Poly Pizza',
  homepage: 'https://poly.pizza',
  styles: ['lowpoly', 'stylized'],
  requires: ['POLY_PIZZA_API_KEY'],
  keyName: 'POLY_PIZZA_API_KEY',
  keyUrl: 'https://poly.pizza/settings/api',
  keyHelp: 'Log in to Poly Pizza (free account), open Settings → API and copy your key.',

  async validate(key, { http, signal }) {
    await http.json(`${api()}/search/tree?limit=1`, { signal, headers: { 'X-Auth-Token': key } });

    return 'ok';
  },

  async search(query, { limit = 8, maxSourceTriangles, signal, http }) {
    const params = new URLSearchParams({ limit: String(Math.min(50, limit * 3)), format: 'glb' });

    if (Number.isFinite(maxSourceTriangles)) params.set('tricount', `0-${maxSourceTriangles}`);

    const found = await http.json(`${api()}/search/${encodeURIComponent(query)}?${params}`, { signal, headers: auth() });

    return (found.results ?? []).map(row);
  },

  async files(id, { signal, http }) {
    const m = row(await http.json(`${api()}/model/${encodeURIComponent(id)}`, { signal, headers: auth() }));

    if (typeof m.download !== 'string') throw new Error(`${m.name ?? id} has no glb download`);

    return {
      files: [{ path: 'source.glb', url: m.download }],
      meta: { name: m.name, license: m.license, authors: m.authors, url: m.url, polycount: m.polycount, size: null, resolution: null, attribution: m.attribution }
    };
  }
};
