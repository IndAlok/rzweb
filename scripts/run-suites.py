#!/usr/bin/env python3
# runs the page suites in parts and prints a table of what failed.
# needs a built page (RZWEB_DIST, npm run build:offline), RZWEB_FIXTURES and RZWEB_CONTAINERS.
import re
from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor
from json import dumps
from os import environ
from pathlib import Path
from shutil import which
from subprocess import STDOUT, TimeoutExpired, run
from sys import executable
from time import monotonic

root = Path(__file__).resolve().parent.parent
# parts that stay below ten minutes on a slow machine, all others are one.
PARTS = dict(frame=2, console=2, data=2, metadata=2, analysis=2, formats=2, scripts=2, graphs=2, companions=2, navigation=3, page=3, code=3, library=3, panels=4, walk=7, menus=2, buttons=3, commands=4)
# these are started by a switch of the launcher, the others are files with named checks.
# policy is a site with the content policy of the readme, plain one that sends neither the headers nor all types right,
# dev the dev server.
SWITCHES = {'policy': {'RZWEB_WITHOUT': 'policy'}, 'plain': {'RZWEB_WITHOUT': 'isolation,types'},
            'plain-recovery': {'RZWEB_WITHOUT': 'isolation,types', 'RZWEB_RECOVERY': '1'}, 'dev': {'RZWEB_DEV': '1'}} | dict(
    offline={}, exchange={'RZWEB_EXCHANGE': '1'}, workbench={'RZWEB_WORKBENCH': '1'}, recovery={'RZWEB_RECOVERY': '1'}, lifecycle={'RZWEB_TAB_CYCLES': '10'},
    contrast={'RZWEB_WORKBENCH': '1', 'RZWEB_CONTRAST': '1', 'RZWEB_SUITE': 'scripts/test-contrast.mjs'})
# a file is a suite when it says how to start it alone.
SUITES = list(dict.fromkeys([*SWITCHES, *(path.stem[5:] for path in sorted((root / 'scripts').glob('test-*.mjs'))
                                         if f'RZWEB_SUITE=scripts/{path.name}' in path.read_text())]))
# what a file with checks is meant for.
PLACES = dict(online={'RZWEB_ONLINE': '1'}, link={'RZWEB_LINK': '1'}, restricted={'RZWEB_WITHOUT': 'all'}, translate={'RZWEB_TRANSLATE': 'fonts'}, memory={'RZWEB_MEMORY_MAX': '2048M'}, phone={'RZWEB_WINDOW': '390x844'})
# a check can also stand behind a condition or in a loop.
CHECK = re.compile(r"""\bcheck(?:Sample)?\((?!name, run\b)(?:(?:'[^']*', )?(?:'([^']+)'|`([^`]+)`|"([^"]+)")|)""")


def jobs(names):
    if not names and not (root / 'node_modules/vite').exists():
        print('left out dev: the dev server needs npm ci', flush=True)
        SUITES.remove('dev')
    if not names and (not which('systemd-run') or run(['systemd-run', '--user', '--scope', '--quiet', 'true'], capture_output=True).returncode):
        print('left out memory: this system cannot limit the memory of a browser', flush=True)
        SUITES.remove('memory')
    if not names and environ.get('RZWEB_OLD'):
        # the oldest browsers have no colours of the system, and the dev server is for new ones.
        SUITES[:] = [name for name in SUITES if name not in ('contrast', 'dev')]
    # webkit has no colours of the system here and no small window, online needs a page that knows the address of its server, link needs a built mcp, exchange that and native rizin, and the pictures of views are for a person.
    for name in names or [name for name in SUITES if name not in ('online', 'link', 'exchange', 'views') and (name not in ('contrast', 'phone') or options.browser in ('chromium', 'firefox'))]:
        name, _, part = name.partition(':')
        if name not in SUITES:
            raise SystemExit(f'no suite {name}, there are {" ".join(SUITES)}')
        count = PARTS.get(name, 1)
        yield from [(name, *map(int, part.split('/')))] if part else [(name, k, count) for k in range(1, count + 1)]


