const start = (option: string) => `Open the file with the start option ${option}. In the page it goes into the dialog that opens a file, on the server into the options of context_create.`;
const json = 'A j behind the name of a command gives its answer as JSON, like `isj`.';
const noInput = 'Nothing can be typed into a running command here.';
const version = '`ver` shows the version.';
const quiet = 'A q behind the name of a command gives less, like `isq`.';
const colors = '`e scr.color=0` turns the colors off.';
const setting = '`e key=value` changes a setting.';
const twoLists = '`o <file> <address>` opens the second program beside the first, `ob <id>` goes from one to the other';
const lists = (save: string) => `${twoLists}. ${save} of one into a file, and \`diff <file> <file>\` compares two such files.`;
const comparison = 'Compare analysis in the page and compare_contexts on the server compare two programs that were opened as projects of their own.';

type Tool = { letters: string; options: Record<string, string> };

// letters is the program's getopt string. a value that changes what happens follows its option.
export const tools: Record<string, Tool> = {
  'rz-ax': {
    letters: '=:abBdDeEfFhHiIklLmnNoprsStuvwWx', options: {
      '=': '`%vi 0x46` shows a number in base 10, `%b 0x46` in base 2, `%o 0x46` in base 8 and `%X 0x46` in base 16.',
      a: '`ascii` prints the table.',
      b: '`% 0b01000101` shows a binary number in every form, and `ps @x:4576` shows bytes as text.',
      B: '`pxb 4 @x:74657874` shows the bits of bytes, and `%x he` gives the bytes of a text.',
      d: '`%vi 0x3` prints a number in base 10.',
      D: '`%b64- cml6aW4=` decodes a text.',
      e: '`pxw 4 @x:00000033` reads 4 bytes from the last to the first.',
      E: '`%b64 rizin` encodes a text.',
      f: '`% 6.3+2.1` keeps the fractional part.',
      F: `${noInput} Write the bytes behind @x: instead: \`p8 2 @x:4142\` prints them.`,
      H: '`%?` lists the commands that calculate, `%??` the operators.',
      i: '`pc 3 @x:41420a` writes bytes as a C array.',
      I: '`pcj 4 @x:b9ac6ed2` shows the four parts of an IP address, and `%x+ 3530468537` gives such bytes for a number. `%v 1+(2<<8)+(3<<16)+(4<<24)` is the number of 1.2.3.4.',
      k: '`%vi 33+3` keeps to base 10, `%v 0x33+3` to base 16.',
      l: 'Every answer ends with a new line here, as `%b64 rizin` shows.',
      L: '`%X 0b111111111` shows a binary number in base 16.',
      m: '`ptd @x:d2029649` reads the time from 4 bytes, and `%x+ 1234567890` gives these bytes for a number.',
      n: '`%x+ 0x1234` gives the bytes of a number, without the zeros behind them.',
      N: '`pcp 4 @x:34120000` writes bytes with a \\x before each, and `%x+ 0x1234` gives the bytes of a number.',
      o: '`% 0162` shows an octal number in every form, and `ps @x:727a` shows bytes as text.',
      p: '`%b 0xb3` shows the bits of a number, the lowest at the end.',
      r: '`% 0x1234` shows a number in every form.',
      s: '`%x- 434a50` shows bytes as text.',
      S: '`%x CJP` gives the bytes of a text, and `p8 16` those of the open file.',
      t: '`pt @x:d2029649` reads the time from 4 bytes, and `%x+ 1234567890` gives these bytes for a number.',
      u: '`%u 389289238` shows a size with its unit.',
      w: '`%vi2 0xffff` reads a number of 16 bits with its sign, `%vi1` one of 8, `%vi4` of 32 and `%vi8` of 64.',
      W: '`ptn @x:0080c5b2cd5fc901` reads the time from 8 bytes.',
      x: '`%h linux` gives the hash of a text.',
    },
  },
  'rz-bin': {
    letters: 'DjgAf:F:a:B:G:b:cC:k:K:dD:Mm:n:N:@:isSVIHeEUlRwO:o:pPqQrTvLhuxYzZ', options: {
      '@': '`is. @ main` shows the symbol at an address, `iS. @ main` the section.',
      A: '`iA` lists the programs inside the file.',
      a: start('-a'), b: start('-b'), B: start('-B'), F: start('-F'),
      c: '`ic` lists the classes.', cc: '`icc` shows the classes as source code.',
      C: 'No command makes a new program file. `wx 90` changes bytes of the open one after `oo+`.',
      d: '`id` shows the lines of the debug information.',
      dd: 'Commands have no network connection here. In the page, Find debug file in the Explorer view looks for it.',
      D: '`iD c++ _Z3foov` shows what a name stands for.',
      e: '`ie` shows the entry points.', ee: '`iee` lists the constructors and destructors.',
      E: '`iE` lists the exports.',
      f: '`iA` lists the programs inside the file. The one to read is chosen when the file is opened.',
      g: '`ia` shows everything about the file.',
      G: 'The place of a header inside a larger file cannot be given here. `iH` shows the header that was found.',
      H: '`iH` shows the header and `ih` its fields.',
      i: '`ii` lists the imports.',
      I: '`iI` describes the file.',
      j: json,
      k: '`ik *` shows what is stored about the file.',
      K: '`iS md5` lists the sections with a checksum of each, and `ph md5 @! 16` takes that of 16 bytes.',
      l: '`il` lists the libraries.',
      L: '`iL` lists the file formats, `iL elf64` describes one.',
      m: '`ix. @ main` shows the source line of an address.',
      M: '`iM` shows the address of main.',
      n: '`is~main` shows the symbols with a name, `iS~text` the sections and `ii~main` the imports.',
      N: '`e search.str.min_length=8` sets the shortest text and `e search.str.max_length=64` the longest. `izz` then searches again.',
      o: '`iS > sections.txt` writes the answer of a command into a file.',
      O: '`p8 $SS @ section..text` prints the bytes of a section, and `iC` shows the signature of the file.',
      p: '`iS` and `is` show the place in the file beside each address.',
      P: '`idp <file>` loads a PDB file, `idpi <file>` shows it.',
      PP: 'Commands have no network connection here. In the page, Find debug file in the Explorer view looks for it.',
      q: quiet, qq: '`isQ` and `izQ` give only the names.',
      Q: 'No library can be loaded into a process here. `iI~baddr` shows the address that the file asks for.',
      r: '`fl` lists the flags that were made from the file.',
      R: '`ir` lists the relocations.',
      s: '`is` lists the symbols.',
      S: '`iS` lists the sections.', SS: '`iSS` lists the segments.',
      SSS: 'No command prints this list. `iSS` shows the addresses of the segments and `iS` those of the sections in them.',
      T: '`iC` shows the signature.',
      u: '`e bin.filter=false` keeps names that occur twice as they are. It counts for the next file.',
      U: '`iR` lists the resources.',
      V: '`iV` shows the version information.',
      w: '`iw` lists the try and catch blocks.',
      x: 'A file that holds others is unpacked when it is opened. `iA` lists the programs inside the open one.',
      Y: '`B` looks for the base address.',
      z: '`iz` lists the strings of the data sections.', zz: '`izz` lists the strings of the whole file.', zzz: '`izz` lists the strings of the whole file.',
      Z: '`iZ` shows the size.',
    },
  },
  'rz-asm': {
    letters: 'a:Ab:Bc:CdDeEIf:F:hi:jk:l:Lm:@:o:O:pqs:vwx', options: {
      a: '`pa nop @a:arm:32` takes another processor for one command.',
      A: '`ao 1 @x:90` describes an instruction.',
      b: '`pa nop @a:arm:32` takes a processor and its bits for one command.',
      B: '`pr 2 @x:90c3 > code.bin` writes bytes into a file, and `wff <file>` puts those of a file at the current address.',
      c: '`pad eff30880 @a:arm:16 @e:asm.cpu=cortexm` takes another CPU for one command.',
      C: '`pc 2 @x:90c3` writes bytes as a C array.',
      d: '`pad 90c3` disassembles bytes.',
      D: '`pi 2 @x:90c3` disassembles bytes, and `pdj 2 @x:90c3` gives the bytes of each instruction too.',
      e: '`pad e12fff1e @a:arm:32 @e:cfg.bigendian=true` reads the bytes in the other order where the processor knows both.',
      E: '`pade 90c3` shows the ESIL of bytes.',
      f: '`waf <file>` assembles a file and writes it at the current address.',
      F: '`pi 1 @e:asm.syntax=att` shows another syntax and `pi 1 @e:asm.pseudo=true` pseudo code.',
      i: '`pi 1 @x:90c3 @ +1` starts one byte later. Leave the first bytes out where they are typed.',
      I: '`aoi 2 @x:90c3` shows the RzIL of bytes.',
      j: '`pdj 1 @x:90` gives an instruction as JSON.',
      k: '`pi 1 @e:asm.os=windows` takes the names of another system for one command.',
      l: '`p8 4 @x:90` prints a number of bytes, and `pi 1 @x:90c3` a number of instructions.',
      L: '`La` lists the processors.',
      m: '`Lac arm` lists the CPUs of a processor.',
      o: '`pad ebfe @ 0x100` disassembles for an address, and `pa "jmp 0x100" @ 0x100` assembles for it.',
      '@': '`pad ebfe @ 0x100` disassembles for an address, and `pa "jmp 0x100" @ 0x100` assembles for it.',
      O: '`pa nop > code.txt` writes the answer into a file.',
      p: '`pi 1 @e:asm.pseudo=true` shows pseudo code.',
      q: '`pa nop` prints only the bytes.',
      s: '`pi 1 @e:asm.syntax=att` shows another syntax.',
      w: '`aod nop` describes an instruction.',
      x: '`pxw 4 @x:90c30000` shows bytes as numbers of 4 bytes.',
    },
  },
  'rz-hash': {
    letters: 'jD:e:vE:a:i:I:S:K:s:x:b:nBhf:t:kLqc:', options: {
      a: '`ph sha256 @! 16` takes the digest of 16 bytes from the current address, `phl` lists the algorithms.',
      b: '`ph md5 @! 16` takes as many bytes as stand behind @!.',
      B: '`ph md5 @! 16 @@s:0x400000 0x400030 16` takes the digest of each block of 16 bytes between two addresses.',
      c: '`%== one one; %v` answers 0 when two words are the same. A digest of `ph md5 @! 16` can stand there between backticks.',
      D: '`woD <algorithm> <key> <iv>` decrypts the current block in its place, after `oo+`.',
      E: '`woE <algorithm> <key> <iv>` encrypts the current block in its place, after `oo+`.',
      e: 'A digest is always printed from its first byte. The checksum tool of the server also gives the usual order where Rizin prints another. `ph crc32 @! 16` prints one.',
      f: '`ph md5 @! 16 @ +16` begins 16 bytes further.',
      t: '`ph md5 @! 16 @ +16` ends after 16 bytes: the number behind @! is the length.',
      i: '`ph md5 @x:900150983cd24fb0d6963f7d28e17f72` takes the digest of a digest. Type it again with each answer.',
      I: '`woE <algorithm> <key> <iv>` takes it as the last word.',
      j: 'No command prints a digest as JSON. The checksum tool of the server does, and `ph md5 @! 16` prints the digest alone.',
      k: 'No command draws this picture of a digest. `ph md5 @! 16` prints the digest.',
      K: 'No command takes a key for a digest. `woE <algorithm> <key> <iv>` takes one for a cipher.',
      L: '`phl` lists the algorithms.',
      n: '`ph md5 @! 16` prints only the digest.',
      q: '`ph md5 @! 16` prints only the digest.',
      s: '`ph md5 @s:abc` takes the digest of a text.',
      S: 'Type the seed as bytes after the others: `ph md5 @x:61626373656564` is the digest of abc with the seed "seed", and before them for a seed with ^.',
      x: '`ph md5 @x:616263` takes the digest of bytes.',
    },
  },
  'rz-find': {
    letters: 'a:ie:b:jmM:s:w:S:I:x:Xzf:F:t:E:R:qnhvVZ', options: {
      a: '`e search.align=4` finds only what begins at a multiple of 4.',
      b: '`b 64` sets the size of a block.',
      B: start('-n'),
      C: colors,
      e: '`/z h.llo r` searches a regular expression in text and `/xr ff.c3` one in bytes.',
      E: 'Programs of the computer cannot be started here. `pi 1 @@f:hit*` runs a command of Rizin at each find.',
      R: '`pi 1 @@f:hit*` runs a command at each find of the last search.',
      f: '`e search.from=0x400000` sets where a search begins, after `e search.in=range`.',
      t: '`e search.to=0x400100` sets where a search ends, after `e search.in=range`.',
      F: '`/F <file>` searches the bytes of a file.',
      i: '`/m` finds known file formats, and `iI` describes the open file.',
      I: '`ii~main` shows the imports with a name.',
      j: 'A j behind the name of a search gives its answer as JSON, like `/xj 90`.',
      m: '`/m` finds known file formats.',
      M: '`/x 5548:ff00` compares only the bits that are set in the mask behind the colon.',
      n: 'A search goes on after places that cannot be read. `/x 90` searches everything that search.in names.',
      q: 'A q behind the name of a search gives only the addresses, like `/xq 90`.',
      r: 'Every find becomes a flag. `fl~hit` lists them.',
      s: '`/z hello` searches a text.',
      S: '`is~main` shows the symbols with a name.',
      V: 'Only the open file is searched. `ol` shows its name.',
      w: '`/z hello l utf16le` searches a wide text.',
      x: '`/x 90c3` searches bytes.',
      X: '`px 16 @@f:hit*` shows the bytes at each find of the last search.',
      z: '`izz` lists the strings of the whole file.',
      Z: '`ps @@f:hit*` shows the text at each find of the last search.',
    },
  },
  'rz-diff': {
    letters: 'hHjqvViABCTa:b:K:e:d:t:0:1:S:', options: {
      a: start('-a'), b: start('-b'),
      A: `${comparison} Rows that only moved count as equal there. \`iS\` shows the place in the file beside each address.`,
      B: '`aaa` analyzes the open program.',
      C: colors,
      d: 'No command measures the distance of two files. `diff <file> <file>` shows the lines that differ and `cf <file>` the bytes.',
      'd ssdeep': '`ph ssdeep @! 4096` prints this hash of the open file. No command measures the distance of two of them.',
      e: setting,
      H: '`cX <address>` shows two places side by side. `o <file> <address>` opens a second file beside the first.',
      i: '`%== one two; %v` answers 0 when two words are the same.',
      j: '`cfj <file>` compares with a file and gives the answer as JSON.',
      K: '`eco` lists the color themes and `eco <theme>` takes one.',
      q: 'The answers have no headings here. `cf <file>` shows only the bytes that differ.',
      S: 'The answers fit the place they are shown in. `e scr.columns=80` sets a width.',
      t: '`cf <file>` compares bytes and `diff <file> <file>` lines. ' + comparison,
      0: '`iI > first.txt` writes the answer for one program into a file.',
      1: '`iI > second.txt` writes the answer for the other program into a file, and `diff <file> <file>` compares two.',
      T: 'The times of the files are not compared. `date` shows the current time.',
      V: 'No command says more than it does already. `cf <file>` shows every byte that differs.',
      't bytes': '`cf <file>` compares the bytes from the current address with a file.',
      't lines': '`diff <file> <file>` compares two text files.',
      't functions': `${comparison} \`afl\` lists the functions of the open one.`,
      't graphs': `${comparison} They also show the blocks of two functions. \`agf\` draws one.`,
      't symbols': `${comparison} \`is\` lists the symbols of the open one.`,
      't sections': `${comparison} \`iS\` lists the sections of the open one.`,
      't classes': lists('`ic > first.txt` writes the classes'), 't command': lists('`iI > first.txt` writes the answer'), 't entries': lists('`ie > first.txt` writes the entry points'), 't fields': lists('`ih > first.txt` writes the fields'),
      't imports': lists('`iiq > first.txt` writes the imports'), 't libraries': lists('`il > first.txt` writes the libraries'), 't strings': lists('`izQ > first.txt` writes the strings'),
    },
  },
  'rz-sign': {
    letters: 'aqhdc:o:e:v', options: {
      a: '`aaa` analyzes the open program.',
      aa: '`aaaa` analyzes the open program further.',
      c: 'No command turns one format into the other. `Fd <file>` shows what is in a file, and `Fc <file>` writes the functions of the open program in the format that the name ends with, .pat or .sig.',
      d: '`Fd <file>` shows what is in a file of signatures.',
      e: setting,
      o: '`Fc <file>` writes the signatures of the functions into a file, after `aaa`.',
      q: '`Fd <file>` prints only what is in the file.',
    },
  },
  'rz-ar': {
    letters: 'hlo:qv', options: {
      l: 'The page shows what is in an archive when it is opened, list_members does on the server.',
      o: 'Nothing has to be unpacked into a folder. The page opens a file of an archive by itself, context_create does with its name as member.',
      q: 'Nothing has to be unpacked, so there is no output to keep back.',
    },
  },
  'rz-gg': { letters: 'n:N:he:a:b:f:o:sVxXrk:FOI:Li:c:p:P:B:C:vd:D:w:zq:S:', options: {} },
};
const common: Record<string, string> = { v: version };

