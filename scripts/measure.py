#!/usr/bin/env python3
"""measures a build against another one in turns on this machine and writes the tables.

measure.py programs <folder>                  makes the programs, once for every browser (needs RZWEB_NATIVE)
measure.py run <browser> <part> --after dist  part: compare (needs --before), page, files, less, leak
measure.py tables <folder>                    the tables of all results below the folder

RZWEB_BROWSER_BIN is the browser, RZWEB_BENCH_PROGRAMS the folder of the first command."""
from argparse import ArgumentParser
from hashlib import sha256
from json import dumps, loads
from os import cpu_count, environ
from pathlib import Path
from subprocess import PIPE, STDOUT, Popen, run
from sys import executable
import platform
import re

import benchmark_program

root = Path(__file__).resolve().parent.parent
SIZES = '1,10,50,100'
PAGE_SIZES = '1,10,50'
# what a person waits for, in the order of the work.
ACTIONS = dict(pageStart='the page takes a file', pageDrawn='the start page is drawn', warmStart='start of the engine from the cache', tabStart='start for a second file',
               open='open', page='first instructions', firstBytes='first bytes', lastBytes='last bytes', analysis='analysis', basicStage='its first stage, `aa`',
               fullStage='its second, `aaa`', deepStageAndRefresh='its third, `aaaa`, with the lists', lastRows='last functions of the list',
               seek='go to the last function', search='search the whole file', comment='add a comment', patch='change a byte', checkpoint='save',
               bundle='export the project', exportFile='export the program', close='close', reopen='open again',
               cancelAnswered='answer to a cancel', cancelStopped='the analysis stops after a cancel')
PAGE_ACTIONS = {'openFunction feedback': 'a function answers the click', 'openFunction open': 'a function is there', 'openAgain again': 'the same one again',
                'goToAddress again': 'go to an address', 'changeView again': 'another view', 'switchFile again': 'another file', 'scrollList feedback': 'scroll a list',
                'filterList feedback': 'filter a list', 'palette feedback': 'the palette opens', 'palette again': 'the palette finds a function', 'terminalKey feedback': 'a key in the terminal',
                'openNext open': 'one more file is opened', 'openNext code': 'its code is there', 'openFile longest gap': 'longest pause while a file opens',
                'analysis longest gap': 'longest pause during an analysis', 'longest gap': 'longest pause'}
TRAFFIC = dict(openFunction='a function', openAgain='the same one again', goToAddress='go to an address', changeView='another view', scrollList='scroll a list',
               filterList='filter a list', palette='the palette', terminalKey='a key in the terminal')
GRAPH = {'openGraph open': 'open', 'dragGraph whole frame': 'moved, all of it in sight', 'zoomGraph whole frame': 'zoomed, all of it in sight',
         'dragGraph read frame': 'moved, large enough to read', 'zoomGraph read frame': 'zoomed, large enough to read'}


def machine():
    name, memory = platform.processor(), None
    if platform.system() == 'Linux':
        name = re.search(r'model name\s*: (.+)', Path('/proc/cpuinfo').read_text())[1]
        memory = round(int(re.search(r'MemTotal:\s+(\d+)', Path('/proc/meminfo').read_text())[1]) / 2 ** 20)
    elif platform.system() == 'Darwin':
        name = run(['sysctl', '-n', 'machdep.cpu.brand_string'], stdout=PIPE, text=True).stdout.strip()
    return dict(cpu=name, cores=cpu_count(), memoryGiB=memory, system=platform.platform())


def build_of(folder, commit):
    """the digest of all files of a build, and the one of its engine."""
    files = sorted(path for path in folder.rglob('*') if path.is_file() and path.suffix != '.map')
    listed = ''.join(f'{sha256(path.read_bytes()).hexdigest()}  {path.relative_to(folder).as_posix()}\n' for path in files)
    engine = next((path for name in ('manifest.json', 'rizin.wasm') for path in files if path.name == name), None)
    version = next((path.read_text().split()[0] for path in files if path.name == 'VERSION'), None)
    return dict(commit=commit, version=version, page=sha256(listed.encode()).hexdigest(), engine={engine.name: sha256(engine.read_bytes()).hexdigest()})


