# three.ez AI plugins

Skills, agents and tools that help AI coding agents build three.js / WebGPU apps with the three.ez libraries. Published as one Claude Code marketplace, `three.ez`, and (optionally) one npm package, `@three.ez/ai-plugins`.

| Plugin | Install | What it does |
| --- | --- | --- |
| [forge](plugins/forge) | `forge@three.ez` | Decide, scaffold, review and teach three.js / WebGPU apps: interview, a local lab that measures the trade-offs, a project generator, review/test/eval agents |

## Install

Needs Node.js >= 22. Pick your agent:

**Claude Code** (skill, hooks, agents, models MCP):

```sh
claude plugin marketplace add luigidenora/threeforge
claude plugin install forge@three.ez
```

**Codex** (skill and models MCP):

```sh
codex plugin marketplace add luigidenora/threeforge
codex plugin add forge@three-ez
```

**Any other agent** (opencode, Cursor, Gemini CLI, Amp, Copilot CLI...: the skill, which carries its own CLI):

```sh
npx skills add luigidenora/threeforge
```

Then ask your agent for a three.js app, or type `/forge` where slash commands exist. Try a plugin for one session without installing: `claude --plugin-dir plugins/<name>`.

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
| Release tag | `<plugin>--v<version>` (`claude plugin tag plugins/<name>`) | `forge--v0.1.0` |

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
