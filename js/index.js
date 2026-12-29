// The browser half of super-crunch-ui: applies batches of DOM ops and forwards events.
// The protocol is described in PROTOCOL.md; pkg/scui/proto.blood holds the other
// copy of these numbers.

import { createBridge } from './bridge.js';

const ABI_VERSION = 2;
const EVENT_HEADER = 64;
const NAMESPACES = [
  'http://www.w3.org/1999/xhtml',
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1998/Math/MathML',
];

// These do not bubble, so only the target's own handler runs.
const TARGET_ONLY = new Set([
  'focus', 'blur', 'mouseenter', 'mouseleave', 'pointerenter', 'pointerleave', 'scroll',
  'scrollend', 'load', 'error', 'toggle', 'close', 'cancel', 'play', 'pause', 'ended',
  'timeupdate', 'invalid',
]);
const PASSIVE = new Set(['scroll', 'wheel', 'touchstart', 'touchmove']);

const encoder = new TextEncoder();
// Offsets are relative to the heap, so a leading U+FEFF must not be dropped.
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/**
 * Load an app and render it into `root`. Any contents, such as a prerendered
 * first screen, stay visible until the app is ready and are then replaced.
 * Nothing else may modify `root` from then on.
 *
 * @param {string | URL | Response | BufferSource | WebAssembly.Module} source
 * @param {import('./index.js').MountOptions} options
 * @returns {Promise<import('./index.js').App>}
 */
export function mount(source, { root, onMismatch } = {}) {
  if (!root) throw new Error('super-crunch-ui: mount() needs a root element');
  return run(source, { root, onMismatch, entry: 'ww_start' });
}

