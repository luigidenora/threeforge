import { BatchedMesh, InstancedMesh, Mesh, MeshStandardMaterial } from 'three/webgpu';
import { InstancedMesh2 } from '@three.ez/instanced-mesh';
import { clearScene, composeInstance, PALETTE, propGeometries, scatter, scratchMatrix, stageSet, variation } from './common.js';

const MESH_CAP = 20000;

function fieldSize(count) {
  return Math.max(60, Math.sqrt(count) * 4.5);
}

export default {
  id: 'instancing',
  title: { it: 'Tante copie dello stesso oggetto', en: 'Many copies of the same object' },
  question: {
    it: 'Mesh singole, InstancedMesh, InstancedMesh2 o BatchedMesh? Cambia numero e varietà e guarda draw call e CPU.',
    en: 'Single meshes, InstancedMesh, InstancedMesh2 or BatchedMesh? Change count and variety and watch draw calls and CPU.'
  },
  approaches: [
    { id: 'meshes', label: { it: 'Mesh singole', en: 'Single meshes' }, choose: [['repetition', 'meshes']] },
    { id: 'instanced', label: { it: 'InstancedMesh', en: 'InstancedMesh' }, choose: null },
    { id: 'im2', label: { it: 'InstancedMesh2', en: 'InstancedMesh2' }, choose: [['repetition', 'instanced-mesh2']] },
    { id: 'batched', label: { it: 'BatchedMesh', en: 'BatchedMesh' }, choose: [['repetition', 'batched-mesh']] }
  ],
  defaultApproach: 'im2',
  params: [
    { id: 'count', kind: 'range', min: 100, max: 200000, log: true, default: 5000, profile: 'copies', rebuild: true, label: { it: 'Copie', en: 'Copies' } },
    { id: 'variety', kind: 'range', min: 1, max: 7, step: 1, default: 1, profile: 'uniqueGeometries', rebuild: true, label: { it: 'Geometrie diverse', en: 'Distinct geometries' } },
    { id: 'dynamic', kind: 'range', min: 0, max: 1, step: 0.05, default: 0, profile: 'dynamicShare', format: 'pct', label: { it: 'In movimento', en: 'Moving' } }
  ],
  columns: ['cpu', 'calls', 'tris'],
  view: (p) => ({ size: fieldSize(p.count), orbit: { distance: fieldSize(p.count) * 0.75, height: fieldSize(p.count) * 0.45 } }),
  insight: {
    it: `<p>Ogni <b>Mesh</b> è una draw call: la CPU prepara stato e buffer per ciascuna. Oltre qualche migliaio di oggetti il collo di bottiglia è la CPU, non la GPU.</p>
<ul>
<li><b>InstancedMesh</b>: una draw call per geometria, ma l'oggetto è uno solo, quindi niente culling per istanza e ogni modifica ricarica tutto il buffer.</li>
<li><b>InstancedMesh2</b>: una draw call per geometria, culling per istanza, aggiornamenti parziali dei buffer, LOD.</li>
<li><b>BatchedMesh</b>: geometrie diverse nello stesso oggetto. Su WebGL2 usa il multi-draw: poche draw call. Sul backend WebGPU nativo il multi-draw non esiste ancora e diventa una draw per istanza visibile: guarda il badge in alto e la colonna Draw call.</li>
</ul>
<p>Prova: 50.000 copie, 1 geometria → InstancedMesh2. 7 geometrie con poche copie ciascuna → BatchedMesh su WebGL2; su WebGPU confronta le draw call prima di sceglierlo.</p>`,
    en: `<p>Each <b>Mesh</b> is one draw call: the CPU prepares state and buffers for each. Past a few thousand objects the bottleneck is the CPU, not the GPU.</p>
<ul>
<li><b>InstancedMesh</b>: one draw call per geometry, but it is a single object, so no per-instance culling and any change re-uploads the whole buffer.</li>
<li><b>InstancedMesh2</b>: one draw call per geometry, per-instance culling, partial buffer updates, LOD.</li>
<li><b>BatchedMesh</b>: different geometries in one object. On WebGL2 it uses multi-draw: few draw calls. On the native WebGPU backend multi-draw does not exist yet and it becomes one draw per visible instance: check the badge at the top and the Draw calls column.</li>
</ul>
<p>Try: 50,000 copies, 1 geometry → InstancedMesh2. 7 geometries with few copies each → BatchedMesh on WebGL2; on WebGPU compare draw calls before choosing it.</p>`
  },

  async mount(ctx) {
    const { scene } = ctx;
    let state = null;

    const build = async (approach, params) => {
      clearScene(scene);

      const started = performance.now();
      const count = approach === 'meshes' ? Math.min(params.count, MESH_CAP) : params.count;
      const size = fieldSize(params.count);
      const geometries = propGeometries(params.variety);
      const positions = scatter(count, size);
      const vary = variation(count);

      stageSet(scene, size, { fog: false });
      state = { approach, count, positions, vary, geometries, objects: [], clamped: count < params.count };
      BUILDERS[approach](scene, state);
      state.setupMs = performance.now() - started;

      return state.clamped ? { clampedTo: MESH_CAP } : null;
    };

    return {
      build,
      update(dt, t, params) {
        const movers = Math.floor(state.count * params.dynamic);

        if (movers > 0) MOVERS[state.approach](state, movers, t);
      },
      sample: () => ({ extra: { setup: `${state.setupMs.toFixed(0)} ms` } }),
      dispose: () => clearScene(scene)
    };
  }
};

