// How soon a page shows its content, and how soon it works, on an empty cache.
//
//   painted  first contentful paint
//   ready    tracker: a click on "Next" turns the page
//            grid: the 300 x 300 boxes are there and change
//
// A super-crunch-ui build can ship its first screen as HTML. The tracker does, and
// the grid does not, as its first screen has 90,000 elements. Each is measured
// the other way round as well. React and Solid could prerender too, with a
// server or a build step, which these versions do not have.
//
//   node bench/load.mjs [--app tracker]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../bin/serve.mjs';
import { build } from '../bin/build.mjs';
import { buildRust, RUST_NAME } from './baseline.mjs';
import { buildAll, RUST } from './build.mjs';

const ROOT = join(import.meta.dirname, '..');
const BARE = 'super-crunch-ui, not prerendered';
const SHIPPED = 'super-crunch-ui, prerendered';
// The Rust implementation this one was converted from: see `bench/baseline.mjs`.
const RUST_BARE = `${RUST_NAME}, not prerendered`;
const RUST_SHIPPED = `${RUST_NAME}, prerendered`;
const directory = (name) => (name === RUST_NAME ? RUST : name);
// `ready` runs in the page before anything else and sets `window.ready_`.
const APPS = {
  tracker: {
    versions: ['super-crunch-ui', BARE, RUST_NAME, RUST_BARE, 'solid', 'react'],
    other: { name: BARE, rust: RUST_BARE, prerender: false },
    viewport: { width: 1440, height: 900 },
    // Keeps clicking "Next" whenever the page changes, until that has an effect.
    // A prerendered page has the button long before it does anything.
    ready: () => {
      window.ready_ = new Promise((done) => {
        new MutationObserver((records, observer) => {
          if (/^Page [2-9]/.test(document.querySelector('#page')?.textContent ?? '')) {
            observer.disconnect();
            done(performance.now());
          } else {
            document.querySelector('#next')?.click();
          }
        }).observe(document, { subtree: true, childList: true, characterData: true });
      });
    },
  },
  grid: {
    versions: ['vanilla', 'super-crunch-ui', SHIPPED, RUST_NAME, RUST_SHIPPED, 'solid', 'react'],
    other: { name: SHIPPED, rust: RUST_SHIPPED, prerender: true },
    viewport: { width: 1000, height: 1000 },
    // The apps change boxes every frame, so the first change after the grid
    // exists proves that the code runs.
    ready: () => {
      window.ready_ = new Promise((done) => {
        new MutationObserver((records, observer) => {
          const live = records.some((r) => r.type === 'attributes' && r.target.parentNode?.id === 'grid');
          if (!live || document.querySelectorAll('#grid i').length !== 90000) return;
          observer.disconnect();
          done(performance.now());
        }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
      });
    },
  },
};
const only = process.argv.indexOf('--app');
const NAMES = only < 0 ? Object.keys(APPS) : [process.argv[only + 1]];
const CONDITIONS = {
  'this machine, no delay': {},
  'fast 4G, 4x slower CPU': { latency: 60, kbps: 9000, slowdown: 4 },
  'slow 4G, 4x slower CPU': { latency: 150, kbps: 1600, slowdown: 4 },
};
const ROUNDS = 7;

const out = await buildAll(NAMES);
for (const app of NAMES) {
  const { name, rust, prerender } = APPS[app].other;
  await build(join(ROOT, 'examples', app), { out: join(out, app, name), prerender });
  await buildRust(app, { out: join(out, app, rust), prerender });
}

const server = await serve(out);
const browser = await chromium.launch();
const samples = Object.fromEntries(NAMES.map((app) => [app, {}]));
for (let round = 0; round < ROUNDS; round++) {
  for (const app of NAMES) for (const [condition, { latency = 0, kbps, slowdown = 1 }] of Object.entries(CONDITIONS)) {
    const { versions, viewport, ready: watch } = APPS[app];
    for (let k = 0; k < versions.length; k++) {
      const name = versions[(k + round) % versions.length];
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      if (kbps) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: (kbps * 1000) / 8, uploadThroughput: (kbps * 1000) / 8 });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
      let bytes = 0;
      cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; });
      await page.addInitScript(watch);
      await page.goto(`${server.url}${app}/${encodeURIComponent(directory(name))}/`);
      const ready = await page.evaluate(() => window.ready_);
      const painted = await page.evaluate(() => new Promise((done) => {
        new PerformanceObserver((list) => {
          const entry = list.getEntriesByName('first-contentful-paint')[0];
          if (entry) done(entry.startTime);
        }).observe({ type: 'paint', buffered: true });
      }));
      const entry = ((samples[app][condition] ??= {})[name] ??= { painted: [], ready: [], bytes: [] });
      entry.painted.push(painted);
      entry.ready.push(ready);
      entry.bytes.push(bytes);
      await context.close();
    }
  }
  process.stderr.write(`round ${round + 1}/${ROUNDS}\n`);
}
const version = browser.version();
await browser.close();
server.close();

const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const summaries = {};
for (const app of NAMES) {
  const { versions } = APPS[app];
  const summary = (summaries[app] = Object.entries(samples[app]).map(([load, byName]) => ({
    load,
    ...Object.fromEntries(Object.entries(byName).map(([name, s]) => [name, { painted: median(s.painted), ready: median(s.ready), kB: median(s.bytes) / 1024 }])),
  })));
  console.log(`\n## ${app}`);
  for (const [kind, title] of [['painted', 'First contentful paint, median ms'], ['ready', 'Ready, median ms'], ['kB', 'Transferred, kB']]) {
    console.log(`\n### ${title}\n\n| conditions | ${versions.join(' | ')} |\n|---|${versions.map(() => '--:').join('|')}|`);
    for (const row of summary) console.log(`| ${row.load} | ${versions.map((n) => row[n][kind].toFixed(0)).join(' | ')} |`);
  }
}
// `summary` is the grid, as before there was a second app.
const file = join(import.meta.dirname, 'results', 'load.json');
const saved = JSON.parse(await readFile(file, 'utf8').catch(() => '{}'));
await mkdir(join(import.meta.dirname, 'results'), { recursive: true });
await writeFile(file, JSON.stringify({
  browser: version, cpu: cpus()[0].model, date: new Date().toISOString(),
  summary: summaries.grid ?? saved.summary, tracker: summaries.tracker ?? saved.tracker,
}, null, 2));
