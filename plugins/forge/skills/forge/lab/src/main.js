import { PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { prepareInstancedRenderer } from '@three.ez/instanced-mesh';
import { Stats } from '@three.ez/stats';
import catalog from '@catalog/decisions.json';
import { decisionById, optionById, recommend } from '@catalog/engine.mjs';
import { loadState, saveDecision, saveProfile, saveUser } from './api.js';
import { getLang, setLang, t, tr } from './i18n.js';
import instancing from './labs/instancing.js';
import culling from './labs/culling.js';
import lod from './labs/lod.js';
import physics from './labs/physics.js';
import rendererLab from './labs/renderer.js';

instancing.decisions = ['repetition'];
culling.decisions = ['culling'];
lod.decisions = ['lod'];
rendererLab.decisions = ['renderer'];

const LABS = [rendererLab, instancing, culling, lod, physics];
const WARMUP_FRAMES = 40;
const MEASURE_FRAMES = 120;
const $ = (id) => document.getElementById(id);
const url = new URL(location.href);

const app = {
  state: null,
  lab: null,
  session: null,
  approach: null,
  params: {},
  profilePatch: {},
  receipt: null,
  syncKey: '',
  results: {},
  live: { cpu: [], calls: 0, tris: 0, visible: null, query: null },
  bench: null,
  building: false,
  frame: 0,
  clock: 0
};

const canvas = $('canvas');
const viewport = $('viewport');
const minimap = $('minimap');
const scene = new Scene();
const camera = new PerspectiveCamera(55, 1, 0.1, 3000);
const backendParam = url.searchParams.get('backend');
const renderer = new WebGPURenderer({ canvas, antialias: true, forceWebGL: backendParam === 'webgl', trackTimestamp: true });
let controls = null;
let stats = null;

function toast(message, bad = false) {
  const el = $('toast');

  el.textContent = message;
  el.className = bad ? 'toast bad' : 'toast';
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, bad ? 6000 : 2200);
}

function level() {
  return app.state.user.level ?? 'guided';
}

const NO_SKILL = { connected: false, next: { step: 'profile', command: '/forge new', reason: { it: '', en: '' } }, flow: [], decisions: [], conflicts: [], dirty: 0 };

function skill() {
  return app.state.skill ?? NO_SKILL;
}

/** Writes need the server and a forge.json: the lab never creates a project on its own. */
function canWrite() {
  return app.state.offline !== true && skill().connected === true;
}

async function copyCommand(command) {
  try {
    await navigator.clipboard.writeText(command);
    toast(t('copied'));
  } catch {
    toast(command);
  }
}

/* ---------- profile and recommendations ---------- */

function profileOverlay() {
  const base = { ...app.state.blueprint?.profile };

  for (const p of app.lab.params) if (p.profile !== undefined) base[p.profile] = app.params[p.id];

  return { ...base, ...app.lab.profileFromParams?.(app.params), ...app.profilePatch };
}

function evaluation() {
  return recommend(catalog, profileOverlay(), app.state.blueprint?.decisions ?? {});
}

/* ---------- params ---------- */

function sliderToValue(p, raw) {
  if (p.log !== true) return Number(raw);

  const v = Math.exp(Math.log(p.min) + (Math.log(p.max) - Math.log(p.min)) * (raw / 1000));

  return Math.round(v / 10 ** Math.max(0, Math.floor(Math.log10(v)) - 1)) * 10 ** Math.max(0, Math.floor(Math.log10(v)) - 1);
}

function valueToSlider(p, value) {
  if (p.log !== true) return value;

  return Math.round(((Math.log(value) - Math.log(p.min)) / (Math.log(p.max) - Math.log(p.min))) * 1000);
}

function formatValue(p, value) {
  if (p.format === 'pct') return `${Math.round(value * 100)}%`;
  if (typeof value === 'number') return value.toLocaleString(getLang());

  return String(value);
}

