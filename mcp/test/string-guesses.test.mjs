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
  for (const text of ['D$0Hc', 'name\tvalue\n', '\x1b[31mred\x1b[0m', '\x1b]8;;\x07', '\fFixture.java', '\x0bcomputeDiff']) assert.equal(guessed(text, 'ascii', '.text'), false, text);
});

test('code and tables are guesses', () => {
  for (const text of ['|$\bH', '\b[]A\\A]A^A_', '\x0bAWAVVWSH', '\bO\x0bc\n']) assert.equal(guessed(text, 'ascii', '.text'), true, text);
  for (const text of ['[]A\\A]A^A_Ð', '\b[]Ð', 'Wèn0']) assert.equal(guessed(text, 'utf8', '.text'), true, text);
  for (const text of ['䡕ʿ䡕ʿ', 'ÌÍÎÏ', '÷÷÷÷', '褀㑃褀㑃', '汵牬敵牰']) assert.equal(guessed(text, 'utf16le'), true, text);
});

test('ebcdic is text in a program that speaks it, or when somebody asks for it', () => {
  const texts = ['ENTER USER ID AND PASSWORD', 'CUSTOMER RECORD NOT FOUND', 'NAME'].map(string => ({ string, type: 'ibm037' }));
  assert.deepEqual(stringGuesses(texts), [false, false, false]);
  const code = [{ string: 'çiOYSÜ', type: 'ibm037' }, { string: 'KYVe', type: 'ibm037' }];
  assert.deepEqual(markGuesses(code).map(row => row.guess), [true, true]);
  assert.deepEqual(markGuesses(code, true), code);
});
