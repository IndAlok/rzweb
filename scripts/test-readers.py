#!/usr/bin/env python3
"""Work the page with nothing but the keyboard while a real screen reader runs, and print what it says after each key.

test-readers.py orca|nvda|voiceover. the browser comes from RZWEB_BROWSER and RZWEB_BROWSER_BIN, NVDA is the portable nvda.exe.
orca needs a display and a bus of its own: dbus-run-session -- xvfb-run -s '-screen 0 1280x1000x24' python3 scripts/test-readers.py orca
no reader has a voice here, their words are taken from their logs."""
import ctypes
import json
import re
import sys
from ast import literal_eval
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from os import environ
from pathlib import Path
from subprocess import DEVNULL, Popen, run
from tempfile import mkdtemp
from threading import Thread
from time import monotonic, sleep

here = Path(__file__).resolve()
work = Path(mkdtemp())
log = work / 'speech.log'


def text():
    return log.read_text(encoding='utf-8', errors='replace') if log.exists() else ''


class Orca:
    ready = 'Starting Atspi main event loop|ORCA: Started|event loop'
    # the key by its number: xdotool holds alt for the f6 of newer layouts.
    names = dict(F6='72', Enter='Return', Down='Down', Up='Up', Left='Left', Right='Right', Tab='Tab', Escape='Escape', Space='space', Ctrl='ctrl', Shift='shift', Alt='alt')
    signs = {'`': 'grave', ',': 'comma', ';': 'semicolon', '/': 'slash'}

    def start(self):
        for name in ('ScreenReaderEnabled', 'IsEnabled'):
            run(['gdbus', 'call', '--session', '-d', 'org.a11y.Bus', '-o', '/org/a11y/bus', '-m', 'org.freedesktop.DBus.Properties.Set', 'org.a11y.Status', name, '<true>'], check=True, stdout=DEVNULL)
        # a voice that says nothing and still tells when it has ended, or orca waits for the end of its first page.
        voice = Path.home() / '.config/speech-dispatcher'
        (voice / 'modules').mkdir(parents=True, exist_ok=True)
        (voice / 'speechd.conf').write_text('AddModule "quiet" "sd_generic" "quiet.conf"\nDefaultModule quiet\n')
        (voice / 'modules/quiet.conf').write_text('GenericExecuteSynth "true"\nGenericLanguage "en" "en" "utf-8"\nAddVoice "en" "MALE1" "quiet"\nDefaultVoice "quiet"\n')
        # a page has the keyboard only in a window that is in front.
        self.manager = Popen(['openbox'], stderr=DEVNULL)
        # the log is written line by line, or the last words come much later.
        program = "import sys, runpy, functools\nsys.argv = ['orca', '--replace', '--debug-file', sys.argv[1]]\nrunpy.run_path('/usr/bin/orca', {'open': functools.partial(open, buffering=1)}, '__main__')"
        self.reader = Popen(['/usr/bin/python3', '-c', program, str(log)])

    def said(self):
        return [re.sub(r"'( \{'established.*)?$", '', line.split("SPEECH OUTPUT: '", 1)[1]) for line in text().splitlines() if "SPEECH OUTPUT: '" in line]

    def press(self, *keys):
        run(['xdotool', 'key', '+'.join(self.names.get(key) or self.signs.get(key) or (key.lower() if len(key) == 1 else key) for key in keys)], check=True)

    def type(self, words):
        run(['xdotool', 'type', '--delay', '60', words], check=True)

    def stop(self):
        self.reader.kill()
        self.manager.kill()


class Nvda:
    ready = 'NVDA initialized'
    codes = dict(Enter=0x0D, Down=0x28, Up=0x26, Left=0x25, Right=0x27, Tab=9, Escape=27, Space=32, Ctrl=0x11, Shift=0x10, Alt=0x12, F6=0x75)
    # the commands inside a list of words, or a piece of text.
    part = re.compile(r"""[A-Za-z]\w*\s?\((?:'[^']*'|"[^"]*"|[^()'"])*\)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")""")

    def start(self):
        settings = work / 'config'
        settings.mkdir()
        (settings / 'nvda.ini').write_text('[general]\n\tshowWelcomeDialogAtStartup = False\n\tplayStartAndExitSounds = False\n[speech]\n\tsynth = silence\n[braille]\n\tdisplay = noBraille\n[update]\n\tautoCheck = False\n\taskedAllowUsageStats = True\n')
        # 12 writes down all input and all speech.
        self.reader = Popen([environ['NVDA'], '-m', '-c', str(settings), '-f', str(log), '-l', '12', '--disable-addons'])

    def said(self):
        lines = [line[9:] for line in text().splitlines() if line.startswith('Speaking [')]
        return [' | '.join(literal_eval(word) for word in self.part.findall(line) if word) for line in lines]

    def send(self, code, up=False):
        user = ctypes.windll.user32
        # the arrows beside the number pad.
        user.keybd_event(code, user.MapVirtualKeyW(code, 0), (0x25 <= code <= 0x28) + 2 * up, 0)
        sleep(0.03)

    def press(self, *keys):
        codes = [self.codes.get(key) or ctypes.windll.user32.VkKeyScanW(ord(key.lower())) & 0xFF for key in keys]
        for code in codes:
            self.send(code)
        for code in reversed(codes):
            self.send(code, True)

    def type(self, words):
        for sign in words:
            code = ctypes.windll.user32.VkKeyScanW(ord(sign))
            self.press(*['Shift'] * (code >> 8 & 1), sign)

    def stop(self):
        self.reader.kill()