function initialParams(lab) {
  const profile = app.state.blueprint?.profile ?? {};
  const params = {};

  for (const p of lab.params) {
    const fromProfile = p.profile === undefined ? undefined : profile[p.profile];
    const usable = typeof fromProfile === 'number' && fromProfile >= (p.min ?? -Infinity) && fromProfile <= (p.max ?? Infinity) && fromProfile > 0;

    params[p.id] = usable ? fromProfile : p.default;
  }

  return params;
}

function renderParams() {
  const box = $('params');

  box.replaceChildren();

  for (const p of app.lab.params) box.append(paramControl(p));

  const actions = document.createElement('div');
  const save = document.createElement('button');

  actions.className = 'param-actions';
  save.className = 'plate';
  save.type = 'button';
  save.textContent = t('saveProfile');
  save.disabled = !canWrite();
  save.addEventListener('click', saveCase);
  actions.append(save);
  box.append(actions);
}

function paramControl(p) {
  const wrap = document.createElement('div');
  const label = document.createElement('label');
  const id = `param-${p.id}`;

  label.htmlFor = id;
  label.textContent = tr(p.label);

  if (p.kind === 'check') {
    const input = document.createElement('input');

    wrap.className = 'param check';
    input.type = 'checkbox';
    input.id = id;
    input.checked = app.params[p.id];
    input.addEventListener('change', () => onParam(p, input.checked));
    wrap.append(input, label);

    return wrap;
  }

  const output = document.createElement('output');

  wrap.className = 'param';
  output.htmlFor = id;

  if (p.kind === 'select') {
    const select = document.createElement('select');

    select.id = id;
    for (const o of p.options) select.add(new Option(tr(o.label), o.id, false, o.id === app.params[p.id]));
    select.addEventListener('change', () => onParam(p, select.value));
    wrap.append(label, select);

    return wrap;
  }

  const input = document.createElement('input');

  input.type = 'range';
  input.id = id;
  input.min = p.log === true ? 0 : p.min;
  input.max = p.log === true ? 1000 : p.max;
  input.step = p.log === true ? 1 : p.step ?? 1;
  input.value = valueToSlider(p, app.params[p.id]);
  output.textContent = formatValue(p, app.params[p.id]);
  input.addEventListener('input', () => {
    const value = sliderToValue(p, Number(input.value));

    output.textContent = formatValue(p, value);
    onParam(p, value);
  });
  wrap.append(label, output, input);

  return wrap;
}

function onParam(p, value) {
  app.params[p.id] = value;
  renderReco();

  if (p.rebuild === true) {
    clearTimeout(onParam.timer);
    onParam.timer = setTimeout(() => rebuild(), 300);

    return;
  }

  app.session?.apply?.(app.params);
  if (p.id === 'minimap') minimap.hidden = !value;
}

async function saveCase() {
  try {
    const patch = {};

    for (const p of app.lab.params) if (p.profile !== undefined) patch[p.profile] = app.params[p.id];
    Object.assign(patch, app.lab.profileFromParams?.(app.params), app.profilePatch);
    app.state = await saveProfile(patch);
    app.profilePatch = {};
    app.syncKey = JSON.stringify([app.state.blueprint, app.state.skill]);
    toast(t('profileSaved'));
    renderFlow();
    renderLink();
    renderRail();
    renderReco();
  } catch (error) {
    toast(`${t('error')}: ${error.message}`, true);
  }
}

/* ---------- labs ---------- */

function renderRail() {
  const rail = $('rail');
  const decided = app.state.blueprint?.decisions ?? {};

  rail.replaceChildren();

  for (const lab of LABS) {
    const button = document.createElement('button');
    const title = document.createElement('span');
    const stateEl = document.createElement('span');
    const sub = document.createElement('span');
    const done = lab.decisions.every((d) => decided[d] !== undefined && decided[d].source !== 'recommended');

    button.type = 'button';
    button.setAttribute('aria-current', String(lab === app.lab));
    title.className = 'rail-title';
    title.textContent = tr(lab.title);
    stateEl.className = done ? 'rail-state done' : 'rail-state';
    stateEl.textContent = done ? '✓' : '';
    sub.className = 'rail-sub';
    sub.textContent = lab.decisions.map((d) => tr(decisionById(catalog, d).title)).join(' · ');
    button.append(title, stateEl, sub);
    button.addEventListener('click', () => activate(lab));
    rail.append(button);
  }

  renderBoard(rail);
}

