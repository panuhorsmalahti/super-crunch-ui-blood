// Generates the Blood package pkg/scui_api and the coverage tables in
// docs/BROWSER_APIS.md from the WebIDL of all web standards (@webref/idl).
//
//   npm run bindings
//
// `blood check` reads every binding, but only what a test or an app calls is
// built. To prove that all of them build and run, also write tests that call
// each one once, run them, and delete them: they are too many to keep.
//
//   node tools/bindings.mjs --selftest pkg/scui_api/all_test.blood
//   (cd pkg/scui_api && blood test .)
//   rm pkg/scui_api/all_test.blood
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import idl from '@webref/idl';
import { HANDLER, KEEP, SPECS, TYPES, skipMember } from './skip.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const PACKAGE = join(ROOT, 'pkg', 'scui_api');
const SELFTEST = process.argv.includes('--selftest') ? process.argv[process.argv.indexOf('--selftest') + 1] : null;

// ---- read ----------------------------------------------------------------

// Plain objects: the parser's own have getters, which a spread would lose.
const parsed = JSON.parse(JSON.stringify(await idl.parseAll()));
const types = new Map(); // name -> { kind, spec, def }
const groups = []; // members of interfaces and dictionaries: { target, spec, members }
const mixins = new Map(); // name -> [{ spec, members }]
const includes = [];
const skipped = []; // { spec, what, why }
const stats = new Map(); // spec -> { types, members, skipped }

const stat = (spec) => {
  if (!stats.has(spec)) stats.set(spec, { types: 0, members: 0, skipped: 0 });
  return stats.get(spec);
};
const skip = (spec, what, why, count = 1) => {
  skipped.push({ spec, what, why });
  stat(spec).skipped += count;
};
const memberCount = (def) => (def.members ?? def.values ?? []).length;

for (const [spec, defs] of Object.entries(parsed)) {
  for (const def of defs) {
    const why = (!KEEP.has(def.name) && SPECS[spec]) || TYPES[def.name];
    if (why && def.name) {
      if (TYPES[def.name] || !SPECS[spec]) skip(spec, def.name, why, 1 + memberCount(def));
      else stat(spec).skipped += 1 + memberCount(def);
      continue;
    }
    if (def.type === 'includes') includes.push({ spec, target: def.target, mixin: def.includes });
    else if (def.type === 'interface mixin') {
      if (!mixins.has(def.name)) mixins.set(def.name, []);
      mixins.get(def.name).push({ spec, members: def.members });
    } else {
      if (!def.partial && !types.has(def.name)) {
        types.set(def.name, { kind: def.type, spec, def });
        stat(spec).types++;
      } else if (!def.partial) continue; // a copy in another draft
      if (def.members && def.type !== 'callback interface') groups.push({ target: def.name, spec, members: def.members });
    }
  }
}
for (const { spec, target, mixin } of includes) {
  // Extensions of a mixin live in the specification that makes them.
  for (const [i, part] of (mixins.get(mixin) ?? []).entries()) {
    groups.push({ target, spec: i === 0 ? spec : part.spec, members: part.members });
  }
}

// ---- names ---------------------------------------------------------------

// The keywords of Blood, the names of its built-in types, and `clone`, which
// only the language may define. As a name, each gets a `_` at its end.
const KEYWORDS = new Set(('namespace priv fn struct enum const test requires ensures view mut move let if else match loop for recur continue while return break region self true false assert fail try provide scope fork all race quote race_ok with_timeout dyn buf simd is as in where from needs fails catch extern service layer bundle default trait impl type linear defer copy errdefer shareable pub prop clone '
  + 'str bool u8 u16 u32 u64 i8 i16 i32 i64 f32 f64').split(' '));
