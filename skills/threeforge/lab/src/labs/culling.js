import { ConeGeometry, MeshStandardMaterial, Vector3 } from 'three/webgpu';
import { InstancedMesh2 } from '@three.ez/instanced-mesh';
import { clearScene, composeInstance, flyPath, PALETTE, scatter, scratchMatrix, stageSet, variation } from './common.js';

const MAP_POINTS = 9000;

export default {
  id: 'culling',
  title: { it: 'Cosa non si vede non si disegna', en: 'What is not seen is not drawn' },
  question: {
    it: 'Nessun culling, culling dell\'intera mesh, per istanza lineare o con BVH? Guarda la mappa: in verde ciò che arriva alla GPU.',
    en: 'No culling, whole-mesh culling, per-instance linear or BVH? Watch the map: green is what reaches the GPU.'
  },
  approaches: [
    { id: 'none', label: { it: 'Nessuno', en: 'None' }, choose: [['culling', 'none']] },
    { id: 'object', label: { it: 'Mesh intera', en: 'Whole mesh' }, choose: [['culling', 'object']] },
    { id: 'linear', label: { it: 'Per istanza', en: 'Per instance' }, choose: [['repetition', 'instanced-mesh2'], ['culling', 'instanced-linear']] },
    { id: 'bvh', label: { it: 'BVH', en: 'BVH' }, choose: [['repetition', 'instanced-mesh2'], ['culling', 'instanced-bvh']] }
  ],
  defaultApproach: 'linear',
  params: [
    { id: 'count', kind: 'range', min: 1000, max: 500000, log: true, default: 50000, profile: 'copies', rebuild: true, label: { it: 'Istanze', en: 'Instances' } },
    { id: 'size', kind: 'range', min: 200, max: 4000, step: 50, default: 1600, rebuild: true, label: { it: 'Ampiezza del mondo (m)', en: 'World size (m)' } },
    { id: 'dynamic', kind: 'range', min: 0, max: 1, step: 0.05, default: 0, profile: 'dynamicShare', format: 'pct', label: { it: 'In movimento', en: 'Moving' } },
    { id: 'autopilot', kind: 'check', default: true, label: { it: 'Pilota automatico', en: 'Autopilot' } },
    { id: 'minimap', kind: 'check', default: true, label: { it: 'Mappa del culling', en: 'Culling map' } }
  ],
  columns: ['cpu', 'calls', 'tris', 'visible'],
  view: (p) => ({ size: p.size, fly: true, height: 6, orbit: { distance: p.size * 0.6, height: p.size * 0.35 } }),
  profileFromParams: (p) => ({ worldScale: p.size > 600 ? 'wide' : 'compact' }),
  insight: {
    it: `<p>Il frustum è la piramide che la camera vede. Il culling scarta ciò che sta fuori prima di mandarlo alla GPU.</p>
<ul>
<li><b>Nessuno</b>: tutte le istanze arrivano alla GPU. Corretto solo se tutto è sempre in vista.</li>
<li><b>Mesh intera</b>: three.js testa la bounding sphere dell'intero gruppo; in un mondo ampio la sfera è quasi sempre in vista, quindi si disegna tutto.</li>
<li><b>Per istanza</b>: ogni istanza viene testata a ogni frame. Il costo cresce col totale, ma non c'è manutenzione.</li>
<li><b>BVH</b>: un albero di volumi scarta intere regioni in un colpo. Il costo segue ciò che è visibile. Alza "In movimento": l'albero va aggiornato e il vantaggio cala.</li>
</ul>
<p>Prova: 300.000 istanze, mondo 3000 m, fermo → la BVH vince. Poi porta "In movimento" al 60%.</p>`,
    en: `<p>The frustum is the pyramid the camera sees. Culling discards what lies outside before sending it to the GPU.</p>
<ul>
<li><b>None</b>: every instance reaches the GPU. Correct only when everything is always on screen.</li>
<li><b>Whole mesh</b>: three.js tests the bounding sphere of the whole group; in a wide world the sphere is nearly always in view, so everything is drawn.</li>
<li><b>Per instance</b>: every instance is tested each frame. Cost grows with the total, but there is no upkeep.</li>
<li><b>BVH</b>: a tree of volumes discards whole regions at once. Cost follows what is visible. Raise "Moving": the tree must be refitted and the advantage shrinks.</li>
</ul>
<p>Try: 300,000 instances, 3000 m world, static → BVH wins. Then set "Moving" to 60%.</p>`
  },

  async mount(ctx) {
    const { scene, camera } = ctx;
    let s = null;

    const configure = (approach, dynamic) => {
      const mesh = s.mesh;

      mesh.disposeBVH();
      mesh.frustumCulled = approach === 'object';
      mesh.perObjectFrustumCulled = approach === 'linear' || approach === 'bvh';
      if (approach === 'bvh') mesh.computeBVH({ margin: dynamic > 0 ? 2 : 0 });
      s.approach = approach;
      s.bvhMargin = dynamic > 0;
    };

    const build = async (approach, params) => {
      clearScene(scene);
      stageSet(scene, params.size);

      const geometry = new ConeGeometry(1.2, 4.5, 7);

      geometry.translate(0, 2.25, 0);

      const mesh = new InstancedMesh2(geometry, new MeshStandardMaterial({ color: PALETTE.accent, roughness: 0.8 }), { capacity: params.count });
      const positions = scatter(params.count, params.size);
      const vary = variation(params.count);

      mesh.addInstances(params.count, (instance, i) => {
        composeInstance(scratchMatrix, positions, vary, i).decompose(instance.position, instance.quaternion, instance.scale);
      });
      mesh.computeBoundingSphere();
      scene.add(mesh);

      const stride = Math.max(1, Math.floor(params.count / MAP_POINTS));

      s = { mesh, positions, vary, approach, seen: new Uint32Array(params.count), frame: 0, stride, size: params.size, mapOn: false };
      configure(approach, params.dynamic);

      return null;
    };

    const setMapTracking = (on) => {
      if (on === s.mapOn) return;
      s.mapOn = on;
      s.mesh.onFrustumEnter = on ? (id) => {
        s.seen[id] = s.frame;

        return true;
      } : null;
    };

    return {
      build,
      setApproach: (approach, params) => configure(approach, params.dynamic),
      apply(params) {
        if (s !== null && s.approach === 'bvh' && (params.dynamic > 0) !== s.bvhMargin) configure('bvh', params.dynamic);
      },
      update(dt, t, params) {
        s.frame++;
        setMapTracking(params.minimap);

        const movers = Math.floor(params.count * params.dynamic);
        const step = Math.max(1, Math.floor(params.count / Math.max(1, movers)));

        for (let k = 0, n = 0; k < params.count && n < movers; k += step, n++) {
          s.positions[k * 3] += Math.cos(t * 1.7 + k) * 1.5 * dt;
          s.positions[k * 3 + 2] += Math.sin(t * 1.7 + k) * 1.5 * dt;
          s.mesh.setMatrixAt(k, composeInstance(scratchMatrix, s.positions, s.vary, k));
        }

        if (params.autopilot) flyPath(camera, params.size, t);
      },
      sample: () => ({ visible: s.mesh.count }),
      minimap(ctx2d, params) {
        drawMap(ctx2d, s, camera, params);
      },
      dispose: () => clearScene(scene)
    };
  }
};

