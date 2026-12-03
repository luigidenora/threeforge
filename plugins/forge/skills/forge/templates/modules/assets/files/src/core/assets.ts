import { type Group, LoaderUtils, type Texture } from 'three';
import { GLTFLoader, type GLTFLoaderPlugin, type GLTFParser } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { DisposeBag } from './dispose-bag';
import type { AppRenderer } from './renderer';

/**
 * One loader pipeline for the whole app: glTF with Meshopt-compressed geometry and KTX2 (Basis)
 * textures. The Basis transcoder is copied to public/basis by `npm install` (scripts/copy-decoders.mjs).
 * Compress models before shipping: npx @gltf-transform/cli optimize in.glb out.glb --compress meshopt --texture-compress ktx2
 */
export class Assets {
  private readonly _gltf: GLTFLoader;
  private readonly _ktx2: KTX2Loader;
  /** Textures by image URL and sampler, across every file this pipeline loads. */
  private readonly _textures = new Map<string, Promise<Texture>>();

  public constructor(renderer: AppRenderer, disposables: DisposeBag) {
    this._ktx2 = new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`).detectSupport(renderer);
    this._gltf = new GLTFLoader().setKTX2Loader(this._ktx2).setMeshoptDecoder(MeshoptDecoder);
    this._gltf.register((parser) => sharedTextures(parser, this._textures));
    disposables.add(this._ktx2);
  }

  /** Loads a glTF scene. The caller adds it to the scene and registers its resources for disposal. */
  public async loadModel(url: string): Promise<Group> {
    const gltf = await this._gltf.loadAsync(url);

    return gltf.scene;
  }
}

/**
 * `forge bake` writes each image once, by content (public/models/textures/<hash>.png), and every model that uses it
 * points at the same file. This plugin hands every model the same Texture for the same URL and sampler, so a kit's
 * leaves are downloaded, decoded and uploaded to the GPU once instead of once per model. Embedded images and
 * extension textures (KTX2, WebP) take GLTFLoader's own path.
 */
function sharedTextures(parser: GLTFParser, cache: Map<string, Promise<Texture>>): GLTFLoaderPlugin {
  return {
    name: 'forge_shared_textures',
    loadTexture(textureIndex: number): Promise<Texture> | null {
      const json = parser.json as { textures?: TextureDef[]; images?: { uri?: string }[]; samplers?: unknown[] };
      const textureDef = json.textures?.[textureIndex];

      if (textureDef === undefined || textureDef.source === undefined || textureDef.extensions !== undefined) return null;

      const uri = json.images?.[textureDef.source]?.uri;

      if (uri === undefined || uri.startsWith('data:')) return null;

      const key = `${LoaderUtils.resolveURL(uri, parser.options.path)}|${JSON.stringify(json.samplers?.[textureDef.sampler ?? -1] ?? null)}`;
      let texture = cache.get(key);

      if (texture === undefined) {
        texture = parser.loadTextureImage(textureIndex, textureDef.source, parser.textureLoader);
        // A failed load is not cached: the next model tries again.
        texture.catch(() => cache.delete(key));
        cache.set(key, texture);
      }

      return texture;
    }
  };
}

interface TextureDef {
  readonly source?: number;
  readonly sampler?: number;
  readonly extensions?: unknown;
}
