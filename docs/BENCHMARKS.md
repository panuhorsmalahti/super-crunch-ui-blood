# Benchmarks

Production builds, run one after the other in changing order.

```sh
npm run bench:tracker  # the issue tracker: a realistic app
npm run bench          # table rows, after js-framework-benchmark
npm run bench:grid     # boxes that change every frame
npm run bench:load     # loading, with a slower network and processor
npm run bench:bridge   # calls into browser APIs
npm run bench:size     # the size of the wasm modules
npm run bench:report   # update the tables below
```

## The Rust version

super-crunch-ui was written in Rust first, and this repository is a conversion
of it to Blood. Every benchmark also measures the Rust version, as the column
"super-crunch-ui (Rust)": `bench/baseline.mjs` takes the last commit before the
conversion out of this repository's history and builds its examples with its
own tools, which needs Rust with the `wasm32-unknown-unknown` target. Both
versions use the same JS runtime and the same protocol, and the driver checks
that they produce the same pages, so what the columns compare is the code that
the two compilers make of the same design.

* **The same algorithms.** The tracker sorts 20,000 issues with a comparator in
  both, as the JavaScript versions do. Blood's standard library also has a
  radix sort by key, which would do that step several times faster; it is not
  used, as it would compare sorting algorithms and not languages.
* **Module size.** A small Blood module is about twice the size of the Rust one,
  and the difference shrinks as an app grows: see the last tables.
* **Calls into the browser** cost the same in both, except where JS may call the
  app back during the call. Rust allows that in every call. In Blood it is a
  kind of call of its own, which first puts the app's state away.

## The issue tracker

This is the test that resembles a real app, and the one to judge by: 20,000
issues with a search box, filters with counts, sortable columns, pages of 100
rows, a panel that edits the selected issue, a board, and batches of 200 changes
as a server would push them. It exists four times: `examples/tracker` in
super-crunch-ui, the same in Rust, `bench/apps/tracker-react.jsx` and
`bench/apps/tracker-solid.jsx`.

* **The same work.** Every version keeps the same data and uses the same
  algorithms: sort everything with a comparator, filter, take a page. Nothing is
  indexed or updated incrementally, in any of them.
* **The same page.** After each interaction the driver compares the pages of all
  versions, element by element, and fails if they differ.
* **Each written the usual way.** React has one reducer, `useMemo` for what is
  derived, memoised components and rows keyed by id. Solid has signals, memos,
  a store reconciled by id, and `<For>`. There is no hand-written version: nobody
  builds an app like this without a framework.
* **Two kinds of interactions.** Where the rows are replaced (searching,
  filtering, paging, switching views), most of the script time is the browser
  creating and removing elements, which costs every version the same. Where data
  changes (editing, updates from the server, sorting), most of it is the app's
  own sorting and filtering, and there the difference is between wasm and
  JavaScript more than between frameworks.
* **The processor is warmed up before each sample.** One that has been idle runs
  slowly for the first few milliseconds of work. The quicker a version is, the
  more of its time falls into that span, and so does the layout that follows,
  although that is the same work for every version. Without the warm-up,
  super-crunch-ui measures about a tenth slower and the others the same as with
  it. `npm run bench:tracker -- --warm 0` shows it.
* **Loading** is measured too, as the time until a click does something. All
  versions create the 20,000 issues when they start.

## The table and the grid

Stress tests of one thing each: creating and changing table rows, and changing
many elements in every frame. Here every app also exists in plain JavaScript
written for speed.

* **Script time is what a framework controls.** Style, layout and paint follow
  from the changed document, and are the same work for everybody. They dominate
  most rows of "whole frame", which is why the differences there are smaller.
* **Vanilla is the floor.** It knows exactly what to change and has no
  abstractions. Differences of a few percent around it are noise.
* **The table is measured with the same warm-up as the tracker**, for the same
  reason.
* **Where super-crunch-ui beats vanilla in the grid**, batching is at least part of
  the reason. Boxes are picked at random, so some are picked several times.
  Vanilla writes to the DOM each time, super-crunch-ui and plain React once per
  frame. The more boxes change, the more this matters. Vanilla could collect its
  changes too, which should close most of the gap.