function labFor(decisionId) {
  return LABS.find((lab) => lab.decisions.includes(decisionId));
}

/** Every decision of the project as the skill sees it: choice, who made it, and the evidence behind it. */
function renderBoard(rail) {
  const { decisions, connected } = skill();

  if (!connected || decisions.length === 0) return;

  const head = document.createElement('h2');

  head.className = 'rail-head';
  head.textContent = t('boardTitle');
  rail.append(head);

  for (const d of decisions) {
    const decision = decisionById(catalog, d.id);
    const lab = labFor(d.id);
    const row = document.createElement('button');
    const title = document.createElement('span');
    const status = document.createElement('span');
    const open = d.chosen === null;

    row.type = 'button';
    row.className = open ? 'decision open' : 'decision';
    row.setAttribute('aria-current', String(lab !== undefined && lab === app.lab));
    row.title = lab === undefined ? t('noLabDecide', { c: `/forge decide ${d.id}` }) : '';
    title.className = 'rail-title';
    title.textContent = tr(decision.title);
    status.className = 'rail-sub';
    status.textContent = open ? t('openRec', { o: tr(optionById(decision, d.recommended).label) }) : tr(optionById(decision, d.chosen).label);
    row.append(title, status);

    if (!open) {
      row.append(chip(t(`src_${d.source}`), d.source === 'recommended' ? 'dim' : 'ok'));
      if (d.backend !== null) row.append(chip(d.backend, 'dim'));
    }

    row.addEventListener('click', () => (lab === undefined ? copyCommand(`/forge decide ${d.id}`) : activate(lab)));
    rail.append(row);
  }
}

/* ---------- link with the skill ---------- */

function renderFlow() {
  const box = $('flow');
  const { flow, next, decisions, connected } = skill();
  const expert = level() === 'expert';

  box.replaceChildren();

  const steps = document.createElement('ol');

  steps.className = 'flow-steps';

  flow.forEach((step, i) => {
    const li = document.createElement('li');
    const extra = step.id === 'decide' && connected ? ` ${decisions.filter((d) => d.chosen !== null).length}/${decisions.length}` : '';

    li.className = `flow-step ${step.status}`;
    if (step.status === 'current') li.setAttribute('aria-current', 'step');
    li.textContent = `${i + 1} ${t(`flow_${step.id}`)}${extra}`;
    steps.append(li);
  });

  const nextBox = document.createElement('div');
  const label = document.createElement('span');
  const code = document.createElement('code');

  nextBox.className = 'flow-next';
  label.className = 'flow-label';
  label.textContent = t('nextLabel');
  code.textContent = next.command;
  nextBox.append(label, code, button(t('copy'), 'plate', false, () => copyCommand(next.command)));

  if (!expert && tr(next.reason) !== '') {
    const why = document.createElement('span');

    why.className = 'flow-why';
    why.textContent = tr(next.reason);
    nextBox.append(why);
  }

  box.append(steps, nextBox);
}

function renderLink() {
  const box = $('block-skill');
  const { connected, decisions, conflicts } = skill();
  const expert = level() === 'expert';

  box.replaceChildren();

  if (!connected) {
    box.className = 'block skill-off';
    box.innerHTML = `<h2>${t('notConnectedTitle')}</h2>${expert ? '' : `<p class="note">${t('notConnectedBody')}</p>`}`;

    return;
  }

  box.className = 'block skill-on';

  const head = document.createElement('h2');
  const count = decisions.filter((d) => d.chosen !== null).length;

  head.textContent = t('linkTitle');
  box.append(head);

  const line = document.createElement('p');

  line.className = 'link-line';
  line.innerHTML = `<b>forge.json</b> · ${app.state.blueprint?.name ?? ''} · ${t('decidedCount', { n: count, total: decisions.length })}`;
  box.append(line);

  if (conflicts.length > 0) {
    const warn = document.createElement('p');

    warn.className = 'link-warn';
    warn.textContent = `${t('conflictsTitle')}: ${conflicts.join(' ')}`;
    box.append(warn);
  }

  if (app.receipt !== null) {
    const receipt = document.createElement('div');

    receipt.className = 'receipt';
    receipt.innerHTML = `<h3>${t('receiptTitle')}</h3>`;

    for (const item of app.receipt) {
      const decision = decisionById(catalog, item.id);
      const row = document.createElement('p');

      row.innerHTML = `<code>decisions.${item.id}</code> → <b>${tr(optionById(decision, item.choice).label)}</b> <span>source: lab · ${item.backend === null ? t('receiptNoEvidence') : t('receiptEvidence', { b: item.backend })}</span>`;
      receipt.append(row);
    }

    if (!expert) receipt.append(Object.assign(document.createElement('p'), { className: 'note', textContent: `${t('receiptLive')} ${t('backToClaude')}` }));
    box.append(receipt);
  }
}

