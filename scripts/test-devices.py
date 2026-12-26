#!/usr/bin/env python3
"""runs the page suites on real phones and in old browsers at browserstack, against a build in the lab (docs/server.md).

needs LAB_URL and LAB_KEY of an open lab, BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY, from the environment
or from ~/.config/browserstack.env and the files in RZWEB_SECRETS. they are never printed.
started again with the same folder it goes on with the parts that have no report yet."""
import base64
import gzip
import json
import re
import signal
from argparse import ArgumentParser, RawDescriptionHelpFormatter
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from hashlib import sha256
from io import BytesIO
from importlib.util import module_from_spec, spec_from_file_location
from os import environ, pathsep
from pathlib import Path
from secrets import token_hex
from subprocess import run
from tarfile import open as open_archive
from threading import Event, Lock
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

root = Path(__file__).resolve().parent.parent
HUB = 'https://hub.browserstack.com/wd/hub'
API = 'https://api.browserstack.com/automate'
AT_ONCE = 5
# seconds without a word from the page, and for one part.
SILENCE, LIMIT = 300, 1800
# a page for each size takes longer.
LIMITS = {'sizes': 6000}
# seconds for one question to the lab, and between two looks at the page.
WAIT, LOOK = 20, 60
OLDEST = 'chrome87,firefox78,safari14'


def desktop(browser, system, version, **more):
    system, release = system.split(' ', 1)
    options = dict(os='OS X' if system == 'mac' else 'Windows', osVersion=release, browserVersion=version, resolution='1920x1080', **more)
    return browser, options, 'desktop'


def mobile(browser, name, release, **more):
    return browser, dict(deviceName=name, osVersion=release, realMobile='true', **more), 'mobile'


def tablet(*args, **more):
    # some show the desktop site and take no other width from the page. upright they have no room for the function list.
    return (*mobile(*args, deviceOrientation='landscape', **more)[:2], 'tablet')


# the smallest list that holds every generation of the engines and every system that people still use.
DEVICES = {
    'safari-14': desktop('safari', 'mac Big Sur', '14.1'),
    'safari-15': desktop('safari', 'mac Monterey', '15.6'),
    'safari-16': desktop('safari', 'mac Ventura', '16.5'),
    'safari-17': desktop('safari', 'mac Sonoma', '17.3'),
    'safari-18': desktop('safari', 'mac Sequoia', '18.4'),
    'safari-26': desktop('safari', 'mac Tahoe', '26.4'),
    'safari-27': desktop('safari', 'mac Golden Gate', '27.0'),
    'firefox-78': desktop('firefox', 'mac El Capitan', '78.0', seleniumVersion='3.141.59'),
    'firefox-115': desktop('firefox', 'windows 7', '115.0'),
    'firefox': desktop('firefox', 'windows 11', 'latest'),
    'chrome-87': desktop('chrome', 'mac Yosemite', '87.0', seleniumVersion='3.141.59'),
    'chrome-109': desktop('chrome', 'windows 7', '109.0'),
    'chrome': desktop('chrome', 'windows 10', 'latest'),
    'edge': desktop('edge', 'windows 11', 'latest'),
    'iphone-14': mobile('safari', 'iPhone 12', '14'),
    'iphone-15': mobile('safari', 'iPhone SE 2022', '15'),
    'iphone-16': mobile('safari', 'iPhone 14', '16'),
    'iphone-17': mobile('safari', 'iPhone 15', '17'),
    'iphone-18': mobile('safari', 'iPhone 16e', '18'),
    'iphone-26': mobile('safari', 'iPhone 17', '26'),
    'iphone-27': mobile('safari', 'iPhone 18 Pro', '27'),
    'ipad-14': tablet('safari', 'iPad Pro 12.9 2021', '14'),
    'ipad-15': tablet('safari', 'iPad 9th', '15'),
    'ipad-18': tablet('safari', 'iPad Air 13 2025', '18'),
    'ipad-27': tablet('safari', 'iPad Mini 2026', '27'),
    'android-10': mobile('chrome', 'Samsung Galaxy S20', '10.0'),
    'android-11': mobile('chrome', 'Motorola Moto G71 5G', '11.0'),
    'android-12': mobile('chrome', 'Google Pixel 6', '12.0'),
    'android-13': mobile('chrome', 'OnePlus 11R', '13.0'),
    'android-14': mobile('chrome', 'Google Pixel 8', '14.0'),
    'android-15': mobile('chrome', 'Google Pixel 9', '15.0'),
    'android-16': mobile('chrome', 'Google Pixel 10', '16.0'),
    'android-17': mobile('chrome', 'Google Pixel 11', '17.0'),
    'samsung-10': mobile('samsung', 'Samsung Galaxy S20', '10.0'),
    'samsung-13': tablet('samsung', 'Samsung Galaxy Tab S9', '13.0'),
    'samsung-17': mobile('samsung', 'Samsung Galaxy S25', '17.0'),
}
# the driver of this browser loses its session on a page with the isolation headers.
PLAIN = ['safari-15']
# this one still empties the storage of its browser when a session has begun. a page that opens at once loses its offline copy.
REST = {'ipad-14': 30}
# these need nothing but the page, the samples and a place for their words.
PARTS = {
    'desktop': ['compat', 'workbench', 'offline', 'panels', 'page', 'code', 'data', 'library', 'console', 'navigation', 'frame', 'home', 'bytes', 'graphs'],
    'mobile': ['phone', 'compat', 'workbench', 'page', 'code', 'library', 'console', 'navigation', 'graphs'],
}
PARTS['tablet'] = PARTS['mobile'][1:]


