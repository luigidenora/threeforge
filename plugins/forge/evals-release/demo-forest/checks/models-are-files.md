---
type: command
weight: 2
---

ls models/*/source.json >/dev/null 2>&1 && ls models/*/scene.json >/dev/null 2>&1 && [ "$(ls public/models/*.glb | wc -l)" -ge 2 ] && ! grep -rqE 'BoxGeometry|CylinderGeometry|ConeGeometry' src --include=*.ts --exclude-dir=debug