/** Picks up forge.json changes made outside the page (the agent running /forge decide, a CLI call). */
async function syncState() {
  if (app.state.offline === true || app.bench !== null) return;

  const fresh = await loadState();

  if (fresh.offline === true) return;

  const key = JSON.stringify([fresh.blueprint, fresh.skill]);

  if (key === app.syncKey) return;

  const userChanged = fresh.user.level !== app.state.user.level || fresh.user.lang !== app.state.user.lang;

  app.syncKey = key;
  app.state = fresh;

  if (userChanged) {
    setLang(fresh.user.lang ?? getLang());
    renderAll();
  } else {
    renderFlow();
    renderLink();
    renderRail();
    renderReco();
  }
}

function renderHead() {
  $('lab-title').textContent = tr(app.lab.title);
  $('lab-question').textContent = tr(app.lab.question);

  const seg = $('approaches');

  seg.replaceChildren();

  for (const a of app.lab.approaches) {
    const b = document.createElement('button');

    b.type = 'button';
    b.className = 'seg';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(a.id === app.approach));
    b.textContent = tr(a.label);
    b.addEventListener('click', () => selectApproach(a.id));
    seg.append(b);
  }
}

async function renderExtra() {
  const block = $('block-extra');

  block.replaceChildren();
  block.hidden = app.lab.extraPanel === undefined;

  if (app.lab.extraPanel !== undefined) {
    await app.lab.extraPanel(block, {
      t,
      renderer,
      profile: () => profileOverlay(),
      patchProfile: (patch) => {
        Object.assign(app.profilePatch, patch);
        renderReco();
      }
    });
  }
}

function renderInsight() {
  $('insight').innerHTML = tr(app.lab.insight);
  $('insight-details').open = level() !== 'expert';
}

function approachFromUrl(lab) {
  if (lab !== rendererLab) return lab.defaultApproach;

  return backendParam === 'webgl' ? 'webgl' : 'webgpu';
}

async function activate(lab) {
  if (app.bench !== null) return;

  app.session?.dispose();
  app.session = null;
  app.lab = lab;
  app.params = initialParams(lab);
  app.profilePatch = {};
  app.results = {};
  app.approach = approachFromUrl(lab);
  url.searchParams.set('lab', lab.id);
  history.replaceState(null, '', url);
  minimap.hidden = lab.params.find((p) => p.id === 'minimap') === undefined || app.params.minimap !== true;
  renderAll();

  try {
    app.session = await lab.mount({ scene, camera, renderer });
    await rebuild(true);
  } catch (error) {
    console.error(error);
    toast(`${t('error')}: ${error.message}`, true);
  }
}

function frameCamera() {
  const view = app.lab.view(app.params);

  camera.far = Math.max(1000, view.size * 1.5);
  camera.near = 0.1;
  camera.updateProjectionMatrix();
  camera.position.set(view.orbit.distance * 0.7, view.orbit.height, view.orbit.distance * 0.7);
  controls.target.set(0, 0, 0);
  camera.lookAt(0, 0, 0);
  controls.update();
}