class VoiceOver:
    ready = None
    codes = dict(Enter=36, Down=125, Up=126, Left=123, Right=124, Tab=48, Escape=53, Space=49, F6=97)
    helds = dict(Ctrl='control down', Shift='shift down', Alt='option down', Cmd='command down')

    def script(self, line):
        answer = run(['osascript', '-e', line], capture_output=True, text=True, timeout=60)
        if answer.returncode:
            raise RuntimeError(answer.stderr.strip())
        return answer.stdout.strip()

    def start(self):
        self.lines, self.over = [], False
        run(['open', '-a', 'VoiceOver'], check=True)
        sleep(10)
        # the machine refuses this unless its owner allowed scripts to ask voiceover.
        self.last = self.script('tell application "VoiceOver" to return content of last phrase')
        Thread(target=self.listen, daemon=True).start()

    def listen(self):
        while not self.over:
            words = self.script('tell application "VoiceOver" to return content of last phrase')
            if words != self.last:
                self.lines.append(words)
                self.last = words

    def said(self):
        return list(self.lines)

    def press(self, *keys):
        held = ', '.join(self.helds[key] for key in keys[:-1])
        what = f'key code {self.codes[keys[-1]]}' if keys[-1] in self.codes else f'keystroke {json.dumps(keys[-1].lower())}'
        self.script(f'tell application "System Events" to {what}' + (f' using {{{held}}}' if held else ''))

    def type(self, words):
        self.script(f'tell application "System Events" to keystroke {json.dumps(words)}')

    def stop(self):
        self.over = True
        run(['pkill', '-x', 'VoiceOver'])


reader = dict(orca=Orca, nvda=Nvda, voiceover=VoiceOver)[sys.argv[1]]()


class Keys(BaseHTTPRequestHandler):
    """the page asks for a key, and then for what was said since the last question."""
    heard = 0

    def log_message(self, *args):
        pass

    def do_GET(self):
        answer = []
        try:
            what, _, rest = self.path[1:].partition('?')
            ask = json.loads(bytes.fromhex(rest) or b'null')
            if what == 'press':
                reader.press(*ask)
            elif what == 'type':
                reader.type(ask)
            else:
                # until nothing new was said for a moment.
                count, since, end = len(reader.said()), monotonic(), monotonic() + 40
                while monotonic() < min(end, since + ask):
                    sleep(0.1)
                    if len(reader.said()) != count:
                        count, since = len(reader.said()), monotonic()
                answer = reader.said()[Keys.heard:count]
                Keys.heard = count
            code = 200
        except Exception as error:
            code, answer = 500, str(error)
        data = json.dumps(answer).encode()
        self.send_response(code)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)


try:
    reader.start()
    end = monotonic() + 60
    while reader.ready and not re.search(reader.ready, text()):
        if monotonic() > end:
            print(text()[-3000:])
            raise SystemExit('not ok the reader did not start')
        sleep(0.2)
    print('ok the reader runs', flush=True)
    with ThreadingHTTPServer(('127.0.0.1', 0), Keys) as keys:
        Thread(target=keys.serve_forever, daemon=True).start()
        suite = work / 'test-readers.mjs'
        suite.write_text(f'globalThis.keys = "http://127.0.0.1:{keys.server_port}/";\n' + here.with_suffix('.mjs').read_text(encoding='utf-8'), encoding='utf-8')
        code = run([sys.executable, here.with_name('test-offline.py')], env={**environ, 'RZWEB_WORKBENCH': '1', 'RZWEB_WINDOWED': '1', 'RZWEB_SUITE': str(suite)}).returncode
        keys.shutdown()
finally:
    try:
        reader.stop()
    finally:
        if environ.get('RZWEB_READER_LOG') and log.exists():
            Path(environ['RZWEB_READER_LOG']).write_bytes(log.read_bytes())
raise SystemExit(code)
