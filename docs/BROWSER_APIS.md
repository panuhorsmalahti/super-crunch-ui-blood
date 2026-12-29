# Browser APIs

Wasm code can use every browser API, in three ways:

1. **`scui.web`**, written by hand, for what most apps need. It fits in with
   signals and stops with the view that uses it.
2. **`scui.api`**, typed bindings generated from the web standards: the package
   `pkg/scui_api`, with one file for each standard.
3. **`scui.js`**, which reaches any object by name, including what the other
   two leave out.

```blood
// 1.
scui.web.fetch("/api/user").send(mut cx, .Loaded, .Failed)?

// 2. deps: [.., Dep { name: "scui_api", allow_ffi: true }]
let context = scui.api.AudioContext.new(mut cx, .None)?
let tone = context.as_base_audio_context().create_oscillator(mut cx)?
tone.as_audio_scheduled_source_node().start(mut cx, .None)?

// 3.
let navigator = scui.js.get_leaf(mut cx, scui.js.global(), "navigator")?.object()?
scui.js.run_leaf(mut cx, navigator, "vibrate", [.Number(200.0)])?
```

## The typed bindings

`npm run bindings` writes `pkg/scui_api` from the WebIDL of the standards. There
are no features to switch on: all of it is always there, and only what an app
calls becomes part of its wasm.

```blood
let canvas = scui.api.HTMLCanvasElement { object: scui.js.element(mut cx, E_CANVAS)? }
let gl = scui.api.WebGLRenderingContext { object: canvas.get_context(mut cx, "webgl", .None)?.object()? }
let buffer = gl.create_buffer(mut cx)?
gl.bind_buffer(mut cx, scui.api.WebGLRenderingContext.ARRAY_BUFFER, .Some(buffer))?
scui.js.keep(mut cx, gl.object)
```

* **A class is a struct around a handle**, `Name { object }`: wrap any
  `scui.js.Object` in it, and reach the bridge again through `.object`. Nothing
  checks the class; `scui.js.is_a(mut cx, object, "Name")` does. What a class
  inherits is on its parents: `canvas.as_html_element()`, `canvas.as_node()`.
* **A handle lives until the batch it arrived in ends.** Keep one for later with
  `scui.js.keep` (as long as the surrounding view) or `scui.js.hold` (until
  `scui.js.release`). The struct is `Copy` and can be stored in the model.
* **Every call is a leaf call**: it takes `mut cx` and not the model, fails with
  a `scui.js.Error`, and costs what the crossing costs. If JS calls the app back
  during a leaf call, that inner call is refused and logged. Where that can happen
  (`dispatchEvent`, `click()`, a callback that runs before the call returns), use
  `scui.js.call(mut m, mut cx, x.object, "name", ..)`.
* **Attributes** are `x.name(mut cx)?` and `x.set_name(mut cx, value)?`.
  **Static** methods, constructors (`new`) and the members of namespaces take only
  `mut cx`: `scui.api.CSS.supports(mut cx, "display", "grid")?`. **Constants** are
  constants: `scui.api.WebGLRenderingContext.ARRAY_BUFFER`. `Window.current(mut cx)`
  and its like give the global object.
* **Optional arguments** are `Option`s, and are left out when `.None`. Lists are
  slices. Where a standard accepts several types, or a buffer, pass a
  `scui.js.Value`: `.Bytes`, `.Floats`, `.Object(buffer)`. To pass a slice of wasm
  memory without a copy, make that one call with `scui.js.begin`, `arg_f32s` and
  `invoke_leaf`, as `examples/media/gl.blood` does.
* **Results** that may be `null` are `Option`s, and lists are `Vec`s. A promise
  comes back as the `scui.js.Value` that `scui.js.wait` takes; a callback is a
  `scui.js.Callback`, made from a message with `scui.js.callback`.
* **Dictionaries are builders**: `GainOptions.new().gain(0.5)`, with what a standard
  requires as the arguments of `new`. One that came from JS is read with its
  `get_` methods.
* **Enumerations** are enums with `text()` and `from_text()`. `Unknown` is a value
  newer than the bindings.
* **Setters, and methods that return nothing, can be batched**: while
  `cx.queueing` is set they join the current batch.
