// The saved results as tables. Run directly, it updates docs/BENCHMARKS.md.
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const RESULTS = join(import.meta.dirname, 'results');
const read = async (name) => JSON.parse(await readFile(join(RESULTS, `${name}.json`), 'utf8').catch(() => 'null'));

/** [{ title, note, columns, rows: [[label, ...numbers]], digits, best }] */
export async function tables() {
  const [tracker, rows, grid, load, bridge, size] = await Promise.all(['tracker', 'rows', 'grid', 'load', 'bridge', 'size'].map(read));
  const out = [];
  const add = (group, title, note, data, labelKey, pick, digits, best = 'low') => {
    const columns = Object.keys(data[0]).filter((k) => k !== labelKey);
    out.push({ group, title, note, columns, digits, best, rows: data.map((r) => [r[labelKey], ...columns.map((c) => pick(r[c]))]) });
  };
  // How many times longer each version takes than the first one, over all rows.
  const relative = (table) => {
    const ratio = (i) => Math.exp(table.rows.reduce((sum, r) => sum + Math.log(r[i] / r[1]), 0) / table.rows.length);
    table.rows.push([`relative to ${table.columns[0]} (geometric mean)`, ...table.columns.map((_, i) => ratio(i + 1))]);
  };
  if (tracker) {
    const issues = tracker.issues.toLocaleString('en-US');
    for (const [kind, title, note] of [
      ['script', 'Script time', `Milliseconds from the event until the DOM is up to date, with ${issues} issues.`],
      ['total', 'Script, style and layout', 'The same, plus the work the browser does because of it.'],
    ]) {
      add('Issue tracker', title, note, tracker.summary, 'name', (v) => v[kind], 2);
      relative(out.at(-1));
    }
  }
  if (load?.tracker) {
    add('Loading the issue tracker', 'First contentful paint', 'Milliseconds, empty cache.', load.tracker, 'load', (v) => v.painted, 0);
    add('Loading the issue tracker', 'Ready', 'Milliseconds until a click on "Next" turns the page.', load.tracker, 'load', (v) => v.ready, 0);
    add('Loading the issue tracker', 'Transferred', 'Kilobytes, compressed.', load.tracker.slice(0, 1).map((r) => ({ ...r, load: 'whole page' })), 'load', (v) => v.kB, 0);
  }
  if (rows) {
    for (const [kind, title, note] of [
      ['script', 'Script time', 'Milliseconds from the click until the DOM is up to date.'],
      ['total', 'Script, style and layout', 'The same, plus the work the browser does because of it.'],
    ]) {
      add('Table rows', title, note, rows.summary, 'name', (v) => v[kind], 2);
      relative(out.at(-1));
    }
  }
  if (grid) {
    add('Grid of boxes', 'Update', 'Milliseconds of script per frame, median.', grid.summary, 'load', (v) => v.update, 2);
    add('Grid of boxes', 'Whole frame', 'Milliseconds of main-thread work per frame: script, style, layout and paint. Median.', grid.summary, 'load', (v) => v.frame, 2);
    add('Grid of boxes', 'Frames per second', 'The display allows 60.', grid.summary, 'load', (v) => v.fps, 0, 'high');
  }
  if (load) {
    add('Loading the grid', 'First contentful paint', 'Milliseconds, empty cache, 300 x 300 boxes.', load.summary, 'load', (v) => v.painted, 0);
    add('Loading the grid', 'Ready', 'Milliseconds until the boxes change.', load.summary, 'load', (v) => v.ready, 0);
    add('Loading the grid', 'Transferred', 'Kilobytes, compressed.', load.summary.slice(0, 1).map((r) => ({ ...r, load: 'whole page' })), 'load', (v) => v.kB, 0);
  }
  if (bridge) {
    // Results from before the Rust version was measured next to it have no `rust`.
    const rust = bridge.rust ?? {};
    out.push({
      group: 'Browser API calls', title: 'One call', digits: 0, best: 'low',
      note: 'Nanoseconds. In the Rust version JS may call the app back during any call. In this one that is a kind of call of its own, and costs more.',
      columns: ['from JS', 'super-crunch-ui', 'super-crunch-ui (Rust)'],
      rows: [
        ['Math.abs(x), with a result', bridge.js.withResult, bridge.wasm.withResult, rust.withResult ?? null],
        ['context.moveTo(x, y), without', bridge.js.noResult, bridge.wasm.noResult, rust.noResult ?? null],
        ['the same, queued to run with the batch', null, bridge.wasm.queued, rust.queued ?? null],
        ['the same, where JS may call the app back', null, bridge.wasm.reentrant ?? null, rust.noResult ?? null],
      ],
    });
  }
  if (size) {
    add('Size of the wasm module', 'As built', 'Kilobytes, production builds of the examples.', size.summary, 'app', (v) => v.kB, 1);
    add('Size of the wasm module', 'Compressed', 'Kilobytes with Brotli, as a server sends it.', size.summary, 'app', (v) => v.brotli, 1);
  }
  const first = tracker ?? rows;
  const environment = first && `${first.cpu}, headless Chromium ${first.browser}, ${first.date.slice(0, 10)}`;
  return { environment, tables: out };
}

export const format = (value, digits) => (value === null ? '' : value.toFixed(digits));

/** The cells of a row: [text, is it the best]. Nothing stands out if all are equal. */
export function cells(table, values) {
  const texts = values.map((v) => format(v, table.digits));
  const pick = table.best === 'high' ? Math.max : Math.min;
  const best = format(pick(...values.filter((v) => v !== null)), table.digits);
  const equal = texts.every((t) => t === best);
  return texts.map((t) => [t, t === best && !equal]);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { environment, tables: list } = await tables();
  let text = `${environment}. The best value of each row is bold.\n`;
  let group;
  for (const t of list) {
    if (t.group !== group) text += `\n## ${(group = t.group)}\n`;
    text += `\n**${t.title}.** ${t.note}\n\n| | ${t.columns.join(' | ')} |\n|---|${t.columns.map(() => '--:').join('|')}|\n`;
    for (const [label, ...values] of t.rows) text += `| ${label} | ${cells(t, values).map(([v, best]) => (best ? `**${v}**` : v)).join(' | ')} |\n`;
  }
  const doc = resolve(import.meta.dirname, '..', 'docs', 'BENCHMARKS.md');
  const marker = '<!-- results: generated by `npm run bench:report`, do not edit below -->';
  const current = await readFile(doc, 'utf8').catch(() => marker);
  await writeFile(doc, `${current.slice(0, current.indexOf(marker))}${marker}\n\n${text}`);
}