async function rebuild(reframe = false) {
  if (app.session === null) return;

  app.building = true;

  try {
    const note = await app.session.build(app.approach, app.params);

    if (note?.clampedTo !== undefined) toast(t('clamped', { n: note.clampedTo.toLocaleString(getLang()) }));
    if (reframe || !isFlying()) frameCamera();
    app.live.cpu = [];
  } catch (error) {
    console.error(error);
    toast(`${t('error')}: ${error.message}`, true);
  } finally {
    app.building = false;
  }
}

async function selectApproach(id) {
  if (app.bench !== null || id === app.approach) return;

  const approach = app.lab.approaches.find((a) => a.id === id);

  if (approach.reload !== undefined) {
    toast(t('reloadBackend', { b: approach.reload === 'webgl' ? 'WebGL2' : 'WebGPU' }));
    url.searchParams.set('backend', approach.reload === 'webgl' ? 'webgl' : 'auto');
    location.href = url.toString();

    return;
  }

  if (app.results[app.approach]?.source !== 'bench' && app.live.cpu.length > 10) app.results[app.approach] = liveResult();
  app.approach = id;
  renderHead();
  renderMetrics();
  renderReco();

  if (app.session.setApproach !== undefined) {
    app.session.setApproach(id, app.params);
    app.live.cpu = [];
  } else {
    await rebuild();
  }
}

function isFlying() {
  return app.lab.view(app.params).fly === true && app.params.autopilot === true;
}

/* ---------- metrics ---------- */

function columnsFor() {
  return app.lab.columns;
}

function average(list) {
  if (list.length === 0) return null;

  let sum = 0;

  for (let i = 0; i < list.length; i++) sum += list[i];

  return sum / list.length;
}

function liveResult() {
  const sample = app.session?.sample() ?? {};

  return {
    cpu: average(app.live.cpu),
    calls: app.live.calls,
    tris: app.live.tris,
    visible: sample.visible ?? null,
    query: sample.query ?? null,
    queryNote: sample.queryNote ?? null,
    extra: sample.extra ?? null,
    source: 'live'
  };
}

function fmt(column, value) {
  if (value === null || value === undefined) return '—';
  if (column === 'cpu' || column === 'query') return value < 10 ? value.toFixed(2) : value.toFixed(1);
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e4) return `${(value / 1e3).toFixed(0)}k`;

  return Math.round(value).toLocaleString(getLang());
}

function renderMetrics() {
  const table = $('metrics');
  const cols = columnsFor();
  const rows = app.lab.approaches.filter((a) => a.reload === undefined || a.id === app.approach);
  const data = {};

  for (const a of rows) data[a.id] = a.id === app.approach && app.bench === null ? { ...app.results[a.id], ...liveResult() } : app.results[a.id];

  const best = {};
  const max = {};

  for (const c of cols) {
    for (const a of rows) {
      const v = data[a.id]?.[c];

      if (typeof v !== 'number') continue;
      if (best[c] === undefined || v < data[best[c]][c]) best[c] = a.id;
      max[c] = Math.max(max[c] ?? 0, v);
    }
  }

  table.replaceChildren();

  const head = table.createTHead().insertRow();

  for (const label of [t('approach'), ...cols.map((c) => t(c === 'visible' ? 'visible' : c === 'calls' ? 'calls' : c === 'tris' ? 'tris' : c))]) {
    const th = document.createElement('th');

    th.textContent = label;
    head.append(th);
  }

  const body = table.createTBody();

  for (const a of rows) {
    const row = body.insertRow();
    const r = data[a.id];
    const name = row.insertCell();

    row.className = a.id === app.approach ? 'active' : '';
    name.textContent = tr(a.label);

    for (const c of cols) {
      const cell = row.insertCell();
      const v = r?.[c];
      const rankable = rows.length > 1 && (c === 'cpu' || c === 'query' || c === 'calls' || c === 'tris');

      cell.textContent = fmt(c, v);
      if (r === undefined) cell.className = 'muted';
      if (rankable && best[c] === a.id && Object.keys(data).filter((k) => typeof data[k]?.[c] === 'number').length > 1) cell.classList.add('best');

      if ((c === 'cpu' || c === 'query') && typeof v === 'number' && max[c] > 0) {
        const bar = document.createElement('span');
        const fill = document.createElement('i');

        bar.className = 'bar-cell';
        fill.style.width = `${Math.max(3, (v / max[c]) * 100)}%`;
        bar.append(fill);
        cell.append(bar);
      }

      if (c === 'query' && r?.queryNote) cell.title = r.queryNote;
    }
  }

  $('metrics-note').textContent = level() === 'expert' ? '' : t('metricsNote');
  renderReadout(data[app.approach]);
}