const snake = (name) => {
  let s = name.replace(/[^A-Za-z0-9]+/g, '_').replace(/([a-z0-9])([A-Z])/g, (m, a, b) => (/\d/.test(a) ? a + b : `${a}_${b}`)).replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase();
  if (/^\d/.test(s) || s === '') s = `_${s}`;
  return s;
};
const ident = (name) => {
  const s = snake(name).replace(/^_+(?=[a-z])/, '');
  return KEYWORDS.has(s) ? `${s}_` : s;
};
const pascal = (text) => {
  const s = text.split(/[^A-Za-z0-9]+/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join('');
  if (s === '') return 'Empty';
  return /^\d/.test(s) ? `N${s}` : s === 'Self' ? 'Self_' : s === 'Unknown' ? 'Unknown_' : s;
};
const feature = (spec) => spec.toLowerCase();
// Blood takes a file whose name ends in `_test`, `_tests` or `_spec` for tests, and leaves it out of builds.
const file = (spec) => `spec_${feature(spec).replaceAll('-', '_')}`.replace(/_(tests?|spec)$/, '$&_');
// Names that every Blood file already knows.
const RESERVED = new Set(['Option', 'Result', 'Vec', 'Map', 'Set', 'Box', 'Eq', 'Ord', 'Self', 'String', 'Substring']);
const typeName = (name) => {
  const s = name[0] === '_' ? name.slice(1) : name;
  return RESERVED.has(s) ? `${s}_` : /^[a-z]/.test(s) ? pascal(s) : s;
};
/** A string of Blood: `$` would start an interpolation. */
const text = (s) => JSON.stringify(s).replaceAll('$', '$$$$');

// ---- types ---------------------------------------------------------------

const STRINGS = new Set(['DOMString', 'USVString', 'ByteString', 'CSSOMString']);
const NUMBERS = {
  byte: 'i8', octet: 'u8', short: 'i16', 'unsigned short': 'u16', long: 'i32', 'unsigned long': 'u32', 'long long': 'i64',
  'unsigned long long': 'u64', float: 'f32', 'unrestricted float': 'f32', double: 'f64', 'unrestricted double': 'f64',
};
const BUFFERS = new Set(['ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Int8Array', 'Int16Array', 'Int32Array', 'Uint8Array', 'Uint16Array', 'Uint32Array', 'Uint8ClampedArray', 'BigInt64Array', 'BigUint64Array', 'Float16Array', 'Float32Array', 'Float64Array', 'ArrayBufferView', 'BufferSource', 'AllowSharedBufferSource']);
const VALUE = 'scui.js.Value';
const OBJECT = 'scui.js.Object';
const CALLBACK = 'scui.js.Callback';
const ANY = { kind: 'any', owned: VALUE, arg: VALUE };

/**
 * How a type of the standards appears in Blood: `owned` is the type of a
 * result and of an item in a list, `arg` that of a parameter.
 */
function convert(type, depth = 0) {
  if (depth > 8) return ANY;
  if (type.nullable) {
    const inner = convert({ ...type, nullable: false }, depth + 1);
    if (inner.owned === VALUE) return inner; // which can be `Null` already
    return { kind: 'option', inner, owned: `Option<${inner.owned}>`, arg: `Option<${inner.arg}>` };
  }
  if (type.union) return ANY;
  if (type.generic) {
    const [first] = type.idlType;
    switch (type.generic) {
      // For `scui.js.wait`.
      case 'Promise': return { kind: 'promise', owned: VALUE, arg: VALUE };
      case 'sequence': case 'FrozenArray': case 'ObservableArray': case 'async_sequence': {
        const item = convert(first, depth + 1);
        if (item.owned === VALUE) return { kind: 'values', owned: `Vec<${VALUE}>`, arg: VALUE };
        return { kind: 'list', item, owned: `Vec<${item.owned}>`, arg: `[${item.owned}]` };
      }
      default: return { kind: 'object', owned: OBJECT, arg: VALUE }; // `record`
    }
  }
  const name = type.idlType;
  if (STRINGS.has(name)) return { kind: 'text', owned: 'str', arg: 'str' };
  if (NUMBERS[name]) return { kind: 'number', owned: NUMBERS[name], arg: NUMBERS[name] };
  if (name === 'boolean') return { kind: 'bool', owned: 'bool', arg: 'bool' };
  if (name === 'undefined') return { kind: 'unit', owned: '()', arg: VALUE };
  // A parameter takes `.Bytes`, `.Floats` or the object of a typed array.
  if (BUFFERS.has(name)) return { kind: 'object', owned: OBJECT, arg: VALUE };
  const known = types.get(name);
  switch (known?.kind) {
    case 'typedef': return convert({ ...known.def.idlType, nullable: known.def.idlType.nullable }, depth + 1);
    case 'callback': case 'callback interface': return { kind: 'callback', owned: VALUE, arg: CALLBACK };
    case 'interface': case 'dictionary': case 'enum':
      return { kind: known.kind, name, owned: typeName(name), arg: typeName(name) };
    default: return ANY; // `any`, `object`, `bigint`, or something left out
  }
}

const float = (c, x) => (c.owned === 'f64' ? x : `${x}.to_f64()`);

/** An expression for the `scui.js.Value` of `x`, whose type is the `arg` or the `owned` of `c`. */
function value(c, x, form, depth = 1) {
  const e = `e${depth}`;
  switch (c.kind) {
    case 'text': return `${VALUE}.Text(${x}.clone())`;
    case 'number': return `${VALUE}.Number(${float(c, x)})`;
    case 'bool': return `${VALUE}.Bool(${x})`;
    case 'interface': return `${VALUE}.Object(${x}.object)`;
    case 'dictionary': return `${x}.js.clone()`;
    case 'enum': return `${VALUE}.Text(${x}.text())`;
    case 'callback': return form === 'arg' ? `${VALUE}.Callback(${x})` : `${x}.clone()`;
    case 'object': return form === 'arg' ? `${x}.clone()` : `${VALUE}.Object(${x})`;
    case 'list': return `scui.api.list(${x}) { ${e} => ${value(c.item, e, 'owned', depth + 1)} }`;
    case 'option': return `match ${x} { .Some(${e}) => ${value(c.inner, e, form, depth + 1)}, .None => ${VALUE}.Null }`;
    case 'unit': return form === 'arg' ? `${x}.clone()` : `${VALUE}.Undefined`;
    default: return `${x}.clone()`; // already one
  }
}

/** The statement that makes `x`, whose type is the `arg` of `c`, the next argument of a call. */
function push(c, x, depth = 1) {
  const e = `e${depth}`;
  switch (c.kind) {
    case 'text': return `scui.js.arg_text(mut cx, ${x})`;
    case 'number': return `scui.js.arg_number(mut cx, ${float(c, x)})`;
    case 'bool': return `scui.js.arg_bool(mut cx, ${x})`;
    case 'interface': return `scui.js.arg_object(mut cx, ${x}.object)`;
    case 'dictionary': return `scui.js.arg(mut cx, ${x}.js)`;
    case 'enum': return `scui.js.arg_text(mut cx, ${x}.text())`;
    case 'callback': case 'list': return `scui.js.arg(mut cx, ${value(c, x, 'arg', depth)})`;
    case 'option': return `match ${x} { .Some(${e}) => ${push(c.inner, e, depth + 1)}, .None => scui.js.arg(mut cx, .Null) }`;
    default: return `scui.js.arg(mut cx, ${x})`; // already a value
  }
}

/** Whether `decode` reads the value more than once, and so needs it in a variable. */
const reread = (c) => c.kind === 'option' || c.kind === 'list' || c.kind === 'values';

/**
 * An expression of the type `c.owned` for the `scui.js.Value` that `x` is.
 * What has to happen first is added to `lines`. A result that is the name of
 * a variable comes back as `{ local }`.
 */
function decode(c, x, lines, pad = '    ', depth = 1) {
  const moved = (r) => (r.local ? `move ${r.local}` : r);
  switch (c.kind) {
    case 'text': return `${x}.text()?`;
    case 'number': return c.owned === 'f64' ? `${x}.number()?` : `${x}.number()?.to_${c.owned}()`;
    case 'bool': return `${x}.bool()?`;
    case 'object': return `${x}.object()?`;
    case 'interface': return `${c.owned} { object: ${x}.object()? }`;
    case 'dictionary': return `${c.owned} { js: ${VALUE}.Object(${x}.object()?) }`;
    case 'enum': return `${c.owned}.from_text(${x}.text()?)`;
    case 'values': return `scui.api.items(mut cx, ${x})?`;
    case 'list': {
      const [items, out, e] = [`items${depth}`, `out${depth}`, `e${depth}`];
      lines.push(`${pad}let ${items} = scui.api.items(mut cx, ${x})?`);
      lines.push(`${pad}let ${out}: ${c.owned} = Vec.with_capacity(${items}.len())`);
      const inner = [];
      const item = decode(c.item, e, inner, `${pad}    `, depth + 1);
      if (inner.length) lines.push(`${pad}for ${e} in ${items} {`, ...inner, `${pad}    ${out}.push(${moved(item)})`, `${pad}}`);
      else lines.push(`${pad}for ${e} in ${items} { ${out}.push(${item}) }`);
      return { local: out };
    }
    case 'option': {
      const inner = [];
      const some = decode(c.inner, x, inner, `${pad}    `, depth + 1);
      if (!inner.length && !some.local) return `if ${x}.is_nullish() { .None } else { .Some(${some}) }`;
      const opt = `opt${depth}`;
      lines.push(`${pad}let ${opt}: ${c.owned} = .None`, `${pad}if !${x}.is_nullish() {`, ...inner, `${pad}    ${opt} = .Some(${moved(some)})`, `${pad}}`);
      return { local: opt };
    }
    default: return x; // a value as it is
  }
}

/** `c`, or nothing: for what JS may answer with `undefined` or `null`. */
const maybe = (c) => (c.kind === 'option' || c.owned === VALUE ? c : { kind: 'option', inner: c, owned: `Option<${c.owned}>` });

/** The end of a body: what the expression `made` gives, as the type `c.owned`. */
function answer(body, made, c) {
  if (!reread(c)) return [...body, `    ${decode(c, made, body)}`];
  const lines = [...body, `    let got = ${made}`];
  const result = decode(c, 'got', lines);
  return [...lines, `    ${result.local ?? result}`];
}

/** A value of the type `c.arg`, for the tests of `--selftest`. */
function sample(c, depth = 0) {
  switch (c.kind) {
    case 'text': return '""';
    case 'number': return c.owned[0] === 'f' ? '0.0' : '0';
    case 'bool': return 'false';
    case 'interface': return `${c.owned} { object: ${OBJECT} { id: 0 } }`;
    case 'dictionary': return `${c.owned}.new(${depth > 4 ? '' : (required.get(c.name) ?? []).map((r) => sample(r, depth + 1)).join(', ')})`;
    case 'enum': return `${c.owned}.Unknown`;
    case 'callback': return `${CALLBACK} { id: 0, node: 0, version: 0 }`;
    case 'list': return '[]';
    case 'option': return '.None';
    default: return `${VALUE}.Null`;
  }
}

// ---- write ---------------------------------------------------------------

const output = new Map(); // spec -> [lines]
const line = (spec, code) => {
  if (!output.has(spec)) output.set(spec, []);
  output.get(spec).push(code);
};
const calls = new Map(); // spec -> [() => a statement that calls a binding]
const required = new Map(); // dictionary -> what its `new` takes

const taken = new Map(); // type -> Set of names
const claim = (type, name) => {
  if (!taken.has(type)) taken.set(type, new Set());
  const names = taken.get(type);
  if (names.has(name)) return false;
  names.add(name);
  return true;
};

const CX = 'mut cx: scui.Cx<M, P>';
const EFFECTS = { call: ' needs { scui.Sys } fails { scui.js.Error }', probe: ' needs { scui.Sys }', pure: '' };

/**
 * One function of a type: `effect` is `call` for what calls JS, `pure` for
 * what only builds values, `probe` for what asks JS without failing.
 */
function define(spec, { type, name, receiver, self, params = [], result, body, effect = 'call' }) {
  const generic = effect !== 'pure';
  const list = [receiver && `${receiver}: ${type}`, generic && CX, ...params.map((p) => `${p.name}: ${p.type}`)].filter(Boolean);
  const head = `pub fn ${type}.${name}${generic ? '<M, P>' : ''}(${list.join(', ')})${result && result !== '()' ? ` -> ${result}` : ''}${EFFECTS[effect]}`;
  line(spec, body.length === 1 ? `${head} { ${body[0].trim()} }` : `${head} {\n${body.join('\n')}\n}`);
  if (!SELFTEST) return;
  if (!calls.has(spec)) calls.set(spec, []);
  calls.get(spec).push(() => {
    const args = [receiver && self(), generic && 'mut cx', ...params.map((p) => p.sample())].filter(Boolean);
    const call = `${type}.${name}(${args.join(', ')})`;
    return effect === 'call' ? `try { let _ = ${call}? } catch { scui.js.Error { .. } => { failed += 1 } }` : `let _ = ${call}`;
  });
}

/** The parameters of an operation, and the statements that pass them on. */
function parameters(args, names) {
  const params = [];
  const pushes = [];
  for (const arg of args) {
    let name = ident(arg.name);
    while (names.has(name) || /^(e|items|out|opt)\d+$/.test(name)) name += '_';
    names.add(name);
    const type = convert(arg.idlType);
    if (arg.variadic) {
      params.push({ name, type: `[${type.kind === 'list' ? type.owned : type.arg}]`, sample: () => '[]' });
      const each = type.kind === 'list' ? `scui.js.arg(mut cx, ${value(type, 'e1', 'owned', 2)})` : push(type, 'e1', 2);
      pushes.push(`    for e1 in ${name} { ${each} }`);
    } else if (arg.optional) {
      // Left out, which shortens the arguments if nothing follows.
      const inner = type.kind === 'option' ? type.inner : type;
      params.push({ name, type: `Option<${inner.arg}>`, sample: () => '.None' });
      pushes.push(`    match ${name} { .Some(e1) => ${push(inner, 'e1', 2)}, .None => scui.js.arg(mut cx, .Missing) }`);
    } else {
      params.push({ name, type: type.arg, sample: () => sample(type) });
      pushes.push(`    ${push(type, name)}`);
    }
  }
  return { params, pushes };
}

/** `draw_image`, then `draw_image_with_dw_and_dh` for another signature. */
function overloadName(type, base, args, first) {
  if (claim(type, base)) return base;
  const fresh = args.filter((a) => !first?.some((f) => f.name === a.name)).map((a) => snake(a.name));
  const long = fresh.length && fresh.length <= 3 ? `${base}_with_${fresh.join('_and_')}` : `${base}_with_${args.length}_args`;
  for (let name = long, i = 2; ; name = `${long}_${i++}`) if (claim(type, name)) return name;
}

/** The body of a function that makes a call and gives back what `c` says, or nothing. */
function calling(pushes, invoke, short, c) {
  const none = !c || c.kind === 'unit';
  // Without arguments there is nothing to encode: the short form will do.
  const made = pushes.length ? invoke : short;
  const body = pushes.length ? [`    scui.js.begin(mut cx, ${none})`, ...pushes] : [];
  if (none) return [...body, pushes.length ? `    let _ = ${made}` : `    ${made}`];
  return answer(body, made, c);
}

const seen = new Set();
// What can be iterated, as an array.
const COPIED = 'scui.api.array_from(mut cx, o.object)?';

function interfaceGroup({ target, spec, members }) {
  const info = types.get(target);
  if (!info) {
    stat(spec).skipped += members.length; // an extension of something left out
    return;
  }
  const blood = typeName(target);
  const isNamespace = info.kind === 'namespace';
  const self = () => `${blood} { object: ${OBJECT} { id: 0 } }`;
  const emit = (definition) => {
    define(spec, { type: blood, self, ...definition });
    stat(spec).members++;
  };
  const firsts = new Map();

  for (const member of members) {
    const key = `${target}.${member.type}.${member.name}.${JSON.stringify(member.arguments?.map((a) => [a.name, a.idlType.idlType, a.optional]) ?? '')}`;
    if (member.type !== 'iterable' && seen.has(key)) continue; // repeated in a later draft
    seen.add(key);
    const reasons = member.name || member.type === 'constructor' ? skipMember(target, member) : {};
    if (reasons.all) {
      skip(spec, `${target}.${member.name}`, reasons.all);
      continue;
    }
    const js = text(member.name ?? '');
    const isStatic = isNamespace || member.special === 'static';
    // What the call is made on: the object, or the class or namespace itself.
    const on = isStatic ? 'js_class' : 'o.object';
    const find = isStatic ? [`    let js_class = scui.api.named(mut cx, ${text(target)})?`] : [];
    const receiver = isStatic ? undefined : 'o';
    const names = () => new Set(['o', 'cx', 'got', 'js_class']);
    const invoke = (op, name = js) => `scui.js.invoke_leaf(mut cx, scui.${op}, ${on}, ${name})?`;

    switch (member.type) {
      case 'const': {
        const type = convert(member.idlType).owned;
        const { value: number } = member.value;
        if (claim(target, member.name)) {
          line(spec, `pub const ${blood}.${member.name}: ${type} = ${type[0] === 'f' && !/[.e]/.test(number) ? `${number}.0` : number}`);
          stat(spec).members++;
        }
        break;
      }
      case 'attribute': {
        const type = convert(member.idlType);
        if (type.kind === 'callback' && member.name.startsWith('on')) {
          stat(spec).skipped++;
          break;
        }
        const name = ident(member.name);
        if (claim(target, name)) {
          emit({ name, receiver, params: [], result: type.owned, body: [...find, ...calling([], '', `scui.js.get_leaf(mut cx, ${on}, ${js})?`, type)] });
        }
        if (member.special === 'inherit' || member.readonly) break;
        if (reasons.setter) skip(spec, `${target}.${member.name} =`, reasons.setter);
        else if (claim(target, `set_${snake(member.name)}`)) {
          const body = [...find, '    scui.js.begin(mut cx, true)', `    ${push(type, 'value')}`, `    let _ = ${invoke('INVOKE_SET')}`];
          define(spec, { type: blood, self, name: `set_${snake(member.name)}`, receiver, params: [{ name: 'value', type: type.arg, sample: () => sample(type) }], body });
        }
        break;
      }
      case 'constructor':
      case 'operation': {
        const args = member.arguments;
        const { params, pushes } = parameters(args, names());
        if (member.type === 'constructor') {
          const name = overloadName(target, 'new', args, firsts.get('new'));
          if (name === 'new') firsts.set('new', args);
          const body = pushes.length
            ? ['    scui.js.begin(mut cx, false)', ...pushes, `    ${blood} { object: scui.js.invoke_leaf(mut cx, scui.INVOKE_NEW, scui.js.global(), ${text(target)})?.object()? }`]
            : [`    ${blood} { object: scui.js.construct_leaf(mut cx, scui.js.global(), ${text(target)}, [])? }`];
          emit({ name, params, result: blood, body });
          break;
        }
        const result = member.idlType ? convert(member.idlType) : null;
        if (!member.name) {
          // Unnamed: `list[0]`, `storage["key"]`.
          const byIndex = args[0]?.idlType.idlType === 'unsigned long';
          if (member.special === 'getter' && claim(target, byIndex ? 'at' : 'named')) {
            const found = !result || result.kind === 'unit' ? ANY : maybe(result);
            emit({ name: byIndex ? 'at' : 'named', receiver, params, result: found.owned, body: calling(pushes, invoke('INVOKE_GET_KEY', '""'), '', found) });
          } else if (member.special === 'setter' && claim(target, byIndex ? 'set_at' : 'set_named')) {
            emit({ name: byIndex ? 'set_at' : 'set_named', receiver, params, body: calling(pushes, invoke('INVOKE_SET_KEY', '""'), '', null) });
          } else if (member.special === 'deleter' && claim(target, 'delete_named')) {
            emit({ name: 'delete_named', receiver, params, body: calling(pushes, invoke('INVOKE_DELETE', '""'), '', null) });
          } else if (member.special === 'stringifier' && claim(target, 'to_js_string')) {
            emit({ name: 'to_js_string', receiver, params: [], result: 'str', body: ['    scui.js.call_leaf(mut cx, o.object, "toString", [])?.text()?'] });
          }
          break;
        }
        const name = overloadName(target, ident(member.name), args, firsts.get(member.name));
        if (!firsts.has(member.name)) firsts.set(member.name, args);
        const none = !result || result.kind === 'unit';
        const short = `scui.js.${none ? 'run_leaf' : 'call_leaf'}(mut cx, ${on}, ${js}, [])?`;
        emit({ name, receiver, params, result: none ? undefined : result.owned, body: [...find, ...calling(pushes, invoke('INVOKE_CALL'), short, result)] });
        break;
      }
      case 'iterable': {
        const pair = member.idlType.length === 2;
        const items = pair || member.async ? { kind: 'values', owned: `Vec<${VALUE}>` } : (() => {
          const item = convert(member.idlType[0]);
          return item.owned === VALUE ? { kind: 'values', owned: `Vec<${VALUE}>` } : { kind: 'list', item, owned: `Vec<${item.owned}>` };
        })();
        if (!member.async && claim(target, 'to_vec')) {
          emit({ name: 'to_vec', receiver, params: [], result: items.owned, body: answer([], COPIED, items) });
        } else if (member.async && claim(target, 'values')) {
          emit({ name: 'values', receiver, params: [], result: OBJECT, body: ['    scui.js.call_leaf(mut cx, o.object, "values", [])?.object()?'] });
        }
        break;
      }
      case 'maplike':
      case 'setlike': {
        const [k, v] = member.idlType.map((t) => convert(t));
        const key = { name: 'key', type: k.arg, sample: () => sample(k) };
        const method = (name, jsName, params, pushes, result) => {
          if (!claim(target, name)) return;
          const none = !result;
          const short = `scui.js.${none ? 'run_leaf' : 'call_leaf'}(mut cx, o.object, ${text(jsName)}, [])?`;
          emit({ name, receiver, params, result: result?.owned, body: calling(pushes, `scui.js.invoke_leaf(mut cx, scui.INVOKE_CALL, o.object, ${text(jsName)})?`, short, result) });
        };
        const bool = { kind: 'bool', owned: 'bool' };
        if (claim(target, 'size')) emit({ name: 'size', receiver, params: [], result: 'u32', body: ['    scui.js.get_leaf(mut cx, o.object, "size")?.number()?.to_u32()'] });
        method('has', 'has', [key], [`    ${push(k, 'key')}`], bool);
        if (v) method('get', 'get', [key], [`    ${push(k, 'key')}`], maybe(v));
        if (claim(target, 'to_vec')) {
          const items = v || k.owned === VALUE ? { kind: 'values', owned: `Vec<${VALUE}>` } : { kind: 'list', item: k, owned: `Vec<${k.owned}>` };
          emit({ name: 'to_vec', receiver, params: [], result: items.owned, body: answer([], COPIED, items) });
        }
        if (!member.readonly) {
          if (v) method('set', 'set', [key, { name: 'value', type: v.arg, sample: () => sample(v) }], [`    ${push(k, 'key')}`, `    ${push(v, 'value')}`], null);
          if (!v) method('add', 'add', [{ name: 'value', type: k.arg, sample: () => sample(k) }], [`    ${push(k, 'value')}`], null);
          method('delete', 'delete', [key], [`    ${push(k, 'key')}`], bool);
          method('clear', 'clear', [], [], null);
        }
        break;
      }
    }
  }
}

// Definitions.
for (const [name, { kind, spec, def }] of types) {
  const blood = typeName(name);
  if (kind === 'interface') {
    line(spec, `@derive(Copy, Eq, std.Default)\npub struct ${blood} {\n    pub object: ${OBJECT}\n}`);
    // The same object as each of the classes it inherits from.
    for (let parent = def.inheritance, depth = 0; types.get(parent)?.kind === 'interface' && depth < 16; parent = types.get(parent).def.inheritance, depth++) {
      const up = typeName(parent);
      const as = `as_${snake(parent)}`;
      if (claim(name, as)) define(spec, { type: blood, name: as, receiver: 'o', self: () => `${blood} { object: ${OBJECT} { id: 0 } }`, result: up, effect: 'pure', body: [`    ${up} { object: o.object }`] });
    }
    if (def.extAttrs.some((a) => a.name === 'Global') && claim(name, 'current')) {
      line(spec, '/// The global object, if this is the kind of page or worker it is.');
      define(spec, { type: blood, name: 'current', result: `Option<${blood}>`, effect: 'probe', body: [`    if scui.js.is_a(mut cx, scui.js.global(), ${text(name)}) { .Some(${blood} { object: scui.js.global() }) } else { .None }`] });
    }
  } else if (kind === 'namespace') line(spec, `pub struct ${blood} {}`);
  else if (kind === 'dictionary') line(spec, `pub struct ${blood} {\n    pub js: ${VALUE}\n}`);
  else if (kind === 'enum') {
    const used = new Set();
    const variants = def.values.map(({ value: js }) => {
      let v = pascal(js);
      while (used.has(v)) v += '_';
      used.add(v);
      return [v, js];
    });
    line(spec, `@derive(Copy, Eq)\npub enum ${blood} {\n${variants.map(([v]) => `    ${v}\n`).join('')}    /// A value newer than these bindings.\n    Unknown\n}`);
    line(spec, `pub fn ${blood}.text(e: ${blood}) -> str {\n    match e {\n${variants.map(([v, js]) => `        .${v} => ${text(js)}\n`).join('')}        .Unknown => ""\n    }\n}`);
    line(spec, `pub fn ${blood}.from_text(text: str) -> ${blood} {\n    match text {\n${variants.map(([v, js]) => `        ${text(js)} => .${v}\n`).join('')}        _ => .Unknown\n    }\n}`);
    if (SELFTEST) {
      if (!calls.has(spec)) calls.set(spec, []);
      for (const [v] of variants) calls.get(spec).push(() => `assert ${blood}.from_text(${blood}.text(.${v})) == ${blood}.${v}`);
    }
  }
}

// Members. Dictionaries repeat those of their ancestors.
const dictionaries = new Map();
for (const group of groups) {
  const kind = types.get(group.target)?.kind;
  if (kind === 'dictionary') {
    if (!dictionaries.has(group.target)) dictionaries.set(group.target, []);
    dictionaries.get(group.target).push(group);
  } else interfaceGroup(group);
}
for (const name of [...types.keys()].filter((n) => types.get(n).kind === 'dictionary')) {
  const { spec: home } = types.get(name);
  const blood = typeName(name);
  const chain = [];
  for (let n = name; n && types.has(n); n = types.get(n).def.inheritance) chain.push(n);
  const done = new Set();
  const needed = [];
  const fields = []; // { where, field, key, type }
  const names = new Set(chain.flatMap((a) => (dictionaries.get(a) ?? []).flatMap((g) => g.members.map((m) => ident(m.name)))));
  for (const ancestor of chain) {
    for (const { spec, members } of dictionaries.get(ancestor) ?? []) {
      for (const member of members) {
        if (done.has(member.name)) continue;
        done.add(member.name);
        // What an ancestor has from its own standard goes with the dictionary;
        // what another standard adds stays with that one.
        const where = spec === types.get(ancestor).spec ? home : spec;
        const full = convert(member.idlType);
        const type = full.kind === 'option' ? full.inner : full;
        const field = ident(member.name);
        fields.push({ where, field, key: text(member.name), type, getter: names.has(`get_${snake(member.name)}`) ? `read_${snake(member.name)}` : `get_${snake(member.name)}` });
        if (member.required && where === home) needed.push({ field, key: text(member.name), type });
        if (ancestor === name) stat(spec).members++;
      }
    }
  }
  required.set(name, needed.map((n) => n.type));
  // `new` is also a possible field name, but no standard uses it.
  claim(name, 'new');
  const self = () => `${blood}.new(${needed.map((n) => sample(n.type)).join(', ')})`;
  const taking = needed.map(({ field, type }) => ({ name: field, type: type.arg, sample: () => sample(type) }));
  define(home, {
    type: blood, name: 'new', params: taking, result: blood, effect: 'pure',
    body: [`    ${blood} { js: ${VALUE}.Record([${needed.map(({ field, key, type }) => `scui.js.field(${key}, ${value(type, field, 'arg')})`).join(', ')}]) }`],
  });
  for (const { where, field, key, type, getter } of fields) {
    if (claim(name, field)) {
      define(where, {
        type: blood, name: field, receiver: 'move d', self, params: [{ name: 'value', type: type.arg, sample: () => sample(type) }], result: blood, effect: 'pure',
        body: [`    ${blood} { js: scui.api.with(move d.js, ${key}, ${value(type, 'value', 'arg')}) }`],
      });
    }
    // `credBlob` is read by `get_cred_blob`, unless there is a `getCredBlob`.
    if (!claim(name, getter)) continue;
    const found = maybe(type);
    define(where, { type: blood, name: getter, receiver: 'd', self, result: found.owned, body: answer([], `scui.api.read(mut cx, d.js, ${key})?`, found) });
  }
}

// ---- files ---------------------------------------------------------------

const SUPPORT = `// Generated by tools/bindings.mjs. Do not edit.
//
// Typed bindings for the browser APIs, generated from the WebIDL of the web
// standards: one file for each, all in this namespace.
//
//     let context = scui.api.AudioContext.new(mut cx, .None)?
//     let audio = context.as_base_audio_context()
//     let tone = audio.create_oscillator(mut cx)?
//     tone.frequency(mut cx)?.set_value(mut cx, 440.0)?
//     let speakers = audio.destination(mut cx)?
//     tone.as_audio_node().connect(mut cx, speakers.as_audio_node(), .None, .None)?
//     tone.as_audio_scheduled_source_node().start(mut cx, .None)?
//
// * A class is a struct around the handle of the JS object: wrap any
//   \`scui.js.Object\` with \`Name { object }\`, and reach the bridge through
//   \`.object\`. A handle lives until the batch it arrived in ends:
//   \`scui.js.keep\` or \`scui.js.hold\` it to use it later. What a class
//   inherits is on its parents: \`canvas.as_html_element()\`, \`.as_node()\`.
// * Every call is a leaf call: it takes \`mut cx\`, not the model. For a call
//   during which JS calls the app back (\`dispatchEvent\`, \`click()\`, a
//   callback that runs before the call returns), use \`scui.js.call\` with
//   the \`object\`.
// * Static methods, constructors (\`new\`) and the members of namespaces take
//   only \`mut cx\`. \`Window.current(mut cx)\` and its like give the global
//   object.
// * Optional arguments are \`Option\`s, left out when \`.None\`. Where a
//   standard accepts several types, or a buffer, pass a \`scui.js.Value\`.
//   Callbacks are \`scui.js.Callback\`s; a promise comes back as the value
//   that \`scui.js.wait\` takes.
// * Dictionaries are builders: \`GainOptions.new().gain(0.5)\`. One that came
//   from JS is read with its \`get_\` methods.
// * Enumerations have \`text()\` and \`from_text()\`; \`Unknown\` is a value newer
//   than these bindings.
// * Setters, and methods that return nothing, join the batch while
//   \`cx.queueing\` is set.
// * A name that is a keyword of Blood ends in \`_\`: \`type_\`, \`loop_\`,
//   \`clone_\`. Overloads have names of their own: \`draw_image\`,
//   \`draw_image_with_dw_and_dh\`.
// * Whatever changes the DOM is left out: that is what views are for. The
//   full list of omissions, with reasons, is in docs/BROWSER_APIS.md.
namespace scui.api

/// The global object with this name: a class or a namespace.
pub fn named<M, P>(mut cx: scui.Cx<M, P>, name: str) -> scui.js.Object needs { scui.Sys } fails { scui.js.Error } {
    scui.js.get_leaf(mut cx, scui.js.global(), name)?.object()?
}

/// A JS array of what \`item\` makes of each.
pub fn list<T>(items: [T], item: T -> scui.js.Value) -> scui.js.Value {
    let out: Vec<scui.js.Value> = Vec.with_capacity(items.len())
    for i in items {
        out.push(item(i))
    }
    .List(move out)
}

/// The items of a JS array.
pub fn items<M, P>(mut cx: scui.Cx<M, P>, array: scui.js.Value) -> Vec<scui.js.Value> needs { scui.Sys } fails { scui.js.Error } {
    let o = array.object()?
    let count = scui.js.get_leaf(mut cx, o, "length")?.number()?.to_u64()
    let out: Vec<scui.js.Value> = Vec.with_capacity(count)
    for i in 0..count {
        out.push(scui.js.get_key_leaf(mut cx, o, .Number(i.to_f64()))?)
    }
    out
}

/// \`Array.from(iterable)\`.
pub fn array_from<M, P>(mut cx: scui.Cx<M, P>, iterable: scui.js.Object) -> scui.js.Value needs { scui.Sys } fails { scui.js.Error } {
    let arrays = named(mut cx, "Array")?
    scui.js.call_leaf(mut cx, arrays, "from", [.Object(iterable)])?
}

/// A dictionary that is being built, with this field set.
pub fn with(move dictionary: scui.js.Value, name: str, move value: scui.js.Value) -> scui.js.Value {
    match dictionary {
        .Record(fields) => {
            let i: u64 = 0
            while i < fields.len() {
                if fields[i].name == name {
                    fields[i].value = value
                    return .Record(move fields)
                }
                i += 1
            }
            fields.push(scui.js.field(name, move value))
            .Record(move fields)
        }
        // One that came from JS: only what is set here goes back.
        _ => .Record([scui.js.field(name, move value)])
    }
}

/// A field of a dictionary that came from JS.
pub fn read<M, P>(mut cx: scui.Cx<M, P>, dictionary: scui.js.Value, name: str) -> scui.js.Value needs { scui.Sys } fails { scui.js.Error } {
    match dictionary {
        .Object(o) => scui.js.get_leaf(mut cx, o, name)?
        _ => fail scui.js.error("TypeError", "only dictionaries that came from JS can be read")
    }
}
`;

const MANIFEST = `// Generated by tools/bindings.mjs. Do not edit.

/// Typed bindings for the browser APIs, generated from the WebIDL of the web
/// standards: one file for each, in the namespace \`scui.api\`. Every call is a
/// leaf call; support.blood says more. An app depends on it the way it does
/// on \`scui\`: \`Dep { name: "scui_api", allow_ffi: true }\`.
Package {
    name: "scui_api"
    version: "0.1.0"
    deps: [Dep { name: "scui", allow_ffi: true }]
}
`;

const specs = [...output.keys()].sort((a, b) => feature(a).localeCompare(feature(b)));
const HEADER = '// Generated by tools/bindings.mjs. Do not edit.\nnamespace scui.api\n';
await mkdir(PACKAGE, { recursive: true });
// What is written by hand stays: the tests.
for (const old of await readdir(PACKAGE)) if (/^spec_.*\.blood$/.test(old)) await rm(join(PACKAGE, old));
await writeFile(join(PACKAGE, 'package.blood'), MANIFEST);
await writeFile(join(PACKAGE, 'support.blood'), SUPPORT);
for (const spec of specs) await writeFile(join(PACKAGE, `${file(spec)}.blood`), `${HEADER}\n${output.get(spec).join('\n')}\n`);

if (SELFTEST) {
  const tests = [];
  for (const spec of specs) {
    const all = (calls.get(spec) ?? []).map((make) => make());
    for (let i = 0; i < all.length; i += 200) {
      const part = all.slice(i, i + 200);
      const failing = part.filter((c) => c.startsWith('try ')).length;
      tests.push(`test ${text(`${feature(spec)} ${i / 200 + 1}`)} {\n    provide { scui.Sys } {\n        let cx: scui.Cx<u32, u32> = scui.Cx.new()\n        let failed: u64 = 0\n${part.map((c) => `        ${c}\n`).join('')}        assert failed == ${failing}\n    }\n}`);
    }
  }
  await writeFile(SELFTEST, `// Generated by tools/bindings.mjs --selftest. Do not edit.\nnamespace scui.api\n\n${tests.join('\n\n')}\n`);
}

// ---- report --------------------------------------------------------------

const total = { types: 0, members: 0, skipped: 0 };
for (const s of stats.values()) for (const k of Object.keys(total)) total[k] += s[k];
const reasons = new Map();
for (const { what, why } of skipped) {
  if (!reasons.has(why)) reasons.set(why, new Set());
  reasons.get(why).add(what);
}
const short = (set) => {
  const list = [...set].map((w) => `\`${w}\``);
  return list.length > 12 ? `${list.slice(0, 12).join(', ')} and ${list.length - 12} more` : list.join(', ');
};
const covered = [...stats].filter(([spec]) => !SPECS[spec]).sort(([a], [b]) => feature(a).localeCompare(feature(b)));
const report = `Generated from ${stats.size} web standards. The bindings have **${total.types} types and ${total.members} members**; ${total.skipped} definitions are left out on purpose.

### Left out, and what to use instead

| standard | instead |
|---|---|
${Object.entries(SPECS).filter(([s]) => stats.has(s)).map(([s, why]) => `| ${s} | ${why} |`).join('\n')}

| types and members | instead |
|---|---|
${[...reasons].map(([why, set]) => `| ${short(set)} | ${why} |`).join('\n')}
| \`onclick\` and all other \`on...\` attributes | ${HANDLER} |

### Covered

Every line is a standard, named as in [webref](https://github.com/w3c/webref), and a file of \`pkg/scui_api\`: \`spec_\` and the name, with \`_\` for \`-\` (and one more \`_\` after \`_test\`, which would make it a file of tests). Being listed says that the bindings exist, not that all browsers implement the standard: check with \`scui.js.has\`.

| standard | types | members | left out |
|---|--:|--:|--:|
${covered.map(([s, n]) => `| ${feature(s)} | ${n.types} | ${n.members} | ${n.skipped} |`).join('\n')}
`;
const doc = join(ROOT, 'docs', 'BROWSER_APIS.md');
const marker = '<!-- coverage: generated by `npm run bindings`, do not edit below -->';
const before = await readFile(doc, 'utf8').catch(() => `${marker}\n`);
await mkdir(join(ROOT, 'docs'), { recursive: true });
await writeFile(doc, `${before.slice(0, before.indexOf(marker))}${marker}\n\n${report}`);
const lines = [...output.values()].flat().join('\n').split('\n').length;
console.log(`${specs.length} files, ${total.types} types, ${total.members} members, ${total.skipped} left out, ${lines} lines`);
