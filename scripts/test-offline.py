"""Run the production offline build in a fresh browser profile on loopback."""
from errno import ENOBUFS
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from os import environ
from subprocess import PIPE, Popen, run, TimeoutExpired
from secrets import token_hex
from hashlib import sha256
from socketserver import TCPServer
import json
import platform
import re
import tarfile
from tempfile import TemporaryDirectory, TemporaryFile
from threading import Event, Thread
from time import monotonic, sleep
from urllib.parse import unquote

import benchmark_program
import pictures

repository = Path(__file__).resolve().parents[1]
root = Path(environ.get('RZWEB_DIST') or repository / 'dist').resolve()
cycles = int(environ.get('RZWEB_TAB_CYCLES', '0'))
if cycles < 0:
    raise ValueError('Expected a nonnegative cycle count')
recovery = environ.get('RZWEB_RECOVERY') == '1'
bench = int(environ.get('RZWEB_BENCH_RUNS', '0'))
latency = int(environ.get('RZWEB_LATENCY_RUNS', '0'))
measured = bench or latency
workbench = environ.get('RZWEB_WORKBENCH') == '1'
# the build as chrome87, firefox78 or safari14 sees it.
old = environ.get('RZWEB_OLD')
kind = environ.get('RZWEB_BROWSER', 'firefox')
# what a place refuses: isolation (the headers), scripts (from memory), secure (https), and the parts that restricted-place.mjs knows.
refused = [part for part in environ.get('RZWEB_WITHOUT', '').split(',') if part]
if refused == ['all']:
    refused = ['isolation', 'scripts', 'secure', 'projects', 'settings', 'clipboard', 'webgl', 'offline', 'windows']
    if kind == 'webkit':
        # it cannot be told that another name is this machine.
        refused.remove('secure')
elif 'secure' in refused and kind == 'webkit':
    raise ValueError('Check a page without https in chromium or firefox')
# the page while the browser translates it, the way chrome does it (fonts) or the others (texts).
translation = environ.get('RZWEB_TRANSLATE')
if bench < 0 or latency < 0 or sum(bool(mode) for mode in (recovery, cycles, bench, latency, workbench)) > 1:
    raise ValueError('Run recovery, lifecycle, workbench and benchmarks separately')
if measured and not environ.get('RZWEB_NATIVE'):
    raise ValueError('Benchmarks require RZWEB_NATIVE to check endpoint bytes')
if workbench and not (environ.get('RZWEB_FIXTURES') and environ.get('RZWEB_CONTAINERS')):
    raise ValueError('Set RZWEB_FIXTURES and RZWEB_CONTAINERS for the workbench suite')
suite = ('test-recovery.mjs' if recovery else 'test-lifecycle.mjs' if cycles
         else 'test-benchmark.mjs' if bench else 'test-latency.mjs' if latency else 'test-workbench.mjs' if workbench else 'test-offline.mjs')
probe = Path(environ.get('RZWEB_SUITE') or Path(__file__).with_name(suite)).read_bytes()
if cycles:
    probe = f'globalThis.lifecycleCycles = {cycles};\n'.encode() + probe
if bench:
    probe = f'globalThis.benchmarkRuns = {bench};\n'.encode() + probe
if latency:
    probe = f'globalThis.latencyRuns = {latency};\n'.encode() + probe
large = int(environ.get('RZWEB_LARGE_MIB', '0'))
if large:
    probe = f'globalThis.largeMiB = {large};\n'.encode() + probe


def readable(suite):
    # a suite runs in the page, where an old browser has no at().
    return re.sub(rb'\.at\(-(\d)\)', rb'.slice(-\1)[0]', suite) if old else suite


probe = readable(f'globalThis.refused = {refused};\n'.encode() + probe)
exchange_token = None
benchmark_memory = []
# memory after a number of tab cycles. it settles in the first ten.
cycle_memory = {}
MEMORY_GROWTH = 1.25
if not cycles and not recovery and not measured and not workbench and environ.get('RZWEB_EXCHANGE') == '1':
    if not environ.get('RZWEB_NATIVE') or not environ.get('RZWEB_WASM_DIR'):
        raise RuntimeError('The exchange test requires RZWEB_NATIVE and RZWEB_WASM_DIR')
    exchange_token = token_hex(32)
    probe = f'globalThis.exchangeToken = "{exchange_token}";\n'.encode() + probe
