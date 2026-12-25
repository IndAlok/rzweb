#!/usr/bin/env python3
"""puts what scripts/qualify.py has checked into a folder of its own, one report for each variant. it uploads nothing.
python3 scripts/release.py <folder of all releases> <reports of qualify.py>..."""
from argparse import ArgumentParser
from hashlib import sha256
from json import loads
from pathlib import Path
from shutil import copyfile
import tarfile
from tempfile import TemporaryDirectory
from zipfile import BadZipFile, ZipFile

repository = Path(__file__).resolve().parents[1]
NOTES = ['CHANGELOG.md', 'docs/support.md']
COMPARISON = 'native comparison and both clients'


def digest(path):
    with path.open('rb') as stream:
        return sha256(stream.read()).hexdigest()


def engine_in(archive):
    """the digest of the one engine manifest in it, after every file was read."""
    try:
        with ZipFile(archive) as files:
            if damaged := files.testzip():
                raise ValueError(f'{archive} is damaged at {damaged}')
            manifest, = (name for name in files.namelist() if name.split('/')[-1] == 'manifest.json')
            return sha256(files.read(manifest)).hexdigest()
    except (BadZipFile, FileNotFoundError) as error:
        raise ValueError(f'{archive}: {error}') from error


def plain(entry):
    entry.mtime = entry.uid = entry.gid = 0
    entry.uname = entry.gname = ''
    return entry


def collect(reports, target):
    """copies the files of one variant and returns its report."""
    report = loads((reports / 'report.json').read_text())
    if report['verdict'] not in ('good', 'incomplete'):
        raise ValueError(f'{reports} is {report["verdict"]}')
    engine = report['engine']
    name = f'{engine["version"]}-{engine["variant"]}'
    for file, kept in (('rizin-wasm.zip', f'rizin-wasm-{name}.zip'), ('rzweb-offline.zip', f'rzweb-offline-{name}.zip')):
        if engine_in(reports / file) != engine['manifest']:
            raise ValueError(f'{reports / file} holds another engine than the one that was checked')
        copyfile(reports / file, target / kept)
    for kind in ('json', 'md'):
        copyfile(reports / f'report.{kind}', target / f'report-{name}.{kind}')
    if any(part['name'] == COMPARISON and part['result'] == 'pass' for part in report['parts']):
        folder, = reports.glob('rzweb-reports.*')
        for file in ('inventory.json', 'differences.csv'):
            copyfile(folder / file, target / file.replace('.', f'-{name}.'))
        with tarfile.open(target / f'comparison-{name}.tar.xz', 'w:xz') as output:
            for path in sorted(folder.iterdir()):
                if path.is_file():
                    output.add(path, path.name, filter=plain)
    return report


def release(releases, folders):
    releases.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=releases, prefix='.new-') as staging:
        new = Path(staging, 'release')
        new.mkdir()
        found = [collect(folder, new) for folder in folders]
        engines = [report['engine'] for report in found]
        if len({engine['version'] for engine in engines}) > 1 or len({engine['variant'] for engine in engines}) < len(engines):
            raise ValueError('a release has one version of rizin and each variant once')
        for note in NOTES:
            copyfile(repository / note, new / Path(note).name)
        (new / 'SHA256SUMS').write_text(''.join(f'{digest(path)}  {path.name}\n' for path in sorted(new.iterdir())))
        target = releases / f'{engines[0]["version"]}-{sha256("".join(sorted(report["site"] for report in found)).encode()).hexdigest()[:12]}'
        # an earlier release stays as it is.
        if target.exists():
            raise ValueError(f'{target} exists')
        new.rename(target)
    return target, [f'{report["engine"]["variant"]}: {part["name"]}, {part["note"]}'
                    for report in found for part in report['parts'] if part['result'] == 'left out']


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('releases', type=Path)
    parser.add_argument('reports', type=Path, nargs='+')
    options = parser.parse_args()
    try:
        target, missing = release(options.releases, options.reports)
    except (OSError, ValueError) as error:
        raise SystemExit(f'no release: {error}')
    for line in missing:
        print('not checked', line)
    print(target)
