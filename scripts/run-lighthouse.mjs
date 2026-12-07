// Wekelijkse Lighthouse-meting voor optios.net
// - meet elke pagina uit config/pages.json op mobiel en desktop
// - doet per combinatie RUNS metingen en bewaart de mediaan (Lighthouse-scores schommelen)
// - schrijft data/history.csv (voor Google Sheets / Looker Studio),
//   data/latest.json en data/runs/<datum>.json (details voor de analyse)

import fs from 'node:fs';
import path from 'node:path';
import lighthouse from 'lighthouse';
import desktopConfig from 'lighthouse/core/config/desktop-config.js';
import * as chromeLauncher from 'chrome-launcher';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PAGES_FILE = process.env.PAGES_FILE || path.join(ROOT, 'config', 'pages.json');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const RUNS = Number(process.env.RUNS || 3);
const DEVICES = (process.env.DEVICES || 'mobiel,desktop').split(',');
const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'];

const CSV_COLUMNS = [
  'datum', 'week', 'pagina', 'url', 'apparaat',
  'performance', 'accessibility', 'best_practices', 'seo',
  'lcp_ms', 'fcp_ms', 'tbt_ms', 'cls', 'speed_index_ms',
  'seo_problemen', 'toegankelijkheid_problemen', 'status', 'seo_problemen_lijst',
];

// ---------- hulpfuncties ----------

function brusselsDate(d = new Date()) {
  // YYYY-MM-DD in Brusselse tijd
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels' }).format(d);
}

