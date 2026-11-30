import { IcosahedronGeometry, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, Quaternion, Raycaster, Vector3, BufferGeometry } from 'three/webgpu';
import { InstancedMesh2 } from '@three.ez/instanced-mesh';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';
import RAPIER from '@dimforge/rapier3d-compat';
import { clearScene, PALETTE, rng, stageSet } from './common.js';
import { tr } from '../i18n.js';

BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
Mesh.prototype.raycast = acceleratedRaycast;

const SIZE = 200;
const SEGMENTS = 256;
const NAIVE_RAYS = 24;
const STEP = 1 / 60;
const RADIUS = 0.9;

const NEEDS = [
  ['picking', { it: 'Selezionare oggetti col mouse', en: 'Pick objects with the pointer' }],
  ['ground', { it: 'Appoggiare oggetti al terreno', en: 'Snap objects to the ground' }],
  ['character', { it: 'Personaggio che cammina sul livello', en: 'Character walking on the level' }],
  ['collisionResponse', { it: 'Corpi che si urtano e rimbalzano', en: 'Bodies that hit and bounce' }],
  ['stacking', { it: 'Oggetti impilati', en: 'Stacked objects' }],
  ['joints', { it: 'Giunti, porte, catene', en: 'Joints, doors, chains' }],
  ['vehicles', { it: 'Veicoli', en: 'Vehicles' }],
  ['determinism', { it: 'Simulazione deterministica (replay, rete)', en: 'Deterministic simulation (replays, netcode)' }]
];

function height(x, z) {
  return Math.sin(x * 0.045) * 6 + Math.cos(z * 0.06) * 4 + Math.sin((x + z) * 0.13) * 1.2 + Math.cos(x * 0.21 - z * 0.17) * 0.6;
}

function terrainGeometry() {
  const geometry = new PlaneGeometry(SIZE, SIZE, SEGMENTS, SEGMENTS);

  geometry.rotateX(-Math.PI / 2);

  const pos = geometry.attributes.position;

  for (let i = 0; i < pos.count; i++) pos.setY(i, height(pos.getX(i), pos.getZ(i)));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return geometry;
}

