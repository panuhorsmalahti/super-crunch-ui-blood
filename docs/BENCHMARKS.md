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
versions use the same JS runtime and the same protocol, they send the browser
the same operations, and the driver checks that they produce the same pages.

The two columns do not compare two compilers on the same code. Converted line
by line, this version was a little slower than the Rust one: by 7% in the
tracker, 2% in the table and up to 14% in the grid. It has been worked on
since, to be the faster of the two, and the Rust version has not. What this
one does differently:

* **The tracker's issues are small records.** An issue is 16 bytes, and the
  titles are kept apart from it. All titles in lower case lie in one buffer,
  which a search goes through 16 positions at a time, in the order the issues
  are stored in. The Rust version has two strings in every issue, each
  somewhere else in memory, and visits them in sorted order. A search takes
  two thirds of the time for it, and an edit, after which everything is sorted
  and filtered again, a little over half.
* **A view is one slot in the graph of state.** The Rust version has one for
  its effect, one for its elements and one for each of its handlers. A
  template also remembers what the calls that build it were answered, so
  building another copy of a view looks up no names.
* **Lists and selectors find their keys in a table of their own**, not in a
  hash map, and the stamp of a row hashes its text eight bytes at a time.
* **The queue of effects is sorted by counting**: one number per effect, and
  two passes over them. The Rust version sorts by comparing. With half of
  90,000 boxes changing in a frame, that was nearly half of the time spent in
  wasm.
* **The app's state is reached with a key that is made once.** The Rust version
  keeps its state where every function finds it for nothing. Blood has no
  such place: the state is in a box, and the first conversion worked out, at
  every call from JS, a hash of what the box holds.

Only the last of these has to do with Blood. The Rust version could be changed
in the other ways too, and nothing here says how the two would compare then.

* **The same algorithms in the apps.** The tracker sorts 20,000 issues with a
  comparator in both, as the JavaScript versions do. Blood's standard library
  also has a radix sort by key, which would do that step several times
  faster; it is not used, as it would compare sorting algorithms and not
  frameworks.

The Rust version is still ahead in two things:

* **Module size, and with it loading over a slow network.** A small Blood
  module is about twice the size of the Rust one, and the difference shrinks
  as an app grows: see the last tables. Without a delay both are ready within
  a few milliseconds of each other. On a slow connection the smaller download
  is ready first.
* **Calls into the browser.** A call costs 3 to 12 nanoseconds more here: in
  Blood a short name is a value and not an address, so it is looked up for
  every call. And where JS may call the app back during a call, which the Rust
  version allows in every call, this one first moves the app's state to where
  that inner call finds it, and back afterwards. That is a kind of call of its
  own, and costs several times as much.

## The issue tracker

This is the test that resembles a real app, and the one to judge by: 20,000
issues with a search box, filters with counts, sortable columns, pages of 100
rows, a panel that edits the selected issue, a board, and batches of 200 changes
as a server would push them. It exists four times: `examples/tracker` in
super-crunch-ui, the same in Rust, `bench/apps/tracker-react.jsx` and
`bench/apps/tracker-solid.jsx`.

* **The same work.** Every version has the same issues and uses the same
  algorithms: sort everything with a comparator, filter, take a page. Nothing is
  indexed or updated incrementally, in any of them. How the issues lie in
  memory is each version's own: see above for what this one does.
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

Apple M3 Pro, headless Chromium 161.0.8219.4, 2026-12-29. The best value of each row is bold.

## Issue tracker

**Script time.** Milliseconds from the event until the DOM is up to date, with 20,000 issues.

| | super-crunch-ui | super-crunch-ui (Rust) | solid | react |
|---|--:|--:|--:|--:|
| search: type one letter | **0.94** | 1.44 | 1.84 | 1.67 |
| search: narrow to two words | **1.12** | 1.73 | 2.27 | 2.17 |
| search: clear | **1.04** | 1.06 | 1.83 | 1.71 |
| filter by status | **0.90** | 0.92 | 1.71 | 1.50 |
| filter by assignee | **0.98** | 1.01 | 1.81 | 1.59 |
| sort by title | **4.23** | 5.40 | 12.01 | 11.93 |
| reverse the sort | **4.22** | 5.83 | 12.56 | 12.45 |
| next page | **0.91** | 0.94 | 1.71 | 1.45 |
| open an issue | **0.26** | 0.30 | 0.35 | 0.58 |
| switch to another issue | **0.13** | 0.14 | 0.18 | 0.42 |
| close the issue | **0.13** | **0.13** | 0.19 | 0.37 |
| edit its title, one key | **1.16** | 2.18 | 5.89 | 5.94 |
| change its status | **1.16** | 2.13 | 5.89 | 5.82 |
| toggle one of its labels | **1.19** | 2.19 | 5.95 | 5.82 |
| receive 200 changes | **1.73** | 2.63 | 7.09 | 7.02 |
| close all matching issues | **1.91** | 3.29 | 7.55 | 7.42 |
| switch to the board | **0.88** | 0.96 | 1.93 | 1.66 |
| switch back to the list | **0.96** | 1.00 | 1.70 | 1.43 |
| load all data again | **4.94** | 6.47 | 11.02 | 10.79 |
| relative to super-crunch-ui (geometric mean) | **1.00** | 1.30 | 2.41 | 2.54 |

