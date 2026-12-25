// node scripts/old-browser-gaps.mjs <folder of @mdn/browser-compat-data> writes what each oldest browser lacks.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const oldest = { chrome87: ['chrome', 87], firefox78: ['firefox', 78], safari14: ['safari', 14.1] };
// devices, media and other parts of a browser that no part of the app goes near.
const foreign = /^(AbortPayment|Accelerometer|Ana(lyser|ly)|ANGLE_|Audio|Authenticator|BackgroundFetch|Barcode|BaseAudio|Battery|Biquad|Bluetooth|Canvas(Capture|Filter)|CanMakePayment|CaptureController|Channel(Merger|Splitter)|Chapter|Constant|Contact|Convolver|Credential|Crop|Delay|Delegated|Device|Digital|DocumentPicture|DynamicsCompressor|Encoded|EXT_|EyeDropper|FeaturePolicy|Federated|Fence|Gain|Gamepad|GPU|Gravity|Gyroscope|HID|HTML(Camera|FencedFrame|Geolocation|Media|Microphone|Model|UserMedia|Video)|Identity|Idle(Detector)|IIR|Image(Capture|Decoder|Track)|Ink|Keyboard(Layout|Lock)|KHR_|LanguageDetector|LanguageModel|LinearAcceleration|Magnetometer|Managed|Media|Merchant|MIDI|Navigator(Login|ManagedData|UAData)|NDEF|NetworkInformation|NV_|OES_|Offline|Orientation|Oscillator|OTP|OVR_|Panner|Password|Payment|Periodic|Picture|Presentation|Pressure|Proximity|PublicKey|Push|RelativeOrientation|Remote|Report|Restriction|RTC|ScreenDetail|ScriptProcessor|Sensor|Serial|SharedStorage|SourceBuffer|Speech|Stereo|Summarizer|SVG|TCP|Temporal|TextTrack|Translator|UDP|USB|Video|Wave|WEBGL_|WebGL|WebTransport|WGSL|Worklet|XR)/;
// one name in the data, several units in a stylesheet.
const units = Object.entries({ dynamic: 'dv', large: 'lv', small: 'sv' }).map(([kind, unit]) => ['viewport_percentage_units_' + kind, unit]);
const spelled = new Map([...units, ['container_query_length_units', 'cq']].map(([key, unit]) => [key, ['b', 'h', 'i', 'max', 'min', 'w'].map(end => unit + end)]));

const folder = process.argv[2];
const data = JSON.parse(await readFile(join(folder, 'data.json'), 'utf8'));
const { version } = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'));

const number = version => version === true ? 0 : !version || version === 'preview' ? Infinity : parseFloat(version.replace('≤', ''));
const rows = (node, browser) => [node.__compat.support[browser] ?? []].flat().filter(row => !row.flags && !row.prefix && !row.alternative_name);
// bit n stands for the n-th oldest browser. a thing that none of them ever got is no gap.
function lacking(node) {
  if (!Object.values(oldest).some(([browser]) => rows(node, browser).some(row => number(row.version_added) !== Infinity))) return 0;
  return Object.values(oldest).reduce((bits, [browser, version], at) => bits | !rows(node, browser).some(
    row => number(row.version_added) <= version && !(number(row.version_removed) <= version)) << at, 0);
}

const gaps = {};
function add(kind, owner, bits, name) {
  const row = ((gaps[kind] ??= {})[owner] ??= {});
  if (bits) (row[bits] ??= new Set()).add(name);
  else if (!Object.keys(row).length) delete gaps[kind][owner];
}
const children = node => Object.entries(node).filter(([key, value]) => key !== '__compat' && value.__compat);

function scripts(id, node, member) {
  if (foreign.test(id) || !node.__compat) return;
  const whole = lacking(node);
  add('names', 'globalThis', whole, id);
  for (const [key, child] of children(node)) {
    const [name, ...owners] = member(id, key);
    if (name && name !== id) for (const owner of owners) add('names', owner, lacking(child) & ~whole, name);
  }
}
for (const [id, node] of Object.entries(data.api)) scripts(id, node, (owner, key) =>
  /[^\w$]|_(event|support|parameter|required|context|values?)$|^returns_/.test(key) ? [] : key.endsWith('_static') ? [key.slice(0, -7), owner] : [key, owner + '.prototype']);
// the data does not say which of these are static. a new browser without a limit for the stack keeps none at all, an old one does.
for (const [id, node] of Object.entries(data.javascript.builtins)) scripts(id, node, (owner, key) => /[^a-z0-9]|^stackTraceLimit$/i.test(key) ? [] : [key, owner, owner + '.prototype']);
// its methods stay on every iterator when the name is gone.
for (const [key, node] of children(data.javascript.builtins.Iterator)) if (/^[a-z]+$/i.test(key)) add('names', 'Iterator.prototype', lacking(node), key);

for (const [id, node] of children(data.css.properties)) {
  const whole = lacking(node);
  add('css', 'properties', whole, id);
  for (const [value, child] of children(node)) if (/^[a-z-]+$/.test(value)) add('values', id, lacking(child) & ~whole, value);
}
for (const [id, node] of children(data.css.selectors)) add('css', 'selectors', lacking(node), id);
for (const [id, node] of children(data.css['at-rules'])) add('css', 'rules', lacking(node), id);
for (const [id, node] of children(data.css['at-rules'].media)) if (/^[a-z-]+$/.test(id)) add('css', 'media', lacking(node), id);
for (const [id, node] of children(data.css.types.length)) for (const name of spelled.get(id) ?? [id]) if (/^[a-z]+$/i.test(name)) add('css', 'units', lacking(node), name);
(function functions(types) {
  for (const [id, node] of Object.entries(types)) {
    if (id === '__compat' || id === 'length' || typeof node !== 'object') continue;
    // clip always had its own rect().
    if (node.__compat && /^[a-z-]+$/.test(id) && id !== 'rect') add('css', 'functions', lacking(node), id);
    functions(node);
  }
})(data.css.types);

const text = JSON.stringify({ source: `@mdn/browser-compat-data ${version}`, browsers: Object.keys(oldest), ...gaps },
  (_, value) => value instanceof Set ? [...value].join(' ') : value, 1);
await writeFile(new URL('old-browser-gaps.json', import.meta.url), text + '\n');
