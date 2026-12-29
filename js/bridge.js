// Lets wasm use any JS object: properties, methods, constructors, callbacks.
// Values travel in the format of the `VALUE_` constants in pkg/scui/proto.blood.

const TYPED_ARRAYS = [Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array];

const MISSING = Symbol('missing');
const NOTHING = [];

// One 8-byte value seen in three ways. Wasm is little-endian, and so is every
// platform that browsers run on.
const float64 = new Float64Array(1);
const words64 = new Uint32Array(float64.buffer);
const int64 = new BigInt64Array(float64.buffer);
const float = (lo, hi) => {
  words64[0] = lo;
  words64[1] = hi;
  return float64[0];
};
const bigint = (lo, hi) => {
  words64[0] = lo;
  words64[1] = hi;
  return int64[0];
};

/**
 * @param host
 *   memory()               the wasm memory
 *   api()                  the wasm exports
 *   nodes                  DOM nodes by id
 *   callback(id, ptr, n)   runs a wasm callback, and returns `read` of its result
 */
export function createBridge(host) {
  const objects = [globalThis];
  const freeObjects = [];
  const callbacks = new Map();
  const statics = new Map(); // string literals in the module, by address
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

  let words; // all of wasm memory
  const view = () => {
    if (words === undefined || words.buffer !== host.memory().buffer) words = new Uint32Array(host.memory().buffer);
    return words;
  };

  const string = (ptr, len) => decoder.decode(new Uint8Array(host.memory().buffer, ptr, len));
  const literal = (ptr, len) => {
    const key = ptr * 65536 + len;
    let s = statics.get(key);
    if (s === undefined) statics.set(key, (s = string(ptr, len)));
    return s;
  };

  const hold = (object) => {
    const id = freeObjects.length ? freeObjects.pop() : objects.length;
    objects[id] = object;
    return id;
  };

  const callback = (id) => {
    let f = callbacks.get(id);
    if (!f) {
      f = (...args) => {
        // Wasm has dropped it, and may have given the id to another one.
        if (callbacks.get(id) !== f) return undefined;
        const ptr = args.length ? host.api().ww_alloc(args.length * 16) : 0;
        args.forEach((arg, i) => write(ptr + i * 16, arg));
        return host.callback(id, ptr, args.length);
      };
      callbacks.set(id, f);
    }
    return f;
  };

  // A cursor over encoded values. `text` is the string heap of a batch, which
  // queued values use, or null when strings are pointers.
  let w, at, text;

  function value() {
    switch (w[at++]) {
      case 0: return undefined;
      case 1: return null;
      case 2: return false;
      case 3: return true;
      case 4: return w[at++] | 0;
      case 5: return float(w[at++], w[at++]);
      case 6: return text ? text(w[at++]) : string(w[at++], w[at++]);
      case 7: return objects[w[at++]];
      case 8: return callback(w[at++]);
      case 9: return host.nodes[w[at++]];
      case 10: {
        const kind = w[at++];
        const Type = TYPED_ARRAYS[kind & 0xff];
        if (text) {
          const bytes = w[at++];
          const start = w.byteOffset + at * 4;
          at += (bytes + 3) >>> 2;
          return new Type(w.buffer.slice(start, start + bytes));
        }
        const view = new Type(host.memory().buffer, w[at++], w[at++]);
        return kind & 0x100 ? view : view.slice();
      }
      case 11: return Array.from({ length: w[at++] }, value);
      case 12: {
        const object = {};
        for (let n = w[at++]; n > 0; n--) {
          at++; // keys are always literals
          const key = literal(w[at++], w[at++]);
          const v = value();
          // An absent option must not turn into an explicit `undefined`.
          if (v !== undefined) object[key] = v;
        }
        return object;
      }
      case 13: return bigint(w[at++], w[at++]);
      case 14: return literal(w[at++], w[at++]);
      case 15: return MISSING;
    }
    throw new Error('super-crunch-ui: malformed value');
  }

  /** Decode everything up to `end`. The cursor is global, so it is saved. */
  function values(words, start, end, heap) {
    const savedW = w, savedAt = at, savedText = text;
    w = words;
    at = start;
    text = heap;
    const out = [];
    let missing = 0; // so far
    while (at < end) {
      const v = value();
      if (v === MISSING) missing++;
      else {
        for (; missing > 0; missing--) out.push(undefined);
        out.push(v);
      }
    }
    w = savedW;
    at = savedAt;
    text = savedText;
    return out;
  }

  function invoke(op, target, name, args) {
    switch (op) {
      case 0: return target[name];
      case 1: target[name] = args[0]; return undefined;
      case 2:
        switch (args.length) {
          case 0: return target[name]();
          case 1: return target[name](args[0]);
          case 2: return target[name](args[0], args[1]);
          case 3: return target[name](args[0], args[1], args[2]);
          case 4: return target[name](args[0], args[1], args[2], args[3]);
          default: return target[name](...args);
        }
      case 3: return new target[name](...args);
      case 4: return target(...args);
      case 5: return typeof globalThis[name] === 'function' && target instanceof globalThis[name];
      case 6: return name in target;
      case 7: return target[args[0]];
      case 8: target[args[0]] = args[1]; return undefined;
      case 9: delete target[args[0]]; return undefined;
    }
  }

  /** Write a value as a 16-byte `RawValue`. */
  function write(ptr, v) {
    let tag = 0, lo = 0, hi = 0;
    switch (typeof v) {
      case 'undefined': break;
      case 'boolean': tag = v ? 3 : 2; break;
      case 'number':
        tag = 5;
        float64[0] = v;
        lo = words64[0];
        hi = words64[1];
        break;
      case 'bigint':
        tag = 13;
        int64[0] = v; // wraps around
        lo = words64[0];
        hi = words64[1];
        break;
      case 'string': {
        const bytes = encoder.encode(v);
        tag = 6;
        hi = bytes.length;
        lo = host.api().ww_alloc(hi);
        new Uint8Array(host.memory().buffer, lo, hi).set(bytes);
        break;
      }
      default: // objects, functions and symbols
        if (v === null) tag = 1;
        else {
          tag = 7;
          lo = hold(v);
        }
    }
    // Only now: allocating may have moved the memory.
    const out = view();
    const i = ptr >>> 2;
    out[i] = tag;
    out[i + 2] = lo;
    out[i + 3] = hi;
  }

  return {
    hold,
    imports: {
      js_invoke(op, target, namePtr, nameLen, argsPtr, argsLen, result) {
        try {
          const start = argsPtr >>> 2;
          const args = argsLen === 0 ? NOTHING : values(view(), start, start + argsLen, null);
          write(result, invoke(op, objects[target], literal(namePtr, nameLen), args));
          return 0;
        } catch (error) {
          // A crash inside wasm, in a callback, is not an exception to handle.
          if (error instanceof WebAssembly.RuntimeError) throw error;
          write(result, error ?? String(error));
          return 1;
        }
      },
      js_copy(id, offset, ptr, len, intoJs) {
        const object = objects[id];
        const theirs = ArrayBuffer.isView(object)
          ? new Uint8Array(object.buffer, object.byteOffset + offset, len)
          : new Uint8Array(object, offset, len);
        const ours = new Uint8Array(host.memory().buffer, ptr, len);
        if (intoJs) theirs.set(ours);
        else ours.set(theirs);
      },
    },

    /** One `INVOKE` op of a batch, at `i`. Returns the index after it. */
    queued(words, i, heap) {
      const start = i + 6;
      const end = start + words[i + 5];
      const name = literal(words[i + 3], words[i + 4]);
      // Decode first: strings have to be consumed even if the call fails.
      const args = values(words, start, end, heap);
      try {
        invoke(words[i + 1], objects[words[i + 2]], name, args);
      } catch (error) {
        reportError(error);
      }
      return end;
    },

    release(kind, id) {
      if (kind === 0) {
        objects[id] = undefined;
        freeObjects.push(id);
      } else {
        callbacks.delete(id);
      }
    },

    /** The single value a callback returned. */
    read(ptr) {
      const saved = [w, at, text];
      w = view();
      at = ptr >>> 2;
      text = null;
      const result = value();
      [w, at, text] = saved;
      return result;
    },

    /** Live handles and callbacks, for leak checks. */
    counts: () => ({ objects: objects.length - freeObjects.length - 1, callbacks: callbacks.size }),
  };
}
