# commands

written by `scripts/command-list.mjs` from `mcp/test/commands.json`. the page, its terminal, the local and the online server type each of these commands in the tests and look at what it answers or changes.

Of 2,179 Rizin commands, 1,905 work, 6 need a step that the answer names and 268 cannot run in a browser and say what to use instead. 73 forms of the syntax work.

| family | works | needs a step | not here |
| --- | --- | --- | --- |
| a, analysis | 427 |  | 4 |
| p, print | 342 | 5 | 19 |
| x, hexdump | 3 |  |  |
| i, about the file | 153 |  | 2 |
| /, search | 208 |  |  |
| w, write | 67 |  | 1 |
| y, clipboard | 36 |  | 1 |
| o, open files and maps | 77 |  | 6 |
| s, seek | 24 |  |  |
| b, block size | 6 |  |  |
| f, flags | 70 |  |  |
| F, signatures | 8 |  |  |
| t, types | 67 |  | 1 |
| C, comments and data marks | 80 |  | 2 |
| e, settings | 35 |  | 1 |
| d, debugger | 69 |  | 187 |
| v V g, visual modes and shellcode | 20 | 1 | 9 |
| c, compare | 34 |  |  |
| the others | 179 |  | 35 |
| syntax: filters, addresses, loops, quotes and redirections | 73 |  |  |

## needs a step

| command | what the answer names | after it |
| --- | --- | --- |
| `g` | gi command | `gi exec`, then `g` |
| `pf.` | pfn | `pfn head x4x4d4 one two three`, then `pf. head @ 0` |
| `pfa` | pfn | `pfn head x4x4d4 one two three`, then `pfa head @ 0` |
| `pfs` | pfn | `pfn head x4x4d4 one two three`, then `pfs head` |
| `pfw` | pfn | `pfn head x4x4d4 one two three`, then `pfw head.one 7 @ section..data` |
| `plF` | scr.utf8 | `e scr.utf8=true`, then `plF @ main` |

## not here