/** Start a module, with a DOM or, in a worker, without one. */
export async function run(source, { root = null, onMismatch, entry, arg }) {
  let memory, api;
  let bytes, words, floats; // views of wasm memory, replaced when it grows
  let batch = 0;

  const nodes = root ? [root, document.createTextNode('')] : [];
  const names = [];
  const handlerKeys = []; // name id -> expando holding a node's handler id
  const templates = [];
  const timers = new Map();
  const visited = []; // scratch space for CLONE
  const queued = []; // events fired by our own DOM changes
  let depth = 0; // wasm calls on the stack
  let applying = false;
  let failed = false;
  let verifier = null;

  const bridge = createBridge({
    memory: () => memory,
    api: () => api,
    nodes,
    callback(id, args, count) {
      if (applying) {
        // The batch being applied must not be overwritten. Run it right after.
        queued.push(() => call('ww_callback', id, args, count));
        return undefined;
      }
      return call('ww_callback', id, args, count);
    },
  });

  const views = () => {
    if (words === undefined || words.buffer !== memory.buffer) {
      bytes = new Uint8Array(memory.buffer);
      words = new Uint32Array(memory.buffer);
      floats = new Float64Array(memory.buffer);
    }
  };

  const text = (ptr, len) => {
    // Most batches are tiny, and there the decoder's call overhead dominates.
    if (len < 24) {
      let s = '';
      for (let i = ptr, end = ptr + len; i < end; i++) {
        const c = bytes[i];
        if (c > 127) return decoder.decode(bytes.subarray(ptr, ptr + len));
        s += String.fromCharCode(c);
      }
      return s;
    }
    return decoder.decode(bytes.subarray(ptr, ptr + len));
  };

  /** The batch or tree that wasm published last. */
  const published = () => {
    views();
    const at = batch >>> 2;
    return { start: words[at] >>> 2, length: words[at + 1], heap: text(words[at + 2], words[at + 3]) };
  };

  function apply() {
    views();
    const at = batch >>> 2;
    const length = words[at + 1];
    if (length === 0) return;
    verifier?.before();
    applying = true;
    const w = words;
    const heap = text(words[at + 2], words[at + 3]);
    let i = words[at] >>> 2;
    const end = i + length;
    let s = 0; // position in the heap

    while (i < end) {
      switch (w[i]) {
        case 1: { // DEF_NAME
          const name = heap.substring(s, s += w[i + 2]);
          names[w[i + 1]] = name;
          handlerKeys[w[i + 1]] = `$ww:${name}`;
          i += 3;
          break;
        }
        case 2: { // DEF_TEMPLATE
          const count = w[i + 2];
          let used = 0;
          templates[w[i + 1]] = defineTemplate(w, i + 3, i + 3 + count, (n) => {
            const str = heap.substring(s + used, s + used + n);
            used += n;
            return str;
          });
          s += used;
          i += 3 + count;
          break;
        }
        case 3: { // CLONE
          const { root, steps } = templates[w[i + 1]];
          let id = w[i + 2];
          nodes[id++] = visited[0] = root.cloneNode(true);
          for (let k = 0; k < steps.length; k++) {
            const step = steps[k];
            const from = visited[step >>> 2];
            const node = step & 1 ? from.nextSibling : from.firstChild;
            visited[k + 1] = node;
            if (step & 2) nodes[id++] = node;
          }
          i += 3;
          break;
        }
        case 4: // SET_TEXT
          nodes[w[i + 1]].data = heap.substring(s, s += w[i + 2]);
          i += 3;
          break;
        case 5: { // SET_ATTR
          const node = nodes[w[i + 1]];
          const name = names[w[i + 2]];
          const value = heap.substring(s, s += w[i + 3]);
          node.setAttribute(name, value);
          i += 4;
          break;
        }
        case 6: // DEL_ATTR
          nodes[w[i + 1]].removeAttribute(names[w[i + 2]]);
          i += 3;
          break;
        case 7: { // SET_PROP_STR
          const node = nodes[w[i + 1]];
          const name = names[w[i + 2]];
          const value = heap.substring(s, s += w[i + 3]);
          // Writing `value` moves the caret, even if nothing changes.
          if (node[name] !== value) node[name] = value;
          i += 4;
          break;
        }
        case 8: { // SET_PROP_BOOL
          const node = nodes[w[i + 1]];
          const name = names[w[i + 2]];
          const value = w[i + 3] !== 0;
          if (node[name] !== value) node[name] = value;
          i += 4;
          break;
        }
        case 9: // TOGGLE_CLASS
          nodes[w[i + 1]].classList.toggle(names[w[i + 2]], w[i + 3] !== 0);
          i += 4;
          break;
        case 10: // SET_STYLE
          nodes[w[i + 1]].style.setProperty(names[w[i + 2]], heap.substring(s, s += w[i + 3]));
          i += 4;
          break;
        case 11: { // LISTEN
          const name = w[i + 2];
          nodes[w[i + 1]][handlerKeys[name]] = w[i + 3];
          listen(name);
          i += 4;
          break;
        }
        case 12: { // INSERT
          const before = nodes[w[i + 2]];
          before.parentNode.insertBefore(nodes[w[i + 1]], before);
          i += 3;
          break;
        }
        case 13: // REMOVE
          nodes[w[i + 1]].remove();
          i += 2;
          break;
        case 14: { // MOVE_RANGE
          const last = nodes[w[i + 2]];
          const before = nodes[w[i + 3]];
          const parent = before.parentNode;
          for (let node = nodes[w[i + 1]], next; ; node = next) {
            next = node.nextSibling;
            parent.insertBefore(node, before);
            if (node === last) break;
          }
          i += 4;
          break;
        }
        case 15: { // REMOVE_RANGE
          const last = nodes[w[i + 2]];
          const parent = last.parentNode;
          for (let node = nodes[w[i + 1]], next; ; node = next) {
            next = node.nextSibling;
            parent.removeChild(node);
            if (node === last) break;
          }
          i += 3;
          break;
        }
        case 16: { // CLEAR
          const anchor = nodes[w[i + 1]];
          const parent = anchor.parentNode;
          parent.textContent = '';
          parent.appendChild(anchor);
          i += 2;
          break;
        }
        case 17: { // FOCUS
          const node = nodes[w[i + 1]];
          node.focus();
          if (w[i + 2] && node.select) node.select();
          i += 3;
          break;
        }
        case 18: { // FREE
          for (let id = w[i + 1], stop = id + w[i + 2]; id < stop; id++) nodes[id] = undefined;
          i += 3;
          break;
        }
        case 19: // INVOKE
          i = bridge.queued(w, i, (n) => heap.substring(s, s += n));
          break;
        case 20: // RELEASE
          bridge.release(w[i + 1], w[i + 2]);
          i += 3;
          break;
        case 21: // OPAQUE
          nodes[w[i + 1]].$wwOpaque = true;
          i += 2;
          break;
        case 22: // ONLY_CLASS
          nodes[w[i + 1]].setAttribute('class', w[i + 3] !== 0 ? names[w[i + 2]] : '');
          i += 4;
          break;
        default:
          throw new Error(`super-crunch-ui: unknown op ${w[i]}`);
      }
    }
    applying = false;
    verifier?.after();
  }

  /** Call into wasm, then apply what it produced before returning. */
  function call(name, a, b, c) {
    if (failed) return undefined;
    let result;
    try {
      depth++;
      result = api[name](a, b, c);
      depth--;
      // Has to be read before anything else runs in wasm.
      if (name === 'ww_callback') result = bridge.read(result);
      // Wasm called JS, which called back. The outer call applies the batch.
      if (depth > 0) return result;
      if (name === 'ww_start') {
        // The prerendered page goes and the live one comes within one task, so
        // the browser never paints anything in between.
        root.replaceChildren(nodes[1]);
        verifier?.start();
      }
      apply();
      if (words[(batch >>> 2) + 4]) queued.push(() => call('ww_after_update'));
    } catch (error) {
      // Wasm and the DOM can no longer be trusted to agree. Stop here.
      failed = true;
      applying = false;
      throw error;
    }
    queued.shift()?.();
    return result;
  }

  // ---- events ----

  const listening = new Set();

  function listen(name) {
    const type = names[name]; // several ids can stand for the same name
    if (listening.has(type)) return;
    listening.add(type);
    const key = handlerKeys[name];
    const targetOnly = TARGET_ONLY.has(type);
    root.addEventListener(type, (event) => {
      const handlers = [];
      for (let node = event.target; node; node = node.parentNode) {
        const handler = node[key];
        if (handler !== undefined) handlers.push(handler);
        if (targetOnly || node === root) break;
      }
      if (handlers.length === 0) return;
      // Removing a focused element, say, fires events in the middle of a batch.
      if (applying) queued.push(() => send(handlers, event));
      else send(handlers, event);
    }, { capture: targetOnly, passive: PASSIVE.has(type) });
  }

  function send(handlers, event) {
    const target = event.target;
    const key = typeof event.key === 'string' ? event.key : '';
    const value = typeof target.value === 'string' ? target.value : '';
    const strings = EVENT_HEADER + handlers.length * 4;
    // A UTF-16 unit takes at most three bytes of UTF-8.
    const ptr = api.ww_event_buffer(strings + (key.length + value.length) * 3);
    views();

    const at = ptr >>> 2;
    words[at] = handlers.length;
    words[at + 1] =
      (event.ctrlKey ? 1 : 0) | (event.shiftKey ? 2 : 0) | (event.altKey ? 4 : 0) |
      (event.metaKey ? 8 : 0) | (target.checked === true ? 16 : 0) | (event.repeat ? 32 : 0);
    words[at + 2] = event.button | 0;
    const keyBytes = key ? encoder.encodeInto(key, bytes.subarray(ptr + strings)).written : 0;
    words[at + 3] = keyBytes;
    words[at + 4] = value ? encoder.encodeInto(value, bytes.subarray(ptr + strings + keyBytes)).written : 0;
    const f = ptr >>> 3;
    floats[f + 3] = event.clientX || 0;
    floats[f + 4] = event.clientY || 0;
    floats[f + 5] = event.deltaY || 0;
    for (let k = 0; k < handlers.length; k++) words[at + EVENT_HEADER / 4 + k] = handlers[k];

    const flags = call('ww_dispatch');
    if (flags & 1) event.preventDefault();
    if (flags & 2) event.stopPropagation();
  }

  // ---- services ----

  const stopTimer = (id) => {
    const stop = timers.get(id);
    timers.delete(id);
    stop?.();
  };

  const imports = {
    ww: {
      ...bridge.imports,
      now: () => performance.now(),
      timer_start(id, kind, ms) {
        const fire = () => {
          if (kind === 0 || kind === 2) timers.delete(id);
          call('ww_timer', id);
        };
        if (kind === 0) {
          const t = setTimeout(fire, ms);
          timers.set(id, () => clearTimeout(t));
        } else if (kind === 1) {
          const t = setInterval(fire, ms);
          timers.set(id, () => clearInterval(t));
        } else {
          let t = 0;
          const frame = () => {
            // Ask for the next one first: `fire` may cancel it.
            if (kind === 3) t = requestAnimationFrame(frame);
            fire();
          };
          t = requestAnimationFrame(frame);
          timers.set(id, () => cancelAnimationFrame(t));
        }
      },
      timer_stop: stopTimer,
      worker_start(entry) {
        // Single-file pages carry the script along. Opened from disk, they may
        // only start classic workers.
        const inlined = globalThis.__superCrunchWorker;
        const worker = inlined ? new Worker(inlined) : new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
        worker.postMessage({ module, entry });
        return bridge.hold(worker);
      },
      log(ptr, len, error) {
        const message = decoder.decode(new Uint8Array(memory.buffer, ptr, len));
        if (error) console.error(message);
        else console.log(message);
      },
    },
  };

  const { module, instance } = await instantiate(source, imports);
  api = instance.exports;
  memory = api.memory;
  if (api.ww_abi() !== ABI_VERSION) {
    throw new Error(`super-crunch-ui: the app uses protocol ${api.ww_abi()}, this runtime ${ABI_VERSION}. Rebuild with matching versions.`);
  }
  batch = api.ww_batch();

  if (root && api.ww_mirror()) {
    const { createVerifier } = await import('./verify.js');
    const readMirror = () => {
      api.ww_mirror();
      const { start, length, heap } = published();
      return { words: words.slice(start, start + length), heap };
    };
    verifier = createVerifier({ root, nodes, readMirror, namespaces: NAMESPACES, onMismatch });
  }

  call(entry, arg);

  return {
    bridge,
    verify: () => (verifier ? verifier.check() : null),
    destroy() {
      failed = true;
      for (const id of [...timers.keys()]) stopTimer(id);
      verifier?.stop();
      root?.replaceChildren();
    },
  };
}

