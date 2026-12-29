// What the bindings leave out, and what to use instead. Everything here can
// still be reached by name through `scui.js.global()`.

const VIEW = 'a view (`cx.open`, `cx.attr`, `cx.text`): the framework owns the DOM';
const BLOOD = 'plain Blood, without a round trip to JS';

/** Whole specifications. */
export const SPECS = {
  webextensions: 'only for browser extensions',
  'webextensions-browser-global': 'only for browser extensions',
  webdriver: 'only for test automation',
  testutils: 'only for tests of browsers themselves',
  webidl: 'part of the bridge: `scui.js.Error`, typed arrays',
  xhr: '`scui.web.fetch`',
  url: BLOOD,
  urlpattern: '`scui.web.matches`',
  encoding: BLOOD,
  console: '`scui.log`, `scui.log_error`',
  'wasm-js-api': 'the framework loads the module',
  'wasm-web-api': 'the framework loads the module',
  portals: 'abandoned',
  'css-regions': 'abandoned',
  observable: 'signals',
};
/** Exceptions to the above. */
export const KEEP = new Set(['FormData', 'ProgressEvent']);

/** Single definitions. */
export const TYPES = {
  FileReader: '`scui.web.File.text` and `bytes`',
  FileReaderSync: '`scui.web.File.text` and `bytes`',
  CustomElementRegistry: 'a component is a Blood function',
  ShadowRoot: 'a component is a Blood function',
  ElementInternals: 'a component is a Blood function',
  MutationObserver: 'nothing else changes the DOM; the verifier reports it if something does',
  MutationRecord: 'nothing else changes the DOM; the verifier reports it if something does',
  MutationEvent: 'removed from browsers',
  XPathEvaluator: 'signals: the app knows what it rendered',
  XPathExpression: 'signals: the app knows what it rendered',
  XPathResult: 'signals: the app knows what it rendered',
  XPathEvaluatorBase: 'signals: the app knows what it rendered',
  TreeWalker: 'signals: the app knows what it rendered',
  NodeIterator: 'signals: the app knows what it rendered',
  NodeFilter: 'signals: the app knows what it rendered',
  XSLTProcessor: 'being removed from browsers',
  HTMLMarqueeElement: 'obsolete; CSS animations',
  HTMLFrameSetElement: 'obsolete',
  HTMLFrameElement: 'obsolete',
  HTMLDirectoryElement: 'obsolete',
  HTMLFontElement: 'obsolete',
  HTMLParamElement: 'obsolete',
  External: 'obsolete',
  Plugin: 'obsolete',
  PluginArray: 'obsolete',
  MimeType: 'obsolete',
  MimeTypeArray: 'obsolete',
};

/** Single members, as `Type.member`. */
export const MEMBERS = {
  'Document.write': VIEW,
  'Document.writeln': VIEW,
  'Document.open': VIEW,
  'Document.close': VIEW,
  'Document.execCommand': 'deprecated; `scui.web.clipboard_write` for copying',
  'Document.queryCommandEnabled': 'deprecated',
  'Document.queryCommandIndeterm': 'deprecated',
  'Document.queryCommandState': 'deprecated',
  'Document.queryCommandSupported': 'deprecated',
  'Document.queryCommandValue': 'deprecated',
  'Window.structuredClone': '`.clone()`',
  'WorkerGlobalScope.structuredClone': '`.clone()`',
  'Window.setTimeout': '`cx.set_timeout`',
  'Window.setInterval': '`cx.set_interval`',
  'WorkerGlobalScope.setTimeout': '`cx.set_timeout`',
  'WorkerGlobalScope.setInterval': '`cx.set_interval`',
};

/** Attributes and operations that change the DOM carry this in the standards. */
export const skipMember = (type, member) => {
  const known = MEMBERS[`${type}.${member.name}`];
  if (known) return { all: known };
  const changesDom = member.extAttrs.some((a) => a.name === 'CEReactions');
  if (!changesDom) return {};
  return member.type === 'attribute' ? { setter: VIEW } : { all: VIEW };
};

/** `onclick` and friends. */
export const HANDLER = '`cx.on("event", msg)` in a view, `scui.js.listen` on any other object';
