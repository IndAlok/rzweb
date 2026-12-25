"""pictures of the page in the browser of a suite, and safari, which only its driver can start with a window of some size."""
from base64 import b64decode, b64encode
from json import dumps, loads
from os import urandom
from pathlib import Path
from socket import create_connection
from subprocess import run
from time import monotonic, sleep
from urllib.request import Request, urlopen

SAFARI = 'http://127.0.0.1:4455/session'
DRIVER = ['safaridriver', '--port', '4455']


class Protocol:
    """as much of a websocket as one question after the other needs."""

    def __init__(self, url):
        host, _, path = url.removeprefix('ws://').partition('/')
        name, _, port = host.partition(':')
        self.stream = create_connection((name, int(port)), timeout=20).makefile('rwb')
        self.stream.write(f'GET /{path} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                          f'Sec-WebSocket-Key: {b64encode(urandom(16)).decode()}\r\nSec-WebSocket-Version: 13\r\n\r\n'.encode())
        self.stream.flush()
        while self.stream.readline().strip():
            pass
        self.asked = 0

    def message(self):
        text, last = b'', False
        while not last:
            first, size = self.stream.read(2)
            if size > 125:
                size = int.from_bytes(self.stream.read(2 if size == 126 else 8), 'big')
            data = self.stream.read(size)
            # the others keep the connection alive.
            if first & 15 < 8:
                text, last = text + data, first & 128
        return loads(text)

    def ask(self, method, **params):
        self.asked += 1
        data = dumps({'id': self.asked, 'method': method, 'params': params}).encode()
        size = bytes([128 | len(data)]) if len(data) < 126 else b'\xfe' + len(data).to_bytes(2, 'big')
        # what goes to a server is masked, and firefox closes the connection when the mask is zero.
        self.stream.write(b'\x81' + size + b'\1\1\1\1' + bytes(byte ^ 1 for byte in data))
        self.stream.flush()
        while (answer := self.message()).get('id') != self.asked:
            pass
        if 'result' not in answer:
            raise RuntimeError(answer.get('message') or answer)
        return answer['result']


def safari(method, path='', **body):
    data = dumps(body).encode() if method == 'POST' else None
    with urlopen(Request(SAFARI + path, data, {'Content-Type': 'application/json'}, method=method), timeout=90) as answer:
        return loads(answer.read())['value']


def open_safari(url, width, height):
    """opens the page as soon as the driver listens, and returns its session."""
    end = monotonic() + 30
    while True:
        try:
            session = '/' + safari('POST', capabilities={'alwaysMatch': {'browserName': 'safari'}})['sessionId']
            break
        except OSError:
            if monotonic() > end:
                raise
            sleep(1)
    safari('POST', session + '/window/rect', x=0, y=0, width=width, height=height)
    safari('POST', session + '/url', url=url)
    return session


def close_safari(session):
    try:
        safari('DELETE', session)
    except OSError as error:
        print(f'safari does not close: {error}', flush=True)


def picture(kind, profile, session, path):
    """writes what the page shows now to a png file."""
    if kind == 'webkit':
        # it runs on a display of its own.
        return run(['scrot', '--overwrite', path], check=True, timeout=30)
    if kind == 'safari':
        for way, script in (('sync', "return document.visibilityState + ', focus ' + document.hasFocus() + ', ' + (document.activeElement?.outerHTML ?? '').slice(0, 160)"),
                            ('async', "const done = arguments[0]; let n = 0; const from = performance.now(); const step = () => { n += 1; performance.now() - from < 500 ? requestAnimationFrame(step) : done(n + ' frames in 500 ms'); }; requestAnimationFrame(step); setTimeout(() => done(n + ' frames in 3 s'), 3000);")):
            print('  state:', safari('POST', f'{session}/execute/{way}', script=script, args=[]), flush=True)
        run(['screencapture', '-x', path.replace('.png', '-screen.png')], timeout=30)
        print('  front:', run('lsappinfo info -only name "$(lsappinfo front)"', shell=True, capture_output=True, text=True, timeout=20).stdout.strip(), flush=True)
        data = safari('GET', session + '/screenshot')
    elif kind == 'firefox':
        server = loads(Path(profile, 'WebDriverBiDiServer.json').read_text())
        browser = Protocol(f'ws://{server["ws_host"]}:{server["ws_port"]}/session')
        browser.ask('session.new', capabilities={})
        page = browser.ask('browsingContext.getTree')['contexts'][0]['context']
        data = browser.ask('browsingContext.captureScreenshot', context=page)['data']
        browser.ask('session.end')
    else:
        port = Path(profile, 'DevToolsActivePort').read_text().split()[0]
        with urlopen(f'http://127.0.0.1:{port}/json/list', timeout=20) as answer:
            page = next(page for page in loads(answer.read()) if page['type'] == 'page')
        data = Protocol(page['webSocketDebuggerUrl']).ask('Page.captureScreenshot')['data']
    Path(path).write_bytes(b64decode(data))