async function instantiate(source, imports) {
  if (source instanceof WebAssembly.Module) {
    return { module: source, instance: await WebAssembly.instantiate(source, imports) };
  }
  if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) return WebAssembly.instantiate(source, imports);
  const response = source instanceof Response ? source : await fetch(source);
  if (!response.ok) throw new Error(`super-crunch-ui: could not load ${response.url}: ${response.status}`);
  return WebAssembly.instantiateStreaming(response, imports);
}

/** Build the prototype node, and the steps that find its bound nodes in a copy. */
function defineTemplate(w, i, end, str) {
  const stack = [];
  const bound = new Set();
  let root = null;
  const add = (node) => {
    if (stack.length) stack[stack.length - 1].appendChild(node);
    root ??= node;
    return node;
  };
  while (i < end) {
    switch (w[i++]) {
      case 1: { // OPEN
        const ns = NAMESPACES[w[i++]];
        stack.push(add(document.createElementNS(ns, str(w[i++]))));
        break;
      }
      case 2: { // ATTR
        const name = str(w[i++]);
        stack[stack.length - 1].setAttribute(name, str(w[i++]));
        break;
      }
      case 3: add(document.createTextNode(str(w[i++]))); break; // TEXT
      case 4: bound.add(add(document.createTextNode(''))); break; // HOLE
      case 5: bound.add(stack[stack.length - 1]); break; // BIND
      case 6: stack.pop(); break; // CLOSE
      case 7: stack.push(add(document.createDocumentFragment())); break; // FRAGMENT
    }
  }

  // How to find the bound nodes in a copy, in as few DOM reads as possible. Step
  // k visits node k + 1 (0 is the root): `from << 2 | bind << 1 | sibling` goes to
  // the next sibling or first child of the node visited as number `from`.
  const steps = [];
  const holdsBound = (node) => bound.has(node) || [...node.childNodes].some(holdsBound);
  const visit = (node, index) => {
    const children = [...node.childNodes];
    const last = children.findLastIndex(holdsBound);
    for (let k = 0, from = index; k <= last; k++) {
      steps.push((from << 2) | (bound.has(children[k]) ? 2 : 0) | (k > 0 ? 1 : 0));
      from = steps.length;
      visit(children[k], from);
    }
  };
  visit(root, 0);
  return { root, steps };
}
