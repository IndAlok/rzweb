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
| edge | windows 11 | tested | desktop parts on the device |
| firefox | windows 11, windows server 2025 | tested | desktop parts on windows 11, suites `offline`, `panels`, `code`, `frame` on the server |
| firefox 115 | windows 7 | tested | desktop parts on the device |
| chrome | windows 10 | tested | desktop parts on the device |
| chrome 109 | windows 7 | tested | desktop parts on the device |
| safari 16, 17, 18, 26, 27 | macos 13, 14, 15, 26, 27 | tested | desktop parts on the device, `restricted` in 27 |
| safari 15.6 | macos 12 | partly | suites `bytes`, `compat`, `offline` on the device |
| chrome 87 | macos 10.10 | tested | desktop parts on the device |
| firefox 78 | macos 10.11 | tested | desktop parts on the device. it is not isolated there |
| safari 14.1 | macos 11 | tested | desktop parts on the device |
| safari | iphones with ios 15 to 18, 26 and 27 | tested | phone parts on the device |
| safari | ipads with ios 15, 18 and 27 | tested | phone parts without `phone` on the device |
| safari | ipad pro with ios 14 | partly | suites `compat`, `offline`, `sizes` on the device |
| chrome | phones with android 10 to 17 | tested | phone parts on the device |
| samsung internet | phones with android 10 and 17, galaxy tab s9 with android 13 | tested | phone parts on the device, on the tablet without `phone` |
| opera | android | untested | |

real devices run the suites with `scripts/test-devices.py`. desktop parts are `bytes`, `code`, `compat`, `console`, `data`, `frame`, `graphs`, `library`, `navigation`, `offline`, `page`, `panels` and `workbench`. phone parts are `code`, `compat`, `console`, `graphs`, `library`, `navigation`, `page`, `phone`, `sizes` and `workbench`. ios before 14.5 is too old, and the page says so.

a file of 50 MiB opens in a browser that has 2 GiB of memory for itself (suite `memory`, linux). with less the system can end the browser, what was saved stays.

on phones and tablets a file of 1,000 MiB with little code opens and is analyzed in 4 to 19 seconds. code needs more memory (suite `sizes`, made files, the default analysis):

| device | 8 MiB of code | 16 MiB of code |
| --- | --- | --- |
| phones with android 10 to 17, galaxy tab s9 | 19 to 86 s | 37 to 184 s |
| iphones with ios 16, 18, 26 and 27, ipads with ios 14, 18 and 27 | 9 to 32 s | 18 to 67 s |
| iphone se 2022 with ios 15, iphone 15 with ios 17, ipad of 2021 with ios 15 | 25 to 43 s | the page warns before it starts, then the memory runs out |

nobody has tried yet on phones: whether the system removes saved projects, and the file picker.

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
| with all plugins | tested | every answer compared with a native build of the same Rizin commit and the same plugins by `test-profile.sh` of [rzwasi](https://github.com/IndAlok/rzwasi#native-comparison-matrix) |
| a [plugin of your own](../README.md#plugins-of-your-own) | tested | the example of the kit, compiled with its own command: loaded, refused, for the next file and after a restart, in the page (`plugins`) and the local server (`mcp/test`) |
| options of `rizin -h` | tested | four programs opened with each of 44 lines and compared with native (`test-start.cjs` of rzwasi), and through both servers and the page. what is not possible stands in the [readme](../README.md#options-of-rizin) |
| a newer Rizin | partly | `follow.py` of rzwasi builds it and compares it with a native build of its commit. the page is not tested with it |

<!-- commands -->of the 2135 commands of rizin 1858 work, 6 need a step that the answer names and 271 cannot run in a browser and say what does the same. 73 forms of the syntax work.<!-- /commands --> each is typed in the page, its terminal and both servers: [the list](commands.md).

the comparison goes through every command, setting, processor, plug-in and data file. it is part of each engine package, and **Settings, Runtime** shows each entry with its reason. a word behind a command in help and completion says when it is not verified. `node scripts/support-counts.mjs <inventory.bin>` writes this table:

- verified: the same answer as native Rizin on the samples
- partial: differs on purpose, or printed nothing on any sample
- unverified: not compared, or known only by its name
- unsupported: cannot run here

| variant, engine | part | verified | partial | unverified | unsupported |
| --- | --- | --- | --- | --- | --- |
| full, `f1989c78` | commands | 1646 | 159 | 182 | 148 |
| full, `f1989c78` | settings | 587 | 17 | 9 | 3 |
| full, `f1989c78` | processors | 64 | 2 | 0 | 4 |
| full, `f1989c78` | plug-ins | 198 | 24 | 1 | 26 |
| full, `f1989c78` | data files | 355 | 0 | 0 | 0 |
| full, `f1989c78` | programs such as rz-bin | 7 | 0 | 0 | 5 |
| full, `f1989c78` | all | 2884 | 202 | 192 | 186 |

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

Rizin reads code and tables as text too. Strings and the string tables of Explorer count such guesses and hide them until **Show**, `list_strings` marks them with `guess: true`. the rule was tried on 22 programs and on texts in eleven scripts.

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
| siemens s7 (mc7), kalray kvx, zpu, jaguar gpu | 8, 32, 64, 32, 16 | partly | their decoders, compared with the same plugins in a native build |
| all others | | partly | only their decoders |

Rizin's emulation was compared with a real processor only for x86.
