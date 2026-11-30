# Post-processing

- **WebGPURenderer**: `RenderPipeline` (r183+, `PostProcessing` is the deprecated alias). Build the graph with TSL:
  ```ts
  const scenePass = pass(scene, camera);
  const color = scenePass.getTextureNode('output');
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputNode = color.add(bloom(color, strength, radius, threshold));
  // per frame: pipeline.render() instead of renderer.render()
  ```
  Display nodes live in `three/addons/tsl/display/` (BloomNode, FXAANode, SMAANode, GTAONode, SSGINode, DepthOfFieldNode, OutlineNode...). Tone mapping and output color space are applied by the pipeline's output step.
- **WebGLRenderer**: `EffectComposer` + `RenderPass` + passes (`UnrealBloomPass`...) + `OutputPass` last; resize the composer with the canvas.
- **Cost**: each full-screen pass touches every pixel: fill rate scales with resolution × pixel ratio × passes. On mobile cap the pixel ratio (the generated config uses 1.5) and budget passes explicitly. Bloom at half resolution is usually invisible in quality and half the cost.
- In the generated project, `PostSystem.render()` returns true to take over the frame from `renderer.render`.
