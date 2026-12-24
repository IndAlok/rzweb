"""save projects in the published build, open them in the current one on the same origin and go back.
the browser is killed in the middle of the upgrade, while projects are taken over, of saves and of an analysis."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from json import dumps
from os import environ, killpg
from pathlib import Path
from queue import Empty, Queue
from re import sub
from signal import SIGKILL
from subprocess import Popen, TimeoutExpired, run
from sys import exc_info
from tempfile import TemporaryDirectory
from threading import Event, Thread
from urllib.parse import parse_qs, unquote

repository = Path(__file__).resolve().parents[1]
builds = dict(
    current=Path(environ.get('RZWEB_DIST') or repository / 'dist').resolve(),
    released=Path(environ['RZWEB_RELEASED_DIST']).resolve(),
)
probe = Path(__file__).with_name('test-migration.mjs').read_bytes()
early = b'''
const report = text => fetch('/log?' + encodeURIComponent('page: ' + text));
addEventListener('error', event => report(event.message ?? 'cannot load ' + (event.target.src ?? event.target.href)), true);
addEventListener('unhandledrejection', event => report(event.reason?.stack ?? event.reason));
for (const name of plan.erase) indexedDB.deleteDatabase(name);
// an older window that keeps the database open during the upgrade. it is there after the kill.
if (plan.window && !plan.cut) {
  const request = indexedDB.open('rzweb-contexts');
  request.onsuccess = () => { globalThis.oldWindow = request.result; };
}'''
# tells the runner the write to cut has begun and waits, the browser is killed there.
# firefox keeps running events while waiting, so no other write asks.
writes = b'''
const writing = name => {
  if (name !== cut) return;
  const request = new XMLHttpRequest();
  request.open('GET', '/writing?' + name, false);
  request.send();
};
const { open } = IDBFactory.prototype;
IDBFactory.prototype.open = function (...args) {
  const request = open.apply(this, args);
  request.addEventListener('upgradeneeded', () => writing('upgrade'));
  return request;
};
for (const method of ['add', 'put']) {
  const write = IDBObjectStore.prototype[method];
  IDBObjectStore.prototype[method] = function (value, ...rest) {
    const request = write.call(this, value, ...rest);
    if (this.transaction.objectStoreNames.contains('revisions')) writing(this.name);
    if (value.job === 'analyzing' && value.jobDetail) this.transaction.addEventListener('complete', () => writing('analysis'));
    return request;
  };
}'''
cut_here = lambda: f'const cut = {dumps(plan["cut"])};'.encode() + writes
active = 'released'
step = 0
saved = b'null'
# cut: the write to be killed in. erase: databases to remove first. window: an older window is still open.
plan = dict(cut='', erase=[], window=False)
events = Queue()
killed = Event()
result = ''


class Server(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        # a killed browser drops its connections.
        if not isinstance(exc_info()[1], ConnectionError):
            super().handle_error(request, client_address)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(builds[active]), **kwargs)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def answer(self, data, mime='application/octet-stream'):
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        global active, step, saved
        name, _, query = self.path.partition('?')
        data = self.rfile.read(int(self.headers['Content-Length']))
        if name == '/keep':
            fixtures[unquote(query)] = data
        elif name == '/saved':
            saved = data
        elif name == '/next':
            fields = parse_qs(query)
            active, step = fields['build'][0], step + 1
            plan.update(cut=fields.get('cut', [''])[0], erase=fields.get('erase', []), window='window' in fields)
            events.put('step')
        self.answer(b'')

    def do_GET(self):
        global result
        name, _, query = self.path.partition('?')
        if name == '/log':
            text = unquote(query)
            print(text, flush=True)
            if text.startswith(('PASS', 'FAIL')):
                result = text
                events.put('end')
            self.answer(b'')
        elif name == '/writing':
            if query == plan['cut']:
                plan['cut'] = ''
                killed.clear()
                events.put('kill')
                killed.wait()
            else:
                self.answer(b'')
        elif name == '/offline.js':
            # a cached page would lack the probe. test-offline-upgrade.py covers the worker.
            self.send_error(404)
        elif name.startswith('/fixture/'):
            self.answer(fixtures[name.rsplit('/', 1)[-1]])
        elif name == '/':
            page = (builds[active] / 'index.html').read_text()
            page = sub(r'<link[^>]*https://fonts\.[^>]*>', '', page)
            page = page.replace('<head>', '<head><script src="/early.js"></script>', 1)
            page += '<script type="module" src="/migration.mjs"></script>'
            self.answer(page.encode(), 'text/html')
        elif name == '/early.js':
            self.answer(f'const plan = {dumps(plan)};'.encode() + early + (cut_here() if plan['cut'] in ('upgrade', 'earlier') else b''), 'text/javascript')
        elif name.startswith('/assets/rizin.worker-') and plan['cut']:
            self.answer(b'{' + cut_here() + b'}\n' + (builds[active] / name[1:]).read_bytes(), 'text/javascript')
        elif name == '/suite/frame-kit.mjs':
            self.answer(Path(__file__).with_name('frame-kit.mjs').read_bytes(), 'text/javascript')
        elif name == '/migration.mjs':
            facts = f'const build = "{active}", step = {step}, saved = '.encode() + saved + b';\n'
            self.answer(facts + probe, 'text/javascript')
        else:
            # a host keeps the other build's files. webkit requests them early and remembers a miss.
            self.directory = str(next((build for build in (builds[active], *builds.values())
                                       if (build / name[1:]).is_file()), builds[active]))
            super().do_GET()


with TemporaryDirectory() as tmp, Server(('127.0.0.1', 0), Handler) as server:
    sample = Path(tmp, 'tiny')
    run(['cc', '-O0', '-g', '-no-pie', '-x', 'c', '-', '-o', sample], check=True,
        input=b'static int inc(int x){return x+1;} int main(void){return inc(2);}')
    fixtures = {'tiny': sample.read_bytes(), 'raw.bin': bytes(range(256)) * 4, **{name: sample.read_bytes() + name.encode() for name in ('other', 'newer', 'older')}}
    Thread(target=server.serve_forever, daemon=True).start()
    kind = environ.get('RZWEB_BROWSER', 'firefox')
    width, height = environ.get('RZWEB_WINDOW', '1280x800').split('x')
    environ.update(MOZ_HEADLESS_WIDTH=width, MOZ_HEADLESS_HEIGHT=height)
    command = {
        'firefox': ['firefox', '--headless', '--no-remote', '--profile', tmp],
        'webkit': ['MiniBrowser', f'--geometry={width}x{height}'],
        'chromium': ['chromium', '--headless', '--no-first-run', f'--window-size={width},{height}', '--user-data-dir=' + tmp],
    }[kind]
    command[0] = environ.get('RZWEB_BROWSER_BIN', command[0])
    # after a kill firefox would restore the old page, and after a few ask for safe mode.
    Path(tmp, 'user.js').write_text('user_pref("browser.sessionstore.resume_from_crash", false);\n')
    start = lambda: Popen([*command, f'http://127.0.0.1:{server.server_port}/'], start_new_session=True,
                          env=environ | {'MOZ_DISABLE_AUTO_SAFE_MODE': '1', 'XDG_DATA_HOME': tmp, 'XDG_CACHE_HOME': tmp})
    browser = start()
    try:
        while (event := events.get(timeout=300)) != 'end':
            if event == 'kill':
                killpg(browser.pid, SIGKILL)
                browser.wait()
                killed.set()
                print(f'killed in step {step}', flush=True)
                step += 1
                browser = start()
        if not result.startswith('PASS'):
            raise SystemExit('migration failed')
    except Empty:
        raise SystemExit(f'step {step} of the migration did not end') from None
    finally:
        browser.terminate()
        try:
            browser.wait(timeout=10)
        except TimeoutExpired:
            browser.kill()
        server.shutdown()
