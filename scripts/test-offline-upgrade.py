"""Upgrade between two previously built offline distributions on loopback."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from html import escape
from json import dumps
from os import environ
from pathlib import Path
import re
from subprocess import DEVNULL, Popen, TimeoutExpired, run
from sys import exc_info, platform
import tarfile
from tempfile import TemporaryDirectory
from threading import Event, Thread
from urllib.parse import unquote


app = Path(environ.get('RZWEB_OFFLINE_TEST_DIST', Path(__file__).resolve().parent.parent / 'dist')).resolve()
earlier = Path(environ['RZWEB_OFFLINE_UPGRADE_FROM']).resolve()
staging = earlier
broken = stalled = offline = retired = False
requested = []
result = None
step = Event()
probe = Path(__file__).with_name('test-upgrade.mjs').read_bytes()
releases = dict(earlier=earlier, candidate=app)
versions = {name: (root / 'VERSION').read_text().strip() for name, root in releases.items()}
scripts = {name: re.search(r'<script [^>]*src="(/assets/[^"]+)"', (root / 'index.html').read_text())[1]
           for name, root in releases.items()}
if versions['earlier'] == versions['candidate']:
    raise ValueError('Provide two different verified offline distributions')


class Server(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        # a browser that ends drops its connections.
        if not isinstance(exc_info()[1], ConnectionError):
            super().handle_error(request, client_address)


class Handler(SimpleHTTPRequestHandler):
    # see Handler in test-offline.py.
    protocol_version = 'HTTP/1.1'
    disable_nagle_algorithm = True

    def translate_path(self, path):
        # a kept connection outlives the release that it began with.
        self.directory = str(staging)
        return super().translate_path(path)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def response(self, mime, data):
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        global staging, broken, stalled, offline, retired, result
        path, _, query = self.path.partition('?')
        if path == test_path:
            self.response('text/html', ('<!doctype html><title>Offline upgrade test</title>'
                          f'<script type="module" src="{test_path}.mjs?{query}"></script>').encode())
        elif path == test_path + '.mjs':
            settings = dumps(dict(phase=query, transition=transition, scripts=scripts, **versions)).encode()
            self.response('text/javascript', b'globalThis.upgradeFixture = ' + settings + b';\n' + probe)
        elif path == '/.rzweb/test-upgrade-control':
            name = unquote(query)
            if name == 'break':
                staging, broken = app, True
            elif name == 'disconnect':
                offline = True
            elif name in ('stall', 'connect'):
                offline, broken, stalled = False, False, name == 'stall'
                requested.clear()
            elif name == 'retire':
                offline, retired = False, True
            elif name.startswith('RESTART '):
                # a browser that starts must not begin the next update by itself.
                offline = True
            elif name.startswith(('PASS ', 'FAIL ')):
                result = name
            self.response('application/json', dumps(requested).encode())
            if name.startswith(('OK ', 'RESTART ')):
                print(name, flush=True)
            if result is not None or name.startswith('RESTART '):
                step.set()
        elif path == '/tiny':
            self.response('application/octet-stream', sample.read_bytes())
        elif offline:
            self.send_error(503)
        elif retired and path == '/offline.js':
            self.response('text/javascript', Path(__file__).with_name('remove-offline.js').read_bytes())
        elif retired and path == '/register-offline.js':
            # a build without offline use registers nothing.
            self.response('text/javascript', b'')
        elif path == '/index.html':
            # static hosts with clean urls do this.
            self.send_response(301)
            self.send_header('Location', '/')
            self.send_header('Content-Length', '0')
            self.end_headers()
        elif broken and path.endswith('/rizin.wasm'):
            self.response('application/wasm', b'intentionally corrupted upgrade resource')
        else:
            requested.append(path)
            if stalled and path.endswith('/rizin.wasm'):
                Event().wait(600)
            super().do_GET()


class Transition(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        # Leaving the controlled origin lets the waiting worker activate.
        data = ('<!doctype html><title>Activating offline update</title>'
                f'<meta http-equiv="refresh" content="3; url={escape(url)}?{"removed" if retired else "activate"}">').encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/html')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.end_headers()
        self.wfile.write(data)


test_path = '/.rzweb/test-upgrade'
with (TemporaryDirectory(ignore_cleanup_errors=True) as profile, TemporaryDirectory() as folder,
      Server(('127.0.0.1', 0), Handler) as server,
      ThreadingHTTPServer(('127.0.0.1', 0), Transition) as redirect):
    # the same program on every system. not every one has a compiler for it.
    with tarfile.open(Path(__file__).resolve().parent.parent / '.github/samples.tar.xz') as samples:
        samples.extract('page/tiny', folder, filter='data')
    sample = Path(folder) / 'page/tiny'
    url = f'http://127.0.0.1:{server.server_port}' + test_path
    transition = f'http://127.0.0.1:{redirect.server_port}/'
    Thread(target=server.serve_forever, daemon=True).start()
    Thread(target=redirect.serve_forever, daemon=True).start()
    kind = environ.get('RZWEB_BROWSER', 'firefox')
    command = {
        'firefox': ['firefox', '--headless', '--no-remote', '--profile', profile],
        'webkit': ['MiniBrowser'],
        'chromium': ['chromium', '--headless', '--no-first-run', '--user-data-dir=' + profile],
        # a session of safaridriver forgets its storage, so this is the safari of the person who runs it.
        'safari': ['open', '-W', '-a', 'Safari'],
    }[kind]
    if kind == 'safari' and run(['pgrep', '-x', 'Safari'], stdout=DEVNULL).returncode == 0:
        raise SystemExit('quit safari first, this test starts and stops it')
    if kind != 'safari':
        command[0] = environ.get('RZWEB_BROWSER_BIN', command[0])
    # the resumed update continues in the activate phase.
    for phase in ('install', 'resume', 'cold'):
        step.clear()
        with Popen([*command, url + '?' + phase], env=environ | {'XDG_DATA_HOME': profile, 'XDG_CACHE_HOME': profile}) as browser:
            try:
                if kind == 'safari':
                    step.wait(4)
                    try:
                        said = run(['osascript', '-e', 'tell application "Safari" to get URL of tabs of windows'], capture_output=True, text=True, timeout=15)
                        print('windows', phase, said.stdout.strip(), said.stderr.strip(), flush=True)
                    except TimeoutExpired:
                        print('windows: no answer', flush=True)
                if not step.wait(300) or (result and not result.startswith('PASS ')):
                    raise SystemExit(f'offline upgrade failed in {phase}: {result}')
            finally:
                # half way through an update nothing gets a chance to finish.
                if kind == 'safari':
                    run(['pkill', '-KILL' if phase == 'install' else '-TERM', '-x', 'Safari'])
                elif platform == 'win32':
                    # the other processes of a browser would keep its profile.
                    run(['taskkill', '/F', '/T', '/PID', str(browser.pid)], stdout=DEVNULL)
                else:
                    (browser.kill if phase == 'install' else browser.terminate)()
                try:
                    browser.wait(timeout=10)
                except TimeoutExpired:
                    browser.kill()
    print(result, flush=True)
    server.shutdown()
    redirect.shutdown()
