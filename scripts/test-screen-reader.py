#!/usr/bin/env python3
"""Read and work the page over the accessibility bus of linux, the way a screen reader does.

webkit runs on a display and a bus of its own, nothing shows on the desktop. needs broadwayd, dbus-run-session,
libwebkit2gtk-4.1, python3-gi with gtk 3 and atspi 2, and the variables of the workbench suite.
with --orca the screen reader runs beside it, without a voice, and what it says is checked and printed."""
from ctypes import CDLL, c_char_p, c_void_p
from functools import partial
from os import environ
from pathlib import Path
from runpy import run_path
from shutil import which
from subprocess import Popen, run
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from unittest.mock import MagicMock
import sys

here = Path(__file__).resolve()
if environ.get('RZWEB_OWN_BUS') != '1':
    # what the bus starts must not find the desktop either.
    desktop = ('DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_CONFIG_HOME', 'DBUS_SESSION_BUS_ADDRESS', 'AT_SPI_BUS_ADDRESS')
    with TemporaryDirectory() as home:
        env = {name: value for name, value in environ.items() if name not in desktop}
        env.update(RZWEB_OWN_BUS='1', HOME=home, XDG_RUNTIME_DIR=home, GDK_BACKEND='broadway', BROADWAY_DISPLAY=':1')
        raise SystemExit(run(['dbus-run-session', '--', sys.executable, here, *sys.argv[1:]], env=env).returncode)

import gi
gi.require_version('Atspi', '2.0')
gi.require_version('Gtk', '3.0')
from gi.repository import Atspi, Gio, GLib, GObject

if sys.argv[-1].startswith('http'):
    # the harness starts this file as its browser. MiniBrowser takes the unknown resolution of this display for -1.
    from gi.repository import Gtk
    Gtk.Settings.get_default().props.gtk_xft_dpi = 96 * 1024
    webkit = CDLL('libwebkit2gtk-4.1.so.0')
    webkit.webkit_web_view_get_type()
    webkit.webkit_web_view_load_uri.argtypes = c_void_p, c_char_p
    view = GObject.new(GObject.type_from_name('WebKitWebView'))
    window = Gtk.Window(default_width=1280, default_height=800)
    window.add(view)
    window.show_all()
    # orca only listens to the window in front.
    window.present()
    webkit.webkit_web_view_load_uri(hash(view), sys.argv[-1].encode())
    Gtk.main()

speech = Path(environ['HOME'], 'speech')
if sys.argv[-1] == 'reader':
    # no voice, braille line, sound or keyboard. its log is written line by line, or the last words come minutes later.
    sys.modules.update(speechd=None, brlapi=None, louis=None)
    from orca.input_event_manager import InputEventManager
    InputEventManager.start_key_watcher = lambda self: setattr(self, '_device', MagicMock())
    sys.argv = ['orca', '--disable', 'sound', '--debug-file', str(speech)]
    run_path(which('orca'), {'open': partial(open, buffering=1)}, '__main__')
    raise SystemExit

# a busy page answers late.
Atspi.set_timeout(20000, 20000)


def tree(node):
    """every node from this one down. those that go away in the meantime are left out."""
    try:
        yield node
        for index in range(node.get_child_count()):
            child = node.get_child_at_index(index)
            if child:
                yield from tree(child)
    except GLib.Error:
        pass


def below(node):
    # the cache only learns of changes in a main loop.
    node.clear_cache()
    return list(tree(node))


def page():
    return next((below(node) for node in below(Atspi.get_desktop(0)) if node.get_role() == Atspi.Role.DOCUMENT_WEB), [])


def kind(node):
    # older versions of at-spi say push button.
    return (node.get_attributes() or {}).get('xml-roles') or node.get_role_name().removeprefix('push ')


def words(node):
    text = node.get_text_iface()
    return node.get_name() or (Atspi.Text.get_text(text, 0, -1) if text else '')


def wait(what, probe, look=page, limit=120):
    end = monotonic() + limit
    while True:
        try:
            nodes = look()
            found = probe(nodes)
        except GLib.Error:
            nodes, found = [], None
        if found:
            print('ok', what, flush=True)
            return found
        if monotonic() > end or browser.poll() is not None:
            print('\n'.join(f'{kind(node)} {words(node)[:80]!r}' for node in nodes))
            raise SystemExit('not ok ' + what)
        sleep(0.1)


