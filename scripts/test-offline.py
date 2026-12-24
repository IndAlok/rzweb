"""Run the production offline build in a fresh browser profile on loopback."""
from datetime import date
from errno import ENOBUFS
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from zipfile import ZipFile
from pathlib import Path
from os import environ
from subprocess import PIPE, Popen, run, TimeoutExpired
from secrets import token_hex
from hashlib import sha256
from socketserver import TCPServer
import json
import platform
import re
from sys import exc_info
import tarfile
from tempfile import TemporaryDirectory, TemporaryFile
from threading import Event, Thread
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.parse import unquote, urlsplit
from urllib.request import Request, urlopen

import benchmark_program
from measure import build_of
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
old = environ.get('RZWEB_OLD')
kind = environ.get('RZWEB_BROWSER', 'firefox')
# RZWEB_DEV: sources from the dev server, engine from the build.
dev = environ.get('RZWEB_DEV') == '1'
# RZWEB_SITE: a published site, proxied here so the suite can be added.
site = environ.get('RZWEB_SITE', '')
# refusable: isolation (headers), types (wasm and json), policy (the guide's csp),
# scripts (from memory), secure (https) and the parts in restricted-place.mjs.
refused = [part for part in environ.get('RZWEB_WITHOUT', '').split(',') if part]
if refused == ['all']:
    refused = ['isolation', 'types', 'policy', 'scripts', 'secure', 'projects', 'settings', 'clipboard', 'webgl', 'offline', 'windows']
    if kind == 'webkit':
        # the browser cannot be told that another name is this machine.
        refused.remove('secure')
elif 'secure' in refused and kind == 'webkit':
    raise ValueError('Check a page without https in chromium or firefox')
# simulates translation as chrome does it (fonts) or the others (texts).
translation = environ.get('RZWEB_TRANSLATE')
if bench < 0 or latency < 0 or sum(bool(mode) for mode in (recovery, cycles, bench, latency, workbench)) > 1:
    raise ValueError('Run recovery, lifecycle, workbench and benchmarks separately')
if measured and not (environ.get('RZWEB_NATIVE') or environ.get('RZWEB_BENCH_PROGRAMS')):
    raise ValueError('Benchmarks require RZWEB_NATIVE to check endpoint bytes, or the programs of an earlier one in RZWEB_BENCH_PROGRAMS')
if workbench and not (environ.get('RZWEB_FIXTURES') and environ.get('RZWEB_CONTAINERS')):
    raise ValueError('Set RZWEB_FIXTURES and RZWEB_CONTAINERS for the workbench suite')
suite = ('test-recovery.mjs' if recovery else 'test-lifecycle.mjs' if cycles
         else 'test-benchmark.mjs' if bench else 'test-latency.mjs' if latency else 'test-dev.mjs' if dev or site else 'test-workbench.mjs' if workbench else 'test-offline.mjs')
probe = Path(environ.get('RZWEB_SUITE') or Path(__file__).with_name(suite)).read_bytes()
if cycles:
    probe = f'globalThis.keepsWorkers = {int(environ.get("RZWEB_KEEP_WORKERS") == "1")};\n'.encode() + probe
    probe = f'globalThis.lifecycleCycles = {cycles};\n'.encode() + probe
if bench:
    probe = f'globalThis.benchmarkRuns = {bench};\n'.encode() + probe
    if not (root / 'offline.js').exists():
        worker, = (root / 'assets').glob('rizin.worker-*.js')
        probe = f'globalThis.publishedWorker = "/assets/{worker.name}";\n'.encode() + probe
    probe = b"if (self !== top) throw 'not in a frame';\n" + probe
if latency:
    probe = f'globalThis.latencyRuns = {latency};\n'.encode() + probe
large = int(environ.get('RZWEB_LARGE_MIB', '0'))
if large:
    probe = f'globalThis.largeMiB = {large};\n'.encode() + probe