export default {
  id: 'physics',
  title: { it: 'BVH o motore fisico?', en: 'BVH or physics engine?' },
  question: {
    it: 'Interrogare la geometria (raycast, aggancio al terreno) non è simulare (urti, impilamento). Spunta le esigenze della tua scena e confronta i costi.',
    en: 'Querying geometry (raycasts, ground snapping) is not simulating (impacts, stacking). Tick your scene\'s needs and compare the costs.'
  },
  decisions: ['spatial', 'physics'],
  approaches: [
    { id: 'raycaster', label: { it: 'Raycaster', en: 'Raycaster' }, choose: [['spatial', 'raycaster'], ['physics', 'none']] },
    { id: 'bvh', label: { it: 'three-mesh-bvh', en: 'three-mesh-bvh' }, choose: [['spatial', 'bvh'], ['physics', 'none']] },
    { id: 'rapier', label: { it: 'Rapier', en: 'Rapier' }, choose: [['physics', 'rapier']] }
  ],
  defaultApproach: 'bvh',
  params: [
    { id: 'agents', kind: 'range', min: 10, max: 3000, log: true, default: 300, rebuild: true, label: { it: 'Agenti', en: 'Agents' } }
  ],
  columns: ['cpu', 'query'],
  view: () => ({ size: SIZE, orbit: { distance: 95, height: 55 } }),
  profileFromParams: () => ({ queryMeshTriangles: SEGMENTS * SEGMENTS * 2 }),
  insight: {
    it: `<p>Il terreno ha 131.072 triangoli. Ogni agente chiede "a che altezza è il suolo sotto di me?" a ogni frame.</p>
<ul>
<li><b>Raycaster</b>: testa i triangoli uno per uno. Qui ne lanciamo solo ${NAIVE_RAYS} per frame e stimiamo il costo per tutti: guarda la colonna "Query ms".</li>
<li><b>three-mesh-bvh</b>: stesso risultato, ma la BVH visita solo i rami vicini al raggio. Il costo diventa logaritmico nei triangoli. È solo una query: non spinge, non fa rimbalzare.</li>
<li><b>Rapier</b>: un vero motore fisico. Le sfere cadono, si urtano e si impilano. Costa uno step a tempo fisso e un modulo WASM, e serve solo se hai bisogno di dinamica.</li>
</ul>
<p>Regola pratica: se le tue esigenze sono solo picking, terreno o personaggio contro geometria statica, ti basta la BVH. Urti tra corpi in movimento, impilamento, giunti o veicoli richiedono un motore fisico.</p>`,
    en: `<p>The terrain has 131,072 triangles. Every agent asks "how high is the ground below me?" every frame.</p>
<ul>
<li><b>Raycaster</b>: tests the triangles one by one. Here only ${NAIVE_RAYS} rays per frame are cast and the cost for all is estimated: watch the "Query ms" column.</li>
<li><b>three-mesh-bvh</b>: same answer, but the BVH only visits branches near the ray. Cost becomes logarithmic in the triangle count. It is only a query: it does not push or bounce.</li>
<li><b>Rapier</b>: a real physics engine. Spheres fall, hit each other and stack. It costs a fixed-step update and a WASM module, and is only worth it when you need dynamics.</li>
</ul>
<p>Rule of thumb: if your needs are only picking, ground or a character against static geometry, a BVH is enough. Impacts between moving bodies, stacking, joints or vehicles need a physics engine.</p>`
  },

  extraPanel(container, api) {
    const title = document.createElement('h2');
    const grid = document.createElement('div');

    title.textContent = api.t('needsTitle');
    grid.className = 'needs';

    for (const [id, label] of NEEDS) {
      const row = document.createElement('label');
      const box = document.createElement('input');

      box.type = 'checkbox';
      box.checked = api.profile().needs.includes(id);
      box.addEventListener('change', () => {
        const needs = new Set(api.profile().needs);

        if (box.checked) needs.add(id);
        else needs.delete(id);
        api.patchProfile({ needs: [...needs] });
      });
      row.append(box, document.createTextNode(tr(label)));
      grid.append(row);
    }

    container.append(title, grid);
  },

  async mount(ctx) {
    const { scene } = ctx;
    const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0), 0, 100);
    const matrix = new Matrix4();
    const position = new Vector3();
    const quaternion = new Quaternion();
    const unit = new Vector3(1, 1, 1);
    let s = null;

    await RAPIER.init();

    const disposeWorld = () => {
      if (s?.world !== undefined && s.world !== null) s.world.free();
    };

    return {
      async build(approach, params) {
        disposeWorld();
        clearScene(scene);
        stageSet(scene, SIZE * 1.6, { fog: false });

        const geometry = terrainGeometry();
        const terrain = new Mesh(geometry, new MeshStandardMaterial({ color: 0x3b4044, roughness: 0.95 }));
        const color = { raycaster: PALETTE.bad, bvh: PALETTE.accent, rapier: PALETTE.warm }[approach];
        const agents = new InstancedMesh2(new IcosahedronGeometry(RADIUS, 1), new MeshStandardMaterial({ color, roughness: 0.5 }), { capacity: params.agents });
        const random = rng(21);
        const n = params.agents;
        const data = new Float32Array(n * 4);

        scene.add(terrain);
        if (approach === 'bvh') geometry.computeBoundsTree();

        for (let i = 0; i < n; i++) {
          data[i * 4] = (random() - 0.5) * SIZE * 0.9;
          data[i * 4 + 1] = (random() - 0.5) * SIZE * 0.9;
          data[i * 4 + 2] = random() * Math.PI * 2;
          data[i * 4 + 3] = height(data[i * 4], data[i * 4 + 1]) + RADIUS;
        }

        agents.addInstances(n, (instance, i) => instance.position.set(data[i * 4], data[i * 4 + 3], data[i * 4 + 1]));
        agents.perObjectFrustumCulled = false;
        scene.add(agents);
        s = { approach, terrain, agents, data, n, cursor: 0, queryMs: 0, perRayUs: 0, accumulator: 0, world: null, bodies: null };

        if (approach === 'rapier') buildWorld(s, geometry, random);

        return null;
      },
      update(dt, t) {
        const started = performance.now();

        if (s.approach === 'rapier') stepWorld(s, dt, matrix, position, quaternion, unit);
        else wanderAndQuery(s, dt, ray, matrix);

        s.queryMs = performance.now() - started;
      },
      sample() {
        if (s.approach === 'raycaster') {
          const projected = (s.perRayUs * s.n) / 1000;

          return { query: projected, queryNote: `${s.perRayUs.toFixed(0)} µs/ray × ${s.n}`, extra: { rays: `${NAIVE_RAYS}/frame` } };
        }

        return { query: s.queryMs };
      },
      dispose() {
        disposeWorld();
        clearScene(scene);
      }
    };
  }
};

