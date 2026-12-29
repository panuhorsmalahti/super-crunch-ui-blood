import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { basename, delimiter, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompressSync } from 'node:zlib';
import { prerender } from './prerender.mjs';

const run = promisify(execFile);
const RUNTIME = join(dirname(fileURLToPath(import.meta.url)), '..', 'js');
const TARGET = 'wasm32-unknown-unknown';
const INLINE_STYLES_UP_TO = 50_000;
const HTML_COMMENT = '<!--app-->';
// A first screen larger than this is reported, as prerendering may not pay off.
const LARGE_PAGE = 500_000;
// The module says in its data whether it keeps a mirror of the DOM. See shim.c.
const VERIFY_OFF = Buffer.from('super-crunch-ui:verify=0');

// Where the installers of Blood and of LLVM put them, in case PATH lacks them.
const PATH = [process.env.PATH, join(homedir(), '.blood', 'bin'), '/opt/homebrew/opt/llvm/bin', '/usr/local/opt/llvm/bin'].join(delimiter);

/** What the build needs to know from an app's package.blood. */
async function readPackage(dir) {
  const manifest = join(dir, 'package.blood');
  const text = await readFile(manifest, 'utf8').catch(() => {
    throw new Error(`${manifest} is missing: ${dir} is not a Blood package`);
  });
  const name = text.match(/^\s*name:\s*"([^"]+)"/m)?.[1];
  if (!name) throw new Error(`${manifest} has no name`);
  // An app can say `// super-crunch-ui: prerender = false`.
  const setting = text.match(/^\s*\/\/+\s*super-crunch-ui:\s*prerender\s*=\s*(true|false)\s*$/m)?.[1];
  return { name, entry: text.match(/^\s*entry:\s*"([^"]+)"/m)?.[1] ?? `${name}.ww_start`, prerender: setting ? setting === 'true' : undefined };
}

