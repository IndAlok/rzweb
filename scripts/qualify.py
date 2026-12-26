#!/usr/bin/env python3
"""runs every check of a release on one engine package and one offline build, builds neither, and writes one report by gate.
python3 scripts/qualify.py <engine package> <offline build> <new folder for reports> --native <bin/rizin>"""
from argparse import ArgumentParser
from dataclasses import dataclass, field
from datetime import datetime, timezone
from glob import glob
from hashlib import sha256
from json import dumps, loads
from os import environ
from pathlib import Path
from platform import platform
from shutil import which
from subprocess import STDOUT, TimeoutExpired, run
from sys import executable
import tarfile
from time import monotonic

repository = Path(__file__).resolve().parents[1]
# the suites that also run without everything that an old version lacks, and that version in which browser.
OLD = {'chrome87': 'chromium', 'firefox78': 'firefox', 'safari14': 'webkit'}
OLD_SUITES = ['compat', 'workbench', 'code', 'data', 'library', 'console', 'recovery']
GATES = ['integrity', 'fidelity', 'responsiveness', 'recovery and accessibility', 'delivery']


@dataclass
class Part:
    name: str
    gate: str
    # a command, or a function that returns what it found and raises when that is wrong.
    does: object
    env: dict = field(default_factory=dict)
    # why it cannot run here.
    missing: str = ''


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def pair(engine, site):
    """the site has to hold this engine and no other."""
    found = list((site / 'runtime').glob('*/manifest.json'))
    if len(found) != 1:
        raise ValueError(f'the build holds {len(found)} engines')
    if digest(found[0]) != digest(engine / 'manifest.json'):
        raise ValueError('the build holds another engine than the package')
    assets = loads(found[0].read_text())['assets']
    for name in ('rizin.js', 'rizin.wasm'):
        if digest(found[0].with_name(name)) != assets[name]['sha256']:
            raise ValueError(f'{name} of the build is not the one of the package')
    return 'manifest ' + digest(found[0])


def browsers(chosen):
    """where the browsers are, by the names of the launcher."""
    # ubuntu gives the sandbox only to a browser of its packages, and chromium is not one of them.
    places = {'chromium': ('google-chrome', 'chromium', 'chromium-browser'), 'firefox': ('firefox', 'firefox-esr')}
    found = {name: next(filter(None, map(which, names)), None) for name, names in places.items()}
    found['webkit'] = next(iter(glob('/usr/lib/*/webkit2gtk-4.1/MiniBrowser')), None)
    return found | dict(item.split('=', 1) for item in chosen)


def parts(options, reports):
    python, site, engine = executable, options.site, options.engine
    native = options.native and options.native.parent.parent / 'share/rizin'
    no_native = '' if native else 'needs --native'
    samples = {'RZWEB_FIXTURES': str(reports / 'samples/files'), 'RZWEB_CONTAINERS': str(reports / 'samples/containers')}
    yield Part('the build holds this engine', 'delivery', lambda: pair(engine, site))
    yield Part('engine package', 'integrity', [python, options.rzwasi / 'verify_runtime.py', engine, reports / 'rizin-wasm.zip', *(['--native-data', native] if native else [])])
    yield Part('archive of the build', 'delivery', [python, 'scripts/package-offline.py', reports / 'rzweb-offline.zip', site])
    yield Part('lint', 'integrity', ['npm', 'run', 'lint'])
    yield Part('types', 'integrity', ['npm', 'run', 'typecheck'])
    yield Part('native comparison and both clients', 'fidelity', ['npm', 'run', 'test:native'], {
        'RZWASI_DIR': str(options.rzwasi), 'RZWEB_NATIVE': str(options.native), 'RZWEB_WASM_DIR': str(engine), 'TMPDIR': str(reports),
        **({'RZWEB_OLDER_WASM_DIR': str(options.older_engine)} if options.older_engine else {})}, no_native)
    for name, program in options.programs.items():
        here = {'RZWEB_BROWSER': name, 'RZWEB_BROWSER_BIN': program or '', 'RZWEB_DIST': str(site), **samples}
        missing = '' if program else f'no {name} on this computer'
        yield Part(f'{name}: page suites', 'recovery and accessibility',
                   [python, 'scripts/run-suites.py', name, '--logs', reports / name], here, missing)
        for version in (version for version, browser in OLD.items() if browser == name):
            yield Part(f'{name}: suites as {version}', 'recovery and accessibility',
                       [python, 'scripts/run-suites.py', name, *OLD_SUITES, '--logs', reports / version], here | {'RZWEB_OLD': version}, missing)
        yield Part(f'{name}: 50 tabs', 'recovery and accessibility', [python, 'scripts/test-offline.py'], here | {'RZWEB_TAB_CYCLES': '50'}, missing)
        yield Part(f'{name}: upgrade of the build before', 'delivery', [python, 'scripts/test-offline-upgrade.py'],
                   here | {'RZWEB_OFFLINE_TEST_DIST': str(site), 'RZWEB_OFFLINE_UPGRADE_FROM': str(options.earlier)},
                   missing or ('' if options.earlier else 'needs --earlier'))
        yield Part(f'{name}: projects of the published build', 'integrity', [python, 'scripts/test-migration.py'],
                   here | {'RZWEB_RELEASED_DIST': str(options.released)}, missing or ('' if options.released else 'needs --released'))
        yield Part(f'{name}: a project to the server and back', 'fidelity', [python, 'scripts/run-suites.py', name, 'exchange', '--logs', reports / name],
                   here | {'RZWEB_NATIVE': str(options.native), 'RZWEB_WASM_DIR': str(engine)}, missing or no_native)
        for kind, runs in (('BENCH', 'benchmark'), ('LATENCY', 'latency')):
            yield Part(f'{name}: {runs}', 'responsiveness', [python, 'scripts/test-offline.py'],
                       here | {f'RZWEB_{kind}_RUNS': '20', 'RZWEB_NATIVE': str(options.native), 'RZWEB_BENCH_RESULT': str(reports / f'{name}-{runs}.json')},
                       missing or no_native)