function material(color) {
  return new MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05 });
}

const BUILDERS = {
  meshes(scene, s) {
    const mat = material(PALETTE.neutral);

    for (let i = 0; i < s.count; i++) {
      const mesh = new Mesh(s.geometries[i % s.geometries.length], mat);

      composeInstance(mesh.matrix, s.positions, s.vary, i).decompose(mesh.position, mesh.quaternion, mesh.scale);
      scene.add(mesh);
      s.objects.push(mesh);
    }
  },
  instanced(scene, s) {
    const variety = s.geometries.length;

    for (let g = 0; g < variety; g++) {
      const n = Math.ceil((s.count - g) / variety);
      const mesh = new InstancedMesh(s.geometries[g], material(PALETTE.cool), n);

      for (let k = 0; k < n; k++) mesh.setMatrixAt(k, composeInstance(scratchMatrix, s.positions, s.vary, g + k * variety));
      mesh.computeBoundingSphere();
      scene.add(mesh);
      s.objects.push(mesh);
    }
  },
  im2(scene, s) {
    const variety = s.geometries.length;

    for (let g = 0; g < variety; g++) {
      const n = Math.ceil((s.count - g) / variety);
      const mesh = new InstancedMesh2(s.geometries[g], material(PALETTE.accent), { capacity: n });

      mesh.addInstances(n, (instance, k) => {
        composeInstance(scratchMatrix, s.positions, s.vary, g + k * variety).decompose(instance.position, instance.quaternion, instance.scale);
      });
      mesh.computeBoundingSphere();
      scene.add(mesh);
      s.objects.push(mesh);
    }
  },
  batched(scene, s) {
    let vertices = 0;

    for (const g of s.geometries) vertices += g.attributes.position.count;

    const mesh = new BatchedMesh(s.count, vertices, 0, material(PALETTE.warm));
    const ids = s.geometries.map((g) => mesh.addGeometry(g));

    s.instanceIds = new Int32Array(s.count);
    for (let i = 0; i < s.count; i++) {
      const id = mesh.addInstance(ids[i % ids.length]);

      s.instanceIds[i] = id;
      mesh.setMatrixAt(id, composeInstance(scratchMatrix, s.positions, s.vary, i));
    }

    mesh.computeBoundingSphere();
    scene.add(mesh);
    s.objects.push(mesh);
  }
};

function lift(i, t) {
  return Math.sin(t * 2.2 + i * 0.37) * 0.6 + 0.6;
}

const MOVERS = {
  meshes(s, movers, t) {
    for (let i = 0; i < movers; i++) s.objects[i].position.y = lift(i, t);
  },
  instanced(s, movers, t) {
    const variety = s.geometries.length;

    for (let i = 0; i < movers; i++) {
      const mesh = s.objects[i % variety];

      mesh.setMatrixAt(Math.floor(i / variety), composeInstance(scratchMatrix, s.positions, s.vary, i, lift(i, t)));
    }

    for (const mesh of s.objects) mesh.instanceMatrix.needsUpdate = true;
  },
  im2(s, movers, t) {
    const variety = s.geometries.length;

    for (let i = 0; i < movers; i++) {
      s.objects[i % variety].setMatrixAt(Math.floor(i / variety), composeInstance(scratchMatrix, s.positions, s.vary, i, lift(i, t)));
    }
  },
  batched(s, movers, t) {
    const mesh = s.objects[0];

    for (let i = 0; i < movers; i++) mesh.setMatrixAt(s.instanceIds[i], composeInstance(scratchMatrix, s.positions, s.vary, i, lift(i, t)));
  }
};
