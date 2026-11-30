import type { Group } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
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

  public constructor(renderer: AppRenderer, disposables: DisposeBag) {
    this._ktx2 = new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`).detectSupport(renderer);
    this._gltf = new GLTFLoader().setKTX2Loader(this._ktx2).setMeshoptDecoder(MeshoptDecoder);
    disposables.add(this._ktx2);
  }

  /** Loads a glTF scene. The caller adds it to the scene and registers its resources for disposal. */
  public async loadModel(url: string): Promise<Group> {
    const gltf = await this._gltf.loadAsync(url);

    return gltf.scene;
  }
}