def load(name):
    spec = spec_from_file_location(name.replace('-', '_'), root / f'scripts/{name}.py')
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


suites = load('run-suites')


class Stopped(Exception):
    pass


stopping = Event()


def rest(seconds):
    if stopping.wait(seconds):
        raise Stopped


def secrets():
    found = {}
    for name in ['~/.config/browserstack.env', *filter(None, environ.get('RZWEB_SECRETS', '').split(pathsep))]:
        file = Path(name).expanduser()
        if file.exists():
            found.update(line.strip().split('=', 1) for line in file.read_text().splitlines() if '=' in line)
    found.update({name: value for name, value in environ.items() if name.startswith(('LAB_', 'BROWSERSTACK_'))})
    missing = [name for name in ('LAB_URL', 'LAB_KEY', 'BROWSERSTACK_USERNAME', 'BROWSERSTACK_ACCESS_KEY') if not found.get(name)]
    if missing:
        raise SystemExit('set ' + ' and '.join(missing) + ', in the environment or in a file named in RZWEB_SECRETS')
    return found


def send(method, url, headers, body=None, limit=300, patience=600):
    """an answer as json. a line that is down is tried again for some minutes."""
    end = monotonic() + patience
    while True:
        try:
            # sent as a file, the limit counts for each block and not for the whole.
            data = None if body is None else BytesIO(body)
            length = {} if body is None else {'Content-Length': str(len(body))}
            with urlopen(Request(url, method=method, data=data, headers={'User-Agent': 'rzweb', **headers, **length}), timeout=limit) as answer:
                return json.loads(answer.read() or 'null')
        except HTTPError as error:
            text = error.read().decode(errors='replace')
            if error.code not in (502, 503, 504) or monotonic() > end:
                raise RuntimeError(f'{error.code}: {text[:300]}') from None
        except (URLError, OSError) as error:
            if monotonic() > end:
                raise RuntimeError(f'no answer: {error}') from None
        rest(10)