def named(role, name):
    return lambda nodes: next((node for node in nodes if kind(node) == role and node.get_name() == name), None)


def said():
    # the log of the reader is full of other things.
    lines = speech.read_text(errors='replace').splitlines() if speech.exists() else []
    return [line.split("SPEECH OUTPUT: '", 1)[1].rsplit("' {", 1)[0] for line in lines if "SPEECH OUTPUT: '" in line]


def hear(*lines):
    for words in lines if reader else ():
        try:
            wait(f'the reader says {words!r}', lambda _: any(words in line for line in said()), list)
        except SystemExit:
            print('it said', *map(repr, said()[-8:]), sep='\n')
            raise


def focus(role, name, *lines):
    node = wait(f'{role} {name}', named(role, name))
    if reader:
        Atspi.Component.grab_focus(node)
    hear(*lines)
    return node


def press(*control):
    Atspi.Action.do_action(focus(*control).get_action_iface(), 0)


Gio.bus_get_sync(Gio.BusType.SESSION).call_sync(
    'org.a11y.Bus', '/org/a11y/bus', 'org.freedesktop.DBus.Properties', 'Set',
    GLib.Variant('(ssv)', ('org.a11y.Status', 'IsEnabled', GLib.Variant('b', True))), None, Gio.DBusCallFlags.NONE, -1)
display = Popen(['broadwayd', '--unixsocket', environ['HOME'] + '/page', environ['BROADWAY_DISPLAY']])
browser = Popen([sys.executable, here.with_name('test-offline.py')], env={
    **environ, 'RZWEB_BROWSER': 'webkit', 'RZWEB_BROWSER_BIN': str(here), 'RZWEB_WORKBENCH': '1', 'RZWEB_SUITE': str(here.with_suffix('.mjs'))})
reader = None
try:
    status = wait('the status line', named('contentinfo', 'Status'))
    wait('the end of the analysis is told', lambda nodes: any('Analysis complete' in words(node) for node in nodes), lambda: below(status))
    places = ('banner', 'search', 'complementary', 'main', 'contentinfo', 'navigation')
    wait('landmarks in their order', lambda nodes: [(kind(node), node.get_name()) for node in nodes if kind(node) in places] == [
        ('banner', ''), ('search', 'Go to'), ('complementary', 'Functions'), ('main', 'Disasm'), ('complementary', 'Inspector'),
        ('contentinfo', 'Status'), ('navigation', 'Location')])
    if '--orca' in sys.argv:
        # orca asks for the names of displays. there are none, gtk finds its own.
        reader = Popen([sys.executable, here, 'reader'], env={**environ, 'DISPLAY': ':none', 'WAYLAND_DISPLAY': 'none'})
        wait('the reader listens', lambda _: speech.exists() and 'Starting Atspi main event loop' in speech.read_text(errors='replace'), list)
    press('tab', 'Strings', 'Strings page tab.')
    wait('the view of the tab', named('main', 'Strings'))
    press('toggle button', 'Open function entry0 at 0x401020', 'complementary content Functions', 'Open function entry0 at 0x401020 toggle button not pressed.')
    press('tab', 'Disasm', 'Disasm page tab.')
    wait('the selected instruction', lambda nodes: any(
        kind(node) == 'row' and node.get_state_set().contains(Atspi.StateType.SELECTED) and '0x00401020 xor ebp, ebp' in node.get_name()
        for node in nodes))
    focus('grid', 'Instructions', 'Instructions.', '0x00401020 xor ebp, ebp')
    press('tab', 'Hex', 'Hex page tab.')
    wait('the bytes', named('grid', 'File bytes'))
    press('menuitem', 'Analysis', 'Analysis collapsed.', 'opens menu')
    # orca names no dialog that opens on a tab, as the settings do.
    press('menuitem', 'Run analysis', 'Run analysis')
    wait('the dialog', named('dialog', 'Run analysis'))
    hear('Run analysis dialog')
    press('button', 'Close')
    if browser.wait(60):
        raise SystemExit('not ok the page')
finally:
    if reader:
        # it is asleep without events and would not notice a request.
        reader.kill()
        reader.wait()
        print('the reader said', *said(), sep='\n  ')
    browser.terminate()
    browser.wait()
    display.terminate()
print('PASS')