**Script, style and layout.** The same, plus the work the browser does because of it.

| | super-crunch-ui | super-crunch-ui (Rust) | solid | react |
|---|--:|--:|--:|--:|
| search: type one letter | **2.86** | 3.37 | 3.70 | 3.55 |
| search: narrow to two words | **3.57** | 4.18 | 4.71 | 4.59 |
| search: clear | 5.09 | **5.07** | 5.63 | 5.50 |
| filter by status | **3.75** | 3.76 | 4.49 | 4.27 |
| filter by assignee | **4.19** | 4.24 | 5.02 | 4.79 |
| sort by title | **7.50** | 8.68 | 15.31 | 15.22 |
| reverse the sort | **7.38** | 8.99 | 15.81 | 15.66 |
| next page | **4.26** | 4.30 | 4.99 | 4.73 |
| open an issue | **1.55** | 1.59 | 1.61 | 1.88 |
| switch to another issue | **0.56** | 0.58 | 0.61 | 0.86 |
| close the issue | 0.74 | **0.73** | 0.80 | 0.98 |
| edit its title, one key | **1.49** | 2.50 | 6.19 | 6.28 |
| change its status | **1.56** | 2.53 | 6.28 | 6.21 |
| toggle one of its labels | **1.54** | 2.50 | 6.24 | 6.13 |
| receive 200 changes | **4.98** | 5.87 | 10.39 | 10.31 |
| close all matching issues | **4.99** | 6.36 | 10.79 | 10.59 |
| switch to the board | **3.08** | 3.16 | 4.11 | 3.86 |
| switch back to the list | **4.84** | 4.85 | 5.37 | 5.15 |
| load all data again | **8.40** | 9.80 | 14.37 | 14.14 |
| relative to super-crunch-ui (geometric mean) | **1.00** | 1.16 | 1.65 | 1.67 |

## Loading the issue tracker

**First contentful paint.** Milliseconds, empty cache.

| | super-crunch-ui | super-crunch-ui, not prerendered | super-crunch-ui (Rust) | super-crunch-ui (Rust), not prerendered | solid | react |
|---|--:|--:|--:|--:|--:|--:|
| this machine, no delay | **62** | 77 | **62** | 80 | 74 | 84 |
| fast 4G, 4x slower CPU | 185 | 355 | **183** | 340 | 302 | 368 |
| slow 4G, 4x slower CPU | **284** | 903 | 285 | 826 | 533 | 815 |

**Ready.** Milliseconds until a click on "Next" turns the page.

| | super-crunch-ui | super-crunch-ui, not prerendered | super-crunch-ui (Rust) | super-crunch-ui (Rust), not prerendered | solid | react |
|---|--:|--:|--:|--:|--:|--:|
| this machine, no delay | 69 | 58 | 68 | 56 | **55** | 65 |
| fast 4G, 4x slower CPU | 306 | 301 | 288 | 287 | **247** | 314 |
| slow 4G, 4x slower CPU | 854 | 850 | 773 | 773 | **480** | 762 |

**Transferred.** Kilobytes, compressed.

| | super-crunch-ui | super-crunch-ui, not prerendered | super-crunch-ui (Rust) | super-crunch-ui (Rust), not prerendered | solid | react |
|---|--:|--:|--:|--:|--:|--:|
| whole page | 89 | 86 | 73 | 70 | **14** | 64 |

## Table rows

**Script time.** Milliseconds from the click until the DOM is up to date.