def readable(suite):
    # old browsers lack at(), which the suite itself uses.
    if not old:
        return suite
    suite = re.sub(rb'\b(requestSubmit|checkVisibility|CompressionStream|createImageBitmap|pipeThrough|(?<=indexedDB\.)databases)\(', rb'check_\1(', suite)
    return re.sub(rb'\.at\(-(\d)\)', rb'.slice(-\1)[0]', suite)


probe = readable(f'globalThis.refused = {refused}; globalThis.site = {json.dumps(site)}; globalThis.old = {json.dumps(old or '')};\n'.encode() + probe)
exchange_token = None
benchmark_memory = []
served = 0
# settles within the first ten cycles.
cycle_memory = {}
MEMORY_GROWTH = 1.25
if not cycles and not recovery and not measured and not workbench and environ.get('RZWEB_EXCHANGE') == '1':
    if not environ.get('RZWEB_NATIVE') or not environ.get('RZWEB_WASM_DIR'):
        raise RuntimeError('The exchange test requires RZWEB_NATIVE and RZWEB_WASM_DIR')
    exchange_token = token_hex(32)
    probe = f'globalThis.exchangeToken = "{exchange_token}";\n'.encode() + probe
complete, asked, heard = Event(), Event(), Event()
waiting = []
passed = False
# RZWEB_PICTURES: a png per failed check, with this name prefix.
shots, taken, session = environ.get('RZWEB_PICTURES'), 0, None
# the content policy the guide gives hosts: one line for pages, one for the engine.
page_policy, engine_policy = re.findall(r'^ +Content-Security-Policy: (.+)$', (repository / 'docs/guide.md').read_text(), re.M)
site_headers = re.findall(r'^  ([\w-]+): (.+)$', (repository / 'public/_headers').read_text(), re.M)
broken_rules = set()
def measured_build():
    commit = None if environ.get('RZWEB_DIST') else run(
        ['git', 'describe', '--always', '--abbrev=40', '--exclude=*', '--dirty'], cwd=repository, stdout=PIPE, text=True).stdout.strip() or None
    return {'day': date.today().isoformat(), 'build': build_of(root, commit)}


late, arrives = None, Event()
offline = False
unsigned = None
# the hosted server, at the address the page was built with.
online = environ.get('RZWEB_ONLINE') == '1'
online_port = 8790
link = environ.get('RZWEB_LINK') == '1'
link_port = 8791


def browser_memory(pid):
    # memory of all the profile's processes: the js heap leaves out wasm and workers.
    if kind == 'safari':
        return 'PSS unavailable'
    try:
        import psutil
        parent = psutil.Process(pid)
        processes = [parent, *parent.children(recursive=True)]
        rows = [p.memory_full_info() for p in processes]
        # only linux splits shared memory between processes.
        measure = 'pss' if hasattr(rows[0], 'pss') else 'uss'
        total = sum(getattr(row, measure) for row in rows)
        return f'{total / (1024 * 1024):.1f} MiB {measure.upper()} across {len(processes)} processes'
    except (ImportError, AttributeError, OSError):
        return 'PSS unavailable'
    except psutil.Error as error:
        return f'PSS unavailable ({type(error).__name__})'


def grows():
    # a leak per cycle shows between the tenth and the last.
    if 10 not in cycle_memory or cycles < 20:
        return False
    settled, last = (float(cycle_memory[n].split()[0]) if cycle_memory[n][0].isdigit() else 0 for n in (10, cycles))
    if not settled or last <= settled * MEMORY_GROWTH:
        return False
    print(f'memory grew from {settled} to {last} MiB between cycle 10 and {cycles}', flush=True)
    return True


def show(name=None):
    global taken
    if not shots:
        return
    if name:
        file = Path(shots, name + '.png')
        file.parent.mkdir(exist_ok=True)
    else:
        taken += 1
        file = Path(f'{shots}-{taken}.png')
    try:
        pictures.picture(kind, tmp, session, file)
        if not name:
            print(f'picture {file.name}', flush=True)
        return True
    except Exception as error:
        print(f'no picture: {error!r}', flush=True)


