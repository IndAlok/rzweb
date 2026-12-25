
import sys, json, threading, time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from subprocess import Popen, run
sys.path.insert(0, 'scripts')
import pictures
pages = {
    'text': '<!doctype html><title>text</title><h1>Plain text on a page</h1><p>second line</p><button>a button</button>',
    'canvas': '<!doctype html><title>canvas</title><h1>With a canvas</h1><canvas id=c width=300 height=100></canvas><script>const x=c.getContext("2d");x.font="30px monospace";x.fillText("canvas text",10,50);try{document.title="read "+x.getImageData(0,0,300,100).data.filter(Boolean).length}catch(e){document.title="failed "+e}</script>',
    'read': '<!doctype html><title>read</title><h1>With a canvas for reading</h1><canvas id=c width=300 height=100></canvas><script>const x=c.getContext("2d",{willReadFrequently:true});x.font="30px monospace";x.fillText("canvas text",10,50);try{document.title="read "+x.getImageData(0,0,300,100).data.filter(Boolean).length}catch(e){document.title="failed "+e}</script>',
    'webgl': '<!doctype html><title>webgl</title><h1>With webgl</h1><canvas id=c width=300 height=100></canvas><script>const g=c.getContext("webgl2");if(g){g.clearColor(1,0,0,1);g.clear(g.COLOR_BUFFER_BIT);const p=new Uint8Array(4);g.readPixels(0,0,1,1,g.RGBA,g.UNSIGNED_BYTE,p);document.title="webgl "+p}else document.title="no webgl"</script>',
}
class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin'); self.send_header('Cross-Origin-Embedder-Policy', 'require-corp'); super().end_headers()
    def do_GET(self):
        name = self.path.strip('/')
        if name in pages:
            data = pages[name].encode(); self.send_response(200); self.send_header('Content-Type', 'text/html'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data)
        else: super().do_GET()
out = Path('suite-logs'); out.mkdir(exist_ok=True)
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory='dist'))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/'
with Popen(pictures.DRIVER) as driver:
    session = pictures.open_safari(url + 'text', 1024, 700)
    try:
        for name in [*pages, '', 'text', '?again', 'canvas']:
            start = time.monotonic()
            pictures.safari('POST', session + '/url', url=url + name)
            loaded = time.monotonic() - start
            for wait in (1, 5):
                time.sleep(wait)
                shot = out / f'{sys.argv[1]}-{name.strip("?") or "page"}-{wait}.jpg'
                n = 1
                while shot.exists(): n += 1; shot = shot.with_name(f'{sys.argv[1]}-{name.strip("?") or "page"}-{wait}-{n}.jpg')
                run(['screencapture', '-x', '-t', 'jpg', str(shot)])
            began = time.monotonic()
            title = pictures.safari('GET', session + '/title')
            print(name or 'page', f'loaded in {loaded:.1f} s,', title, f'(asked for {time.monotonic() - began:.1f} s)', flush=True)
    finally:
        pictures.close_safari(session); driver.terminate()
