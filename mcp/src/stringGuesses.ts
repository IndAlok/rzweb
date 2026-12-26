// rizin tries every encoding on every byte, so code and tables turn into text as well.
// a row is a guess when it holds control characters without a word, or letters that no language puts together.
export interface FoundString {
  string?: string;
  type?: string;
  section?: string;
}

const plain = /^[\t\n\r -~]*$/;
const hidden = /[\p{Cn}\p{Co}\p{Cs}\ufffd]/u;
// colours of a terminal are no broken text.
const colours = /\x1b(?:\[[\d;?]*[A-Za-z]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
const formats = /%[-+#\d.*]*(?:hh?|ll?|z)?[A-Za-z]/g;
const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/;
const letterRuns = /[\p{L}\p{M}]+/gu;
// push and pop of x86 are capitals.
const pushes = /^[AHIP-Z]+$/;
const scripts = ['Latin', 'Cyrillic', 'Greek', 'Hebrew', 'Arabic', 'Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Bopomofo', 'Hangul', 'Thai', 'Devanagari',
  'Armenian', 'Georgian', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Lao', 'Myanmar', 'Khmer', 'Ethiopic', 'Tibetan',
].map(name => new RegExp(`[\\p{Script=${name}}]`, 'gu'));
const [latin, , , , , han, hangul] = scripts;
// phonetic and rare letters come from tables, not from texts.
const rareLatin = /[\u0180-\u018e\u0190-\u019f\u01a2-\u01ae\u01b1-\u01cc\u01dd-\u0217\u021c-\u0258\u025a-\u02af\u1d00-\u1dbf]/g;
const rareHan = /[\u3400-\u4dbf]/;
// signs that stand in short texts without a word, beside a number, a space or a format.
const usualSigns = /(?:^|[\s\d%])[©®°±·×§«»£¥¿¡²³½µ]/g;

const count = (text: string, sign: RegExp) => text.match(sign)?.length ?? 0;
const oneCase = (run: string) => /^(?:\p{Lu}?[\p{Ll}\p{M}]+|[\p{Lu}\p{M}]+)$/u.test(run);
const runsOf = (text: string) => text.match(letterRuns) ?? [];
const most = (part: number, all: number) => part * 10 >= all * 9;

function hasWord(text: string, least = 4) {
  return (text.match(/[A-Z]?[a-z]+|[A-Z]+/g) ?? []).some(word => word.length >= least && !pushes.test(word) && count(word, /[aeiouy]/gi) * 5 >= word.length);
}

// two words and more that somebody could say, in a text that is hardly anything else.
function prose(text: string) {
  const words = runsOf(text).filter(run => run.length > 2 && new Set(run).size > 1 && oneCase(run) && !pushes.test(run) && /[aeiouy\u00c0-\u024f\u1ea0-\u1ef9]/i.test(run));
  return words.length > 1 && words.join('').length > 7 && count(text, /[A-Za-z]/g) * 2 >= count(text, /\p{L}/gu)
    && count(text, /[\p{L}\p{M} ]/gu) * 4 >= text.length * 3;
}

function accents(text: string, inCode: boolean) {
  const runs = runsOf(text).filter(run => /[^\x00-\x7f]/.test(run));
  if (!runs.length || prose(text)) return true;
  const letters = count(text, latin);
  if (count(text, rareLatin) * 10 > letters || !most(runs.filter(oneCase).length, runs.length)) return false;
  // a return instruction and the byte behind it are such a letter.
  if (runs.some(run => run.length < 2 || run.startsWith('\u00d0') || inCode && (run.length < 5 || /^\p{Lu}+$/u.test(run)))) return false;
  if (/\d\p{L}{0,3}(?![×÷])[\u00c0-\u024f]|(?![×÷])[\u00c0-\u024f]\d/u.test(text)) return false;
  return count(text, /[A-Za-z]/g) * 2 >= letters && (runs.some(run => run.length > 2) || hasWord(text));
}

// each second byte the same, every byte a letter of ascii, or letters in the order of their numbers: a table or a text of another encoding.
function table(letters: string[]) {
  const all = letters.map(letter => letter.codePointAt(0)!);
  const codes = [...new Set(all)];
  return codes.length > 2 && new Set(codes.map(code => code & 0xff)).size === 1
    || codes.length > 3 && codes.every(code => [code & 0xff, code >> 8].every(byte => byte > 0x1f && byte < 0x7f))
    || codes.length > 4 && all.filter((code, i) => i && code - all[i - 1] === 1).length * 2 >= all.length;
}

function readable(text: string, wide: boolean, inCode: boolean) {
  const bare = text.replace(colours, '').replace(formats, '%');
  if (plain.test(bare)) return true;
  if (hidden.test(bare)) return false;
  if (controls.test(bare)) {
    if (!hasWord(bare)) return false;
    if (/^[\x00-\x7f]*$/.test(bare)) return true;
    if (wide || inCode) return false;
  }
  const found = scripts.filter(script => bare.search(script) >= 0);
  if (count(bare, /\p{L}/gu) > found.reduce((sum, script) => sum + count(bare, script), 0) + count(bare, /[ªºµー々ـ\u02b0-\u02ff]/g)) return false;
  if (/(?:^|[^\p{L}\p{M}])\p{M}/u.test(bare)) return false;
  const others = found.filter(script => script !== latin);
  const mixed = () => runsOf(bare).filter(run => found.filter(script => run.search(script) >= 0).length > 1).length;
  // the names of months in many languages stand in one row.
  if (others.length > 1) return !mixed() && runsOf(bare).filter(run => run.length > 2).length > 4;
  if (others.length) {
    const [script] = others;
    const letters = bare.match(script)!;
    const syllables = script === han || script === hangul;
    if (bare.match(latin)?.some(letter => letter > '\x7f') && !hasWord(bare) && !accents(bare.replace(script, ' '), inCode) || rareHan.test(bare)) return false;
    if (new Set(letters).size < 2 && (wide || inCode || count(bare, latin))) return false;
    if (wide && table(letters)) return false;
    if (syllables) return true;
    return !mixed() && runsOf(bare).some(run => run.search(script) >= 0 && run.length > 1 && (!wide || run.length > 2 && oneCase(run) || !/\p{Lu}|\p{Ll}/u.test(run)));
  }
  if (!accents(bare, inCode)) return false;
  const rest = wide || inCode ? bare : bare.replace(usualSigns, '');
  const signs = count(rest, wide ? /[^\x00-\x7f\p{L}\p{M}]/gu : /[\x80-\u07ff]/g) - count(rest, /[\u00c0-\u07ff]/g) * Number(!wide)
    + count(bare, /[^\p{L}\p{M}\x00-\xbf]/gu) * Number(!wide && inCode);
  return !signs || signs * 2 <= bare.length && (hasWord(bare, 3) || runsOf(bare).some(run => /[^\x00-\x7f]/.test(run)));
}

const mainframe = (row: FoundString) => /^(?:ibm|ebcdic)/.test(row.type ?? '');
// two words with a space between them.
const sentence = (text: string) => plain.test(text) && (text.match(/[A-Za-z]{3,}/g) ?? []).filter(word => hasWord(word, 3)).length > 1 && / /.test(text)
  && count(text, /[A-Za-z0-9 ]/g) * 5 >= text.length * 4;

// true for each row that is a guess. chosen: the strings were read in an encoding that a person asked for.
export function stringGuesses(rows: readonly FoundString[], chosen = false): boolean[] {
  if (chosen) return rows.map(() => false);
  // code looks like single words of a mainframe. a program with such texts has sentences too.
  let mainframes = 0, sentences = 0;
  for (const row of rows) if (mainframe(row)) {
    mainframes++;
    if (sentence(row.string ?? '')) sentences++;
  }
  const speaks = sentences * 10 > mainframes;
  return rows.map(row => {
    const text = row.string ?? '';
    if (mainframe(row)) return !speaks || !readable(text, false, false);
    return !plain.test(text) && !readable(text, /^utf(?:16|32)/.test(row.type ?? ''), /text|code/i.test(row.section ?? ''));
  });
}

export function markGuesses<Row extends FoundString>(rows: Row[], chosen = false): (Row & { guess?: true })[] {
  const guesses = stringGuesses(rows, chosen);
  return rows.map((row, i) => guesses[i] ? { ...row, guess: true } : row);
}
