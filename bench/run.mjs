// The js-framework-benchmark operations, timed inside the page.
//
//   script  from the click until the DOM is up to date
//   total   the same, plus the style and layout work it causes
//
// A processor that has been idle runs slowly for its first few milliseconds, so
// each sample starts with `--warm` milliseconds of busy waiting, as in
// tracker.mjs. `--warm 0` turns that off.
//
//   node bench/run.mjs [--rounds 5] [--warm 10] [--serve]
import { mkdir, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../bin/serve.mjs';
import { RUST_NAME } from './baseline.mjs';
import { buildAll, RUST } from './build.mjs';

const flag = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : Number(process.argv[i + 1]);
};
const rounds = flag('rounds', 5);
const warm = flag('warm', 10);
const FRAMEWORKS = ['vanilla', 'super-crunch-ui', RUST_NAME, 'solid', 'react'];
const directory = (framework) => (framework === RUST_NAME ? RUST : framework);

// `before` runs ahead of every sample, and is not timed.
const OPERATIONS = [
  { name: 'create 1,000 rows', before: ['clear'], click: '#run', rows: 1000 },
  { name: 'replace 1,000 rows', before: ['run'], click: '#run', rows: 1000 },
  { name: 'update every 10th of 1,000', before: ['run'], click: '#update', rows: 1000 },
  { name: 'select row', before: ['run'], click: '#tbody tr:nth-child(5) td:nth-child(2) a', rows: 1000 },
  { name: 'swap rows', before: ['run'], click: '#swaprows', rows: 1000 },
  { name: 'remove row', before: ['run'], click: '#tbody tr:nth-child(5) td:nth-child(3) span', rows: 999 },
  { name: 'create 10,000 rows', before: ['clear'], click: '#runlots', rows: 10000, samples: 5 },
  { name: 'append 1,000 to 10,000', before: ['clear', 'runlots'], click: '#add', rows: 11000, samples: 5 },
  { name: 'clear 1,000 rows', before: ['run'], click: '#clear', rows: 0 },
];

const out = await buildAll();
const server = await serve(out);
if (process.argv.includes('--serve')) {
  console.log(`Open ${server.url}`);
  await new Promise(() => {});
}

const browser = await chromium.launch({ args: ['--js-flags=--expose-gc'] });
const results = Object.fromEntries(OPERATIONS.map((o) => [o.name, Object.fromEntries(FRAMEWORKS.map((f) => [f, { script: [], total: [] }]))]));

for (let round = 0; round < rounds; round++) {
  // A different order each time, so that heat and turbo hit everyone equally.
  for (let k = 0; k < FRAMEWORKS.length; k++) {
    const framework = FRAMEWORKS[(k + round) % FRAMEWORKS.length];
    const page = await browser.newPage();
    await page.goto(`${server.url}rows/${directory(framework)}/`);
    await page.waitForFunction((wasm) => (wasm ? window.app : document.querySelector('#run')), framework.startsWith('super-crunch-ui'));
    for (const operation of OPERATIONS) {
      const samples = await page.evaluate(measure, { ...operation, warm });
      results[operation.name][framework].script.push(...samples.map((s) => s[0]));
      results[operation.name][framework].total.push(...samples.map((s) => s[1]));
    }
    await page.close();
  }
  process.stderr.write(`round ${round + 1}/${rounds}\n`);
}
const version = browser.version();
await browser.close();
server.close();

async function measure({ before, click, rows, samples = 10, warm }) {
  const tbody = document.querySelector('#tbody');
  const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  const press = (selector) => document.querySelector(selector).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  const out = [];
  const warmup = 5;
  for (let i = 0; i < samples + warmup; i++) {
    for (const id of before) {
      press(`#${id}`);
      await frame();
    }
    globalThis.gc?.();
    await frame();
    document.body.offsetHeight;
    const target = document.querySelector(click);
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    for (const until = performance.now() + warm; performance.now() < until; );
    const start = performance.now();
    target.dispatchEvent(event);
    // React finishes the update in a microtask.
    await null;
    const scripted = performance.now();
    document.body.offsetHeight;
    const done = performance.now();
    if (tbody.children.length !== rows) throw new Error(`expected ${rows} rows, found ${tbody.children.length}`);
    if (i >= warmup) out.push([scripted - start, done - start]);
    await frame();
  }
  return out;
}

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const summary = OPERATIONS.map(({ name }) => ({
  name,
  ...Object.fromEntries(FRAMEWORKS.map((f) => [f, { script: median(results[name][f].script), total: median(results[name][f].total) }])),
}));

const lines = [];
for (const kind of ['script', 'total']) {
  lines.push(`\n### ${kind === 'script' ? 'Script only' : 'Script, style and layout'} (median ms, lower is better)\n`);
  lines.push(`| operation | ${FRAMEWORKS.join(' | ')} |`, `|---|${FRAMEWORKS.map(() => '--:').join('|')}|`);
  for (const row of summary) lines.push(`| ${row.name} | ${FRAMEWORKS.map((f) => row[f][kind].toFixed(2)).join(' | ')} |`);
  const ratio = (f) => Math.exp(summary.reduce((sum, r) => sum + Math.log(r[f][kind] / r.vanilla[kind]), 0) / summary.length);
  lines.push(`| **relative to vanilla** (geometric mean) | ${FRAMEWORKS.map((f) => `**${ratio(f).toFixed(2)}**`).join(' | ')} |`);
}
const text = lines.join('\n');
console.log(text);
await mkdir(join(import.meta.dirname, 'results'), { recursive: true });
await writeFile(join(import.meta.dirname, 'results', 'rows.json'), JSON.stringify({ browser: version, cpu: cpus()[0].model, date: new Date().toISOString(), rounds, warm, summary }, null, 2));
