"""Exercise the release check with made-up packages and commands."""
from hashlib import sha256
import json
from pathlib import Path
from sys import executable
from tempfile import TemporaryDirectory
from unittest import TestCase

from scripts.qualify import Part, pair, qualify


class Qualify(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        files = {name: name.encode() for name in ('rizin.js', 'rizin.wasm')}
        files['manifest.json'] = json.dumps({'assets': {name: {'sha256': sha256(data).hexdigest()} for name, data in files.items()}}).encode()
        self.engine, self.site = self.root / 'engine', self.root / 'site'
        for place in (self.engine, self.site / 'runtime/id'):
            place.mkdir(parents=True)
            for name, data in files.items():
                (place / name).write_bytes(data)

    def run_parts(self, *parts):
        report = dict(engine=dict(version='1', variant='stock', manifest='ab'), site='v', host='h', began='now', parts=[])
        return qualify(parts, report, self.root, 60), json.loads((self.root / 'report.json').read_text()), (self.root / 'report.md').read_text()

    def test_damaged_engine(self):
        same = Part('engine', 'delivery', lambda: pair(self.engine, self.site))
        later = Part('later', 'integrity', [executable, '-c', 'print("left out a check: no display")'])
        self.assertEqual(self.run_parts(same, later)[0], 'good')
        (self.site / 'runtime/id/rizin.wasm').write_bytes(b'rizin.wasn')
        result, report, text = self.run_parts(same, later)
        self.assertEqual(result, 'not good')
        self.assertEqual([part['result'] for part in report['parts']], ['failed', 'pass'])
        self.assertIn('| engine | failed |', text)
        self.assertIn('rizin.wasm of the build is not the one of the package', text)
        self.assertIn('left out a check: no display', text)
        (self.engine / 'manifest.json').write_text('{}')
        self.assertIn('another engine', self.run_parts(same)[2])

    def test_results(self):
        failing = Part('suite', 'fidelity', [executable, '-c', 'print("ok one"); print("not ok two"); raise SystemExit(1)'])
        result, report, _ = self.run_parts(failing, Part('phone', 'delivery', [], missing='no phone'))
        self.assertEqual((result, report['parts'][0]['note'], report['parts'][1]['result']), ('not good', 'not ok two', 'left out'))
        self.assertIn('ok one', (self.root / report['parts'][0]['log']).read_text())
        self.assertEqual(self.run_parts(Part('phone', 'delivery', [], missing='no phone'))[0], 'incomplete')

    def test_note_names_the_part(self):
        script = 'print("own-files failed after 3 s, see own.log"); print("inventory passed in 2 s"); raise SystemExit(1)'
        _, report, _ = self.run_parts(Part('native comparison', 'fidelity', [executable, '-c', script]))
        self.assertEqual(report['parts'][0]['note'], 'own-files failed after 3 s, see own.log')
