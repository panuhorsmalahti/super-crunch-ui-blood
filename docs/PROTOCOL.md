# Protocol

The interface between a wasm module and `js/index.js`, version 2. Any language can
implement it. The constants are in `pkg/scui/proto.blood`. All numbers are
little-endian, and all words are `u32` at aligned addresses.

## Exports

| export | |
|---|---|
| `memory` | |
| `ww_abi() -> u32` | protocol version |
| `ww_start()` | build the first screen |
| `ww_batch() -> ptr` | address of the batch header; asked for once |
| `ww_event_buffer(bytes) -> ptr` | 8-byte aligned space for an event record |
| `ww_dispatch() -> flags` | handle the event; 1 prevents the default, 2 stops propagation |
| `ww_timer(id)` | a timer fired |
| `ww_after_update()` | called after applying a batch, if the header asks for it |
| `ww_alloc(bytes) -> ptr` | 8-byte aligned memory that the module takes over |
| `ww_callback(id, args, count) -> ptr` | JS called a callback; returns an encoded value |
| `ww_worker(entry)` | run a function of the module's table, in a worker |
| `ww_mirror() -> bool` | publish the module's own copy of the document, or return false |
| `ww_service_worker()` | optional; sets `globalThis.__superCrunchFetch` |

After each of these calls, except the two that allocate, JS applies the batch. If
JS code called by wasm calls back into wasm, only the outermost call does.

## Imports, in module `ww`

| import | |
|---|---|
| `now() -> f64` | milliseconds |
| `timer_start(id, kind, ms)` | kind 0 timeout, 1 interval, 2 next frame, 3 every frame |
| `timer_stop(id)` | |
| `js_invoke(op, target, name, name_len, args, arg_words, result) -> u32` | use a JS object; returns 1 if it threw |
| `js_copy(object, offset, ptr, len, into_js)` | copy bytes between memory and a buffer |
| `worker_start(entry) -> handle` | start a worker with the same module |
| `log(ptr, len, is_error)` | |

## Batches

The header has five words: address and length in words of the operations, address
and length in bytes of the strings, and whether to call `ww_after_update`.

The strings of all operations are concatenated as UTF-8. A `str` operand is only
a length, **in UTF-16 code units**. JS decodes the text once and consumes it from
the front, in the order of the operands.

Node 0 is the root and node 1 an empty text node that stays its last child. The
module chooses all other ids. Names are numbered by the module as well, and have
to be defined before use.

| op | operands | |
|--:|---|---|
| 1 | name, str | define a name |
| 2 | template, words, ... | define a template |
| 3 | template, base | copy a template; its nodes get ids from `base` |
| 4 | node, str | text of a text node |
| 5 | node, name, str | set an attribute |
| 6 | node, name | remove an attribute |
| 7 | node, name, str | set a property to a string |
| 8 | node, name, 0 or 1 | set a property to a boolean |
| 9 | node, name, 0 or 1 | add or remove a class |
| 10 | node, name, str | set a style property; empty removes it |
| 11 | node, name, handler | listen to an event |
| 12 | node, before | insert |
| 13 | node | remove |
| 14 | first, last, before | move a range of siblings |
| 15 | first, last | remove a range of siblings |
| 16 | anchor | remove all siblings of the anchor |
| 17 | node, 0 or 1 | focus, and select the contents |
| 18 | base, count | the ids are free again |
| 19 | op, target, name address, name bytes, arg words, ... | a queued call |
| 20 | 0 object or 1 callback, id | release a handle |
| 21 | node | contents belong to other code |
| 22 | node, name, 0 or 1 | the same as 9, if the element never has another class |

### Templates

| word | operands | |
|--:|---|---|
| 1 | namespace, str | open an element; 0 HTML, 1 SVG, 2 MathML |
| 2 | str, str | attribute of the open element |
| 3 | str | text |
| 4 | | an empty text node that gets an id |
| 5 | | the open element gets an id |
| 6 | | close |
| 7 | | open a fragment, as the outermost node |

The outermost node always has id `base`. The others that get one are numbered in
document order.

## Events

JS puts one listener per event type on the root, or a capturing one if the event
does not bubble. The record in the event buffer is:

| byte | |
|--:|---|
| 0 | number of handlers |
| 4 | flags: 1 ctrl, 2 shift, 4 alt, 8 meta, 16 target is checked, 32 key repeats |
| 8 | mouse button |
| 12 | bytes in `key` |
| 16 | bytes in `value` |
| 24, 32, 40 | `clientX`, `clientY`, `deltaY`, as `f64` |
| 64 | handler ids, innermost first, then `key` and `value` as UTF-8 |

## Values

A tag, followed by:

| tag | | operands |
|--:|---|---|
| 0, 1, 2, 3 | undefined, null, false, true | |
| 4 | integer | `i32` |
| 5 | number | `f64` as low and high word |
| 6 | string | address, bytes; when queued, a `str` in the batch |
| 7 | object | handle; 0 is `globalThis` |
| 8 | callback | id chosen by the module |
| 9 | DOM node | node id |
| 10 | typed array | kind, address, elements; when queued: kind, bytes, contents. Kind + 256 passes a view instead of a copy |
| 11 | array | count, values |
| 12 | plain object | count, then pairs of a tag 14 string and a value |
| 13 | bigint | `i64` as low and high word |
| 14 | constant string | address, bytes; never changes, so JS keeps it |
| 15 | missing argument | |

Typed array kinds: 0 `Uint8`, 1 `Int8`, 2 `Uint16`, 3 `Int16`, 4 `Uint32`,
5 `Int32`, 6 `Float32`, 7 `Float64`.

Results have a fixed size of 16 bytes: the tag, a gap, then two words. Strings in
results are allocated with `ww_alloc`. Objects are new handles, which the module
has to release with operation 20.

The operations of `js_invoke` are 0 get, 1 set, 2 call a method, 3 construct,
4 call the target itself, 5 `instanceof` a global class, 6 `in`, 7 get by key,
8 set by key and 9 delete by key.
