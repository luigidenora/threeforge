# Assets: glTF, Meshopt, KTX2

- **glTF/GLB** is the delivery format. One shared `GLTFLoader` for the app, configured once.
- **Meshopt** (`EXT_meshopt_compression`): compressed vertex/index data, fast to decode, works with quantization. Loader: `setMeshoptDecoder(MeshoptDecoder)` from `three/addons/libs/meshopt_decoder.module.js`. Draco compresses smaller but decodes slower and needs its own WASM decoder.
- **KTX2 / Basis Universal**: textures that stay compressed on the GPU (BCn, ASTC, ETC2 chosen per device), cutting VRAM 4-8× compared with PNG/JPEG decoded to RGBA. `KTX2Loader().setTranscoderPath('/basis/').detectSupport(renderer)` after the renderer is initialized. The generated project copies the transcoder to `public/basis` on `npm install`.
- **Pipeline**: `npx @gltf-transform/cli optimize in.glb out.glb --compress meshopt --texture-compress ktx2` (dedup, prune, weld, quantize, compress). Re-run it whenever source assets change; keep sources out of `public/`.
- **Color spaces**: base color and emissive maps are sRGB; normal, roughness/metalness and AO maps are linear. glTF loaders set this correctly; hand-made textures need `texture.colorSpace = SRGBColorSpace` when they hold color.
- **Disposal**: a loaded scene owns geometries, materials and textures. When it leaves, traverse once (not per frame) and dispose them, or register them in `app.disposables`. Shared materials are disposed once.
- **Instancing loaded models**: `createInstancedMesh2From` (@three.ez/instanced-mesh) converts a mesh into an InstancedMesh2; for multi-part models create one InstancedMesh2 per part geometry.