class Lab:
    def __init__(self, url, key):
        self.url, self.headers = url.rstrip('/'), {'Authorization': 'Bearer ' + key}
        self.put_here = []

    def ask(self, method, path, body=None, headers={}, **more):
        return send(method, f'{self.url}/{path}', {**self.headers, **headers}, body, **more)

    def put(self, name, data):
        there = self.ask('PUT', 'files/' + quote(name), gzip.compress(data, 6), {'Content-Encoding': 'gzip', 'Content-Type': 'application/octet-stream'})
        if there['sha256'] != sha256(data).hexdigest():
            raise RuntimeError(name + ' arrived damaged')

    def fill(self, files):
        there = self.ask('GET', '')['files']
        for name in set(there) - set(files):
            self.ask('DELETE', 'files/' + quote(name))
        missing = [name for name, data in files.items() if there.get(name) != sha256(data).hexdigest()]
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(lambda name: self.put(name, files[name]), missing))
        return len(missing)

    def clear(self):
        for name in self.ask('GET', '', patience=30)['files']:
            self.ask('DELETE', 'files/' + quote(name), patience=30)


class Hub:
    def __init__(self, user, key):
        self.headers = {'Authorization': 'Basic ' + base64.b64encode(f'{user}:{key}'.encode()).decode(), 'Content-Type': 'application/json; charset=utf-8'}
        self.lock, self.starting = Lock(), 0

    def ask(self, method, path, body=None, base=None, **more):
        return send(method, (base or HUB) + path, self.headers, None if body is None else json.dumps(body).encode(), **more)

    def place(self):
        """waits for a free session. others use the same account."""
        while True:
            with self.lock:
                plan = self.ask('GET', '/plan.json', base=API)
                if plan['parallel_sessions_running'] + self.starting < min(plan['parallel_sessions_max_allowed'], AT_ONCE):
                    self.starting += 1
                    return
            rest(15)

    def session(self, device, part):
        browser, options, _ = DEVICES[device]
        more = dict(options)
        wanted = {'browserName': browser, 'acceptInsecureCerts': device == 'chrome-87',
                  **({'browserVersion': more.pop('browserVersion')} if 'browserVersion' in more else {}),
                  'bstack:options': {'sessionName': f'{device} {part}', 'buildName': 'suites', 'seleniumVersion': '4.20.0', 'idleTimeout': 300, **more}}
        if not wanted['acceptInsecureCerts']:
            del wanted['acceptInsecureCerts']
        while True:
            self.place()
            try:
                # a second request would leave the first session open.
                answer = self.ask('POST', '/session', {'capabilities': {'alwaysMatch': wanted}}, patience=0)
                return Session(self, (answer.get('value') or answer)['sessionId'])
            except RuntimeError as error:
                if 'parallel' not in str(error):
                    raise
            finally:
                with self.lock:
                    self.starting -= 1
            rest(30)


class Session:
    def __init__(self, hub, name):
        self.hub, self.path = hub, '/session/' + name

    def __enter__(self):
        return self

    def __exit__(self, *_):
        try:
            self.hub.ask('DELETE', self.path, limit=60, patience=0)
        except (RuntimeError, Stopped):
            # it ends by itself after idleTimeout.
            pass

    def ask(self, method, path, body=None):
        value = self.hub.ask(method, self.path + path, body, limit=90, patience=0)['value']
        # some drivers answer an error as if all were well.
        if isinstance(value, dict) and 'error' in value and 'message' in value:
            raise RuntimeError(f"{value['error']}: {value['message']}")
        return value

    def finger(self, start, to, ms):
        move = dict(type='pointerMove', origin='viewport')
        steps = [{**move, 'duration': 0, 'x': start[0], 'y': start[1]}, dict(type='pointerDown', button=0), dict(type='pause', duration=ms)]
        if to != start:
            steps += [{**move, 'duration': 400, 'x': to[0], 'y': to[1]}]
        self.ask('POST', '/actions', {'actions': [dict(type='pointer', id='finger', parameters=dict(pointerType='touch'), actions=[*steps, dict(type='pointerUp', button=0)])]})
        self.script("globalThis.fingers = 'free';")

    def script(self, text):
        return self.ask('POST', '/execute/sync', {'script': text, 'args': []})