* **Names.** A method or argument whose name is a keyword of Blood ends in `_`:
  `type_`, `loop_`, `clone_`. Overloads have names of their own: `draw_image`,
  `draw_image_with_dw_and_dh`.

## Status

- [x] **0. Foundations.** Example apps, the grid, benchmarks, loading, all HTML
  elements, documentation
- [x] **1. Bridge.** Handles, calls, callbacks, exceptions as failures, checks that
  nothing leaks
- [x] **2. Async.** Promises both ways, as messages; what waits stops with its view
- [x] **3. Essentials.** See the table below
- [x] **4. Generated bindings** for all web standards
- [x] **5. Graphics and media.** Canvas, WebGL, WebGPU, audio and video, with
  queued calls; see `examples/media`
- [x] **6. Workers.** Web workers, `SharedBytes`, and service workers through
  `super-crunch-ui build --offline`, optionally with a handler in Blood
- [x] **7. Coverage report**, below

Not planned: threads that share the whole heap of the app.

## The essentials

The browser tests cover all of these, in Chromium, Firefox and WebKit
(`BROWSER=firefox npm test`), except the clipboard, which is tested in Chromium
only: the others insist on asking the user.

| need | use |
|---|---|
| HTTP | `scui.web.fetch` |
| local and session storage | `scui.web.stored` for a saved value, `scui.web.Store` |
| addresses and history | `scui.web.router` with paths or hashes, `scui.web.matches` |
| WebSocket | `scui.web.connect` |
| files and downloads | `scui.web.selected_files`, `dropped_files`, `download`, `File.url` |
| title, clipboard, media queries, visibility, element sizes | `scui.web.set_title`, `clipboard_write`, `clipboard_read`, `media_query`, `page_visible`, `viewport_size`, `observe_size`, `observe_visible` |
| workers, shared memory, service worker | `scui.web.spawn`, `run_in_worker`, `SharedBytes`, `register_service_worker` |
| timers, frames | `cx.set_timeout`, `cx.set_interval`, `cx.request_frame`, `cx.frames` |
| measuring layout | `cx.after_update`, with `cx.mark` and `scui.js.element` |
| widgets by other libraries | `cx.opaque` on an element |

## Good to know

* **Generated does not mean tested.** All bindings are type-checked.
  `node tools/bindings.mjs --selftest FILE` writes tests that call each of them
  once where there is no browser, which shows that all of them build. In a
  browser, tests run the WebGL bindings that `examples/media` uses. The rest
  follow the standards mechanically.
* **Not every browser has every API.** Check with `scui.js.has(mut cx, object, "name")`.
* **User activation is kept.** Handlers run synchronously, so clipboard,
  fullscreen, popups and sound work from a click.
* **While prerendering, and in `blood test`, there is no browser.** Calls fail
  with an "Unavailable" error.
* **Move data in bulk.** A leaf call costs about 100 ns; `examples/media`
  measures it. `scui.js.arg_bytes`, `arg_f32s` and their like pass a slice
  without copying it, when asked for a view.
* **Shared memory needs two headers** from the server, `Cross-Origin-Opener-Policy`
  and `Cross-Origin-Embedder-Policy`. `super-crunch-ui dev` sends them; GitHub Pages
  does not.
* **`blood test media`** and other bare names that are also members of a class
  here (`media`, `rows`) are ambiguous to `blood test`: say `blood test .` in the
  package, or `blood test examples/media`.

## Coverage

<!-- coverage: generated by `npm run bindings`, do not edit below -->

Generated from 349 web standards. The bindings have **2645 types and 11653 members**; 2325 definitions are left out on purpose.

### Left out, and what to use instead

| standard | instead |
|---|---|
| webextensions | only for browser extensions |
| webextensions-browser-global | only for browser extensions |
| webdriver | only for test automation |
| testutils | only for tests of browsers themselves |
| webidl | part of the bridge: `scui.js.Error`, typed arrays |
| xhr | `scui.web.fetch` |
| url | plain Blood, without a round trip to JS |
| urlpattern | `scui.web.matches` |
| encoding | plain Blood, without a round trip to JS |
| console | `scui.log`, `scui.log_error` |
| wasm-js-api | the framework loads the module |
| wasm-web-api | the framework loads the module |
| portals | abandoned |
| css-regions | abandoned |
| observable | signals |

