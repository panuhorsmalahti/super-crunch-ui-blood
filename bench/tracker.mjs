// The issue tracker: the same interactions, timed inside the page, in every
// version. After each one the pages are compared, so that all versions are known
// to have done the same thing.
//
//   script  from the event until the DOM is up to date
//   total   the same, plus the style and layout work it causes
//
// A processor that has been idle runs slowly for the first few milliseconds of
// work. The quicker a version is, the more of its time falls into that span,
// and so does the layout after it, which is the same work for every version.
// So each sample starts with `--warm` milliseconds of busy waiting. `--warm 0`
// shows the difference.
//
//   node bench/tracker.mjs [--rounds 5] [--samples 10] [--n 20000] [--warm 10] [--only solid,react] [--op search] [--serve]
//
// `super-crunch-ui` is this repository, written in Blood. `super-crunch-ui (Rust)`
// is the Rust implementation it was converted from: see `bench/baseline.mjs`.
import { mkdir, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../bin/serve.mjs';
import { RUST_NAME } from './baseline.mjs';
import { buildAll, RUST } from './build.mjs';

const option = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
};
const rounds = Number(option('rounds', 5));
const samples = Number(option('samples', 10));
const count = Number(option('n', 20000));
const warm = Number(option('warm', 10));
const ALL = ['super-crunch-ui', RUST_NAME, 'solid', 'react'];
const directory = (framework) => (framework === RUST_NAME ? RUST : framework);
const FRAMEWORKS = option('only') ? option('only').split(',') : ALL;

const click = (selector) => ({ do: 'click', selector });
const type = (selector, value) => ({ do: 'type', selector, value });
const append = (selector, value) => ({ do: 'type', selector, value, append: true });
const choose = (selector, value) => ({ do: 'choose', selector, value });
const chooseNext = (selector) => ({ do: 'choose', selector, next: true });
const row = (n) => `#issues tbody tr:nth-child(${n})`;

// `before` runs ahead of every sample and is not timed. `changes` marks the
// ones that leave other data behind, which is then loaded again.
const OPERATIONS = [
  { name: 'search: type one letter', run: type('#search', 'l') },
  { name: 'search: narrow to two words', before: [type('#search', 'login')], run: type('#search', 'login mobile') },
  { name: 'search: clear', before: [type('#search', 'login mobile')], run: type('#search', '') },
  { name: 'filter by status', run: click('#statuses li:nth-child(3) button') },
  { name: 'filter by assignee', run: choose('#assignee', '5') },
  { name: 'sort by title', run: click('button[data-sort=title]') },
  { name: 'reverse the sort', before: [click('button[data-sort=title]')], run: click('button[data-sort=title]') },
  { name: 'next page', run: click('#next') },
  { name: 'open an issue', run: click(row(5)) },
  { name: 'switch to another issue', before: [click(row(5))], run: click(row(8)) },
  { name: 'close the issue', before: [click(row(5))], run: click('#close') },
  { name: 'edit its title, one key', before: [click(row(5))], run: append('#title', 'x'), changes: true },
  { name: 'change its status', before: [click(row(5))], run: chooseNext('#d-status'), changes: true },
  { name: 'toggle one of its labels', before: [click(row(5))], run: click('#d-labels label:nth-of-type(3) input'), changes: true },
  { name: 'receive 200 changes', run: click('#tick'), changes: true },
  { name: 'close all matching issues', before: [type('#search', 'login')], run: click('#bulk'), changes: true },
  { name: 'switch to the board', run: click('#view-board') },
  { name: 'switch back to the list', before: [click('#view-board')], run: click('#view-list') },
  { name: 'load all data again', before: [click('#tick')], run: click('#reload'), changes: true },
].filter((o) => !option('op') || o.name.includes(option('op')));

const out = await buildAll(['tracker']);
const server = await serve(out);
if (process.argv.includes('--serve')) {
  console.log(`Open ${server.url}tracker/super-crunch-ui/`);
  await new Promise(() => {});
}

const browser = await chromium.launch({ args: ['--js-flags=--expose-gc'] });
const results = Object.fromEntries(OPERATIONS.map((o) => [o.name, Object.fromEntries(FRAMEWORKS.map((f) => [f, { script: [], total: [] }]))]));
const pages = {}; // operation -> framework -> what the page looked like afterwards

for (let round = 0; round < rounds; round++) {
  // A different order each time, so that heat and turbo hit everyone equally.
  for (let k = 0; k < FRAMEWORKS.length; k++) {
    const framework = FRAMEWORKS[(k + round) % FRAMEWORKS.length];
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (error) => { throw new Error(`${framework}: ${error.message}`); });
    await page.goto(`${server.url}tracker/${directory(framework)}/?n=${count}`);
    await page.waitForFunction((wasm) => (wasm ? window.app : document.querySelector('#search')), framework.startsWith('super-crunch-ui'));
    for (const operation of OPERATIONS) {
      const result = await page.evaluate(measure, { ...operation, samples, warm });
      results[operation.name][framework].script.push(...result.times.map((s) => s[0]));
      results[operation.name][framework].total.push(...result.times.map((s) => s[1]));
      if (round === 0) (pages[operation.name] ??= {})[framework] = result.page;
    }
    await page.close();
  }
  process.stderr.write(`round ${round + 1}/${rounds}\n`);
}
const version = browser.version();
await browser.close();
server.close();

