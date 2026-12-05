---
type: command
weight: 2
timeout_seconds: 300
---

ls models/*/source.json >/dev/null 2>&1 && ls public/models/*.glb >/dev/null 2>&1 && "$FORGE" bake --check