complete, asked = Event(), Event()
passed = False
# a png of the page for each failed check, below names that begin like this.
shots, taken, session = environ.get('RZWEB_PICTURES'), 0, None
offline = False
# the hosted server beside the page, at the address that the page was built with.
online = environ.get('RZWEB_ONLINE') == '1'
online_port = 8790


def browser_memory(pid):
    # Use the whole disposable profile. JS heap sizes miss WASM and workers.
    try:
        import psutil
        parent = psutil.Process(pid)
        processes = [parent, *parent.children(recursive=True)]
        total = sum(p.memory_full_info().pss for p in processes)
        return f'{total / (1024 * 1024):.1f} MiB PSS across {len(processes)} processes'
    except (ImportError, AttributeError, OSError):
        return 'PSS unavailable'
    except psutil.Error as error:
        return f'PSS unavailable ({type(error).__name__})'


def grows():
    # a leak in every cycle shows between the tenth and the last one.
    if 10 not in cycle_memory or cycles < 20:
        return False
    settled, last = (float(cycle_memory[n].split()[0]) if cycle_memory[n][0].isdigit() else 0 for n in (10, cycles))
    if not settled or last <= settled * MEMORY_GROWTH:
        return False
    print(f'memory grew from {settled} to {last} MiB between cycle 10 and {cycles}', flush=True)
    return True


def show():
    global taken
    if not shots:
        return
    taken += 1
    try:
        pictures.picture(kind, tmp, session, f'{shots}-{taken}.png')
        print(f'picture {Path(shots).name}-{taken}.png', flush=True)
    except Exception as error:
        print(f'no picture: {error!r}', flush=True)


class OnlineServer:
    def __init__(self, folder, page):
        self.config = Path(folder) / 'online.json'
        self.config.write_text(json.dumps(dict(listen=online_port, store=str(Path(folder) / 'online'), origins=[page], limits=dict(disk_reserve_mb=0))))
        self.start()

    def start(self):
        self.process = Popen(['node', repository / 'mcp/dist/host/index.js', '--config', self.config], stdout=PIPE, text=True)
        # it says so when it can be asked.
        if '"started"' not in self.process.stdout.readline():
            raise SystemExit('the online server did not start')

    def stop(self):
        self.process.kill()
        self.process.communicate()


class PeakMemory(Thread):
    """samples the browser once a second. a single reading misses the peak of an analysis."""

    def __init__(self, pid):
        super().__init__(daemon=True)
        self.pid, self.samples, self.ended = pid, [], Event()

    def run(self):
        while not self.ended.wait(1):
            self.samples.append(browser_memory(self.pid))

    def finish(self):
        self.ended.set()
        self.join()
        return max(self.samples, key=lambda text: float(text.split()[0]) if text[0].isdigit() else 0, default='PSS unavailable')


