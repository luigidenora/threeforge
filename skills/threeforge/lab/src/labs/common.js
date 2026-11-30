import {
  AmbientLight, BoxGeometry, Color, ConeGeometry, CylinderGeometry, DirectionalLight, DodecahedronGeometry, Fog,
  IcosahedronGeometry, Matrix4, Mesh, MeshStandardMaterial, OctahedronGeometry, PlaneGeometry, Quaternion,
  TorusGeometry, Vector3
} from 'three/webgpu';

/** Deterministic RNG (mulberry32) so every approach sees the same scene. */
export function rng(seed = 1) {
  let a = seed >>> 0;

  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;

    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);

    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** `count` positions (x, y, z interleaved) scattered on a square of side `size`. */
export function scatter(count, size, seed = 7) {
  const random = rng(seed);
  const out = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    out[i * 3] = (random() - 0.5) * size;
    out[i * 3 + 1] = 0;
    out[i * 3 + 2] = (random() - 0.5) * size;
  }

  return out;
}

/** Per-instance rotation (y) and scale, deterministic. */
export function variation(count, seed = 11) {
  const random = rng(seed);
  const out = new Float32Array(count * 2);

  for (let i = 0; i < count; i++) {
    out[i * 2] = random() * Math.PI * 2;
    out[i * 2 + 1] = 0.7 + random() * 0.8;
  }

  return out;
}

export const PROP_GEOMETRIES = [
  () => new IcosahedronGeometry(1, 1),
  () => new BoxGeometry(1.4, 1.4, 1.4),
  () => new ConeGeometry(0.9, 2.2, 10),
  () => new CylinderGeometry(0.6, 0.8, 1.8, 12),
  () => new TorusGeometry(0.8, 0.3, 10, 20),
  () => new OctahedronGeometry(1.1, 0),
  () => new DodecahedronGeometry(1, 0)
];

export function propGeometries(variety) {
  const list = [];

  for (let i = 0; i < variety; i++) {
    const source = PROP_GEOMETRIES[i % PROP_GEOMETRIES.length]();
    // BatchedMesh needs every geometry indexed or every geometry non-indexed: polyhedra are non-indexed.
    const g = source.index === null ? source : source.toNonIndexed();

    if (g !== source) source.dispose();
    g.computeBoundingBox();
    g.translate(0, -g.boundingBox.min.y, 0);
    list.push(g);
  }

  return list;
}

const tmpPos = new Vector3();
const tmpQuat = new Quaternion();
const tmpScale = new Vector3();
const up = new Vector3(0, 1, 0);

/** Writes the transform of instance `i` into `target`, optionally lifted by `lift`. */
export function composeInstance(target, positions, vary, i, lift = 0) {
  tmpPos.set(positions[i * 3], positions[i * 3 + 1] + lift, positions[i * 3 + 2]);
  tmpQuat.setFromAxisAngle(up, vary[i * 2]);
  tmpScale.setScalar(vary[i * 2 + 1]);

  return target.compose(tmpPos, tmpQuat, tmpScale);
}

export const scratchMatrix = new Matrix4();

/** Ground, lights and fog shared by the labs. Returns the objects so the lab can dispose them. */
export function stageSet(scene, size, { fog = true } = {}) {
  const groundGeometry = new PlaneGeometry(size * 1.2, size * 1.2);
  const groundMaterial = new MeshStandardMaterial({ color: 0x1a1c1e, roughness: 1 });
  const ground = new Mesh(groundGeometry, groundMaterial);

  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = false;
  scene.add(ground);

  const sun = new DirectionalLight(0xffffff, 2.2);

  sun.position.set(0.6, 1, 0.35).multiplyScalar(100);
  scene.add(sun, new AmbientLight(0x9aa3ad, 0.9));
  scene.background = new Color(0x08090a);
  scene.fog = fog ? new Fog(0x08090a, size * 0.25, size * 0.9) : null;

  return {
    dispose() {
      groundGeometry.dispose();
      groundMaterial.dispose();
    }
  };
}

/** Removes every child and disposes geometries and materials found on meshes. */
export function clearScene(scene) {
  const geometries = new Set();
  const materials = new Set();

  scene.traverse((o) => {
    if (o.geometry !== undefined) geometries.add(o.geometry);
    if (o.material !== undefined) for (const m of [].concat(o.material)) materials.add(m);
  });

  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
  for (let i = scene.children.length - 1; i >= 0; i--) {
    const child = scene.children[i];

    scene.remove(child);
    child.dispose?.();
  }

  scene.fog = null;
}

/** Deterministic camera path: a slow loop through the field at walking height. */
export function flyPath(camera, size, t, height = 6) {
  const r = size * 0.28;
  const a = t * 0.12;

  camera.position.set(Math.cos(a) * r, height, Math.sin(a) * r);
  camera.lookAt(Math.cos(a + 0.35) * r, height * 0.6, Math.sin(a + 0.35) * r);
}

export const PALETTE = {
  accent: 0xc6f432,
  neutral: 0xb7bcc0,
  warm: 0xf2b13c,
  cool: 0x6fb7ff,
  bad: 0xff6a55
};
