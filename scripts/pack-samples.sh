#!/usr/bin/env bash
# packs the programs that the tests on github open, with the generators of rzwasi and the compilers of this machine.
# macos and windows have none for elf, and another gcc gives other bytes.
set -euo pipefail
port=$(realpath "${RZWASI_DIR:-$(dirname "$0")/../../rzwasi}")
archive=$(realpath "$(dirname "$0")/../.github/samples.tar.xz")
folder=$(mktemp -d)
trap 'rm -r "$folder"' EXIT
python3 "$port/fixtures.py" "$folder/files"
python3 "$port/programs.py" "$folder/files"
python3 "$port/containers.py" "$folder/files" "$folder/containers"

# what test-offline.py opens. some systems start every function with an extra instruction.
mkdir "$folder/page"
cd "$folder/page"
cc -O0 -g -no-pie -fcf-protection=none "-fdebug-prefix-map=$folder/page=/fixture" -x c - -o tiny <<'C'
#line 1 "fixture.c"
static int inc(int x){return x+1;} int main(void){return inc(2);}
C
cc -ffreestanding -fno-pie -O0 -nostdlib -no-pie -fcf-protection=none \
    -Wl,--build-id=none,-Ttext=0xffff800000001000,-e,main -x c - -o high.elf <<< 'int main(void) { return 42; }'
ar rcSD objects.a tiny
objcopy --only-keep-debug tiny tiny.debug

tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C "$folder" -cJf "$archive" containers files page
ls -l "$archive"