* **At 100 x 100, a fast laptop shows no difference in frame rate.** Every version
  reaches the 60 frames per second of the display, React included. What differs is
  how much of each frame is left for other work, and when a slower processor or a
  larger grid starts to drop frames.
* **"react (tuned)"** gives every box its own state, so that React does not have to
  look at the whole grid. Plain "react" keeps the grid in one state, with memoised
  boxes.

## Loading

* **The first paint of the tracker comes from prerendering**, not from wasm.
  React and Solid can do the same with a server or a build step, which these
  versions do not have. "Not prerendered" shows super-crunch-ui without it.
* **A prerendered page can be seen before it can be used.** Until the app has
  started, clicks do nothing. "Ready" is when they do.
* **Prerendering has a price on huge pages, so the grid does without it.** It
  has 90,000 boxes. Prerendered, the browser lays them out for the page as it
  arrives and again when the app takes over: the page appears sooner but reacts
  much later. "Prerendered" shows that. An app turns prerendering off with
  the line `// super-crunch-ui: prerender = false` in its `package.blood`.
* **super-crunch-ui is a larger download than Solid, and for the tracker than
  React too.** Its apps carry their own allocator, string handling and
  collections inside the wasm module, where JavaScript gets those from the
  browser. On a slow network that decides when a page is ready: Solid's tracker,
  a fifth of the size, is ready first.

These are tests on one computer, in one browser. Measure your own app.

<!-- results: generated by `npm run bench:report`, do not edit below -->

Apple M3 Pro, headless Chromium 161.0.8219.4, 2026-12-28. The best value of each row is bold.

## Issue tracker

**Script time.** Milliseconds from the event until the DOM is up to date, with 20,000 issues.

| | super-crunch-ui | super-crunch-ui (Rust) | solid | react |
|---|--:|--:|--:|--:|
| search: type one letter | 1.69 | **1.45** | 1.87 | 1.71 |
| search: narrow to two words | 2.10 | **1.73** | 2.33 | 2.14 |
| search: clear | 1.12 | **1.04** | 1.81 | 1.72 |
| filter by status | 0.98 | **0.91** | 1.74 | 1.51 |
| filter by assignee | 1.06 | **1.04** | 1.83 | 1.59 |
| sort by title | 5.90 | **5.38** | 12.02 | 11.92 |
| reverse the sort | 5.87 | **5.83** | 12.49 | 12.47 |
| next page | 0.95 | **0.92** | 1.72 | 1.44 |
| open an issue | **0.27** | 0.30 | 0.35 | 0.59 |
| switch to another issue | 0.15 | **0.14** | 0.18 | 0.42 |
| close the issue | 0.14 | **0.13** | 0.18 | 0.36 |
| edit its title, one key | 2.61 | **2.16** | 5.93 | 5.90 |
| change its status | 2.58 | **2.17** | 5.91 | 5.81 |
| toggle one of its labels | 2.62 | **2.16** | 6.00 | 5.85 |
| receive 200 changes | 3.00 | **2.63** | 7.23 | 7.07 |
| close all matching issues | 3.92 | **3.29** | 7.60 | 7.42 |
| switch to the board | **0.89** | 0.96 | 1.95 | 1.60 |
| switch back to the list | **1.00** | 1.01 | 1.72 | 1.46 |
| load all data again | **5.70** | 6.48 | 10.97 | 10.87 |
| relative to super-crunch-ui (geometric mean) | 1.00 | **0.93** | 1.74 | 1.83 |

**Script, style and layout.** The same, plus the work the browser does because of it.

