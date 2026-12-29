// What calls into browser APIs cost, next to the same calls made by JS.
//
// `super-crunch-ui` is this repository, written in Blood. The other is the
// Rust implementation it was converted from: see `bench/baseline.mjs`.
import { chromium } from 'playwright';
import { join, resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { build } from '../bin/build.mjs';
import { serve } from '../bin/serve.mjs';
import { buildRust, RUST_NAME } from './baseline.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const out = join(ROOT, 'target', 'bench-media');
await build(join(ROOT, 'examples', 'media'), { out: join(out, 'blood') });
await buildRust('media', { out: join(out, 'rust') });
const server = await serve(out);
const browser = await chromium.launch();

const open = async (directory) => {
  const page = await browser.newPage();
  await page.goto(`${server.url}${directory}/`);
  await page.waitForFunction(() => window.app);
  return page;
};

/** What the page's own measurement says, as the median of several. */
async function measured(directory) {
  const page = await open(directory);
  const samples = [];
  for (let i = 0; i < 7; i++) {
    await page.click('#measure');
    await page.waitForTimeout(400);
    samples.push((await page.locator('#cost').textContent()).match(/\d+/g).map(Number));
  }
  await page.close();
  const median = (k) => samples.map((s) => s[k]).sort((a, b) => a - b)[samples.length >> 1];
  // The Blood version also times calls during which JS may call the app back.
  return { withResult: median(0), noResult: median(1), queued: median(2), ...(samples[0].length > 3 ? { reentrant: median(3) } : {}) };
}

const page = await open('blood');
const js = await page.evaluate(() => {
  const context = document.createElement('canvas').getContext('2d');
  const time = (f) => {
    for (let k = 0; k < 3; k++) f();
    const start = performance.now();
    f();
    return performance.now() - start;
  };
  let sum = 0;
  const read = time(() => { for (let i = 0; i < 100_000; i++) sum += Math.abs(-1.5); });
  const call = time(() => { for (let i = 0; i < 100_000; i++) context.moveTo(i, 1); });
  return { read: read * 10, call: call * 10, sum };
});
await page.close();
const wasm = await measured('blood');
const rust = await measured('rust');
const result = { js: { withResult: js.read, noResult: js.call }, wasm, rust };

const cell = (n, width) => (n === undefined ? '' : String(typeof n === 'number' ? Math.round(n) : n)).padStart(width);
const row = (label, a, b, c) => `${label.padEnd(42)}${cell(a, 7)}   ${cell(b, 15)}   ${cell(c, RUST_NAME.length)}`;
console.log([
  row('nanoseconds per call', 'from JS', 'super-crunch-ui', RUST_NAME),
  row('Math.abs(1.5), with a result', js.read, wasm.withResult, rust.withResult),
  row('context.moveTo(x, y), without', js.call, wasm.noResult, rust.noResult),
  row('  queued, to run with the batch', undefined, wasm.queued, rust.queued),
  // In the Rust version every call is one of these.
  row('  where JS may call the app back', undefined, wasm.reentrant, rust.noResult),
].join('\n'));
await mkdir(join(import.meta.dirname, 'results'), { recursive: true });
await writeFile(join(import.meta.dirname, 'results', 'bridge.json'), JSON.stringify(result, null, 2));
await browser.close();
server.close();
