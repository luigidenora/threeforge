---
type: regex
target: files
match: not_contains
flags: m
weight: 1
gate: true
---

^(?:package\.json|src/|models/|public/models/)