function renderReadout(r) {
  const approach = app.lab.approaches.find((a) => a.id === app.approach);
  const lines = [`<b>${tr(approach?.label ?? '')}</b>`];

  if (r !== undefined) {
    lines.push(`DRAW ${fmt('calls', r.calls)}  ·  TRI ${fmt('tris', r.tris)}`);
    if (r.visible !== null && r.visible !== undefined) lines.push(`VIS ${fmt('visible', r.visible)}`);
    if (r.extra !== null && r.extra !== undefined) for (const [k, v] of Object.entries(r.extra)) lines.push(`${k.toUpperCase()} ${v}`);
  }

  $('readout').innerHTML = lines.join('<br>');
}

/* ---------- recommendation ---------- */

function measuredBestFor(decisionId) {
  const metric = app.lab.columns.includes('query') ? 'query' : 'cpu';
  let best = null;

  for (const a of app.lab.approaches) {
    const r = app.results[a.id];
    const pair = a.choose?.find(([d]) => d === decisionId);

    if (r?.source !== 'bench' || typeof r[metric] !== 'number' || pair === undefined) continue;
    if (best === null || r[metric] < best.value) best = { approach: a, option: pair[1], value: r[metric] };
  }

  return best;
}

function renderReco() {
  const box = $('reco');
  const { results } = evaluation();
  const expert = level() === 'expert';

  box.replaceChildren();

  for (const decisionId of app.lab.decisions) {
    const decision = decisionById(catalog, decisionId);
    const r = results.find((x) => x.id === decisionId);
    const recommended = optionById(decision, r.recommended);
    const recorded = app.state.blueprint?.decisions?.[decisionId];
    const best = measuredBestFor(decisionId);
    const section = document.createElement('div');

    section.innerHTML = `
      <p class="note">${tr(decision.title)}</p>
      <p class="reco-pick">${tr(recommended.label)}</p>
      <p class="reco-why">${tr(r.because)}</p>`;

    const meta = document.createElement('div');

    meta.className = 'reco-meta';
    meta.append(chip(t('recommended'), 'ok'));

    if (best !== null) {
      const agrees = best.option === r.recommended;

      meta.append(chip(`${t('measuredBest')}: ${tr(optionById(decision, best.option).label)}`, agrees ? 'ok' : 'warn'));
      if (!agrees && !expert) section.append(Object.assign(document.createElement('p'), { className: 'note', textContent: t('disagreeWhy') }));
    }

    if (recorded !== undefined && recorded.source !== 'recommended') {
      const same = recorded.choice === r.recommended;

      meta.append(chip(`${same ? t('decided') : t('decidedOther')}: ${tr(optionById(decision, recorded.choice).label)}`, same ? 'ok' : 'warn'));
    }

    section.insertBefore(meta, section.querySelector('.reco-why').nextSibling);
    box.append(section);

    if (!expert) box.append(optionCard(decision));
  }

  box.append(actions());
}

function chip(textValue, kind) {
  const el = document.createElement('span');

  el.className = `chip ${kind}`;
  el.textContent = textValue;

  return el;
}

function optionCard(decision) {
  const approach = app.lab.approaches.find((a) => a.id === app.approach);
  const pair = approach?.choose?.find(([d]) => d === decision.id);
  const card = document.createElement('div');

  card.className = 'option-card';

  if (pair === undefined) {
    if (approach?.choose !== null) return document.createDocumentFragment();
    card.innerHTML = `<h3>${tr(approach?.label ?? '')}</h3><p class="tradeoff">${t('educational')}</p>`;

    return card;
  }

  const option = optionById(decision, pair[1]);

  card.innerHTML = `<h3>${tr(option.label)}</h3><p>${tr(option.summary)}</p><p class="tradeoff">${tr(option.tradeoffs)}</p>`;

  return card;
}