def measured(name, build, settings, leak=False):
    result = options.out / f'{name}.json'
    result.unlink(missing_ok=True)
    env = {**environ, 'RZWEB_BROWSER': options.browser, 'RZWEB_DIST': str(build), 'RZWEB_BENCH_RESULT': str(result), **settings}
    lines = []
    with Popen([executable, 'scripts/test-offline.py'], cwd=root, env=env, stdout=PIPE, stderr=STDOUT, text=True, errors='replace') as process:
        for line in process.stdout:
            lines.append(line)
            if not line.startswith(('PASS', 'benchmark summary', 'latency ')) and not re.match(r'\[[\d:/.]+:(INFO|WARNING|ERROR)', line):
                print(line, end='', flush=True)
    grown = any(line.startswith('memory grew') for line in lines)
    if not result.exists():
        raise SystemExit(f'{name}: no result')
    if leak and not grown:
        raise SystemExit(f'{name}: workers were left over on purpose, and the limit of the memory did not see it')
    if process.returncode and not leak:
        raise SystemExit(f'{name}: failed')
    return loads(result.read_text())


def note(name, build, result, **more):
    """one line in the log for each result: a run without its files still has the numbers."""
    row = {'name': name, 'part': options.part, 'label': options.label or options.browser, 'machine': machine(), **more, **result, 'build': build}
    (options.out / f'{name}.json').write_text(dumps(row, indent=2) + '\n')
    print('RESULT ' + dumps(row), flush=True)


def measure():
    options.out.mkdir(parents=True, exist_ok=True)
    after = build_of(options.after, options.after_commit)
    if options.part != 'compare':
        settings = dict(page=dict(RZWEB_LATENCY_RUNS=str(options.runs), RZWEB_BENCH_SIZES=options.sizes or PAGE_SIZES), files=dict(RZWEB_TAB_CYCLES='50'),
                        less=dict(RZWEB_TAB_CYCLES='50', RZWEB_MEMORY_MAX='2G'), leak=dict(RZWEB_TAB_CYCLES='50', RZWEB_KEEP_WORKERS='1'))[options.part]
        name = f'{options.label or options.browser}-{options.part}'
        result = measured(name, options.after, settings, options.part == 'leak')
        note(name, after, result)
        if 'cycleMemory' in result and platform.system() == 'Linux' and not all(text[0].isdigit() for text in result['cycleMemory'].values()):
            raise SystemExit('the memory of the browser could not be read')
        return 0
    builds = dict(before=(options.before, build_of(options.before, options.before_commit)), after=(options.after, after))
    grown = 0
    for size in (options.sizes or SIZES).split(','):
        files = []
        for turn in range(options.rounds):
            # the second round begins with the other one.
            names = {which: f'{options.label or options.browser}-{size}-{turn + 1}-{which}' for which in builds}
            for which in list(builds)[::-1 if turn % 2 else 1]:
                folder, build = builds[which]
                note(names[which], build, measured(names[which], folder, dict(RZWEB_BENCH_RUNS=str(options.runs), RZWEB_BENCH_SIZES=size)), which=which, round=turn + 1)
            files += [options.out / f'{names[which]}.json' for which in ('before', 'after')]
        code = run(['node', 'scripts/compare-benchmark.mjs', *files], cwd=root).returncode
        if code > 1:
            raise SystemExit(f'{size} MiB: the rounds cannot be compared')
        grown |= code
    return grown


def rows_below(folder):
    """results as files, or as lines of a log."""
    rows = {}
    for path in sorted(folder.rglob('*')):
        if path.suffix == '.json':
            row = loads(path.read_text())
            if 'part' in row:
                rows[row['name']] = row
        elif path.suffix == '.log':
            for line in path.read_text(errors='replace').splitlines():
                if 'RESULT {' in line:
                    row = loads(line.split('RESULT ', 1)[1])
                    rows[row['name']] = row
    return list(rows.values())


def number(value):
    return f'{value:,.0f}' if value >= 10 else f'{value:.1f}'