async function measure({ before = [], run, changes, samples, warm }) {
  const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  const setValue = (element, value) => Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value);
  // Returns what fires the event, so that finding the element is not timed.
  const prepare = (step) => {
    const element = document.querySelector(step.selector);
    if (!element) throw new Error(`nothing matches ${step.selector}`);
    if (step.do === 'click') return () => element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    if (step.do === 'type') {
      const value = step.append ? element.value + step.value : step.value;
      return () => {
        // Past the framework's own bookkeeping, as typing would be.
        setValue(element, value);
        element.dispatchEvent(new InputEvent('input', { bubbles: true }));
      };
    }
    const value = step.next ? String((Number(element.value) + 1) % element.options.length) : step.value;
    return () => {
      setValue(element, value);
      element.dispatchEvent(new Event('change', { bubbles: true }));
    };
  };
  const press = (selector) => prepare({ do: 'click', selector })();
  // Everything that is on the page and could differ, without what is allowed to:
  // the name of the framework, and how text is split into nodes.
  const snapshot = () => {
    const parts = [];
    let text = '';
    const flush = () => {
      if (text) parts.push(JSON.stringify(text));
      text = '';
    };
    const walk = (node) => {
      if (node.nodeType === 3) {
        text += node.data;
        return;
      }
      if (node.nodeType !== 1 || (node.localName === 'small' && node.parentNode.localName === 'h1')) return;
      flush();
      let tag = node.localName;
      for (const name of node.getAttributeNames().sort()) {
        let value = node.getAttribute(name);
        if (name === 'class') value = value.split(/\s+/).filter(Boolean).sort().join(' ');
        if (name === 'class' && !value) continue;
        if (name === 'value' && node.localName !== 'option') continue;
        if (name === 'checked' || name === 'selected') continue;
        tag += ` ${name}="${value}"`;
      }
      if (node.localName === 'input') tag += node.type === 'checkbox' ? ` .checked=${node.checked}` : ` .value=${JSON.stringify(node.value)}`;
      if (node.localName === 'select') tag += ` .value=${JSON.stringify(node.value)}`;
      parts.push(`<${tag}>`);
      for (const child of node.childNodes) walk(child);
      flush();
      parts.push(`</${node.localName}>`);
    };
    walk(document.querySelector('.app'));
    return parts.join('\n');
  };

  const times = [];
  let page = null;
  const warmup = 3;
  for (let i = 0; i < samples + warmup; i++) {
    for (const step of before) {
      prepare(step)();
      await frame();
    }
    globalThis.gc?.();
    await frame();
    document.body.offsetHeight;
    const fire = prepare(run);
    for (const until = performance.now() + warm; performance.now() < until; );
    const start = performance.now();
    fire();
    // React finishes the update in a microtask.
    await null;
    const scripted = performance.now();
    document.body.offsetHeight;
    const done = performance.now();
    if (i >= warmup) times.push([scripted - start, done - start]);
    if (i === warmup) page = snapshot();
    await frame();

    // Back to where every sample starts.
    if (document.querySelector('#close')) press('#close');
    if (document.querySelector('#view-list').getAttribute('aria-pressed') !== 'true') press('#view-list');
    press('#reset');
    if (changes) press('#reload');
    await frame();
  }
  return { times, page };
}

// Every version has to end up with the same page.
for (const [name, byFramework] of Object.entries(pages)) {
  const [first, ...rest] = Object.keys(byFramework);
  for (const other of rest) {
    const a = byFramework[first].split('\n'), b = byFramework[other].split('\n');
    const at = a.findIndex((line, i) => line !== b[i]);
    if (at < 0 && a.length === b.length) continue;
    const line = at < 0 ? Math.min(a.length, b.length) : at;
    const context = (lines) => lines.slice(Math.max(0, line - 6), line + 3).join(' ');
    throw new Error(`"${name}": ${first} and ${other} show different pages.\n  ${first}: ${context(a)}\n  ${other}: ${context(b)}`);
  }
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
  lines.push(`| interaction | ${FRAMEWORKS.join(' | ')} |`, `|---|${FRAMEWORKS.map(() => '--:').join('|')}|`);
  for (const row of summary) lines.push(`| ${row.name} | ${FRAMEWORKS.map((f) => row[f][kind].toFixed(2)).join(' | ')} |`);
  const ratio = (f) => Math.exp(summary.reduce((sum, r) => sum + Math.log(r[f][kind] / r[FRAMEWORKS[0]][kind]), 0) / summary.length);
  lines.push(`| **relative to ${FRAMEWORKS[0]}** (geometric mean) | ${FRAMEWORKS.map((f) => `**${ratio(f).toFixed(2)}**`).join(' | ')} |`);
}
console.log(lines.join('\n'));
// Partial runs are for looking at, not for the record.
if (FRAMEWORKS.length === ALL.length && !option('op')) {
  await mkdir(join(import.meta.dirname, 'results'), { recursive: true });
  await writeFile(join(import.meta.dirname, 'results', 'tracker.json'), JSON.stringify({ browser: version, cpu: cpus()[0].model, date: new Date().toISOString(), rounds, issues: count, warm, summary }, null, 2));
}