def checks(name, part, count):
    """a part of a suite, and the names of its checks."""
    text = (root / f'scripts/test-{name}.mjs').read_text()
    found = [a or b or c for a, b, c in CHECK.findall(text)]
    if not all(found):
        raise SystemExit(f'test-{name}.mjs has a check without a name that can be read here')
    size = -(-len(found) // count)
    found = found[(part - 1) * size:part * size]
    return found, text if count == 1 else f'globalThis.only = {dumps(found)};\n{text}'


def start(job):
    name, part, count = job
    log = logs / f'{name}-{part}.log'
    env = {**PLACES.get(name, {}), **environ, 'RZWEB_BROWSER': options.browser, 'RZWEB_LIMIT': str(options.limit), 'RZWEB_PICTURES': str(log.with_suffix('')), **SWITCHES.get(name, {})}
    names = []
    if name not in SWITCHES:
        suite = logs / f'{name}-{part}.mjs'
        names, text = checks(name, part, count)
        suite.write_text(text)
        env['RZWEB_SUITE'] = str(suite)
        if name != 'panels':
            env['RZWEB_WORKBENCH'] = '1'
        # only firefox takes a limit, and one check fills the space that is left.
        if name == 'library' and options.browser == 'firefox':
            env['RZWEB_SITE_LIMIT'] = '200'
    # a display of its own for each window, because a page without the focus closes its lists and menus.
    screen = ['xvfb-run', '-a', '-s', '-screen 0 1600x1000x24'] if options.browser == 'webkit' and which('xvfb-run') else []
    began = monotonic()
    with log.open('w') as output:
        try:
            # the launcher keeps to the limit itself, and still has to start and to close the browser.
            code = run([*screen, executable, 'scripts/test-offline.py'], cwd=root, env=env, stdout=output, stderr=STDOUT, timeout=options.limit + 180).returncode
        except TimeoutExpired:
            code = 'no end'
    lines = log.read_text(errors='replace').splitlines()
    failed = [line[:300] for line in lines if line.startswith(('not ok', 'FAIL', 'Error', 'picture', 'no picture', 'no end', 'the browser')) or ':FATAL:' in line]
    passed = sum(line.startswith('ok') for line in lines)
    without = [line[:300] for line in lines if line.startswith('left out')]
    if code == 0 and passed + len(without) < len(names):
        code = f'only {passed} of {len(names)} checks ran'
    result = 'pass' if code == 0 else f'failed ({code})'
    print(f'{result:12} {name} {part}/{count}  {passed} checks, {monotonic() - began:.0f} s', *without, *failed, sep='\n    ', flush=True)
    return code == 0, name, part, count, passed, round(monotonic() - began), without + failed


if __name__ == '__main__':
    parser = ArgumentParser()
    parser.add_argument('browser', choices=['chromium', 'firefox', 'webkit', 'safari'])
    parser.add_argument('suites', nargs='*', help='all of them, or names like page or page:2/3')
    parser.add_argument('--share', default='1/1', help='k/n runs every n-th part, beginning with k')
    parser.add_argument('--at-once', type=int, default=1)
    parser.add_argument('--limit', type=int, default=900, help='seconds for a part')
    parser.add_argument('--logs', default='suite-logs')
    options = parser.parse_args()
    logs = Path(options.logs).resolve()
    logs.mkdir(parents=True, exist_ok=True)
    share, shares = map(int, options.share.split('/'))
    with ThreadPoolExecutor(options.at_once) as pool:
        results = list(pool.map(start, list(jobs(options.suites))[share - 1::shares]))
    if environ.get('GITHUB_STEP_SUMMARY'):
        with open(environ['GITHUB_STEP_SUMMARY'], 'a') as summary:
            print(f'| {options.browser} | checks | seconds | result |\n| --- | --- | --- | --- |', file=summary)
            for good, name, part, count, passed, seconds, failed in results:
                text = '<br>'.join(['pass'] * good + [line.replace('|', '\\|') for line in failed]) or 'no result'
                print(f'| {name} {part}/{count} | {passed} | {seconds} | {text} |', file=summary)
    raise SystemExit(not all(good for good, *_ in results))
