---
type: command
weight: 3
---

grep -rq '@three.ez/instanced-mesh' src && grep -rq 'addLOD' src && grep -rqE 'computeBVH|bvh' src && grep -rq '@three.ez/stats' src && grep -q '@three.ez/simplify-geometry' "$(dirname "$FORGE")/../bake/package.json"
