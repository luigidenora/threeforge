#!/usr/bin/env node
// Rebakes the starter models shipped in the templates, one file per decision variant that changes the bake.
// Run after changing a starter scene, bake/bake.mjs, bake/package-lock.json or the pinned Construct:
//   node scripts/dev/bake-templates.mjs
// scripts/test/bake.test.mjs fails while a shipped file is stale.
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { bake } from '../lib/bake.mjs';
import { TEMPLATE_BAKES } from '../lib/template-bakes.mjs';

for (const target of TEMPLATE_BAKES) {
  const root = mkdtempSync(join(tmpdir(), 'forge-bake-templates-'));

  try {
    cpSync(target.source, join(root, 'models', target.id), { recursive: true });

    const [result] = bake(root, { force: true, picks: target.picks, log: (m) => console.error(m) });

    if (result.outcome !== 'baked') throw new Error(`${target.id} (${JSON.stringify(target.picks)}): ${result.reason}`);

    mkdirSync(dirname(target.output), { recursive: true });
    copyFileSync(join(root, 'public', 'models', `${target.id}.glb`), target.output);
    console.log(`${target.id} ${JSON.stringify(target.picks)}: ${result.levels.map((l) => l.triangles).join(' → ')} triangles, ${result.bytes} bytes${result.sharedTextures?.length ? ` + ${result.sharedTextures.length} texture(s)` : ''}${result.notes.length > 0 ? `\n  ${result.notes.join('\n  ')}` : ''}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
