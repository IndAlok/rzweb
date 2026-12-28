# What is tested

"Tested" means that the suites or samples in the last column run for every release. "Partly" means that somebody tried only what the row says, and "untested" that nobody has tried it. Suites are the files `scripts/test-<name>.mjs`. Nobody has tried Opera on Android yet.

## Browsers

| Browser | Oldest version | What is missing there |
| --- | --- | --- |
| Chrome, Edge, Opera, Samsung Internet | 87 | On macOS before 10.12.1 and Android before 7.1.1, the system does not trust the host of the public engine. A copy with its own engine works |
| Firefox | 78 | You cannot stop a running command before 79. The page restarts the engine from the last save |
| Safari | 14.1, iOS 14.5 | The same before 15.2. In 14, extensions, RetDec and GoReSym do not run, and you can have four files open at once |

| Browser | System | State | How |
| --- | --- | --- | --- |
| Chromium 156, Firefox 153 | Linux | tested | all suites |
| WebKitGTK 2.54 | Linux | tested | all suites without `contrast` and `reload` |
| Edge, Firefox | Windows 11 | tested | desktop suites on the device |
| Chrome | Windows 10, Windows 7 (109) | tested | desktop suites on the device |
| Firefox 115 | Windows 7 | tested | desktop suites on the device. It has memory for about four files |
| Safari 16, 17, 18, 26, 27 | macOS 13, 14, 15, 26, 27 | tested | desktop suites on the device |
| Safari 15.6 | macOS 12 | partly | suites `bytes`, `compat`, `offline` on the device |
| Chrome 87, Firefox 78, Safari 14.1 | macOS 10.10, 10.11, 11 | tested | desktop suites on the device |
| Safari | iPhones with iOS 15 to 18, 26, 27, iPads with iOS 15, 18, 27 | tested | phone suites on the device |
| Safari | iPad Pro with iOS 14 | partly | suites `compat`, `offline`, `sizes` on the device |
| Chrome | phones with Android 10 to 17 | tested | phone suites on the device |
| Samsung Internet | phones with Android 10 and 17, Galaxy Tab S9 | tested | phone suites on the device |

Median times on GitHub machines with 4 cores, 27 December 2026, with generated programs of 30 functions per MiB:

| Browser | Open 10 MiB | Analyze it | Open 100 MiB | Analyze it |
| --- | --- | --- | --- | --- |
| Chrome 159, Linux | 0.93 s | 0.7 s | 0.47 s | 7.0 s |
| Edge 159, Windows | 1.13 s | 1.0 s | 0.20 s | 4.0 s |
| Firefox 162, Linux | 0.88 s | 0.8 s | 0.56 s | 8.8 s |
| WebKitGTK, Linux | 1.31 s | 1.3 s | 0.80 s | 8.1 s |
| Safari 27.2, macOS 15 | 2.14 s | 2.2 s | 0.92 s | 10.4 s |

A file above 10 MiB opens sooner because RzWeb does not search all of it for strings then. On phones, code needs memory: 8 MiB of code took 10 to 90 seconds. With 16 MiB some iPhones run out of memory, and the page warns before it starts.

## Screen readers

**Screen reader mode** in the terminal settings has its output read.

| Reader | Browser | State | What does not work |
| --- | --- | --- | --- |
| NVDA 2026.3.3 | Firefox 162, Chrome, Edge | tested | Chrome and Edge name a wrong row for the field over a byte you edit |
| Orca 50.3 and 46.1 | Firefox, Chrome 159 | tested | The arrow keys leave the graph. **List and paths** has it as text |
| TalkBack 14 and 16 | Chrome 152 | partly | Single places were read, nobody went through the page with swipes |
| VoiceOver, JAWS, Narrator | | untested | |

## Local server

Tested with Node 20, 22 and 24 on Linux (x86-64 and ARM64), Windows (x86-64) and macOS (ARM64), once more as an installed package.

## Engine

<!-- commands -->Of 2,179 Rizin commands, 1,905 work, 6 need a step that the answer names and 268 cannot run in a browser and say what to use instead. 73 forms of the syntax work.<!-- /commands --> Each is typed in the page, its terminal and both servers. See the [command list](commands.md).

Each release compares the engine with a native build of the same Rizin commit and plugins. **Settings**, Report and plugins shows every entry with its reason. "Verified" gave the same answer on the samples. "Partial" differs on purpose or printed nothing on any sample. "Unverified" was not compared.

