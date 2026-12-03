import type { BufferGeometry, Material, Mesh, Object3D, Texture } from 'three';
import type { App } from './app';
import { Assets } from './assets';

/** One part of a baked model: its geometry at each LOD level it has, from LOD0, and the material it is drawn with. */
export interface ModelPart {
  readonly name: string;
  readonly levels: readonly BufferGeometry[];
  readonly material: Material | Material[];
}

/** A model baked by `forge bake` from models/<id>/ into public/models/<id>.glb. */
export interface BakedModel {
  readonly id: string;
  /** LOD0..n as they are in the file, ready for THREE.LOD; just the scene when the model has no levels. */
  readonly levels: readonly Object3D[];
  /** One entry per material, each with its geometries from LOD0 on (a part may have fewer levels than the model). */
  readonly parts: readonly ModelPart[];
}

interface PartBuilder {
  readonly name: string;
  readonly levels: (BufferGeometry | undefined)[];
  readonly material: Material | Material[];
}

const pipelines = new WeakMap<App, Assets>();
/** Resources already registered for disposal, per app: models share textures, each is disposed once. */
const registered = new WeakMap<App, Set<BufferGeometry | Material | Texture>>();
const LEVEL_NAME = /^LOD(\d+)$/;

function assetsFor(app: App): Assets {
  let assets = pipelines.get(app);

  if (assets === undefined) {
    assets = new Assets(app.renderer, app.disposables);
    pipelines.set(app, assets);
  }

  return assets;
}

export function modelUrl(id: string): string {
  return `${import.meta.env.BASE_URL}models/${id}.glb`;
}

function materialList(material: Material | Material[]): Material[] {
  return Array.isArray(material) ? material : [material];
}

function materialName(material: Material | Material[]): string {
  const list = materialList(material);
  let name = '';

  for (let i = 0, l = list.length; i < l; i++) name += i === 0 ? list[i].name : `+${list[i].name}`;

  return name;
}

/** LOD0..n in order, or the scene itself when the file has no levels. */
function levelsOf(scene: Object3D): Object3D[] {
  const byIndex = new Map<number, Object3D>();
  const children = scene.children;

  for (let i = 0, l = children.length; i < l; i++) {
    const match = LEVEL_NAME.exec(children[i].name);

    if (match !== null) byIndex.set(Number(match[1]), children[i]);
  }

  const levels: Object3D[] = [];

  for (let i = 0; ; i++) {
    const level = byIndex.get(i);

    if (level === undefined) break;
    levels.push(level);
  }

  return levels.length > 0 ? levels : [scene];
}

function meshesOf(root: Object3D): Mesh[] {
  const meshes: Mesh[] = [];

  root.traverse((object) => {
    if ((object as Partial<Mesh>).isMesh === true) meshes.push(object as Mesh);
  });

  return meshes;
}

function texturesOf(material: Material): Texture[] {
  const textures: Texture[] = [];
  const values: unknown[] = Object.values(material);

  for (let i = 0, l = values.length; i < l; i++) {
    const value = values[i] as Partial<Texture> | null;

    if (value !== null && typeof value === 'object' && value.isTexture === true) textures.push(value as Texture);
  }

  return textures;
}

/**
 * Loads a baked model. It only references what the file holds: merging, simplifying and compressing happened once,
 * in `forge bake`, never here. Every geometry, material and texture is registered in `app.disposables` once; a
 * texture shared with models loaded before (the same image file) is the same object, not a copy.
 * A missing file means the model was never baked: run `forge bake`.
 */
export async function loadBakedModel(app: App, id: string): Promise<BakedModel> {
  let scene: Object3D;

  try {
    scene = await assetsFor(app).loadModel(modelUrl(id));
  } catch (error) {
    throw new Error(`Model "${id}" could not be loaded from ${modelUrl(id)}: bake it with \`forge bake ${id}\`.`, { cause: error });
  }

  const levels = levelsOf(scene);
  const parts: PartBuilder[] = [];
  const partIndex = new Map<string, number>();
  const owned: (BufferGeometry | Material | Texture)[] = [];
  const own = (resource: BufferGeometry | Material | Texture): void => {
    if (!owned.includes(resource)) owned.push(resource);
  };

  for (let level = 0, ll = levels.length; level < ll; level++) {
    const meshes = meshesOf(levels[level]);

    for (let m = 0, ml = meshes.length; m < ml; m++) {
      const mesh = meshes[m];
      const key = materialName(mesh.material);
      let index = partIndex.get(key);

      if (index === undefined) {
        if (level > 0) continue;
        index = parts.length;
        partIndex.set(key, index);
        parts.push({ name: key, levels: [], material: mesh.material });
      }

      parts[index].levels[level] = mesh.geometry;
      own(mesh.geometry);

      const materials = materialList(mesh.material);

      for (let i = 0, l = materials.length; i < l; i++) {
        own(materials[i]);

        const textures = texturesOf(materials[i]);

        for (let t = 0, tl = textures.length; t < tl; t++) own(textures[t]);
      }
    }
  }

  let done = registered.get(app);

  if (done === undefined) {
    done = new Set();
    registered.set(app, done);
  }

  for (let i = 0, l = owned.length; i < l; i++) {
    if (done.has(owned[i])) continue;
    done.add(owned[i]);
    app.disposables.add(owned[i]);
  }

  const result: ModelPart[] = [];

  for (let p = 0, pl = parts.length; p < pl; p++) {
    const part = parts[p];
    const geometries: BufferGeometry[] = [];

    // A part the bake simplified away at a far level simply has fewer levels: its last one stays drawn farther out.
    // Never repeat a geometry: InstancedMesh2 refuses the same geometry twice in one LOD list.
    for (let level = 0, ll = levels.length; level < ll; level++) {
      const geometry = part.levels[level];

      if (geometry === undefined || geometry === geometries[geometries.length - 1]) break;
      geometries.push(geometry);
    }

    result.push({ name: part.name, levels: geometries, material: part.material });
  }

  return { id, levels, parts: result };
}