def readable(text):
    """a suite in words that the oldest browsers understand."""
    text = re.sub(r'\.at\(-(\d)\)', r'.slice(-\1)[0]', text)
    command = [root / 'node_modules/.bin/esbuild', '--loader=js', '--format=esm', '--target=' + OLDEST, '--log-level=error', '--charset=utf8']
    return run(command, input=text, capture_output=True, text=True, check=True).stdout


def build_files(dist):
    if not (dist / 'offline.js').exists():
        raise SystemExit('run npm run build:offline first')
    files = {'site/' + path.relative_to(dist).as_posix(): path.read_bytes() for path in sorted(dist.rglob('*')) if path.is_file()}
    digest = sha256(''.join(f'{name} {sha256(data).hexdigest()}\n' for name, data in files.items()).encode()).hexdigest()[:12]
    # the policy of the page lets no script of a suite in, and the offline worker knows the page by its digest.
    page = files['site/index.html']
    ours = page.replace(b'script-src', b"script-src 'nonce-suite'", 1)
    files['site/index.html'] = ours
    files['site/offline.js'] = files['site/offline.js'].replace(*(sha256(data).hexdigest().encode() for data in (page, ours)))
    return files, digest


def test_files():
    files = {f'test/suite/{name}.mjs': readable((root / f'scripts/{name}.mjs').read_text()).encode() for name in ('frame-kit', 'page-kit', 'known-builds')}
    # a run that is offline still gets this file.
    files['test/robots.txt'] = (root / 'public/robots.txt').read_bytes()
    with open_archive(root / '.github/samples.tar.xz') as samples:
        for item in samples:
            folder, _, name = item.name.partition('/')
            if item.isfile():
                files['test/' + (name if folder == 'page' else 'workbench/' + name)] = samples.extractfile(item).read()
    for folder in ('firmware', 'formats'):
        files.update({'test/workbench/' + path.name: path.read_bytes() for path in (root / 'mcp/test' / folder).iterdir() if path.is_file()})
    return files


# errors that the browser only tells its console. a second start is a page that was thrown out of memory, or a suite that reloads.
LISTEN = """globalThis.refused = []; globalThis.site = '';
// what only a check calls. the page does without it.
HTMLFormElement.prototype.requestSubmit ??= function () { if (this.reportValidity()) this.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); };
Element.prototype.checkVisibility ??= function ({ checkOpacity } = {}) {
  if (!this.getClientRects().length) return false;
  for (let node = this; checkOpacity && node; node = node.parentElement) if (getComputedStyle(node).opacity === '0') return false;
  return true;
};
// a drop that a script makes has no type for its files in firefox 78, one of a person has it.
{
  const { get } = Object.getOwnPropertyDescriptor(DataTransfer.prototype, 'types');
  Object.defineProperty(DataTransfer.prototype, 'types', { configurable: true, get() {
    const types = get.call(this);
    return this.files.length && !Array.from(types).includes('Files') ? [...types, 'Files'] : types;
  } });
}
{
  const tell = text => fetch('/log?' + encodeURIComponent(text.slice(0, 600))).catch(() => {});
  const { error } = console;
  console.error = (...words) => { error.apply(console, words); tell('console: ' + words.join(' ')); };
  addEventListener('error', event => event.message && tell('error: ' + event.message));
  tell('started ' + JSON.stringify({ agent: navigator.userAgent, isolated: Boolean(globalThis.crossOriginIsolated), width: innerWidth, height: innerHeight, memory: navigator.deviceMemory }));
}
"""


# all suites but one were written for a large window. a phone shows them the page as it does for `desktop site`.
WIDE = "document.querySelector('meta[name=viewport]').content = 'width=1280';\n"
# suites that touch the page with the finger of the runner, see finger() there.
TOUCHED = ['phone']


