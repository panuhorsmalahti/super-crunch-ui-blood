# super-crunch-ui

A UI framework that runs all application logic in WebAssembly. State changes
become one compact batch of DOM operations, which a small JS runtime applies in
the same event. Apps are written in [Blood](https://github.com/anomalyco/blood);
the protocol works for any language that compiles to wasm.

```blood
namespace counter

pub struct Model {
    pub count: scui.Signal<u64>
}

@derive(Copy)
pub enum Msg {
    Clicked
}

@derive(Copy)
pub enum Part {
    Count
}

pub fn init(mut cx: scui.Cx<Msg, Part>) -> Model needs { scui.Sys } {
    Model { count: cx.signal(0) }
}

pub fn update(mut m: Model, mut cx: scui.Cx<Msg, Part>, move msg: Msg) needs { scui.Sys } {
    match msg {
        .Clicked => m.count.set(mut cx, m.count.value + 1)
    }
}

impl scui.App<Msg, Part> for Model {
    fn view(mut m: Model, mut cx: scui.Cx<Msg, Part>) {
        cx.view(0)
        cx.open("button")
        cx.on("click", .Clicked)
        cx.text("Clicked ")
        cx.bind_text(.Count)
        cx.text(" times")
        cx.close()
        scui.end(mut m, mut cx)
    }

    fn render(mut m: Model, mut cx: scui.Cx<Msg, Part>, part: Part) {
        match part {
            .Count => {
                let count = m.count.read(mut cx)
                cx.put_u64(count)
            }
        }
    }
}
```

State lives in the app's `Model`. What happens is a `Msg`: an event handler, a
timer and a callback from JS are each one value of that enum, and `update` is
where they arrive. What can change on screen is a `Part`: `view` says where each
one goes, and `render` computes it, again whenever a signal that it read changes.
An app is a Blood package with these, an `index.html`, and a `glue.blood` copied
from an example, which holds the functions that JS calls.

This is a conversion of a framework written in Rust. The Rust version is in the
history of this repository, and the benchmarks build it from there to measure
both: see [docs/BENCHMARKS.md](docs/BENCHMARKS.md).

## Try it

Needs Blood 0.0.25, `clang` and `wasm-ld` (LLVM with lld), and Node 22 or later.
The pages that compare with the Rust version, and so `npm run site` and the
benchmarks, also need Rust with the `wasm32-unknown-unknown` target.

```sh
curl -fsSL https://blood-lang.org/install.sh | sh    # Blood, into ~/.blood
npm install
npm run dev                 # the task board at a local address, with live reload
npm run site                # everything as plain HTML files in site/
open site/index.html        # works from disk, without a server
npm run build               # only the examples, as examples/*/dist/index.html
```

`site/` has the examples, and three apps built with super-crunch-ui and with other
frameworks: an issue tracker with 20,000 issues (React, Solid), and a grid and a
table as stress tests (React, Solid, plain JavaScript). `site/compare.html`
switches between them.
`.github/workflows/pages.yml` publishes the same files to GitHub Pages; choose
"GitHub Actions" as the source under Settings, Pages.

## What it does

* **Fine-grained updates.** A signal knows which views and lists depend on it.
  When it changes, only their values are evaluated again, and only those that
  differ are written. No tree is rendered again or compared.
* **Every element.** All HTML, SVG and MathML tags, attributes, properties and
  events.
* **A verifier.** In development, the framework keeps its own copy of the
  document inside wasm, builds it from the same operations, and compares it with
  the real DOM after every batch, node by node. It also reports changes made by
  other code. Production builds contain none of this.
* **Instant first screen.** The build runs the app once and puts the result into
  `index.html`, so the page is visible before any script has loaded.
* **All browser APIs.** Blood can use any JS object. Common needs have hand-written
  modules, and the rest has typed bindings generated from the web standards. See
  [docs/BROWSER_APIS.md](docs/BROWSER_APIS.md).

## Contents

| | |
|---|---|
| `pkg/scui` | the framework |
| `pkg/scui_api` | generated bindings for browser APIs |
| `js/` | the browser runtime and the verifier |
| `bin/` | `super-crunch-ui dev` and `super-crunch-ui build` |
| `examples/` | `board`, `tracker`, `grid`, `rows`, `media` |
| `bench/` | benchmarks, with the same apps in Rust, React, Solid and plain JS |
| `tests/` | browser tests, and the app they run |

* [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how it works, and why
* [docs/PROTOCOL.md](docs/PROTOCOL.md): the binary interface, for other languages
* [docs/BROWSER_APIS.md](docs/BROWSER_APIS.md): browser APIs, status and coverage
* [docs/BENCHMARKS.md](docs/BENCHMARKS.md): results and how they are measured

## Commands

```sh
npm test                       # native and browser tests
BROWSER=firefox npm test       # or webkit; install with `npx playwright install`
npx super-crunch-ui build DIR         # production build in DIR/dist, for a web server
npx super-crunch-ui build DIR --single-file   # one HTML file, also opens from disk
npx super-crunch-ui build DIR --offline       # with a service worker
SUPER_CRUNCH_UI_BLOOD_FLAGS="--opt s" npx super-crunch-ui build DIR   # a smaller module
npm run bench:tracker          # also bench, bench:grid, bench:load, bench:bridge
npm run bindings               # regenerate pkg/scui_api
blood check                    # type-check every package
blood test                     # only the native tests
```
