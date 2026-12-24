"""the device runner against a real lab and a browser service that only pretends."""
import base64
import json
import subprocess
import sys
import unittest
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.util import module_from_spec, spec_from_file_location
from io import StringIO
from os import environ
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Thread
from unittest.mock import patch
from urllib.parse import quote, urlsplit
from urllib.request import HTTPCookieProcessor, build_opener

root = Path(__file__).resolve().parent.parent
spec = spec_from_file_location('test_devices_runner', root / 'scripts/test-devices.py')
devices = module_from_spec(spec)
spec.loader.exec_module(devices)


class Service(ThreadingHTTPServer):
    """answers like browserstack. `says` are the words of the page for each address that is opened."""

    def __init__(self, says, others=0):
        super().__init__(('127.0.0.1', 0), Handler)
        self.lost = {}
        self.says, self.others, self.open, self.most, self.fingers, self.count, self.isolated = says, others, {}, 0, [], 0, {}
        Thread(target=self.serve_forever, daemon=True).start()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, value, status=200):
        data = json.dumps(value).encode()
        self.send_response(status)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.endswith('/plan.json'):
            busy = len(self.server.open) + self.server.others
            self.server.others = 0
            return self.reply(dict(parallel_sessions_running=busy, parallel_sessions_max_allowed=5))
        self.reply(dict(value=base64.b64encode(b'picture').decode()))

    def do_DELETE(self):
        self.server.open.pop(self.path.split('/')[-1])
        self.reply(dict(value=None))

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        name = self.path.split('/')[2] if self.path.count('/') > 1 else None
        if self.path == '/session':
            self.server.count += 1
            name = f's{self.server.count}'
            self.server.open[name] = body['capabilities']['alwaysMatch']['bstack:options']['sessionName']
            self.server.most = max(self.server.most, len(self.server.open))
            return self.reply(dict(value=dict(sessionId=name)))
        if self.path.endswith('/actions'):
            self.server.fingers.append(body['actions'][0]['actions'])
        if self.path.endswith('/url') and self.server.loses:
            self.server.lost[name] = body['url']
        elif self.path.endswith('/url') or name in self.server.lost and 'location.replace' in body['script']:
            body.setdefault('url', self.server.lost.pop(name, None))
            browser = build_opener(HTTPCookieProcessor())
            browser.open(body['url']).read()
            address = urlsplit(body['url'])
            for text in self.server.says(self.server.open[name]):
                # the cookie is only for https outside of this computer.
                with browser.open(f'{address.scheme}://{address.netloc}/log?{quote(text)}') as answer:
                    self.server.isolated[self.server.open[name]] = 'cross-origin-opener-policy' in answer.headers
        seen = json.dumps(dict(agent='pretended', title='lab' if name in self.server.lost else '', text=getattr(self.server, 'text', '')))
        self.reply(dict(value=seen if self.path.endswith('/sync') else None))


