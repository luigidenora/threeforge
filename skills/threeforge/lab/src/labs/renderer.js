import { AdditiveBlending, Sprite, SpriteNodeMaterial } from 'three/webgpu';
import { color, cos, float, Fn, hash, instanceIndex, instancedArray, sin, smoothstep, time, uniform, uv, vec3 } from 'three/tsl';
import { clearScene } from './common.js';
import { tr } from '../i18n.js';

const FEATURES = ['timestamp-query', 'shader-f16', 'float32-filterable', 'indirect-first-instance', 'texture-compression-bc', 'texture-compression-astc', 'texture-compression-etc2', 'subgroups'];

async function capabilities(renderer) {
  const rows = [];
  const backend = renderer.backend;
  const isWebGPU = backend.isWebGPUBackend === true;

  rows.push([{ it: 'Backend in uso', en: 'Backend in use' }, isWebGPU ? 'WebGPU' : 'WebGL2 (fallback)']);
  rows.push([{ it: 'navigator.gpu', en: 'navigator.gpu' }, 'gpu' in navigator ? { it: 'presente', en: 'present' } : { it: 'assente', en: 'missing' }]);

  if (isWebGPU) {
    const device = backend.device;
    const adapterInfo = device.adapterInfo ?? backend.adapter?.info;

    if (adapterInfo !== undefined) rows.push([{ it: 'GPU', en: 'GPU' }, [adapterInfo.vendor, adapterInfo.architecture].filter(Boolean).join(' · ') || '—']);

    const present = FEATURES.filter((f) => device.features.has(f));

    rows.push([{ it: 'Feature', en: 'Features' }, present.length === 0 ? '—' : present.join(', ')]);
    rows.push(['maxStorageBufferBindingSize', `${(device.limits.maxStorageBufferBindingSize / 1048576).toFixed(0)} MB`]);
    rows.push(['maxComputeInvocationsPerWorkgroup', String(device.limits.maxComputeInvocationsPerWorkgroup)]);
  } else {
    const gl = backend.gl;
    const debug = gl?.getExtension('WEBGL_debug_renderer_info');

    rows.push([{ it: 'GPU', en: 'GPU' }, debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : '—']);
    rows.push(['MAX_TEXTURE_SIZE', String(gl?.getParameter(gl.MAX_TEXTURE_SIZE) ?? '—')]);
    rows.push([{ it: 'Perché WebGL2', en: 'Why WebGL2' }, 'gpu' in navigator
      ? { it: 'WebGPU presente ma non usato (forzato o adapter non disponibile)', en: 'WebGPU present but not used (forced or no adapter)' }
      : { it: 'il browser non espone WebGPU', en: 'the browser does not expose WebGPU' }]);
  }

  return rows;
}

