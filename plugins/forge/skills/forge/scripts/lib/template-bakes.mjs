import { join } from 'node:path';
import { TEMPLATES_DIR } from './paths.mjs';

const INSTANCED = join(TEMPLATES_DIR, 'modules', 'instanced');
const LOD = join(TEMPLATES_DIR, 'modules', 'lod');
// The starter models' sources stay in the forge repo (templates/starter-models/), never in a generated project:
// a new project carries only the baked files, so nothing in it needs Construct or Python.
const TREE = join(TEMPLATES_DIR, 'starter-models', 'starter-tree');
const HERO = join(TEMPLATES_DIR, 'starter-models', 'starter-hero');

/**
 * The starter models the templates ship baked, one entry per decision variant whose bake differs. The scaffold
 * copies the file of the variant it picks, so a new project starts with every model fresh.
 */
export const TEMPLATE_BAKES = [
  // files@lod=instanced-lod sorts after files@assets=gltf, so its file wins when both variants apply.
  { id: 'starter-tree', source: TREE, picks: { lod: 'none' }, output: join(INSTANCED, 'files@assets=gltf', 'public', 'models', 'starter-tree.glb') },
  { id: 'starter-tree', source: TREE, picks: { lod: 'instanced-lod' }, output: join(INSTANCED, 'files@lod=instanced-lod', 'public', 'models', 'starter-tree.glb') },
  { id: 'starter-hero', source: HERO, picks: { lod: 'object-lod' }, output: join(LOD, 'files@lod=object-lod', 'public', 'models', 'starter-hero.glb') }
];
