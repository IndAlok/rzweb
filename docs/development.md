# Development

[CONTRIBUTING.md](../CONTRIBUTING.md) has the short version for a pull request. This page builds everything from source, runs the checks of a release and explains the rules of the interface.

## Build everything

You need x86-64 with Ubuntu 24.04, 16 GB of memory, 30 GB of disk, Node 26.14 or newer, Rust from [rustup](https://rustup.rs), Chrome and Firefox. Docker has to work without `sudo`. If you have Docker from docker.com, leave out `docker.io`.

```bash
sudo apt-get update
sudo apt-get install -y git curl gcc g++ make cmake perl pkg-config golang-go autoconf automake libtool zlib1g-dev docker.io pipx ninja-build musl-tools libllvm19 libwebkit2gtk-4.1-0 xvfb scrot fonts-dejavu-core
pipx install meson==1.7.0
export PATH=~/.local/bin:$PATH
git clone https://github.com/IndAlok/rzwasi
git clone https://github.com/IndAlok/rzweb
```

Build the engine in `rzwasi/dist`, and the same Rizin as a native program in `rzwasi/reference` to compare it with:

```bash
cd rzwasi
./setup.sh install
(source ~/.emsdk/emsdk_env.sh && ./build.sh)
./build.sh --native -o reference
CC=musl-gcc ./build-native-session.sh reference
```

Build the page with this engine in `rzweb/dist`:

```bash
cd ../rzweb
npm ci
npm --prefix mcp ci
RZWEB_WASM_DIR=$PWD/../rzwasi/dist npm run build:offline
```

Two builds of the same commit give the same files. `sha256sum ../rzwasi/dist/manifest.json` is the digest for `engine.json`.

## Run the checks

The samples are in `.github/samples.tar.xz`. Unpack them and name the folders:

```bash
mkdir ../samples && tar -xJf .github/samples.tar.xz -C ../samples
export RZWEB_FIXTURES=$PWD/../samples/files RZWEB_CONTAINERS=$PWD/../samples/containers
export RZWEB_WASM_DIR=$PWD/../rzwasi/dist RZWEB_TEST_ELF=$RZWEB_FIXTURES/tiny
```

| Command | What it checks |
| --- | --- |
| `npm test` | Page and engine. Tests without an engine or samples say `skipped` |
| `npm --prefix mcp test` | The local and the online server |
| `npm run test:offline` | The offline build in a browser |
| `python3 scripts/run-suites.py chromium` | Every page suite, about 20 minutes. Add names to run only those, such as `page` or `graphs` |
| `RZWEB_NATIVE=$PWD/../rzwasi/reference/bin/rizin npm run test:native` | Engine, page and server against native Rizin |
| `python3 scripts/qualify.py ../rzwasi/dist dist ../reports --native ../rzwasi/reference/bin/rizin` | Everything for a release, with a report in `../reports/report.md`. It ends with 0 when all passed, 1 when something failed and 2 when a part was left out |

The browser is Firefox for `test:offline` unless you set `RZWEB_BROWSER` to `chromium` or `webkit`. `RZWEB_BROWSER_BIN` names its program if it is not in your `PATH`.

`python3 scripts/release.py ../releases ../reports` puts the files of a release and their digests into a new folder. [measure.yml](../.github/workflows/measure.yml) compares the speed of this version with the published one. Start it by hand under **Actions**.

For real phones and old browsers, [test-devices.py](../scripts/test-devices.py) runs the suites on BrowserStack against a build in [the lab](server.md#the-lab):

```bash
RZWEB_SECRETS=<file with LAB_URL and LAB_KEY> python3 scripts/test-devices.py iphone safari-14 --parts compat,workbench
```

The user name and key of BrowserStack go into `~/.config/browserstack.env`. With a repository secret `PERCY_TOKEN`, pull requests also get their pictures of the views compared by [Percy](https://percy.io).

## The interface

1. Controls are grey. Color belongs to the binary, and each hue has one meaning in every view. A word, a sign or a place says the same.
2. The cursor is a block in inverse video. In a pane without the focus it is an outline.
3. Nothing moves under the hand. Rows have a fixed height, and controls keep their place while something loads.
4. The status line names the Rizin command behind the view, with its time and size.

[themes.css](../src/styles/themes.css) has the nine themes and [tailwind.config.ts](../tailwind.config.ts) names their colors. Components use these names, never a color of their own. Text needs a contrast of 4.5, which `themeContrast.test.ts` checks. Use `font-mono` for code, addresses and values, and `h-control` and `h-field` for the height of controls.

To add a view:

1. Add its name to `ActivePanel` in [uiStore.ts](../src/stores/uiStore.ts), its title and icon to [views.ts](../src/lib/views.ts) and its group to [menus.ts](../src/components/shell/menus.ts).
2. Write the component in `src/components/views/` and show it in [AnalysisPage.tsx](../src/pages/AnalysisPage.tsx). Its keys go into [shortcuts.ts](../src/lib/shortcuts.ts).
3. Build it from `DataTable`, `Button`, `Field`, `Select`, `MenuButton` and `DialogPanel`.
4. Give it a loading, an empty, a failed and an out-of-date state.
5. Try it at 390 and 1440 px, with the keyboard alone, with long names and 64-bit addresses. `python3 scripts/run-suites.py chromium views` takes pictures of all views.

Labels are in sentence case. A button is a verb, a number has a unit, and an error says what to do.