class OnlineServer:
    def __init__(self, folder, page):
        self.config = Path(folder) / 'online.json'
        self.config.write_text(json.dumps(dict(listen=online_port, store=str(Path(folder) / 'online'), origins=[page], limits=dict(disk_reserve_mb=0))))
        self.start()

    def start(self):
        self.process = Popen(['node', repository / 'mcp/dist/host/index.js', '--config', self.config], stdout=PIPE, text=True)
        if '"started"' not in self.process.stdout.readline():
            raise SystemExit('the online server did not start')

    def stop(self):
        self.process.kill()
        self.process.communicate()


def link_clients(page):
    process = Popen(['node', repository / 'mcp/test/page-client.mjs', str(link_port), page], stdout=PIPE, text=True)
    if process.stdout.readline() != 'ready\n':
        raise SystemExit('the ai clients did not start')
    return process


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
    # windows refuses a connection once five wait.
    request_queue_size = 128

    def server_bind(self):
        # skips the hostname lookup, which makes macos ask about the network.
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address

    def handle_error(self, request, client_address):
        # a closing browser drops its connections.
        if not isinstance(exc_info()[1], ConnectionError):
            super().handle_error(request, client_address)


def from_source(path, accept='text/html'):
    try:
        # some hosts refuse python's default user agent.
        with urlopen(Request(source + path, headers={'Accept': accept, 'User-Agent': 'Mozilla/5.0'})) as answer:
            return answer.status, answer.read(), answer.headers['Content-Type']
    except HTTPError as error:
        return error.code, error.read(), 'text/plain'


