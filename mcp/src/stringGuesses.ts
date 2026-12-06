// rizin tries every encoding on every byte, so code and tables look like text. guesses: impossible places,
// control characters without words, only line ends and tabs, or mostly broken words.
export interface FoundString {
  string?: string;
  type?: string;
  section?: string;
  paddr?: unknown;
  named?: true;
}

const plain = /^[\t\n\r -~]*$/;
const hidden = /[\p{Cn}\p{Co}\ufffd]/u;
// \p{Cs} matches inside valid pairs in safari before 18.
const halfPair = /[\ud800-\udbff](?![\udc00-\udfff])|(?:^|[^\ud800-\udbff])[\udc00-\udfff]/;
const colours = /\x1b(?:\[[\d;?]*[A-Za-z]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
const formats = /%(?:\d+\$)?[-+#\d.*]*(?:hh?|ll?|z)?[A-Za-z]/g;
const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/;
const letterRuns = /[\p{L}\p{M}]+/gu;
// elf header sizes read as text: @8 and @ around 9 segments that look like a tab.
const headerSizes = /@8[^]@|4 [^]\(/;
// x86 push and pop opcodes are capital letters.
const pushes = /^[AHIP-Z]+$/;
const textless = /(?:^|\.)(?:(?:gnu\.)?hash|(?:dyn|sym)tab(?:_shndx)?|dynsym|rela?(?:\..+|r)?|relr\..+|eh_fram\w*|gcc_except_table|gnu\.version(?:_d)?|got(?:\.plt)?|plt(?:\..+)?|(?:init|fini|preinit)_array|note\.gnu\.build-id|[px]data|reloc|ARM\.ex(?:idx|tab)|__(?:eh_frame|unwind_info|stubs|stub_helper|auth_stubs|got|auth_got|la_symbol_ptr|nl_symbol_ptr|gcc_except_tab))$/s;
// mach-o also calls this segment text.
const code = (section: string) => {
  let from = 0;
  for (const { 0: name, index } of section.matchAll(/[A-Z_]+\.?/g)) if (name.endsWith('.') && /__[A-Z_]/.test(name)) from = index + name.length;
  return /text|code/i.test(section.slice(from));
};
const scripts = ['Latin', 'Cyrillic', 'Greek', 'Hebrew', 'Arabic', 'Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Bopomofo', 'Hangul', 'Thai', 'Devanagari',
  'Armenian', 'Georgian', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Lao', 'Myanmar', 'Khmer', 'Ethiopic', 'Tibetan',
  'Thaana', 'Cherokee', 'Canadian_Aboriginal', 'Nko', 'Tifinagh', 'Mongolian', 'Syriac', 'Yi', 'Ol_Chiki', 'Shavian', 'Deseret', 'Adlam', 'Vai',
].map(name => new RegExp(`[\\p{Script=${name}}]`, 'gu'));
const [latin] = scripts;
// rare and phonetic letters mostly come from tables, though some african languages and azerbaijani use them.
const rareLatin = /[\u0180\u0182-\u0185\u0187-\u0189\u018b-\u018d\u0191\u0193\u0195-\u0197\u019a-\u019c\u019e\u019f\u01a2-\u01ae\u01b1\u01b5-\u01cc\u01d5-\u01dc\u01de-\u01e5\u01ec-\u0217\u021c-\u0252\u0255\u0258\u025a\u025c-\u0262\u0264-\u0268\u026a-\u0271\u0273-\u028a\u028c-\u02af\u1d00-\u1dbf]/g;
const rareHan = /[\u3400-\u4dbf]/;
const odd = /[$^{}\\|~@#*+<>=`[\]]/g;

const count = (text: string, sign: RegExp) => text.match(sign)?.length ?? 0;
const oneCase = (run: string) => /^(?:\p{Lu}?[\p{Ll}\p{Lo}\p{Lm}\p{M}]+|[\p{Lu}\p{Lo}\p{Lm}\p{M}ß]+)$/u.test(run);
const joined = (run: string) => run.length > 5 && run.replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ').split(' ').every(part => part.length > 1 && oneCase(part));

function hasWord(text: string, least = 4) {
  return (text.match(/[A-Z]?[a-z]+|[A-Z]+/g) ?? []).some(word => word.length >= least && !pushes.test(word) && count(word, /[aeiouy]/gi) * 5 >= word.length);
}

// signs of a table or another encoding: same second bytes, all ascii letters, or letters in code order.
function table(letters: string[]) {
  const all = letters.map(letter => letter.codePointAt(0)!);
  const codes = [...new Set(all)];
  return codes.length > 2 && new Set(codes.map(code => code & 0xff)).size === 1
    || codes.length > 3 && count(letters.join(''), /[\u3041-\u30ff]/g) < 2 && codes.every(code => [code & 0xff, code >> 8].every(byte => byte > 0x1f && byte < 0x7f))
    || codes.length > 4 && all.filter((code, i) => i && code - all[i - 1] === 1).length * 2 >= all.length;
}

const row = (text: string) => {
  const steps = [...text].filter((letter, i, all) => i && letter.codePointAt(0)! - all[i - 1].codePointAt(0)! === 1).length;
  return steps > 5 && steps * 4 >= text.length;
};

// icelandic or scandinavian letters beside ones those languages lack.
const strangers = (text: string) => /[ðþ]/i.test(text) && /[ãõâêîôûàèìòùëïÿçñåäüß]/i.test(text) || /ø/i.test(text) && /[ãõâêîôûìùëïÿçñ]/i.test(text);
const vowel = /[aeiouy\u00c0-\u024f\u0254\u0259\u025b\u1e00-\u1ef9]/i;
const beyond = /[^\x00-\x7f]/;

// one letter of another alphabet is a typo, or an epsilon in a latin word.
const mixed = (run: string) => {
  const sizes = scripts.map(script => count(run, script)).filter(Boolean);
  return sizes.length > 1 && (run.length < 5 || sizes.length > 2 || Math.min(...sizes) > 1);
};

// sure: letters of a script that chance does not put side by side.
function weigh(text: string) {
  let whole = 0, broken = count(text, odd) + count(text, /(?:^|[^\p{L}\p{M}])\p{M}/gu), longest = 0, alone = count(text, /(?![0-9])\p{Nd}/gu), sure = alone;
  for (const { 0: run, index } of text.matchAll(letterRuns)) {
    const size = [...run].length;
    const digits = /\d/.test((text[index - 1] ?? ' ') + (text[index + run.length] ?? ' '));
    const roman = run.search(latin) >= 0;
    const own = roman ? /^[a-z]+$/i.test(run) ? 'ascii' : 'latin' : 'other';
    if (own === 'ascii') {
      if (size > 2 && vowel.test(run) && (oneCase(run) || joined(run)) && !pushes.test(run)) { whole += size; longest = Math.max(longest, size); }
      else if (!oneCase(run) && !joined(run)) broken += size / 2;
    } else if (size > 1 && mixed(run) || size > 2 && new Set(run).size < 2 || roman && (!oneCase(run) && !joined(run) || count(run, rareLatin) * 5 > size)) broken += size;
    else if (size < 2) { if (!digits) alone++; else if (!/\s/.test(text[index + 1] ?? ' ')) broken++; }
    else if (roman && digits && size < 4) broken += size;
    else {
      whole += size; longest = Math.max(longest, size);
      sure += roman ? count(run, /[\u1e00-\u1eff]/g) : size;
    }
  }
  return { whole, broken, longest, alone, sure };
}

const bareOf = (text: string) => text.normalize('NFC').replace(colours, '').replace(formats, ' ').replace(/<\/?[a-z][^<>]*>/gi, ' ')
  .replace(/\[([^[\]]*)\]|<([^<>]*)>|\{([^{}]*)\}/g, ' $1$2$3 ')
  .replace(/(\p{L}{2})_(?=\p{Lu})|([A-Za-z])(?=[\u0800-\u1dff\u2c00-\ud7ff])|([\u0800-\u1dff\u2c00-\ud7ff])(?=[A-Za-z])/gu, '$1$2$3 ')
  .replace(/[_&](?=\p{L})|[\u02bb\u02bc]/gu, '').replace(/(\p{L})[\u00ad\u200b-\u200f\u2060]/gu, '$1')
  .replace(/[\u00a0\u2000-\u200a\u202f\u3000]/g, ' ').replace(/[\u2010-\u2027\u2030-\u205e]/g, "'")
  .replace(/(\d"?)\u00d7(?=\d)|([A-Z]{2})\u00b1(?=[A-Z])/g, '$1$2x')
  .replace(/([\dnN]\.?)[ªº]|(\p{L})\u00b7(?=\p{L})|\u00b0(?=[CF]\b)|\u00b5(?=[A-Z])/gu, '$1$2')
  .replace(/[«»]([^«»]+)[«»]/g, " '$1' ");

function readable(text: string, wide: boolean, inCode: boolean) {
  if (plain.test(text)) return inCode ? spelled(text) : /\S/.test(text) || !/[\t\n\r]/.test(text);
  if (hidden.test(text) || halfPair.test(text)) return false;
  const bare = inCode ? bareOf(text).replace(/\u00d0(?=[A-Z])/g, '|') : bareOf(text);
  if (controls.test(bare)) {
    if (inCode ? !spelled(bare) : !hasWord(bare)) return false;
    if (/^[\x00-\x7f]*$/.test(bare)) return true;
    if (wide || inCode) return false;
  }
  if (plain.test(bare)) return !inCode || spelled(bare);
  const foreign = bare.match(/[^\x00-\x7f]/gu)!.filter(letter => /\p{L}/u.test(letter));
  if (rareHan.test(bare) || wide && table(foreign)) return false;
  const letters = count(bare, /\p{L}/gu);
  const { whole, broken, longest, alone, sure } = weigh(bare);
  if (!inCode && !broken && /%[-#\d.*]*[a-z]/.test(text) && /^[\p{L}\p{M}\p{N}\s.,:'()-]+$/u.test(bare)) return true;
  if (wide) {
    const others = scripts.filter(script => script !== latin && bare.search(script) >= 0);
    if (/^\d+-\p{L}{1,3}$/u.test(bare)) return true;
    const slip = others.length === 1 && count(bare, latin) > count(bare, others[0]) * 4 && whole > broken * 3 && longest > 4;
    if (slip) return true;
    if (others.length === 1 && scripts.indexOf(others[0]) === 5 && !broken && (hasWord(bare, 3) || /\(_?[A-Z]\)/.test(text))) return true;
    if (others.length) return others.length === 1 && sure > 0 && sure >= broken && (new Set(bare.match(/[^\x00-\x7f]/gu)).size > 1 || foreign.length === 1) && (longest > 3 && !broken && / /.test(bare) || !foreign.some(letter => letter < '\u0250'));
    if (foreign.length && !broken && !(inCode && alone) && /\s/.test(bare) && /^[\p{L}\p{M}\s]+$/u.test(bare) && whole && foreign.length * 3 <= letters * 2 && !strangers(bare)) return true;
    if (foreign.length === 1 && !broken && /^_\p{L}{2,}:?$|^\p{L}{2,}: ?$/u.test(text)) return true;
    if (foreign.length) return whole > (broken + count(bare, /[\u00a4-\u00a9\u00ac-\u00b8\u00d7\u00f7]/g) + (inCode ? alone : 0)) * 3 && !row(bare) && !strangers(bare) && whole * 2 >= count(bare, /[^\s\d.,:'()-]/g) && longest > 2
      && (sure > 0 || foreign.length * (longest > 4 ? 3 : 4) <= letters * 2);
  } else {
    if (sure > (inCode ? 3 : 1) && sure > broken) return true;
    if (inCode) return whole > 3 && longest > 3 && whole > (broken + alone) * 4;
    const marks = count(bare.trim().replace(/^[("'/-]+/, '').replace(/[)"'.:!?,;%-]+/g, (signs, at, all) => at + signs.length < all.length ? signs : ''), /[!"%&'(),./:;?_-]/g);
    if (whole + alone > broken * 2 + marks && (longest > 2 || !broken)) return true;
  }
  return !inCode && (!wide || !letters || hasWord(bare, 3)) && !foreign.length && !broken && !bare.replace(/(?![0-9])\p{Nd}|(?:^|[\s\d%]|\bN)[©®°±·×§«»£¥¿¡²³½¼¾µ]|[A-Za-z][±²³®](?=[A-Z)]|$)|[\u2070-\u2bff\u3001-\u3011]/gu, '').match(beyond);
}

function spelled(text: string) {
  const words = (text.replace(/[_&](?=[A-Za-z])/g, '').match(/[A-Z]?[a-z]+|[A-Z]+/g) ?? []).filter(word => count(word, /[aeiouy]/gi) * 6 >= word.length && !pushes.test(word) && word.replace(/A[P-Z]/g, '').length > 1);
  return (words.some(word => word.length > 3) || words.filter(word => word.length > 2).length > 1) && count(text, odd) * 4 < text.length;
}

const mainframe = (row: FoundString) => /^(?:ibm|ebcdic)/.test(row.type ?? '');
const sentence = (text: string) => plain.test(text) && (text.match(/[A-Za-z]{3,}/g) ?? []).filter(word => hasWord(word, 3)).length > 1 && / /.test(text)
  && count(text, /[A-Za-z0-9 ]/g) * 5 >= text.length * 4;

// chosen: a person picked the encoding.
export function stringGuesses(rows: readonly FoundString[], chosen = false): boolean[] {
  if (chosen) return rows.map(() => false);
  // code can look like lone mainframe words. real mainframe text comes with sentences.
  let mainframes = 0, sentences = 0;
  for (const row of rows) if (mainframe(row)) {
    mainframes++;
    if (sentence(row.string ?? '')) sentences++;
  }
  const speaks = sentences * 10 > mainframes;
  return rows.map(row => {
    const text = row.string ?? '';
    const section = row.section ?? '';
    if (row.named) return false;
    if (textless.test(section)) return true;
    if (mainframe(row)) return !speaks || !readable(text, false, false);
    const wide = /^utf(?:16|32)/.test(row.type ?? '');
    if (wide && !section && Number(row.paddr ?? 64) < 64 && headerSizes.test(text)) return true;
    return !readable(text, wide, code(section));
  });
}

export function markGuesses<Row extends FoundString>(rows: Row[], chosen = false): (Row & { guess?: true })[] {
  const guesses = stringGuesses(rows, chosen);
  return rows.map((row, i) => guesses[i] ? { ...row, guess: true } : row);
}
