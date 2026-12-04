---
type: command
weight: 2
---

test -f forest/forge.json && grep -q '"copies": 80000' forest/forge.json && cd forest && "$FORGE" context | grep -q 'Directives:'