def enclosed(text):
    """a module without an await outside of a function, which they do not know. imports stay outside, and an error still reaches the page."""
    imports = re.compile(r'^import\s[^;]*;', re.M)
    return '\n'.join(imports.findall(text)) + '\n(async () => {\n' + imports.sub('', text) + '\n})().catch(error => setTimeout(() => { throw error; }));\n'


def script(part, kind):
    """the module for a part, and the names of its checks."""
    name, _, share = part.partition(':')
    start = LISTEN if kind == 'desktop' else LISTEN + ("globalThis.fingers = 'free';\n" if name in TOUCHED else WIDE)
    if name in suites.SWITCHES:
        return readable(start) + readable(enclosed((root / f'scripts/test-{name}.mjs').read_text())), []
    names, text = suites.checks(name, *map(int, (share or '1/1').split('/')))
    # its imports stay the first statements.
    return readable(start) + readable(enclosed(text)), names


def parts(names):
    for name in names:
        count = 1 if ':' in name else suites.PARTS.get(name, 1)
        yield from [name] if count == 1 else [f'{name}:{k}/{count}' for k in range(1, count + 1)]


def verdict(lines, names, result):
    """what a report says, and why it is no pass. nothing passes without a report that says so."""
    passed = sum(line.startswith('ok ') for line in lines)
    out = [line for line in lines if line.startswith('left out')]
    bad = [line for line in lines if line.startswith(('not ok', 'FAIL'))]
    if not result:
        return 'no report', passed, out + bad
    if not result.startswith('PASS') or any(line.startswith('not ok') for line in bad):
        return 'failed', passed, out + bad
    if passed + len(out) < len(names):
        return 'failed', passed, out + [f'only {passed} of {len(names)} checks ran']
    return 'passed', passed, out


TOO_OLD = 'This browser is too old for RzWeb'
SEEN = "return JSON.stringify({ agent: navigator.userAgent, title: document.title, text: (document.body ? document.body.innerText : '').slice(0, 400) });"