export const sentenceOf = (tool: string, option: string, value = '') =>
  tools[tool].options[`${option} ${value}`] ?? tools[tool].options[option] ?? common[option] ?? tools[tool].options[option[0]];

const known = new Map(Object.entries(tools));

export function optionAnswers(tool: string, typed: string): string[] {
  const { letters, options } = known.get(tool) ?? { letters: '', options: {} };
  if (!Object.keys(options).length) return [];
  const words = (typed.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(word => word.replace(/^(["'])(.*)\1$/, '$2'));
  const answers = new Map<string, string>();
  while (words.length) {
    const word = words.shift()!;
    if (word === '--') break;
    if (tool === 'rz-ax' && /^=\d/.test(word)) answers.set('=', options['=']);
    if (!/^-[^\s-]/.test(word) || tool === 'rz-ax' && /^-[\d.(]/.test(word)) continue;
    for (let rest = word.slice(1); rest;) {
      const letter = rest[0], place = letters.indexOf(letter);
      const takes = place >= 0 && letter !== ':' && letters[place + 1] === ':';
      const same = takes ? letter : /^(.)\1*/.exec(rest)![0];
      const value = takes ? rest.slice(1) || words.shift() : undefined;
      rest = takes ? '' : rest.slice(same.length);
      if (letter === 'h' && !options.h) continue;
      answers.set(`-${same}`, sentenceOf(tool, same, value) ?? `${tool} has no such option.`);
    }
  }
  return [...answers].map(([option, answer]) => `${option}: ${answer}`);
}
