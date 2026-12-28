"""results are found in files and logs, and the tables show each one in its place."""
from contextlib import redirect_stdout
from io import StringIO
from json import dumps
from pathlib import Path
from sys import path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

path.insert(0, str(Path(__file__).parent))
import measure  # noqa: E402

PLACE = dict(cpu='AMD EPYC 7763 64-Core Processor', cores=4, memoryGiB=16, system='Linux')
CHROME = 'Mozilla/5.0 Chrome/159.0.0.0 Safari/537.36'


def result(name, part, **more):
    build = dict(commit='c' * 40, version='0.9.1', page='p' * 64, engine={'manifest.json': 'e' * 64})
    return dict(name=name, part=part, label='chromium', day='2026-12-26', build=build, machine=PLACE, browser=CHROME, **more)


def compared(which, turn, **stats):
    samples = [dict(sizeMiB=10, stats={name: dict(median=value, p95=value + 5, runs=20) for name, value in stats.items()})]
    return result(f'chromium-10-{turn}-{which}', 'compare', which=which, round=turn, samples=samples)


class Measure(TestCase):
    def test_digest_follows_the_files(self):
        with TemporaryDirectory() as folder:
            page = Path(folder)
            (page / 'engine').mkdir()
            (page / 'engine/manifest.json').write_text('{}')
            (page / 'engine/VERSION').write_text('0.9.1 of a day\n')
            (page / 'index.html').write_text('one')
            first = measure.build_of(page, 'abc')
            (page / 'index.js.map').write_text('a map is not served')
            self.assertEqual(measure.build_of(page, 'abc'), first)
            self.assertEqual((first['commit'], first['version'], list(first['engine'])), ('abc', '0.9.1', ['manifest.json']))
            (page / 'index.html').write_text('two')
            second = measure.build_of(page, 'abc')
            self.assertNotEqual(second['page'], first['page'])
            self.assertEqual(second['engine'], first['engine'])

    def test_results_of_files_and_logs(self):
        with TemporaryDirectory() as folder:
            (Path(folder) / 'deep').mkdir()
            (Path(folder) / 'deep/a.json').write_text(dumps(result('a', 'files')))
            (Path(folder) / 'other.json').write_text('{"tool": 1}')
            (Path(folder) / 'job.log').write_text('start\n2026-12-26T01:02:03Z RESULT ' + dumps(result('b', 'files')) + '\nend\n')
            self.assertEqual(sorted(row['name'] for row in measure.rows_below(Path(folder))), ['a', 'b'])

    def test_table_of_two_builds(self):
        rows = [compared('before', 1, open=900), compared('after', 1, open=800), compared('before', 2, open=1000), compared('after', 2, open=700, search=5)]
        text = measure.tables(rows)
        self.assertIn('**Chrome 159, chromium**, 2026-12-26, 20 runs in each of 2 rounds', text)
        self.assertIn('| open | 1,000 / 1,005 → 700 / 705 |', text)
        self.assertIn('| search the whole file | none → 5.0 / 10 |', text)
        self.assertIn('- 10 MiB: AMD EPYC 7763, 4 cores, 16 GiB, Linux', text)

    def test_table_names_stages_size_and_memory(self):
        before, after = compared('before', 1, open=900, deepStageAndRefresh=700), compared('after', 1, open=800, basicStage=100, deepStageAndRefresh=70, checkpointBytes=1_500_000)
        after['memory'] = [dict(step='10 MiB run 1', peak='1 MiB PSS across 9 processes', afterClose='1 MiB PSS across 9 processes'),
                           dict(step='10 MiB run 20', peak='1300.4 MiB PSS across 9 processes', afterClose='PSS unavailable')]
        text = measure.tables([before, after])
        self.assertIn('| its third, `aaaa`, with the lists | none → 70 / 75 |', text)
        self.assertIn('| a saved project | unknown → 1.50 MB |', text)
        self.assertIn('| the most memory of the whole browser, last run | unknown → 1,300 MiB |', text)
        self.assertIn('| its memory after the file is closed | unknown → unknown |', text)

    def test_table_of_the_page(self):
        def stat(value, runs=20): return dict(median=value, p95=value + 1, runs=runs)
        stats = {'openFunction feedback': stat(20), 'other file busy: openFunction feedback': stat(30, 4), 'openFile longest gap': stat(40, 1)}
        traffic = dict(openFunction=dict(sent=dict(values=141, buffers=0), received=dict(values=13_000, buffers=5), fetched=0, stored=None))
        row = result('webkit-page', 'page', samples=[dict(sizeMiB=1, stats=stats, traffic=traffic), dict(blocks=3001, stats={'openGraph open': stat(600, 1)})], warnings=['1 MiB: slow'])
        text = measure.tables([{**row, 'browser': 'Mozilla/5.0 (X11; Linux x86_64) Version/60.5 Safari/605.1.15'}])
        for line in ('**WebKitGTK, chromium**', '| a function answers the click | 20 / 21 |', '| a function answers the click, while another file is analyzed | 30 / 31 (4 runs) |',
                     '| longest pause while a file opens | 40 |', '| a function | 141, 13,005, 0, unknown |', '| a graph with 3,001 blocks | ms, median / 95th percentile |',
                     '- over budget: 1 MiB: slow'):
            self.assertIn(line, text)

    def test_table_of_many_files(self):
        stat = dict(median=100, p95=120, runs=50)
        text = measure.tables([result(f'chromium-{part}', part, cycles=50, requests=300, created=52, live=0, openMs=stat, switchMs=stat, closeMs=stat,
                                      cycleMemory={'10': '600 MiB', '50': '610 MiB'}) for part in ('less', 'leak')])
        self.assertIn('| Chrome 159, 2 GiB for the browser | 50 | 300 | 0 | 100 / 120 | 100 / 120 | 100 / 120 | 600 MiB | 610 MiB |', text)
        self.assertIn('| Chrome 159, workers kept on purpose | 50 | 300 | 52 | 100 / 120 |', text)

    def test_leak_that_nobody_sees_fails(self):
        with TemporaryDirectory() as folder:
            def suite(printed, code):
                def start(*_, env, **__):
                    Path(env['RZWEB_BENCH_RESULT']).write_text('{}')
                    return SimpleNamespace(stdout=iter(printed), returncode=code)
                return start

            class Started:
                def __init__(self, process): self.process = process
                def __enter__(self): return self.process
                def __exit__(self, *_): return False

            def run(printed, code, leak):
                with patch.object(measure, 'options', SimpleNamespace(out=Path(folder), browser='chromium'), create=True), \
                        patch.object(measure, 'Popen', lambda *args, **more: Started(suite(printed, code)(*args, **more))), redirect_stdout(StringIO()):
                    return measure.measured('leak', Path(folder), {}, leak)

            self.assertEqual(run(['memory grew from 1 to 2\n'], 1, True), {})
            with self.assertRaisesRegex(SystemExit, 'did not see it'):
                run(['all is well\n'], 0, True)
            with self.assertRaisesRegex(SystemExit, 'failed'):
                run(['memory grew from 1 to 2\n'], 1, False)