class Handler(SimpleHTTPRequestHandler):
    # windows runs out of sockets when every file takes a new one.
    protocol_version = 'HTTP/1.1'
    # otherwise a kept connection waits for the headers to be acknowledged.
    disable_nagle_algorithm = True

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(root), **kwargs)

    def translate_path(self, path):
        return super().translate_path('/' + path[len(base):] if path.startswith(base) else '/outside')

    def log_message(self, *args):
        pass

    def end_headers(self):
        # the browser cache would hide a worker skipping the offline copy, and would not wait for a held page.
        if '/assets/tools.worker-' in self.path or '/assets/AnalysisPage-' in self.path or '/runtime/' in self.path:
            self.send_header('Cache-Control', 'no-store')
        if 'isolation' not in refused:
            for name, value in site_headers:
                self.send_header(name, value)
        if 'policy' in refused or 'scripts' in refused:
            policy = engine_policy if re.search(r'/assets/rizin\.worker-|/fixture\.worker', self.path) else page_policy
            if 'scripts' in refused:
                policy = re.sub('(script|worker|child)-src [^;]+', lambda rule: re.sub(" (blob:|data:|'unsafe-eval'|'sha256-[^']+')", '', rule[0]), policy) if 'policy' in refused else (
                    "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'")
            self.send_header('Content-Security-Policy', policy.replace('script-src', "script-src 'nonce-suite'") + '; report-uri /policy')
        super().end_headers()

    def copyfile(self, source, output):
        global served
        while data := source.read(1 << 16):
            served += len(data) * (not self.path.startswith(('/benchmark/', '/suite/')))
            rest = memoryview(data)
            while rest:
                try:
                    rest = rest[self.connection.send(rest):]
                except OSError as error:
                    # macos runs out of buffer for a moment when the browser is slow.
                    if error.errno != ENOBUFS:
                        raise
                    sleep(0.01)

    def guess_type(self, path):
        plain = 'types' in refused and str(path).endswith(('.wasm', '.json'))
        return 'application/octet-stream' if plain else super().guess_type(path)

    def do_POST(self):
        if self.path == '/policy':
            report = json.loads(self.rfile.read(int(self.headers['Content-Length'])))['csp-report']
            rule = f"{report.get('effective-directive') or report.get('violated-directive')} {report.get('blocked-uri')}"
            # where scripts from memory are refused the app tries them first.
            if rule not in broken_rules and not ('scripts' in refused and rule.startswith(('script-src', 'worker-src'))):
                broken_rules.add(rule)
                print('the content policy refused', rule, report.get('source-file', ''), flush=True)
            self.send_response(204)
            self.end_headers()
            return
        if (not exchange_token or self.path != '/exchange' or
                self.headers.get('X-RzWeb-Test') != exchange_token or
                self.headers.get('Origin') != url[:-len(base)]):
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
                    # the reason is at the end, after the throwing engine line.
                    log.seek(0)
                    print(log.read()[-6000:].decode(errors='replace'), flush=True)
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
        waiting.append(self.path)
        try:
            self.answer()
        finally:
            waiting.remove(self.path)

    def answer(self):
        global offline, unsigned, passed, sampler, late
        if self.path.startswith('/log?'):
            message = unquote(self.path[5:])
            heard.set()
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
            if (measured or cycles) and message.startswith('PASS ') and environ.get('RZWEB_BENCH_RESULT'):
                result = json.loads(message[5:])
                result.update(measured_build(), host=platform.platform(), **(dict(cycleMemory=cycle_memory) if cycles else dict(referenceFiles=bench_inputs, memory=benchmark_memory)))
                Path(environ['RZWEB_BENCH_RESULT']).write_text(json.dumps(result, indent=2) + '\n')
            if message.startswith('cached '):
                # without a caching worker later parts come from here.
                offline = not {'offline', 'secure'}.intersection(refused)
            elif message == 'server online':
                offline, unsigned = False, None
            elif message in ('signatures gone', 'signatures missing'):
                unsigned, late = message, None
            elif message.startswith('hold '):
                late = message[5:]
                arrives.clear()
            elif message.startswith('view ') and shots and not show(message[5:]):
                return self.send_error(500)
            elif message == 'let go':
                arrives.set()
            elif message == 'online server gone':
                hosted.stop()
            elif message == 'online server back':
                hosted.start()
            if message.startswith('not ok') or message.startswith('FAIL') and not taken:
                show()
            if message.startswith(('PASS', 'FAIL')):
                passed = message.startswith('PASS') and not grows() and not broken_rules
                complete.set()
            self.send_response(204)
            self.end_headers()
            return
        if self.path == '/reload':
            self.send_response(204)
            self.end_headers()
            pictures.reload(kind, tmp)
            return
        held = late and (f'/assets/{late}-' in self.path or '/runtime/data/' in self.path and (late == 'signatures'
            or late == 'large signatures' and (root / self.path.removeprefix(base)).stat().st_size > 1e6))
        if held:
            arrives.wait(60)
        if measured and self.path.startswith('/benchmark/'):
            name = self.path.rsplit('/', 1)[-1]
            if name == 'inputs':
                data = json.dumps(bench_inputs).encode()
            elif name == 'served':
                data = str(served).encode()
            elif name in bench_inputs:
                data = (programs / ('bench-' + name)).read_bytes()
            else:
                self.send_error(404)
                return
        elif workbench and self.path.startswith('/workbench/'):
            name = self.path.rsplit('/', 1)[-1]
            tests = Path(__file__).parent.parent / 'mcp/test'
            folders = environ['RZWEB_CONTAINERS'], environ['RZWEB_FIXTURES'], tests / 'firmware', tests / 'formats', tests / 'debug'
            if '/commands/' in self.path:
                folders = tests / 'commands', tests / 'programs', *folders
            data = next((path.read_bytes() for folder in folders for path in Path(folder).iterdir() if path.is_file() and path.name == name), None)
            kit = next((root / 'runtime').glob('*/plugin-kit.zip'), None)
            if name == 'hello.so' and kit:
                with ZipFile(kit) as files:
                    data = files.read(next(path for path in files.namelist() if path.split('/')[-1] == name))
            if data is None:
                self.send_error(404)
                return
        elif recovery and self.path == '/fixture.worker.js':
            # the metadata write fails after revision and head, in a real browser transaction.
            # the store tries a refused save twice.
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
        elif self.path.partition('?')[0] in ('/suite/frame-kit.mjs', '/suite/page-kit.mjs', '/suite/full-disk.js', '/suite/known-builds.mjs', '/suite/hostile-elf.mjs', '/suite/many-lines.mjs', '/suite/press-kit.mjs', '/suite/command-kit.mjs', '/suite/go-program.mjs'):
            data = readable(Path(__file__).with_name(self.path.partition('?')[0][7:]).read_bytes())
            self.send_response(200)
            self.send_header('Content-Type', 'application/javascript')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        elif self.path == '/suite/commands.json':
            tests = Path(__file__).parent.parent / 'mcp/test'
            data = json.dumps({'rows': json.loads((tests / 'commands.json').read_text()), 'files': sorted([*(path.name for path in (tests / 'commands').iterdir()), 'hello.so'])}).encode()
        elif self.path == '/suite/plugins.json':
            manifest, = (root / 'runtime').glob('*/manifest.json')
            data = json.dumps([plugin['name'] for plugin in json.loads(manifest.read_text()).get('plugins', [])]).encode()
        elif self.path == '/tiny':
            data = sample.read_bytes()
        elif self.path in ('/objects.a', '/high.elf', '/tiny.debug'):
            data = (sample.parent / self.path[1:]).read_bytes()
        elif (unsigned if self.path.startswith(base + 'runtime/data/') else offline) and not held and self.path != '/robots.txt':
            if unsigned == 'signatures missing':
                self.send_error(404)
            elif unsigned:
                self.close_connection = True
            else:
                self.send_error(503)
            return
        # hosts answer a reload of the open project with the same page.
        elif self.path in (base, base + 'analyze'):
            asked.set()
            # the service worker needs the release's index unchanged.
            data = from_source(base)[1] if source else (root / 'index.html').read_bytes()
            if translation:
                script = Path(__file__).with_name('translator.js').read_bytes() + f'translator({json.dumps(translation)});'.encode()
                data = data.replace(b'<head>', b'<head><script nonce="suite">' + script + b'</script>', 1)
            data = data.replace(b'script-src', b"script-src 'nonce-suite'", 1)
            data += b'<script type="module" nonce="suite">' + probe + b'</script>'
        elif source and not (dev and self.path.startswith('/runtime/')):
            code, data, content = from_source(self.path, self.headers.get('Accept', '*/*'))
            self.send_response(code)
            self.send_header('Content-Type', content)
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        else:
            super().do_GET()
            return
        self.send_response(200)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Content-Type', 'text/html' if self.path in (base, base + 'analyze') else 'application/octet-stream')
        self.end_headers()
        self.copyfile(BytesIO(data), self.wfile)