| types and members | instead |
|---|---|
| `FileReader`, `FileReaderSync` | `scui.web.File.text` and `bytes` |
| `MutationObserver`, `MutationRecord` | nothing else changes the DOM; the verifier reports it if something does |
| `ShadowRoot`, `CustomElementRegistry`, `ElementInternals` | a component is a Blood function |
| `NodeIterator`, `TreeWalker`, `NodeFilter`, `XPathResult`, `XPathExpression`, `XPathEvaluatorBase`, `XPathEvaluator` | signals: the app knows what it rendered |
| `XSLTProcessor` | being removed from browsers |
| `PluginArray`, `MimeTypeArray`, `Plugin`, `MimeType`, `HTMLFrameSetElement`, `HTMLFrameElement`, `HTMLDirectoryElement`, `HTMLFontElement`, `HTMLParamElement`, `External` | obsolete |
| `HTMLMarqueeElement` | obsolete; CSS animations |
| `HTMLIFrameElement.connectionAllowlist =`, `HTMLElement.containerTiming =`, `HTMLElement.containerTimingIgnore =`, `HTMLIFrameElement.csp =`, `HTMLElement.overscrollContainer =`, `HTMLElement.overscrollArea =`, `CSSStyleDeclaration.cssText =`, `CSSStyleDeclaration.setProperty`, `CSSStyleDeclaration.removeProperty`, `CSSStyleProperties.cssFloat =`, `Node.nodeValue =`, `Node.textContent =` and 607 more | a view (`cx.open`, `cx.attr`, `cx.text`): the framework owns the DOM |
| `Document.execCommand` | deprecated; `scui.web.clipboard_write` for copying |
| `Document.queryCommandEnabled`, `Document.queryCommandIndeterm`, `Document.queryCommandState`, `Document.queryCommandSupported`, `Document.queryCommandValue` | deprecated |
| `Window.setTimeout`, `WorkerGlobalScope.setTimeout` | `cx.set_timeout` |
| `Window.setInterval`, `WorkerGlobalScope.setInterval` | `cx.set_interval` |
| `Window.structuredClone`, `WorkerGlobalScope.structuredClone` | `.clone()` |
| `onclick` and all other `on...` attributes | `cx.on("event", msg)` in a view, `scui.js.listen` on any other object |

### Covered

