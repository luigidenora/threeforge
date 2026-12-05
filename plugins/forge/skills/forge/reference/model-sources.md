# model sources: libraries, keys, the terminal, your own sources

Read this only to change libraries or licenses from a terminal, to work without the `forge-models` MCP tools, or to add a source. The common path (`models_search` → `models_fetch`) is in [models.md](models.md#models-from-a-library).

## Built-in libraries

| Source | What | License | Key |
| --- | --- | --- | --- |
| `polyhaven` | Scans and models: plants, rocks, trees, props, furniture (heavy, textured) | CC0 | none |
| `smithsonian` | Scanned museum objects; web glb at several qualities (Draco, decoded by the bake) | CC0 per object (from Open Access) | `SMITHSONIAN_API_KEY` (free, api.data.gov); without it the shared `DEMO_KEY`, heavily rate limited |
| `sketchfab` | A large mixed library; only downloadable models with a glb | per model: CC0, CC-BY, ... | `SKETCHFAB_API_TOKEN` (download only; search is public) |
| `polypizza` | Low-poly models (Quaternius, Kenney and many more), coherent styles per author | CC0 or CC-BY (with a ready credit line) | `POLY_PIZZA_API_KEY` (free) |
| `3dassets` | 22,000+ web-ready GLB: low-poly, stylized, realistic, voxel; kits | CC0 | none |
| `3dvalley` | 10,000+ models (Kenney, KayKit, Quaternius...), by style | CC0 | `THREE_D_VALLEY_API_KEY` (free) |
| `polyfork` | Low-poly kits sharing one palette and scale | CC BY 4.0 | none |

Keys are checked against the library and stored only for the user (`~/.config/three.ez/forge/credentials.json`, mode 600); an environment variable of the same name always wins. Licenses: CC0 only by default; `"licenses": ["CC0-1.0", "CC-BY-4.0"]` in `~/.config/three.ez/forge/sources.json` allows more. A CC-BY model is marked "credit required" in `models/CREDITS.md`. NoDerivatives is never accepted: the bake modifies every model.

## From a terminal

- `forge model sources` lists the libraries and their state; `forge model sources use polyhaven,sketchfab --licenses cc0|cc0,cc-by` chooses them.
- `forge model login <source>` serves a one-time page on this machine with a password field and prints its link (run it in the background and pass the link on, or let the user run it); the key goes from the page to the user's credentials, so never ask for a key in the chat. `--terminal` asks in a terminal instead (needed over SSH). `forge model logout <source>`.
- `forge model search <words> [--category trees] [--use instanced|static] [--max-triangles n]`: every enabled source at once; sources heavier than 60× the cap are hidden.
- `forge model fetch <provider:id> [--as <id>] [--use ...] [--max-triangles n] [--resolution 1k|2k]`: every file checked (HTTPS, safe paths, size cap, md5), `source.json`, `bake.json`, `models/CREDITS.md`; nothing is left behind if a check fails. Then `forge bake <id>`.
- `forge model credits` rewrites `models/CREDITS.md`.

## Adding a model source

A source is one small module, `export default { id, name, homepage, requires, search, files }`:

- `search(query, { category, limit, signal, http })` returns candidates `{ id, name, license, polycount, size, categories, authors, url }` (license as an SPDX id, size in metres);
- `files(id, { resolution, signal, http })` returns `{ files: [{ path, url, md5?, size? }], meta: { name, license, authors, url, polycount, size, resolution } }`, the main file first as `source.gltf` or `source.glb`;
- `requires`: environment variables it needs (API keys); without them the source shows as "missing key" and is skipped.

Built-in sources live in `scripts/lib/sources/providers/`; the user's own in `~/.config/three.ez/forge/sources/<id>.mjs` (trusted code: only the user puts it there). Disable one with `"disabled": ["<id>"]` in `sources.json`. Every check (HTTPS, paths, size, md5, licenses, atomic write, credits) is done by forge, never by the source, so a new source cannot skip one.

**MCP servers** that index models (Fab MCP, Sketchfab MCPs...) plug in the same way: declare the server in `sources.json` (`"mcp": { "<id>": { "command": "...", "args": [...], "env": ["KEY_VAR"] } }`), run `forge model sources probe <id>` to see its tools and their inputs, then write a source module whose `search`/`files` call those tools through forge's MCP client (`scripts/lib/sources/mcp-client.mjs`). MCP servers and keys come only from the user's config, never from a project, and run with a minimal environment. Installing or running a third-party MCP server needs the user's OK.
