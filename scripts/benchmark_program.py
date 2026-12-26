"""programs for the benchmark. functions, strings and data grow with the size."""
from hashlib import sha256
from json import dumps, loads
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

MIB = 1024 * 1024
FUNCTIONS_PER_MIB = 30
STRINGS_PER_MIB = 256
ENDING = bytes(range(16))


def function(n):
    # branches, a loop, calls, a table and a string.
    return f'''
static const char text{n}[] = "record {n} of the benchmark, checked by {n * 7919 % 10007}";
static int table{n}[8] = {{{', '.join(str(n % prime) for prime in (3, 7, 11, 13, 17, 19, 23, 29))}}};
int work{n // 2}(int), work{max(n - 1, 0)}(int);
int work{n}(int value) {{
  for (int i = 0; i < 8; i++) value += table{n}[i] ^ i;
  if (value % {n % 13 + 2}) return {f'work{n - 1}(value >> 1) + work{n // 2}(value)' if n else 'value + 1'};
  return value > {n} ? digest(text{n}, value) : value - {n};
}}'''


def build(target, size):
    """write a program of exactly size MiB. returns the number of its work functions and their strings."""
    functions = size * FUNCTIONS_PER_MIB
    page = b''.join((n % 31).to_bytes(4, 'little') for n in range(MIB // STRINGS_PER_MIB // 4 - 16))
    # the rest stays free for the code and the tables of the linker.
    pages = (size * MIB - 1024 * functions - 64 * 1024) // (MIB // STRINGS_PER_MIB)
    with TemporaryDirectory() as folder:
        records = Path(folder) / 'records'
        with records.open('wb') as stream:
            for n in range(pages):
                stream.write(page + b'reading %07d from the log, unchecked\0'.ljust(64, b'\0') % n)
        compiler = ['cc', '-O0', '-fno-pie', '-c', '-x', 'c', '-', '-o']
        objects = []
        # one unit with every function takes the compiler ten times as long.
        for first in range(0, functions, 500):
            source = 'int digest(const char *, int);' + ''.join(map(function, range(first, min(first + 500, functions))))
            objects.append(Path(folder) / f'{first}.o')
            run([*compiler, objects[-1]], input=source.encode(), check=True)
        main = f'''
__asm__(".section .records, \\"aw\\"\\n.incbin \\"{records}\\"\\n.previous");
int digest(const char *text, int n) {{ while (*text) n = n * 31 + *text++; return n; }}
int work{functions - 1}(int);
int main(void) {{ return work{functions - 1}(1); }}'''
        objects.append(Path(folder) / 'main.o')
        run([*compiler, objects[-1]], input=main.encode(), check=True)
        run(['cc', '-no-pie', *objects, '-o', target], check=True)
    with target.open('r+b') as stream:
        if stream.seek(0, 2) > size * MIB - len(ENDING):
            raise ValueError(f'the linked program is larger than {size} MiB')
        stream.truncate(size * MIB)
        stream.seek(-len(ENDING), 2)
        stream.write(ENDING)
    return dict(functions=functions, strings=functions + pages)


def prepare(folder, sizes, native):
    """write bench-<size> for each size, and inputs.json with what native rizin reads at both ends."""
    inputs = {}
    for size in map(int, sizes):
        binary = Path(folder) / f'bench-{size}'
        contents = build(binary, size)
        checked = run([native, '-N', '-qq', '-n', '-e', 'scr.color=0', '-c', 'pxj 16 @ 0', '-c', f'pxj 16 @ {size * MIB - 16}', binary],
                      check=True, capture_output=True, text=True, timeout=120)
        first, last = map(loads, checked.stdout.splitlines())
        if first[:4] != [127, 69, 76, 70] or last != list(ENDING):
            raise RuntimeError('Native fixture endpoint bytes are incorrect')
        inputs[str(size)] = dict(first=first, last=last, sha256=sha256(binary.read_bytes()).hexdigest(), **contents)
    (Path(folder) / 'inputs.json').write_text(dumps(inputs))
    return inputs
