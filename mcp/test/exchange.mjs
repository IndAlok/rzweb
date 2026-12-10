// only the loopback test calls this, on its own throwaway sample.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { DiskContextStore } from '../dist/store.js';
import { WasmEngine } from '../dist/engine.js';
import { diskFiles } from '../dist/fileScope.js';
import { createRzwebMcpServer } from '../dist/server.js';
import { readProject } from '../dist/projectBundle.js';
import { FileBytes } from '../dist/fileBytes.js';
import { decodeExtras } from '../dist/projectExtras.js';
import { readRecord } from '../dist/analysisRecord.js';
import { parseNativeJson } from '../dist/nativeJson.js';
import { linkImports } from '../dist/records.js';
import { markGuesses } from '../dist/stringGuesses.js';

const [sample, input, output] = process.argv.slice(2);
const root = dirname(input);
const binary = new Uint8Array(await readFile(sample));
const engine = new WasmEngine();
const runtime = engine.profile();
const native = process.env.RZWEB_NATIVE;
const identity = execFileSync(native, ['-v'], { encoding: 'utf8' });
assert.ok(identity.includes('rizin ' + runtime.version + ' ') && identity.includes('commit: ' + runtime.source));
// native rizin loses signatures and variable kinds when it opens a project, so compare with a new analysis.
// it also shuffles the flags of one address, the project keeps the shown order.
const [analyzed, [{ flags }]] = execFileSync(native, ['-N', '-qq', '-e', 'scr.color=0', '-c', 'aaa;aflj;pdj 1 @ main', sample],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').map(parseNativeJson);
const withoutSignature = ({ signature, nargs, nlocals, regvars, ...fn }) => fn;
const driver = join(dirname(native), { full: '../full/bin/rzweb-native-session', jsdec: 'rzweb-native-jsdec' }[runtime.variant] ?? 'rzweb-native-session');
const server = createRzwebMcpServer({
  store: new DiskContextStore(join(root, 'contexts')), engine, rights: { write: true, raw: false }, files: diskFiles(),
});
const client = new Client({ name: 'offline-exchange', version: '1' });
const [first, second] = InMemoryTransport.createLinkedPair();
const request = async (name, args) => {
  const response = await client.callTool({ name, arguments: args });
  assert.ok(!response.isError, response.content[0].text);
  return JSON.parse(response.content[0].text);
};

async function checkedProject(path) {
  const project = await readProject(new Uint8Array(await readFile(path)));
  assert.deepEqual(project.binary, binary);
  assert.ok(project.metadata.workingHash && project.metadata.databaseHash);
  assert.equal(project.metadata.runtimeKey, runtimeKey);
  return project;
}

const companions = async project => ({ files: readRecord(project.rzdb).files, debug: (await decodeExtras(project, FileBytes.of(project.binary))).debug });
const manifest = JSON.parse(await readFile(join(process.env.RZWEB_WASM_DIR, 'manifest.json')));
const runtimeKey = ['rizin.js', 'rizin.wasm'].map(name => manifest.assets[name].sha256).join(':');
async function verify(project, expected) {
  const database = join(root, 'project.rzdb');
  await writeFile(database, project.rzdb);
  const commands = ['aflj', 'CClj', 'pdj 1 @ main', 'irj', 'iij', 'iEj', 'iSj', 'izzj'];
  const frames = execFileSync(driver, [runtime.version, sample, '--resume', database, ...commands],
    { timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
  let offset = 0;
  const reports = commands.map(command => {
    const end = frames.indexOf(10, offset);
    assert.ok(end > offset);
    const size = Number(frames.toString('ascii', offset, end));
    assert.ok(Number.isSafeInteger(size) && size > 0 && end + 1 + size <= frames.length);
    offset = end + 1 + size;
    const report = parseNativeJson(frames.toString('utf8', end + 1, offset));
    const own = engine.cmdj(command);
    if (command === 'aflj') assert.deepEqual(own, analyzed, 'functions of a native analysis');
    if (command === 'pdj 1 @ main') assert.deepEqual(own[0].flags, flags, 'flags in the order of a native analysis');
    const kept = { aflj: rows => rows.map(withoutSignature), 'pdj 1 @ main': rows => rows.map(row => ({ ...row, flags: row.flags.toSorted() })) }[command] ?? (rows => rows);
    assert.deepEqual(kept(own), kept(report), command);
    return report;
  });
  assert.equal(offset, frames.length);
  const exported = JSON.parse(await readFile(join(root, 'tables.json'), 'utf8'));
  reports[4] = linkImports(reports[4], reports[3]);
  reports[7] = markGuesses(reports[7]).filter(row => !row.guess);
  for (let i = 4; i < commands.length; i++) assert.deepEqual(exported[commands[i]], reports[i], 'UI ' + commands[i]);
  const main = reports[0].find(f => f.name === 'main' || f.name === 'dbg.main');
  assert.ok(main);
  // CClj shows non-ascii bytes as \xHH here, so CC. and pdj are checked too.
  const escaped = Array.from(Buffer.from(expected), byte =>
    byte < 128 ? String.fromCharCode(byte) : '\\x' + byte.toString(16).padStart(2, '0')).join('');
  assert.equal(reports[1].find(row => row.offset === main.offset)?.name, escaped);
  assert.equal(engine.cmd('CC. @ main'), expected + '\n');
  assert.equal(Buffer.from(reports[2][0].comment, 'base64').toString('utf8'), expected);
  return '0x' + BigInt(main.offset).toString(16);
}

try {
  const before = await checkedProject(input);
  await server.connect(first);
  await client.connect(second);
  const context = await request('context_import', { path: input });
  assert.deepEqual((await request('analysis_start', context)).phases, [], 'the analysis of the page is complete');
  const note = 'note π @ file; 🚲';
  const address = await verify(before, note);
  const { files, debug } = await companions(before);
  assert.deepEqual(files.map(file => file.role).sort(), ['debug', 'source']);
  const lines = await request('debug_companion_records', context);
  assert.equal(lines.total, debug.reports.ixj.length);
  assert.match(lines.items[0].file, /\/fixture\.c$/);
  const text = 'MCP · ' + note;
  const receipt = await request('set_comment', { ...context, address, text });
  assert.equal(receipt.previous, note);
  assert.equal(receipt.value, text);
  const { name, notes } = await request('context_get', context);
  assert.match(name, /[^\x00-\x7f]/);
  assert.equal(name, before.name);
  assert.equal(notes, 'about the whole file π\n' + note);
  await request('context_update', { ...context, notes: 'MCP · ' + notes });
  await request('context_close', context);
  await request('context_export_bundle', { ...context, path: output });
  const after = await checkedProject(output);
  assert.equal(after.name, name);
  assert.equal(after.metadata.achievedDepth, before.metadata.achievedDepth);
  assert.equal((await decodeExtras(after, FileBytes.of(after.binary))).notes, 'MCP · ' + notes);
  assert.deepEqual(await companions(after), { files, debug });
  assert.equal(await verify(after, text), address);
} finally {
  await client.close();
  await server.close();
  engine.close();
}