def cell(stat):
    return '' if not stat else number(stat['median']) if stat.get('runs') == 1 else f'{number(stat["median"])} / {number(stat["p95"])}'


def memory(text):
    return f'{float(text.split()[0]):,.0f} MiB' if text and text[0].isdigit() else 'unknown'


def browser_name(agent):
    if 'Linux' in agent and 'Version/' in agent:
        return 'WebKitGTK'
    for name, pattern in (('Edge', r'Edg/(\d+)'), ('Chrome', r'Chrome/(\d+)'), ('Firefox', r'Firefox/(\d+)'), ('Safari', r'Version/([\d.]+)')):
        found = re.search(pattern, agent)
        if found:
            return f'{name} {found[1]}'
    return agent


def table(head, rows):
    return '\n'.join([f'| {" | ".join(head)} |', '|---|' + '---:|' * (len(head) - 1), *(f'| {" | ".join(row)} |' for row in rows)]) + '\n'


def place(row):
    cpu = re.sub(r'\((R|TM)\)|CPU|Processor|\d+-Core', '', row['machine']['cpu'])
    memory = f', {row["machine"]["memoryGiB"]} GiB' if row['machine']['memoryGiB'] else ''
    return f'{" ".join(cpu.split())}, {row["machine"]["cores"]} cores{memory}, {row["machine"]["system"]}'


