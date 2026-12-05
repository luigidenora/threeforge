/**
 * Smithsonian 3D (3d.si.edu): museum objects scanned by the Smithsonian, many released CC0 through Open Access.
 * The 3D API lists each package's web glb files at several qualities (the triangle count is in the file name); the Open
 * Access API says whether a package is CC0. Keys come from api.data.gov (SMITHSONIAN_API_KEY, free); without one the
 * shared DEMO_KEY is used, which is heavily rate limited. The glb files are Draco-compressed: the bake decodes them.
 */
const api3d = () => (process.env.THREE_EZ_FORGE_SMITHSONIAN_3D_API ?? 'https://3d-api.si.edu').replace(/\/$/, '');
const apiOa = () => (process.env.THREE_EZ_FORGE_SMITHSONIAN_OA_API ?? 'https://api.si.edu').replace(/\/$/, '');
const key = () => process.env.SMITHSONIAN_API_KEY || 'DEMO_KEY';

/** Triangles from a file name like fossil-whale-20k-512-thumb.glb. */
export function trianglesFromName(uri) {
  const m = /-(\d+(?:\.\d+)?)(k|m)-/i.exec(uri);

  return m === null ? null : Math.round(Number(m[1]) * (m[2].toLowerCase() === 'm' ? 1e6 : 1e3));
}

async function packages(http, query, signal) {
  const params = new URLSearchParams({ q: query, file_type: 'glb', rows: '100', api_key: key() });
  const found = await http.json(`${api3d()}/api/v1.0/content/file/search?${params}`, { signal });
  const byPackage = new Map();

  for (const row of found.rows ?? []) {
    const c = row.content ?? {};

    if (c.file_type !== 'glb' || typeof c.model_url !== 'string') continue;

    const id = c.model_url.replace(/^3d_package:/, '');

    if (!byPackage.has(id)) byPackage.set(id, { id, title: row.title, files: [] });
    byPackage.get(id).files.push({ url: c.uri, quality: c.quality, triangles: trianglesFromName(c.uri ?? '') });
  }

  return [...byPackage.values()];
}

async function openAccess(http, id, signal) {
  const params = new URLSearchParams({ q: `3d_package:${id}`, rows: '1', api_key: key() });
  const found = await http.json(`${apiOa()}/openaccess/api/v1.0/search?${params}`, { signal });
  const row = found.response?.rows?.[0];
  const d = row?.content?.descriptiveNonRepeating ?? {};

  return { access: d.metadata_usage?.access ?? null, link: d.record_link ?? `https://3d-api.si.edu/voyager/3d_package:${id}`, unit: d.data_source ?? 'Smithsonian Institution' };
}

/** The highest-detail web glb a reasonable reduction (at most 4×) can bring to the cap, else the lightest one. */
export function pickFile(files, cap) {
  const known = files.filter((f) => typeof f.triangles === 'number').sort((a, b) => a.triangles - b.triangles);

  if (known.length === 0) return files[0] ?? null;

  const fitting = known.filter((f) => f.triangles <= cap * 4);

  return fitting.length > 0 ? fitting[fitting.length - 1] : known[0];
}

export default {
  id: 'smithsonian',
  name: 'Smithsonian 3D',
  homepage: 'https://3d.si.edu',
  styles: ['realistic'],
  requires: [],
  keyName: 'SMITHSONIAN_API_KEY',
  keyUrl: 'https://api.data.gov/signup/',
  keyHelp: 'Sign up at api.data.gov (free): the key arrives by email. Optional: without it the shared, rate-limited DEMO_KEY is used.',

  async validate(apiKey, { http, signal }) {
    await http.json(`${api3d()}/api/v1.0/content/file/search?${new URLSearchParams({ q: 'fossil', rows: '1', api_key: apiKey })}`, { signal });

    return 'ok';
  },
  status: () => (process.env.SMITHSONIAN_API_KEY ? null : 'using the shared DEMO_KEY (rate limited): set SMITHSONIAN_API_KEY, free at api.data.gov'),

  async search(query, { limit = 8, signal, http }) {
    const found = (await packages(http, query, signal)).slice(0, limit);
    // License per package from Open Access: one request each, in parallel.
    const licenses = await Promise.all(found.map((p) => openAccess(http, p.id, signal).catch(() => ({ access: null }))));

    return found.map((p, i) => {
      const lightest = pickFile(p.files, 0);

      return {
        id: p.id,
        name: p.title,
        license: licenses[i].access === 'CC0' ? 'CC0-1.0' : licenses[i].access === null ? null : 'LicenseRef-Smithsonian-usage-conditions',
        polycount: lightest?.triangles ?? null,
        size: null,
        categories: ['museum object'],
        authors: [licenses[i].unit ?? 'Smithsonian Institution'],
        url: licenses[i].link ?? `https://3d-api.si.edu/voyager/3d_package:${p.id}`
      };
    });
  },

  async files(id, { maxTriangles = 40000, signal, http }) {
    const [found, oa] = await Promise.all([packages(http, `3d_package:${id}`, signal), openAccess(http, id, signal)]);
    const pkg = found.find((p) => p.id === id) ?? (await packages(http, id, signal)).find((p) => p.id === id);

    if (pkg === undefined) throw new Error(`no web glb for Smithsonian package ${id}`);

    const file = pickFile(pkg.files, maxTriangles);

    return {
      files: [{ path: 'source.glb', url: file.url }],
      meta: { name: pkg.title, license: oa.access === 'CC0' ? 'CC0-1.0' : 'LicenseRef-Smithsonian-usage-conditions', authors: [oa.unit], url: oa.link, polycount: file.triangles, size: null, resolution: file.quality ?? null }
    };
  }
};
