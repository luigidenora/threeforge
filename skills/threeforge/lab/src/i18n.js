const STRINGS = {
  it: {
    level: 'Livello',
    metrics: 'Misure',
    reco: 'Per il tuo caso',
    insight: 'Cosa osservare',
    bench: 'Benchmark',
    benchRunning: 'Misuro…',
    approach: 'Approccio',
    cpu: 'CPU ms',
    calls: 'Draw call',
    tris: 'Triangoli',
    visible: 'Visibili',
    query: 'Query ms',
    live: 'dal vivo',
    measured: 'misurato',
    notMeasured: 'non misurato',
    metricsNote: 'CPU ms = tempo JavaScript di update + render per frame, medio. Non è tempo GPU: quello è nell\'overlay in basso a destra (se il browser espone i timestamp). Premi Benchmark per misurare ogni approccio sullo stesso percorso di camera.',
    recommended: 'Raccomandato dal catalogo',
    measuredBest: 'Più veloce qui',
    decided: 'Scelto nel progetto',
    decidedOther: 'Nel progetto hai scelto',
    useThis: 'Usa nel progetto',
    useRecommended: 'Usa il raccomandato',
    saved: 'Salvato in threeforge.json',
    saveProfile: 'Salva come mio caso',
    profileSaved: 'Profilo aggiornato',
    educational: 'Solo didattico: non è un\'opzione del progetto.',
    noProject: 'Nessun progetto collegato: le scelte non vengono salvate.',
    autopilot: 'Pilota automatico',
    minimap: 'Mappa del culling',
    levels: 'Colori per livello LOD',
    clamped: 'Limitato a {n} per non bloccare la pagina',
    needsTitle: 'Di cosa ha bisogno la tua scena',
    capsTitle: 'Capacità di questo browser',
    reloadBackend: 'Ricarico con il backend {b}…',
    error: 'Errore',
    agree: 'misura e catalogo concordano',
    disagree: 'misura e catalogo divergono',
    disagreeWhy: 'Il catalogo pesa anche la manutenzione e i casi che questo benchmark non copre (dispositivi deboli, crescita della scena). Se la misura sulla tua macchina vince in modo netto e ripetibile, scegli pure l\'approccio misurato: la misura viene salvata come prova.',
    expertHint: 'Modalità esperto: spiegazioni compresse.'
  },
  en: {
    level: 'Level',
    metrics: 'Measurements',
    reco: 'For your case',
    insight: 'What to watch',
    bench: 'Benchmark',
    benchRunning: 'Measuring…',
    approach: 'Approach',
    cpu: 'CPU ms',
    calls: 'Draw calls',
    tris: 'Triangles',
    visible: 'Visible',
    query: 'Query ms',
    live: 'live',
    measured: 'measured',
    notMeasured: 'not measured',
    metricsNote: 'CPU ms = JavaScript time of update + render per frame, averaged. It is not GPU time: that is in the overlay at the bottom right (when the browser exposes timestamps). Press Benchmark to measure every approach on the same camera path.',
    recommended: 'Recommended by the catalog',
    measuredBest: 'Fastest here',
    decided: 'Chosen for the project',
    decidedOther: 'In the project you chose',
    useThis: 'Use in project',
    useRecommended: 'Use the recommended one',
    saved: 'Saved to threeforge.json',
    saveProfile: 'Save as my case',
    profileSaved: 'Profile updated',
    educational: 'Educational only: not a project option.',
    noProject: 'No project connected: choices are not saved.',
    autopilot: 'Autopilot',
    minimap: 'Culling map',
    levels: 'Color by LOD level',
    clamped: 'Clamped to {n} to keep the page responsive',
    needsTitle: 'What your scene needs',
    capsTitle: 'This browser\'s capabilities',
    reloadBackend: 'Reloading with the {b} backend…',
    error: 'Error',
    agree: 'measurement and catalog agree',
    disagree: 'measurement and catalog differ',
    disagreeWhy: 'The catalog also weighs maintenance and cases this benchmark does not cover (weak devices, scene growth). If the measurement on your machine wins clearly and repeatably, choose the measured approach: the measurement is saved as evidence.',
    expertHint: 'Expert mode: compressed explanations.'
  }
};

let current = 'it';

export function setLang(lang) {
  current = lang === 'en' ? 'en' : 'it';
}

export function getLang() {
  return current;
}

export function t(key, vars = {}) {
  const raw = STRINGS[current][key] ?? STRINGS.en[key] ?? key;

  return raw.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}

/** Picks the current language from a `{ it, en }` object. */
export function tr(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;

  return value[current] ?? value.en ?? '';
}