class Runner:
    def __init__(self, lab, hub, out, build):
        self.lab, self.hub, self.out, self.build = lab, hub, out, build
        self.lock = Lock()

    def follow(self, name, session, lines, browser, limit):
        """collects the lines of a run until it says how it ended. the reason when it does not."""
        start = said = looked = monotonic()
        while True:
            report = self.lab.ask('GET', f'report/{name}?after={len(lines)}&wait={WAIT}')
            for line in report['lines']:
                lines.append(line['text'])
                said = monotonic()
                if line['text'].startswith('finger {'):
                    session.finger(**{'start' if key == 'from' else key: value for key, value in json.loads(line['text'][7:]).items()})
            if report['result']:
                return report['result'], ''
            if stopping.is_set():
                raise Stopped
            now = monotonic()
            if now - looked > LOOK or not browser:
                looked, before = now, browser.get('title')
                try:
                    # this also keeps the session and the screen on.
                    browser.update(json.loads(session.script(SEEN)))
                    if not lines and before == browser['title'] == 'lab':
                        # safari 16.4 loses the way from the first page of the lab to the app every second time.
                        session.script("location.replace('/');")
                except RuntimeError as error:
                    # a page that works for long answers late. a session that is gone says so.
                    if re.match(r'4\d\d|5\d\d', str(error)) and re.search('invalid session|not started|terminated|does not exist|ended|no such window', str(error)):
                        return None, 'the browser ended: ' + str(error)[:200]
            if not lines and browser.get('text', '').startswith(TOO_OLD):
                return None, browser['text']
            if not lines and now - start > 180:
                return None, 'the page did not start'
            if now - said > SILENCE:
                return None, f'silent for {SILENCE} s'
            if now - start > limit:
                return None, f'no end after {limit} s'

    def part(self, device, part):
        file = self.out / re.sub(r'\W', '-', f'{device}-{part}')
        # another start of this program may still have a page open.
        name = f'{file.name}-{token_hex(3)}'
        text, names = script(part, DEVICES[device][2])
        lines, browser, result, reason = [], {}, None, ''
        start = monotonic()
        try:
            with self.hub.session(device, part) as session:
                start = monotonic()
                try:
                    if DEVICES[device][2] == 'desktop':
                        # the edge of the window counts too, and the inspector needs 1280 px of page.
                        session.ask('POST', '/window/rect', {'x': 0, 'y': 0, 'width': 1330, 'height': 960})
                    rest(REST.get(device, 0))
                    session.ask('POST', '/url', {'url': self.lab.ask('PUT', f"run/{name}{'?plain' if device in PLAIN else ''}", text.encode())['open']})
                    result, reason = self.follow(name, session, lines, browser, LIMITS.get(part, LIMIT))
                finally:
                    if not stopping.is_set():
                        try:
                            file.with_suffix('.png').write_bytes(base64.b64decode(session.ask('GET', '/screenshot')))
                        except RuntimeError as error:
                            lines.append('no picture: ' + str(error)[:200])
                        try:
                            self.lab.ask('DELETE', 'run/' + name, patience=60)
                        except RuntimeError:
                            pass
        except RuntimeError as error:
            reason = str(error)[:300]
        state, passed, notes = verdict(lines, names, result)
        if state == 'no report':
            # a page that does not run there and says so has done what it can.
            state = 'too old' if reason.startswith(TOO_OLD) else state
            notes.append(reason)
        starts = [json.loads(line[8:]) for line in lines if line.startswith('started {')]
        file.with_suffix('.log').write_text('\n'.join(lines + [json.dumps(browser)]) + '\n')
        row = dict(device=device, part=part, state=state, checks=passed, seconds=round(monotonic() - start), notes=[note[:400] for note in notes],
                   errors=[line[:300] for line in lines if line.startswith(('console: ', 'error: '))][:5], starts=len(starts),
                   agent=(starts or [browser])[0].get('agent', ''), isolated=starts[0]['isolated'] if starts else None,
                   build=self.build, date=str(date.today()))
        if state == 'no report' and browser:
            row['seen'] = browser.get('text')
        with self.lock:
            with (self.out / 'results.jsonl').open('a') as file:
                file.write(json.dumps(row) + '\n')
        print(f"{state:9} {device} {part}  {passed} checks, {row['seconds']} s", *row['notes'], sep='\n    ', flush=True)
        return row


def latest(file, build=None):
    """the last row for each device and part."""
    rows = [json.loads(line) for line in file.read_text().splitlines()] if file.exists() else []
    return {(row['device'], row['part']): row for row in rows if not build or row['build'] == build}


def table(rows):
    """a line for each device, from its last reports."""
    lines = ['| device | system | browser | build | date | passed | not passed |', '| --- | --- | --- | --- | --- | --- | --- |']
    for name, (browser, options, _) in DEVICES.items():
        mine = [row for (device, _), row in rows.items() if device == name]
        if not mine:
            continue
        system = options.get('os', 'ios' if browser == 'safari' else 'android').replace('OS X', 'macos').lower() + ' ' + options['osVersion'].lower()
        # safari on a phone has the version of its system, and `latest` is only known to the browser.
        version = re.search({'safari': r'Version/([\d.]+)', 'samsung': r'SamsungBrowser/([\d.]+)', 'edge': r'Edg/(\d+)', 'firefox': r'Firefox/([\d.]+)'}.get(browser, r'Chrome/(\d+)'),
                            ' '.join(row['agent'] for row in mine))
        shared = ', not isolated' if any(row.get('isolated') is False for row in mine) else ''
        good = [row['part'] for row in mine if row['state'] == 'passed']
        bad = [f"{row['part']}: {row['state']}, {(row['notes'] or [''])[-1]}".replace('|', '\\|').replace('\n', ' ')[:300] for row in mine if row['state'] != 'passed']
        lines.append(f"| {options.get('deviceName', 'computer')} | {system} | {browser} {version[1] if version else ''}{shared} | {', '.join(sorted({row['build'] for row in mine}))} | "
                     f"{max(row['date'] for row in mine)} | {len(good)} of {len(mine)}: {', '.join(good)} | {'<br>'.join(bad)} |")
    return '\n'.join(lines) + '\n'


