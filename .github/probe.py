"""shows what safari offers a page on 127.0.0.1, started like by a person and by its driver."""
import base64, json, subprocess, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.client import HTTPConnection
from pathlib import Path

out = Path('probe'); out.mkdir(exist_ok=True)
PAGE = b"""<!doctype html><title>probe</title><h1>probe</h1><script type="module">
const out = { agent: navigator.userAgent, secure: isSecureContext, isolated: crossOriginIsolated, shared: typeof SharedArrayBuffer, visible: document.visibilityState, focus: document.hasFocus(), size: innerWidth + 'x' + innerHeight };
const attempt = async (name, f) => { try { out[name] = await f() ?? 'ok'; } catch (error) { out[name] = String(error); } };
const request = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
await attempt('serviceWorker', async () => { await navigator.serviceWorker.register('/sw.js'); await Promise.race([navigator.serviceWorker.ready, new Promise((ok, no) => setTimeout(() => no('never ready'), 8000))]); });
await attempt('indexedDB', async () => { await request(indexedDB.open('x', 1)); });
await attempt('opfs', async () => { const folder = await navigator.storage.getDirectory(); const file = await folder.getFileHandle('a', { create: true }); return 'ok, createWritable ' + typeof file.createWritable; });
await attempt('syncHandle', () => new Promise((ok) => { const w = new Worker('/worker.js'); w.onmessage = (e) => ok(e.data); w.onerror = (e) => ok('error ' + e.message); setTimeout(() => ok('no answer'), 8000); }));
await attempt('estimate', async () => JSON.stringify(await navigator.storage.estimate()));
await attempt('persisted', async () => String(await navigator.storage.persisted?.()));
await attempt('memory', async () => { new WebAssembly.Memory({ initial: 1024, maximum: 65536 }); });
await attempt('frames', () => new Promise((ok) => { let n = 0; const from = performance.now(); const step = () => { n += 1; performance.now() - from < 1000 ? requestAnimationFrame(step) : ok(n + ' a second'); }; requestAnimationFrame(step); setTimeout(() => ok(n + ' in three seconds'), 3000); }));
await attempt('timers', async () => { const from = performance.now(); for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 0)); return Math.round(performance.now() - from) + ' ms for 50'; });
await attempt('clipboard', async () => typeof navigator.clipboard + ' ' + typeof DataTransfer);
await fetch('/result', { method: 'POST', body: JSON.stringify(out) });
document.body.append('done');
</script>"""
WORKER = b"""(async () => { try { const folder = await navigator.storage.getDirectory(); const file = await folder.getFileHandle('b', { create: true }); const handle = await file.createSyncAccessHandle(); handle.write(new Uint8Array(4)); handle.close(); postMessage('ok'); } catch (error) { postMessage(String(error)); } })();"""
came, result = threading.Event(), {}


class Handler(BaseHTTPRequestHandler):
    def answer(self, data, kind):
        self.send_response(200)
        for name, value in (('Content-Type', kind), ('Content-Length', len(data)), ('Cross-Origin-Opener-Policy', 'same-origin'), ('Cross-Origin-Embedder-Policy', 'require-corp')):
            self.send_header(name, str(value))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.answer(*{'/worker.js': (WORKER, 'text/javascript'), '/sw.js': (b'addEventListener("install", () => skipWaiting()); addEventListener("activate", (e) => e.waitUntil(clients.claim()));', 'text/javascript')}.get(self.path, (PAGE, 'text/html')))

    def do_POST(self):
        result.update(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
        self.answer(b'ok', 'text/plain')
        came.set()


def show(title):
    print(f'== {title}: {"" if came.wait(60) else "NO ANSWER"}', flush=True)
    for name, value in result.items():
        print(f'  {name}: {value}', flush=True)
    came.clear(); result.clear()


def picture(name):
    done = subprocess.run(['screencapture', '-x', str(out / name)], capture_output=True, text=True)
    print('  screencapture:', done.returncode, done.stderr.strip(), (out / name).stat().st_size if (out / name).exists() else 'no file', flush=True)


for host in ('127.0.0.1', 'localhost'):
    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    subprocess.run(['open', '-a', 'Safari', f'http://{host}:{server.server_port}/'], check=True)
    show(f'open -a Safari, {host}')
    picture(f'open-{host}.png')
subprocess.run(['pkill', '-x', 'Safari'])
time.sleep(2)

print(subprocess.run(['sudo', 'safaridriver', '--enable'], capture_output=True, text=True), flush=True)
driver = subprocess.Popen(['safaridriver', '--port', '4455'])
time.sleep(3)


def call(method, path, body=None):
    connection = HTTPConnection('127.0.0.1', 4455, timeout=90)
    connection.request(method, path, json.dumps(body) if body is not None else None, {'Content-Type': 'application/json'})
    return json.loads(connection.getresponse().read())['value']


session = call('POST', '/session', {'capabilities': {'alwaysMatch': {'browserName': 'safari'}}})
print(json.dumps(session)[:600], flush=True)
id = session['sessionId']
print(call('POST', f'/session/{id}/window/rect', {'x': 0, 'y': 0, 'width': 1280, 'height': 900}), flush=True)
call('POST', f'/session/{id}/url', {'url': f'http://127.0.0.1:{server.server_port}/'})
show('safaridriver')
(out / 'driver.png').write_bytes(base64.b64decode(call('GET', f'/session/{id}/screenshot')))
print('  picture of the driver', (out / 'driver.png').stat().st_size, flush=True)
call('DELETE', f'/session/{id}')
driver.terminate()