| variant, engine | part | verified | partial | unverified | unsupported |
| --- | --- | --- | --- | --- | --- |
| full, `42f267ab` | commands | 1565 | 314 | 153 | 148 |
| full, `42f267ab` | settings | 597 | 16 | 20 | 3 |
| full, `42f267ab` | processors | 54 | 24 | 0 | 4 |
| full, `42f267ab` | plug-ins | 186 | 39 | 4 | 26 |
| full, `42f267ab` | data files | 842 | 0 | 0 | 0 |
| full, `42f267ab` | programs such as rz-bin | 7 | 0 | 0 | 5 |
| full, `42f267ab` | all | 3278 | 393 | 177 | 186 |

## Formats

The page opens a small file of each format Rizin lists (suite `formats`), and its reports are compared with native Rizin. These are also compared in depth, with analysis, edits and saved projects:

| Format | State | Samples |
| --- | --- | --- |
| ELF | tested | `tiny`, `elf32`, `debug-pie`, `libexample.so`, `stripped`, `functions.elf` |
| PE and COFF | tested | `pe32.exe`, `pe64.exe`, `imports.exe`, `arm64.exe`, `versions.exe`, `windows.obj`, `win32.obj`, `arm64.obj` |
| Mach-O, also universal | tested | `mac.o`, `linked.macho`, `machintel.o`, `mac386.o`, `macarmv7.o`, `universal` |
| WebAssembly | tested | `flow.wasm`, `strings.wasm`, `constant.wasm` |
| Raw data with a chosen processor | tested | `raw.bin` |
| Archives, packages, disk and firmware images | tested | `samples.a`, suite `formats` |
| Debug files: ELF, split DWARF, dSYM, PDB | tested | `shapes.debug`, `split.dwo`, `point.dsym`, `point.pdb`, suite `companions` |

Rizin reads strings in ASCII, UTF-8, UTF-16, UTF-32 and EBCDIC. For Latin-1, Windows-1251, Shift-JIS, GBK, Big5 or EUC-KR, select the bytes in Hex and choose the encoding in the inspector.

## Processors

The decoders of all processors are compared on random bytes. Functions, references and graphs are compared on compiled code for x86, ARM, PowerPC, RISC-V, MIPS and SPARC in 32 and 64 bits, and for s390x, LoongArch, BPF, Hexagon, m68k, Xtensa, MSP430 and AVR. Known gaps:

- RzWeb finds the cases of a switch on x86, 32-bit ARM and Thumb. Tables on MIPS, RISC-V, LoongArch, s390x and Armv6-M are not followed. The graph names the jump, and the blocks behind it are missing.
- Relocations of object files are not written into the shown code for MSP430, LANAI and most of Xtensa. In AVR object files, references to a function do not list its calls.

### Evaluated instructions

**Evaluate**, `evaluate_instructions` and the commands `aezs` and `aezv` calculate what an instruction does. Each form ran with random and extreme values in Rizin and in something that is not part of it. "Right" gave the same result every time. A form that is not right stops with a reason before a wrong value appears, and so does an instruction without a model. "Not comparable" are forms the other side does not know. `thumb-it` is Thumb code inside an `it` block.

| code | compared with | forms | right | stop with a reason | not comparable | instructions without a model |
| --- | --- | --- | --- | --- | --- | --- |
| 6502 | the simulator of cc65 | 164 | 164 | 0 | 0 | 7 |
| aarch64 | QEMU | 7455 | 7448 | 0 | 7 | 782 |
| arm | QEMU | 66701 | 66670 | 1 | 30 | 381 |
| mips-32-be | QEMU | 350 | 332 | 0 | 18 | 432 |
| mips-32-le | QEMU | 350 | 332 | 0 | 18 | 422 |
| mips-32r6-be | QEMU | 348 | 345 | 0 | 3 | 432 |
| mips-64-be | QEMU | 466 | 443 | 0 | 23 | 443 |
| mips-64-le | QEMU | 460 | 437 | 0 | 23 | 453 |
| mips-64r6-be | QEMU | 500 | 490 | 0 | 10 | 458 |
| msp430 | the simulator of mspdebug | 1165 | 1159 | 0 | 6 | 0 |
| ppc-32-be | QEMU | 629 | 613 | 0 | 16 | 821 |
| ppc-64-be | QEMU | 786 | 773 | 0 | 13 | 730 |
| ppc-64-le | QEMU | 739 | 725 | 0 | 14 | 763 |
| riscv-32 | QEMU | 836 | 835 | 0 | 1 | 786 |
| riscv-64 | QEMU | 1335 | 1334 | 0 | 1 | 617 |
| thumb | QEMU | 10159 | 10119 | 0 | 40 | 442 |
| thumb-it | QEMU | 10053 | 10034 | 0 | 19 | 457 |
| x86-32 | a processor | 11276 | 7341 | 3816 | 119 | 445 |
| x86-64 | a processor | 13951 | 10195 | 3412 | 344 | 473 |

Where Intel and AMD differ, x86 code runs as on Intel. The page and the server do not evaluate 16-bit x86 or processors that are missing from the table.
