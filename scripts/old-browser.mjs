// node scripts/old-browser.mjs <dist> <folder> <chrome87|firefox78|safari14> copies an offline build the way that browser sees it:
// page and workers start without what it lacks, and the stylesheets have lost what it drops.
import { readFile } from 'node:fs/promises';
import postcss from 'postcss';
import { alteredBuild } from './altered-build.mjs';

const [from, to, browser] = process.argv.slice(2);
const gaps = JSON.parse(await readFile(new URL('old-browser-gaps.json', import.meta.url), 'utf8'));
const bit = 1 << gaps.browsers.indexOf(browser);
if (!gaps.browsers.includes(browser)) throw new Error('Choose one of ' + gaps.browsers.join(', '));
const missing = row => Object.entries(row ?? {}).flatMap(([bits, names]) => bits & bit ? names.split(' ') : []);
const escaped = names => names.map(name => name.replace(/[^\w-]/g, '\\$&')).join('|');

const selectors = `:(?:${escaped(missing(gaps.css.selectors))})(?![\\w-])${browser === 'safari14' ? '' : '|:not\\([^()]*,'}`;
// without a limit an error of today has no stack at all.
const names = Object.entries(gaps.names).map(([owner, row]) => [owner, missing(row).filter(name => name !== 'stackTraceLimit')]).filter(([, row]) => row.length);

// runs in the browser, before anything else.
function forget(names, selectors, media, scrolls) {
  const reach = path => path.split('.').reduce((object, name) => object?.[name], globalThis);
  const iterator = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
  const arrays = Object.getPrototypeOf(Int8Array);
  const owners = path => path === 'Iterator.prototype' ? [iterator] : path === 'TypedArray' ? [arrays] : path === 'TypedArray.prototype' ? [arrays.prototype]
    : /^(Window|\w*WorkerGlobalScope)\.prototype$/.test(path) ? [reach(path), reach(path) && globalThis] : [reach(path)];
  // what only a check calls. test-offline.py gives a suite these names.
  if (globalThis.document) for (const [owner, name] of [
    [HTMLFormElement.prototype, 'requestSubmit'], [Element.prototype, 'checkVisibility'], [globalThis, 'CompressionStream'], [globalThis, 'createImageBitmap'],
    [IDBFactory.prototype, 'databases'],
  ]) owner['check_' + name] = owner[name];
  const ownersLast = [...names].sort(([a], [b]) => (a === 'globalThis') - (b === 'globalThis'));
  for (const [path, gone] of ownersLast) {
    for (const owner of owners(path)) if (owner) for (const name of gone) if (Object.prototype.hasOwnProperty.call(owner, name)) delete owner[name];
  }
  const { abort } = AbortController.prototype;
  AbortController.prototype.abort = function () { abort.call(this); };
  const { addEventListener } = EventTarget.prototype;
  EventTarget.prototype.addEventListener = function (type, run, options) {
    addEventListener.call(this, type, run, options && typeof options === 'object' ? { ...options, signal: undefined } : options);
  };
  if (!globalThis.document) return;
  // a click was a mouse event.
  for (const name of ['pointerType', 'pointerId']) {
    const { get } = Object.getOwnPropertyDescriptor(PointerEvent.prototype, name);
    Object.defineProperty(PointerEvent.prototype, name, {
      configurable: true, get() { return /^(click|auxclick|contextmenu)$/.test(this.type) ? undefined : get.call(this); },
    });
  }
  const { focus } = HTMLElement.prototype;
  if (scrolls) HTMLElement.prototype.focus = function () { focus.call(this); };
  const unknown = new RegExp(selectors);
  for (const { prototype } of [Element, Document, DocumentFragment]) for (const name of ['matches', 'closest', 'querySelector', 'querySelectorAll']) {
    const native = prototype[name];
    if (native) prototype[name] = function (selector) {
      if (unknown.test(selector)) throw new DOMException(`'${selector}' is not a valid selector`, 'SyntaxError');
      return native.call(this, selector);
    };
  }
  const { matchMedia } = window;
  window.matchMedia = query => matchMedia.call(window, media.some(name => query.includes('(' + name)) ? 'not all' : query);
}
const media = missing(gaps.css.media);
const prelude = `(${forget})(${JSON.stringify(names)}, ${JSON.stringify(selectors)}, ${JSON.stringify(media)}, ${browser === 'safari14'});\n`;

const unknown = new RegExp(selectors);
const rules = new Set(missing(gaps.css.rules));
const properties = new Set(missing(gaps.css.properties));
const type = new RegExp(`(^|[\\s,(])(${escaped(missing(gaps.css.functions))})\\(|\\d(${escaped(missing(gaps.css.units))})(?![\\w-])`);
const drops = (property, value) => {
  // a font that is not there costs no declaration.
  const words = property === 'font-family' ? [] : missing(gaps.values[property]);
  return properties.has(property) || type.test(value) || value.split(/[\s,()/]+/).some(word => words.includes(word));
};
const lacksTest = text => unknown.test(text) || [...text.matchAll(/\(\s*([\w-]+)\s*:\s*([^)]+)\)/g)].some(([, property, value]) => drops(property, value));

function stylesheet(text) {
  const root = postcss.parse(text);
  root.walkAtRules(rule => {
    if (rules.has(rule.name)) rule.remove();
    else if (rule.name === 'media') {
      const queries = postcss.list.comma(rule.params).filter(query => !media.some(name => query.includes('(' + name)));
      if (queries.length) rule.params = queries.join(', ');
      else rule.remove();
    } else if (rule.name === 'supports' && lacksTest(rule.params)) {
      if (rule.params.startsWith('not')) rule.replaceWith(rule.nodes);
      else rule.remove();
    }
  });
  root.walkRules(rule => { if (unknown.test(rule.selector)) rule.remove(); });
  root.walkDecls(decl => { if (drops(decl.prop, decl.value)) decl.remove(); });
  return root.toString();
}

await alteredBuild(from, to, prelude, stylesheet);