function wanderAndQuery(s, dt, ray, matrix) {
  const { data, n } = s;
  const half = SIZE * 0.46;
  const rays = s.approach === 'raycaster' ? Math.min(n, NAIVE_RAYS) : n;
  const started = performance.now();

  ray.firstHitOnly = s.approach === 'bvh';

  for (let i = 0; i < n; i++) {
    data[i * 4 + 2] += Math.sin(i * 12.9898 + data[i * 4] * 0.05) * dt * 0.8;
    data[i * 4] += Math.cos(data[i * 4 + 2]) * 6 * dt;
    data[i * 4 + 1] += Math.sin(data[i * 4 + 2]) * 6 * dt;
    if (Math.abs(data[i * 4]) > half || Math.abs(data[i * 4 + 1]) > half) data[i * 4 + 2] += Math.PI;
  }

  const hits = [];

  for (let r = 0; r < rays; r++) {
    const i = (s.cursor + r) % n;

    ray.ray.origin.set(data[i * 4], 60, data[i * 4 + 1]);
    hits.length = 0;
    s.terrain.raycast(ray, hits);
    if (hits.length > 0) data[i * 4 + 3] = minDistanceHit(hits).point.y + RADIUS;
  }

  s.cursor = (s.cursor + rays) % n;
  s.perRayUs = ((performance.now() - started) * 1000) / Math.max(1, rays);

  for (let i = 0; i < n; i++) {
    matrix.makeTranslation(data[i * 4], data[i * 4 + 3], data[i * 4 + 1]);
    s.agents.setMatrixAt(i, matrix);
  }
}

function minDistanceHit(hits) {
  let best = hits[0];

  for (let i = 1; i < hits.length; i++) if (hits[i].distance < best.distance) best = hits[i];

  return best;
}

function buildWorld(s, geometry, random) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const vertices = new Float32Array(geometry.attributes.position.array);
  const indices = new Uint32Array(geometry.index.array);

  world.timestep = STEP;
  world.createCollider(RAPIER.ColliderDesc.trimesh(vertices, indices));
  s.bodies = [];

  for (let i = 0; i < s.n; i++) {
    const x = (random() - 0.5) * 30;
    const z = (random() - 0.5) * 30;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, 15 + random() * 40 + i * 0.05, z));

    world.createCollider(RAPIER.ColliderDesc.ball(RADIUS).setRestitution(0.3).setFriction(0.8), body);
    s.bodies.push(body);
  }

  s.world = world;
}

function stepWorld(s, dt, matrix, position, quaternion, unit) {
  s.accumulator = Math.min(s.accumulator + dt, STEP * 5);

  while (s.accumulator >= STEP) {
    s.world.step();
    s.accumulator -= STEP;
  }

  for (let i = 0; i < s.n; i++) {
    const body = s.bodies[i];
    const p = body.translation();
    const r = body.rotation();

    position.set(p.x, p.y, p.z);
    quaternion.set(r.x, r.y, r.z, r.w);
    s.agents.setMatrixAt(i, matrix.compose(position, quaternion, unit));
  }
}
