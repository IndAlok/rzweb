# what is supported

| word | meaning |
| --- | --- |
| tested | the suites or samples in the last column run for every release |
| partly | only what the row says was tried |
| untested | nobody tried it, it can work |

## browsers

suites are the files `scripts/test-<name>.mjs`. the [readme](../README.md#browsers) lists the oldest versions and what is missing there.

| browser | system | state | how |
| --- | --- | --- | --- |
| chromium 156 | linux | tested | all suites |
| firefox 153 | linux | tested | all suites |
| webkitgtk 2.54 | linux | tested | all suites without `contrast` and `reload` |
| edge | windows 11 | partly | the sample opens, suites `offline`, `panels`, `code`, `frame` |
| firefox | windows server 2025 | partly | suites `offline`, `panels`, `code`, `frame` |
| safari 27 | macos | partly | suites `offline`, `panels`, `code`, `frame`, `restricted` |
| chrome 87 | macos 10.13 | partly | the sample opens, suites `compat`, `workbench`, `code`, `data`, `library`, `console`, `recovery` in chromium without what chrome 87 lacks |
| firefox 78 | macos 10.11 | partly | the sample opens, the same suites in firefox without what 78 lacks |
| safari 14.1 | macos 11 | partly | the sample opens, the same suites in webkitgtk without what 14.1 lacks |
| safari | iphone 13 with ios 15, iphone 16 pro max with ios 27, ipad mini | partly | the sample opens on the device |
| chrome | galaxy s20 with android 10, pixel 11 with android 17, galaxy tab s11 | partly | the sample opens on the device |
| safari | ios 14.5 to 14.8 | untested | |
| samsung internet, opera | android | untested | |

a file of 50 MiB opens in a browser that has 2 GiB of memory for itself (suite `memory`, linux). with less the system can end the browser, what was saved stays.

on phones and tablets nobody has tried yet: how large a file can get, whether the system removes saved projects, the file picker, and use without a network.

## screen readers

`scripts/test-readers.py` works with the keyboard alone: open the sample, find a function, comment, rename, graph, bytes, strings, command palette, settings, a damaged file, terminal, assistant, close with unsaved work. it checks where the keyboard is and that the reader speaks.

| reader | browser | state | what does not work |
| --- | --- | --- | --- |
| nvda 2026.3.3, windows server 2025 | firefox 162, chrome, edge | tested | chrome and edge name a wrong row for the field over a byte that is edited |
| orca 50.3, ubuntu 26.04 | firefox 162, chrome 159 | tested | it leaves its focus mode in the graph, so the arrows leave the diagram too. **List and paths** has the graph as text |
| orca 46.1, ubuntu 24.04 | firefox 161 | tested | the same in the graph. a few short messages are not said, and the first row of the listing is said after each row |
| voiceover | safari | untested | macos asks for a permission that nobody can give on a test machine |
| talkback, jaws, narrator | | untested | |

the output of the terminal is read in **Screen reader mode**, a setting of the terminal.

## local server

| system | node | state | how |
| --- | --- | --- | --- |
| linux x86-64 | 20, 22, 24 | tested | `mcp/test`, once more as an installed package |
| linux arm64 | 20, 22, 24 | tested | the same |
| windows, macos | 20, 22, 24 | partly | the same tests, some of them only run on linux |

## engine

| variant | state | how |
| --- | --- | --- |
| stock | tested | every answer compared with a native build of the same Rizin commit by `test-profile.sh` of [rzwasi](https://github.com/IndAlok/rzwasi#native-comparison-matrix) |
| options of `rizin -h` | tested | four programs opened with each of 44 lines and compared with native (`test-start.cjs` of rzwasi), and through both servers and the page. what is not possible stands in the [readme](../README.md#options-of-rizin) |
| jsdec | partly | an experiment to build yourself, the tests of the decompiler view run with it |
| a newer Rizin | partly | `follow.py` of rzwasi builds it and compares it with a native build of its commit. the page is not tested with it |

<!-- commands -->of the 1879 commands of rizin 1758 work, 8 need a step that the answer names, 49 cannot run in a browser and say what does the same, and 64 are left out. 64 forms of the syntax work.<!-- /commands --> each is typed in the page, its terminal and both servers: [the list](commands.md).

the comparison goes through every command, setting, processor, plug-in and data file. it is part of each engine package, and **Settings, Runtime** shows each entry with its reason. a word behind a command in help and completion says when it is not verified. `node scripts/support-counts.mjs <inventory.bin>` writes this table:

- verified: the same answer as native Rizin on the samples
- partial: differs on purpose, or printed nothing on any sample
- unverified: not compared, or known only by its name
- unsupported: cannot run here

| variant, engine | part | verified | partial | unverified | unsupported |
| --- | --- | --- | --- | --- | --- |
| stock, `0dbd02f6` | commands | 1584 | 106 | 353 | 82 |
| stock, `0dbd02f6` | settings | 433 | 5 | 166 | 2 |
| stock, `0dbd02f6` | processors | 63 | 2 | 5 | 0 |
| stock, `0dbd02f6` | plug-ins | 220 | 3 | 0 | 25 |
| stock, `0dbd02f6` | data files | 355 | 0 | 0 | 0 |
| stock, `0dbd02f6` | programs such as rz-bin | 7 | 0 | 0 | 5 |
| stock, `0dbd02f6` | all | 2688 | 116 | 524 | 114 |
| jsdec, `b9b21c88` | commands | 1579 | 112 | 362 | 82 |
| jsdec, `b9b21c88` | settings | 433 | 5 | 175 | 3 |
| jsdec, `b9b21c88` | processors | 63 | 2 | 5 | 0 |
| jsdec, `b9b21c88` | plug-ins | 220 | 3 | 1 | 25 |
| jsdec, `b9b21c88` | data files | 355 | 0 | 0 | 0 |
| jsdec, `b9b21c88` | programs such as rz-bin | 7 | 0 | 0 | 5 |
| jsdec, `b9b21c88` | all | 2683 | 122 | 543 | 115 |

## formats

each format that Rizin lists has a small file that the page opens (suite `formats`) and whose reports are compared with native Rizin (suite `kinds` of rzwasi). most of these files are written by hand from the reader of Rizin. compiled programs are compared in depth, with analysis, edits and saved projects:

| format | state | samples |
| --- | --- | --- |
| elf, 32 and 64 bits | tested | `tiny`, `elf32`, `debug-pie`, `libexample.so`, `stripped`, `functions.elf` |
| pe, 32 and 64 bits | tested | `pe32.exe`, `pe64.exe`, `imports.exe`, `arm64.exe`, `versions.exe` |
| coff objects | tested | `windows.obj`, `win32.obj`, `arm64.obj` |
| mach-o, also universal | tested | `mac.o`, `linked.macho`, `machintel.o`, `mac386.o`, `macarmv7.o`, `universal` |
| webassembly | tested | `flow.wasm`, `strings.wasm`, `constant.wasm` |
| raw data with a chosen processor | tested | `raw.bin` |
| java, nes | partly | one small file each: `answer.class`, `fixture.nes` |
| archives, packages, disk and firmware images | tested | `samples.a`, suite `formats` |
| debug files: elf, split dwarf, dsym, pdb | tested | `shapes.debug`, `split.dwo`, `point.dsym`, `point.pdb`, suite `companions` |
| all others that Rizin lists | partly | one small file each, suite `formats` |

## processors

Rizin's decoders for every processor are compared on random bytes (suite `targets` of rzwasi). functions, references and graphs are compared on compiled code for these:

| processor | bits | state | samples |
| --- | --- | --- | --- |
| x86 | 32, 64 | tested | `i386.o`, `intel.o`, `tiny`, `elf32` |
| arm, little and big endian | 32, 64 | tested | `arm.o`, `armbe.o`, `thumb.o`, `a64.o`, `a64be.o` |
| powerpc | 32, 64 | tested | `ppc.o`, `ppc64.o`, `ppc64le.o` |
| risc-v | 32, 64 | tested | `rv32.o`, `rv.o` |
| mips | 32, 64 | tested | `mips.o`, `mipsel.o`, `mips64.o` |
| sparc | 32, 64 | tested | `sparc.o`, `sparc64.o` |
| s390x, loongarch, bpf | 64 | tested | `s390x.o`, `loong64.o`, `bpf.o` |
| hexagon, m68k, xtensa | 32 | tested | `hexagon.o`, `m68k.o`, `xtensa.o` |
| msp430, avr | 16 | tested | `msp430.o`, `avr.o` |
| all others | | partly | only their decoders |

Rizin's emulation was compared with a real processor only for x86.
