import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { namedStrings } from '../dist/namedStrings.js';
import { parseNativeJson } from '../dist/nativeJson.js';
import { needs } from './needs.mjs';
import { start } from './stdio.mjs';

const { RZWEB_NATIVE } = process.env;
const formats = fileURLToPath(new URL('./formats/', import.meta.url));
const javaClass = Buffer.from('yv66vgAAADQADAEAB0ZpeHR1cmUHAAEBABBqYXZhL2xhbmcvT2JqZWN0BwADAQAGYW5zd2VyAQADKClJAQAEQ29kZQEAClNvdXJjZUZpbGUBAAxGaXh0dXJlLmphdmEBAAVjb3VudAEAAUkAIQACAAQAAAABAAkACgALAAAAAQAJAAUABgABAAcAAAAPAAEAAAAAAAMQKqwAAAAAAAEACAAAAAIACQ==', 'base64');
const nativeStrings = file => parseNativeJson(execFileSync(RZWEB_NATIVE, ['-N', '-qq', '-e', 'scr.color=0', '-c', 'izj', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));

test('the strings that the format names come with their own address and without the length before them', {
  skip: needs('RZWEB_WASM_DIR', 'RZWEB_NATIVE'), timeout: 120000,
}, async t => {
  const { root, call } = await start(t, []);
  for (const [name, others] of [['answer.class', []], ['classes.dex', ['dex\n035']], ['answer.pyc', ['U\r\r\n']], ['answer.luac', ['\x0c@answer.lua', '_ENV']]]) {
    const file = join(root, name);
    await writeFile(file, name === 'answer.class' ? javaClass : await readFile(join(formats, name)));
    const { context_id } = await call('context_create', { path: file });
    const listed = (await call('list_strings', { context_id, limit: 1000 })).items.filter(row => !row.guess);
    const named = nativeStrings(file);
    const names = new Set(named.map(row => row.paddr));
    const row = ({ string, paddr, vaddr }) => [string, paddr, '0x' + vaddr.toString(16)];
    assert.deepEqual(listed.filter(({ file_offset }) => names.has(file_offset)).map(({ string, file_offset, address }) => [string, file_offset, address]), named.map(row), name);
    assert.deepEqual(listed.filter(({ file_offset }) => !names.has(file_offset)).map(({ string }) => string), others, name);
    const wanted = named.find(({ string }) => string === 'answer');
    const { hits } = await call('search_records', { context_id, domain: 'strings', query: 'answer', exact: true });
    assert.ok(hits.some(hit => hit.address === row(wanted)[2]), name);
  }
});

test('a text that changed after rizin read the table is shown as it is now, and a chosen encoding or length counts', () => {
  const run = (settings, arch = 'dalvik') => command => command === 'ij' ? `{"bin":{"arch":"${arch}"}}` : command === 'izj'
    ? '[{"paddr":11,"size":6,"string":"answer"},{"paddr":20,"size":1,"string":"I"}]' : settings;
  const found = string => [{ paddr: 10, size: 8, string }];
  const texts = rows => rows.map(row => row.string);
  assert.deepEqual(texts(namedStrings(run('4\nguess'), found('\x06answer'))), ['answer', 'I']);
  assert.deepEqual(texts(namedStrings(run('4\nguess'), found('\x06answex'), true)), ['\x06answex']);
  assert.deepEqual(texts(namedStrings(run('5\nguess'), found('\x06answer'))), ['answer']);
  assert.deepEqual(texts(namedStrings(run('4\nascii'), found('\x06answer'))), ['\x06answer']);
  assert.deepEqual(texts(namedStrings(run('4\nguess', 'x86'), found('\x06answer'))), ['\x06answer']);
});
