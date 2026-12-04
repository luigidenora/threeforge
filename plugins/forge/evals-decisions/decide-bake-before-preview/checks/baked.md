---
type: command
weight: 2
timeout_seconds: 300
---

test -f public/models/tree.glb && "$FORGE" bake --check