| | vanilla | super-crunch-ui | super-crunch-ui (Rust) | solid | react |
|---|--:|--:|--:|--:|--:|
| create 1,000 rows | **1.38** | 1.72 | 1.78 | 1.86 | 4.56 |
| replace 1,000 rows | **2.95** | 3.36 | 3.51 | 3.97 | 8.11 |
| update every 10th of 1,000 | **0.07** | 0.14 | 0.16 | 0.20 | 0.70 |
| select row | **0.02** | 0.04 | 0.04 | 0.07 | 0.42 |
| swap rows | **0.04** | 0.08 | 0.11 | 0.24 | 4.29 |
| remove row | **0.03** | 0.07 | 0.08 | 0.20 | 0.77 |
| create 10,000 rows | **13.31** | 17.38 | 17.72 | 16.98 | 145.52 |
| append 1,000 to 10,000 | **1.37** | 2.03 | 2.20 | 2.65 | 7.67 |
| clear 1,000 rows | **1.68** | 1.87 | 2.04 | 2.06 | 3.71 |
| relative to vanilla (geometric mean) | **1.00** | 1.55 | 1.69 | 2.35 | 9.70 |

**Script, style and layout.** The same, plus the work the browser does because of it.

| | vanilla | super-crunch-ui | super-crunch-ui (Rust) | solid | react |
|---|--:|--:|--:|--:|--:|
| create 1,000 rows | 15.28 | **15.21** | 15.31 | 15.28 | 18.12 |
| replace 1,000 rows | **16.16** | 16.65 | 16.79 | 17.21 | 21.41 |
| update every 10th of 1,000 | **1.82** | 1.88 | 1.87 | 1.99 | 2.56 |
| select row | **0.04** | 0.05 | 0.06 | 0.09 | 0.45 |
| swap rows | **1.96** | 2.03 | 2.04 | 2.27 | 16.77 |
| remove row | **3.51** | 3.59 | 3.58 | 3.77 | 4.25 |
| create 10,000 rows | 169.50 | **168.68** | 169.19 | 173.52 | 307.59 |
| append 1,000 to 10,000 | **34.83** | 36.75 | 36.86 | 36.01 | 41.95 |
| clear 1,000 rows | **1.71** | 1.91 | 2.08 | 2.10 | 3.74 |
| relative to vanilla (geometric mean) | **1.00** | 1.05 | 1.08 | 1.17 | 2.17 |

## Grid of boxes

**Update.** Milliseconds of script per frame, median.

| | vanilla | super-crunch-ui | super-crunch-ui (Rust) | solid | react (tuned) | react |
|---|--:|--:|--:|--:|--:|--:|
| 100 x 100, 1% | **0.08** | 0.11 | 0.12 | 0.18 | 1.13 | 1.43 |
| 100 x 100, 10% | **0.29** | 0.34 | 0.38 | 0.86 | 1.58 | 1.73 |
| 100 x 100, 50% | 0.89 | **0.67** | 0.75 | 1.94 | 2.59 | 2.30 |
| 200 x 200, 10% | 1.67 | **1.43** | 1.55 | 4.16 | 14.54 | 8.14 |
| 200 x 200, 50% | 5.73 | **3.21** | 3.95 | 17.57 | 17.76 | 11.10 |
| 300 x 300, 10% | 4.48 | **3.34** | 3.71 | 12.70 | 21.28 | 19.33 |
| 300 x 300, 50% | 16.77 | **7.77** | 9.74 | 49.48 | 53.99 | 26.95 |
| 100 x 100, 10%, 4x slower CPU | **0.86** | 0.93 | 1.05 | 3.16 | 7.18 | 6.33 |
| 100 x 100, 50%, 4x slower CPU | 3.36 | **2.61** | 3.03 | 8.94 | 12.41 | 9.75 |

**Whole frame.** Milliseconds of main-thread work per frame: script, style, layout and paint. Median.

| | vanilla | super-crunch-ui | super-crunch-ui (Rust) | solid | react (tuned) | react |
|---|--:|--:|--:|--:|--:|--:|
| 100 x 100, 1% | **3.68** | 3.69 | 3.71 | 3.77 | 4.46 | 4.68 |
| 100 x 100, 10% | 4.29 | **4.26** | 4.29 | 4.64 | 5.13 | 5.27 |
| 100 x 100, 50% | 6.05 | **5.73** | 5.84 | 6.63 | 7.13 | 6.96 |
| 200 x 200, 10% | 15.52 | **14.79** | 14.93 | 18.14 | 29.72 | 22.00 |
| 200 x 200, 50% | 26.91 | **22.79** | 23.50 | 38.96 | 38.48 | 30.82 |
| 300 x 300, 10% | 41.66 | **39.32** | 39.67 | 50.77 | 58.57 | 56.24 |
| 300 x 300, 50% | 67.97 | **55.55** | 57.64 | 100.46 | 102.68 | 76.68 |
| 100 x 100, 10%, 4x slower CPU | 13.03 | **12.74** | 13.19 | 15.70 | 19.97 | 18.83 |
| 100 x 100, 50%, 4x slower CPU | 23.20 | **21.37** | 22.13 | 28.29 | 32.30 | 28.93 |

