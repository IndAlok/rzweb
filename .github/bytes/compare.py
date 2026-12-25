import json, sys
from pathlib import Path
old = dict(line.split()[::-1] for line in Path(sys.argv[1], 'expected.txt').read_text().splitlines())
new = dict(line.split()[::-1] for line in Path('digests.txt').read_text().splitlines())
for name in sorted(old | new):
    print('same     ' if old.get(name) == new.get(name) else 'DIFFERENT', name, old.get(name, '-')[:16], new.get(name, '-')[:16])


def walk(a, b, path=''):
    if isinstance(a, dict) and isinstance(b, dict):
        for key in sorted(a | b):
            walk(a.get(key), b.get(key), f'{path}/{key}')
    elif a != b:
        print('manifest', path, str(a)[:80], str(b)[:80])


walk(json.loads(Path(sys.argv[1], 'manifest.json').read_text()), json.loads(Path(sys.argv[2], 'manifest.json').read_text()))