def tables(rows):
    text = []
    builds = {row.get('which', 'after'): row for row in rows}
    for which, row in sorted(builds.items(), reverse=True):
        build = row['build']
        (kind, digest), = build['engine'].items()
        text.append(f'- {which}: commit `{build["commit"]}`, version {build["version"]}, page `{build["page"]}`, {kind} `{digest}`')
    compared = [row for row in rows if row['part'] == 'compare']
    for label in dict.fromkeys(row['label'] for row in compared):
        own = [row for row in compared if row['label'] == label]
        sizes = sorted({row['samples'][0]['sizeMiB'] for row in own})
        text.append(f'\n**{browser_name(own[-1]["browser"])}, {label}**, {own[-1]["day"]}, {own[-1]["samples"][0]["stats"]["open"]["runs"]} runs in each of {max(row["round"] for row in own)} rounds\n')
        cells = {(row['samples'][0]['sizeMiB'], row['which'], row['round']): dict(row['samples'][0]['stats']) for row in own}
        for stats in cells.values():
            if 'basicStage' not in stats:
                # 0.9.1 has one stage, and gives it the name of the last.
                stats.pop('deepStageAndRefresh', None)
        last = max(turn for *_, turn in cells)
        body = [[title, *(f'{cell(cells.get((size, "before", last), {}).get(name)) or "none"} → {cell(cells.get((size, "after", last), {}).get(name))}' for size in sizes)]
                for name, title in ACTIONS.items() if any(name in stats for stats in cells.values())]
        text.append(table(['ms, median / 95th percentile', *(f'{size} MiB' for size in sizes)], body))
        whole = {(row['samples'][0]['sizeMiB'], row['which'], row['round']): row for row in own}
        def both(read):
            return [' → '.join(read(whole[size, which, last]) if (size, which, last) in whole else 'none' for which in ('before', 'after')) for size in sizes]
        def held(row, when):
            return memory(row['memory'][-1][when] if row.get('memory') else '')
        body = [['a saved project', *both(lambda row: f'{row["samples"][0]["stats"]["checkpointBytes"]["median"] / 1e6:.2f} MB' if 'checkpointBytes' in row['samples'][0]['stats'] else 'unknown')],
                ['the most memory of the whole browser, last run', *both(lambda row: held(row, 'peak'))], ['its memory after the file is closed', *both(lambda row: held(row, 'afterClose'))]]
        text.append(table(['size', *(f'{size} MiB' for size in sizes)], body))
        text += [f'- {size} MiB: {place(next(row for row in own if row["samples"][0]["sizeMiB"] == size))}' for size in sizes]
    for row in (row for row in rows if row['part'] == 'page'):
        samples = [sample for sample in row['samples'] if sample.get('sizeMiB')]
        text.append(f'\n**{browser_name(row["browser"])}, {row["label"]}**, {row["day"]}, {place(row)}\n')
        def timed(stat):
            # an action is repeated only until the analysis is over.
            most = samples[0]['stats'].get('openFunction feedback', {}).get('runs', 0)
            return cell(stat) + (f' ({stat["runs"]} runs)' if stat and 1 < stat.get('runs', most) < most else '')
        body = [[title + more, *(timed(sample['stats'].get(prefix + name)) for sample in samples)]
                for prefix, more in (('', ''), ('same file busy: ', ', while it is analyzed'), ('other file busy: ', ', while another file is analyzed'))
                for name, title in PAGE_ACTIONS.items() if any(prefix + name in sample['stats'] for sample in samples)]
        text.append(table(['ms, median / 95th percentile', *(f'{sample["sizeMiB"]} MiB' for sample in samples)], body))
        body = [[TRAFFIC.get(name, name), *(', '.join('unknown' if value is None else f'{value:,.0f}' for value in (sum(sample['traffic'][name]['sent'].values()), sum(sample['traffic'][name]['received'].values()),
                                                              sample['traffic'][name]['fetched'], sample['traffic'][name]['stored'])) for sample in samples)]
                for name in samples[0]['traffic']]
        text.append(table(['bytes to the worker, from it, fetched, stored', *(f'{sample["sizeMiB"]} MiB' for sample in samples)], body))
        for graph in (sample for sample in row['samples'] if 'openGraph open' in sample['stats']):
            text.append(table([f'a graph with {graph["blocks"]:,} blocks', 'ms, median / 95th percentile'], [[title, cell(graph['stats'].get(name))] for name, title in GRAPH.items()]))
        text += [f'- over budget: {warning}' for warning in row['warnings']]
    cycled = [row for row in rows if 'cycleMemory' in row]
    if cycled:
        words = dict(files='', less=', 2 GiB for the browser', leak=', workers kept on purpose')
        # the page has ended all of them, the suite keeps them.
        body = [[f'{browser_name(row["browser"])}{words[row["part"]]}', str(row['cycles']), str(row['requests']), str(row['created'] if row['part'] == 'leak' else row['live']), *(cell(row[name]) for name in ('openMs', 'switchMs', 'closeMs')),
                 memory(row['cycleMemory'].get('10')), memory(row['cycleMemory'].get(str(row['cycles'])))] for row in cycled]
        text.append('\n' + table(['files one after the other', 'files', 'requests', 'workers left', 'open, ms', 'switch, ms', 'close, ms', 'memory after 10', 'at the end'], body))
        text += [f'- {row["label"]} {row["part"]}: {row["day"]}, {place(row)}' for row in cycled]
    return '\n'.join(text)


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    programs = commands.add_parser('programs')
    programs.add_argument('folder', type=Path)
    one = commands.add_parser('run')
    one.add_argument('browser', choices=['chromium', 'firefox', 'webkit', 'safari'])
    one.add_argument('part', choices=['compare', 'page', 'files', 'less', 'leak'])
    one.add_argument('--after', type=lambda text: Path(text).resolve(), required=True)
    one.add_argument('--after-commit')
    one.add_argument('--before', type=lambda text: Path(text).resolve())
    one.add_argument('--before-commit')
    one.add_argument('--sizes')
    one.add_argument('--runs', type=int, default=20)
    one.add_argument('--rounds', type=int, default=2)
    one.add_argument('--label', help='what the browser is called in the tables, like edge')
    one.add_argument('--out', type=lambda text: Path(text).resolve(), default=Path('measurements').resolve())
    made = commands.add_parser('tables')
    made.add_argument('folder', type=Path)
    options = parser.parse_args()
    if options.command == 'programs':
        options.folder.mkdir(parents=True, exist_ok=True)
        benchmark_program.prepare(options.folder, SIZES.split(','), environ['RZWEB_NATIVE'])
    elif options.command == 'tables':
        print(tables(rows_below(options.folder)))
    else:
        if options.part == 'compare' and not options.before:
            parser.error('compare needs --before')
        raise SystemExit(measure())