**Frames per second.** The display allows 60.

| | vanilla | super-crunch-ui | super-crunch-ui (Rust) | solid | react (tuned) | react |
|---|--:|--:|--:|--:|--:|--:|
| 100 x 100, 1% | 60 | 60 | 60 | 60 | 60 | 60 |
| 100 x 100, 10% | 60 | 60 | 60 | 60 | 60 | 60 |
| 100 x 100, 50% | 60 | 60 | 60 | 60 | 60 | 60 |
| 200 x 200, 10% | **60** | **60** | **60** | 44 | 33 | 41 |
| 200 x 200, 50% | 36 | **40** | **40** | 25 | 25 | 32 |
| 300 x 300, 10% | 24 | **25** | **25** | 20 | 17 | 18 |
| 300 x 300, 50% | 14 | **18** | 17 | 10 | 10 | 13 |
| 100 x 100, 10%, 4x slower CPU | **60** | **60** | **60** | 59 | 47 | 51 |
| 100 x 100, 50%, 4x slower CPU | 42 | **45** | 44 | 35 | 30 | 34 |

## Loading the grid

**First contentful paint.** Milliseconds, empty cache, 300 x 300 boxes.

| | vanilla | super-crunch-ui | super-crunch-ui, prerendered | super-crunch-ui (Rust) | super-crunch-ui (Rust), prerendered | solid | react |
|---|--:|--:|--:|--:|--:|--:|--:|
| this machine, no delay | 298 | 284 | 244 | 275 | **242** | 322 | 343 |
| fast 4G, 4x slower CPU | 1162 | 1134 | **312** | 1085 | 313 | 1237 | 1353 |
| slow 4G, 4x slower CPU | 1356 | 1566 | **391** | 1441 | 392 | 1449 | 1790 |

**Ready.** Milliseconds until the boxes change.

| | vanilla | super-crunch-ui | super-crunch-ui, prerendered | super-crunch-ui (Rust) | super-crunch-ui (Rust), prerendered | solid | react |
|---|--:|--:|--:|--:|--:|--:|--:|
| this machine, no delay | 222 | 87 | 449 | **84** | 440 | 250 | 269 |
| fast 4G, 4x slower CPU | 907 | 401 | 2713 | **362** | 2676 | 1004 | 1120 |
| slow 4G, 4x slower CPU | 1102 | 824 | 2785 | **710** | 2746 | 1216 | 1561 |

**Transferred.** Kilobytes, compressed.

| | vanilla | super-crunch-ui | super-crunch-ui, prerendered | super-crunch-ui (Rust) | super-crunch-ui (Rust), prerendered | solid | react |
|---|--:|--:|--:|--:|--:|--:|--:|
| whole page | **2** | 55 | 76 | 36 | 56 | 6 | 60 |

## Browser API calls

**One call.** Nanoseconds. In the Rust version JS may call the app back during any call. In this one that is a kind of call of its own, and costs more.

| | from JS | super-crunch-ui | super-crunch-ui (Rust) |
|---|--:|--:|--:|
| Math.abs(x), with a result | **5** | 82 | 73 |
| context.moveTo(x, y), without | **5** | 97 | 94 |
| the same, queued to run with the batch |  | 65 | **53** |
| the same, where JS may call the app back |  | 424 | **94** |

## Size of the wasm module

**As built.** Kilobytes, production builds of the examples.

| | super-crunch-ui | super-crunch-ui (Rust) |
|---|--:|--:|
| tracker | 272.4 | **222.9** |
| board | 251.5 | **201.2** |
| media | **217.1** | 225.6 |
| rows | 156.8 | **80.8** |
| grid | 158.7 | **93.6** |

**Compressed.** Kilobytes with Brotli, as a server sends it.

| | super-crunch-ui | super-crunch-ui (Rust) |
|---|--:|--:|
| tracker | 78.6 | **63.3** |
| board | 72.3 | **61.1** |
| media | **64.7** | 71.9 |
| rows | 49.0 | **26.0** |
| grid | 49.5 | **29.8** |