def main():
    parser = ArgumentParser(description=__doc__, formatter_class=RawDescriptionHelpFormatter)
    parser.add_argument('devices', nargs='*', help='names like safari-14, or beginnings like iphone. all of them without a name')
    parser.add_argument('--parts', help='suites with commas, like compat,page:2/3. otherwise those that fit the device')
    parser.add_argument('--dist', type=Path, default=root / 'dist')
    parser.add_argument('--out', type=Path, default=Path('device-logs'), help='reports, pictures and results.jsonl')
    parser.add_argument('--keep', action='store_true', help='leaves the build in the lab for the next start')
    parser.add_argument('--table', action='store_true', help='runs nothing, prints the last reports in --out as a table')
    options = parser.parse_args()
    if options.table:
        print(table(latest(options.out / 'results.jsonl')), end='')
        return
    chosen = [name for name in DEVICES if not options.devices or any(name.startswith(start) for start in options.devices)]
    unknown = [start for start in options.devices if not any(name.startswith(start) for name in DEVICES)]
    if unknown:
        raise SystemExit(f"no device {' '.join(unknown)}, there are {' '.join(DEVICES)}")
    known = secrets()
    options.out.mkdir(parents=True, exist_ok=True)
    files, build = build_files(options.dist)
    lab, hub = Lab(known['LAB_URL'], known['LAB_KEY']), Hub(known['BROWSERSTACK_USERNAME'], known['BROWSERSTACK_ACCESS_KEY'])
    runner = Runner(lab, hub, options.out, build)
    done = latest(options.out / 'results.jsonl', build)
    # one part on every device first, then the next one.
    wanted = [[(device, part) for part in parts(options.parts.split(',') if options.parts else PARTS[DEVICES[device][2]])
               if DEVICES[device][2] == 'mobile' or part not in TOUCHED] for device in chosen]
    wanted = [jobs[k] for k in range(max(map(len, wanted))) for jobs in wanted if k < len(jobs)]

    def stop(*_):
        stopping.set()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        sent = lab.fill(files | test_files())
        print(f'build {build}, {sent} files sent, {len(wanted)} parts on {len(chosen)} devices', flush=True)
        # a session that was lost gets a second chance.
        for _ in range(2):
            left = [job for job in wanted if done.get(job, {}).get('state', 'no report') == 'no report']
            with ThreadPoolExecutor(AT_ONCE) as pool:
                for future in [pool.submit(attempt, runner, *job) for job in left]:
                    future.result()
            done = latest(options.out / 'results.jsonl', build)
    except Stopped:
        pass
    finally:
        if not options.keep:
            stopping.clear()
            lab.clear()
    done = latest(options.out / 'results.jsonl', build)
    missing = [f'{device} {part}' for device, part in wanted if done.get((device, part), {}).get('state', 'no report') == 'no report']
    if missing:
        print('no report from:', *missing, sep='\n    ')
    failed = [job for job in wanted if done.get(job, {}).get('state') == 'failed']
    old = [job for job in wanted if done.get(job, {}).get('state') == 'too old']
    print(f'{len(wanted) - len(missing) - len(failed) - len(old)} passed, {len(failed)} failed, {len(old)} in a browser that is too old, {len(missing)} without a report', flush=True)
    raise SystemExit(bool(missing or failed))


def attempt(runner, *job):
    if stopping.is_set():
        return
    try:
        runner.part(*job)
    except Stopped:
        pass


if __name__ == '__main__':
    main()
