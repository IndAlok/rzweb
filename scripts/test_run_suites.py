"""a browser that hangs is ended and started once more, a check that fails is not."""
import unittest
from contextlib import redirect_stdout
from importlib.util import module_from_spec, spec_from_file_location
from io import BytesIO, StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError, URLError


def load(name):
    spec = spec_from_file_location(name.replace('-', '_'), Path(__file__).with_name(name + '.py'))
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


suites, pictures = load('run-suites'), load('pictures')
STUCK = 'not ok a click (60.0 s): no dialog (the browser draws nothing, its page is visible)\nsafari does not close: timed out\n'


class StuckBrowser(unittest.TestCase):
    def play(self, *turns, suite='lifecycle'):
        """each turn is the code and the words of one start of the launcher."""
        left = list(turns)

        def launcher(_, stdout, **more):
            code, words = left.pop(0)
            stdout.write(words)
            return SimpleNamespace(returncode=code)

        with TemporaryDirectory() as folder, redirect_stdout(StringIO()) as said:
            with patch.multiple(suites, create=True, run=launcher, logs=Path(folder), options=SimpleNamespace(browser='safari', limit=1)):
                good = suites.start((suite, 1, 1))[0]
            kept = sorted(path.name for path in Path(folder).iterdir())
        self.assertFalse(left, 'a start is missing')
        return good, kept, said.getvalue()

    def test_a_stuck_browser_is_started_once_more(self):
        good, kept, said = self.play((1, STUCK), (0, 'ok a click (0.1 s)\n'))
        self.assertTrue(good)
        self.assertEqual(kept, ['lifecycle-1.log', 'lifecycle-1.stuck.log'])
        self.assertIn('once more    lifecycle 1/1  safari does not close: timed out', said)
        self.assertFalse(self.play((1, STUCK), (1, STUCK))[0])

    def test_a_failed_check_is_not_repeated(self):
        good, kept, _ = self.play((1, 'not ok a click (60.0 s): no dialog\n'))
        self.assertFalse(good)
        self.assertEqual(kept, ['lifecycle-1.log'])
        self.assertTrue(self.play((0, 'ok a click (0.1 s)\nsafari does not close: timed out\n'))[0])

    def test_a_check_counts_behind_the_words_of_chrome(self):
        noise = 'Created TensorFlow Lite XNNPACK delegate for CPU.'
        for words, good in ((noise + 'ok a click (0.1 s)', True), (noise, False), (noise + 'not ok a click (0.1 s): (0.2 s)', False)):
            self.assertEqual(self.play((0, words + '\n'), suite='reload')[0], good, words)

    def test_only_the_safari_of_a_test_machine_is_killed(self):
        ended = []
        with patch.multiple(pictures, safari=lambda *_: (_ for _ in ()).throw(TimeoutError('timed out')), run=ended.append), redirect_stdout(StringIO()):
            with patch.dict(pictures.environ, {'CI': ''}):
                pictures.close_safari('/1')
            self.assertEqual(ended, [])
            with patch.dict(pictures.environ, {'CI': 'true'}):
                pictures.close_safari('/1')
        self.assertEqual(ended, [['pkill', '-KILL', '-x', 'Safari']])

    def test_a_browser_that_does_not_open_is_ended_too(self):
        refused = URLError(ConnectionRefusedError())
        for first, times in ((lambda: HTTPError('', 500, 'Internal Server Error', {}, BytesIO(b'it is paired already')), 1), (lambda: TimeoutError('timed out'), 1), (lambda: refused, 0)):
            answers, ended = [first(), {'sessionId': '7'}, None, None], []

            def safari(*_, **more):
                answer = answers.pop(0)
                if isinstance(answer, OSError):
                    raise answer
                return answer

            with patch.multiple(pictures, safari=safari, run=ended.append, sleep=lambda _: None), patch.dict(pictures.environ, {'CI': 'true'}), redirect_stdout(StringIO()) as said:
                self.assertEqual(pictures.open_safari('', 1, 1), '/7')
            self.assertEqual(ended, [['pkill', '-KILL', '-x', 'Safari']] * times)
            self.assertEqual('it is paired already' in said.getvalue(), 'does not open: HTTP' in said.getvalue())
            self.assertEqual(said.getvalue().count('safari does not open'), times)
        with patch.multiple(pictures, safari=lambda *_, **more: (_ for _ in ()).throw(TimeoutError('timed out')), run=lambda _: None, sleep=lambda _: None), redirect_stdout(StringIO()):
            self.assertRaises(TimeoutError, pictures.open_safari, '', 1, 1)


if __name__ == '__main__':
    unittest.main()