class Server(ThreadingHTTPServer):
    def server_bind(self):
        # the name of the machine is not needed, and macos opens a question about the network when python looks for it.
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(root), **kwargs)

    def log_message(self, *args):
        pass

    def end_headers(self):
        if 'isolation' not in refused:
            self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
            self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        if 'scripts' in refused:
            self.send_header('Content-Security-Policy', "script-src 'self' 'wasm-unsafe-eval' 'nonce-suite'; worker-src 'self'")
        super().end_headers()

    def copyfile(self, source, output):
        while data := source.read(1 << 16):
            rest = memoryview(data)
            while rest:
                try:
                    rest = rest[self.connection.send(rest):]
                except OSError as error:
                    # macos has no buffer for a moment when the browser is slower.
                    if error.errno != ENOBUFS:
                        raise
                    sleep(0.01)

    def do_POST(self):
        # Enable the fixture handoff only for this run of the local test.
        if (not exchange_token or self.path != '/exchange' or
                self.headers.get('X-RzWeb-Test') != exchange_token or
                self.headers.get('Origin') != url.rstrip('/')):
            self.send_error(404)
            return
        length = self.headers.get('Content-Length', '')
        if not length.isdecimal() or not 0 < int(length) < 16 * 1024 * 1024:
            self.send_error(413)
            return
        with TemporaryDirectory() as exchange:
            original = Path(exchange, 'browser.rzwebprj')
            result = Path(exchange, 'sdk.rzwebprj')
            data = self.rfile.read(int(length))
            split = 4 + int.from_bytes(data[:4], 'little')
            if split <= 4 or split >= len(data):
                self.send_error(400)
                return
            Path(exchange, 'tables.json').write_bytes(data[4:split])
            original.write_bytes(data[split:])
            runner = repository / 'mcp/test/exchange.mjs'
            with TemporaryFile() as log:
                process = run(['node', runner, sample, original, result], stdout=log, stderr=log, timeout=90)
                if process.returncode:
                    log.seek(max(0, log.tell() - 2000))
                    print(log.read().decode(errors='replace'), flush=True)
                    self.send_error(500)
                    return
            data = result.read_bytes()
        self.send_response(200)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Content-Type', 'application/octet-stream')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        global offline, passed, sampler
        if self.path.startswith('/log?'):
            message = unquote(self.path[5:])
            print(message, flush=True)
            if cycles and message.startswith(('completed ', 'recovered ', 'PASS ')):
                memory = browser_memory(browser.pid)
                print(memory, flush=True)
                if message.startswith('completed '):
                    cycle_memory[int(message.split()[1])] = memory
            if bench and message.startswith('benchmark memory before '):
                sampler = PeakMemory(browser.pid)
                sampler.start()
            if bench and message.startswith('benchmark memory after '):
                row = {'step': message[23:], 'peak': sampler.finish(), 'afterClose': browser_memory(browser.pid)}
                benchmark_memory.append(row)
                print(row, flush=True)
            if measured and message.startswith('PASS ') and environ.get('RZWEB_BENCH_RESULT'):
                result = json.loads(message[5:])
                result.update(host=platform.platform(), referenceFiles=bench_inputs, memory=benchmark_memory)
                Path(environ['RZWEB_BENCH_RESULT']).write_text(json.dumps(result, indent=2) + '\n')
            if message.startswith('cached '):
                # without a worker that keeps the page its later parts come from here.
                offline = not {'offline', 'secure'}.intersection(refused)
            elif message == 'server online':
                offline = False
            elif message == 'online server gone':
                hosted.stop()
            elif message == 'online server back':
                hosted.start()
            # the page waits for the answer before it leaves the place.
            if message.startswith('not ok') or message.startswith('FAIL') and not taken:
                show()
            if message.startswith(('PASS', 'FAIL')):
                passed = message.startswith('PASS') and not grows()
                complete.set()
            self.send_response(204)
            self.end_headers()
            return
        if measured and self.path.startswith('/benchmark/'):
            name = self.path.rsplit('/', 1)[-1]
            if name == 'inputs':
                data = json.dumps(bench_inputs).encode()
            elif name in bench_inputs:
                data = (sample.parent / ('bench-' + name)).read_bytes()
            else:
                self.send_error(404)
                return
        elif workbench and self.path.startswith('/workbench/'):
            name = self.path.rsplit('/', 1)[-1]
            tests = Path(__file__).parent.parent / 'mcp/test'
            folders = environ['RZWEB_CONTAINERS'], environ['RZWEB_FIXTURES'], tests / 'firmware', tests / 'formats'
            data = next((path.read_bytes() for folder in folders for path in Path(folder).iterdir() if path.is_file() and path.name == name), None)
            if data is None:
                self.send_error(404)
                return
        elif recovery and self.path == '/fixture.worker.js':
            # Test-only wrapper. Fail the metadata write after the revision
            # and head writes, inside a genuine browser IndexedDB transaction.
            # The store tries a refused save twice.
            worker, = (root / 'assets').glob('rizin.worker-*.js')
            data = b'''
let refusals = 0;
self.addEventListener('message', event => {
  if (event.data?.control === 'fixture-quota') {
    event.stopImmediatePropagation();
    refusals = 2;
  }
});
const saveMetadata = IDBObjectStore.prototype.put;
IDBObjectStore.prototype.put = function(...args) {
  if (this.name === 'analysisIndex' && refusals) {
    refusals--;
    throw new DOMException('Fixture quota', 'QuotaExceededError');
  }
  return saveMetadata.apply(this, args);
};
''' + worker.read_bytes()
            self.send_response(200)
            self.send_header('Content-Type', 'application/javascript')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        elif self.path in ('/suite/frame-kit.mjs', '/suite/page-kit.mjs', '/suite/known-builds.mjs'):
            data = readable(Path(__file__).with_name(self.path[7:]).read_bytes())
            self.send_response(200)
            self.send_header('Content-Type', 'application/javascript')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        elif self.path == '/tiny':
            data = sample.read_bytes()
        elif self.path in ('/objects.a', '/high.elf', '/tiny.debug'):
            data = (sample.parent / self.path[1:]).read_bytes()
        elif offline and self.path != '/robots.txt':
            self.send_error(503)
            return
        elif self.path == '/':
            asked.set()
            # Preserve the exact release index for the service worker.
            data = (root / 'index.html').read_bytes()
            if translation:
                script = Path(__file__).with_name('translator.js').read_bytes() + f'translator({json.dumps(translation)});'.encode()
                data = data.replace(b'<head>', b'<head><script nonce="suite">' + script + b'</script>', 1)
            data += b'<script type="module" nonce="suite">' + probe + b'</script>'
        else:
            super().do_GET()
            return
        self.send_response(200)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Content-Type', 'text/html' if self.path == '/' else 'application/octet-stream')
        self.end_headers()
        self.copyfile(BytesIO(data), self.wfile)


