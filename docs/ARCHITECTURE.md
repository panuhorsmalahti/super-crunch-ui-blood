# Architecture

## The path of an event

```
 browser                      js/index.js                         wasm
 ───────                      ───────────                         ────
 click ──────────────────────▶ collect handler ids
                               write event into wasm memory
                               ww_dispatch() ───────────────────▶ run handlers
                                                                  signals change
                                                                  effects run, emit ops
                               read the batch from memory ◀────── return
                               apply ops to the DOM
 style, layout, paint ◀─────── return
```

One event is one call into wasm, and its DOM changes are complete when the event
handler returns. There is no scheduler and no extra frame of delay. Batches are
read directly from wasm memory: nothing is copied or serialised.

## Why operations, and not a virtual DOM

Wasm cannot reach the DOM, so something has to cross the boundary. Crossing it for
every change costs a call each time, plus the decoding of every string. Sending
a tree and comparing it costs time in proportion to the page. A list of
operations costs time in proportion to the change.

Operations are `u32` words. All strings of a batch are concatenated, and
operations hold only their lengths, in UTF-16 units. JS decodes the text once and
takes substrings, which engines do without copying. [PROTOCOL.md](PROTOCOL.md)
has the details.

## An app (`host.blood`, an app's `glue.blood`)

Blood stores no closures and has no shared ownership, so the framework cannot
keep a handler or a computation as a function that holds on to some state. An
app is therefore three types: a `Model` with all of its state, a `Msg` enum of
what can happen, and a `Part` enum of what can change on screen. Wherever
another framework takes a function, this one takes a value of one of the two
enums and hands it back later: a message to `update`, a part to `render`. A
variant can carry what a closure would have captured, such as the id of a row.

The model and the framework's own state, `Cx`, are kept in one box between calls
from JS. Each exported function opens it, runs, and closes it again. The box
holds them behind a list of one and is opened with a key that the app makes
once, as a constant: opening it then moves three words, and works out nothing
about the types inside. Exports cannot be generic, and Blood has no macros, so
every app has the same few lines per export in its `glue.blood`, with its own
type names.

## State (`runtime.blood`, `graph.blood`, `signal.blood`)

Signals, memos and effects form a graph. A write marks what depends on it: direct
dependents as dirty, indirect ones as "check". When the batch ends, effects run
in the order they were created in, owners before what they own; one marked
"check" first asks its sources whether they really changed. So a memo that
computes the same value again stops the update there, and nothing runs twice or
sees a mixture of old and new state. The queue holds one number per effect and
is sorted by counting, not by comparing: a frame of the grid queues tens of
thousands, and that is two passes over them.

The value of a signal or memo is a field of the model. What the framework keeps
is a node that others subscribe to, in one array of slots. `signal.value` reads
without subscribing, and `signal.get(mut cx)` or `signal.read(mut cx)` subscribe
the part being evaluated. State that belongs to one view and not to the model,
such as whether one box of a grid is lit, is an `Atom`: an index and a version,
which a part or a message can carry. Using one whose view is gone reads nothing.

Slots also form a tree of ownership. An effect owns what is created while it runs,
and frees it before it runs again. List items and slots are owners too.
Handlers, timers, callbacks and waits for promises belong to the owner that
created them, so removing a part of the page stops its timers, cancels its
waits and aborts its requests. `scui.Task` is an owner that the app starts and
cancels by hand, for work that a newer request replaces.

## Views (`build.blood`, `bind.blood`, `each.blood`)

A view is built by calls, in document order: `cx.open("button")`, its static
attributes, what is bound to it, its children, `cx.close()`. A view also has a
number. The first time that a view with a given number is built, the calls
record its static part as a template, which JS builds once and from then on
copies with `cloneNode`, the fastest way to create elements. The template also
keeps what its calls were answered: which node each bound place is, and the
number of each name. Later, the same calls read those answers in order: they
hand out node ids and record what is bound, and the calls for static parts do
nothing at all. So a view with the same number has to make the same calls
every time; what varies goes into a slot or a list. Places that change get consecutive node ids, in document order, so one
operation creates and names any number of nodes.

A `cx.bind_text(part)` or a `cx.hole()` in the markup is an empty text node. It
shows text itself, or marks the position before which other content is inserted.
No comment nodes or wrapper elements are needed.

