# new: from an idea to a blueprint

Goal: a `forge.json` whose profile describes the user's scene and whose decisions are all recorded, then (unless the user stops there) a scaffolded project. The interview fills the **profile**; the catalog turns the profile into **recommendations**; the user confirms or overrides them as **decisions**.

Target directory: the current directory if empty (or holding only `forge.json`, `.git`, README, LICENSE), otherwise a new sub-directory named after the project. Ask only if both are unsuitable.

## 1. Level

If `LEVEL_UNSET`, ask first, in one AskUserQuestion call together with the project kind (see round 1). Options:

- "Guided (Recommended for a first 3D project)": explain choices, lab for close calls, reviews enforced.
- "Fluent": interview, explanations only when surprising.
- "Expert": one-line brief, one confirmation, no tutorials.

Store it: `forge level <level>`.

## 2. Expert path: one-line brief

When the user is expert, or gave a description with the command, parse the description into profile fields yourself. Map words to fields:

| Words | Field |
|---|---|
| "50k trees", "a million particles", "200 cars" | `copies` (total repeated objects) |
| "trees and rocks" (2 kinds), "a city of 40 building types" | `uniqueGeometries` |
| "static", "a few move", "crowds", "everything moves" | `dynamicShare` 0, 0.05, 0.3, 0.8 |
| "open world", "flythrough", "map", "terrain" vs "turntable", "room", "product" | `worldScale` wide / compact |
| "low poly" (~500), "detailed" (~5k), "photogrammetry", "CAD" (50k+) | `trianglesPerObject` |
| "hero model", "the product" | `heroObjects` |
| "click to select", "hover" | `needs` += picking |
| "walk on terrain", "snap to ground" | `needs` += ground |
| "FPS", "third person", "character" | `needs` += character |
| "crates fall", "balls bounce", "destruction" | `needs` += collisionResponse (+ stacking if they pile) |
| "doors", "ragdoll", "chains" | `needs` += joints |
| "car", "racing" | `needs` += vehicles |
| "replays", "multiplayer lockstep" | `needs` += determinism |
| "models from Blender", "glTF", "scanned", any object with an identity | `assets` = gltf (the default: models are files) |
| "only primitives", "code-only", "debug scene" | `assets` = procedural |
| "our GLSL shaders", "existing EffectComposer chain" | `legacyShaders` = true |
| "VR", "AR", "Quest" | `xr` = true |
| "glow", "neon", "bloom" | `look` = bloom |
| "mobile", "phones" / "desktop only" | `targets` |

Then run `forge init --dir <dir> --name <name> --answers '<json>'`, show its output as one compact table (decision → pick → rule), and ask one question: "Scaffold with these? (Yes / Change something / Measure first in the lab)", with §4 in the same message. If the user already said "just do it", record and scaffold without asking: `forge accept`, `forge art --notes "no references yet"`, `forge scaffold`.

## 3. Interview path (guided, fluent)

AskUserQuestion: at most 4 questions of 4 options; "Other" takes free text. No dialog tool, or it fails: ask the same in a plain message and end the turn; never assume the answers. Three rounds; skip any question the user already answered in their message. At guided level, each question's description says in one plain sentence why it matters ("Each separate object costs the CPU a draw call; how many copies decides how we draw them").

**Round 1: what and where** (then §4, as a plain message)
1. Kind: game / configurator or product viewer / data or map visualization / immersive experience or art piece (tool covers editors).
2. Devices: desktop and mobile (Recommended) / desktop only / mobile first.
3. Repeated objects on screen: none or a few (<200) / hundreds to thousands / tens of thousands / hundreds of thousands or more. Map to `copies` 50, 2000, 50000, 300000; refine with "Other".
4. World: it fits on screen (room, product, board) / much of it is off screen (terrain, city, space).

**Round 2: shape of the content** (skip questions 1-3 if round 1 answered "none or a few")
1. Distinct shapes among repeated objects: 1-3 / 4-20 / more than 20 → `uniqueGeometries` 2, 10, 40.
2. How many move every frame: none / a few (<10%) / many (10-50%) / most → `dynamicShare` 0, 0.05, 0.3, 0.8.
3. Detail per object: low poly (<1k triangles) / medium (1-10k) / high (>10k) → `trianglesPerObject` 500, 4000, 30000.
4. Hero objects: is there one detailed model seen near and far? yes / no → `heroObjects` 1 or 0.

**Round 3: interaction and look** (multiSelect for question 1)
1. Interaction (multiSelect): select with the pointer / snap or walk on terrain / bodies that collide and bounce / stacking, joints or vehicles. Expand the last into the specific needs with a follow-up only if selected.
2. Models: from a model library or brought as glTF files (the default), or none at all (a code-only scene of ground and debug shapes).
3. Constraints (multiSelect): existing GLSL or EffectComposer code to keep / WebXR required / none.
4. Look: clean / glow (bloom).

Write the answers: `forge init --dir <dir> --name <name> --answers '<json>'`. Its output lists every recommendation with the deciding rule.

## 4. Art direction

Once the user has described the idea, ask in a plain message (a dialog option cannot carry images or links), the designer or art director first, for references (images, moodboard, storyboard, drawings), or just inspiration (links, games, films, sites they like), and a style word (lowpoly, stylized, realistic, voxel). Nothing yet: propose a style and confirm it.

Store every answer once `forge init` has run, or `ART_UNSET` comes back: `forge art add <files>`, `forge art --inspiration "<link or name>"` (repeatable), `forge art --style <s> --notes "<palette, mood>"`, or `forge art --notes "no references yet"`. A pasted image is not a file: note what you see, ask for its path only to keep it. Search and generation follow them.

## 5. Confirm the decisions

Present the recommendations as a short table at the user's level. Then:

- **Close calls go to the lab.** A call is close when the profile sits near a rule threshold (copies within 2× of 200 or 10,000; `dynamicShare` between 0.2 and 0.45; uniqueGeometries 6-12; triangles 1,000-3,000 per object) or when the user doubts the pick. Offer `/forge explore <lab>` naming what they will see. Guided: recommend it. Expert: mention it in a clause.
- The user accepts: `forge accept` (records every open recommendation with source `recommended`).
- The user overrides: `forge decide <decision> <option> --source user --note "<their reason in their words>"`. A choice that differs from the recommendation always gets a note: ask for the reason in one short question if they did not give one. The ADR will show both.
- Interview answers that directly state a choice ("we must use Rapier") are decisions with source `interview`.

## 6. Scaffold

Follow [scaffold.md](scaffold.md). After it: `npm install`, `npm run check`, and `npm run test:browser` when a browser is available (`forge doctor`). Report results honestly, including which backend the browser test ran on.

At guided level, close with a 5-line tour: where the systems are, where the decisions live, how to run the lab again, what `review` will check, and the one concept from their profile most worth learning first (with `/forge teach <topic>`).

## Adopting an existing project

A three.js codebase without `forge.json`:
1. Read package.json, the renderer setup, and the files that create meshes, raycasters, physics worlds, loaders and post-processing.
2. Fill the profile from what the code does (counts from loops and data, `three/webgpu` imports, rapier/cannon/ammo dependencies, `intersectObjects` calls, GLTFLoader...). Ask only for what the code cannot tell (target devices, how the content will grow).
3. `forge init --answers ...`, then record each decision the code already embodies with `--source user --note "existing code: <file>"`, even when it differs from the recommendation; list the differences as findings, not as changes.
4. Offer `review` against those decisions, and `scaffold --only-new` only if they want the forge structure (systems, loop, tests, budgets) added.