const corner = new Vector3();

function drawMap(g, s, camera, params) {
  const w = g.canvas.width;
  const h = g.canvas.height;
  const scale = w / (s.size * 1.05);
  const toX = (x) => w / 2 + x * scale;
  const toY = (z) => h / 2 + z * scale;
  const allDrawn = s.approach === 'none' || s.approach === 'object';
  const frame = s.frame;

  g.clearRect(0, 0, w, h);

  for (let pass = 0; pass < 2; pass++) {
    g.fillStyle = pass === 0 ? '#3a3e42' : '#c6f432';

    for (let i = 0; i < params.count; i += s.stride) {
      const drawn = allDrawn || s.seen[i] === frame;

      if (drawn !== (pass === 1)) continue;
      g.fillRect(toX(s.positions[i * 3]) - 0.75, toY(s.positions[i * 3 + 2]) - 0.75, 1.5, 1.5);
    }
  }

  const far = Math.min(camera.far, s.size);

  g.strokeStyle = '#e8e9e6';
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(toX(camera.position.x), toY(camera.position.z));

  for (const x of [-1, 1]) {
    corner.set(x, 0, 1).unproject(camera).sub(camera.position).setY(0).normalize().multiplyScalar(far).add(camera.position);
    g.lineTo(toX(corner.x), toY(corner.z));
  }

  g.closePath();
  g.stroke();
  g.fillStyle = '#e8e9e6';
  g.fillRect(toX(camera.position.x) - 2, toY(camera.position.z) - 2, 4, 4);
}