All text and attribute values of one view share one effect. When a signal
that any of them reads changes, each is evaluated again and compared with what
it wrote last, and only those that differ are written. One effect per view, not
one per value, makes a view cheaper to create and to remove, which is what long
lists consist of. That effect is also what owns the view's elements and its
event handlers, so a view is one slot of the graph, and its handlers are
entries in a table of their own. The price is that the other values of the
same view are evaluated again as well, so an expensive computation belongs in
a memo.
Whatever produces structure has an effect of its own: a child view, a slot, a
list. So has a form control.

`scui.each` keeps list items by key. It skips what stayed in place at both ends,
then finds the longest run of items already in order and moves only the others. An
item's row owns everything its view created, so removing an item frees all of
it at once. A row is built again when the stamp given with its key changes.

Form controls are controlled by state: after each edit, the property is written
again from the signal. If a handler rejects a character, it disappears.

## Startup (`bin/build.mjs`, `bin/prerender.mjs`)

A production build runs the app in Node, reads the resulting document from the
mirror, and writes it into `index.html`. Small stylesheets go into the page too,
so the first screen needs a single round trip. Hints make the browser fetch the
script and the module at the same time, and wasm compiles while it downloads.

When the app starts, it builds its document off screen and exchanges it for the
prerendered one within one task, so nothing flickers. This is not hydration: there
is no matching of existing nodes, and no way for it to go wrong. The price is
that the first screen is built twice.

For a first screen with tens of thousands of elements that price is too high:
the browser is busy with the prerendered page while the app could already run.
Such an app turns prerendering off in its `package.blood`, as `examples/grid` does,
and the build points it out when a first screen is large:

```blood
// super-crunch-ui: prerender = false
```

Apps that need data from the browser get an "Unavailable" error while
prerendering, and usually show the same as while loading.

## The verifier (`mirror.blood`, `js/verify.js`)

In a development build, every batch is also interpreted inside wasm, by code
that shares nothing with the JS that changes the DOM. After each batch, both
documents are compared: structure, node identity, text, attributes, properties,
styles, handlers. A difference means a bug in one of the two, or that other
code changed the page. For the latter there is a `MutationObserver` as well.
A production build is the same module with one byte changed and the mirror
then removed by the optimiser, so both builds come from one compilation.

Native tests use the same mirror: `scui.boot`, `scui.fire` and `scui.html` run an
app without a browser and print its document.

`opaque` on an element says that its contents belong to someone else, such as a
map or an editor widget.

## Browser APIs (`js.blood`, `js/bridge.js`, `web*.blood`)

JS objects stay in a table in JS, and Blood holds an index. Blood has no
destructors, so an entry is not freed when its last copy goes away: a handle
lives until the end of the batch it was made in, unless the app keeps it.
`scui.js.keep` ties it to the current owner, and `hold` and `release` are for
doing it by hand. There are ten primitive operations, such as get, set, call and
construct, which together reach everything that JS can. Exceptions become
failures: a call `fails { scui.js.Error }`.

Calls run immediately by default. While `cx.queueing` is set, calls whose result
is not needed join the current batch, in order with the DOM operations around them.

A call comes in two kinds. During `scui.js.call(mut m, mut cx, ..)` JS may call
the app back, for example from `dispatchEvent`: the call puts the model back
into its box first, and that costs about 0.3 microseconds. `scui.js.call_leaf(mut
cx, ..)` leaves the model where it is, and costs what the crossing costs. A call
back into the app during a leaf call is refused and logged.

A callback is a message: `scui.js.callback(mut cx, msg)` gives JS a function, and
calling it delivers `msg`, with the arguments readable through `cx`. Promises are
awaited the same way, with `scui.js.wait(mut cx, promise, done, failed)`: there is
no `async`, and an operation of several steps is a message per step. The
messages arrive in the microtask of the promise, so waiting adds no delay.

`pkg/scui_api` is generated from the WebIDL of all web standards. Every method
is a thin wrapper over the primitives, and only what an app reaches is built.

Workers instantiate the same module with a memory of their own and start at an
entry number that the app chooses. They exchange messages, or use `SharedBytes`
for shared memory.

## Limits

* Input during startup is lost until wasm runs.
* If a batch fails to apply, the app stops: wasm and the DOM could no longer be
  trusted to agree.
* A failed assertion, an overflow or an index out of range ends the app: Blood
  traps, and there is no unwinding.
* Search engines and link previews see the prerendered first screen, not other
  routes. There is no server rendering per request.