| commands | why, and what does the same |
| --- | --- |
| `!` `!!` `R!` | Programs of the computer cannot be started here. `ls`, `cat <file>` and `sort <file>` are commands of Rizin, `~word` filters output and `> file` writes it. |
| `#!` | Script interpreters are programs of the computer, which cannot be started here. `. file` runs a Rizin script. In the page, the Scripts view also runs JavaScript. |
| `%0` `%1` | These tabs belong to the visual mode of a terminal. The views of this app take its place. |
| `%_` `%i` `%ie` `%ik` `%im` `%in` `%ip` `%iy` | This command waits for a key or a typed answer, and commands here run without one. `%= 5` sets the value and `ywx 4142` fills the clipboard. |
| `&b` | A task is finished here before the next command is read, so none is left to interrupt. `& <cmd>` runs one, `&` lists them and `&- <number>` removes one. |
| `.-` `doe` `ee` | This command opens a text editor of the computer. `e key=value` changes a setting, `. file` runs a script. |
| `..` | This command starts the file as a program, which is not possible here. `. file` runs a Rizin script. |
| `<` | This command types keys into full-screen views, and there are none of those here. |
| `?**` `?***` `?**e` | This search needs a full-screen terminal. `?*~word` searches all commands, `el~word` all settings. |
| `CCe` | An editor program cannot be started here. CC- removes the comment at an address and CC <text> writes a new one. |
| `Cve` | An editor program cannot be started here. Cv- <name> removes the comment of a variable and Cv <name> <text> writes a new one. |
| `R` `R!=` `R+` `R-` `R<` `R=` `R=!` `Rg` `Rg!` `Rh` `Rh*` `Rh--` `Rt` | There are no network connections here, so no remote sessions, web servers or gdb servers. Commands run on the open file. |
| `V` `Vp` `Vpp` | Visual mode draws on a whole terminal, which rizin does not have here. px prints the bytes, pd the instructions and agf the graph. In the page, these are the Hex, Disasm and Graph views. |
| `VV` | Visual mode draws on a whole terminal, which rizin does not have here. agf prints the graph of a function. In the page, the Graph view shows it. |
| `Ve` | Visual mode draws on a whole terminal, which rizin does not have here. el lists the settings and e name=value changes one. |
| `Vv` | Visual mode draws on a whole terminal, which rizin does not have here. afl lists the functions, afvl the variables and axl the references. In the page, these are lists of their own. |
| `abll` | Rizin names this verbose list of the basic blocks but has none. abl and ablt list them, ablj prints them as JSON. |
| `aeli` `aelir` | Interrupt handlers of the emulator are native libraries, which cannot be loaded here, so there is none to list or remove. aeip @ <address> sets the emulator behind an interrupt. |
| `afs!` | An editor program cannot be started here. afs shows the signature of a function and afs <signature> changes it. |
| `dW` `dWi` `dbW` | Window messages need a running Windows process, and nothing runs here. |
| `dbm` | A module has no address before a process loads it. `db @ address` marks a place in the open file. |
| `dbt` `dbt=` `dbta` `dbtj` `dbtq` `dbtt` `dbtv` | A backtrace needs a running process. `axt` lists who calls an address and `agc` draws the calls. |
| `dc` `dcb` `dcc` `dcco` `dccu` `dce` `dcf` `dck` `dcp` `dcr` `dcs` `dct` `dcu` | This command continues a running process. `aec` continues the emulation, `aecu <address>` up to an address, `aei; aeim; aeip` starts the emulation at the current address. |
| `dd` `dd-` `ddd` `ddl` `ddlj` `ddlt` `ddr` `dds` `ddw` | These are the open files of a running process. `ol` lists the files that are open here, `on <file>` opens another one. |
| `de` `de-*` `dec` `del` `delj` `delt` `des` `desu` | These watchpoints belong to a running process. `aes` steps the emulation, `aesue <expression>` steps until the expression matches, `aei; aeim; aeip` starts the emulation at the current address. |
| `dg` `di` `dij` `diq` `dk` `dl` `doc` `dor` `dp` `dp-` `dp=` `dpT` `dpTj` `dpTt` `dpa` `dpc` `dpc*` `dpe` `dpf` `dpj` `dpk` `dpl` `dplj` `dplt` `dpt` `dpt=` `dtc` `dts+` `dts-` `dtsf` `dtsm` `dtst` `dw` | No process can be started, attached to or signalled here. The emulation runs code of the file instead, `aei; aeim; aeip` starts the emulation at the current address. |
| `dm` `dm+` `dm-` `dm.` `dm=` `dmL` `dmS` `dmSj` `dmd` `dmda` `dmdw` `dmhg` `dmhga` `dmhgb` `dmhgbg` `dmhgbj` `dmhgc` `dmhgd` `dmhgdj` `dmhgf` `dmhgg` `dmhgi` `dmhgj` `dmhgl` `dmhgm` `dmhgmj` `dmhgt` `dmhja` `dmhjb` `dmhjc` `dmhje` `dmhjei` `dmhw` `dmhwb` `dmhwbf` `dmhwbj` `dmhwbt` `dmhwj` `dmhwt` `dmi` `dmiQ` `dmia` `dmiaQ` `dmiaj` `dmiaq` `dmij` `dmiq` `dmj` `dml` `dmm` `dmm.` `dmm.j` `dmmj` `dmp` `dmq` `dmt` | This command reads the memory of a running process. `oml` lists what is mapped here, `iS` the sections and `ii` the imports of the file. |
| `dr` `dr=` `drA` `drAj` `drF` `dra` `dra+` `dra-` `dra0` `draS` `drab` `draj` `dras` `draw` `drc` `drcc` `drd` `drf` `drf-` `dri` `drj` `dro` `droj` `droq` `drot` `drp` `drpc` `drpcj` `drpg` `drpj` `drpo` `drq` `drr` `drrj` `drt` `drx` `drx-` | This command reads the registers of a running process. `ar` shows and sets the registers of the emulation, `aei; aeim; aeip` starts the emulation at the current address. |
| `dsb` `dsf` `dsi` `dsl` `dso` `dsp` `dss` `dsu` `dsue` `dsuf` `dsui` `dsuir` | This command steps a running process. `aes` steps the emulation, `aeso` steps over a call, `aesu <address>` goes on to an address, `aei; aeim; aeip` starts the emulation at the current address. |
| `dtg` `dtgi` | This graph has the calls that a running process made. `agc` draws the calls of the open file. |
| `dx` `dxa` `dxe` `dxr` `dxs` | This command runs code inside a process. `aex <hex>` runs the bytes of an instruction in the emulation, `aei; aeim; aeip` starts the emulation at the current address. |
| `idpd` `idpdj` | Rizin has no network connection here. Attach the pdb file to the project, then idp <file> loads it. In the page, Find debug file in the Explorer view looks for it. |
| `ks` | A query shell waits for typed lines, and commands here run without them. k <name>/* lists what is in a namespace, k <name>/<key> reads a value and k <name>/<key>=<value> sets one. |
| `o--` | The open program cannot be closed from here. ol lists the files and o- <fd> closes one that was opened beside it. |
| `oc` | Another program cannot take the place of the open one here. Open the other file as a project of its own, or beside this one with o <file> <address>. |
| `ood` `oodf` `oodr` | This starts the program in a debugger, and no program can run here. aei; aeim; aeip prepares the emulator and aes takes a step in it. |
| `oom` | The open file is a copy in memory already, so the original never changes here. oo+ opens it for writing. |
| `p==0v` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==0 prints it. |
| `p==Av` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==A prints it. |
| `p==Cv` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==C prints it. |
| `p==Fv` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==F prints it. |
| `p==Iv` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==I prints it. |
| `p==Mv` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==M prints it. |
| `p==Sv` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==S prints it. |
| `p==av` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==a prints it. |
| `p==cv` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==c prints it. |
| `p==ev` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==e prints it. |
| `p==iv` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==i prints it. |
| `p==jv` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==j prints it. |
| `p==mv` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==m prints it. |
| `p==pv` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==p prints it. |
| `p==sv` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==s prints it. |
| `p==v` | An interactive histogram draws on a whole terminal, which rizin does not have here. p== prints it. |
| `p==zv` | An interactive histogram draws on a whole terminal, which rizin does not have here. p==z prints it. |
| `pCD` | This shows the registers and the stack of a running program, and nothing runs here. ar shows the emulated registers. |
| `pkill` | Other programs of this computer are out of reach here, so none can be ended. |
| `toe` | An editor program cannot be started here. tc <type> shows a type as C code and td "struct name { int a; };" defines one. In the page, the Types view edits them. |
| `v` `vl` `vs` | Panels draw on a whole terminal, which rizin does not have here. In the page, the View menu puts a second pane beside the view. |
| `wfs` | This writes what arrives over a network connection, which commands cannot open here. wff <file> writes the bytes of a file and wx those you type. |
| `ye` | An editor program cannot be started here. ywx <hex> puts bytes into the clipboard and yx shows them. |

## options of the programs of rizin

the programs themselves cannot be started here. typed with an option, each is answered with the sentence of that option.

### rz-ax

| option | what does the same |
| --- | --- |
| `=N` | `%vi 0x46` shows a number in base 10, `%b 0x46` in base 2, `%o 0x46` in base 8 and `%X 0x46` in base 16. |
| `-a` | `ascii` prints the table. |
| `-b` | `% 0b01000101` shows a binary number in every form, and `ps @x:4576` shows bytes as text. |
| `-B` | `pxb 4 @x:74657874` shows the bits of bytes, and `%x he` gives the bytes of a text. |
| `-d` | `%vi 0x3` prints a number in base 10. |
| `-D` | `%b64- cml6aW4=` decodes a text. |
| `-e` | `pxw 4 @x:00000033` reads 4 bytes from the last to the first. |
| `-E` | `%b64 rizin` encodes a text. |
| `-f` | `% 6.3+2.1` keeps the fractional part. |
| `-F` | Nothing can be typed into a running command here. Write the bytes behind @x: instead: `p8 2 @x:4142` prints them. |
| `-H` | `%?` lists the commands that calculate, `%??` the operators. |
| `-i` | `pc 3 @x:41420a` writes bytes as a C array. |
| `-I` | `pcj 4 @x:b9ac6ed2` shows the four parts of an IP address, and `%x+ 3530468537` gives such bytes for a number. `%v 1+(2<<8)+(3<<16)+(4<<24)` is the number of 1.2.3.4. |
| `-k` | `%vi 33+3` keeps to base 10, `%v 0x33+3` to base 16. |
| `-l` | Every answer ends with a new line here, as `%b64 rizin` shows. |
| `-L` | `%X 0b111111111` shows a binary number in base 16. |
| `-m` | `ptd @x:d2029649` reads the time from 4 bytes, and `%x+ 1234567890` gives these bytes for a number. |
| `-n` | `%x+ 0x1234` gives the bytes of a number, without the zeros behind them. |
| `-N` | `pcp 4 @x:34120000` writes bytes with a \x before each, and `%x+ 0x1234` gives the bytes of a number. |
| `-o` | `% 0162` shows an octal number in every form, and `ps @x:727a` shows bytes as text. |
| `-p` | `%b 0xb3` shows the bits of a number, the lowest at the end. |
| `-r` | `% 0x1234` shows a number in every form. |
| `-s` | `%x- 434a50` shows bytes as text. |
| `-S` | `%x CJP` gives the bytes of a text, and `p8 16` those of the open file. |
| `-t` | `pt @x:d2029649` reads the time from 4 bytes, and `%x+ 1234567890` gives these bytes for a number. |
| `-u` | `%u 389289238` shows a size with its unit. |
| `-w` | `%vi2 0xffff` reads a number of 16 bits with its sign, `%vi1` one of 8, `%vi4` of 32 and `%vi8` of 64. |
| `-W` | `ptn @x:0080c5b2cd5fc901` reads the time from 8 bytes. |
| `-x` | `%h linux` gives the hash of a text. |

### rz-bin

| option | what does the same |
| --- | --- |
| `-@` | `is. @ main` shows the symbol at an address, `iS. @ main` the section. |
| `-A` | `iA` lists the programs inside the file. |
| `-a` | Open the file with the start option -a. In the page it goes into the dialog that opens a file, on the server into the options of context_create. |
| `-b` | Open the file with the start option -b. In the page it goes into the dialog that opens a file, on the server into the options of context_create. |
| `-B` | Open the file with the start option -B. In the page it goes into the dialog that opens a file, on the server into the options of context_create. |
| `-F` | Open the file with the start option -F. In the page it goes into the dialog that opens a file, on the server into the options of context_create. |
| `-c` | `ic` lists the classes. |
| `-cc` | `icc` shows the classes as source code. |
| `-C` | No command makes a new program file. `wx 90` changes bytes of the open one after `oo+`. |
| `-d` | `id` shows the lines of the debug information. |
| `-dd` | Commands have no network connection here. In the page, Find debug file in the Explorer view looks for it. |
| `-D` | `iD c++ _Z3foov` shows what a name stands for. |
| `-e` | `ie` shows the entry points. |
| `-ee` | `iee` lists the constructors and destructors. |
| `-E` | `iE` lists the exports. |
| `-f` | `iA` lists the programs inside the file. The one to read is chosen when the file is opened. |
| `-g` | `ia` shows everything about the file. |
| `-G` | The place of a header inside a larger file cannot be given here. `iH` shows the header that was found. |
| `-H` | `iH` shows the header and `ih` its fields. |
| `-i` | `ii` lists the imports. |
| `-I` | `iI` describes the file. |
| `-j` | A j behind the name of a command gives its answer as JSON, like `isj`. |
| `-k` | `ik *` shows what is stored about the file. |
| `-K` | `iS md5` lists the sections with a checksum of each, and `ph md5 @! 16` takes that of 16 bytes. |
| `-l` | `il` lists the libraries. |
| `-L` | `iL` lists the file formats, `iL elf64` describes one. |
| `-m` | `ix. @ main` shows the source line of an address. |
| `-M` | `iM` shows the address of main. |
| `-n` | `is~main` shows the symbols with a name, `iS~text` the sections and `ii~main` the imports. |
| `-N` | `e search.str.min_length=8` sets the shortest text and `e search.str.max_length=64` the longest. `izz` then searches again. |
| `-o` | `iS > sections.txt` writes the answer of a command into a file. |
| `-O` | `p8 $SS @ section..text` prints the bytes of a section, and `iC` shows the signature of the file. |
| `-p` | `iS` and `is` show the place in the file beside each address. |
| `-P` | `idp <file>` loads a PDB file, `idpi <file>` shows it. |
| `-PP` | Commands have no network connection here. In the page, Find debug file in the Explorer view looks for it. |
| `-q` | A q behind the name of a command gives less, like `isq`. |
| `-qq` | `isQ` and `izQ` give only the names. |
| `-Q` | No library can be loaded into a process here. `iI~baddr` shows the address that the file asks for. |
| `-r` | `fl` lists the flags that were made from the file. |
| `-R` | `ir` lists the relocations. |
| `-s` | `is` lists the symbols. |
| `-S` | `iS` lists the sections. |
| `-SS` | `iSS` lists the segments. |
| `-SSS` | No command prints this list. `iSS` shows the addresses of the segments and `iS` those of the sections in them. |
| `-T` | `iC` shows the signature. |
| `-u` | `e bin.filter=false` keeps names that occur twice as they are. It counts for the next file. |
| `-U` | `iR` lists the resources. |
| `-V` | `iV` shows the version information. |
| `-w` | `iw` lists the try and catch blocks. |
| `-x` | A file that holds others is unpacked when it is opened. `iA` lists the programs inside the open one. |
| `-Y` | `B` looks for the base address. |
| `-z` | `iz` lists the strings of the data sections. |
| `-zz` | `izz` lists the strings of the whole file. |
| `-zzz` | `izz` lists the strings of the whole file. |
| `-Z` | `iZ` shows the size. |

### rz-asm

| option | what does the same |
| --- | --- |
| `-a` | `pa nop @a:arm:32` takes another processor for one command. |
| `-A` | `ao 1 @x:90` describes an instruction. |
| `-b` | `pa nop @a:arm:32` takes a processor and its bits for one command. |
| `-B` | `pr 2 @x:90c3 > code.bin` writes bytes into a file, and `wff <file>` puts those of a file at the current address. |
| `-c` | `pad eff30880 @a:arm:16 @e:asm.cpu=cortexm` takes another CPU for one command. |
| `-C` | `pc 2 @x:90c3` writes bytes as a C array. |
| `-d` | `pad 90c3` disassembles bytes. |
| `-D` | `pi 2 @x:90c3` disassembles bytes, and `pdj 2 @x:90c3` gives the bytes of each instruction too. |
| `-e` | `pad e12fff1e @a:arm:32 @e:cfg.bigendian=true` reads the bytes in the other order where the processor knows both. |
| `-E` | `pade 90c3` shows the ESIL of bytes. |
| `-f` | `waf <file>` assembles a file and writes it at the current address. |
| `-F` | `pi 1 @e:asm.syntax=att` shows another syntax and `pi 1 @e:asm.pseudo=true` pseudo code. |
| `-i` | `pi 1 @x:90c3 @ +1` starts one byte later. Leave the first bytes out where they are typed. |
| `-I` | `aoi 2 @x:90c3` shows the RzIL of bytes. |
| `-j` | `pdj 1 @x:90` gives an instruction as JSON. |
| `-k` | `pi 1 @e:asm.os=windows` takes the names of another system for one command. |
| `-l` | `p8 4 @x:90` prints a number of bytes, and `pi 1 @x:90c3` a number of instructions. |
| `-L` | `La` lists the processors. |
| `-m` | `Lac arm` lists the CPUs of a processor. |
| `-o` | `pad ebfe @ 0x100` disassembles for an address, and `pa "jmp 0x100" @ 0x100` assembles for it. |
| `-@` | `pad ebfe @ 0x100` disassembles for an address, and `pa "jmp 0x100" @ 0x100` assembles for it. |
| `-O` | `pa nop > code.txt` writes the answer into a file. |
| `-p` | `pi 1 @e:asm.pseudo=true` shows pseudo code. |
| `-q` | `pa nop` prints only the bytes. |
| `-s` | `pi 1 @e:asm.syntax=att` shows another syntax. |
| `-w` | `aod nop` describes an instruction. |
| `-x` | `pxw 4 @x:90c30000` shows bytes as numbers of 4 bytes. |

### rz-hash

| option | what does the same |
| --- | --- |
| `-a` | `ph sha256 @! 16` takes the digest of 16 bytes from the current address, `phl` lists the algorithms. |
| `-b` | `ph md5 @! 16` takes as many bytes as stand behind @!. |
| `-B` | `ph md5 @! 16 @@s:0x400000 0x400030 16` takes the digest of each block of 16 bytes between two addresses. |
| `-c` | `%== one one; %v` answers 0 when two words are the same. A digest of `ph md5 @! 16` can stand there between backticks. |
| `-D` | `woD <algorithm> <key> <iv>` decrypts the current block in its place, after `oo+`. |
| `-E` | `woE <algorithm> <key> <iv>` encrypts the current block in its place, after `oo+`. |
| `-e` | A digest is always printed from its first byte. The checksum tool of the server also gives the usual order where Rizin prints another. `ph crc32 @! 16` prints one. |
| `-f` | `ph md5 @! 16 @ +16` begins 16 bytes further. |
| `-t` | `ph md5 @! 16 @ +16` ends after 16 bytes: the number behind @! is the length. |
| `-i` | `ph md5 @x:900150983cd24fb0d6963f7d28e17f72` takes the digest of a digest. Type it again with each answer. |
| `-I` | `woE <algorithm> <key> <iv>` takes it as the last word. |
| `-j` | No command prints a digest as JSON. The checksum tool of the server does, and `ph md5 @! 16` prints the digest alone. |
| `-k` | No command draws this picture of a digest. `ph md5 @! 16` prints the digest. |
| `-K` | No command takes a key for a digest. `woE <algorithm> <key> <iv>` takes one for a cipher. |
| `-L` | `phl` lists the algorithms. |
| `-n` | `ph md5 @! 16` prints only the digest. |
| `-q` | `ph md5 @! 16` prints only the digest. |
| `-s` | `ph md5 @s:abc` takes the digest of a text. |
| `-S` | Type the seed as bytes after the others: `ph md5 @x:61626373656564` is the digest of abc with the seed "seed", and before them for a seed with ^. |
| `-x` | `ph md5 @x:616263` takes the digest of bytes. |

### rz-find

| option | what does the same |
| --- | --- |
| `-a` | `e search.align=4` finds only what begins at a multiple of 4. |
| `-b` | `b 64` sets the size of a block. |
| `-B` | Open the file with the start option -n. In the page it goes into the dialog that opens a file, on the server into the options of context_create. |
| `-C` | `e scr.color=0` turns the colors off. |
| `-e` | `/z h.llo r` searches a regular expression in text and `/xr ff.c3` one in bytes. |
| `-E` | Programs of the computer cannot be started here. `pi 1 @@f:hit*` runs a command of Rizin at each find. |
| `-R` | `pi 1 @@f:hit*` runs a command at each find of the last search. |
| `-f` | `e search.from=0x400000` sets where a search begins, after `e search.in=range`. |
| `-t` | `e search.to=0x400100` sets where a search ends, after `e search.in=range`. |
| `-F` | `/F <file>` searches the bytes of a file. |
| `-i` | `/m` finds known file formats, and `iI` describes the open file. |
| `-I` | `ii~main` shows the imports with a name. |
| `-j` | A j behind the name of a search gives its answer as JSON, like `/xj 90`. |
| `-m` | `/m` finds known file formats. |
| `-M` | `/x 5548:ff00` compares only the bits that are set in the mask behind the colon. |
| `-n` | A search goes on after places that cannot be read. `/x 90` searches everything that search.in names. |
| `-q` | A q behind the name of a search gives only the addresses, like `/xq 90`. |
| `-r` | Every find becomes a flag. `fl~hit` lists them. |
| `-s` | `/z hello` searches a text. |
| `-S` | `is~main` shows the symbols with a name. |
| `-V` | Only the open file is searched. `ol` shows its name. |
| `-w` | `/z hello l utf16le` searches a wide text. |
| `-x` | `/x 90c3` searches bytes. |
| `-X` | `px 16 @@f:hit*` shows the bytes at each find of the last search. |
| `-z` | `izz` lists the strings of the whole file. |
| `-Z` | `ps @@f:hit*` shows the text at each find of the last search. |

### rz-diff

| option | what does the same |
| --- | --- |
| `-0` | `iI > first.txt` writes the answer for one program into a file. |
| `-1` | `iI > second.txt` writes the answer for the other program into a file, and `diff <file> <file>` compares two. |
| `-a` | Open the file with the start option -a. In the page it goes into the dialog that opens a file, on the server into the options of context_create. |
| `-b` | Open the file with the start option -b. In the page it goes into the dialog that opens a file, on the server into the options of context_create. |
| `-A` | Compare analysis in the page and compare_contexts on the server compare two programs that were opened as projects of their own. Rows that only moved count as equal there. `iS` shows the place in the file beside each address. |
| `-B` | `aaa` analyzes the open program. |
| `-C` | `e scr.color=0` turns the colors off. |
| `-d` | No command measures the distance of two files. `diff <file> <file>` shows the lines that differ and `cf <file>` the bytes. |
| `-d ssdeep` | `ph ssdeep @! 4096` prints this hash of the open file. No command measures the distance of two of them. |
| `-e` | `e key=value` changes a setting. |
| `-H` | `cX <address>` shows two places side by side. `o <file> <address>` opens a second file beside the first. |
| `-i` | `%== one two; %v` answers 0 when two words are the same. |
| `-j` | `cfj <file>` compares with a file and gives the answer as JSON. |
| `-K` | `eco` lists the color themes and `eco <theme>` takes one. |
| `-q` | The answers have no headings here. `cf <file>` shows only the bytes that differ. |
| `-S` | The answers fit the place they are shown in. `e scr.columns=80` sets a width. |
| `-t` | `cf <file>` compares bytes and `diff <file> <file>` lines. Compare analysis in the page and compare_contexts on the server compare two programs that were opened as projects of their own. |
| `-T` | The times of the files are not compared. `date` shows the current time. |
| `-V` | No command says more than it does already. `cf <file>` shows every byte that differs. |
| `-t bytes` | `cf <file>` compares the bytes from the current address with a file. |
| `-t lines` | `diff <file> <file>` compares two text files. |
| `-t functions` | Compare analysis in the page and compare_contexts on the server compare two programs that were opened as projects of their own. `afl` lists the functions of the open one. |
| `-t graphs` | Compare analysis in the page and compare_contexts on the server compare two programs that were opened as projects of their own. They also show the blocks of two functions. `agf` draws one. |
| `-t symbols` | Compare analysis in the page and compare_contexts on the server compare two programs that were opened as projects of their own. `is` lists the symbols of the open one. |
| `-t sections` | Compare analysis in the page and compare_contexts on the server compare two programs that were opened as projects of their own. `iS` lists the sections of the open one. |
| `-t classes` | `o <file> <address>` opens the second program beside the first, `ob <id>` goes from one to the other. `ic > first.txt` writes the classes of one into a file, and `diff <file> <file>` compares two such files. |
| `-t command` | `o <file> <address>` opens the second program beside the first, `ob <id>` goes from one to the other. `iI > first.txt` writes the answer of one into a file, and `diff <file> <file>` compares two such files. |
| `-t entries` | `o <file> <address>` opens the second program beside the first, `ob <id>` goes from one to the other. `ie > first.txt` writes the entry points of one into a file, and `diff <file> <file>` compares two such files. |
| `-t fields` | `o <file> <address>` opens the second program beside the first, `ob <id>` goes from one to the other. `ih > first.txt` writes the fields of one into a file, and `diff <file> <file>` compares two such files. |
| `-t imports` | `o <file> <address>` opens the second program beside the first, `ob <id>` goes from one to the other. `iiq > first.txt` writes the imports of one into a file, and `diff <file> <file>` compares two such files. |
| `-t libraries` | `o <file> <address>` opens the second program beside the first, `ob <id>` goes from one to the other. `il > first.txt` writes the libraries of one into a file, and `diff <file> <file>` compares two such files. |
| `-t strings` | `o <file> <address>` opens the second program beside the first, `ob <id>` goes from one to the other. `izQ > first.txt` writes the strings of one into a file, and `diff <file> <file>` compares two such files. |

### rz-sign

| option | what does the same |
| --- | --- |
| `-a` | `aaa` analyzes the open program. |
| `-aa` | `aaaa` analyzes the open program further. |
| `-c` | No command turns one format into the other. `Fd <file>` shows what is in a file, and `Fc <file>` writes the functions of the open program in the format that the name ends with, .pat or .sig. |
| `-d` | `Fd <file>` shows what is in a file of signatures. |
| `-e` | `e key=value` changes a setting. |
| `-o` | `Fc <file>` writes the signatures of the functions into a file, after `aaa`. |
| `-q` | `Fd <file>` prints only what is in the file. |

### rz-ar

| option | what does the same |
| --- | --- |
| `-l` | The page shows what is in an archive when it is opened, list_members does on the server. |
| `-o` | Nothing has to be unpacked into a folder. The page opens a file of an archive by itself, context_create does with its name as member. |
| `-q` | Nothing has to be unpacked, so there is no output to keep back. |

## only in the page

| commands | why |
| --- | --- |
| `oa` `obs` | A server opens one program of a universal binary, `context_create` asks which. |
| `oo` `oo+` | A server writes when it was started with that right, whatever the mode of the file is. |

## works

an example of each. the last column names the command that shows what it changed.

### a, analysis

| command | example | seen with |
| --- | --- | --- |
| `a8` | `a8 4883c001` |  |
| `a8j` | `a8j 4883c001` |  |
| `aF` | `aF @ main` | `afl` |
| `aIa` | `aIa` | `afl` |
| `aIf` | `aIf @ main` | `afl` |
| `aL` | `aL` |  |
| `aLc` | `aLc arm` |  |
| `aLj` | `aLj` |  |
| `aO` | `aO` |  |
| `aOd` | `aOd @! 32 @ main` |  |
| `aOe` | `aOe @! 32 @ main` |  |
| `aOj` | `aOj` |  |
| `aOs` | `aOs @! 32 @ main` |  |
| `aa` | `aa` | `aflc` |
| `aaC` | `aaC` | `acl` |
| `aaS` | `aaS` | `aflc` |
| `aaT` | `wx cc5589e5c3 @ 0x400241`, then `aaT 64 @ 0x400240` |  |
| `aaa` | `aaa` | `aflc` |
| `aaaa` | `aaaa` | `aflc` |
| `aac` | `aac` | `aflc` |
| `aaci` | `aaci` | `aflc` |
| `aad` | `af- @ sym.half; axd 0x4002a0 @ 0x400232`, then `aad` | `afl` |
| `aae` | `aae` | `axl~?` |
| `aaef` | `aaf`, then `aaef` | `axl~?` |
| `aaf` | `aaf` | `aflc` |
| `aafe` | `aei; aeim; aeip @ main`, then `aafe` | `ar rax` |
| `aafr` | `aafr 0x100` | `aflc` |
| `aaft` | `aa`, then `aaft` | `afvl @ main` |
| `aai` | `aai` |  |
| `aaij` | `aaij` |  |
| `aaj` | `aar`, then `aaj` | `afl` |
| `aalg` | `aalg` | `fl~sym.go` |
| `aalor` | `aalor` | `axl~CODE` |
| `aalos` | `aalos` | `fl~stub.` |
| `aan` | `aap`, then `aan` | `afl` |
| `aanr` | `aa`, then `tn sym.choose`, then `aanr` | `afb @ main` |
| `aap` | `aap` | `aflc` |
| `aar` | `aar` | `axl~?` |
| `aas` | `aas` | `aflc` |
| `aat` | `td "struct pair { int first; int second; }"`, then `avga both "struct pair" @ 0x401358`, then `wx bf581340008b4704c3 @ sym.half`, then `af- @ sym.half`, then `af @ sym.half`, then `aat sym.half` | `pd 3 @ sym.half` |
| `aau` | `aau 1` |  |
| `aav` | `aav` | `axl~?` |
| `abi` | `abi` |  |
| `abij` | `abij` |  |
| `abil` | `abil` |  |
| `abl` | `abl` |  |
| `ablj` | `ablj` |  |
| `ablq` | `ablq` |  |
| `ablt` | `ablt` |  |
| `abt` | `abt 0x400232` |  |
| `abtj` | `abtj 0x40022a @ main` |  |
| `ac` | `ac Three` | `acl` |
| `ac-` | `ac Three`, then `acn Three Four`, then `ac- Four` | `acl` |
| `acb` | `ac Three`, then `acn Three Four`, then `ac Two`, then `acb Four Two` | `acbl Four` |
| `acb-` | `ac Three`, then `acn Three Four`, then `ac Two`, then `acb Four Two`, then `acb- Four 0` | `acbl Four` |
| `acbl` | `ac Three`, then `acn Three Four`, then `ac Two`, then `acb Four Two`, then `acbl Four` |  |
| `acblj` | `ac Three`, then `acn Three Four`, then `ac Two`, then `acb Four Two`, then `acblj Four` |  |
| `acg` | `acg` |  |
| `aci` | `ac Three`, then `acn Three Four`, then `aci Four` |  |
| `acij` | `ac Three`, then `acn Three Four`, then `acij Four` |  |
| `acil` | `ac Three`, then `acn Three Four`, then `acil Four` |  |
| `acl` | `acl` |  |
| `aclj` | `aclj` |  |
| `acll` | `acll` |  |
| `acm` | `ac Three`, then `acn Three Four`, then `acm Four go 0x1000` | `acll` |
| `acm-` | `ac Three`, then `acn Three Four`, then `acm Four go 0x1000`, then `acmn Four go went`, then `acm- Four went` | `acll` |
| `acmn` | `ac Three`, then `acn Three Four`, then `acm Four go 0x1000`, then `acmn Four go went` | `acll` |
| `acn` | `ac Three`, then `acn Three Four` | `acl` |
| `acv` | `ac Three`, then `acn Three Four`, then `acv Four 0x1000` | `acvl Four` |
| `acv-` | `ac Three`, then `acn Three Four`, then `acv Four 0x1000`, then `acv- Four 0` | `acvl Four` |
| `acvf` | `acvf 0` |  |
| `acvfj` | `acvfj 0` |  |
| `acvl` | `ac Three`, then `acn Three Four`, then `acv Four 0x1000`, then `acvl Four` |  |
| `acvlj` | `ac Three`, then `acn Three Four`, then `acv Four 0x1000`, then `acvlj Four` |  |
| `ad` | `ad 4` |  |
| `adf` | `s 0x400300`, then `af+ made`, then `afb+ 0x400300 0x400300 4`, then `afb+ 0x400300 0x400310 4`, then `adf` |  |
| `adfg` | `adfg` |  |
| `adj` | `adj 4` |  |
| `adk` | `adk` |  |
| `adkj` | `adkj` |  |
| `adt` | `adt 0 0x500000` |  |
| `ae` | `ae 1,rax,+` |  |
| `aeC` | `aeC 8 @ sym.half` | `ar rax` |
| `aeH` | `aeH` |  |
| `aea` | `aeimp`, then `aft @ main`, then `aea 4 @ 0x400250` |  |
| `aeaj` | `aeimp`, then `aft @ main`, then `aeaj 4 @ 0x400250` |  |
| `aeb` | `aeim`, then `aesu 0x400208`, then `aeb @ main` | `ar rip` |
| `aec` | `aei; aeim; aeip @ main`, then `db @ 0x400208`, then `aec` | `ar rip` |
| `aecb` | `aei; aeim; aeip @ main`, then `aets+`, then `db @ main+1`, then `aes; aes; aes`, then `aecb` | `ar rip` |
| `aecc` | `aei; aeim; aeip @ main`, then `aecc` | `ar rip` |
| `aecs` | `wx 0f05 @ main+4`, then `aei; aeim; aeip @ main`, then `aecs` | `ar rip` |
| `aecu` | `aei; aeim; aeip @ main`, then `aecu 0x400208` | `ar rip` |
| `aecue` | `aei; aeim; aeip @ main`, then `aecue 0x40020b,rip,-,!` | `ar rip` |
| `aef` | `aei; aeim; aeip @ main`, then `aef sym.half` | `ar rip` |
| `aefa` | `aefa main` |  |
| `aei` | `e esil.stats=true`, then `aei` | `aek a=1; aek a` |
| `aei-` | `e esil.stats=true`, then `aei`, then `aek a=1`, then `aei-` | `aek a` |
| `aeim` | `aeim` | `ar rsp` |
| `aeim-` | `aei; aeim`, then `aeim-` | `oml` |
| `aeimp` | `aeimp` | `ar rsp` |
| `aeip` | `aeip @ sym.half` | `ar rip` |
| `aek` | `e esil.stats=true`, then `aei`, then `aek a=1` | `aek a` |
| `aek-` | `e esil.stats=true`, then `aei`, then `aek a=1`, then `aek-` | `aek a` |
| `aepc` | `aepc main` | `ar rip` |
| `aes` | `aei; aeim; aeip @ main`, then `aes` | `ar rip` |
| `aesb` | `aei; aeim; aeip @ main`, then `aets+`, then `aes; aes`, then `aesb` | `ar rip` |
| `aeso` | `aei; aeim; aeip @ main`, then `aeso` | `ar rip` |
| `aesou` | `aei; aeim; aeip @ main`, then `aesou 0x40020b` | `ar rip` |
| `aesp` | `ar rdi=8`, then `aesp 3 @ 0x4002a0` | `ar rax` |
| `aess` | `aei; aeim; aeip @ main`, then `aess` | `ar rip` |
| `aessu` | `aei; aeim; aeip @ main`, then `aessu 0x40020b` | `ar rip` |
| `aessue` | `aei; aeim; aeip @ main`, then `aessue 0x40020b,rip,-,!` | `ar rip` |
| `aesu` | `aei; aeim; aeip @ main`, then `aesu 0x400208` | `ar rip` |
| `aesue` | `aei; aeim; aeip @ main`, then `aesue 0x40020b,rip,-,!` | `ar rip` |
| `aesuo` | `aei; aeim; aeip @ main`, then `aesuo call` | `ar rip` |
| `aets+` | `aei; aeim; aeip @ main`, then `aets+` | `aes; aes; aesb; ar rip` |
| `aets-` | `aei`, then `aets+`, then `aets-` | `aets+` |
| `aex` | `aex 4883c001` | `ar rax` |
| `aezi` | `aezi` | `aezv PC` |
| `aezs` | `aei; aeim; aezi @ main`, then `aezs` | `aezv PC` |
| `aezse` | `aezi`, then `aezs; aezse` |  |
| `aezsej` | `aei; aeim; aezi @ main`, then `aezsej` |  |
| `aezsu` | `aeim`, then `aezi @ main`, then `aezsu 0x40020b` | `aezv PC` |
| `aezsue` | `aei; aeim; aezi @ main`, then `aezsue 0x400212` |  |
| `aezv` | `aezi @ main`, then `aezv rax 5` | `aezv rax` |
| `aezvj` | `aezi @ main`, then `aezvj` |  |
| `aezvq` | `aezi @ main`, then `aezvq` |  |
| `aezvt` | `aezi @ main`, then `aezvt` |  |
| `af` | `af @ main` | `afl` |
| `af+` | `af+ made` | `afl` |
| `af-` | `af @ main`, then `af- @ main` | `afl` |
| `af-*` | `af @ main`, then `af-*` | `afl` |
| `afB` | `afB 32 @ main`, then `afB 64 @ main` | `afi @ main~bits` |
| `afM` | `afM` |  |
| `afS` | `afS 64 @ main` | `afi @ main~stack` |
| `afT` | `afT` |  |
| `afTj` | `afTj` |  |
| `afa` | `aeip @ 0x40021e`, then `afa` |  |
| `afal` | `e dbg.funcarg=true`, then `aeip @ 0x40021e`, then `afal` |  |
| `afb` | `afb` |  |
| `afb+` | `s 0x400300`, then `af+ made`, then `afb+ 0x400300 0x400300 4` | `afb` |
| `afb-` | `afb- @ main+0x1c` | `afb @ main` |
| `afb-*` | `afb-* @ sym.half` | `afb @ sym.half` |
| `afb=` | `afb=` |  |
| `afbc` | `afbc 0x40022a 0xff @ main` | `afbj @ main` |
| `afbe` | `afbe 0x40022a 0x400232 @ main` | `afb @ main` |
| `afbet` | `td "enum hue { red, green, blue, black };"`, then `afbet 0x400257 hue @ sym.choose` | `pd 6 @ 0x400257` |
| `afbi` | `afbi` |  |
| `afbij` | `afbij` |  |
| `afbil` | `afbil` |  |
| `afbiq` | `afbiq` |  |
| `afbit` | `afbit` |  |
| `afbj` | `afbj` |  |
| `afbq` | `afbq` |  |
| `afbr` | `afbr` |  |
| `afbrj` | `afbrj` |  |
| `afbt` | `afbt` |  |
| `afc` | `afn start @ main`, then `afc ms @ start` | `afc @ start` |
| `afcl` | `afcl` |  |
| `afclj` | `afclj` |  |
| `afclk` | `afclk` |  |
| `afcll` | `afcll` |  |
| `afco` | `afco calls.sdb` | `afcl~made` |
| `afcr` | `afcr` |  |
| `afcrj` | `afcrj` |  |
| `afd` | `afd` |  |
| `afdj` | `afdj` |  |
| `afi` | `afi` |  |
| `afii` | `afii printf @ main` | `afii @ main` |
| `afii-` | `afii printf @ main`, then `afii- @ main` | `afii @ main` |
| `afiij` | `afii puts @ main`, then `afiij @ main` |  |
| `afij` | `afij` |  |
| `afis` | `afis` |  |
| `afisa` | `afisa` |  |
| `afisaj` | `afisaj` |  |
| `afisat` | `afisat` |  |
| `afisj` | `afisj` |  |
| `afist` | `afist` |  |
| `afit` | `afit` |  |
| `afj` | `wv4 0xffffff64 @ 0x400300`, then `wv4 0xffffff6a @ 0x400304`, then `wv4 0xffffff72 @ 0x400308`, then `wv4 0xffffff78 @ 0x40030c`, then `afj 0x400300 4 @ 0x400250` | `fl~case.` |
| `afl` | `afl` |  |
| `afl+` | `afl+` |  |
| `afl.` | `afl.` |  |
| `afl.j` | `afl.j` |  |
| `afl=` | `afl=` |  |
| `aflc` | `aflc` |  |
| `aflj` | `aflj` |  |
| `afll` | `afll` |  |
| `aflm` | `aflm` |  |
| `aflmj` | `aflmj` |  |
| `aflmq` | `aflmq` |  |
| `aflq` | `aflq` |  |
| `aflt` | `aflt` |  |
| `afm` | `afm sym.half @ sym.choose` | `afl` |
| `afn` | `afn start @ main` | `afl` |
| `afna` | `afna @ main` |  |
| `afns` | `afns` |  |
| `afnsj` | `afnsj` |  |
| `afo` | `afo` |  |
| `afoj` | `afoj` |  |
| `afr` | `afr @ main` | `afl` |
| `afs` | `afs int main(int argc, char **argv) @ main` | `afs @ main` |
| `afsb` | `afsb` |  |
| `afsbj` | `afsbj` |  |
| `afsj` | `afsj` |  |
| `afsr` | `afs int main(int argc, char **argv) @ main`, then `afsr void @ main` | `afs @ main` |
| `aft` | `aeim`, then `aft @ main` | `afvl @ main` |
| `afu` | `afu main+0x20 @ main` | `afi @ main~size` |
| `afv-` | `afvn count var_1ch @ main`, then `afvt count int @ main`, then `afv- count @ main` | `afvl @ main` |
| `afv=` | `afv=` |  |
| `afv=j` | `afv=j` |  |
| `afvR` | `afvR` |  |
| `afvRj` | `afvRj` |  |
| `afvW` | `afvW` |  |
| `afvWj` | `afvWj` |  |
| `afva` | `afvs-* @ main`, then `afva @ main` | `afvl @ main` |
| `afvc` | `afvcs var_1ch ">1" @ main`, then `afvc @ main` |  |
| `afvc-` | `afvcs var_1ch ">1" @ main`, then `afvc- var_1ch @ main` | `afvc @ main` |
| `afvcj` | `afvcs var_1ch ">1" @ main`, then `afvcj @ main` |  |
| `afvcs` | `afvcs var_1ch ">1" @ main` | `afvc @ main` |
| `afvd` | `afvd` |  |
| `afvf` | `afvf` |  |
| `afvfj` | `afvfj` |  |
| `afvl` | `afvl` |  |
| `afvlj` | `afvlj` |  |
| `afvll` | `afvll` |  |
| `afvlt` | `afvlt` |  |
| `afvn` | `afvn count var_1ch @ main` | `afvl @ main` |
| `afvr` | `afvr rdi count int @ sym.choose` | `afvr @ sym.choose` |
| `afvr-` | `afvr rdi count int @ sym.choose`, then `afvr- count @ sym.choose` | `afvr @ sym.choose` |
| `afvr-*` | `afvr-* @ sym.choose` | `afvr @ sym.choose` |
| `afvrg` | `afvrg rdi 0x400254 @ sym.choose` | `afvR @ sym.choose` |
| `afvrj` | `afvrj @ sym.choose` |  |
| `afvrs` | `afvrs rdi 0x400254 @ sym.choose` | `afvW @ sym.choose` |
| `afvs` | `afvs -0x1c more int @ main` | `afvl @ main` |
| `afvs-` | `afvs -0x1c more int @ main`, then `afvs- more @ main` | `afvl @ main` |
| `afvs-*` | `afvs-* @ main` | `afvl @ main` |
| `afvsg` | `afvsg -0x1c 0x400200 @ main` | `afvR @ main` |
| `afvsj` | `afvsj` |  |
| `afvss` | `afvss -0x1c 0x400200 @ main` | `afvW @ main` |
| `afvt` | `afvt var_1ch int @ main` | `afvl @ main` |
| `afvx` | `afvx` |  |
| `afvxa` | `afvxa @ sym.choose` |  |
| `afvxaj` | `afvxaj @ sym.choose` |  |
| `afvxj` | `afvxj` |  |
| `afvxv` | `afvxv` |  |
| `afvxvj` | `afvxvj` |  |
| `afx` | `afx` |  |
| `afxj` | `afxj` |  |
| `ag-` | `agn one body`, then `ag-` | `agg` |
| `agA` | `agA` |  |
| `agC` | `agC` |  |
| `agCi` | `agCi` |  |
| `agF` | `agF` |  |
| `agI` | `agI` |  |
| `agR` | `agR` |  |
| `aga` | `aga` |  |
| `agc` | `agc` |  |
| `age` | `agn one body`, then `agn two`, then `age one two` | `agg` |
| `age-` | `agn one body`, then `agn two`, then `age one two`, then `age- one two` | `agg` |
| `agf` | `agf gml @ main` |  |
| `agg` | `agn one`, then `agn two`, then `age one two`, then `agg` |  |
| `agi` | `agi dot` |  |
| `agl` | `agl` |  |
| `agn` | `agn two` | `agg` |
| `agn-` | `agn one body`, then `agn two`, then `agn- two` | `agg` |
| `agr` | `agr` |  |
| `ags` | `ags` |  |
| `agw` | `agw dataref graph.gv @ main` |  |
| `agx` | `agx` |  |
| `ah-` | `ahs 2`, then `ah-` | `ahl` |
| `ah-*` | `ah-*` | `ahl` |
| `ahF` | `ahF 16` | `ahl` |
| `ahF-` | `ahF 16`, then `ahF-` | `ahl` |
| `ahS` | `ahS jz` | `ahl` |
| `ahS-` | `ahS jz`, then `ahS-` | `ahl` |
| `aha` | `aha arm` | `ahl` |
| `aha-` | `s 0x40021e`, then `aha arm`, then `aha-` | `ahl` |
| `ahb` | `ahb 32` | `ahl` |
| `ahb-` | `ahb 32`, then `ahb-` | `ahl` |
| `ahc` | `ahc 0x400200` | `ahl` |
| `ahc-` | `ahc 0x400200`, then `ahc-` | `ahl` |
| `ahd` | `ahd nop` | `ahl` |
| `ahd-` | `ahd nop`, then `ahd-` | `ahl` |
| `ahe` | `ahe 1,rax,=` | `ahl` |
| `ahe-` | `ahe 1,rax,=`, then `ahe-` | `ahl` |
| `ahf` | `ahf 0x400200` | `ahl` |
| `ahf-` | `ahf 0x400200`, then `ahf-` | `ahl` |
| `ahh` | `ahh` | `ahl` |
| `ahh-` | `ahh`, then `ahh-` | `ahl` |
| `ahi` | `ahi 10` | `ahl` |
| `ahi-` | `ahi 10`, then `ahi-` | `ahl` |
| `ahie` | `ahie hue` | `ahl` |
| `ahie-` | `ahie hue`, then `ahie-` | `ahl` |
| `ahl` | `ahl` |  |
| `ahl.` | `s 0x40021e`, then `aha arm`, then `ahl.` |  |
| `ahl.j` | `s 0x40021e`, then `aha arm`, then `ahl.j` |  |
| `ahlj` | `ahlj` |  |
| `aho` | `aho nop` | `ahl` |
| `aho-` | `aho nop`, then `aho-` | `ahl` |
| `ahp` | `ahp 0x400200` | `ahl` |
| `ahp-` | `ahp 0x400200`, then `ahp-` | `ahl` |
| `ahr` | `ahr 1` | `ahl` |
| `ahr-` | `ahr 1`, then `ahr-` | `ahl` |
| `ahs` | `ahs 2` | `ahl` |
| `ahs-` | `ahs 4`, then `ahs-` | `ahl` |
| `aht` | `td "struct pair { int first; int second; };"`, then `wx 8b4704 @ 0x400200`, then `aht pair.second @ 0x400200` | `ahl` |
| `aht-` | `td "struct pair { int first; int second; };"`, then `wx 8b4704 @ 0x400200`, then `aht pair.second @ 0x400200`, then `aht- @ 0x400200` | `ahl` |
| `ahts` | `ahts 4` |  |
| `ahtsj` | `ahtsj 4` |  |
| `ahv` | `ahv 5` | `ahl` |
| `ahv-` | `ahv 5`, then `ahv-` | `ahl` |
| `ai` | `ai` |  |
| `aii` | `aii puts` | `aii` |
| `aii-` | `aii puts`, then `aii-` | `aii` |
| `aiij` | `aii puts`, then `aiij` |  |
| `aij` | `aij` |  |
| `an` | `an chosen @ 0x40021e` | `afl~chosen` |
| `anj` | `anj @ 0x40021e` |  |
| `ao` | `ao` |  |
| `aoc` | `aoc 5` |  |
| `aod` | `aod mov` |  |
| `aoda` | `aoda` |  |
| `aoe` | `aoe` |  |
| `aoi` | `aoi` |  |
| `aoip` | `aoip` |  |
| `aoj` | `aoj` |  |
| `aom` | `aom mov` |  |
| `aoma` | `aoma` |  |
| `aos` | `aos` |  |
| `ar` | `ar rax=7` | `ar rax` |
| `ar=` | `ar=` |  |
| `arA` | `arA` |  |
| `arAj` | `arAj` |  |
| `arF` | `arF st0` |  |
| `arR` | `arR` |  |
| `arRj` | `arRj` |  |
| `arT` | `arT` |  |
| `arTj` | `arTj` |  |
| `ara` | `ara` |  |
| `ara+` | `ara+` | `araS` |
| `ara-` | `ara-` | `araS` |
| `ara0` | `ar rax=9`, then `ara0` | `arab` |
| `araS` | `araS` |  |
| `arab` | `arab` |  |
| `araj` | `araj` |  |
| `aras` | `ar rax=9`, then `aras` | `ar rax` |
| `araw` | `araw 0102030405060708` | `arab` |
| `arc` | `arc` |  |
| `arcc` | `arcc` |  |
| `ard` | `ar rax=7`, then `ard` |  |
| `arf` | `arf` |  |
| `arf-` | `arf-` |  |
| `ari` | `ari` |  |
| `arj` | `arj` |  |
| `aro` | `aro` |  |
| `aroj` | `aroj` |  |
| `aroq` | `aroq` |  |
| `arot` | `arot` |  |
| `arp` | `arp` |  |
| `arpc` | `arpo regs.txt`, then `arpc` |  |
| `arpcj` | `arpcj` |  |
| `arpg` | `arpg regs.gdb` |  |
| `arpj` | `arpj` |  |
| `arpo` | `arpo regs.txt` | `arp` |
| `arq` | `arq` |  |
| `arr` | `arr` |  |
| `arrj` | `arrj` |  |
| `art` | `art` |  |
| `as` | `as 1` |  |
| `asc` | `asc exit` |  |
| `asca` | `asca exit` |  |
| `ascii` | `ascii` |  |
| `asl` | `asl` |  |
| `aslj` | `aslj` |  |
| `asn` | `asn exit` |  |
| `asr` | `asr 60` |  |
| `av` | `av` |  |
| `avD` | `avD @ main` | `pd 40 @ main~Virtual` |
| `avga` | `avga made int @ 0x400240` | `avgl` |
| `avgc` | `avgcs numbers ">1"`, then `avgc` |  |
| `avgc-` | `avgcs numbers ">1"`, then `avgc- numbers` | `avgc` |
| `avgcj` | `avgcs numbers ">1"`, then `avgcj` |  |
| `avgcs` | `avgcs numbers ">1"` | `avgc` |
| `avgd` | `avgd 0x400300` | `avgl` |
| `avgl` | `avgl` |  |
| `avglj` | `avglj` |  |
| `avglq` | `avglq` |  |
| `avglt` | `avglt` |  |
| `avgm` | `avgm numbers` | `avgl` |
| `avgn` | `avga made int @ 0x400240`, then `avgt made char`, then `avgn made other` | `avgl` |
| `avgp` | `avgp numbers` |  |
| `avgt` | `avga made int @ 0x400240`, then `avgt made char` | `avgl` |
| `avgx` | `avgx greeting` |  |
| `avgxj` | `avgxj greeting` |  |
| `avgxq` | `avgxq greeting` |  |
| `avj` | `avj` |  |
| `avr` | `avr @ 0x403d80` |  |
| `avrD` | `avrD 6Animal` |  |
| `avra` | `avra` |  |
| `avraj` | `avraj` |  |
| `avrj` | `avrj @ 0x403d80` |  |
| `avrr` | `avrr` | `acl` |
| `avx` | `avD @ main`, then `avx method.Dog.speak` |  |
| `avxj` | `avD @ main`, then `avxj method.Dog.speak` |  |
| `avxt` | `avD @ main`, then `avxt method.Dog.speak` |  |
| `ax` | `s 0x400300`, then `ax main` | `axl~0x400300` |
| `ax-` | `s 0x400300`, then `ax main`, then `ax- main` | `axl~0x400300` |
| `ax-*` | `ax-*` | `axl` |
| `axC` | `s 0x400300`, then `axC main` | `axl~0x400300` |
| `axc` | `s 0x400300`, then `axc main` | `axl~0x400300` |
| `axd` | `s 0x400300`, then `axd main` | `axl~0x400300` |
| `axf` | `axf @ 0x40021e` |  |
| `axfj` | `axfj @ 0x40021e` |  |
| `axfq` | `axfq @ 0x40021e` |  |
| `axg` | `axg @ sym.choose` |  |
| `axgj` | `axgj @ sym.choose` |  |
| `axl` | `axl` |  |
| `axlj` | `axlj` |  |
| `axlq` | `axlq` |  |
| `axm` | `axm sym.choose` | `axt` |
| `axs` | `s 0x400300`, then `axs main` | `axl~0x400300` |
| `axt` | `axt @ sym.choose` |  |
| `axtg` | `axtg @ sym.choose` |  |
| `axtj` | `axtj @ sym.choose` |  |
| `axtl` | `axtl @ sym.choose` |  |
| `axtq` | `axtq @ sym.choose` |  |

### p, print

| command | example | seen with |
| --- | --- | --- |
| `p-` | `p-` |  |
| `p-e` | `p-e 32` |  |
| `p-h` | `p-h` |  |
| `p-ht` | `p-ht 8` |  |
| `p-j` | `p-j 8` |  |
| `p2` | `p2 32 @ main @e:scr.color=0` |  |
| `p6d` | `p6d @! 24` |  |
| `p6e` | `p6e @! 9 @ 0x2004` |  |
| `p8` | `p8 8 @ main` |  |
| `p8f` | `p8f @ main` |  |
| `p8j` | `p8j 8 @ main` |  |
| `p=` | `p=` |  |
| `p=0` | `p=0 8` |  |
| `p=2` | `p=2 @ main` |  |
| `p==` | `p== @e:scr.color=0` |  |
| `p==0` | `p==0 8 @e:scr.color=0` |  |
| `p==A` | `p==A 8 @ main @e:scr.color=0` |  |
| `p==C` | `p==C 8 @e:scr.color=0` |  |
| `p==F` | `p==F 8 @e:scr.color=0` |  |
| `p==I` | `p==I 8 @e:scr.color=0` |  |
| `p==M` | `p==M 8 @e:scr.color=0` |  |
| `p==S` | `p==S 8 @e:scr.color=0` |  |
| `p==a` | `b 100`, then `af-*`, then `wb 7500 @ main`, then `af @ main`, then `p==a 2 @e:scr.color=0` |  |
| `p==c` | `b 100`, then `wb e800000000 @ main`, then `p==c 2 @e:scr.color=0` |  |
| `p==e` | `p==e 8 @e:scr.color=0` |  |
| `p==i` | `b 100`, then `wb cc @ main`, then `p==i 2 @e:scr.color=0` |  |
| `p==j` | `b 100`, then `wb eb00 @ main`, then `p==j 2 @e:scr.color=0` |  |
| `p==m` | `f+ f1 1 @ main+1; f+ f2 1 @ main+2; f+ f3 1 @ main+3; f+ f4 1 @ main+4; f+ f5 1 @ main+5; f+ f6 1 @ main+6; f+ f7 1 @ main+7; f+ f8 1 @ main+8; f+ f9 1 @ main+9; f+ f10 1 @ main+10; f+ f11 1 @ main+11; f+ f12 1 @ main+12; f+ f13 1 @ main+13; f+ f14 1 @ main+14; f+ f15 1 @ main+15; f+ f16 1 @ main+16; f+ f17 1 @ main+17; f+ f18 1 @ main+18; f+ f19 1 @ main+19; f+ f20 1 @ main+20`, then `p==m 2 @e:scr.color=0` |  |
| `p==p` | `p==p 8 @e:scr.color=0` |  |
| `p==s` | `b 100`, then `wb cd80 @ main`, then `p==s 2 @e:scr.color=0` |  |
| `p==z` | `p==z 8 @e:scr.color=0` |  |
| `p=A` | `p=A 8 @ main` |  |
| `p=C` | `p=C 8` |  |
| `p=F` | `p=F 8` |  |
| `p=I` | `p=I 8` |  |
| `p=M` | `p=M 8` |  |
| `p=S` | `p=S 8` |  |
| `p=a` | `p=a 8 @ main` |  |
| `p=c` | `p=c 8 @ main` |  |
| `p=d` | `p=d` |  |
| `p=e` | `p=e 8` |  |
| `p=i` | `p=i 8 @ main` |  |
| `p=j` | `p=j 8 @ main` |  |
| `p=m` | `p=m 8 @ main` |  |
| `p=p` | `p=p 8` |  |
| `p=r` | `p=r` |  |
| `p=rj` | `p=rj 0.5 0.2` |  |
| `p=rl` | `p=rl 0.5 0.2` |  |
| `p=rq` | `p=rq 0.5 0.2` |  |
| `p=rt` | `p=rt 0.5 0.2` |  |
| `p=s` | `p=s 8 @ main` |  |
| `p=z` | `p=z 8` |  |
| `pB` | `pB 2 @ main` |  |
| `pCA` | `pCA 6 @ main` |  |
| `pCa` | `pCa 6 @ main` |  |
| `pCd` | `pCd 6 @ main` |  |
| `pCw` | `pCw 6 @ main` |  |
| `pCx` | `pCx 6 @ main` |  |
| `pD` | `pD 16 @ main` |  |
| `pDj` | `pDj 16 @ main` |  |
| `pDq` | `pDq 16 @ main` |  |
| `pDt` | `pDt 16 @ main` |  |
| `pF8` | `pF8 @! 1216` |  |
| `pF8j` | `pF8j @! 1216` |  |
| `pFA` | `pFA` |  |
| `pFa` | `pFa @! 804` |  |
| `pFas` | `pFas @! 804` |  |
| `pFasj` | `pFasj @! 804` |  |
| `pFasq` | `pFasq @! 804` |  |
| `pFb` | `pFb` |  |
| `pFbv` | `pFbv` |  |
| `pFp` | `pFp @! 851` |  |
| `pFpj` | `pFpj @! 851` |  |
| `pFx` | `pFx @! 804` |  |
| `pFxj` | `pFxj @! 804` |  |
| `pI` | `pI 16 @ main` |  |
| `pIf` | `pIf @ main` |  |
| `pK` | `pK 32 @ main` |  |
| `pa` | `pa nop` |  |
| `pad` | `pad 90c3` |  |
| `pade` | `pade 90c3` |  |
| `pae` | `pae nop` |  |
| `pb` | `pb 16 @ main` |  |
| `pc` | `pc 16 @ main` |  |
| `pc*` | `pc* 16 @ main` |  |
| `pcA` | `pcA 16 @ main` |  |
| `pcJ` | `pcJ 16 @ main` |  |
| `pca` | `pca 16 @ main` |  |
| `pcb` | `pcb 16 @ main` |  |
| `pcd` | `pcd @! 16 @ main` |  |
| `pcg` | `pcg 16 @ main` |  |
| `pch` | `pch @ main` |  |
| `pcj` | `pcj 16 @ main` |  |
| `pck` | `pck 16 @ main` |  |
| `pcn` | `pcn 16 @ main` |  |
| `pco` | `pco 16 @ main` |  |
| `pcp` | `pcp 16 @ main` |  |
| `pcr` | `pcr 16 @ main` |  |
| `pcs` | `pcs 16 @ main` |  |
| `pcw` | `pcw @! 16 @ main` |  |
| `pcy` | `pcy 16 @ main` |  |
| `pd` | `Cd 4 2 @ 0x2010` | `pd 1 @ 0x2010` |
| `pdC` | `pdC @ main` |  |
| `pdCj` | `CC shown here @ main`, then `pdCj 8 @ main` |  |
| `pdJ` | `pdJ 2 @ main` |  |
| `pdR` | `pdR @ main` |  |
| `pdRj` | `pdRj @! 32 @ main` |  |
| `pdRq` | `pdRq @! 32 @ main` |  |
| `pda` | `pda 8 @ main` |  |
| `pda=` | `pda= 8 @ main` |  |
| `pdaj` | `pdaj 4 @ main` |  |
| `pdaq` | `pdaq 8 @ main` |  |
| `pdb` | `pdb @ main` |  |
| `pdbJ` | `pdbJ @ main` |  |
| `pdbj` | `pdbj @ main` |  |
| `pdd` | `pdd @ main` |  |
| `pddA` | `pddA @ main` |  |
| `pdda` | `pdda @ main` |  |
| `pddb` | `pddb @ main` |  |
| `pddc` | `pddc @ main` | `pd 1 @ 0x400208` |
| `pddf` | `pddf` |  |
| `pddi` | `pddi @ main` |  |
| `pddj` | `pddj @ main` |  |
| `pddo` | `pddo @ main` |  |
| `pddt` | `pddt` |  |
| `pdg` | `pdg @ main` |  |
| `pdga` | `pdga` | `pi 2 @ main` |
| `pdgd` | `pdgd @ main` |  |
| `pdgx` | `pdgx @ main` |  |
| `pdgj` | `pdgj @ main` |  |
| `pdgo` | `pdgo @ main` |  |
| `pdgs` | `pdgs` |  |
| `pdgss` | `pdgss` |  |
| `pdgsd` | `pdgsd 4 @ main` |  |
| `pdg*` | `pdg* @ main` |  |
| `pdz` | `pdz @ main` |  |
| `pdzj` | `pdzj @ main` |  |
| `pdz*` | `pdz* @ main` |  |
| `pdzo` | `pdzo @ main` |  |
| `pdza` | `pdza @ main` |  |
| `pdzaa` | `pdzaa` |  |
| `pdze` | `pdze` |  |
| `pde` | `pde 6 @ main` |  |
| `pdeQ` | `pdeQ 6 @ main` |  |
| `pdej` | `pdej 3 @ main` |  |
| `pdeq` | `pdeq 6 @ main` |  |
| `pdf` | `pdf @ main` |  |
| `pdfj` | `pdfj @ main` |  |
| `pdfs` | `pdfs @ main` |  |
| `pdfsj` | `pdfsj @ main` |  |
| `pdj` | `pdj 2 @ main` |  |
| `pdk` | `pdk` |  |
| `pdkj` | `pdkj` |  |
| `pdl` | `pdl 5 @ main` |  |
| `pdlj` | `pdlj 5 @ main` |  |
| `pdp` | `pdp @ section..init_array` |  |
| `pdpj` | `pdpj 4 @ section..init_array` |  |
| `pdpq` | `pdpq 4 @ section..init_array` |  |
| `pdq` | `pdq 4 @ main` |  |
| `pdr` | `pdr @ main` |  |
| `pdr.` | `pdr. @ main` |  |
| `pdr.j` | `pdr.j @ main` |  |
| `pdrj` | `pdrj @ main` |  |
| `pds` | `pds 64 @ main` |  |
| `pdsb` | `pdsb @ main` |  |
| `pdsbj` | `pdsbj @ main` |  |
| `pdsf` | `pdsf @ main` |  |
| `pdsfj` | `pdsfj @ main` |  |
| `pdsj` | `pdsj 64 @ main` |  |
| `pdt` | `pdt 4 @ main` |  |
| `pf` | `pf xxd @ 0` |  |
| `pf-` | `pfn head xxd one two three`, then `pf- head` | `pfn~head` |
| `pf-*` | `pf-*` | `pfn` |
| `pf.j` | `pfn head x4x4d4 one two three`, then `pf.j head @ 0` |  |
| `pf.q` | `pfn head x4x4d4 one two three`, then `pf.q head @ 0` |  |
| `pfc` | `pfc xxd a b c @ 0` |  |
| `pfd` | `pfd xxd a b c @ 0` |  |
| `pfj` | `pfj xxd @ 0` |  |
| `pfn` | `pf-*` | `pfn` |
| `pfnj` | `pfnj` |  |
| `pfo` | `pfo` |  |
| `pfq` | `pfq xxd @ 0` |  |
| `pfv` | `pfv xxd @ 0` |  |
| `ph` | `ph md5 @! 16 @ main` |  |
| `phl` | `phl` |  |
| `phlj` | `phlj` |  |
| `phlq` | `phlq` |  |
| `phlt` | `phlt` |  |
| `pi` | `pi 4 @ main` |  |
| `pia` | `pia 4 @ main` |  |
| `pib` | `pib @ main` |  |
| `pie` | `pie 4 @ main` |  |
| `pif` | `pif @ main` |  |
| `pifc` | `pifc @ main` |  |
| `pifcj` | `pifcj @ main` |  |
| `pifj` | `pifj @ main` |  |
| `pir` | `pir @ main` |  |
| `pir.` | `pir. @ main` |  |
| `pir.j` | `pir.j @ main` |  |
| `pirj` | `pirj @ main` |  |
| `piu` | `piu 8 @ main` |  |
| `piuj` | `piuj 8 @ main` |  |
| `piuq` | `piuq 8 @ main` |  |
| `pix` | `pix 90c3` |  |
| `pj` | `pj` |  |
| `pk` | `pk 32 @ main` |  |
| `plf` | `plf @ main` |  |
| `pm` | `pm @ 0` |  |
| `pmj` | `pmj @ 0` |  |
| `po2` | `po2 @! 8 @ main` |  |
| `po4` | `po4 @! 8 @ main` |  |
| `po8` | `po8 @! 8 @ main` |  |
| `poA` | `poA 0f @! 8 @ main` |  |
| `poa` | `poa 01 @! 8 @ main` |  |
| `pod` | `pod 02 @! 8 @ main` |  |
| `pol` | `pol 01 @! 8 @ main` |  |
| `pom` | `pom 02 @! 8 @ main` |  |
| `poo` | `poo 0f @! 8 @ main` |  |
| `por` | `por 01 @! 8 @ main` |  |
| `pos` | `pos 01 @! 8 @ main` |  |
| `pox` | `pox ff @! 8 @ main` |  |
| `pp0` | `pp0 8` |  |
| `pp1` | `pp1 8` |  |
| `pp2` | `pp2 @ 0xffff` |  |
| `pp4` | `pp4 16` |  |
| `pp8` | `pp8 16` |  |
| `ppa` | `ppa 8` |  |
| `ppd` | `ppd 32` |  |
| `ppd/` | `ppd/ 0x42414141` |  |
| `ppf` | `ppf 8` |  |
| `ppn` | `ppn 8` |  |
| `pr` | `pr 8 @ 0x2004` |  |
| `prc` | `prc 32 @ main @e:scr.color=0` |  |
| `prg` | `prg @! 46 @ 4` |  |
| `prgv` | `prgv @! 46 @ 4` |  |
| `prx` | `prx @ 0x460` |  |
| `prz` | `prz @ 0x2004` |  |
| `ps` | `ps @ 0x2004` |  |
| `ps+` | `ps+` |  |
| `ps+j` | `ps+j` |  |
| `psM` | `psM` |  |
| `psMj` | `psMj` |  |
| `psW` | `psW` |  |
| `psWj` | `psWj` |  |
| `psb` | `psb @ 0x460` |  |
| `psbj` | `psbj @ 0x460` |  |
| `psbq` | `psbq @ 0x460` |  |
| `psc` | `psc @ 0x2004` |  |
| `psi` | `psi @ 0x460` |  |
| `psij` | `psij @ 0x460` |  |
| `psj` | `psj @ 0x2004` |  |
| `psm` | `psm` |  |
| `psmj` | `psmj` |  |
| `psn` | `psn @ 0x2004` |  |
| `psnj` | `psnj @ 0x2004` |  |
| `psp` | `psp` |  |
| `pspj` | `pspj` |  |
| `pss` | `pss @ 0x2004` |  |
| `psu` | `psu @ 0x2004` |  |
| `psuj` | `psuj @ 0x2004` |  |
| `psw` | `psw` |  |
| `pswj` | `pswj` |  |
| `pt` | `pt` |  |
| `pt.` | `pt. ` |  |
| `ptd` | `ptd @! 4 @ 16` |  |
| `pth` | `pth @! 4 @ 12` |  |
| `ptn` | `ptn @! 8 @ 4` |  |
| `pu` | `pu 8 @ 0x2004` |  |
| `pu0` | `pu0 8 @ 0x2004` |  |
| `puw` | `puw 8 @ 0x2004` |  |
| `pv` | `pv @ main` |  |
| `pv1` | `pv1 @ main` |  |
| `pv1j` | `pv1j 2 @ main` |  |
| `pv2` | `pv2 @ main` |  |
| `pv2j` | `pv2j 2 @ main` |  |
| `pv4` | `pv4 @ main` |  |
| `pv4j` | `pv4j 2 @ main` |  |
| `pv8` | `pv8 @ main` |  |
| `pv8j` | `pv8j 2 @ main` |  |
| `pvj` | `pvj @ main` |  |
| `pwd` | `pwd` |  |
| `px` | `px 32 @ main` |  |
| `px0` | `px0 @ 0x2004` |  |
| `pxA` | `pxA 64 @ main` |  |
| `pxAl` | `pxAl 64 @ main` |  |
| `pxF` | `pxF 4 x w @ main` |  |
| `pxFj` | `pxFj 4 x w @ main` |  |
| `pxH` | `pxH 8 @ main` |  |
| `pxHj` | `pxHj 8 @ main` |  |
| `pxQ` | `pxQ 16 @ main` |  |
| `pxQj` | `pxQj 16 @ main` |  |
| `pxW` | `pxW 8 @ main` |  |
| `pxWj` | `pxWj 8 @ main` |  |
| `pxX` | `pxX 4 @ main` |  |
| `pxa` | `pxa 64 @ main` |  |
| `pxb` | `pxb 8 @ main` |  |
| `pxc` | `pxc 32 @ main` |  |
| `pxd` | `pxd 16 @ main` |  |
| `pxdh` | `pxdh 16 @ main` |  |
| `pxdhj` | `pxdhj 8 @ main` |  |
| `pxdj` | `pxdj 8 @ main` |  |
| `pxdq` | `pxdq 16 @ main` |  |
| `pxdqj` | `pxdqj 16 @ main` |  |
| `pxdw` | `pxdw 16 @ main` |  |
| `pxdwj` | `pxdwj 8 @ main` |  |
| `pxe` | `pxe 32 @ main` |  |
| `pxf` | `pxf @ main` |  |
| `pxh` | `pxh 16 @ main` |  |
| `pxhj` | `pxhj 8 @ main` |  |
| `pxi` | `pxi 32 @ main` |  |
| `pxj` | `pxj 8 @ main` |  |
| `pxl` | `pxl 2 @ main` |  |
| `pxlj` | `pxlj 2 @ main` |  |
| `pxo` | `pxo 16 @ main` |  |
| `pxq` | `pxq 16 @ main` |  |
| `pxqj` | `pxqj 16 @ main` |  |
| `pxr` | `pxr 32 @ section..init_array` |  |
| `pxr1` | `pxr1 4 @ section..init_array` |  |
| `pxr1j` | `pxr1j 4 @ section..init_array` |  |
| `pxr1q` | `pxr1q 4 @ section..init_array` |  |
| `pxr1t` | `pxr1t 4 @ section..init_array` |  |
| `pxr2` | `pxr2 4 @ section..init_array` |  |
| `pxr2j` | `pxr2j 4 @ section..init_array` |  |
| `pxr2q` | `pxr2q 4 @ section..init_array` |  |
| `pxr2t` | `pxr2t 4 @ section..init_array` |  |
| `pxr4` | `pxr4 8 @ section..init_array` |  |
| `pxr4j` | `pxr4j 8 @ section..init_array` |  |
| `pxr4q` | `pxr4q 8 @ section..init_array` |  |
| `pxr4t` | `pxr4t 8 @ section..init_array` |  |
| `pxr8` | `pxr8 16 @ section..init_array` |  |
| `pxr8j` | `pxr8j 16 @ section..init_array` |  |
| `pxr8q` | `pxr8q 16 @ section..init_array` |  |
| `pxr8t` | `pxr8t 16 @ section..init_array` |  |
| `pxrj` | `pxrj 16 @ section..init_array` |  |
| `pxrq` | `pxrq 16 @ section..init_array` |  |
| `pxrt` | `pxrt 16 @ section..init_array` |  |
| `pxs` | `pxs 256 @ 0` |  |
| `pxt` | `wx 0400000008000000 @ 0x2010` | `pxt @! 8 @ 0x2010` |
| `pxtj` | `wx 0400000008000000 @ 0x2010`, then `pxtj @! 8 @ 0x2010` |  |
| `pxw` | `pxw 16 @ main` |  |
| `pxwj` | `pxwj 8 @ main` |  |
| `pxx` | `pxx @ 0x2004` |  |

### x, hexdump

| command | example | seen with |
| --- | --- | --- |
| `x` | `x 32 @ main` |  |
| `xc` | `xc 32 @ main` |  |
| `xj` | `xj 8 @ main` |  |

### i, about the file

| command | example | seen with |
| --- | --- | --- |
| `i` | `i` |  |
| `iA` | `iA` |  |
| `iAj` | `iAj` |  |
| `iAq` | `iAq` |  |
| `iAt` | `iAt` |  |
| `iC` | `iC` |  |
| `iCj` | `iCj` |  |
| `iD` | `iD c++ _ZN3foo3barEv` |  |
| `iDl` | `iDl` |  |
| `iDlj` | `iDlj` |  |
| `iDlq` | `iDlq` |  |
| `iDlt` | `iDlt` |  |
| `iE` | `iE` |  |
| `iE.` | `iE. @ main` |  |
| `iE.j` | `iE.j @ main` |  |
| `iE.q` | `iE.q @ main` |  |
| `iE.t` | `iE.t @ main` |  |
| `iEj` | `iEj` |  |
| `iEq` | `iEq` |  |
| `iEt` | `iEt` |  |
| `iH` | `iH` |  |
| `iHj` | `iHj` |  |
| `iI` | `iI` |  |
| `iIj` | `iIj` |  |
| `iIq` | `iIq` |  |
| `iIt` | `iIt` |  |
| `iL` | `iL elf64` |  |
| `iLj` | `iLj` |  |
| `iLq` | `iLq` |  |
| `iLt` | `iLt` |  |
| `iM` | `iM` |  |
| `iMj` | `iMj` |  |
| `iMq` | `iMq` |  |
| `iMt` | `iMt` |  |
| `iR` | `iR` |  |
| `iRj` | `iRj` |  |
| `iRt` | `iRt` |  |
| `iS` | `iS` |  |
| `iS.` | `iS. @ entry0` |  |
| `iS.j` | `iS.j` |  |
| `iS.t` | `iS.t` |  |
| `iS=` | `iS=` |  |
| `iSS` | `iSS` |  |
| `iSS.` | `iSS. @ entry0` |  |
| `iSS.j` | `iSS.j` |  |
| `iSS.t` | `iSS.t` |  |
| `iSSj` | `iSSj md5` |  |
| `iSSt` | `iSSt md5` |  |
| `iSj` | `iSj md5 sha1` |  |
| `iSq` | `iSq md5 sha1` |  |
| `iSt` | `iSt md5 sha1` |  |
| `iT` | `iT` |  |
| `iTj` | `iTj` |  |
| `iV` | `iV` |  |
| `iVj` | `iVj` |  |
| `iZ` | `iZ` |  |
| `iZj` | `iZj` |  |
| `ia` | `ia` |  |
| `iaj` | `iaj` |  |
| `iaq` | `iaq` |  |
| `ic` | `ic` |  |
| `icQ` | `icQ` |  |
| `ica` | `ica Shape @ 0x10000` | `fl~Shape` |
| `icc` | `icc Shape` |  |
| `icf` | `icf` |  |
| `icfQ` | `icfQ` |  |
| `icfj` | `icfj` |  |
| `icfq` | `icfq` |  |
| `icft` | `icft` |  |
| `icj` | `icj` |  |
| `icm` | `icm Shape` |  |
| `icmQ` | `icmQ Shape` |  |
| `icmj` | `icmj Shape` |  |
| `icmq` | `icmq Shape` |  |
| `icmt` | `icmt Shape` |  |
| `icq` | `icq` |  |
| `ics` | `ics` | `ts` |
| `ict` | `ict` |  |
| `id` | `id` |  |
| `idj` | `idj` |  |
| `idp` | `idp point.pdb` | `fl~pdb` |
| `idpi` | `idpi point.pdb` |  |
| `idpij` | `idpij point.pdb` |  |
| `idpj` | `idpj point.pdb` | `fl~pdb` |
| `idpx` | `idpx point.cab .` | `ls` |
| `idq` | `idq` |  |
| `ie` | `ie` |  |
| `iee` | `iee` |  |
| `ieej` | `ieej` |  |
| `ieeq` | `ieeq` |  |
| `ieet` | `ieet` |  |
| `iej` | `iej` |  |
| `ieq` | `ieq` |  |
| `iet` | `iet` |  |
| `ih` | `ih` |  |
| `ihj` | `ihj` |  |
| `ihq` | `ihq` |  |
| `iht` | `iht` |  |
| `ii` | `ii` |  |
| `iij` | `iij` |  |
| `iiq` | `iiq` |  |
| `iit` | `iit` |  |
| `ij` | `ij` |  |
| `ik` | `ik` |  |
| `il` | `il` |  |
| `ilj` | `ilj` |  |
| `ilq` | `ilq` |  |
| `ilt` | `ilt` |  |
| `im` | `im` |  |
| `imj` | `imj` |  |
| `imq` | `imq` |  |
| `imt` | `imt` |  |
| `inittime` | `inittime` |  |
| `iq` | `iq` |  |
| `ir` | `ir` |  |
| `irj` | `irj` |  |
| `irq` | `irq` |  |
| `irt` | `irt` |  |
| `is` | `is` |  |
| `is.` | `is. @ main` |  |
| `is.j` | `is.j @ main` |  |
| `is.q` | `is.q @ main` |  |
| `is.t` | `is.t @ main` |  |
| `isQ` | `isQ` |  |
| `isj` | `isj` |  |
| `isq` | `isq` |  |
| `ist` | `ist` |  |
| `it` | `it` |  |
| `iw` | `iw` |  |
| `iwj` | `iwj` |  |
| `iwt` | `iwt` |  |
| `ix` | `ix @ main` |  |
| `ix.` | `ix. @ main` |  |
| `ix.j` | `ix.j @ main` |  |
| `ixf` | `ixf @ main` |  |
| `ixfj` | `ixfj @ main` |  |
| `ixj` | `ixj @ main` |  |
| `iz` | `iz` |  |
| `iz-` | `iz- @ 0x400330` | `iz` |
| `izQ` | `izQ` |  |
| `izj` | `izj` |  |
| `izq` | `izq` |  |
| `izt` | `izt` |  |
| `izx` | `izx` |  |
| `izxQ` | `izxQ` |  |
| `izxj` | `izxj` |  |
| `izxq` | `izxq` |  |
| `izxt` | `izxt` |  |
| `izz` | `izz` |  |
| `izzQ` | `izzQ` |  |
| `izzj` | `izzj` |  |
| `izzq` | `izzq` |  |
| `izzt` | `izzt` |  |

### /, search

| command | example | seen with |
| --- | --- | --- |
| `/+` | `/+ hello` |  |
| `/+j` | `/+j hello` |  |
| `/+q` | `/+q hello` |  |
| `/+t` | `/+t hello` |  |
| `/C` | `/C/ call~?`, then `/C` |  |
| `/C-` | `/C/ call~?`, then `/C-` |  |
| `/C/` | `/C/ call` |  |
| `/C/j` | `/C/j call` |  |
| `/C/q` | `/C/q call` |  |
| `/C/t` | `/C/t call` |  |
| `/Cg` | `/C/ call~?`, then `/Cg` |  |
| `/Cgj` | `/C/ call~?`, then `/Cgj` |  |
| `/Cgl` | `/C/ call~?`, then `/Cgl` |  |
| `/Cj` | `/C/ call~?`, then `/Cj` |  |
| `/Ck` | `/C/ call~?`, then `/Ck rsp=-8` |  |
| `/Ckj` | `/C/ call~?`, then `/Ckj rsp=-8` |  |
| `/Ckq` | `/C/ call~?`, then `/Ckq rsp=-8` |  |
| `/Ckt` | `/C/ call~?`, then `/Ckt rsp=-8` |  |
| `/Cl` | `/C/ call~?`, then `/Cl 2` |  |
| `/Clj` | `/C/ call~?`, then `/Clj 2` |  |
| `/Cq` | `/C/ call~?`, then `/Cq` |  |
| `/Cs` | `/C/ call~?`, then `/Cs -8` |  |
| `/Csj` | `/C/ call~?`, then `/Csj -8` |  |
| `/Ct` | `/C/ call~?`, then `/Ct` |  |
| `/F` | `/F a64.elf 0 4` |  |
| `/Fj` | `/Fj a64.elf 0 4` |  |
| `/Fq` | `/Fq a64.elf 0 4` |  |
| `/Ft` | `/Ft a64.elf 0 4` |  |
| `/J` | `/J/ jmp~?`, then `/J` |  |
| `/J-` | `/J/ jmp~?`, then `/J-` |  |
| `/J/` | `/J/ jmp` |  |
| `/J/j` | `/J/j jmp` |  |
| `/J/q` | `/J/q jmp` |  |
| `/J/t` | `/J/t jmp` |  |
| `/Jg` | `/J/ jmp~?`, then `/Jg` |  |
| `/Jgj` | `/J/ jmp~?`, then `/Jgj` |  |
| `/Jgl` | `/J/ jmp~?`, then `/Jgl` |  |
| `/Jj` | `/J/ jmp~?`, then `/Jj` |  |
| `/Jk` | `/J/ jmp~?`, then `/Jk rax=0` |  |
| `/Jkj` | `/J/ jmp~?`, then `/Jkj rax=0` |  |
| `/Jkq` | `/J/ jmp~?`, then `/Jkq rax=0` |  |
| `/Jkt` | `/J/ jmp~?`, then `/Jkt rax=0` |  |
| `/Jl` | `/J/ jmp~?`, then `/Jl 2` |  |
| `/Jlj` | `/J/ jmp~?`, then `/Jlj 2` |  |
| `/Jq` | `/J/ jmp~?`, then `/Jq` |  |
| `/Js` | `/J/ jmp~?`, then `/Js 0` |  |
| `/Jsj` | `/J/ jmp~?`, then `/Jsj 0` |  |
| `/Jt` | `/J/ jmp~?`, then `/Jt` |  |
| `/O` | `/O 2 @ main+20` |  |
| `/Oj` | `/Oj 2 @ main+20` |  |
| `/P` | `/P 16` |  |
| `/Pj` | `/Pj 16` |  |
| `/Pq` | `/Pq 16` |  |
| `/Pt` | `/Pt 16` |  |
| `/R` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/R` |  |
| `/R-` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/R-` |  |
| `/R/` | `e search.in=io.maps.x`, then `/R/ ret` |  |
| `/R/j` | `e search.in=io.maps.x`, then `/R/j ret` |  |
| `/R/q` | `e search.in=io.maps.x`, then `/R/q ret` |  |
| `/R/t` | `e search.in=io.maps.x`, then `/R/t ret` |  |
| `/Rg` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rg` |  |
| `/Rgj` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rgj` |  |
| `/Rgl` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rgl` |  |
| `/Rj` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rj` |  |
| `/Rk` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rk rsp=8` |  |
| `/Rkj` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rkj rsp=8` |  |
| `/Rkq` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rkq rsp=8` |  |
| `/Rkt` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rkt rsp=8` |  |
| `/Rl` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rl 2` |  |
| `/Rlj` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rlj 2` |  |
| `/Rq` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rq` |  |
| `/Rs` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rs 8` |  |
| `/Rsj` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rsj 8` |  |
| `/Rt` | `e search.in=io.maps.x`, then `/R/ ret~?`, then `/Rt` |  |
| `/V1` | `/V1 1 2` |  |
| `/V1j` | `/V1j 1 2` |  |
| `/V1q` | `/V1q 1 2` |  |
| `/V1t` | `/V1t 1 2` |  |
| `/V2` | `/V2 1 2` |  |
| `/V2j` | `/V2j 1 2` |  |
| `/V2q` | `/V2q 1 2` |  |
| `/V2t` | `/V2t 1 2` |  |
| `/V4` | `/V4 1 2` |  |
| `/V4j` | `/V4j 1 2` |  |
| `/V4q` | `/V4q 1 2` |  |
| `/V4t` | `/V4t 1 2` |  |
| `/V8` | `/V8 1 2` |  |
| `/V8j` | `/V8j 1 2` |  |
| `/V8q` | `/V8q 1 2` |  |
| `/V8t` | `/V8t 1 2` |  |
| `/a` | `/a push rbp` |  |
| `/a1` | `/a1 1` |  |
| `/a1j` | `/a1j 1` |  |
| `/aI` | `wx ebfe @ entry0; /aI` |  |
| `/aIj` | `wx ebfe @ entry0; /aI`, then `/aIj` |  |
| `/aa` | `/aa mov` |  |
| `/aaj` | `/aaj mov` |  |
| `/ac` | `/ac mov` |  |
| `/acj` | `/acj mov` |  |
| `/ad` | `/ad "push;mov"` |  |
| `/ad/` | `/ad/ "push.*;mov.*"` |  |
| `/ad/a` | `/ad/a ret` |  |
| `/ad/aj` | `/ad/aj ret` |  |
| `/ad/j` | `/ad/j "push.*;mov.*"` |  |
| `/adj` | `/adj mov` |  |
| `/ae` | `/ae rax` |  |
| `/aej` | `/aej rax` |  |
| `/af` | `/af cpu` |  |
| `/afj` | `/afj cpu` |  |
| `/afl` | `/afl cpu` |  |
| `/aflj` | `/aflj cpu` |  |
| `/ai` | `/ai 0 10` |  |
| `/aij` | `/aij 0 10` |  |
| `/aj` | `/aj push rbp` |  |
| `/al` | `/al` |  |
| `/alj` | `/alj` |  |
| `/am` | `/am call` |  |
| `/amj` | `/amj call` |  |
| `/ao` | `/ao push rbp` |  |
| `/aoj` | `/aoj push rbp` |  |
| `/aq` | `/aq push rbp` |  |
| `/as` | `/as` |  |
| `/asj` | `/asj` |  |
| `/asl` | `/asl` |  |
| `/aslj` | `/aslj` |  |
| `/at` | `/at call` |  |
| `/atj` | `/atj call` |  |
| `/atl` | `/atl call` |  |
| `/atlj` | `/atlj call` |  |
| `/ce` | `/ce 1 8` |  |
| `/cef` | `/cef 0.1 1` |  |
| `/cefj` | `/cefj 0.1 1` |  |
| `/cefq` | `/cefq 0.1 1` |  |
| `/ceft` | `/ceft 0.1 1` |  |
| `/cej` | `/cej 1 8` |  |
| `/ceq` | `/ceq 1 8` |  |
| `/cet` | `/cet 1 8` |  |
| `/ch` | `/ch md5 7c9b272c4ba6b0f83804d9f0ec917632 16` |  |
| `/chj` | `/chj md5 7c9b272c4ba6b0f83804d9f0ec917632 16` |  |
| `/chq` | `/chq md5 7c9b272c4ba6b0f83804d9f0ec917632 16` |  |
| `/cht` | `/cht md5 7c9b272c4ba6b0f83804d9f0ec917632 16` |  |
| `/cm` | `/cm x509` |  |
| `/cmj` | `/cmj x509` |  |
| `/cmq` | `/cmq x509` |  |
| `/cmt` | `/cmt x509` |  |
| `/d` | `/d 01` |  |
| `/dj` | `/dj 01` |  |
| `/dq` | `/dq 01` |  |
| `/dt` | `/dt 01` |  |
| `/g` | `/g 0x400254 0x40025a` |  |
| `/gg` | `/gg 0x400200 0x400254` |  |
| `/ggj` | `/ggj 0x400200 0x400254` |  |
| `/gj` | `/gj 0x400254 0x40025a` |  |
| `/m` | `/m` |  |
| `/mb` | `/mb` |  |
| `/mj` | `/mj` |  |
| `/mq` | `/mq` |  |
| `/mt` | `/mt` |  |
| `/o` | `/o 2 @ main+20` |  |
| `/oj` | `/oj 2 @ main+20` |  |
| `/p` | `/p 4` |  |
| `/pj` | `/pj 4` |  |
| `/pq` | `/pq 4` |  |
| `/pt` | `/pt 4` |  |
| `/r` | `/r 0x400250` |  |
| `/ra` | `/ra 0x400250` |  |
| `/raj` | `/raj` |  |
| `/rc` | `/rc` |  |
| `/rcj` | `/rcj` |  |
| `/rj` | `/rj 0x400250` |  |
| `/rr` | `/rr` |  |
| `/rrj` | `/rrj` |  |
| `/rw` | `/rw` |  |
| `/rwj` | `/rwj` |  |
| `/rx` | `/rx` |  |
| `/rxj` | `/rxj` |  |
| `/v` | `/v 4 [0x1,0x5]` |  |
| `/v1` | `/v1 1` |  |
| `/v1j` | `/v1j 1` |  |
| `/v1q` | `/v1q 1` |  |
| `/v1t` | `/v1t 1` |  |
| `/v2` | `/v2 1` |  |
| `/v2j` | `/v2j 1` |  |
| `/v2q` | `/v2q 1` |  |
| `/v2t` | `/v2t 1` |  |
| `/v4` | `/v4 1` |  |
| `/v4j` | `/v4j 1` |  |
| `/v4q` | `/v4q 1` |  |
| `/v4t` | `/v4t 1` |  |
| `/v8` | `/v8 1` |  |
| `/v8j` | `/v8j 1` |  |
| `/v8q` | `/v8q 1` |  |
| `/v8t` | `/v8t 1` |  |
| `/vj` | `/vj 4 [0x1,0x5]` |  |
| `/vq` | `/vq 4 [0x1,0x5]` |  |
| `/vt` | `/vt 4 [0x1,0x5]` |  |
| `/x` | `/x 5548:ffff` |  |
| `/xj` | `/xj 55..89` |  |
| `/xq` | `/xq 55..89` |  |
| `/xr` | `/xr U[H]` |  |
| `/xrj` | `/xrj U[H]` |  |
| `/xrq` | `/xrq U[H]` |  |
| `/xrt` | `/xrt UH` |  |
| `/xt` | `/xt 55..89` |  |
| `/z` | `/z hello l utf8` |  |
| `/zj` | `/zj hello i` |  |
| `/zq` | `/zq hello i` |  |
| `/zt` | `/zt hello i` |  |

### w, write

| command | example | seen with |
| --- | --- | --- |
| `w` | `w hello\\n` | `p8` |
| `w0` | `w0 4` | `p8` |
| `w1+` | `w1+` | `p8` |
| `w1-` | `w1- 2` | `p8` |
| `w2+` | `w2+ 3` | `p8` |
| `w2-` | `w2-` | `p8` |
| `w4+` | `w4+` | `p8` |
| `w4-` | `w4-` | `p8` |
| `w6d` | `w6d aGVsbG8=` | `p8` |
| `w6e` | `w6e 90909090` | `p8` |
| `w8+` | `w8+` | `p8` |
| `w8-` | `w8-` | `p8` |
| `wB` | `wB 0x80` | `p8` |
| `wB-` | `s main; b 16`, then `w hello\\n`, then `wB 0x80`, then `wB- 0x80` | `p8` |
| `wD` | `wD 16` | `p8` |
| `wD/` | `wD/ 0x41416241` |  |
| `wa` | `wa "mov eax, 5"` | `pi 1` |
| `waf` | `waf code.asm` | `pi 2` |
| `wai` | `wai nop` | `p8` |
| `wao` | `wao nop` | `p8` |
| `wb` | `wb 0102` | `p8` |
| `wc` | `e io.cache=true; wx 90 @ main; wc` |  |
| `wc+` | `e io.cache=true; wx 92 @ main; wc+ main 1; wc` |  |
| `wc-` | `e io.cache=true; wx 9393 @ main; wc- main main+2; p8 2 @ main` |  |
| `wc-*` | `e io.cache=true; wx 94 @ main; wc-*; p8 1 @ main` |  |
| `wci` | `e io.cache=true; wx 95 @ main; wci; wc` |  |
| `wcj` | `e io.cache=true; wx 9090 @ main; wcj` |  |
| `wcp` | `e io.pcache=true`, then `wx 93 @ main`, then `wcp` |  |
| `wcpi` | `wx 9393`, then `e io.pcache=true`, then `wx 9494`, then `wcpi` | `wcp` |
| `wcpj` | `wx 9393`, then `e io.pcache=true`, then `wx 9494`, then `wcpj` |  |
| `wd` | `s main; b 16`, then `wd entry0 4` | `p8` |
| `wen` | `wen 4` | `p8` |
| `wes` | `s main; b 4`, then `wes 2 4` | `p8` |
| `wex` | `wex cccc` | `p8` |
| `wf` | `s main; b 16`, then `wf entry0 8` | `p8` |
| `wff` | `wff four.bin` | `p8 4` |
| `wfx` | `wfx main+4 8 @ main+16` | `p8 8 @ main+16` |
| `which` | `which ls` |  |
| `wm` | `wm f0; wx ffff` | `p8 2` |
| `wm-` | `wm f0; wm-; wx eeee @ main; p8 2 @ main` |  |
| `wo2` | `wo2` | `p8` |
| `wo4` | `wo4` | `p8` |
| `wo8` | `wo8` | `p8` |
| `woA` | `woA 0x7f` | `p8` |
| `woD` | `s main; b 4`, then `wes 2 4`, then `woD xor 01` | `p8` |
| `woE` | `s main; b 4`, then `wes 2 4`, then `woE xor 01` | `p8` |
| `woa` | `woa 01` | `p8 8` |
| `wod` | `wod 02` | `p8 8` |
| `woe` | `woe 1 5` | `p8` |
| `wol` | `wol 01` | `p8 8` |
| `wom` | `wom 03` | `p8 8` |
| `woo` | `woo 01` | `p8 8` |
| `wor` | `wor 01` | `p8 8` |
| `wos` | `wos 01` | `p8 8` |
| `wox` | `wox 0xff` | `p8` |
| `wr` | `wr 8` | `p8 8` |
| `ws` | `ws hello` | `p8` |
| `wu` | `s main; b 16; e io.cache=true`, then `wx 9393`, then `wu patch.txt` | `p8` |
| `wv` | `wv 0x11223344` | `p8` |
| `wv1` | `wv1 0x55` | `p8` |
| `wv2` | `wv2 0x6677` | `p8` |
| `wv4` | `wv4 0x8899aabb` | `p8` |
| `wv8` | `wv8 0x1122334455667788` | `p8` |
| `ww` | `ww hi` | `p8` |
| `wx` | `wx 90 @ main` | `p8 2 @ main` |
| `wxf` | `wxf hex.txt` | `p8 4` |
| `wz` | `wz hello` | `p8` |

### y, clipboard

| command | example | seen with |
| --- | --- | --- |
| `y` | `y 4 @ entry0` | `y` |
| `yf` | `yf 2 four.bin @ 0` | `y` |
| `yfa` | `yfa four.bin` | `y` |
| `yj` | `yfa four.bin`, then `yy`, then `y 4 @ entry0`, then `yj` |  |
| `yp` | `yfa text.txt`, then `yp` |  |
| `yq` | `yfa four.bin`, then `yq` |  |
| `ys` | `yfa text.txt`, then `ys` |  |
| `yt` | `yt 4 0x1070` | `p8 4 @ 0x1070` |
| `ywx` | `ywx 90cc` | `y` |
| `yx` | `y 4 @ entry0`, then `yx` |  |
| `yy` | `yfa four.bin`, then `yy` | `p8 8` |
| `yz` | `yz @ main` | `y` |
| `yaraM` | `yaral rules.yar`, then `yaraM` |  |
| `yaraMj` | `yaral rules.yar`, then `yaraMj` |  |
| `yaraMq` | `yaral rules.yar`, then `yaraMq` |  |
| `yaraMt` | `yaral rules.yar`, then `yaraMt` |  |
| `yarac` | `yarasc`, then `yarasab code 4 @ main`, then `yarac mine` |  |
| `yarad` | `yaral rules.yar`, then `f- yara.match.*`, then `yarad .` | `yaraMq` |
| `yaral` | `f- yara.match.*`, then `yaral rules.yar` | `yaraMq` |
| `yaram` | `yarama author me`, then `yaram` |  |
| `yarama` | `yaramr author`, then `yarama author me` | `yaramq` |
| `yaramj` | `yarama author me`, then `yaramj` |  |
| `yaramq` | `yarama author me`, then `yaramq` |  |
| `yaramr` | `yarama author me`, then `yaramr author` | `yaramq` |
| `yaramt` | `yarama author me`, then `yaramt` |  |
| `yaras` | `yarasc`, then `yarasab code 4 @ main`, then `yaras` |  |
| `yarasa` | `yarasc`, then `yarasa two 4 @ main` | `yarasq` |
| `yarasab` | `yarasc`, then `yarasab code 4 @ main` | `yarasq` |
| `yarasam` | `yarasc`, then `yarasam mask 12 @ main` | `yarasq` |
| `yarasas` | `yarasc`, then `yarasas magic 3 @ 0x400001` | `yarasq` |
| `yarasau` | `yarasc`, then `yarasau plain 12 @ main` | `yarasq` |
| `yarasc` | `yarasab code 4 @ main`, then `yarasc` | `yarasq` |
| `yarasj` | `yarasab code 4 @ main`, then `yarasj` |  |
| `yarasq` | `yarasab code 4 @ main`, then `yarasq` |  |
| `yarasr` | `yarasc`, then `yarasab code 4 @ main`, then `yarasr yara.rule.bytes.code` | `yarasq` |
| `yarast` | `yarasab code 4 @ main`, then `yarast` |  |

### o, open files and maps

| command | example | seen with |
| --- | --- | --- |
| `o` | `o other.elf 0x900000` | `ol` |
| `o+` | `o+ four.bin 0xa00000` | `ol` |
| `o-` | `o- 4` | `ol` |
| `o-` | `o+ four.bin 0xa00000`, then `o- 7` | `ol` |
| `o=` | `o=` |  |
| `oC` | `oC 16 @ main` | `ol` |
| `oL` | `oL` |  |
| `oLj` | `oLj` |  |
| `oLq` | `oLq` |  |
| `oLt` | `oLt` |  |
| `oa` | `oa arm 64` | `obl` |
| `ob` | `o other.elf 0x900000`, then `ob 0` | `ob.` |
| `ob-` | `o other.elf 0x900000`, then `ob 0`, then `ob- 1` | `obl` |
| `ob-*` | `ob-*` | `obl` |
| `ob.` | `ob.` |  |
| `obR` | `obR 0x20000` | `iE~main` |
| `oba` | `oba 0x30000` | `obl` |
| `obf` | `obf` | `obl` |
| `obl` | `obl` |  |
| `obl=` | `obl=` |  |
| `oblj` | `oblj` |  |
| `oblq` | `oblq` |  |
| `oblt` | `oblt` |  |
| `obo` | `o other.elf 0x900000`, then `obo 3` | `ob.` |
| `obs` | `obs` |  |
| `ol` | `ol` |  |
| `ol.` | `ol.` |  |
| `ol.j` | `ol.j` |  |
| `ol.q` | `ol.q` |  |
| `ol.t` | `ol.t` |  |
| `olj` | `olj` |  |
| `olq` | `olq` |  |
| `olt` | `olt` |  |
| `om` | `om 3 0x75000000 0x200 0x200 r-- mine` | `oml~mine` |
| `om-` | `om- 1` | `omlQ` |
| `om-*` | `om-*` | `omlQ` |
| `oma` | `oma 3` | `omlt` |
| `omb` | `omb 2 0x500000` | `omlt~0x500000` |
| `omb.` | `omb. 0x600000 @ main` | `omlt` |
| `omf` | `omf rwx 2; oml~^` |  |
| `omfg` | `omfg +w; oml` |  |
| `oml` | `oml` |  |
| `oml.` | `oml. @ main` |  |
| `oml.Q` | `oml.Q @ main` |  |
| `oml.j` | `oml.j @ main` |  |
| `oml.q` | `oml.q @ main` |  |
| `oml.t` | `oml.t @ main` |  |
| `oml=` | `oml=` |  |
| `omlQ` | `omlQ` |  |
| `omlj` | `omlj` |  |
| `omlq` | `omlq` |  |
| `omlt` | `omlt` |  |
| `omm` | `omm 3` | `omlt` |
| `omn` | `omn named @ main` | `oml. @ main` |
| `omn-` | `omn- @ main` | `oml. @ main` |
| `omni` | `omni 2 byid` | `oml~byid` |
| `omni-` | `omni 1 byid`, then `omni- 1` | `oml~byid` |
| `omp` | `omp 1` | `omlQ` |
| `ompb` | `omp 1`, then `ompb 0` | `omlQ` |
| `ompd` | `omp 1`, then `ompd 1` | `omlQ` |
| `ompf` | `ompf 3` | `omlQ` |
| `omr` | `omr 2 8` | `oml~^` |
| `on` | `on four.bin 0xb00000` | `ol` |
| `on+` | `on+ four.bin 0xc00000` | `ol` |
| `oo` | `oo` | `ol.` |
| `oo+` | `oo`, then `oo+` | `ol.` |
| `oob` | `oob` | `ol` |
| `ooc` | `f+ probe @ main`, then `ooc` | `fl~probe` |
| `oon` | `oon` | `ol` |
| `oon+` | `oon+; ol` |  |
| `oonn` | `oonn; ol` |  |
| `oonn+` | `oonn+; ol` |  |
| `op` | `oC 16 @ main`, then `op 3` | `ol` |
| `opn` | `oC 16 @ main`, then `op 3`, then `opn` | `ol~3 ` |
| `opp` | `oC 16 @ main`, then `opp` | `ol` |
| `opr` | `oC 16 @ main`, then `op 3`, then `opr` | `ol~3 ` |
| `ou` | `o other.elf 0x900000`, then `o+ four.bin 0xa00000`, then `ol`, then `olj`, then `olq`, then `olt`, then `ol.`, then `ol.j`, then `ol.q`, then `ol.t`, then `ou 3` | `ol.` |
| `ox` | `ox 4 5` | `ol` |

### s, seek

| command | example | seen with |
| --- | --- | --- |
| `s` | `s` |  |
| `s++` | `s++` | `s` |
| `s--` | `s--` | `s` |
| `s.` | `s main`, then `s. 50` | `s` |
| `sG` | `sG` | `s` |
| `sa` | `sa 16 main+3` | `s` |
| `sb` | `s main+20`, then `sb` | `s` |
| `sd` | `sd 5` | `s` |
| `sf` | `sf` | `s` |
| `sf.` | `s main+20`, then `sf.` | `s` |
| `sg` | `sg` | `s` |
| `sh` | `sh` |  |
| `sh-` | `s--`, then `s++ 4`, then `sh-` | `sh` |
| `shj` | `shj` |  |
| `shr` | `s++ 4`, then `shu`, then `shr` | `s` |
| `shu` | `sd -5`, then `s++`, then `s--`, then `s++ 4`, then `shu` | `s` |
| `sleep` | `sleep 1; date` |  |
| `sn` | `sn` | `s` |
| `so` | `so 3` | `s` |
| `sort` | `sort text.txt` |  |
| `sp` | `sp` | `s` |
| `spad` | `spad` |  |
| `sr` | `sr rsp` | `s` |
| `svd` | `svd device.svd` | `fl~COUNT` |

### b, block size

| command | example | seen with |
| --- | --- | --- |
| `b` | `b` |  |
| `b+` | `b+ 8` | `b` |
| `b-` | `b- 8` | `b` |
| `bf` | `bf main` | `b` |
| `bj` | `bj` |  |
| `bm` | `bm` |  |

### f, flags

| command | example | seen with |
| --- | --- | --- |
| `f` | `f here1 4 hello @ main+1` | `fl~here1` |
| `f+` | `f+ inmine 4 @ 0x400250` | `fl` |
| `f-` | `f- @ main` | `fl~?main` |
| `f-*` | `f-*` | `fl~?` |
| `f.` | `f. here @ main+2` | `f.l @ main` |
| `f.-` | `f. here @ main+2`, then `f.- here @ main+2` | `f.l @ main` |
| `f.l` | `f. here @ main+2`, then `f.l @ main` |  |
| `f.l*` | `f. here @ main+2`, then `f.l*` |  |
| `f.l*j` | `f. here @ main+2`, then `f.l*j` |  |
| `f.l*q` | `f. here @ main+2`, then `f.l*q` |  |
| `f.lj` | `f. here @ main+2`, then `f.lj @ main` |  |
| `f.lq` | `f. here @ main+2`, then `f.lq @ main` |  |
| `fC` | `f+ one 8 @ main+8`, then `fC one hello there`, then `fC one` |  |
| `fL` | `fL @ main` |  |
| `fN` | `fN @ main` |  |
| `fO` | `fO sym.*` | `fl~sym` |
| `fR` | `fO sym.*`, then `fR 0x400200 0x500200`, then `fR 0x500200 0x400200` | `fl~main` |
| `fa` | `fa alias main` | `fl~alias` |
| `fc` | `fc main red` |  |
| `fd` | `fd @ main+3` |  |
| `fd.` | `fd. @ main` |  |
| `fd.j` | `fd.j @ main` |  |
| `fd.t` | `fd.t @ main` |  |
| `fdj` | `fdj @ main+3` |  |
| `fdt` | `fdt @ main+3` |  |
| `fdw` | `fdw main @ main+40` |  |
| `fe` | `f+ probe @ main; fe probe` |  |
| `ff` | `ff sym.* @ main` |  |
| `fg` | `fg sym` |  |
| `fi` | `fi 64 @ main` |  |
| `fij` | `fij 64 @ main` |  |
| `fiq` | `fiq 64 @ main` |  |
| `fit` | `fit 64 @ main` |  |
| `fl` | `Fc made.sig`, then `Fs made.sig`, then `fl~flirt` |  |
| `fl.` | `fl. @ main` |  |
| `fl.j` | `fl.j @ main` |  |
| `fl.q` | `fl.q @ main` |  |
| `fl.t` | `fl.t @ main` |  |
| `fl=` | `fl= sym*` |  |
| `flj` | `flj` |  |
| `flq` | `flq` |  |
| `flt` | `flt` |  |
| `flush` | `echo one; flush; echo two` |  |
| `fm` | `fm 0x400300 @ main` | `fl~main` |
| `fortune` | `fortune` |  |
| `fr` | `fr sym.half uno` | `fl~uno` |
| `fs` | `fs symbols` | `fl` |
| `fs-` | `fs- globals` | `fsl` |
| `fs-*` | `fs-*` | `fsl` |
| `fsl` | `fsl` |  |
| `fslj` | `fslj` |  |
| `fslq` | `fslq` |  |
| `fsm` | `f+ inmine 4 @ 0x400250`, then `fs other`, then `fsm @ 0x400250` | `fl` |
| `fsr` | `fs other`, then `fsm @ 0x400250`, then `fsr third` | `fsl` |
| `fss+` | `fss+ again` | `fssl` |
| `fss-` | `fss+ again`, then `fss-` | `fssl` |
| `fssl` | `fssl` |  |
| `fsslj` | `fsslj` |  |
| `ft` | `ft one main sym` | `ftl` |
| `ftl` | `ftl` |  |
| `ftlj` | `ftlj` |  |
| `ftll` | `ftll` |  |
| `ftn` | `ft one main sym`, then `ftn one` |  |
| `fx` | `fx main` |  |
| `fz` | `fz zone1 @ main` | `fz.` |
| `fz-` | `fz zone1 @ main`, then `fz- zone1` | `fzl` |
| `fz-*` | `fz zone1 @ main`, then `fz-*` | `fzl` |
| `fz.` | `fz. @ main+4` |  |
| `fzl` | `fz zone1 @ main`, then `fzl` |  |
| `fzlj` | `fz zone1 @ main`, then `fzlj` |  |

### F, signatures

| command | example | seen with |
| --- | --- | --- |
| `Fa` | `mkdir db`, then `mkdir db/elf`, then `mkdir db/elf/x86`, then `mkdir db/elf/x86/64`, then `Fc db/elf/x86/64/mine.pat`, then `e flirt.sigdb.path=db`, then `Fa` | `fl~flirt` |
| `Fc` | `Fc made.sig` |  |
| `Fd` | `Fc one.sig`, then `Fd one.sig` |  |
| `Ff` | `Ff @ main` |  |
| `Fl` | `mkdir db`, then `mkdir db/elf`, then `mkdir db/elf/x86`, then `mkdir db/elf/x86/64`, then `Fc db/elf/x86/64/mine.pat`, then `e flirt.sigdb.path=db`, then `Fl` |  |
| `Flj` | `mkdir db`, then `mkdir db/elf`, then `mkdir db/elf/x86`, then `mkdir db/elf/x86/64`, then `Fc db/elf/x86/64/mine.pat`, then `e flirt.sigdb.path=db`, then `Flj` |  |
| `Flt` | `mkdir db`, then `mkdir db/elf`, then `mkdir db/elf/x86`, then `mkdir db/elf/x86/64`, then `Fc db/elf/x86/64/mine.pat`, then `e flirt.sigdb.path=db`, then `Flt` |  |
| `Fs` | `Fc made.sig`, then `Fs made.sig` |  |

### t, types

| command | example | seen with |
| --- | --- | --- |
| `t` | `t` |  |
| `t-` | `td "struct pair { int a; int b; };"`, then `tr pair couple`, then `t- couple` | `ts` |
| `t-*` | `t-*` | `t` |
| `tc` | `tc` |  |
| `tcc` | `tcc~?ms` |  |
| `tcc-` | `tcc- ms` | `tcc~?ms` |
| `tcc-*` | `tcc-*` | `tcc` |
| `tccj` | `tccj ms` |  |
| `tcck` | `tcck ms` |  |
| `tccl` | `tccl ms` |  |
| `tcd` | `tcd` |  |
| `td` | `td "int adder(int a, int b);"` | `tf adder` |
| `tdf` | `tdf shape "ii first second"` | `ts shape` |
| `te` | `te` |  |
| `teb` | `td "enum hue { RED=1, GREEN=2, BLUE=4 };"`, then `teb hue RED` |  |
| `tec` | `tec` |  |
| `ted` | `ted` |  |
| `tef` | `tef 2` |  |
| `tefj` | `tefj 2` |  |
| `tej` | `tej` |  |
| `tf` | `tf` |  |
| `tf-` | `td "int adder(int a, int b);"`, then `tf- adder` | `tf adder` |
| `tf-*` | `tf-*` | `tf` |
| `tfc` | `tfc strlen ms` | `tfc strlen` |
| `tfj` | `tfj` |  |
| `time` | `time pi 1` |  |
| `tj` | `tj int` |  |
| `tk` | `tk int` |  |
| `tkl` | `tkl` |  |
| `tklj` | `tklj` |  |
| `tkll` | `tkll` |  |
| `tklt` | `tklt` |  |
| `tks` | `td "typedef unsigned int u32t;"`, then `tks u32t Address` | `tk u32t` |
| `tl` | `tl int` |  |
| `tn` | `tn` |  |
| `tn-` | `f-*`, then `tn numbers`, then `tn- numbers` | `tn~?numbers` |
| `tn-*` | `tn-*` | `tn` |
| `tnj` | `tnj` |  |
| `to` | `to types.h` | `ts` |
| `tos` | `tos types.sdb` | `t made_t` |
| `tp` | `tp int` |  |
| `tpj` | `tpj point` |  |
| `tpv` | `tpv int 5` |  |
| `tpvj` | `tpvj int 5` |  |
| `tpx` | `td "struct pair { int first; int second; }"`, then `tpx pair 0100000002000000` |  |
| `tpxj` | `td "struct pair { int first; int second; }"`, then `tpxj pair 0100000002000000` |  |
| `tr` | `td "struct pair { int a; int b; };"`, then `tr pair couple` | `tc couple` |
| `ts` | `ts` |  |
| `tsc` | `tsc` |  |
| `tsd` | `tsd` |  |
| `tsj` | `tsj` |  |
| `tsl` | `tsl` |  |
| `tt` | `tt` |  |
| `ttc` | `ttc` |  |
| `ttj` | `ttj` |  |
| `tu` | `tu` |  |
| `tuc` | `tuc` |  |
| `tud` | `tud` |  |
| `tuj` | `tuj` |  |
| `tul` | `tul` |  |
| `tx` | `tx` |  |
| `txf` | `txf @ main` |  |
| `txfj` | `txfj @ main` |  |
| `txg` | `txg` |  |
| `txj` | `txj` |  |
| `txl` | `txl` |  |
| `txlj` | `txlj` |  |

### C, comments and data marks

| command | example | seen with |
| --- | --- | --- |
| `C` | `C-*` | `C` |
| `C-` | `CC note @ main`, then `C- @ main` | `CC. @ main` |
| `C-*` | `C-*` | `C` |
| `C.` | `CC first note @ main`, then `C. @ main` |  |
| `C.j` | `CC first note @ main`, then `C.j @ main` |  |
| `C.l` | `CC first note @ main`, then `C.l @ main` |  |
| `CC` | `CC hello @ main` | `CC. @ main` |
| `CC+` | `CC+ more @ main` | `CC. @ main` |
| `CC-` | `CCu once @ main+4`, then `CC- @ main+4` | `CC. @ main+4` |
| `CC-*` | `CC-*` | `CCl` |
| `CC.` | `CC hello @ main` | `CC. @ main` |
| `CCF` | `CCF notes.txt @ main+1` | `CCF @ main+1` |
| `CCf` | `CCu only once @ main+4`, then `CC only once @ main+5`, then `CCf @ main` |  |
| `CCf-` | `CC hello @ main`, then `CC+ more @ main`, then `CCf- @ main` | `CC. @ main` |
| `CCf-*` | `CC hello @ main`, then `CCf-* @ main` | `CCl~hello` |
| `CCfj` | `CCu only once @ main+4`, then `CC only once @ main+5`, then `CCfj @ main` |  |
| `CCfl` | `CC only once @ main+5`, then `CCfl @ main` |  |
| `CCl` | `CC a @ main` | `CCl` |
| `CClj` | `CClj` |  |
| `CCll` | `CCll` |  |
| `CCu` | `CCu once @ main+4` | `CC. @ main+4` |
| `CS` | `CS work` | `CSl` |
| `CS-` | `CS work`, then `CSr work play`, then `CS- play` | `CSl~play` |
| `CS-*` | `CSr work play`, then `CS-*` | `CSl` |
| `CSl` | `CS work` | `CSl` |
| `CSlj` | `CSlj` |  |
| `CSlq` | `CSlq` |  |
| `CSr` | `CS work`, then `CSr work play` | `CSl` |
| `Cd` | `Cd 4 2 @ 0x2010` | `pd 1 @ 0x2010` |
| `Cd-` | `Cd 4 2 @ 0x2010`, then `Cd- @ 0x2010` | `Cdl~0x00002010` |
| `Cd-*` | `Cd-*` | `Cdl` |
| `Cd.` | `Cd 4 2 @ 0x2004`, then `Cd. @ 0x2004` |  |
| `Cdl` | `Cdl` |  |
| `Cdlj` | `Cdlj` |  |
| `Cf` | `Cf 8 xx @ 0x2004` | `Cfl` |
| `Cf-` | `Cf 8 xx @ 0x2004`, then `Cf- @ 0x2004` | `Cfl` |
| `Cf-*` | `Cf 4 d @ 0x2004`, then `Cf-*` | `Cfl` |
| `Cfl` | `Cf 8 xx @ 0x2004` | `Cfl` |
| `Cflj` | `Cf 8 xx @ 0x2004`, then `Cflj` |  |
| `Ch` | `Ch 8 @ 0x2004` | `Chl` |
| `Ch-` | `Ch 8 @ 0x2004`, then `Ch- @ 0x2004` | `Chl` |
| `Ch-*` | `Ch 8 @ 0x2010`, then `Ch-*` | `Chl` |
| `Chl` | `Ch 8 @ 0x2004` | `Chl` |
| `Chlj` | `Ch 8 @ 0x2004`, then `Chlj` |  |
| `Cj` | `Cj` |  |
| `Cl` | `Cl` |  |
| `Cm` | `Cm 16 elf @ 0` | `Cml` |
| `Cm-` | `Cm 16 elf @ 0`, then `Cm- @ 0` | `Cml` |
| `Cm-*` | `Cm 16 elf @ 0`, then `Cm-*` | `Cml` |
| `Cml` | `Cm 16 elf @ 0` | `Cml` |
| `Cmlj` | `Cm 16 elf @ 0`, then `Cmlj` |  |
| `Cs` | `Cs @ 0x2004` | `Cs. @ 0x2004` |
| `Cs-` | `Cs- @ 0x2004` | `Cs. @ 0x2004` |
| `Cs-*` | `Cs-*` | `Csl` |
| `Cs.` | `Cs @ 0x2004` | `Cs. @ 0x2004` |
| `Cs.j` | `Cs.j @ 0x2004` |  |
| `Cs.l` | `Cs.l @ 0x2004` |  |
| `Cs.q` | `Cs.q @ 0x2004` |  |
| `Cs8` | `Cs8 8 @ 0x2004` | `Cs. @ 0x2004` |
| `CsW` | `CsW` | `Cs.` |
| `Csb` | `Csb 8 @ 0x2004` | `Cs. @ 0x2004` |
| `Csl` | `Cs-*` | `Csl` |
| `Cslj` | `Cslj` |  |
| `Cslq` | `Cslq` |  |
| `Csp` | `Csp` | `Cs. @ 1` |
| `Csw` | `Csw` | `Cs.` |
| `Ct` | `Ct my type @ main+1` | `Ct. @ main+1` |
| `Ct-` | `Ct my type @ main+1`, then `Ct- @ main+1` | `Ct. @ main+1` |
| `Ct-*` | `Ct-*` | `Ctl` |
| `Ct.` | `Ct my type @ main+1` | `Ct. @ main+1` |
| `Ctl` | `Ct-*` | `Ctl` |
| `Ctlj` | `Ctlj` |  |
| `Cv` | `Cv t a counter @ main` | `Cvl @ main` |
| `Cv-` | `Cv t a counter @ main`, then `Cv- t @ main` | `Cvl @ main~counter` |
| `Cvl` | `Cv t a counter @ main` | `Cvl @ main` |
| `Cvlj` | `Cvlj @ main` |  |
| `Cvr` | `Cv arg3 how many @ entry0` | `Cvr @ entry0` |
| `Cvrj` | `Cv arg1 hello @ main`, then `Cvrj @ main` |  |
| `Cvs` | `Cv t a counter @ main`, then `Cv n how many @ main`, then `Cvs @ main` |  |
| `Cvsj` | `Cv t a counter @ main`, then `Cv n how many @ main`, then `Cvsj @ main` |  |

### e, settings

| command | example | seen with |
| --- | --- | --- |
| `e` | `e asm.bytes=true` | `e asm.bytes` |
| `e!` | `e asm.bytes=true`, then `e! asm.bytes` | `e asm.bytes` |
| `e-` | `e asm.tabs=7`, then `e-` | `e asm.tabs` |
| `ec` | `ec comment blue` | `ecc` |
| `ecH` | `ecHi red @ main`, then `ecH` |  |
| `ecH-` | `ecHi red @ main`, then `ecH- @ main` | `ecHj` |
| `ecH-*` | `ecHi red @ main`, then `ecH-*` | `ecHj` |
| `ecH.` | `ecHi red @ main`, then `ecH. @ main` |  |
| `ecHi` | `ecHi red @ main` | `ecHj` |
| `ecHj` | `ecHi red @ main`, then `ecHj` |  |
| `ecHw` | `ecHw push blue @ main` | `ecHj` |
| `ecc` | `ecc` |  |
| `ecd` | `ec comment blue`, then `ecd` | `ecc` |
| `echo` | `echo one two` |  |
| `ecj` | `ecj` |  |
| `ecl` | `ecl` |  |
| `ecn` | `eco dark`, then `ecn` | `eco.` |
| `eco` | `eco dark`, then `eco` |  |
| `eco` | `eco dark` | `eco.` |
| `eco.` | `eco dark`, then `eco.` |  |
| `ecoj` | `ecoj` |  |
| `ecoo` | `eco dark`, then `ec comment blue`, then `ecoo` | `ecc` |
| `ecoq` | `ecoq` |  |
| `ecp` | `eco dark`, then `ecp` | `eco.` |
| `ecr` | `ec comment blue`, then `ecr` | `ecc` |
| `ecs` | `ecs` |  |
| `el` | `el asm.arch` |  |
| `elJ` | `elJ asm.arch` |  |
| `elj` | `elj asm.arch` |  |
| `ell` | `ell asm.arch` |  |
| `elq` | `elq asm.arch` |  |
| `env` | `env TYPED=yes` | `env TYPED` |
| `er` | `er asm.offset` | `e asm.offset=false` |
| `es` | `es asm` |  |
| `et` | `et asm.bytes` |  |
| `exit` | closes the file in the terminal. the servers have `context_close` for it |  |

### d, debugger

| command | example | seen with |
| --- | --- | --- |
| `date` | `date` |  |
| `db` | `db @ main` | `dbl` |
| `db-` | `db @ main+4`, then `db- @ main+4` | `dblj` |
| `db-*` | `db @ main`, then `db-*` | `dblj` |
| `db.` | `db @ main`, then `db. @ main` |  |
| `dbC` | `dbC %= 1 @ main` | `dblj` |
| `dbH` | `dbH @ main+4` | `dbl` |
| `dbc` | `db @ main`, then `dbc pi 1 @ main` | `dblj` |
| `dbd` | `db @ main`, then `dbd @ main` | `dblj` |
| `dbe` | `db @ main`, then `dbd @ main`, then `dbe @ main` | `dblj` |
| `dbf` | `dbf` | `dblj` |
| `dbh` | `dbh` |  |
| `dbi` | `db @ main`, then `dbi @ main` |  |
| `dbi-` | `db @ main`, then `dbi- 0` | `dblj` |
| `dbic` | `db @ main`, then `dbic 0 pi 3` | `dblj` |
| `dbid` | `db @ main`, then `dbid 0` | `dblj` |
| `dbie` | `db @ main`, then `dbd @ main`, then `dbie 0` | `dblj` |
| `dbil` | `db @ main`, then `dbil` |  |
| `dbis` | `db @ main`, then `dbis 0` | `dblj` |
| `dbitd` | `db @ main`, then `dbte @ main`, then `dbitd 0` | `dblj` |
| `dbite` | `db @ main`, then `dbite 0` | `dblj` |
| `dbits` | `db @ main`, then `dbits 0` | `dblj` |
| `dbix` | `db @ main`, then `dbix 0 7` | `dbx` |
| `dbl` | `db @ main`, then `dbl` |  |
| `dblj` | `db @ main`, then `dblj` |  |
| `dblq` | `db @ main`, then `dblq` |  |
| `dbn` | `db @ main`, then `dbn first @ main` | `dbn @ main` |
| `dbs` | `dbs @ main` | `dblj` |
| `dbtd` | `db @ main`, then `dbte @ main`, then `dbtd @ main` | `dblj` |
| `dbte` | `db @ main`, then `dbte @ main` | `dblj` |
| `dbts` | `db @ main`, then `dbts @ main` | `dblj` |
| `dbw` | `dbw r 4 @ main+8` | `dbl` |
| `dbx` | `db @ main`, then `dbx 9 @ main` | `dbx` |
| `dexe` | `dexe` |  |
| `dexs` | `dexs` |  |
| `diff` | `echo one > a.txt`, then `echo two > b.txt`, then `diff a.txt b.txt` |  |
| `dkN` | `dkN SIGSEGV` |  |
| `dkl` | `dkl` |  |
| `dklj` | `dklj` |  |
| `dklq` | `dklq` |  |
| `dklt` | `dklt` |  |
| `dkn` | `dkn 11` |  |
| `dko` | `dko 2 skip` | `dkl~SIGINT` |
| `dll` | `dll` |  |
| `dllj` | `dllj` |  |
| `dllq` | `dllq` |  |
| `dmi.` | `dmi. @ main` |  |
| `dmi.Q` | `dmi.Q @ main` |  |
| `dmi.j` | `dmi.j @ main` |  |
| `dmi.q` | `dmi.q @ main` |  |
| `drR` | `drR` |  |
| `drRj` | `drRj` |  |
| `drT` | `drT` |  |
| `drTj` | `drTj` |  |
| `ds` | `aei`, then `aeim`, then `aeip @ main`, then `ar rip=main`, then `ds` | `ar rip` |
| `dsuo` | `aei`, then `aeim`, then `aeip @ main`, then `dsuo ret` | `ar rip` |
| `dt` | `dt+ 3 @ main`, then `dt @ main` |  |
| `dt+` | `dt+ 3 @ main` | `dtl` |
| `dt++` | `dt++ entry0` | `dtlj` |
| `dt-` | `dt+ 3 @ main`, then `dt-` | `dtlj` |
| `dte` | `aei`, then `aeim`, then `aets+`, then `dtei @ main`, then `dte 0` |  |
| `dte-*` | `aei`, then `aeim`, then `aets+`, then `dtei @ main`, then `dte-*` | `dtel` |
| `dtei` | `aei`, then `aeim`, then `aets+`, then `dtei @ main` | `dtel` |
| `dtel` | `aei`, then `aeim`, then `aets+`, then `dtei @ main`, then `dtel` |  |
| `dtl` | `dt+ 3 @ main`, then `dtl` |  |
| `dtl=` | `dt++ entry0`, then `dt+ 3 @ main`, then `dtl=` |  |
| `dtlj` | `dt+ 3 @ main`, then `dtlj` |  |
| `dtlq` | `dt+ 3 @ main`, then `dtlq` |  |
| `dtt` | `dtt 2` | `dt+ 1 @ main; dtlj` |

### v V g, visual modes and shellcode

| command | example | seen with |
| --- | --- | --- |
| `VH` | `VH` |  |
| `VHH` | `VHH` |  |
| `gS` | `gS` |  |
| `gc` | `gp n4` | `gc` |
| `ge` | `ge xor 1` | `gc` |
| `gi` | `gi exec` | `gc` |
| `gl` | `gl` |  |
| `goresym` | `goresym` | `afl` |
| `goresym*` | `goresym*` |  |
| `goresymj` | `goresymj` |  |
| `gp` | `gp n4` | `gc` |
| `gr` | `gi exec`, then `gr` | `gc` |
| `gs` | `gs exit 0` |  |
| `ver` | `ver` |  |
| `verj` | `verj` |  |
| `vermajor` | `vermajor` |  |
| `verminor` | `verminor` |  |
| `vernum` | `vernum` |  |
| `verpatch` | `verpatch` |  |
| `verq` | `verq` |  |

### c, compare

| command | example | seen with |
| --- | --- | --- |
| `c` | `c hello @ main` |  |
| `c1` | `c1 main @ entry0` |  |
| `cX` | `cX main @ entry0` |  |
| `cXj` | `cXj main @ entry0` |  |
| `ca` | `ca main 8 @ entry0` |  |
| `caj` | `caj main 8 @ entry0` |  |
| `cat` | `cat text.txt` |  |
| `cb` | `cb 0x55 1 @ main` |  |
| `cbj` | `cbj 0x55 1 @ main` |  |
| `cc` | `cc main @ entry0` |  |
| `ccc` | `ccc main @ entry0` |  |
| `ccd` | `ccd main @ entry0` |  |
| `cd` | `mkdir -p d`, then `cd d` | `pwd` |
| `cf` | `b 256`, then `b 16`, then `cf four.bin @ main` |  |
| `cfj` | `b 256`, then `b 16`, then `cfj four.bin @ main` |  |
| `cj` | `cj hello @ main` |  |
| `clear` | `clear` |  |
| `clippy` | `clippy hi` |  |
| `cls` | `cls` |  |
| `cp` | `cp text.txt copy.txt` | `cat copy.txt` |
| `cu` | `b 16`, then `cu main @ entry0` |  |
| `cu1` | `cu1 main @ entry0` |  |
| `cu2` | `cu2 main @ entry0` |  |
| `cu4` | `cu4 main @ entry0` |  |
| `cu8` | `cu8 main @ entry0` |  |
| `cud` | `cud main @ entry0` |  |
| `cw` | `cw 4 p8` | `cwl` |
| `cwl` | `cw 4 p8 @ main`, then `cwl` |  |
| `cwlj` | `s main`, then `cw 4 p8`, then `cwlj` |  |
| `cwr` | `s main`, then `cw 4 p8`, then `wx 90`, then `cwu`, then `cwr` | `cwl` |
| `cwu` | `s main`, then `cw 4 p8`, then `wx 90`, then `cwu` | `cwl` |
| `cwx` | `s main`, then `cw 4 p8`, then `wx 90`, then `cwx` | `cwl` |
| `cx` | `cx 554889 @ main` |  |
| `cxj` | `cxj 554889 @ main` |  |

### the others

| command | example | seen with |
| --- | --- | --- |
| `$` | `$two=pi 2` | `$two @ main` |
| `$*` | `$two=pi 2`, then `$*` |  |
| `$**` | `$two=pi 2`, then `$**` |  |
| `%` | `% 5+3` |  |
| `%!` | `%= 0`, then `%! echo zero` |  |
| `%$` | `s entry0`, then `%$` |  |
| `%%` | `%= 1`, then `%% echo other` |  |
| `%+` | `%= 3`, then `%+ echo above` |  |
| `%-` | `%= -3`, then `%- echo below` |  |
| `%=` | `%= 7` | `%vi` |
| `%==` | `%== one one` | `%vi` |
| `%B` | `%B` |  |
| `%Bj` | `%Bj` |  |
| `%Bt` | `%Bt` |  |
| `%P` | `%P 0x115` |  |
| `%X` | `%X 255` |  |
| `%b` | `%b 5` |  |
| `%b64` | `%b64 hello` |  |
| `%b64-` | `%b64- aGVsbG8=` |  |
| `%btw` | `%btw 1 2 3` | `%vi` |
| `%f` | `%f 0xff 4` |  |
| `%h` | `%h hello` |  |
| `%if` | `%if main` |  |
| `%j` | `%j 5+3` |  |
| `%l` | `%l hello` |  |
| `%lq` | `%lq hello` | `%vi` |
| `%o` | `%o 8` |  |
| `%p` | `%p main` |  |
| `%r` | `%r 5 6` |  |
| `%s` | `%s 1 7 3` |  |
| `%u` | `%u 2048` |  |
| `%v` | `%v 0x10+1` |  |
| `%vi` | `%vi main+1` |  |
| `%vi1` | `%vi1 257` |  |
| `%vi2` | `%vi2 65537` |  |
| `%vi4` | `%vi4 0xffffffff` |  |
| `%vi8` | `%vi8 0x10` |  |
| `%vx` | `%vx 17` |  |
| `%w` | `%w main` |  |
| `%x` | `%x hello` |  |
| `%x+` | `%x+ 0x11223344` |  |
| `%x-` | `%x- 68656c6c6f` |  |
| `&` | `& echo done` | `&= 1` |
| `&&` | `& echo two`, then `&& 1` |  |
| `&-` | `& echo done`, then `&- 1` | `&j` |
| `&-*` | `& echo done`, then `&-*` | `&j` |
| `&=` | `& echo done`, then `&= 1` |  |
| `&j` | `& echo done`, then `&j` |  |
| `&t` | `&t f typed.task @ main+2` | `fl~typed.task` |
| `(` | `(say x; echo ${x})` | `(` |
| `(-` | `(say x; echo ${x})`, then `(-say` | `(` |
| `*` | `*main=1` | `p8 8 @ main` |
| `.` | `echo echo from the script > steps.rz`, then `. steps.rz` |  |
| `.` | `.echo echo twice` |  |
| `.(` | `(say x; echo ${x})`, then `.(say hi)` |  |
| `.*` | `echo echo from the script > steps.rz`, then `.* steps.rz` |  |
| `..(` | `(say x; echo ${x})`, then `..(say a b)` |  |
| `...` | `s main`, then `p8 4`, then `...` |  |
| `?*` | `?* afl` |  |
| `?*j` | `?*j afl` |  |
| `?+` | `?+` |  |
| `?+j` | `?+j` |  |
| `B` | `e asm.bits=32`, then `w a string of the firmware @ 0x80`, then `wv4 0x08004080 @ 0`, then `B` |  |
| `Bj` | `e asm.bits=32`, then `w a string of the firmware @ 0x80`, then `wv4 0x08004080 @ 0`, then `Bj` |  |
| `Bq` | `e asm.bits=32`, then `w a string of the firmware @ 0x80`, then `wv4 0x08004080 @ 0`, then `Bq` |  |
| `Bt` | `e asm.bits=32`, then `w a string of the firmware @ 0x80`, then `wv4 0x08004080 @ 0`, then `Bt` |  |
| `H` | lists what was typed in the terminal, `H 3` runs line 3 again |  |
| `H+` | says that the history of the terminal is saved after each command |  |
| `H-` | empties the history of the terminal |  |
| `L` | `L hello.so` | `Lcq` |
| `L-` | `L hello.so`, then `L- hello.so` | `Lcq~?hello` |
| `LC` | `LC` |  |
| `LCj` | `LCj` |  |
| `LCq` | `LCq` |  |
| `LCt` | `LCt` |  |
| `LD` | `LD` |  |
| `LDj` | `LDj` |  |
| `LDq` | `LDq` |  |
| `LDt` | `LDt` |  |
| `La` | `La` |  |
| `Lac` | `Lac arm` |  |
| `Lacj` | `Lacj arm` |  |
| `Laj` | `Laj` |  |
| `Laq` | `Laq` |  |
| `Lat` | `Lat` |  |
| `Lc` | `Lc` |  |
| `Lcj` | `Lcj` |  |
| `Lcq` | `Lcq` |  |
| `Lct` | `Lct` |  |
| `Ld` | `Ld` |  |
| `Ldj` | `Ldj` |  |
| `Ldq` | `Ldq` |  |
| `Ldt` | `Ldt` |  |
| `Lh` | `Lh` |  |
| `Lhj` | `Lhj` |  |
| `Lhq` | `Lhq` |  |
| `Lht` | `Lht` |  |
| `Li` | `Li` |  |
| `Lij` | `Lij` |  |
| `Liq` | `Liq` |  |
| `Lit` | `Lit` |  |
| `Ll` | `Ll` |  |
| `Llj` | `Llj` |  |
| `Llq` | `Llq` |  |
| `Llt` | `Llt` |  |
| `Lo` | `Lo` |  |
| `Loj` | `Loj` |  |
| `Loq` | `Loq` |  |
| `Lot` | `Lot` |  |
| `Lp` | `Lp` |  |
| `Lpj` | `Lpj` |  |
| `Lpq` | `Lpq` |  |
| `Lpt` | `Lpt` |  |
| `Po` | `afn renamed @ main`, then `Ps typed.rzdb`, then `afn main @ main`, then `Po typed.rzdb` | `afl~renamed` |
| `Poo` | `afn renamed @ main`, then `Ps typed.rzdb`, then `afn main @ main`, then `Poo typed.rzdb` | `afl~renamed` |
| `Ps` | `Ps typed.rzdb` | `cat typed.rzdb` |
| `_` | `echo kept`, then `_` |  |
| `_s` | `echo kept`, then `_s` |  |
| `_sj` | `echo kept`, then `_sj` |  |
| `help` | `help` |  |
| `javac` | `javac` |  |
| `javacj` | `javacj` |  |
| `javaf` | `javaf` |  |
| `javafj` | `javafj` |  |
| `javai` | `javai` |  |
| `javaij` | `javaij` |  |
| `javam` | `javam` |  |
| `javamj` | `javamj` |  |
| `javap` | `javap` |  |
| `javapj` | `javapj` |  |
| `javar` | `javar 2` |  |
| `javas` | `javas` |  |
| `k` | `k made/one=1` | `k made/*` |
| `kd` | `tos types.sdb`, then `k made/one=1`, then `kd values.sdb made` | `ls~values.sdb` |
| `kj` | `kj` |  |
| `ko` | `k made/one=1`, then `kd values.sdb made`, then `ko values.sdb again` | `k again/one` |
| `ls` | `pr 4 > made.bin`, then `ls` |  |
| `m` | `m two main+32 word` | `ml` |
| `m+` | `m+ two main+40 again` | `ml` |
| `m-` | `m one main+16 first`, then `mr one uno`, then `mm uno main+4 main+8`, then `m- uno` | `ml` |
| `m-*` | `s main`, then `m one main+16 first`, then `m-*` | `ml` |
| `mC` | `m one main+16 first`, then `mC one other` | `mC one` |
| `mN` | `m one main+16 first`, then `mr one uno`, then `mN uno Real.name` | `mN uno` |
| `mc` | `m one main+16 first`, then `mc one red` | `mc one` |
| `md` | `s main`, then `m one main+16 first`, then `md` |  |
| `mdj` | `m one main+16 first`, then `mC one other`, then `mr one uno`, then `mN uno Real.name`, then `mm uno main+4 main+8`, then `mdj uno` |  |
| `mdt` | `s main`, then `m one main+16 first`, then `mC one other`, then `mr one uno`, then `mN uno Real.name`, then `mm uno main+4 main+8`, then `mdt uno` |  |
| `mf` | `mf uno` |  |
| `mi` | `s main`, then `m one main+16 first`, then `mi 64` |  |
| `mij` | `s main`, then `m one main+16 first`, then `mij 64` |  |
| `miq` | `m one main+16 first`, then `miq 64` |  |
| `mit` | `m one main+16 first @ main`, then `mit main` |  |
| `mkdir` | `mkdir -p d/e` | `ls d` |
| `ml` | `s main`, then `m one main+16 first`, then `ml` |  |
| `ml.` | `s main`, then `m one main+16 first`, then `ml. @ main` |  |
| `ml.j` | `s main`, then `m one main+16 first`, then `ml.j @ main` |  |
| `ml.q` | `m one main+16 first`, then `ml.q @ main` |  |
| `ml.t` | `m one main+16 first @ main`, then `ml.t @ main` |  |
| `mlj` | `s main`, then `m one main+16 first`, then `mlj` |  |
| `mlq` | `m one main+16 first`, then `mlq` |  |
| `mlt` | `m one main+16 first @ main`, then `mlt` |  |
| `mm` | `s main`, then `m one main+16 first`, then `mr one uno`, then `mm uno main+4 main+8` | `ml` |
| `mr` | `m one main+16 first`, then `mr one uno` | `mlq` |
| `mv` | `cp text.txt copy.txt`, then `mv copy.txt moved.txt` | `cat moved.txt` |
| `q` | closes the file in the terminal. the servers have `context_close` for it |  |
| `q!` | closes the file in the terminal. the servers have `context_close` for it |  |
| `q!!` | closes the file in the terminal. the servers have `context_close` for it |  |
| `qnn` | closes the file in the terminal. the servers have `context_close` for it |  |
| `qny` | closes the file in the terminal. the servers have `context_close` for it |  |
| `qyn` | closes the file in the terminal. the servers have `context_close` for it |  |
| `qyy` | closes the file in the terminal. the servers have `context_close` for it |  |
| `r` | `r` |  |
| `r+` | `r+ 16 @ 0x1050` | `r` |
| `r-` | `r- 16 @ 0x1050` | `r` |
| `rb` | `rb 0x100000` | `s main; s` |
| `rh` | `rh` |  |
| `rj` | `rj` |  |
| `rm` | `cp text.txt copy.txt`, then `mv copy.txt moved.txt`, then `rm moved.txt` | `ls~moved.txt` |
| `uname` | `uname` |  |
| `uniq` | `uniq text.txt` |  |

### syntax: filters, addresses, loops, quotes and redirections

| command | example | seen with |
| --- | --- | --- |
| `"` | `echo "a;b" 'c\|d' "e\"f"` |  |
| `#` | `echo a # echo b` |  |
| `$$` | `%v $$ @ main` |  |
| `2>` | `%v 010h 2> typed.err` | `cat typed.err` |
| `2pi` | `2echo again` |  |
| `;` | `echo a; echo b` |  |
| `>` | `pi 1 @ main > typed.txt` | `cat typed.txt` |
| `> $` | `pi 1 @ main > $typed` | `$typed` |
| `>>` | `pi 1 @ main > typed.txt`, then `echo more >> typed.txt` | `cat typed.txt` |
| `@` | `%vi $$ @ main+1` |  |
| `@ ..` | `s main`, then `%vi $$ @ ..20` |  |
| `@!` | `p8 @!4 @ main` |  |
| `@(` | `/x 5d @(main+14 main+15)` |  |
| `@@.` | `echo main > offsets.txt; echo entry0 >> offsets.txt`, then `%vi $$ @@. offsets.txt` |  |
| `@@/` | `%vi $$ @@/x 5d` |  |
| `@@=` | `%vi $$ @@=main entry0` |  |
| `@@@=` | `p8 @@@=main 2 entry0 3` |  |
| `@@@c:` | `p8 @@@c:echo main 2 entry0 3` |  |
| `@@C` | `CC typed here @ main`, then `%vi $$ @@C:typed*` |  |
| `@@F` | `%vi $$ @@F:main` |  |
| `@@b` | `%vi $$ @@b @ main` |  |
| `@@c:` | `pi 1 @@c:echo main` |  |
| `@@f` | `%vi $$ @@f:main` |  |
| `@@i` | `%vi $$ @@i @ main` |  |
| `@@iS` | `%vi $$ @@iS` |  |
| `@@iSS` | `%vi $$ @@iSS` |  |
| `@@ii` | `%vi $$ @@ii` |  |
| `@@is` | `%vi $$ @@is` |  |
| `@@iz` | `%vi $$ @@iz` |  |
| `@@om` | `%vi $$ @@om` |  |
| `@@r` | `ar rax=0x401115`, then `%vi $$ @@r` |  |
| `@@s:` | `%vi $$ @@s:main main+4 2` |  |
| `@B:` | `%vi $$ @ main @B:1` |  |
| `@F:` | `fsl @F:symbols` |  |
| `@a:` | `pi 1 @ 0x401000 @a:arm:64 @x:e0030091` |  |
| `@b:` | `pi 1 @b:16 @ main` |  |
| `@e:` | `e asm.bytes @e:asm.bytes=true` |  |
| `@f:` | `echo ABCD > four.txt`, then `p8 5 @f:four.txt` |  |
| `@i:` | `%vi $$ @ main @i:2` |  |
| `@k:` | `k typed/key=0x401000`, then `%vi $$ @k:typed/key` |  |
| `@o:` | `p8 4 @ 0 @o:4` |  |
| `@r:` | `ar rax=0x401115`, then `%vi $$ @r:rax` |  |
| `@s:` | `p8 4 @s:ABCD` |  |
| `@v:` | `p8 8 @v:0x11223344` |  |
| `@x:` | `p8 2 @x:9090` |  |
| `H>` | `pi 1 @ main H> typed.html` | `cat typed.html` |
| `[addr]` | `%v [main]` |  |
| `\` | `echo a\;b` |  |
| `` ` `` | `` pi 1 @ `echo main` `` |  |
| `\|` | `pi 1 @ main \|` |  |
| `\|.` | `echo pi 1 @ main \|.` |  |
| `\|H` | `pi 1 @ main \|H` |  |
| `~!` | `pi 6 @ main~!mov` |  |
| `~$` | `pi 6 @ main~$` |  |
| `~$` | `pi 6 @ main~rbp$` |  |
| `~$!` | `pi 6 @ main~$!` |  |
| `~$[n]` | `pi 6 @ main~$1` |  |
| `~&` | `pi 6 @ main~&mov,rsp` |  |
| `~+` | `pi 6 @ main~+MOV` |  |
| `~,` | `pi 6 @ main~push,ret` |  |
| `~:-s..` | `pi 6 @ main~:-2..` |  |
| `~:n` | `pi 6 @ main~:0` |  |
| `~:s..e` | `pi 6 @ main~:1..3` |  |
| `~<` | `pi 6 @ main~<4` |  |
| `~?` | `pi 6 @ main~?` |  |
| `~?.` | `echo abcd~?.` |  |
| `~[i,j,k]` | `pi 6 @ main~[0,1]` |  |
| `~[n-]` | `pi 6 @ main~[1-]` |  |
| `~[n-m]` | `pi 6 @ main~[0-1]` |  |
| `~[n]` | `pi 6 @ main~[0]` |  |
| `~^` | `pi 6 @ main~^push` |  |
| `~{:` | `iIj~{:` |  |
| `~{path}` | `aflj~{[0].name}` |  |
| `~{}` | `iIj~{}` |  |