class DeviceTests(unittest.TestCase):
    def setUp(self):
        self.folder = TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.out = Path(self.folder.name)
        dist = self.out / 'dist'
        (dist / 'assets').mkdir(parents=True)
        (dist / 'index.html').write_text('<!doctype html>')
        (dist / 'offline.js').write_text('')
        self.lab = subprocess.Popen(['node', root / 'server/lab.mjs'], stdout=subprocess.PIPE, text=True, env={'PATH': environ['PATH'], 'LAB_LISTEN': '8794', 'LAB_FOLDER': str(self.out / 'lab')})
        self.addCleanup(self.lab.stdout.close)
        self.addCleanup(self.lab.wait)
        self.addCleanup(self.lab.terminate)
        self.known = dict(self.lab.stdout.readline().strip().split('=', 1) for _ in range(2))

    def run_with(self, says, *words, others=0, text='', loses=False):
        service = Service(says, others)
        service.text, service.loses = text, loses
        self.addCleanup(service.server_close)
        self.addCleanup(service.shutdown)
        address = f'http://127.0.0.1:{service.server_port}'
        self.said = StringIO()
        devices.stopping.clear()
        known = {**self.known, 'BROWSERSTACK_USERNAME': 'somebody', 'BROWSERSTACK_ACCESS_KEY': 'secret'}
        with patch.multiple(devices, WAIT=1, HUB=address, API=address, secrets=lambda: known, readable=lambda text: text, test_files=lambda: {'test/tiny': b'elf'}), \
                patch.object(sys, 'argv', ['test-devices.py', *words, '--dist', str(self.out / 'dist'), '--out', str(self.out / 'logs')]), \
                redirect_stdout(self.said), self.assertRaises(SystemExit) as end:
            devices.main()
        self.assertEqual(service.open, {}, 'a session stayed open')
        return service, end.exception.code

    def rows(self):
        return devices.latest(self.out / 'logs/results.jsonl')

    def words(self, part):
        return devices.script(part, 'desktop')[1]

    def test_the_page_lets_the_scripts_of_a_suite_in(self):
        dist = self.out / 'dist'
        page = b'<meta http-equiv="Content-Security-Policy" content="script-src &#39;self&#39;">'
        (dist / 'index.html').write_bytes(page)
        (dist / 'offline.js').write_text(json.dumps({'/index.html': devices.sha256(page).hexdigest()}))
        files, _ = devices.build_files(dist)
        self.assertIn(b"script-src 'nonce-suite' &#39;self&#39;", files['site/index.html'])
        self.assertEqual(json.loads(files['site/offline.js']), {'/index.html': devices.sha256(files['site/index.html']).hexdigest()})

    def test_only_a_report_is_a_pass(self):
        checks = self.words('compat')
        service, code = self.run_with(lambda name: [*(f'ok {check} (1.0 s)' for check in checks), 'PASS compat'], 'safari', '--parts', 'compat')
        self.assertFalse(code)
        self.assertEqual({row['state'] for row in self.rows().values()}, {'passed'})
        self.assertEqual(len(self.rows()), 7)
        self.assertLessEqual(service.most, 5)
        self.assertEqual([name for name, isolated in service.isolated.items() if not isolated], ['safari-15 compat'])
        self.assertEqual((self.out / 'logs/safari-14-compat.png').read_bytes(), b'picture')
        lab = devices.Lab(self.known['LAB_URL'], self.known['LAB_KEY'])
        self.assertEqual({key: lab.ask('GET', '')[key] for key in ('files', 'runs')}, dict(files={}, runs={}))
        service, code = self.run_with(lambda name: [], 'safari', '--parts', 'compat')
        self.assertEqual((service.count, bool(code)), (0, False))

    @unittest.skipUnless((root / 'node_modules/.bin/esbuild').exists(), 'needs npm ci')
    def test_the_oldest_browsers_can_read_every_part(self):
        for kind, names in devices.PARTS.items():
            for part in devices.parts([*names, 'sizes']):
                with self.subTest(kind=kind, part=part):
                    self.assertIn('import ', devices.script(part, kind)[0])

    def test_a_pass_needs_every_check(self):
        _, code = self.run_with(lambda name: ['ok a menu opens and closes with its button (1.0 s)', 'PASS compat'], 'edge', '--parts', 'compat')
        self.assertTrue(code)
        row, = self.rows().values()
        self.assertEqual(row['state'], 'failed')
        self.assertIn('only 1 of', row['notes'][-1])

    def test_the_table_names_what_did_not_pass(self):
        row = dict(agent='Version/14.1.2 Safari/605', build='abc', date='2026-12-25', notes=[])
        text = devices.table({('safari-14', 'compat'): dict(row, part='compat', state='passed'),
                              ('safari-14', 'page:1/3'): dict(row, part='page:1/3', state='no report', notes=['silent | for\n300 s'])})
        self.assertEqual(text.splitlines()[2:], ['| computer | macos big sur | safari 14.1.2 | abc | 2026-12-25 | 1 of 2: compat | page:1/3: no report, silent \\| for 300 s |'])

    def test_the_table_writes_a_whole_suite_as_one_name(self):
        row = dict(agent='Version/15.6 Safari/605', build='abc', date='2026-12-25', notes=[], state='passed')
        text = devices.table({('safari-15', part): dict(row, part=part) for part in ['page:2/3', 'compat', 'code:2/2', 'page:3/3', 'code:1/2']})
        self.assertIn('| 5 of 5: code, compat, page:2/3, page:3/3 |', text)

    def test_the_table_names_a_page_without_isolation(self):
        row = dict(agent='Version/15.6 Safari/605', build='abc', date='2026-12-25', notes=[], part='compat', state='passed', isolated=False)
        self.assertIn('| safari 15.6, not isolated |', devices.table({('safari-15', 'compat'): row}))

    def test_a_page_without_a_word_is_tried_again_and_named(self):
        with patch.object(devices, 'SILENCE', 0):
            service, code = self.run_with(lambda name: ['started {"agent":"a","isolated":true}'], 'edge', '--parts', 'compat')
        self.assertTrue(code)
        self.assertEqual(service.count, 2)
        self.assertIn('no report from:\n    edge compat', self.said.getvalue())

    def test_a_page_that_stays_at_the_entry_is_sent_on(self):
        checks = devices.script('compat', 'mobile')[1]
        with patch.object(devices, 'LOOK', 0):
            service, code = self.run_with(lambda name: [*(f'ok {check} (1.0 s)' for check in checks), 'PASS compat'], 'iphone-16', '--parts', 'compat', loses=True)
        self.assertFalse(code)
        self.assertEqual(service.count, 1)

    def test_a_browser_that_is_too_old_says_so(self):
        _, code = self.run_with(lambda name: [], 'edge', '--parts', 'compat', text=devices.TOO_OLD + ': open it in another one.')
        self.assertFalse(code)
        self.assertEqual([row['state'] for row in self.rows().values()], ['too old'])
        self.assertIn('0 passed, 0 failed, 1 in a browser that is too old', self.said.getvalue())

    def test_the_finger_of_the_runner(self):
        checks = devices.script('phone', 'mobile')[1]
        service, _ = self.run_with(lambda name: ['finger {"from":[5,6],"to":[5,2],"ms":70}', *(f'ok {check} (1.0 s)' for check in checks), 'PASS phone'], 'android-17', '--parts', 'phone')
        self.assertEqual([step['type'] for step in service.fingers[0]], ['pointerMove', 'pointerDown', 'pause', 'pointerMove', 'pointerUp'])

    def test_sessions_end_when_it_is_stopped(self):
        started = Event()

        def says(name):
            started.set()
            return []

        def stop():
            started.wait(20)
            devices.stopping.set()
        Thread(target=stop, daemon=True).start()
        _, code = self.run_with(says, 'safari', '--parts', 'compat')
        self.assertTrue(code)
        self.assertEqual(self.rows(), {})


if __name__ == '__main__':
    unittest.main()
