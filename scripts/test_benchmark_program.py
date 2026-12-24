"""the benchmark programs have the promised length and contents."""
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from unittest import TestCase

from scripts.benchmark_program import ENDING, MIB, build


class BenchmarkProgram(TestCase):
    def test_grows(self):
        with TemporaryDirectory() as folder:
            counts = {}
            for size in (1, 3):
                program = Path(folder) / str(size)
                declared = build(program, size)
                data = program.read_bytes()
                self.assertEqual(len(data), size * MIB)
                self.assertEqual((data[:4], data[-16:]), (b'\x7fELF', ENDING))
                symbols = run(['nm', '--defined-only', program], check=True, capture_output=True, text=True).stdout
                functions = sum(line.split()[2].startswith('work') for line in symbols.splitlines())
                self.assertEqual(functions, declared['functions'])
                self.assertEqual(data.count(b' of the benchmark, checked by ') + data.count(b' from the log, unchecked\0'),
                                 declared['strings'])
                counts[size] = functions
            self.assertGreater(counts[3], 2 * counts[1])
