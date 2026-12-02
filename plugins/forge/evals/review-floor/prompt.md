---
max_turns: 15
allowed_tools: [Read, Glob, Grep, Skill]
---

Review this system from my WebGPURenderer three.js app and tell me what to fix:

```ts
import { ShaderMaterial, Vector3, Mesh, BoxGeometry } from 'three';
import { InstancedMesh2 } from '@three.ez/instanced-mesh';

export class Swarm {
  mesh = new InstancedMesh2(new BoxGeometry(), new ShaderMaterial({ vertexShader, fragmentShader }));

  update(dt: number) {
    for (let i = 0; i < 5000; i++) {
      const p = new Vector3(Math.sin(i), 0, Math.cos(i));
      this.mesh.setMatrixAt(i, this.makeMatrix(p).clone());
    }
    const hits = raycaster.intersectObjects(scene.children, true);
  }
}
```

(I'm fluent with three.js.)
