# from an empty folder to a release

this builds the engine, its native reference and the page, compares them, runs the suites and packs the files of a release. it needs an x86-64 computer with ubuntu 24.04, 16 gb of memory, 30 gb of disk, node 26 with npm, rust from [rustup](https://rustup.rs), chrome and firefox. nothing is published.

the programs that ubuntu has:

```bash
sudo apt-get update
sudo apt-get install -y git gcc g++ pipx ninja-build musl-tools libllvm19 libwebkit2gtk-4.1-0 xvfb scrot fonts-dejavu-core
pipx install meson==1.7.0
export PATH=~/.local/bin:$PATH
```

both repositories, in an empty folder:

```bash
git clone https://github.com/IndAlok/rzwasi
git clone https://github.com/IndAlok/rzweb
```

the engine in `rzwasi/dist`, and the same rizin as a native program in `rzwasi/reference`. emscripten brings an older node, so its settings stay in the brackets:

```bash
cd rzwasi
./setup.sh install
(source ~/.emsdk/emsdk_env.sh && ./build.sh)
./build.sh --native -o reference
CC=musl-gcc ./build-native-session.sh reference
```

the page with this engine in `rzweb/dist`:

```bash
cd ../rzweb
npm ci
npm --prefix mcp ci
RZWEB_WASM_DIR=$PWD/../rzwasi/dist npm run build:offline
```

every check, with a report in `reports/report.md`:

```bash
python3 scripts/qualify.py ../rzwasi/dist dist ../reports --native ../rzwasi/reference/bin/rizin
```

it ends with 0 when everything passed, 1 when something failed and 2 when a part was left out. without an earlier build beside it the parts for updates are left out, `--help` names the options for them. `--only comparison suites` runs only the parts with these words in their name.

the files of the release with their digests in a folder below `releases`, and the archive of the [online server](server.md):

```bash
python3 scripts/release.py ../releases ../reports
server/pack.sh ../rzwasi/dist ../releases
```

`sha256sum ../rzwasi/dist/manifest.json` is the digest that belongs in `engine.json`. two builds of the same commit have the same one.
