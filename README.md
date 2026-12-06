# three.ez AI plugins

Plugins that make AI coding agents good at three.js / WebGPU. The first one is **forge**: describe the 3D app you want, and your agent picks the right techniques with evidence, generates a solid TypeScript project on the [three.ez](https://www.npmjs.com/org/three.ez) libraries, finds or makes the 3D models, and reviews and tests what it builds.

Works in Claude Code, Codex and any agent that reads skills (opencode, Cursor, Gemini CLI, Amp, Copilot CLI...). **Alpha**: [0.1.0-alpha.3](https://github.com/luigidenora/threeforge/releases/tag/v0.1.0-alpha.3).

## What forge does for you

- **Decisions with evidence.** Renderer (WebGPU or WebGL2), how to draw thousands of objects (`InstancedMesh2`, `BatchedMesh`), culling, LOD, BVH queries or a physics engine: each choice comes with the rule behind it, recorded in `forge.json`.
- **A lab that measures.** When a choice is close, a local page compares the alternatives live on your machine and writes your pick back.
- **A project that is right from the start.** Strict TypeScript, Vite, `@three.ez/instanced-mesh`, `@three.ez/stats`, an app core with ordered systems, unit tests, a browser test with draw-call and triangle budgets, and one ADR per decision.
- **Real models, not boxes.** Models come from free libraries (Poly Haven, 3dassets.dev, 3D Valley, Sketchfab, Poly Pizza, Polyfork, Smithsonian 3D) in the style of your project, shown to you with a preview before you pick, or from your own glTF files, then baked once into compressed `.glb` files with LOD levels from `@three.ez/simplify-geometry`. Only Node is needed.
- **It checks its own work.** A detector after every edit, a review against your decisions, test writing, a performance audit and a release judge.
- **It explains as much as you want.** Guided, fluent or expert: the level changes how much it explains, not how much it does.

## Install

Needs Node.js >= 22. Pick your agent:

| Agent | Install | You get |
| --- | --- | --- |
| **Claude Code** | `claude plugin marketplace add luigidenora/threeforge`<br>`claude plugin install forge@three.ez` | skill, hooks, agents, models MCP |
| **Codex** | `codex plugin marketplace add luigidenora/threeforge`<br>`codex plugin add forge@three-ez` | skill, models MCP |
| **Any other agent** | `npx skills add luigidenora/threeforge` | the skill, with its own CLI |

forge tells you when a newer version is out: at most once a day it reads the latest release on GitHub (nothing about you or your project is sent) and, once per version, your agent mentions it with the command to run. It never updates itself. On Claude Code you can let the harness do it: `/plugin` → Marketplaces → three.ez → turn auto-update on (off by default for marketplaces outside Anthropic's). The commands: `claude plugin marketplace update three.ez && claude plugin update forge@three.ez` (then restart), `codex plugin marketplace upgrade three-ez && codex plugin add forge@three-ez`, or `npx skills update forge`. Turn the check off with `THREE_EZ_FORGE_NO_UPDATE_CHECK=1`.

## Try it in 20 minutes

Open your agent in an empty folder (`mkdir my-forest && cd my-forest`) and follow a typical first session. Type the prompts as they are, or in your own words.

**1. Start.** Type `/forge` (or, without slash commands, *"I want to build a three.js app with forge"*). You get a short menu that suggests `/forge new`. The first time it also asks your level: say *"I'm new to 3D"* to see the guided mode.

**2. Describe your idea.**

> I want a forest with about 5,000 trees to explore on foot, and it should run well on a phone.

It asks a few questions (how many objects, how big the world, mobile or not), then shows its picks, each with the reason: WebGPU renderer, `InstancedMesh2` for the trees, culling, LOD, BVH to walk on the ground. Check that `forge.json` appears and that the picks fit your scene.

**3. See the trade-offs (optional).**

> I'm not sure about culling, can you show me?

A local page opens in your browser and compares the options live, with measurements. Your choice is written back to `forge.json`.

**4. Generate the project.**

> OK, generate the project.

You get the full project; `npm install` and `npm run check` pass. Run `npm run dev` and open the link: a working scene.

**5. Add real models.**

> Replace the placeholder trees with real ones.

The look was asked when you described the idea: reference images, a storyboard, drawings, inspiration or just a style word (low-poly, stylized, realistic, voxel), kept in the project with `forge art`. It searches the free libraries you have enabled at once, ranked by your words and that style (no key needed for most), and shows you a few candidates, each with a link and a preview image where the library has one. Pick one: it downloads, bakes into `public/models/` and loads the file in the scene. It should use `.glb` files, never trees built from cubes and cylinders in code. If nothing fits, it can generate one from a picture (your reference or drawing) with [3D Valley](https://3dvalley.com) (experimental: not yet run with a live key): it shows you the price first (from 5 credits, $0.05) and spends only on your yes. No Python.

**6. Review and test.**

> Review the code, then write the tests.

You get the fixes it applied, then `npm test` and `npm run test:browser` with draw calls and triangles checked against the budgets, and the backend they ran on (WebGPU or WebGL2).

**Tell us how it went**: were the questions clear, did the picks make sense for your scene, where did it get stuck (with the exact message)? [Open an issue](https://github.com/luigidenora/threeforge/issues).

## Known limits of the alpha

- Trees from model libraries can bake badly (one reduction ratio for every part; needles mistaken for leaf cards).
- The lab needs a browser; it has no headless mode.
- `needs: ground` is not used by the generator yet; `forge init` replaces invalid answers without a warning.

The full command list, the models pipeline and the layout are in [plugins/forge](plugins/forge).

---

# For contributors

## Naming standard

One repository and one npm package hold every plugin, so the whole `@three.ez/*` npm scope stays free for libraries.

| Level | Rule | Example |
| --- | --- | --- |
| Repository | `threeforge`, one plugin per folder | `plugins/forge/`, later `plugins/instanced-mesh/` |
| npm | one package for everything: `@three.ez/ai-plugins` | never `@three.ez/forge` or `@three.ez/plugin` |
| Marketplace | `three.ez` | `claude plugin marketplace add luigidenora/threeforge` |
| Library plugin | the library's npm name without the scope | `instanced-mesh@three.ez` is the AI companion of `@three.ez/instanced-mesh` |
| Cross-library plugin | a name no three.ez library uses or will use | `forge@three.ez` |
| Plugin version | library plugins follow the library version they describe; cross-library plugins have their own semver | `instanced-mesh` 1.0.0-beta.1, `forge` 0.1.0 |
| Release tag | `v<version>` while forge is the only plugin, made by CI when `main` carries a new version (`npm run release`); `<plugin>--v<version>` (`claude plugin tag`) once a second plugin ships | `v0.1.0-alpha.2` |

Plugin names are kebab-case (Claude Code refuses anything else), which is why the scope lives in the marketplace name: `forge@three.ez`. "ai" rather than "claude" because skills (SKILL.md) are portable to other agents.

## Adding a plugin

1. `plugins/<name>/.claude-plugin/plugin.json` with `name` following the standard above, `version`, `description`, `license`.
2. Its skills, agents and hooks inside `plugins/<name>/`; a README and a LICENSE (marketplace installs copy only the plugin folder).
3. An entry in `.claude-plugin/marketplace.json` with `"source": "./plugins/<name>"`.
4. Tests under `plugins/<name>/skills/<skill>/scripts/test/*.test.mjs` (run by `npm test`) and eval cases under `plugins/<name>/evals/`.
5. `npm run validate` and `npm test` must pass.

## Tests, CI and evals

- **CI** (`.github/workflows/ci.yml`, free, no model calls): unit tests, plugin manifests, the lab build, a real Construct bake of the shipped starter models, and five generated projects (`tools/ci/profiles.json`) through `npm run check`, the browser tests, the detector and `forge bake --check`. Run one profile locally with `npm run ci:scaffold -- instanced-lod`.
- **AI evals** (local, never in CI): the same cases scored every night by opencode with a free model and by Claude Code on subscription quota nobody was using, each version compared with the previous one with a confidence interval. See [tools/evals/README.md](tools/evals/README.md).

A library plugin states the library version it targets and is updated with the library: an API change without a plugin update ships wrong guidance.

## Develop

```sh
npm test            # every plugin's node:test suites
npm run validate    # marketplace manifest and every plugin
```

## License

MIT
