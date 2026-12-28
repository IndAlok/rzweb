import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markGuesses, stringGuesses } from '../dist/stringGuesses.js';

const guessed = (string, type = 'utf8', section = '.rodata') => stringGuesses([{ string, type, section }])[0];

test('texts of every script are no guesses', () => {
  for (const text of ['Файл не найден', '无法打开文件', '名前を付けて保存', 'لا يمكن فتح الملف', 'Δεν βρέθηκε', '파일을 열 수 없습니다', 'קובץ לא נמצא', 'größe', 'ação',
    'ไม่พบไฟล์', 'naïve café', '„Zitat“ – so…', 'Không tìm thấy tệp', 'नमस्ते दुनिया', 'done ✓ 🚲', '%d°C', '© 2020'])
    assert.equal(guessed(text), false, text);
  for (const text of ['Файл не найден', '无法打开文件', 'größe', 'مرحبا بالعالم']) assert.equal(guessed(text, 'utf16le'), false, text);
});

test('texts with letters of one word, formats and several scripts are no guesses', () => {
  for (const text of ['größe — 名前 wk', 'café, 東京', 'non è un carattere hex valido', 'Klarte ikke å avslutte', 'GRÖßE von --block-size', 'på torsdag', 'A4×3', 'ସମସ୍ତ ଫାଇଲ୍',
    '%sக்கு மறுபெயரிட முடியவில்லை', 'n;wut;srj;štw;pja;sob;njedźela;póndźela'])
    assert.equal(guessed(text), false, text);
  for (const text of ['größe — 名前 wk', 'non è un carattere hex valido', 'Du må arbeide tilknyttet for å fullføre'])
    for (const type of ['utf8', 'utf16le']) assert.equal(guessed(text, type, '.text'), false, text);
  for (const text of ['ÊÊÊÊ\nÊÊËËËËËË\tËËËËÍ', 'õáôâãî÷æïàëå', ' )2ÂÂÂÂ;DJPVÂ\\bhntÂz']) assert.equal(guessed(text, 'utf16be'), true, text);
});

test('plain ascii, colours and a length before a name are no guesses', () => {
  for (const text of ['D$0Hc', 'name\tvalue\n', '\x1b[31mred\x1b[0m', '\x1b]8;;\x07', '\fFixture.java', '\x0bcomputeDiff']) assert.equal(guessed(text, 'ascii'), false, text);
  for (const text of ['    ', '\n\n- ', ': \n\t']) assert.equal(guessed(text, 'ascii'), false, JSON.stringify(text));
  for (const text of ['value\tname\n', '\x0bcomputeDiff', 'Usage: tool [file]', 'do not use']) assert.equal(guessed(text, 'ascii', '.text'), false, text);
});

test('code and tables are guesses', () => {
  for (const text of ['|$\bH', '\b[]A\\A]A^A_', '\x0bAWAVVWSH', '\bO\x0bc\n']) assert.equal(guessed(text, 'ascii', '.text'), true, text);
  for (const text of ['\r\r\r\r', '\t\t\n\n', ' \n \n']) assert.equal(guessed(text, 'ascii'), true, JSON.stringify(text));
  for (const text of ['[]A\\A]A^A_Ð', '\b[]Ð', 'Wèn0']) assert.equal(guessed(text, 'utf8', '.text'), true, text);
  for (const text of ['ùþRÜØR£B', 'rìóøkæ', 'ØkþNïÊGÔ', '\tvúðz°p÷', 'ptu듡', '䡕ʿ䡕ʿ', 'ÌÍÎÏ', '÷÷÷÷', '褀㑃褀㑃', '汵牬敵牰']) assert.equal(guessed(text, 'utf16le'), true, text);
});

test('the sizes in the header of an elf file are a guess', () => {
  const at = (string, type, paddr = 0x34, section = '') => stringGuesses([{ string, type, section, paddr }])[0];
  for (const [string, type] of [['@8\t@', 'utf16le'], ['@8\n@', 'utf16be'], ['@8\r@%$', 'utf16le'], ['4 \t(', 'utf16le']]) assert.equal(at(string, type), true, JSON.stringify(string));
  assert.deepEqual([at('@8\r@', 'utf16le', 0x2034, '.rodata'), at('@8\r@', 'utf16le', 0x2034), at('12:30', 'utf16le'), at('@8\r@', 'ascii')], [false, false, false, false]);
});

test('ebcdic is text in a program that speaks it, or when somebody asks for it', () => {
  const texts = ['ENTER USER ID AND PASSWORD', 'CUSTOMER RECORD NOT FOUND', 'NAME'].map(string => ({ string, type: 'ibm037' }));
  assert.deepEqual(stringGuesses(texts), [false, false, false]);
  const code = [{ string: 'çiOYSÜ', type: 'ibm037' }, { string: 'KYVe', type: 'ibm037' }];
  assert.deepEqual(markGuesses(code).map(row => row.guess), [true, true]);
  assert.deepEqual(markGuesses(code, true), code);
});

test('short texts with one accent, units, signs and mixed case are no guesses', () => {
  for (const text of ['Prêt à', 'Accès à', 'Łódź', 'Çıkış', 'GrößeÄndern', '10 µs', 'Où ?', 'À propos…', 'N° 5', '50 €', '25 °C', '© 2024', 'МойКласс', 'µTorrent', 'el 14è dia',
    '10×15', 'DVD±RW', '%.1f\u00a0GiB', '_Ná:', 'Tạo SF_X', '«chdir» a %s', 'cancel·la', '১৫০%', '%s 於 %s', 'ᎵᏗᏪᏂᎠ', '𐑥𐑧𐑯𐑿', 'ނޯވޭ', 'Xfce版本', '<b>für</b>'])
    assert.equal(guessed(text), false, text);
  for (const text of ['Prêt à', 'GrößeÄndern', 'Atra\u0301s', 'Đường điện', 'Aşağı', 'すべて空', '17-р', '_Në:', 'Əl çək', '点 7 和 8(_D)', 'Sekcem awal n uεeddi', 'DjVu 文件']) assert.equal(guessed(text, 'utf16le'), false, text);
});

test('code needs a word, and tables hold no text at all', () => {
  for (const text of ['D$0Hc', 'PTE1', 'u+UH', 'ATUSH', 'AWAVAUATUSH', '[]A\\A]A^A_']) assert.equal(guessed(text, 'ascii', '.text'), true, text);
  for (const text of ['ÐAWAVAUATUSH', '|$ 许', 'ȉT$$H']) assert.equal(guessed(text, 'utf8', '.text'), true, text);
  for (const section of ['.gnu.hash', '.hash', '.dynsym', '.symtab', '.rela.dyn', '.rel.plt', '.eh_frame', '.eh_frame_hdr', '.got.plt', '.pdata', '.reloc', '3.__TEXT.__unwind_info'])
    for (const text of ['$DJ', 'CDDB', 'EFHIJMO', 'uvyz{']) assert.equal(guessed(text, 'ascii', section), true, section);
  for (const section of ['.dynstr', '.strtab', '.shstrtab', '.data', '.rodata', '3.__TEXT.__cstring', '']) assert.equal(guessed('CDDB', 'ascii', section), false, section);
});