def check(part, log, limit):
    if part.missing:
        return 'left out', part.missing
    if callable(part.does):
        try:
            return 'pass', part.does()
        except (OSError, ValueError, KeyError) as error:
            return 'failed', str(error)
    with log.open('w') as output:
        try:
            code = run([str(word) for word in part.does], cwd=repository, env=environ | part.env, stdout=output, stderr=STDOUT, timeout=limit).returncode
        except TimeoutExpired:
            return 'failed', f'no end after {limit} s'
        except OSError as error:
            return 'failed', str(error)
    lines = [line.strip() for line in log.read_text(errors='replace').splitlines() if line.strip()]
    # a suite says itself what it could not check.
    without = [line for line in lines if line.startswith('left out')]
    if code:
        return 'failed', next((line for line in lines if line.startswith(('failed', 'not ok', 'FAIL'))), lines[-1] if lines else f'exit {code}')
    return 'pass', '; '.join(without)


def verdict(rows):
    results = [row['result'] for row in rows]
    return 'not good' if 'failed' in results else 'incomplete' if 'left out' in results or not rows else 'good'


def table(report):
    cell = lambda text: str(text).replace('|', '\\|').replace('\n', ' ')[:200]
    lines = [f'# {report["verdict"]}: rizin {report["engine"]["version"]} {report["engine"]["variant"]}, build {report["site"]}', '',
             f'manifest {report["engine"]["manifest"]}, {report["host"]}, {report["began"]}', '']
    for gate in GATES:
        rows = [row for row in report['parts'] if row['gate'] == gate]
        if rows:
            lines += [f'## {gate}: {verdict(rows)}', '', '| part | result | seconds | note | log |', '| --- | --- | --- | --- | --- |']
            lines += [f'| {row["name"]} | {row["result"]} | {row["seconds"]} | {cell(row["note"])} | {row["log"]} |' for row in rows] + ['']
    return '\n'.join(lines)


def qualify(chosen, report, reports, limit):
    """runs all of them, whatever the ones before found, and writes the report after each."""
    for number, part in enumerate(chosen, 1):
        log = reports / f'{number:02}-{"-".join(part.name.replace(":", "").split())}.log'
        began = monotonic()
        result, note = check(part, log, limit)
        report['parts'].append(dict(name=part.name, gate=part.gate, result=result, seconds=round(monotonic() - began), note=note,
                                    log=log.name if log.exists() else ''))
        report['verdict'] = verdict(report['parts']) if number == len(chosen) else 'not finished'
        (reports / 'report.json').write_text(dumps(report, indent=2) + '\n')
        (reports / 'report.md').write_text(table(report))
        print(f'{result:9} {part.name}, {report["parts"][-1]["seconds"]} s', note and '\n    ' + note[:300], flush=True)
    return report['verdict']


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    folder = lambda text: Path(text).resolve(strict=True)
    parser.add_argument('engine', type=folder)
    parser.add_argument('site', type=folder)
    parser.add_argument('reports', type=Path)
    parser.add_argument('--native', type=folder, help='bin/rizin of the native release, with the session driver beside it')
    parser.add_argument('--rzwasi', type=folder, default=repository.parent / 'rzwasi')
    parser.add_argument('--earlier', type=folder, help='the offline build before this one')
    parser.add_argument('--released', type=folder, help='the offline build that people have now')
    parser.add_argument('--older-engine', type=folder, help='an engine package of another rizin version')
    parser.add_argument('--browser', action='append', default=[], metavar='NAME=PROGRAM', help='where chromium, firefox or webkit is')
    parser.add_argument('--only', nargs='+', default=[], help='parts whose name holds one of these words')
    parser.add_argument('--limit', type=int, default=6 * 3600, help='seconds for a part')
    options = parser.parse_args()
    options.programs = browsers(options.browser)
    reports = options.reports.resolve()
    reports.mkdir(parents=True)
    with tarfile.open(repository / '.github/samples.tar.xz') as samples:
        samples.extractall(reports / 'samples', filter='data')
    manifest = loads((options.engine / 'manifest.json').read_text())
    report = dict(schema=1, verdict='not finished', began=datetime.now(timezone.utc).isoformat(timespec='seconds'), host=platform(),
                  engine=dict(version=manifest['version'], variant=manifest['variant'], manifest=digest(options.engine / 'manifest.json')),
                  site=(options.site / 'VERSION').read_text().strip(), parts=[])
    chosen = list(parts(options, reports))
    for part in chosen:
        if options.only and not any(word in part.name for word in options.only):
            part.missing = 'not chosen'
    result = qualify(chosen, report, reports, options.limit)
    print(f'{result}: {reports / "report.md"}')
    # 2 says that nothing failed and something is missing.
    raise SystemExit({'good': 0, 'incomplete': 2}.get(result, 1))
