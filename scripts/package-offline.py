"""Archive just the release resources and static hosting rules."""
from hashlib import sha256
import json
from pathlib import Path
import sys
from tempfile import NamedTemporaryFile
from zipfile import ZipInfo, ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1] / 'dist'


def add_file(output, source, name):
    # a fixed time and mode, so the same files make the same archive.
    from shutil import copyfileobj
    info = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
    info.create_system = 3
    info.external_attr = 0o100644 << 16
    info.compress_type = ZIP_DEFLATED
    with source.open('rb') as reader, output.open(info, 'w') as writer:
        copyfileobj(reader, writer)


def release_resources(worker):
    release, line, source = worker.decode('utf-8').split('\n', 2)
    prefix = 'const resources = '
    if not line.startswith(prefix) or not line.endswith(';'):
        raise ValueError('invalid resource declaration')
    encoded = line[len(prefix):-1]
    digest = sha256((encoded + source).encode('utf-8')).hexdigest()
    if release.startswith(f'const release = "rzweb-offline-{digest}/'):
        raise ValueError('this build is for a folder of a site. the package needs one without --base')
    if release != f'const release = "rzweb-offline-{digest}";':
        raise ValueError('inconsistent offline release identifier')
    resources = json.loads(encoded)
    if not isinstance(resources, dict):
        raise ValueError('invalid resource inventory')
    for path in resources:
        parts = path.split('/')
        if (parts[0] or len(parts) < 2 or any(p in ('', '.', '..') for p in parts[1:])
                or '\\' in path or path in ('/offline.js', '/_headers', '/_redirects')):
            raise ValueError(f'invalid resource path {path}')
    return resources


def package(target, root=root):
    worker = (root / 'offline.js').read_bytes()
    resources = release_resources(worker)
    if not {'/index.html', '/manifest.webmanifest', '/register-offline.js'} <= resources.keys():
        raise ValueError('missing offline shell')
    if '/licenses.txt' not in resources:
        raise ValueError('missing licenses of the app')
    # the offline copy of a browser keeps these only after their first use.
    later = sorted({f'runtime/data/{file["sha256"]}' for path in resources if path.endswith('/manifest.json')
                    for file in json.loads((root / path[1:]).read_bytes()).get('later', {}).values()})
    with NamedTemporaryFile(dir=target.parent, delete=False) as temp:
        staging = Path(temp.name)
    try:
        with ZipFile(staging, 'w', ZIP_DEFLATED) as archive:
            for name in ['offline.js', '_headers', '_redirects', *(p[1:] for p in resources), *later]:
                add_file(archive, root / name, name)
        with ZipFile(staging) as archive:
            if archive.read('offline.js') != worker:
                raise ValueError('offline release changed during packaging')
            if archive.testzip() is not None:
                raise ValueError('ZIP integrity error')
            for path, expected in resources.items():
                if sha256(archive.read(path[1:])).hexdigest() != expected:
                    raise ValueError(f'inconsistent offline resource {path}')
            manifests = [n for n in archive.namelist() if n.endswith('/manifest.json')]
            if len(manifests) != 1:
                raise ValueError('expected one runtime')
            manifest = json.loads(archive.read(manifests[0]))
            for name in ('rizin.js', 'rizin.wasm', 'LICENSES.txt'):
                path = Path(manifests[0]).with_name(name).as_posix()
                asset = manifest['assets'].get(name) or manifest.get('licenses', {})
                if (resources.get('/' + path) != asset.get('sha256', '')
                        or archive.getinfo(path).file_size != asset['bytes']):
                    raise ValueError(f'inconsistent runtime asset {name}')
            for name in later:
                if sha256(archive.read(name)).hexdigest() != Path(name).name:
                    raise ValueError(f'inconsistent signatures {name}')
        staging.chmod(0o644)
        staging.replace(target)
        print(f'Verified {len(resources)} offline resources in {target}')
    finally:
        staging.unlink(missing_ok=True)


if __name__ == '__main__':
    package(Path(sys.argv[1]), Path(sys.argv[2]) if len(sys.argv) > 2 else root)