export default {
  id: 'renderer',
  title: { it: 'WebGPU, fallback e compute', en: 'WebGPU, fallback and compute' },
  question: {
    it: 'Un solo WebGPURenderer, due backend. Qui vedi cosa offre questo browser e un compute shader TSL che gira su entrambi.',
    en: 'One WebGPURenderer, two backends. Here you see what this browser offers and a TSL compute shader running on both.'
  },
  approaches: [
    { id: 'webgpu', label: { it: 'Automatico (WebGPU → WebGL2)', en: 'Automatic (WebGPU → WebGL2)' }, choose: [['renderer', 'webgpu']], reload: 'webgpu' },
    { id: 'webgl', label: { it: 'Forza WebGL2', en: 'Force WebGL2' }, choose: null, reload: 'webgl' }
  ],
  defaultApproach: 'webgpu',
  params: [
    { id: 'particles', kind: 'range', min: 10000, max: 1000000, log: true, default: 200000, rebuild: true, label: { it: 'Particelle (compute)', en: 'Particles (compute)' } }
  ],
  columns: ['cpu', 'calls'],
  view: () => ({ size: 60, orbit: { distance: 62, height: 22 } }),
  insight: {
    it: `<p><b>WebGPURenderer</b> sceglie WebGPU quando c'è e ripiega su WebGL2 altrove. Il codice è lo stesso: i materiali sono node material e gli shader si scrivono in <b>TSL</b>, che diventa WGSL o GLSL.</p>
<ul>
<li>Le particelle qui sono aggiornate da un <b>compute shader TSL</b>: la CPU non tocca le posizioni, quindi il costo CPU resta piatto anche a un milione.</li>
<li>"Forza WebGL2" ricarica la pagina col backend di fallback: confronta CPU ms e controlla che tutto funzioni. Il fallback non certifica WebGPU, e viceversa: nei test vanno provati entrambi.</li>
<li>Scegli <b>WebGLRenderer</b> classico solo se devi tenere ShaderMaterial GLSL, onBeforeCompile o EffectComposer, o se WebXR è un requisito.</li>
</ul>`,
    en: `<p><b>WebGPURenderer</b> picks WebGPU when it exists and falls back to WebGL2 elsewhere. The code is the same: materials are node materials and shaders are written in <b>TSL</b>, which becomes WGSL or GLSL.</p>
<ul>
<li>The particles here are updated by a <b>TSL compute shader</b>: the CPU never touches the positions, so CPU cost stays flat even at a million.</li>
<li>"Force WebGL2" reloads the page on the fallback backend: compare CPU ms and check that everything works. The fallback does not certify WebGPU, nor the other way round: tests must cover both.</li>
<li>Pick the classic <b>WebGLRenderer</b> only to keep GLSL ShaderMaterial, onBeforeCompile or EffectComposer, or when WebXR is a requirement.</li>
</ul>`
  },

  async extraPanel(container, api) {
    const title = document.createElement('h2');
    const table = document.createElement('table');

    title.textContent = api.t('capsTitle');
    table.className = 'caps';

    for (const [label, value] of await capabilities(api.renderer)) {
      const row = table.insertRow();

      row.insertCell().textContent = tr(label);
      row.insertCell().textContent = tr(value);
    }

    container.append(title, table);
  },

  async mount(ctx) {
    const { scene, renderer } = ctx;
    let s = null;

    return {
      async build(_approach, params) {
        clearScene(scene);

        const count = params.particles;
        const bases = instancedArray(count, 'vec3');
        const positions = instancedArray(count, 'vec3');
        const spread = uniform(18);

        const init = Fn(() => {
          const seed = float(instanceIndex);
          const base = vec3(hash(seed).sub(0.5), hash(seed.add(1)).sub(0.5).mul(0.35), hash(seed.add(2)).sub(0.5)).mul(spread.mul(2));

          bases.element(instanceIndex).assign(base);
          positions.element(instanceIndex).assign(base);
        })().compute(count);

        // Closed form from time, not integrated: stable at any frame rate. Inner particles orbit faster.
        const step = Fn(() => {
          const b = bases.element(instanceIndex);
          const angle = time.mul(float(8).div(b.xz.length().add(3)));
          const c = cos(angle);
          const s = sin(angle);
          const lift = sin(time.mul(1.3).add(b.x.mul(0.25))).mul(1.2);

          positions.element(instanceIndex).assign(vec3(b.x.mul(c).sub(b.z.mul(s)), b.y.add(lift), b.x.mul(s).add(b.z.mul(c))));
        })().compute(count);

        const material = new SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
        // smoothstep needs low < high: reversed edges are undefined in WGSL (they happen to work in GLSL).
        const glow = float(1).sub(smoothstep(0, 0.5, uv().sub(0.5).length()));

        material.positionNode = positions.toAttribute();
        material.colorNode = color(0xc6f432).mul(glow);
        material.opacityNode = glow.mul(0.55);
        material.scaleNode = float(0.12);

        const mesh = new Sprite(material);

        mesh.count = count;
        mesh.frustumCulled = false;
        scene.add(mesh);
        await renderer.computeAsync(init);
        s = { step, mesh };

        return null;
      },
      update() {
        renderer.compute(s.step);
      },
      sample: () => ({}),
      dispose: () => clearScene(scene)
    };
  }
};
