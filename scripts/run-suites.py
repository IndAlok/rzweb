#!/usr/bin/env python3
# needs RZWEB_DIST (npm run build:offline), RZWEB_FIXTURES and RZWEB_CONTAINERS.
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
# parts stay below ten minutes on a slow machine.
PARTS = dict(frame=2, console=2, data=2, metadata=2, analysis=2, formats=2, scripts=2, graphs=2, companions=2, navigation=3, page=3, code=3, library=3, panels=4, walk=7, menus=2, buttons=3, commands=8)
# policy sends the guide's content policy, plain lacks headers and types, dev is the dev server.
SWITCHES = {'policy': {'RZWEB_WITHOUT': 'policy'}, 'plain': {'RZWEB_WITHOUT': 'isolation,types'},
            'plain-recovery': {'RZWEB_WITHOUT': 'isolation,types', 'RZWEB_RECOVERY': '1'}, 'dev': {'RZWEB_DEV': '1'}} | dict(
    offline={}, exchange={'RZWEB_EXCHANGE': '1'}, workbench={'RZWEB_WORKBENCH': '1'}, recovery={'RZWEB_RECOVERY': '1'}, lifecycle={'RZWEB_TAB_CYCLES': '10'},
    contrast={'RZWEB_WORKBENCH': '1', 'RZWEB_CONTRAST': '1', 'RZWEB_SUITE': 'scripts/test-contrast.mjs'})
# a file is a suite when it says how to start it alone.
SUITES = list(dict.fromkeys([*SWITCHES, *(path.stem[5:] for path in sorted((root / 'scripts').glob('test-*.mjs'))
                                         if f'RZWEB_SUITE=scripts/{path.name}' in path.read_text())]))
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
        # the oldest browsers lack system colours, and the dev server is for new ones.
        SUITES[:] = [name for name in SUITES if name not in ('contrast', 'dev')]
    # webkit has no system colours or small window here, online needs a server address, link a built mcp,
    # exchange also native rizin, and view pictures are for a person.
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
        # only firefox takes a limit, and one check fills the remaining space.
        if name == 'library' and options.browser == 'firefox':
            env['RZWEB_SITE_LIMIT'] = '200'
    # a display per window, since a page without focus closes its lists and menus.
    screen = ['xvfb-run', '-a', '-s', '-screen 0 1600x1000x24'] if options.browser == 'webkit' and which('xvfb-run') else []
    began = monotonic()
    for again in False, True:
        with log.open('w') as output:
            try:
                # the launcher enforces the limit itself and still has to start and close the browser.
                code = run([*screen, executable, 'scripts/test-offline.py'], cwd=root, env=env, stdout=output, stderr=STDOUT, timeout=options.limit + 300).returncode
            except TimeoutExpired:
                code = 'no end'
        lines = log.read_text(errors='replace').splitlines()
        stuck = next((line for line in lines if line.startswith(('the page gave no sign', 'safari does not '))), None)
        if again or not code or not stuck:
            break
        # the browser never reached the suite, or hung beyond its driver.
        print(f'once more    {name} {part}/{count}  {stuck}', flush=True)
        log.replace(log.with_suffix('.stuck.log'))
    failed = [line[:300] for line in lines if line.startswith(('not ok', 'FAIL', 'Error', 'picture', 'no picture', 'no end', 'the browser', 'the page gave')) or ':FATAL:' in line]
    # chrome can write a line of its own in front.
    passed = sum(line.startswith('ok') or bool(re.search(r'(?<!not )\bok .* \(\d+\.\d s\)$', line)) for line in lines)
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
