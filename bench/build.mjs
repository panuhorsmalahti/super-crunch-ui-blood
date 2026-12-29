// Builds every benchmarked app into one directory: <app>/<framework>/index.html
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import babel from '@babel/core';
import * as esbuild from 'esbuild';
import { build as buildWasm, inlineStyles } from '../bin/build.mjs';
import { buildRust } from './baseline.mjs';

const ROOT = resolve(import.meta.dirname, '..');
export const OUT = join(ROOT, 'target', 'bench');
/** The directory of the Rust version, next to the others. */
export const RUST = 'super-crunch-ui-rust';

const solid = {
  name: 'solid',
  setup(b) {
    b.onLoad({ filter: /-solid\.jsx$/ }, async ({ path }) => {
      const { code } = await babel.transformAsync(await readFile(path, 'utf8'), { presets: ['solid'], filename: path, configFile: false, babelrc: false });
      return { contents: code, loader: 'js' };
    });
  },
};

// The tracker has no hand-written version: nobody builds an app like it that way.
const VERSIONS = { rows: ['vanilla', 'react', 'solid'], grid: ['vanilla', 'react', 'solid'], tracker: ['react', 'solid'] };

const page = (app, name) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${name} ${app}</title><link rel="stylesheet" href="./${app}.css"></head>
<body>${app === 'grid' ? '<header id="head"></header><main id="grid" style="--size:300"></main>' : '<div id="main"></div>'}
<script type="module" src="./app.js"></script></body></html>`;

/** `singleFile` pages have no external parts and also work from disk. */
export async function buildAll(apps = ['rows', 'grid'], { out: root = OUT, singleFile = false } = {}) {
  await rm(root, { recursive: true, force: true });
  for (const app of apps) {
    await buildWasm(join(ROOT, 'examples', app), { out: join(root, app, 'super-crunch-ui'), singleFile });
    await buildRust(app, { out: join(root, app, RUST), singleFile });
    for (const name of VERSIONS[app]) {
      const ext = name === 'vanilla' ? 'js' : 'jsx';
      const out = join(root, app, name);
      await mkdir(out, { recursive: true });
      const result = await esbuild.build({
        entryPoints: [join(import.meta.dirname, 'apps', `${app}-${name}.${ext}`)],
        bundle: true, minify: true, format: 'esm', target: 'es2022', jsx: 'automatic', logLevel: 'error', write: false,
        define: { 'process.env.NODE_ENV': '"production"' },
        plugins: [solid],
      });
      const code = result.outputFiles[0].text;
      let html = page(app, name);
      await cp(join(ROOT, 'examples', app, 'public', `${app}.css`), join(out, `${app}.css`));
      html = await inlineStyles(html, out); // as in a super-crunch-ui build
      if (singleFile) {
        html = html.replace('<script type="module" src="./app.js"></script>', () => `<script type="module">${code.replaceAll('</script', '<\\/script')}</script>`);
      } else {
        await writeFile(join(out, 'app.js'), code);
      }
      await writeFile(join(out, 'index.html'), html);
    }
  }
  return root;
}