Every line is a standard, named as in [webref](https://github.com/w3c/webref), and a file of `pkg/scui_api`: `spec_` and the name, with `_` for `-` (and one more `_` after `_test`, which would make it a file of tests). Being listed says that the bindings exist, not that all browsers implement the standard: check with `scui.js.has`.

| standard | types | members | left out |
|---|--:|--:|--:|
| accelerometer | 5 | 7 | 0 |
| ambient-light | 1 | 2 | 0 |
| anchors | 2 | 12 | 0 |
| angle_instanced_arrays | 1 | 4 | 0 |
| animation-triggers | 5 | 24 | 0 |
| anonymous-iframe | 0 | 2 | 0 |
| attribution | 8 | 26 | 0 |
| audio-output | 1 | 4 | 0 |
| audio-session | 3 | 3 | 1 |
| autofill-event | 4 | 7 | 0 |
| autoplay-detection | 2 | 3 | 0 |
| background-fetch | 10 | 25 | 5 |
| background-sync | 3 | 8 | 1 |
| badging | 0 | 4 | 0 |
| battery-status | 1 | 5 | 4 |
| beacon | 0 | 1 | 0 |
| bluetooth | 28 | 108 | 18 |
| bluetooth-scanning | 8 | 32 | 0 |
| body-tracking | 3 | 5 | 0 |
| capture-handle-identity | 2 | 7 | 1 |
| captured-mouse-events | 2 | 5 | 1 |
| clipboard-apis | 12 | 21 | 0 |
| compat | 0 | 1 | 2 |
| compression | 3 | 6 | 0 |
| compute-pressure | 6 | 11 | 0 |
| connection-allowlists | 2 | 5 | 1 |
| contact-picker | 5 | 20 | 0 |
| container-timing | 2 | 24 | 2 |
| content-index | 5 | 13 | 1 |
| cookiestore | 12 | 40 | 2 |
| cpu-performance | 0 | 1 | 0 |
| crash-reporting | 2 | 9 | 0 |
| credential-management | 13 | 39 | 0 |
| cross-origin-storage | 3 | 7 | 0 |
| csp | 4 | 36 | 0 |
| csp-embedded-enforcement | 0 | 1 | 1 |
| csp-next | 2 | 5 | 0 |
| css-anchor-position | 2 | 41 | 0 |
| css-animation-worklet | 5 | 8 | 0 |
| css-animations | 4 | 18 | 0 |
| css-animations-2 | 1 | 3 | 0 |
| css-cascade | 2 | 2 | 0 |
| css-cascade-6 | 1 | 2 | 0 |
| css-color-5 | 1 | 4 | 0 |
| css-conditional | 3 | 7 | 0 |
| css-conditional-5 | 4 | 9 | 0 |
| css-contain | 2 | 3 | 0 |
| css-counter-styles | 1 | 12 | 0 |
| css-font-loading | 12 | 65 | 3 |
| css-fonts | 3 | 20 | 0 |
| css-fonts-5 | 2 | 22 | 0 |
| css-highlight-api | 5 | 21 | 0 |
| css-images-4 | 0 | 1 | 0 |
| css-layout-api | 18 | 56 | 0 |
| css-masking | 2 | 8 | 0 |
| css-mixins | 9 | 15 | 0 |
| css-nav | 6 | 12 | 0 |
| css-nesting | 1 | 1 | 0 |
| css-overscroll | 2 | 7 | 22 |
| css-paint-api | 4 | 66 | 0 |
| css-parser-api | 10 | 30 | 0 |
| css-properties-values-api | 2 | 9 | 0 |
| css-pseudo | 1 | 6 | 0 |
| css-scroll-snap-2 | 2 | 5 | 10 |
| css-shadow | 0 | 1 | 0 |
| css-sizing-4 | 0 | 1 | 0 |
| css-transitions | 2 | 7 | 20 |
| css-transitions-2 | 2 | 3 | 0 |
| css-typed-om | 49 | 205 | 0 |
| css-view-transitions | 5 | 22 | 0 |
| css-viewport | 1 | 2 | 0 |
| cssom | 17 | 82 | 4 |
| cssom-view | 19 | 123 | 4 |
| datacue | 1 | 3 | 0 |
| deprecation-reporting | 1 | 6 | 0 |
| device-attributes | 0 | 5 | 0 |
| device-memory | 0 | 2 | 0 |
| device-posture | 2 | 2 | 1 |
| digital-credentials | 8 | 12 | 0 |
| digital-goods | 4 | 18 | 0 |
| document-picture-in-picture | 4 | 10 | 1 |
| dom | 41 | 271 | 167 |
| edit-context | 12 | 44 | 5 |
| element-capture | 1 | 2 | 0 |
| element-timing | 1 | 13 | 1 |
| encrypted-media | 16 | 43 | 4 |
| entries-api | 10 | 19 | 0 |
| event-timing | 2 | 14 | 0 |
| ext_blend_minmax | 1 | 2 | 0 |
| ext_clip_control | 1 | 7 | 0 |
| ext_color_buffer_float | 1 | 0 | 0 |
| ext_color_buffer_half_float | 1 | 4 | 0 |
| ext_conservative_depth | 1 | 0 | 0 |
| ext_depth_clamp | 1 | 1 | 0 |
| ext_disjoint_timer_query | 3 | 15 | 0 |
| ext_disjoint_timer_query_webgl2 | 1 | 5 | 0 |
| ext_float_blend | 1 | 0 | 0 |
| ext_frag_depth | 1 | 0 | 0 |
| ext_polygon_offset_clamp | 1 | 2 | 0 |
| ext_render_snorm | 1 | 0 | 0 |
| ext_shader_texture_lod | 1 | 0 | 0 |
| ext_srgb | 1 | 4 | 0 |
| ext_texture_compression_bptc | 1 | 4 | 0 |
| ext_texture_compression_rgtc | 1 | 4 | 0 |
| ext_texture_filter_anisotropic | 1 | 2 | 0 |
| ext_texture_mirror_clamp_to_edge | 1 | 1 | 0 |
| ext_texture_norm16 | 1 | 8 | 0 |
| eyedropper-api | 3 | 4 | 0 |
| fedcm | 21 | 64 | 0 |
| fenced-frame | 8 | 23 | 9 |
| fetch | 19 | 79 | 0 |
| fido-client-to-authenticator-protocol | 2 | 16 | 0 |
| file-system-access | 10 | 20 | 0 |
| fileapi | 7 | 17 | 27 |
| filter-effects | 27 | 239 | 0 |
| font-metrics-api | 3 | 20 | 0 |
| fs | 14 | 29 | 0 |
| fullscreen | 3 | 7 | 5 |
| gamepad | 10 | 29 | 0 |
| generic-sensor | 4 | 9 | 3 |
| geolocation | 7 | 23 | 0 |
| geolocation-element | 2 | 9 | 6 |
| geometry | 13 | 161 | 0 |
| get-installed-related-apps | 1 | 5 | 0 |
| gpc | 0 | 2 | 0 |
| gyroscope | 3 | 5 | 0 |
| handwriting-recognition | 13 | 37 | 0 |
| hid | 12 | 68 | 3 |
| hr-time | 4 | 7 | 0 |
| html | 260 | 1477 | 1129 |
| html-media-capture | 0 | 1 | 1 |
| idle-detection | 4 | 7 | 1 |
| image-capture | 10 | 88 | 0 |
| image-resource | 1 | 4 | 0 |
| indexeddb | 22 | 95 | 11 |
| ink-enhancement | 4 | 7 | 0 |
| input-device-capabilities | 2 | 7 | 0 |
| input-events | 0 | 4 | 0 |
| install-element | 6 | 12 | 8 |
| intersection-observer | 5 | 34 | 0 |
| intervention-reporting | 1 | 5 | 0 |
| is-input-pending | 2 | 3 | 0 |
| js-self-profiling | 8 | 19 | 0 |
| keyboard-lock | 1 | 3 | 0 |
| keyboard-map | 1 | 5 | 1 |
| khr_parallel_shader_compile | 1 | 1 | 0 |
| largest-contentful-paint | 1 | 9 | 0 |
| layout-instability | 2 | 8 | 0 |
| local-font-access | 2 | 7 | 0 |
| local-network-access | 1 | 2 | 0 |
| login-status | 2 | 2 | 0 |
| long-animation-frames | 4 | 34 | 0 |
| longtasks | 2 | 15 | 0 |
| magnetometer | 4 | 12 | 0 |
| managed-configuration | 1 | 2 | 1 |
| manifest-incubations | 3 | 3 | 2 |
| mathml-core | 2 | 20 | 17 |
| media-capabilities | 16 | 40 | 0 |
| media-playback-quality | 1 | 5 | 0 |
| media-source | 11 | 38 | 13 |
| mediacapture-automation | 5 | 8 | 0 |
| mediacapture-extensions | 12 | 72 | 10 |
| mediacapture-fromelement | 1 | 4 | 0 |
| mediacapture-handle-actions | 3 | 6 | 1 |
| mediacapture-region | 2 | 3 | 0 |
| mediacapture-streams | 34 | 125 | 6 |
| mediacapture-surface-control | 0 | 7 | 1 |
| mediacapture-transform | 5 | 11 | 0 |
| mediacapture-viewport | 0 | 1 | 0 |
| mediaqueries-5 | 4 | 13 | 1 |
| mediasession | 12 | 37 | 0 |
| mediastream-recording | 6 | 25 | 6 |
| model-element | 1 | 15 | 7 |
| mst-content-hint | 1 | 2 | 0 |
| navigation-timing | 6 | 48 | 0 |
| netinfo | 5 | 7 | 1 |
| notifications | 9 | 46 | 6 |
| nv_shader_noperspective_interpolation | 1 | 0 | 0 |
| oes_draw_buffers_indexed | 1 | 7 | 0 |
| oes_element_index_uint | 1 | 0 | 0 |
| oes_fbo_render_mipmap | 1 | 0 | 0 |
| oes_sample_variables | 1 | 0 | 0 |
| oes_shader_multisample_interpolation | 1 | 3 | 0 |
| oes_standard_derivatives | 1 | 1 | 0 |
| oes_texture_float | 1 | 0 | 0 |
| oes_texture_float_linear | 1 | 0 | 0 |
| oes_texture_half_float | 1 | 1 | 0 |
| oes_texture_half_float_linear | 1 | 0 | 0 |
| oes_vertex_array_object | 2 | 5 | 0 |
| orientation-event | 8 | 32 | 3 |
| orientation-sensor | 6 | 5 | 0 |
| ovr_multiview2 | 1 | 5 | 0 |
| page-lifecycle | 1 | 2 | 2 |
| paint-timing | 1 | 4 | 0 |
| payment-request | 21 | 75 | 4 |
| performance-measure-memory | 4 | 11 | 0 |
| performance-timeline | 7 | 21 | 0 |
| periodic-background-sync | 4 | 8 | 1 |
| permissions | 5 | 8 | 1 |
| permissions-policy | 2 | 13 | 0 |
| permissions-request | 0 | 1 | 0 |
| permissions-revoke | 0 | 1 | 0 |
| picture-in-picture | 3 | 10 | 5 |
| pointer-animations | 3 | 5 | 0 |
| pointerevents | 6 | 72 | 55 |
| pointerlock | 1 | 8 | 3 |
| prefer-current-tab | 0 | 1 | 0 |
| prerendering-revamped | 0 | 2 | 1 |
| presentation-api | 12 | 29 | 7 |
| private-click-measurement | 0 | 1 | 1 |
| prompt-api | 26 | 68 | 2 |
| proofreader-api | 7 | 21 | 0 |
| proximity | 1 | 4 | 0 |
| push-api | 14 | 37 | 2 |
| raw-camera-access | 1 | 4 | 0 |
| real-world-meshing | 2 | 9 | 0 |
| referrer-policy | 1 | 0 | 0 |
| remote-playback | 3 | 6 | 4 |
| reporting | 7 | 11 | 0 |
| requestidlecallback | 3 | 5 | 0 |
| resize-observer | 6 | 12 | 0 |
| resource-timing | 2 | 31 | 1 |
| saa-non-cookie-storage | 3 | 26 | 0 |
| savedata | 0 | 1 | 0 |
| scheduling-apis | 10 | 16 | 1 |
| screen-capture | 11 | 30 | 0 |
| screen-orientation | 3 | 5 | 1 |
| screen-wake-lock | 3 | 5 | 1 |
| scroll-animations | 5 | 12 | 0 |
| scroll-to-text-fragment | 1 | 1 | 0 |
| secure-payment-confirmation | 12 | 43 | 0 |
| selection-api | 2 | 27 | 11 |
| serial | 10 | 34 | 4 |
| server-timing | 1 | 5 | 0 |
| service-workers | 32 | 107 | 11 |
| shape-detection-api | 9 | 16 | 0 |
| soft-navigations | 2 | 13 | 0 |
| speech-api | 23 | 82 | 19 |
| sri | 1 | 4 | 0 |
| storage | 2 | 7 | 0 |
| storage-access | 0 | 2 | 0 |
| storage-buckets | 3 | 17 | 0 |
| streams | 40 | 88 | 0 |
| svg | 60 | 344 | 19 |
| svg-animations | 7 | 19 | 3 |
| svg-paths | 3 | 9 | 0 |
| text-detection-api | 4 | 10 | 0 |
| touch-events | 6 | 45 | 20 |
| translation-api | 9 | 27 | 0 |
| trust-token-api | 4 | 8 | 1 |
| trusted-types | 12 | 26 | 0 |
| ua-client-hints | 4 | 23 | 0 |
| uievents | 12 | 63 | 0 |
| usb | 27 | 100 | 2 |
| user-timing | 4 | 13 | 0 |
| vibration | 1 | 1 | 0 |
| video-rvfc | 2 | 12 | 0 |
| virtual-keyboard | 1 | 6 | 2 |
| wai-aria | 2 | 55 | 52 |
| web-animations | 21 | 64 | 5 |
| web-animations-2 | 8 | 46 | 0 |
| web-app-launch | 3 | 4 | 0 |
| web-based-payment-handler | 8 | 50 | 2 |
| web-locks | 7 | 16 | 0 |
| web-nfc | 11 | 30 | 2 |
| web-otp | 3 | 3 | 0 |
| web-share | 1 | 6 | 0 |
| webaudio | 86 | 298 | 7 |
| webauthn | 54 | 166 | 0 |
| webcodecs | 59 | 222 | 4 |
| webcodecs-aac-codec-registration | 2 | 2 | 0 |
| webcodecs-av1-codec-registration | 1 | 2 | 0 |
| webcodecs-avc-codec-registration | 3 | 4 | 0 |
| webcodecs-flac-codec-registration | 1 | 3 | 0 |
| webcodecs-hevc-codec-registration | 3 | 4 | 0 |
| webcodecs-opus-codec-registration | 4 | 9 | 0 |
| webcodecs-vp9-codec-registration | 1 | 2 | 0 |
| webcrypto | 36 | 81 | 0 |
| webcrypto-modern-algos | 14 | 36 | 0 |
| webcrypto-secure-curves | 1 | 1 | 0 |
| webgl_blend_equation_advanced_coherent | 1 | 15 | 0 |
| webgl_blend_func_extended | 1 | 5 | 0 |
| webgl_clip_cull_distance | 1 | 11 | 0 |
| webgl_color_buffer_float | 1 | 3 | 0 |
| webgl_compressed_texture_astc | 1 | 29 | 0 |
| webgl_compressed_texture_etc | 1 | 10 | 0 |
| webgl_compressed_texture_etc1 | 1 | 1 | 0 |
| webgl_compressed_texture_pvrtc | 1 | 4 | 0 |
| webgl_compressed_texture_s3tc | 1 | 4 | 0 |
| webgl_compressed_texture_s3tc_srgb | 1 | 4 | 0 |
| webgl_debug_renderer_info | 1 | 2 | 0 |
| webgl_debug_shaders | 1 | 1 | 0 |
| webgl_depth_texture | 1 | 1 | 0 |
| webgl_draw_buffers | 1 | 35 | 0 |
| webgl_draw_instanced_base_vertex_base_instance | 1 | 2 | 0 |
| webgl_lose_context | 1 | 2 | 0 |
| webgl_multi_draw | 1 | 4 | 0 |
| webgl_multi_draw_instanced_base_vertex_base_instance | 1 | 2 | 0 |
| webgl_polygon_mode | 1 | 5 | 0 |
| webgl_provoking_vertex | 1 | 4 | 0 |
| webgl_render_shared_exponent | 1 | 0 | 0 |
| webgl_shader_pixel_local_storage | 1 | 25 | 0 |
| webgl_stencil_texturing | 1 | 2 | 0 |
| webgl1 | 32 | 462 | 0 |
| webgl2 | 9 | 812 | 0 |
| webgpu | 160 | 423 | 1 |
| webmcp | 15 | 37 | 3 |
| webmidi | 15 | 32 | 3 |
| webnn | 76 | 416 | 0 |
| webrtc | 80 | 237 | 22 |
| webrtc-encoded-transform | 29 | 62 | 4 |
| webrtc-extensions | 7 | 27 | 5 |
| webrtc-ice | 1 | 8 | 2 |
| webrtc-identity | 11 | 26 | 1 |
| webrtc-priority | 1 | 4 | 0 |
| webrtc-stats | 22 | 205 | 0 |
| webrtc-svc | 0 | 1 | 0 |
| websockets | 4 | 20 | 4 |
| webtransport | 22 | 83 | 0 |
| webvtt | 9 | 21 | 0 |
| webxr | 40 | 119 | 12 |
| webxr-ar-module | 2 | 3 | 0 |
| webxr-depth-sensing | 8 | 27 | 0 |
| webxr-dom-overlays | 3 | 4 | 5 |
| webxr-gamepads-module | 0 | 1 | 0 |
| webxr-hand-input | 6 | 11 | 0 |
| webxr-hit-test | 9 | 24 | 0 |
| webxr-lighting-estimation | 4 | 9 | 1 |
| webxr-plane-detection | 3 | 10 | 0 |
| webxr-webgpu-binding | 8 | 41 | 0 |
| webxrlayers | 29 | 123 | 5 |
| window-controls-overlay | 3 | 8 | 1 |
| window-management | 2 | 18 | 3 |
| writing-assistance-apis | 25 | 77 | 1 |