async function blood(dir, { name, entry }) {
  const scratch = await mkdtemp(join(tmpdir(), 'super-crunch-ui-'));
  const out = join(scratch, `${name}.wasm`);
  try {
    // Optimised for speed across the whole program, as the Rust version was
    // (`opt-level = 3`, `lto = "fat"`). More flags for the compiler can follow:
    // `--opt s` makes a module about a quarter smaller, and a little slower.
    const extra = (process.env.SUPER_CRUNCH_UI_BLOOD_FLAGS ?? '').split(' ').filter(Boolean);
    if (process.env.SUPER_CRUNCH_UI_NAMES) extra.push('--symbols');
    await run('blood', ['build', entry, '--emit', 'cdylib', '--target', TARGET, '--release', '--lto', 'full', ...extra, '-o', out], { maxBuffer: 1 << 26, cwd: dir, env: { ...process.env, PATH } });
    return await readFile(out);
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('`blood` was not found. Install it from https://github.com/anomalyco/blood, with clang and wasm-ld on the PATH.');
    throw new Error([error.stdout, error.stderr].filter(Boolean).join('\n') || error.message);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** The same module, with the mirror kept up to date: what a development build and prerendering use. */
function verified(wasm) {
  const at = wasm.indexOf(VERIFY_OFF);
  if (at < 0) throw new Error('the module does not contain the super-crunch-ui runtime');
  const out = Buffer.from(wasm);
  out[at + VERIFY_OFF.length - 1] = '1'.charCodeAt(0);
  return out;
}

/** Take out the mirror, then shrink and speed up the module further, if binaryen is installed. */
async function optimize(wasm) {
  let binaryen;
  try {
    binaryen = (await import('binaryen')).default;
  } catch {
    console.warn('  (install `binaryen` for a smaller module)');
    return wasm;
  }
  // What clang uses and every current browser supports. `All` includes proposals.
  const F = binaryen.Features;
  const features = [F.MutableGlobals, F.SignExt, F.NontrappingFPToInt, F.BulkMemory, F.BulkMemoryOpt, F.SIMD128, F.ReferenceTypes, F.Multivalue, F.CallIndirectOverlong]
    .reduce((all, f) => all | (f ?? 0), 0);
  // Given to the reader as well: a function that takes or returns a vector
  // is in the module's types, which are checked while reading.
  const module = binaryen.readBinary(wasm, features);
  module.setFeatures(features);
  // With the answer known, everything only the mirror needs is unreachable.
  const verify = module.getExport('scui_verify');
  if (verify) {
    const name = binaryen.getExportInfo(verify).value;
    const { params, results } = binaryen.getFunctionInfo(module.getFunction(name));
    module.removeFunction(name);
    module.addFunction(name, params, results, [], module.i32.const(0));
  }
  // Only the linker and Blood's own hosts use these.
  for (const name of ['scui_verify', 'blood_alloc', 'blood_free', '__blood_last_trap_ptr']) {
    if (module.getExport(name)) module.removeExport(name);
  }
  binaryen.setOptimizeLevel(3);
  binaryen.setShrinkLevel(0);
  // Function names, for a profiler: `SUPER_CRUNCH_UI_NAMES=1`. Functions that
  // the compiler kept apart then stay apart here too.
  if (process.env.SUPER_CRUNCH_UI_NAMES) {
    binaryen.setDebugInfo(true);
    binaryen.setOneCallerInlineMaxSize(0);
    binaryen.setFlexibleInlineMaxSize(0);
    binaryen.setAlwaysInlineMaxSize(0);
  }
  module.optimize();
  const out = Buffer.from(module.emitBinary());
  module.dispose();
  return out;
}

async function minify(source) {
  try {
    const { transform } = await import('esbuild');
    return (await transform(source, { minify: true, format: 'esm', target: 'es2022' })).code;
  } catch {
    return source;
  }
}

/**
 * Build the app in `dir` into `dir/dist`.
 *
 * A production build is prerendered: the app runs once, here, and the page it
 * produces becomes part of index.html, in place of `<!--app-->`. It is visible
 * before any script or wasm has loaded. An app turns this off with the line
 * `// super-crunch-ui: prerender = false` in its package.blood, and the
 * `prerender` option overrules that.
 *
 * With `offline`, a service worker keeps the app usable without a network. The
 * app has to call `web::register_service_worker`.
 *
 * With `singleFile`, index.html contains everything and can be opened from disk.
 */
export async function build(dir, { dev = false, singleFile = false, offline = false, prerender: asked, out = resolve(dir, 'dist') } = {}) {
  const started = performance.now();
  dir = resolve(dir);
  const pkg = await readPackage(dir);
  let html = await readFile(join(dir, 'index.html'), 'utf8');
  const prerendered = !dev && html.includes(HTML_COMMENT) && (asked ?? pkg.prerender ?? true);

  // One compilation gives both: the mirror is switched on in a copy, and taken
  // out of the module that ships.
  const built = await blood(dir, pkg);
  const wasm = dev ? verified(built) : await optimize(built);

  await rm(out, { recursive: true, force: true });
  await mkdir(join(out, 'super-crunch-ui'), { recursive: true });
  if (prerendered) {
    const page = await prerender(verified(built));
    if (page.length > LARGE_PAGE && asked === undefined) {
      console.warn(
        `${basename(dir)}: the prerendered first screen is ${(page.length / 1e6).toFixed(1)} MB. A page that large is seen sooner but can be used later than without prerendering. ` +
          'To turn it off, add the line `// super-crunch-ui: prerender = false` to package.blood.',
      );
    }
    html = html.replace(HTML_COMMENT, () => page);
  } else if (!dev) {
    html = html.replace(HTML_COMMENT, '');
  }
  // Fetch the module together with the script instead of after it.
  const hints =
    '<link rel="modulepreload" href="./super-crunch-ui/index.js"><link rel="modulepreload" href="./super-crunch-ui/bridge.js">' +
    '<link rel="preload" href="./app.wasm" as="fetch" type="application/wasm" crossorigin>';
  if (!singleFile) html = html.replace('</head>', () => `${hints}</head>`);

  const assets = join(dir, 'public');
  if (await stat(assets).catch(() => null)) await cp(assets, out, { recursive: true });
  if (singleFile) {
    await writeFile(join(out, 'index.html'), await inline(html, out, wasm));
    await rm(join(out, 'super-crunch-ui'), { recursive: true });
    report(dir, 'single-file', wasm, started);
    return out;
  }
  // A stylesheet of its own would delay the first paint by a round trip.
  if (!dev) html = await inlineStyles(html, out, INLINE_STYLES_UP_TO);
  await writeFile(join(out, 'index.html'), html);
  await writeFile(join(out, 'app.wasm'), wasm);
  for (const file of dev ? ['index.js', 'bridge.js', 'worker.js', 'verify.js'] : ['index.js', 'bridge.js', 'worker.js']) {
    const source = await readFile(join(RUNTIME, file), 'utf8');
    await writeFile(join(out, 'super-crunch-ui', file), dev ? source : await minify(source));
  }
  if (offline) await writeFile(join(out, 'sw.js'), await serviceWorker(out, wasm));
  report(dir, dev ? 'dev' : 'release', wasm, started);
  return out;
}

/** A service worker that makes everything in `out` available offline. */
async function serviceWorker(out, wasm) {
  const files = (await readdir(out, { recursive: true, withFileTypes: true }))
    .filter((f) => f.isFile())
    .map((f) => relative(out, join(f.parentPath, f.name)).split(sep).join('/'))
    .sort();
  const hash = createHash('sha256');
  for (const file of files) hash.update(file).update(await readFile(join(out, file)));
  const inWasm = WebAssembly.Module.exports(new WebAssembly.Module(wasm)).some((e) => e.name === 'ww_service_worker');
  let source = await readFile(join(RUNTIME, 'sw.js'), 'utf8');
  // Without imports it also runs where service workers cannot be modules.
  if (!inWasm) source = source.replace(/^import .*$/m, '');
  return source
    .replace("'__VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 16)))
    .replace("['__FILES__']", JSON.stringify(['./', ...files.map((f) => `./${f}`)]))
    .replace("'__RUST__'", String(inWasm));
}

function report(dir, kind, wasm, started) {
  const kb = (n) => `${(n / 1024).toFixed(1)} kB`;
  const compressed = kind === 'dev' ? '' : ` (${kb(brotliCompressSync(wasm).length)} brotli)`;
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.log(`${basename(dir)}: ${kind} build, wasm ${kb(wasm.length)}${compressed}, ${seconds} s`);
}

/** Put stylesheets, scripts and the module into the page itself. */
async function inline(html, out, wasm) {
  const { build: bundle } = await import('esbuild').catch(() => {
    throw new Error('a single-file build needs `esbuild` to be installed');
  });
  const script = async (contents, format = 'esm') => {
    const result = await bundle({
      stdin: { contents, resolveDir: RUNTIME },
      bundle: true, minify: true, format, target: 'es2022', write: false, logLevel: 'error',
      plugins: [{
        name: 'runtime',
        setup: (b) => b.onResolve({ filter: /^\.\/super-crunch-ui\// }, ({ path }) => ({ path: join(RUNTIME, basename(path)) })),
      }],
      // The page below sets up the worker script itself.
      define: { 'import.meta.url': '""' },
    });
    return result.outputFiles[0].text;
  };
  html = await inlineStyles(html, out);
  const worker = JSON.stringify(await script(await readFile(join(RUNTIME, 'worker.js'), 'utf8'), 'iife'));
  const prelude =
    `globalThis.__superCrunchWorker=URL.createObjectURL(new Blob([${worker}],{type:'text/javascript'}));` +
    `const __wasm=Uint8Array.from(atob('${wasm.toString('base64')}'),(c)=>c.charCodeAt(0));`;
  const pattern = /<script type="module">([\s\S]*?)<\/script>/;
  const source = html.match(pattern)?.[1];
  if (!source) throw new Error('index.html has no inline module script');
  const code = await script(source.replaceAll(/(['"])\.\/app\.wasm\1/g, '__wasm'));
  return html.replace(pattern, () => `<script type="module">${`${prelude}${code}`.replaceAll('</script', '<\\/script')}</script>`);
}

/** Replace links to stylesheets of up to `limit` bytes by their contents. */
export async function inlineStyles(html, dir, limit = Infinity) {
  for (const [tag, href] of html.matchAll(/<link rel="stylesheet" href="\.\/([^"]+)">/g)) {
    const css = await readFile(join(dir, href), 'utf8');
    // Relative addresses in a subdirectory would change their meaning.
    if (css.length > limit || (href.includes('/') && /url\(|@import/.test(css))) continue;
    html = html.replace(tag, () => `<style>${css.replaceAll('</style', '<\\/style')}</style>`);
  }
  return html;
}