| | super-crunch-ui | super-crunch-ui (Rust) | solid | react |
|---|--:|--:|--:|--:|
| search: type one letter | 3.59 | **3.36** | 3.75 | 3.61 |
| search: narrow to two words | 4.54 | **4.15** | 4.78 | 4.57 |
| search: clear | 5.04 | **5.00** | 5.65 | 5.55 |
| filter by status | 3.83 | **3.74** | 4.52 | 4.32 |
| filter by assignee | **4.31** | 4.32 | 5.05 | 4.79 |
| sort by title | 9.17 | **8.64** | 15.31 | 15.26 |
| reverse the sort | 9.05 | **8.99** | 15.76 | 15.66 |
| next page | 4.31 | **4.25** | 5.00 | 4.74 |
| open an issue | 1.60 | **1.57** | 1.60 | 1.88 |
| switch to another issue | **0.57** | **0.57** | 0.63 | 0.85 |
| close the issue | 0.75 | **0.73** | 0.79 | 0.96 |
| edit its title, one key | 2.95 | **2.47** | 6.22 | 6.23 |
| change its status | 3.00 | **2.56** | 6.28 | 6.20 |
| toggle one of its labels | 2.91 | **2.46** | 6.30 | 6.17 |
| receive 200 changes | 6.25 | **5.87** | 10.54 | 10.35 |
| close all matching issues | 6.99 | **6.34** | 10.83 | 10.59 |
| switch to the board | **3.08** | 3.16 | 4.12 | 3.77 |
| switch back to the list | **4.90** | 4.94 | 5.47 | 5.21 |
| load all data again | **9.03** | 9.77 | 14.33 | 14.22 |
| relative to super-crunch-ui (geometric mean) | 1.00 | **0.96** | 1.37 | 1.38 |

## Table rows

**Script time.** Milliseconds from the click until the DOM is up to date.

| | vanilla | super-crunch-ui | super-crunch-ui (Rust) | solid | react |
|---|--:|--:|--:|--:|--:|
| create 1,000 rows | **1.38** | 1.85 | 1.79 | 1.86 | 4.53 |
| replace 1,000 rows | **2.98** | 3.48 | 3.49 | 4.00 | 7.81 |
| update every 10th of 1,000 | **0.07** | 0.15 | 0.16 | 0.20 | 0.69 |
| select row | **0.02** | 0.04 | 0.04 | 0.07 | 0.43 |
| swap rows | **0.04** | 0.11 | 0.10 | 0.23 | 4.27 |
| remove row | **0.03** | 0.08 | 0.07 | 0.20 | 0.76 |
| create 10,000 rows | **13.22** | 18.16 | 17.56 | 17.12 | 145.29 |
| append 1,000 to 10,000 | **1.37** | 2.27 | 2.16 | 2.67 | 7.63 |
| clear 1,000 rows | **1.68** | 1.93 | 2.03 | 2.04 | 3.46 |
| relative to vanilla (geometric mean) | **1.00** | 1.75 | 1.71 | 2.40 | 9.73 |

**Script, style and layout.** The same, plus the work the browser does because of it.

| | vanilla | super-crunch-ui | super-crunch-ui (Rust) | solid | react |
|---|--:|--:|--:|--:|--:|
| create 1,000 rows | **15.20** | 15.30 | 15.27 | 15.27 | 18.04 |
| replace 1,000 rows | **16.17** | 16.73 | 16.81 | 17.27 | 21.12 |
| update every 10th of 1,000 | 1.89 | 1.89 | **1.87** | 1.99 | 2.59 |
| select row | **0.04** | 0.06 | 0.05 | 0.09 | 0.46 |
| swap rows | **1.98** | 2.04 | 2.03 | 2.23 | 16.75 |
| remove row | **3.50** | 3.59 | 3.57 | 3.78 | 4.20 |
| create 10,000 rows | 168.90 | 168.96 | **168.45** | 174.01 | 306.80 |
| append 1,000 to 10,000 | **34.85** | 36.58 | 36.84 | 36.11 | 41.57 |
| clear 1,000 rows | **1.70** | 1.97 | 2.07 | 2.07 | 3.50 |
| relative to vanilla (geometric mean) | **1.00** | 1.08 | 1.07 | 1.17 | 2.18 |

## Grid of boxes

**Update.** Milliseconds of script per frame, median.

| | vanilla | super-crunch-ui | super-crunch-ui (Rust) | solid | react (tuned) | react |
|---|--:|--:|--:|--:|--:|--:|
| 100 x 100, 1% | **0.13** | 0.17 | 0.17 | 0.24 | 1.34 | 1.52 |
| 100 x 100, 10% | **0.39** | 0.55 | 0.50 | 1.04 | 1.83 | 1.85 |
| 100 x 100, 50% | 0.99 | 0.96 | **0.84** | 2.14 | 2.70 | 2.34 |
| 200 x 200, 10% | 1.63 | 1.61 | **1.52** | 4.22 | 15.17 | 8.47 |
| 200 x 200, 50% | 5.84 | 4.21 | **3.88** | 17.87 | 18.44 | 11.32 |
| 300 x 300, 10% | 4.54 | 3.83 | **3.72** | 12.44 | 22.21 | 21.42 |
| 300 x 300, 50% | 17.37 | 10.11 | **9.83** | 49.00 | 57.97 | 27.91 |
| 100 x 100, 10%, 4x slower CPU | **1.06** | 1.31 | 1.20 | 3.51 | 10.03 | 6.98 |
| 100 x 100, 50%, 4x slower CPU | 3.82 | 3.71 | **3.38** | 9.45 | 14.74 | 9.88 |

