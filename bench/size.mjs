// How large the wasm module of each example is, in this version and in the
// Rust version it was converted from. Production builds, as they are served.
//
//   node bench/size.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { build } from '../bin/build.mjs';
import { buildRust, RUST_COMMIT, RUST_NAME } from './baseline.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'target', 'bench-size');
const APPS = ['tracker', 'board', 'media', 'rows', 'grid'];

const measure = async (dir) => {
  const wasm = await readFile(join(dir, 'app.wasm'));
  // The same units and settings as the line that a build prints.
  return { kB: wasm.length / 1024, brotli: brotliCompressSync(wasm).length / 1024 };
};

const summary = [];
for (const app of APPS) {
  const blood = await build(join(ROOT, 'examples', app), { out: join(OUT, 'blood', app) });
  const rust = await buildRust(app, { out: join(OUT, 'rust', app) });
  summary.push({ app, 'super-crunch-ui': await measure(blood), [RUST_NAME]: await measure(rust) });
}

await mkdir(join(import.meta.dirname, 'results'), { recursive: true });
await writeFile(join(import.meta.dirname, 'results', 'size.json'), `${JSON.stringify({ date: new Date().toISOString(), rust: RUST_COMMIT, summary }, null, 2)}\n`);

const pad = (text, width) => String(text).padStart(width);
console.log(`\n${'wasm module, kB (Brotli)'.padEnd(28)}${pad('super-crunch-ui', 22)}${pad(RUST_NAME, 26)}`);
for (const row of summary) {
  const cell = (v) => `${v.kB.toFixed(1)} (${v.brotli.toFixed(1)})`;
  console.log(`${row.app.padEnd(28)}${pad(cell(row['super-crunch-ui']), 22)}${pad(cell(row[RUST_NAME]), 26)}`);
}