if __name__ == '__main__':
    if not (root / 'offline.js').exists():
        raise SystemExit('Run npm run build:offline first')
    # on windows a process of the browser can still hold a file.
    with TemporaryDirectory(ignore_cleanup_errors=True) as tmp, Server(('127.0.0.1', 0), Handler) as server:
        for script, change in (('restricted-place.mjs', ','.join(refused)), ('old-browser.mjs', old)):
            if change:
                built, root = root, Path(tmp) / script
                run(['node', Path(__file__).with_name(script), built, root, change], check=True)
        # the same programs on every system. not every one has a compiler for them.
        with tarfile.open(repository / '.github/samples.tar.xz') as samples:
            samples.extractall(tmp, [item for item in samples if item.name.startswith('page/')], filter='data')
        sample = Path(tmp) / 'page/tiny'
        bench_inputs = {}
        if measured:
            sizes = environ.get('RZWEB_BENCH_SIZES', '1,10,50,100' if bench else '1,10,50').split(',')
            for size in set(sizes + ['1']):
                if size not in ('1', '10', '50', '100'):
                    raise ValueError('Choose benchmark sizes from 1, 10, 50 and 100 MiB')
                binary = sample.parent / ('bench-' + size)
                contents = benchmark_program.build(binary, int(size))
                length = int(size) * 1024 * 1024
                checked = run([environ['RZWEB_NATIVE'], '-N', '-qq', '-n', '-e', 'scr.color=0',
                               '-c', 'pxj 16 @ 0', '-c', 'pxj 16 @ ' + str(length - 16), binary],
                              check=True, capture_output=True, text=True, timeout=120)
                first, last = map(json.loads, checked.stdout.splitlines())
                if first[:4] != [127, 69, 76, 70] or last != list(range(16)):
                    raise RuntimeError('Native fixture endpoint bytes are incorrect')
                with binary.open('rb') as stream:
                    digest = sha256()
                    for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                        digest.update(chunk)
                bench_inputs[size] = dict(first=first, last=last, sha256=digest.hexdigest(), **contents)
        Thread(target=server.serve_forever, daemon=True).start()
        host = 'rzweb.test' if 'secure' in refused else '127.0.0.1'
        url = f'http://{host}:{server.server_port}/'
        hosted = OnlineServer(tmp, url[:-1]) if online else None
        # every browser starts with the window of a small laptop.
        width, height = environ.get('RZWEB_WINDOW', '1280x800').split('x')
        environ.update(MOZ_HEADLESS_WIDTH=width, MOZ_HEADLESS_HEIGHT=height)
        # on windows the window of chromium has 24 px of borders around the page.
        outer = int(width) + 24 * (platform.system() == 'Windows')
        profiles = {
            'firefox': ['firefox', '--headless', '--no-remote', '--profile', tmp],
            'webkit': ['MiniBrowser'],
            'chromium': ['chromium', '--headless', '--no-first-run', f'--window-size={outer},{height}', '--user-data-dir=' + tmp],
            'safari': [*pictures.DRIVER],
        }
        command = profiles[kind]
        if kind == 'webkit':
            # its option for this is newer than many systems.
            environ.update(XDG_DATA_HOME=tmp, XDG_CACHE_HOME=tmp, XDG_CONFIG_HOME=tmp)
            # it ignores --geometry, but not a style for the part of the window that holds the page.
            Path(tmp, 'gtk-3.0').mkdir()
            Path(tmp, 'gtk-3.0/gtk.css').write_text(f'notebook > stack {{ min-width: {width}px; min-height: {height}px }}\n')
        command[0] = environ.get('RZWEB_BROWSER_BIN', command[0])
        settings = {}
        if host == 'rzweb.test':
            if kind == 'firefox':
                settings['network.dns.localDomains'] = host
            elif kind != 'safari':
                # safari takes the name from /etc/hosts.
                command.append(f'--host-resolver-rules=MAP {host} 127.0.0.1')
        if environ.get('RZWEB_SITE_LIMIT'):
            # in kib for all sites. one of them gets a fifth.
            settings['dom.quotaManager.temporaryStorage.fixedLimit'] = int(environ['RZWEB_SITE_LIMIT']) * 1024 * 5
        if environ.get('RZWEB_PRIVATE') == '1':
            # a private window: a site gets less room there, and webkit keeps no files.
            if kind == 'firefox':
                Path(tmp, 'user.js').write_text('user_pref("browser.privatebrowsing.autostart", true);\n')
            else:
                command.append({'webkit': '--private', 'chromium': '--incognito'}[kind])
        if shots and kind in ('chromium', 'firefox'):
            command.append('--remote-debugging-port=0')
            # everything else stays as a person has it.
            settings['remote.prefs.recommended'] = 'false'
        if environ.get('RZWEB_CONTRAST') == '1':
            # the browser replaces the colours of the page. webkit has no such mode here.
            settings['browser.display.document_color_use'] = 2
            if kind == 'chromium':
                command.append('--force-high-contrast')
        if environ.get('RZWEB_TOUCH') == '1':
            # a finger and no mouse. webkit always has a mouse here.
            settings.update({'ui.primaryPointerCapabilities': 1, 'ui.allPointerCapabilities': 1, 'dom.w3c_touch_events.enabled': 1})
            if kind == 'chromium':
                command += ['--touch-events=enabled', '--blink-settings=primaryPointerType=2,availablePointerTypes=2,primaryHoverType=1,availableHoverTypes=1']
        if kind == 'firefox' and settings:
            Path(tmp, 'user.js').write_text(''.join(f'user_pref("{name}", {json.dumps(value)});\n' for name, value in settings.items()))
        if environ.get('RZWEB_ACCESSIBILITY') == '1' and kind == 'chromium':
            # checks can read the role and name that assistive technology gets.
            command += ['--force-renderer-accessibility', '--enable-blink-features=ComputedAccessibilityInfo']
        if exchange_token:
            run(['npm', '--prefix', repository / 'mcp', 'run', 'build'], check=True)
        with Popen(command if kind == 'safari' else [*command, url]) as browser:
            try:
                if kind == 'safari':
                    session = pictures.open_safari(url, int(width), int(height))
                opened = monotonic()
                while not asked.wait(1):
                    # one that does not know an option ends at once.
                    if browser.poll() or monotonic() > opened + 120:
                        raise SystemExit('the browser did not open the page')
                limit = int(environ.get('RZWEB_LIMIT') or 0) or 600 + 45 * cycles + (90 if exchange_token or workbench else 0) + (bench or 2 * latency) * sum(60 + 6 * int(size) for size in bench_inputs) + large
                if not complete.wait(limit):
                    show()
                    raise SystemExit(f'no end after {limit} s')
                if not passed:
                    raise SystemExit('offline smoke failed')
            finally:
                if session:
                    pictures.close_safari(session)
                browser.terminate()
                try:
                    browser.wait(timeout=10)
                except TimeoutExpired:
                    browser.kill()
                if hosted:
                    hosted.stop()
                server.shutdown()