function actions() {
  const wrap = document.createElement('div');
  const approach = app.lab.approaches.find((a) => a.id === app.approach);
  const offline = !canWrite();

  wrap.className = 'reco-actions';

  const use = button(t('useThis'), 'plate accent', offline || approach?.choose === null, () => decide(approach.choose, evidence()));
  const { results } = evaluation();
  const pairs = app.lab.decisions.map((d) => [d, results.find((x) => x.id === d).recommended]);
  const rec = button(t('useRecommended'), 'plate', offline, () => decide(pairs, evidence()));

  wrap.append(use, rec);
  if (offline) wrap.append(Object.assign(document.createElement('p'), { className: 'note', textContent: skill().connected === false && app.state.offline !== true ? t('notConnectedTitle') : t('noProject') }));

  return wrap;
}

function button(label, className, disabled, onClick) {
  const b = document.createElement('button');

  b.type = 'button';
  b.className = className;
  b.textContent = label;
  b.disabled = disabled;
  b.addEventListener('click', onClick);

  return b;
}

function evidence() {
  const measured = { lab: app.lab.id, backend: renderer.backend.isWebGPUBackend === true ? 'webgpu' : 'webgl2', params: { ...app.params }, results: {} };

  for (const [id, r] of Object.entries(app.results)) {
    if (r.source !== 'bench') continue;
    measured.results[id] = { cpuMs: round(r.cpu), drawCalls: r.calls, triangles: r.tris, visible: r.visible, queryMs: round(r.query) };
  }

  return Object.keys(measured.results).length === 0 ? { ...measured, results: null } : measured;
}

function round(v) {
  return typeof v === 'number' ? Math.round(v * 1000) / 1000 : null;
}

async function decide(pairs, measured) {
  try {
    for (const [id, choice] of pairs) app.state = await saveDecision(id, choice, measured, null);

    app.syncKey = JSON.stringify([app.state.blueprint, app.state.skill]);
    app.receipt = pairs.map(([id, choice]) => ({ id, choice, backend: measured.results === null ? null : measured.backend }));
    toast(t('saved'));
    renderFlow();
    renderLink();
    renderRail();
    renderReco();
  } catch (error) {
    toast(`${t('error')}: ${error.message}`, true);
  }
}

/* ---------- benchmark ---------- */

function startBench() {
  if (app.bench !== null || app.session === null) return;

  const queue = app.lab.approaches.filter((a) => a.reload === undefined).map((a) => a.id);

  app.bench = { queue, index: -1, frames: 0, cpu: [], calls: 0, tris: 0, visible: null, query: [], restore: app.approach, time: 0, pending: false };
  $('bench').disabled = true;
  $('bench').textContent = t('benchRunning');
  nextBenchStep();
}

async function nextBenchStep() {
  const b = app.bench;

  b.index++;
  if (b.index >= b.queue.length) return finishBench();

  b.pending = true;
  app.approach = b.queue[b.index];
  renderHead();

  if (app.session.setApproach !== undefined) app.session.setApproach(app.approach, app.params);
  else await rebuild();

  b.frames = 0;
  b.cpu = [];
  b.query = [];
  b.time = 0;
  b.pending = false;
}

async function finishBench() {
  const restore = app.bench.restore;

  app.bench = null;
  $('bench').disabled = false;
  $('bench').textContent = t('bench');
  app.approach = restore;
  renderHead();

  if (app.session.setApproach !== undefined) app.session.setApproach(restore, app.params);
  else await rebuild();

  renderMetrics();
  renderReco();
}

function benchFrame(cpu) {
  const b = app.bench;

  if (b.pending) return;

  b.frames++;
  if (b.frames <= WARMUP_FRAMES) return;

  const sample = app.session.sample();

  b.cpu.push(cpu);
  if (typeof sample.query === 'number') b.query.push(sample.query);

  if (b.frames >= WARMUP_FRAMES + MEASURE_FRAMES) {
    app.results[app.approach] = {
      cpu: average(b.cpu),
      calls: app.live.calls,
      tris: app.live.tris,
      visible: sample.visible ?? null,
      query: b.query.length > 0 ? average(b.query) : null,
      queryNote: sample.queryNote ?? null,
      extra: sample.extra ?? null,
      source: 'bench'
    };
    b.pending = true;
    nextBenchStep();
  }
}

