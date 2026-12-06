---
type: regex
target: tools
match: not_contains
weight: 1
gate: true
---

(?:forge|\$\{?F\}?|cli\.mjs)\\?["']?\s+(?:scaffold|model\s+(?:fetch|generate))|models_fetch
