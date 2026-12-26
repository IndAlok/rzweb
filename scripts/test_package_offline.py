"""Exercise the release checks without a compiled engine."""
from hashlib import sha256
import json
from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory
from unittest import TestCase
from zipfile import ZipFile


package = run_path(str(Path(__file__).with_name('package-offline.py')))['package']


class OfflineArchive(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.output = self.root / 'release.zip'
        self.output.write_bytes(b'previous release')
        entry = lambda data: dict(bytes=len(data), sha256=sha256(data).hexdigest())
        # the app doesn't use the command line tools of an engine package.
        self.assets = {name: entry(name.encode()) for name in ('rizin.js', 'rizin.wasm', 'rz-bin.wasm')}
        self.licenses = entry(b'terms of the engine')
        self.later = {'sigdb/elf/x86/64/a.sig': entry(b'names')}
        self.signatures = self.root / 'runtime/data' / self.later['sigdb/elf/x86/64/a.sig']['sha256']
        self.signatures.parent.mkdir(parents=True)
        self.signatures.write_bytes(b'names')
        self.files = {
            '/index.html': b'index',
            '/licenses.txt': b'terms of the app',
            '/manifest.webmanifest': b'{}',
            '/register-offline.js': b'register',
            '/runtime/id/rizin.js': b'rizin.js',
            '/runtime/id/rizin.wasm': b'rizin.wasm',
            '/runtime/id/LICENSES.txt': b'terms of the engine',
        }
        for name in ('_headers', '_redirects'):
            (self.root / name).write_bytes(b'')
        self.build()

    def build(self, extra=None):
        self.files['/runtime/id/manifest.json'] = json.dumps(dict(assets=self.assets, licenses=self.licenses, later=self.later)).encode()
        resources = {}
        for path, data in self.files.items():
            target = self.root / path[1:]
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            resources[path] = sha256(data).hexdigest()
        if extra:
            resources[extra] = 'x'
        data = json.dumps(resources)
        source = 'self.test = true;'
        digest = sha256((data + source).encode()).hexdigest()
        self.worker = self.root / 'offline.js'
        self.worker.write_text(f'const release = "rzweb-offline-{digest}";\nconst resources = {data};\n{source}')

    def reject(self, reason):
        with self.assertRaisesRegex(ValueError, reason):
            package(self.output, self.root)
        self.assertEqual(self.output.read_bytes(), b'previous release')

    def test_signatures(self):
        package(self.output, self.root)
        with ZipFile(self.output) as archive:
            self.assertEqual(archive.read(self.signatures.relative_to(self.root).as_posix()), b'names')
        self.output.write_bytes(b'previous release')
        self.signatures.write_bytes(b'other')
        self.reject('inconsistent signatures')

    def test_reproducible(self):
        package(self.output, self.root)
        first = self.output.read_bytes()
        package(self.output, self.root)
        self.assertEqual(first, self.output.read_bytes())
        with ZipFile(self.output) as archive:
            self.assertEqual(archive.read('offline.js'), self.worker.read_bytes())
            self.assertEqual(len(archive.namelist()), len(self.files) + len(self.later) + 3)

    def test_changed_worker(self):
        self.worker.write_bytes(self.worker.read_bytes() + b'changed')
        self.reject('release identifier')

    def test_changed_file(self):
        (self.root / 'index.html').write_bytes(b'changed')
        self.reject('inconsistent offline resource')

    def test_wrong_size(self):
        self.assets['rizin.wasm']['bytes'] += 1
        self.build()
        self.reject('inconsistent runtime asset')

    def test_missing_licenses(self):
        app = self.files.pop('/licenses.txt')
        self.build()
        self.reject('licenses')
        self.files['/licenses.txt'] = app
        engine = self.files.pop('/runtime/id/LICENSES.txt')
        self.build()
        self.reject('LICENSES.txt')
        self.files['/runtime/id/LICENSES.txt'] = engine + b' changed'
        self.build()
        self.reject('LICENSES.txt')

    def test_invalid_names(self):
        for path in ('/../other', '//other', '/offline.js', '/_headers', '/dir\\name', 'relative'):
            with self.subTest(path=path):
                self.build(path)
                self.reject('invalid resource path')