**Whole frame.** Milliseconds of main-thread work per frame: script, style, layout and paint. Median.

| | vanilla | super-crunch-ui | super-crunch-ui (Rust) | solid | react (tuned) | react |
|---|--:|--:|--:|--:|--:|--:|
| 100 x 100, 1% | 3.79 | 3.84 | **3.76** | 3.83 | 4.64 | 4.89 |
| 100 x 100, 10% | **4.33** | 4.47 | 4.41 | 4.75 | 5.37 | 5.36 |
| 100 x 100, 50% | 6.13 | 5.96 | **5.86** | 6.80 | 7.27 | 6.98 |
| 200 x 200, 10% | 15.90 | 15.47 | **15.25** | 18.72 | 30.64 | 22.86 |
| 200 x 200, 50% | 27.15 | 24.33 | **23.69** | 39.48 | 39.44 | 32.45 |
| 300 x 300, 10% | 43.97 | 40.89 | **40.42** | 51.30 | 60.77 | 60.46 |
| 300 x 300, 50% | 70.34 | 58.89 | **58.19** | 99.93 | 108.47 | 78.08 |
| 100 x 100, 10%, 4x slower CPU | 13.63 | 13.30 | **12.91** | 16.06 | 23.10 | 19.84 |
| 100 x 100, 50%, 4x slower CPU | 24.15 | 22.71 | **22.28** | 28.77 | 35.88 | 29.45 |

**Frames per second.** The display allows 60.

| | vanilla | super-crunch-ui | super-crunch-ui (Rust) | solid | react (tuned) | react |
|---|--:|--:|--:|--:|--:|--:|
| 100 x 100, 1% | 60 | 60 | 60 | 60 | 60 | 60 |
| 100 x 100, 10% | 60 | 60 | 60 | 60 | 60 | 60 |
| 100 x 100, 50% | 60 | 60 | 60 | 60 | 60 | 60 |
| 200 x 200, 10% | **60** | **60** | **60** | 50 | 32 | 40 |
| 200 x 200, 50% | 36 | **40** | **40** | 25 | 25 | 31 |
| 300 x 300, 10% | 23 | **24** | **24** | 19 | 16 | 17 |
| 300 x 300, 50% | 14 | **17** | **17** | 10 | 9 | 13 |
| 100 x 100, 10%, 4x slower CPU | **60** | **60** | **60** | 59 | 42 | 49 |
| 100 x 100, 50%, 4x slower CPU | 41 | **43** | **43** | 34 | 28 | 33 |

## Browser API calls

**One call.** Nanoseconds. In the Rust version JS may call the app back during any call. In this one that is a kind of call of its own, and costs more.

| | from JS | super-crunch-ui | super-crunch-ui (Rust) |
|---|--:|--:|--:|
| Math.abs(x), with a result | **5** | 83 | 74 |
| context.moveTo(x, y), without | **5** | 109 | 93 |
| the same, queued to run with the batch |  | 66 | **54** |
| the same, where JS may call the app back |  | 393 | **93** |

## Size of the wasm module

**As built.** Kilobytes, production builds of the examples.

| | super-crunch-ui | super-crunch-ui (Rust) |
|---|--:|--:|
| tracker | 293.8 | **222.9** |
| board | 251.5 | **201.2** |
| media | **209.6** | 225.6 |
| rows | 167.7 | **80.8** |
| grid | 161.4 | **93.6** |

**Compressed.** Kilobytes with Brotli, as a server sends it.

| | super-crunch-ui | super-crunch-ui (Rust) |
|---|--:|--:|
| tracker | 80.3 | **63.3** |
| board | 73.1 | **61.1** |
| media | **64.2** | 71.9 |
| rows | 51.0 | **26.0** |
| grid | 50.2 | **29.8** |