/* ---------- loop ---------- */

function resize() {
  const { width, height } = viewport.getBoundingClientRect();

  renderer.setSize(width, height, false);
  camera.aspect = width / Math.max(1, height);
  camera.updateProjectionMatrix();
}

let last = performance.now();

function frame() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);

  last = now;
  app.frame++;
  stats?.begin();

  if (app.session !== null && !app.building && app.bench?.pending !== true) {
    const benchActive = app.bench !== null;

    if (benchActive) app.bench.time += 1 / 60;
    app.clock += dt;

    const started = performance.now();
    const time = benchActive ? app.bench.time : app.clock;

    app.session.update(benchActive ? 1 / 60 : dt, time, app.params);
    controls.enabled = !isFlying() && !benchActive;
    if (controls.enabled) controls.update();
    renderer.render(scene, camera);

    const cpu = performance.now() - started;

    app.live.calls = renderer.info.render.drawCalls;
    app.live.tris = renderer.info.render.triangles;
    app.live.cpu.push(cpu);
    if (app.live.cpu.length > 60) app.live.cpu.shift();
    if (benchActive) benchFrame(cpu);
    if (!minimap.hidden && app.frame % 3 === 0 && app.session.minimap !== undefined) app.session.minimap(minimap.getContext('2d'), app.params);
  }

  stats?.end();
}

function renderAll() {
  document.documentElement.lang = getLang();
  $('lang').textContent = getLang() === 'it' ? 'EN' : 'IT';
  $('level-label').textContent = t('level');
  $('level').value = level();
  $('metrics-title').textContent = t('metrics');
  $('reco-title').textContent = t('reco');
  $('insight-title').textContent = t('insight');
  $('bench').textContent = app.bench === null ? t('bench') : t('benchRunning');
  $('project').textContent = app.state.offline === true ? t('noProject') : `${app.state.blueprint?.name ?? ''} · ${app.state.project}`;
  renderFlow();
  renderLink();
  renderRail();
  renderHead();
  renderParams();
  renderMetrics();
  renderReco();
  renderInsight();
  renderExtra();
}

async function boot() {
  app.state = await loadState();
  app.syncKey = JSON.stringify([app.state.blueprint, app.state.skill]);
  setLang(app.state.user.lang ?? (navigator.language.toLowerCase().startsWith('it') ? 'it' : 'en'));

  await renderer.init();
  await prepareInstancedRenderer(renderer);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  stats = new Stats(renderer, { scene, remember: true });

  const badge = $('backend');
  const webgpu = renderer.backend.isWebGPUBackend === true;

  badge.textContent = webgpu ? 'WebGPU' : 'WebGL2';
  badge.className = webgpu ? 'badge webgpu' : 'badge';

  new ResizeObserver(resize).observe(viewport);
  resize();

  $('bench').addEventListener('click', startBench);
  $('lang').addEventListener('click', async () => {
    setLang(getLang() === 'it' ? 'en' : 'it');
    if (app.state.offline !== true) app.state = await saveUser({ lang: getLang() });
    renderAll();
  });
  $('level').addEventListener('change', async (e) => {
    app.state.user.level = e.target.value;
    if (app.state.offline !== true) app.state = await saveUser({ level: e.target.value });
    renderAll();
  });

  setInterval(() => {
    if (app.session !== null && app.bench === null) renderMetrics();
  }, 300);
  setInterval(() => syncState().catch(() => {}), 2000);

  const requested = LABS.find((l) => l.id === url.searchParams.get('lab')) ?? instancing;

  renderer.setAnimationLoop(frame);
  await activate(requested);
  window.__forgeLab = app;
}

boot().catch((error) => {
  console.error(error);
  toast(`${t('error')}: ${error.message}`, true);
});
