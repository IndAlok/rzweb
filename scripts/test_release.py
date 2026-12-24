"""Exercise the release folder with made-up reports."""
from hashlib import sha256
import json
from pathlib import Path
import tarfile
from tempfile import TemporaryDirectory
from unittest import TestCase
from zipfile import ZipFile

from scripts.qualify import table
from scripts.release import COMPARISON, release


class Release(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.releases = self.root / 'releases'

    def reports(self, variant, *parts, verdict='good', site='1'):
        folder = self.root / f'{variant}-{site}'
        (folder / 'rzweb-reports.x').mkdir(parents=True)
        manifest = f'{{"variant": "{variant}"}}'
        for name, place in (('rizin-wasm.zip', ''), ('rzweb-offline.zip', 'runtime/id/')):
            with ZipFile(folder / name, 'w') as archive:
                archive.writestr(place + 'manifest.json', manifest)
        for name in ('inventory.json', 'differences.csv', 'matrix.jsonl'):
            (folder / 'rzweb-reports.x' / name).write_text(name)
        report = dict(verdict=verdict, site=f'{variant} ({site})', host='h', began='now',
                      engine=dict(version='1', variant=variant, manifest=sha256(manifest.encode()).hexdigest()),
                      parts=[dict(name=name, gate='fidelity', result=result, seconds=1, note='why', log='') for name, result in parts])
        (folder / 'report.json').write_text(json.dumps(report))
        (folder / 'report.md').write_text(table(report))
        return folder

    def test_two_variants(self):
        target, missing = release(self.releases, [
            self.reports('stock', (COMPARISON, 'pass')), self.reports('jsdec', (COMPARISON, 'left out'), verdict='incomplete')])
        self.assertEqual(missing, [f'jsdec: {COMPARISON}, why'])
        listed = dict(reversed(line.split('  ')) for line in (target / 'SHA256SUMS').read_text().splitlines())
        self.assertEqual(sorted([*listed, 'SHA256SUMS']), sorted(path.name for path in target.iterdir()))
        self.assertEqual(sorted(listed), sorted([
            'CHANGELOG.md', 'support.md', 'comparison-1-stock.tar.xz', 'differences-1-stock.csv', 'inventory-1-stock.json',
            *(f'{name}-1-{variant}.{kind}' for variant in ('stock', 'jsdec')
              for name, kind in (('report', 'json'), ('report', 'md'), ('rizin-wasm', 'zip'), ('rzweb-offline', 'zip')))]))
        for name, expected in listed.items():
            self.assertEqual(sha256((target / name).read_bytes()).hexdigest(), expected)
        with tarfile.open(target / 'comparison-1-stock.tar.xz') as archive:
            self.assertEqual(archive.extractfile('matrix.jsonl').read(), b'matrix.jsonl')

    def test_earlier_release_stays(self):
        reports = self.reports('stock')
        target, _ = release(self.releases, [reports])
        kept = (target / 'SHA256SUMS').read_bytes()
        with self.assertRaisesRegex(ValueError, 'exists'):
            release(self.releases, [reports])
        self.assertNotEqual(release(self.releases, [self.reports('stock', site='2')])[0], target)
        self.assertEqual((target / 'SHA256SUMS').read_bytes(), kept)

    def test_refused(self):
        wrong = self.reports('stock', site='wrong')
        (wrong / 'rzweb-offline.zip').write_bytes((self.reports('jsdec') / 'rzweb-offline.zip').read_bytes())
        cut = self.reports('stock', site='cut')
        (cut / 'rizin-wasm.zip').write_bytes((cut / 'rizin-wasm.zip').read_bytes()[:50])
        for folders, reason in (([self.reports('stock', verdict='not good', site='bad')], 'not good'), ([wrong], 'another engine'), ([cut], 'rizin-wasm.zip'),
                                ([self.reports('stock', site='a'), self.reports('stock', site='b')], 'each variant once')):
            with self.subTest(reason), self.assertRaisesRegex(ValueError, reason):
                release(self.releases, folders)
        self.assertEqual(list(self.releases.iterdir()), [])
