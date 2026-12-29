// The grid at a fixed load, measured from outside so that every version is
// timed the same way.
//
//   update  time spent in the frame callback, until the DOM is up to date
//   frame   the same plus style, layout and paint: all main-thread work
//   fps     what the display would get, at most 60 here
import { mkdir, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../bin/serve.mjs';
import { RUST_NAME } from './baseline.mjs';
import { buildAll, RUST } from './build.mjs';

const VERSIONS = { vanilla: 'vanilla/', 'super-crunch-ui': 'super-crunch-ui/', [RUST_NAME]: `${RUST}/`, solid: 'solid/', 'react (tuned)': 'react/?tuned', react: 'react/' };
const LOADS = [
  { size: 100, percent: 1 }, { size: 100, percent: 10 }, { size: 100, percent: 50 }, { size: 200, percent: 10 }, { size: 200, percent: 50 },
  { size: 300, percent: 10 }, { size: 300, percent: 50 },
  // About as fast as a mid-range phone.
  { size: 100, percent: 10, slowdown: 4 }, { size: 100, percent: 50, slowdown: 4 },
];
const SECONDS = 2.5;
const ROUNDS = 3;

const server = await serve(await buildAll(['grid']));
const browser = await chromium.launch();
const samples = {};

for (let round = 0; round < ROUNDS; round++) {
  const names = Object.keys(VERSIONS);
  for (let k = 0; k < names.length; k++) {
    const name = names[(k + round) % names.length];
    const page = await browser.newPage({ viewport: { width: 1000, height: 1000 } });
    // Time every frame callback, and everything until the browser is idle again.
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window);
      window.frames_ = [];
      const channel = new MessageChannel();
      let current = null;
      channel.port1.onmessage = () => { current.frame = performance.now() - current.start; window.frames_.push(current); current = null; };
      window.requestAnimationFrame = (f) => raf((t) => {
        const start = performance.now();
        f(t);
        const update = performance.now() - start;
        if (current) current.update += update;
        else {
          current = { start, update, frame: 0 };
          channel.port2.postMessage(0); // delivered after this frame is painted
        }
      });
    });
    await page.goto(`${server.url}grid/${VERSIONS[name]}`);
    await page.waitForFunction(() => document.querySelectorAll('#grid i').length === 90000);
    const cdp = await page.context().newCDPSession(page);
    for (const { size, percent, slowdown = 1 } of LOADS) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
      await page.selectOption('#size', String(size));
      await page.locator('#percent').fill(String(percent));
      await page.waitForTimeout(700);
      const frames = await page.evaluate(async (seconds) => {
        window.frames_.length = 0;
        const start = performance.now();
        const before = document.querySelector('#grid').innerHTML;
        await new Promise((done) => setTimeout(done, seconds * 1000));
        if (document.querySelector('#grid').innerHTML === before) throw new Error('the grid is not changing');
        return { list: window.frames_.map((f) => [f.update, f.frame]), ms: performance.now() - start };
      }, SECONDS);
      const entry = ((samples[`${size} x ${size}, ${percent}%${slowdown > 1 ? `, ${slowdown}x slower CPU` : ''}`] ??= {})[name] ??= { update: [], frame: [], fps: [] });
      entry.update.push(...frames.list.map((f) => f[0]));
      entry.frame.push(...frames.list.map((f) => f[1]));
      entry.fps.push((frames.list.length * 1000) / frames.ms);
    }
    await page.close();
  }
  process.stderr.write(`round ${round + 1}/${ROUNDS}\n`);
}
const version = browser.version();
await browser.close();
server.close();

const quantile = (list, q) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))];
const summary = Object.entries(samples).map(([load, byName]) => ({
  load,
  ...Object.fromEntries(Object.entries(byName).map(([name, s]) => [name, {
    update: quantile(s.update, 0.5), frame: quantile(s.frame, 0.5), frameP95: quantile(s.frame, 0.95), fps: quantile(s.fps, 0.5),
  }])),
}));
const names = Object.keys(VERSIONS);
for (const [kind, title] of [['update', 'Update, median ms'], ['frame', 'Whole frame, median ms'], ['frameP95', 'Whole frame, 95th percentile ms'], ['fps', 'Frames per second (60 at most)']]) {
  console.log(`\n### ${title}\n\n| grid, share changing per frame | ${names.join(' | ')} |\n|---|${names.map(() => '--:').join('|')}|`);
  for (const row of summary) console.log(`| ${row.load} | ${names.map((n) => row[n][kind].toFixed(kind === 'fps' ? 0 : 2)).join(' | ')} |`);
}
await mkdir(join(import.meta.dirname, 'results'), { recursive: true });
await writeFile(join(import.meta.dirname, 'results', 'grid.json'), JSON.stringify({ browser: version, cpu: cpus()[0].model, date: new Date().toISOString(), summary }, null, 2));