function isoWeek(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z');
  const day = (d.getUTCDay() + 6) % 7; // maandag = 0
  d.setUTCDate(d.getUTCDate() - day + 3); // donderdag van deze week
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((d - firstThursday) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function parseCsv(text) {
  // eenvoudige CSV-parser met ondersteuning voor quotes
  const rows = [];
  let row = [], cell = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else cell += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const score = (lhr, cat) => {
  const s = lhr.categories?.[cat]?.score;
  return typeof s === 'number' ? Math.round(s * 100) : null;
};
const num = (lhr, id) => {
  const v = lhr.audits?.[id]?.numericValue;
  return typeof v === 'number' ? v : null;
};

function failedAudits(lhr, cat) {
  const refs = lhr.categories?.[cat]?.auditRefs || [];
  return refs
    .filter((r) => r.weight > 0)
    .map((r) => lhr.audits[r.id])
    .filter((a) => a && typeof a.score === 'number' && a.score < 1)
    .map((a) => ({ id: a.id, titel: a.title }));
}

function topOpportunities(lhr, max = 5) {
  const refs = lhr.categories?.performance?.auditRefs || [];
  return refs
    .map((r) => lhr.audits[r.id])
    .filter((a) => a && typeof a.score === 'number' && a.score < 0.9)
    .map((a) => {
      const ms = a.details?.overallSavingsMs || 0;
      const metric = a.metricSavings ? Object.values(a.metricSavings).reduce((x, y) => x + (y || 0), 0) : 0;
      return { id: a.id, titel: a.title, besparing_ms: Math.round(Math.max(ms, metric)), weergave: a.displayValue || '' };
    })
    .filter((o) => o.besparing_ms > 0)
    .sort((a, b) => b.besparing_ms - a.besparing_ms)
    .slice(0, max);
}

async function runOnce(url, device) {
  const chrome = await chromeLauncher.launch({
    chromePath: process.env.CHROME_PATH || undefined,
    chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });
  try {
    const flags = { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: CATEGORIES };
    const result = await lighthouse(url, flags, device === 'desktop' ? desktopConfig : undefined);
    return result.lhr;
  } finally {
    await chrome.kill();
  }
}

async function measure(page, device) {
  const lhrs = [];
  const errors = [];
  for (let i = 0; i < RUNS; i++) {
    try {
      const lhr = await runOnce(page.url, device);
      if (lhr.runtimeError) errors.push(lhr.runtimeError.message || lhr.runtimeError.code);
      else if (score(lhr, 'performance') !== null) lhrs.push(lhr);
    } catch (e) {
      errors.push(String(e.message || e));
    }
  }
  if (!lhrs.length) {
    console.log(`  ✗ ${page.label} (${device}): ${errors[0] || 'geen resultaat'}`);
    return { ok: false, error: errors[0] || 'geen resultaat' };
  }
  // mediaan-run op basis van performance-score
  lhrs.sort((a, b) => score(a, 'performance') - score(b, 'performance'));
  const lhr = lhrs[Math.floor((lhrs.length - 1) / 2)];
  const res = {
    ok: true,
    lighthouse_versie: lhr.lighthouseVersion,
    finale_url: lhr.finalDisplayedUrl,
    scores: {
      performance: score(lhr, 'performance'),
      accessibility: score(lhr, 'accessibility'),
      best_practices: score(lhr, 'best-practices'),
      seo: score(lhr, 'seo'),
    },
    performance_per_run: lhrs.map((l) => score(l, 'performance')),
    metrics: {
      lcp_ms: Math.round(num(lhr, 'largest-contentful-paint') ?? 0),
      fcp_ms: Math.round(num(lhr, 'first-contentful-paint') ?? 0),
      tbt_ms: Math.round(num(lhr, 'total-blocking-time') ?? 0),
      cls: Number((num(lhr, 'cumulative-layout-shift') ?? 0).toFixed(3)),
      speed_index_ms: Math.round(num(lhr, 'speed-index') ?? 0),
    },
    seo_problemen: failedAudits(lhr, 'seo'),
    toegankelijkheid_problemen: failedAudits(lhr, 'accessibility'),
    best_practices_problemen: failedAudits(lhr, 'best-practices'),
    grootste_snelheidswinsten: topOpportunities(lhr),
    mislukte_runs: errors.length,
  };
  console.log(`  ✓ ${page.label} (${device}): perf ${res.scores.performance} · seo ${res.scores.seo} · runs ${res.performance_per_run.join('/')}`);
  return res;
}

// ---------- hoofdprogramma ----------

const config = JSON.parse(fs.readFileSync(PAGES_FILE, 'utf8'));
// Een geplande run hoort bij de zondag waarop hij gepland was. GitHub start geplande runs
// soms uren te laat (bv. pas maandagnacht); dan telt de meting nog voor die zondag.
function meetdatum() {
  const vandaag = brusselsDate();
  if (process.env.GITHUB_EVENT_NAME !== 'schedule') return vandaag;
  const d = new Date(vandaag + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - d.getUTCDay()); // terug naar de laatste zondag
  return d.toISOString().slice(0, 10);
}

const datum = meetdatum();
const week = isoWeek(datum);
console.log(`SEO-meting ${datum} (${week}) — ${config.pages.length} pagina's × ${DEVICES.length} apparaten × ${RUNS} runs`);

const results = [];
for (const page of config.pages) {
  for (const device of DEVICES) {
    const r = await measure(page, device);
    results.push({ pagina: page.label, url: page.url, apparaat: device, ...r });
  }
}

fs.mkdirSync(path.join(DATA_DIR, 'runs'), { recursive: true });

// 1) history.csv: rijen van vandaag vervangen (zodat een tweede run op dezelfde dag geen dubbels maakt)
const csvPath = path.join(DATA_DIR, 'history.csv');
let existing = [];
if (fs.existsSync(csvPath)) {
  const rows = parseCsv(fs.readFileSync(csvPath, 'utf8')).filter((r) => r.length > 1);
  existing = rows.slice(1).filter((r) => r[0] !== datum);
}
const newRows = results.map((r) => [
  datum, week, r.pagina, r.url, r.apparaat,
  r.scores?.performance, r.scores?.accessibility, r.scores?.best_practices, r.scores?.seo,
  r.metrics?.lcp_ms, r.metrics?.fcp_ms, r.metrics?.tbt_ms, r.metrics?.cls, r.metrics?.speed_index_ms,
  r.ok ? r.seo_problemen.length : '', r.ok ? r.toegankelijkheid_problemen.length : '',
  r.ok ? 'ok' : `fout: ${r.error}`,
  r.ok ? r.seo_problemen.map((p) => p.titel).join(' | ') : '',
]);
const allRows = [...existing, ...newRows];
fs.writeFileSync(
  csvPath,
  [CSV_COLUMNS, ...allRows].map((row) => row.map(csvCell).join(',')).join('\n') + '\n',
);

// 2) latest.json + snapshot per datum
const ok = results.filter((r) => r.ok);
const avg = (key) => (ok.length ? Math.round(ok.reduce((s, r) => s + r.scores[key], 0) / ok.length) : null);
const snapshot = {
  datum,
  week,
  site: 'https://www.optios.net',
  runs_per_meting: RUNS,
  gemiddelden: {
    performance: avg('performance'),
    accessibility: avg('accessibility'),
    best_practices: avg('best_practices'),
    seo: avg('seo'),
  },
  aantal_metingen: results.length,
  mislukte_metingen: results.length - ok.length,
  resultaten: results,
};
fs.writeFileSync(path.join(DATA_DIR, 'latest.json'), JSON.stringify(snapshot, null, 2) + '\n');
fs.writeFileSync(path.join(DATA_DIR, 'runs', `${datum}.json`), JSON.stringify(snapshot, null, 2) + '\n');

console.log(`Klaar: ${ok.length}/${results.length} metingen gelukt. Gemiddelden:`, snapshot.gemiddelden);
if (!ok.length) process.exit(1);