if __name__ == '__main__':
    if not site and not bench and not (root / 'offline.js').exists():
        raise SystemExit('Run npm run build:offline first')
    # on windows a browser process can still hold a file.
    with TemporaryDirectory(ignore_cleanup_errors=True) as tmp, Server(('127.0.0.1', 0), Handler) as server:
        for script, change in (('restricted-place.mjs', ','.join(refused)), ('old-browser.mjs', old)):
            if change:
                built, root = root, Path(tmp) / script
                run(['node', Path(__file__).with_name(script), built, root, change], check=True)
        source = f'{urlsplit(site).scheme}://{urlsplit(site).netloc}' if site else ''
        base = urlsplit(site).path.rstrip('/') + '/' if site else re.search(r'src="([^"]*)(?:register-offline|coi-serviceworker\.min)\.js"', (root / 'index.html').read_text())[1]
        if dev:
            engine, = (found.parent for found in (root / 'runtime').glob('*/manifest.json'))
            sources = Popen(['node', Path(__file__).with_name('dev-server.mjs'), Path(tmp) / 'vite', f'/runtime/{engine.name}',
                             sha256((engine / 'manifest.json').read_bytes()).hexdigest()],
                            cwd=repository, stdout=PIPE, text=True)
            source = f'http://127.0.0.1:{int(sources.stdout.readline())}'
        with tarfile.open(repository / '.github/samples.tar.xz') as samples:
            samples.extractall(tmp, [item for item in samples if item.name.startswith('page/')], filter='data')
        sample = Path(tmp) / 'page/tiny'
        bench_inputs = {}
        programs = Path(environ.get('RZWEB_BENCH_PROGRAMS') or sample.parent)
        if measured:
            sizes = environ.get('RZWEB_BENCH_SIZES', '1,10,50,100' if bench else '1,10,50').split(',')
            if not {'1', '10', '50', '100'}.issuperset(sizes):
                raise ValueError('Choose benchmark sizes from 1, 10, 50 and 100 MiB')
            bench_inputs = {size: row for size, row in (json.loads((programs / 'inputs.json').read_text()) if environ.get('RZWEB_BENCH_PROGRAMS')
                            else benchmark_program.prepare(programs, sizes, environ['RZWEB_NATIVE'])).items() if size in sizes}
        Thread(target=server.serve_forever, daemon=True).start()
        host = 'rzweb.test' if 'secure' in refused else '127.0.0.1'
        url = f'http://{host}:{server.server_port}{base}'
        hosted = OnlineServer(tmp, url[:-len(base)]) if online else None
        clients = link_clients(url) if link else None
        symbols = None
        if b'symbolServer' in probe:
            symbols = Popen(['node', repository / 'mcp/test/symbol-server.mjs', environ['RZWEB_CONTAINERS']], stdout=PIPE, text=True)
            symbol_server = symbols.stdout.readline().strip()
            if not symbol_server:
                raise SystemExit('the symbol server did not start')
            probe = f'globalThis.symbolServer = "{symbol_server}";\n'.encode() + probe
            page_policy = page_policy.replace('connect-src', 'connect-src ' + symbol_server)
        width, height = environ.get('RZWEB_WINDOW', '1280x800').split('x')
        environ.update(MOZ_HEADLESS_WIDTH=width, MOZ_HEADLESS_HEIGHT=height)
        # on windows chromium's window has 24 px of border.
        outer = int(width) + 24 * (platform.system() == 'Windows')
        profiles = {
            'firefox': ['firefox', '--headless', '--no-remote', '--profile', tmp],
            'webkit': ['MiniBrowser'],
            'chromium': ['chromium', '--headless', '--no-first-run', f'--window-size={outer},{height}', '--user-data-dir=' + tmp],
            'safari': [*pictures.DRIVER],
        }
        command = profiles[kind]
        if environ.get('RZWEB_WINDOWED') == '1' and kind != 'webkit':
            # a screen reader needs a window.
            command = [part for part in command if part != '--headless']
        if kind == 'webkit':
            # webkit's profile option is newer than many systems.
            environ.update(XDG_DATA_HOME=tmp, XDG_CACHE_HOME=tmp, XDG_CONFIG_HOME=tmp)
            # it ignores --geometry, but not a gtk style for the page area.
            Path(tmp, 'gtk-3.0').mkdir()
            Path(tmp, 'gtk-3.0/gtk.css').write_text(f'notebook > stack {{ min-width: {width}px; min-height: {height}px }}\n')
        command[0] = environ.get('RZWEB_BROWSER_BIN', command[0])
        settings = {}
        if environ.get('RZWEB_WINDOWED') == '1':
            # a new firefox would ask questions before the page.
            settings.update({'browser.preonboarding.enabled': False, 'termsofuse.bypassNotification': True, 'browser.aboutwelcome.enabled': False, 'datareporting.policy.dataSubmissionPolicyBypassNotification': True})
        if host == 'rzweb.test':
            if kind == 'firefox':
                settings['network.dns.localDomains'] = host
            elif kind != 'safari':
                # safari takes the name from /etc/hosts.
                command.append(f'--host-resolver-rules=MAP {host} 127.0.0.1')
        if environ.get('RZWEB_SITE_LIMIT'):
            # in kib for all sites, and one site gets a fifth.
            settings['dom.quotaManager.temporaryStorage.fixedLimit'] = int(environ['RZWEB_SITE_LIMIT']) * 1024 * 5
        if environ.get('RZWEB_PRIVATE') == '1':
            # a private window: less room per site, and webkit keeps no files.
            if kind == 'firefox':
                settings['browser.privatebrowsing.autostart'] = True
            else:
                command.append({'webkit': '--private', 'chromium': '--incognito'}[kind])
        if (shots or b"'/reload'" in probe) and kind in ('chromium', 'firefox'):
            command.append('--remote-debugging-port=0')
            settings['remote.prefs.recommended'] = 'false'
        if b"'/reload'" in probe:
            settings['dom.disable_open_during_load'] = False
        if environ.get('RZWEB_CONTRAST') == '1':
            # forced colours. webkit has no such mode here.
            settings['browser.display.document_color_use'] = 2
            if kind == 'chromium':
                command.append('--force-high-contrast')
        if environ.get('RZWEB_TOUCH') == '1':
            # touch only, no mouse. webkit always has a mouse here.
            settings.update({'ui.primaryPointerCapabilities': 1, 'ui.allPointerCapabilities': 1, 'dom.w3c_touch_events.enabled': 1})
            if kind == 'chromium':
                command += ['--touch-events=enabled', '--blink-settings=primaryPointerType=2,availablePointerTypes=2,primaryHoverType=1,availableHoverTypes=1']
        if kind == 'firefox' and settings:
            Path(tmp, 'user.js').write_text(''.join(f'user_pref("{name}", {json.dumps(value)});\n' for name, value in settings.items()))
        if environ.get('RZWEB_ACCESSIBILITY') == '1' and kind == 'chromium':
            command += ['--force-renderer-accessibility', '--enable-blink-features=ComputedAccessibilityInfo']
        if exchange_token:
            run(['npm', '--prefix', repository / 'mcp', 'run', 'build'], check=True)
        most = environ.get('RZWEB_MEMORY_MAX')
        if most:
            # caps memory like a small computer, ending the whole browser beyond it.
            command = ['systemd-run', '--user', '--scope', '--quiet', '-p', 'OOMPolicy=stop', '-p', 'MemoryMax=' + most, '-p', 'MemorySwapMax=0', *command]
        with Popen(command if kind == 'safari' else [*command, url]) as browser:
            try:
                if kind == 'safari':
                    session = pictures.open_safari(url, int(width), int(height))
                opened = monotonic()
                while not asked.wait(1):
                    # a browser that does not know an option exits at once.
                    if browser.poll() or monotonic() > opened + 120:
                        raise SystemExit('the browser did not open the page')
                limit = int(environ.get('RZWEB_LIMIT') or 0) or 600 + 45 * cycles + (90 if exchange_token or workbench else 0) + (bench or 2 * latency) * sum(60 + 6 * int(size) for size in bench_inputs) + large
                opened = monotonic()
                while not complete.wait(1):
                    if most and browser.poll() is not None:
                        raise SystemExit(f'the browser ended, it needs more memory than {most}')
                    # the suite reports once offline files are there, or after two minutes that they are not.
                    if environ.get('RZWEB_SUITE') and not heard.is_set() and monotonic() > opened + min(limit, 150):
                        show()
                        raise SystemExit('the page gave no sign, it waits for ' + (', '.join(waiting) or 'nothing from here'))
                    if monotonic() > opened + limit:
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
                if symbols:
                    symbols.terminate()
                    symbols.communicate()
                if clients:
                    clients.terminate()
                    clients.communicate()
                server.shutdown()
                if dev:
                    sources.terminate()
                    sources.wait()
