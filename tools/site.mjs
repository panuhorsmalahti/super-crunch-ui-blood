// Builds site/: every example, and every version of the benchmarks, each as one
// self-contained HTML file. The same files work on GitHub Pages and opened from
// disk.
//
//   npm run site
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { RUST_NAME } from '../bench/baseline.mjs';
import { buildAll, RUST } from '../bench/build.mjs';
import { cells, tables } from '../bench/report.mjs';
import { build } from '../bin/build.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'site');
// The second is the Rust implementation this one was converted from: see bench/baseline.mjs.
const FRAMEWORKS = [['super-crunch-ui', 'super-crunch-ui'], [RUST, RUST_NAME], ['react', 'React'], ['react-tuned', 'React, tuned'], ['solid', 'Solid'], ['vanilla', 'Plain JavaScript']];
// Which versions exist of each app.
const AVAILABLE = {
  tracker: ['super-crunch-ui', RUST, 'react', 'solid'],
  grid: FRAMEWORKS.map(([id]) => id),
  rows: ['super-crunch-ui', RUST, 'react', 'solid', 'vanilla'],
};

await buildAll(['tracker', 'rows', 'grid'], { out: OUT, singleFile: true });
for (const name of ['board', 'media']) {
  await build(join(ROOT, 'examples', name), { out: join(OUT, name), singleFile: true });
}

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const STYLE = `
:root { color-scheme: light dark; --line: light-dark(#d8dee4, #30363d); --soft: light-dark(#59636e, #9198a1); --accent: light-dark(#0b6e4f, #4cc38a); }
* { box-sizing: border-box; }
body { margin: 0; font: 15px/1.55 system-ui, sans-serif; }
a { color: var(--accent); }`;
const page = (title, style, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${title}</title>
<style>${STYLE}${style}</style>
</head>
<body>
${body}
</body>
</html>
`;

// ---- index.html ----------------------------------------------------------

const { environment, tables: results } = await tables();
const table = (t) => {
  const rows = t.rows.map(([label, ...values]) => {
    const tds = cells(t, values).map(([v, best]) => `<td${best ? ' class="best"' : ''}>${v}</td>`);
    return `<tr><th scope="row">${escape(label)}</th>${tds.join('')}</tr>`;
  });
  return `<h3>${escape(t.title)}</h3><p class="note">${escape(t.note)}</p>
<div class="scroll"><table><thead><tr><td></td>${t.columns.map((c) => `<th scope="col">${escape(c)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
};
const groups = [...new Set(results.map((t) => t.group))];
const versions = (app) => FRAMEWORKS.filter(([id]) => AVAILABLE[app].includes(id))
  .map(([id, name]) => `<a href="./${app}/${id === 'react-tuned' ? 'react/index.html?tuned' : `${id}/index.html`}">${name}</a>`).join(' · ');

await writeFile(join(OUT, 'index.html'), page('super-crunch-ui', `
main { max-width: 900px; margin: 0 auto; padding: 32px 20px 64px; }
h1 { margin: 0; font-size: 28px; } h2 { margin: 40px 0 8px; font-size: 20px; } h3 { margin: 20px 0 0; font-size: 15px; }
ul { padding-left: 20px; } li { margin: 8px 0; }
.note { margin: 0 0 6px; color: var(--soft); font-size: 13px; }
.scroll { overflow-x: auto; }
table { border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
th, td { padding: 4px 12px 4px 0; border-bottom: 1px solid var(--line); text-align: right; white-space: nowrap; }
th[scope=row] { font-weight: 400; text-align: left; }
.best { font-weight: 700; color: var(--accent); }`, `<main>
<h1>super-crunch-ui</h1>
<p>A UI framework that keeps all application logic in WebAssembly and changes the DOM through batches of operations.</p>

<h2>Compare</h2>
<ul>
<li><a href="./compare.html"><b>Side by side</b></a>: switch between frameworks at the same settings.</li>
<li>Issue tracker with 20,000 issues, with search, filters, sorting, editing and a board: ${versions('tracker')}</li>
<li>Grid of red and green boxes, with frame rate: ${versions('grid')}</li>
<li>Table with up to 10,000 rows: ${versions('rows')}</li>
</ul>

<h2>Examples</h2>
<ul>
<li><a href="./board/index.html">Task board</a>: drag and drop, inline editing, filters, undo, and a chaos mode that changes everything at random.</li>
<li><a href="./media/index.html">Graphics, sound and video</a>: canvas, WebGL, WebGPU, Web Audio and video, all driven from Blood.</li>
</ul>

<h2>Measurements</h2>
<p class="note">${escape(environment ?? 'No results yet: run the benchmarks first.')}. The best of each row is highlighted.
The issue tracker is the test that resembles a real app: every version runs the same interactions and has to end up with the same page.
The grid and the table are stress tests of one thing each.
In the grid, most of a frame is the browser's own style, layout and paint work, which no framework can avoid. At 100 x 100 on a fast computer, every version reaches 60 frames per second; differences show with larger grids and slower processors.
React and Solid pages are rendered in the browser here. With a server or a prerendering step, which super-crunch-ui has built in and uses for the tracker, they too would paint earlier. The grid, with its 90,000 boxes, is not prerendered: a page that large would be seen sooner but react later.</p>
${groups.map((g) => `<h2>${escape(g)}</h2>${results.filter((t) => t.group === g).map(table).join('')}`).join('\n')}
</main>`));

// ---- compare.html --------------------------------------------------------

await writeFile(join(OUT, 'compare.html'), page('Compare frameworks', `
body { height: 100vh; display: flex; flex-direction: column; }
nav { display: flex; flex-wrap: wrap; gap: 8px 20px; align-items: center; padding: 10px 16px; border-bottom: 1px solid var(--line); }
fieldset { display: flex; gap: 2px; margin: 0; padding: 0; border: 0; }
label { cursor: pointer; } input { position: absolute; opacity: 0; }
span { display: block; padding: 4px 12px; border-radius: 6px; }
input:checked + span { background: var(--accent); color: light-dark(#fff, #0d1117); }
input:focus-visible + span { outline: 2px solid; }
p { margin: 0; color: var(--soft); font-size: 13px; }
iframe { flex: 1; border: 0; width: 100%; }`, `<nav>
<a href="./index.html">super-crunch-ui</a>
<fieldset id="app"><label><input type="radio" name="app" value="tracker" checked><span>Tracker</span></label><label><input type="radio" name="app" value="grid"><span>Grid</span></label><label><input type="radio" name="app" value="rows"><span>Table</span></label></fieldset>
<fieldset id="framework">${FRAMEWORKS.map(([id, name], i) => `<label><input type="radio" name="framework" value="${id}"${i ? '' : ' checked'}><span>${name}</span></label>`).join('')}</fieldset>
<p>One runs at a time: together they would compete for the same thread.</p>
</nav>
<iframe id="frame" title="The chosen version"></iframe>
<script>
const chosen = (name) => document.querySelector('input[name=' + name + ']:checked').value;
const frame = document.getElementById('frame');
const available = ${JSON.stringify(AVAILABLE)};
function show() {
  // Not every app exists in every version.
  for (const input of document.querySelectorAll('input[name=framework]')) {
    const exists = available[chosen('app')].includes(input.value);
    input.parentNode.hidden = !exists;
    if (!exists && input.checked) document.querySelector('input[value=' + (input.value === 'react-tuned' ? 'react' : 'super-crunch-ui') + ']').checked = true;
  }
  const tuned = chosen('framework') === 'react-tuned';
  location.replace('#' + chosen('app') + '/' + chosen('framework'));
  frame.contentWindow.location.replace(new URL('./' + chosen('app') + '/' + (tuned ? 'react/index.html?tuned' : chosen('framework') + '/index.html'), location.href));
}
const [app, framework] = location.hash.slice(1).split('/');
for (const [name, value] of [['app', app], ['framework', framework]]) {
  const input = [...document.querySelectorAll('input[name=' + name + ']')].find((i) => i.value === value);
  if (input) input.checked = true;
}
document.addEventListener('change', show);
show();
</script>`));
await writeFile(join(OUT, '.nojekyll'), '');
console.log(`Built. Open ${join(OUT, 'index.html')}`);
