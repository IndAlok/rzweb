// how an app that cannot send a header gets to an account, and what happens to those who may not.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { newKey } from '../dist/host/accountKey.js';
import { readConfig } from '../dist/host/config.js';
import { startHost as startHere } from '../dist/host/host.js';
import { connect, modern, startHost } from './host.mjs';

const { RZWEB_WASM_DIR, RZWEB_TEST_ELF: sample } = process.env;
const skip = !RZWEB_WASM_DIR || !sample;
const redirect = 'https://app.example/callback';

const post = async (url, body, headers = {}) => {
  const form = body instanceof URLSearchParams;
  const response = await fetch(url, { method: 'POST', body: form ? body : JSON.stringify(body), headers: { ...!form && { 'content-type': 'application/json' }, ...headers }, redirect: 'manual' });
  const text = await response.text();
  return { status: response.status, headers: response.headers, ...text.startsWith('{') ? JSON.parse(text) : { text } };
};

// an app that signs in by hand, so that each step can go wrong.
async function app(host, { redirects = [redirect], name = 'Test app' } = {}) {
  const { client_id: id } = await post(host.address + '/oauth/register', { client_name: name, redirect_uris: redirects });
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const link = (change = {}) => {
    const fields = { response_type: 'code', client_id: id, redirect_uri: redirects[0], code_challenge: challenge, code_challenge_method: 'S256', state: 'st', resource: host.address + '/mcp', scope: 'read', ...change };
    return host.address + '/oauth/authorize?' + new URLSearchParams(Object.entries(fields).filter(([, value]) => value !== undefined));
  };
  const allow = (key, answer = {}, change) => post(link(change), { key, ...answer });
  const codeOf = ({ location }) => new URL(location).searchParams.get('code');
  const token = (fields, change = {}) => post(host.address + '/oauth/token', new URLSearchParams(Object.entries({ client_id: id, ...fields, ...change }).filter(([, value]) => value !== undefined)));
  const redeem = (code, change) => token({ grant_type: 'authorization_code', code, redirect_uri: redirects[0], code_verifier: verifier, resource: host.address + '/mcp' }, change);
  const refresh = (refresh_token, change) => token({ grant_type: 'refresh_token', refresh_token }, change);
  const signIn = async (key, answer) => redeem(codeOf(await allow(key, answer)));
  return { id, link, allow, codeOf, redeem, refresh, signIn };
}

const status = async (host, token) => (await modern(host, token)('tools/list')).status;

test('an sdk client signs in by itself', { skip }, async t => {
  const host = await startHost(t);
  const kept = {};
  const provider = {
    redirectUrl: 'http://localhost:7777/callback',
    clientMetadata: { client_name: 'Sdk client', redirect_uris: ['http://localhost:7777/callback'], token_endpoint_auth_method: 'none' },
    state: () => 'state 1',
    clientInformation: () => kept.client, saveClientInformation: value => { kept.client = value; },
    tokens: () => kept.tokens, saveTokens: value => { kept.tokens = value; },
    codeVerifier: () => kept.verifier, saveCodeVerifier: value => { kept.verifier = value; },
    redirectToAuthorization: url => { kept.url = url; },
  };
  const transport = () => new StreamableHTTPClientTransport(new URL(host.address + '/mcp'), { authProvider: provider });
  const first = transport();
  await assert.rejects(new Client({ name: 'sdk', version: '1' }).connect(first), UnauthorizedError);
  assert.equal(kept.url.origin + kept.url.pathname, host.address + '/oauth/authorize');
  assert.equal(kept.url.searchParams.get('resource'), host.address + '/mcp');
  assert.equal(kept.url.searchParams.get('scope'), 'read');

  // the part of the visitor's browser.
  const page = await fetch(kept.url, { headers: { accept: 'text/html' } });
  assert.equal(page.status, 200);
  const text = await page.text();
  assert.match(text, /Sdk client/);
  assert.match(text, /localhost:7777/);
  assert.match(text, /<p id="local">/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/);
  const key = newKey();
  const { location } = await post(kept.url, { key });
  const back = new URL(location);
  assert.equal(back.origin + back.pathname, provider.redirectUrl);
  assert.equal(back.searchParams.get('state'), 'state 1');
  assert.equal(back.searchParams.get('iss'), host.address);

  await first.finishAuth(back.searchParams.get('code'));
  assert.equal(kept.tokens.token_type, 'Bearer');
  assert.equal(kept.tokens.scope, 'read');
  const client = new Client({ name: 'sdk', version: '1' });
  await client.connect(transport());
  t.after(() => client.close());
  const { send } = await connect(t, host, { key });
  await send('sample', await readFile(sample));
  const list = JSON.parse((await client.callTool({ name: 'file_list', arguments: {} })).content[0].text);
  assert.deepEqual(list.files.map(({ name }) => name), ['sample']);
  // an access token that ended is renewed without a visitor.
  kept.tokens.access_token = kept.tokens.access_token.slice(0, -4) + 'AAAA';
  const { refresh_token: before } = kept.tokens;
  assert.equal((await client.listTools()).tools.length > 10, true);
  assert.notEqual(kept.tokens.refresh_token, before);
});

test('the documents of the sign-in are where clients look for them', { skip }, async t => {
  const host = await startHost(t);
  const refused = await fetch(host.url + '/mcp', { method: 'POST', body: '{}' });
  assert.equal(refused.status, 401);
  const [, address] = /resource_metadata="([^"]+)"/.exec(refused.headers.get('www-authenticate'));
  assert.match(refused.headers.get('www-authenticate'), /scope="read"/);
  const get = async path => (await fetch(path.startsWith('http') ? path : host.address + path)).json();
  const resource = await get(address);
  assert.deepEqual(resource, await get('/.well-known/oauth-protected-resource'));
  assert.equal(resource.resource, host.address + '/mcp');
  assert.deepEqual(resource.authorization_servers, [host.address]);
  assert.ok(!resource.scopes_supported.includes('offline_access'));
  const server = await get('/.well-known/oauth-authorization-server');
  assert.equal(server.issuer, host.address);
  assert.deepEqual(server.code_challenge_methods_supported, ['S256']);
  assert.deepEqual(server.token_endpoint_auth_methods_supported, ['none']);
  assert.equal(server.authorization_response_iss_parameter_supported, true);
  assert.equal((await fetch(host.address + '/.well-known/openid-configuration')).status, 404);
  const wrong = await fetch(host.url + '/mcp', { method: 'POST', body: '{}', headers: { authorization: 'Bearer nothing' } });
  assert.equal(wrong.status, 401);
  assert.match(wrong.headers.get('www-authenticate'), /error="invalid_token"/);
});

test('only registered addresses of a website or of this computer get a code', { skip }, async t => {
  const host = await startHost(t);
  const register = redirects => post(host.address + '/oauth/register', { client_name: 'x', redirect_uris: redirects });
  for (const redirects of [undefined, [], 'https://a.example/', ['http://a.example/'], ['app://callback'], ['javascript:alert(1)'], ['https://a.example/#x'], ['https://user@a.example/'], ['https://a.example/', 'data:text/html,x']]) {
    const answer = await register(redirects);
    assert.deepEqual([answer.status, answer.error], [400, 'invalid_redirect_uri'], String(redirects));
  }
  assert.equal((await register(Array.from({ length: 20 }, (_, at) => 'https://a.example/' + 'x'.repeat(500) + at))).error, 'invalid_client_metadata');

  const { link, allow, id } = await app(host);
  const key = newKey();
  const page = async address => fetch(address, { redirect: 'manual', headers: { accept: 'text/html' } });
  for (const change of [{ redirect_uri: 'https://app.example/callback/' }, { redirect_uri: 'https://evil.example/callback' }, { redirect_uri: 'https://app.example/callback?x=1' },
    { client_id: 'nobody' }, { client_id: undefined }, { client_id: id.slice(0, -2) + 'AA' }, { client_id: Buffer.from('["x",["https://evil.example/"]]').toString('base64url') + '.x' }]) {
    const answer = await page(link(change));
    assert.deepEqual([answer.status, answer.headers.get('location')], [400, null], JSON.stringify(change));
    assert.match(await answer.text(), /cannot be connected/);
    const sent = await allow(key, {}, change);
    assert.equal(sent.status, 400);
    assert.equal(sent.location, undefined);
  }
  const twice = await page(link() + '&redirect_uri=https://evil.example/');
  assert.equal(twice.status, 400);

  // what the app did wrong is told to the app, but the browser does not go there by itself.
  for (const [change, error] of [[{ response_type: 'token' }, 'unsupported_response_type'], [{ code_challenge: undefined }, 'invalid_request'], [{ code_challenge_method: 'plain' }, 'invalid_request'],
    [{ code_challenge_method: undefined }, 'invalid_request'], [{ resource: 'https://other.example/mcp' }, 'invalid_target']]) {
    const answer = await page(link(change));
    assert.deepEqual([answer.status, answer.headers.get('location')], [400, null]);
    const [, way, site] = /<main>.*<a href="([^"]+)">Tell the app and go to ([^<]+)<\/a>/s.exec(await answer.text());
    assert.equal(site, 'app.example');
    const back = new URL(way.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code)));
    assert.deepEqual([back.origin + back.pathname, back.searchParams.get('error'), back.searchParams.get('state'), back.searchParams.get('iss')], [redirect, error, 'st', host.address], JSON.stringify(change));
    assert.match((await allow(key, {}, change)).location, new RegExp('error=' + error));
  }

  // a program on this computer may listen on another port each time, but not on another path.
  const local = await app(host, { redirects: ['http://127.0.0.1/callback'] });
  assert.match((await local.allow(key, {}, { redirect_uri: 'http://127.0.0.1:41234/callback' })).location, /^http:\/\/127\.0\.0\.1:41234\/callback\?code=/);
  assert.equal((await local.allow(key, {}, { redirect_uri: 'http://127.0.0.1:41234/other' })).status, 400);
  assert.equal((await local.allow(key, {}, { redirect_uri: 'http://localhost:41234/callback' })).status, 400);
});

test('a code works once, for its app, with its verifier', { skip }, async t => {
  const host = await startHost(t);
  const key = newKey();
  const one = await app(host);
  // what an app registers is its name here, so the same app gets the same one.
  assert.equal((await app(host)).id, one.id);
  const two = await app(host, { name: 'Another app' });
  const refused = { status: 400, error: 'invalid_grant' };
  const problem = ({ status, error }) => ({ status, error });
  const code = async () => one.codeOf(await one.allow(key));
  assert.deepEqual(problem(await one.redeem(await code(), { code_verifier: randomBytes(32).toString('base64url') })), refused);
  assert.deepEqual(problem(await one.redeem(await code(), { code_verifier: undefined })), refused);
  assert.deepEqual(problem(await one.redeem(await code(), { client_id: two.id })), refused);
  assert.deepEqual(problem(await one.redeem(await code(), { redirect_uri: 'https://app.example/other' })), refused);
  assert.deepEqual(problem(await one.redeem('nothing')), refused);
  assert.equal((await one.redeem(await code(), { resource: 'https://other.example/mcp' })).error, 'invalid_target');
  assert.equal((await one.redeem(await code(), { grant_type: 'password' })).error, 'unsupported_grant_type');
  assert.equal((await one.redeem(await code(), { client_id: undefined })).error, 'invalid_client');

  const used = await code();
  const tokens = await one.redeem(used);
  assert.equal(tokens.status, 200);
  assert.equal(tokens.headers.get('cache-control'), 'no-store');
  assert.equal(await status(host, tokens.access_token), 200);
  // whoever brings it again has a copy. what came of it ends.
  assert.deepEqual(problem(await one.redeem(used)), refused);
  assert.equal(await status(host, tokens.access_token), 401);
  // two at the same moment get one answer at most, and it opens nothing.
  const both = await code();
  const answers = await Promise.all([one.redeem(both), one.redeem(both)]);
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 400]);
  assert.equal(await status(host, answers.find(({ status }) => status === 200).access_token), 401);

  assert.match((await one.allow(key, { refuse: true })).location, /error=access_denied/);
  assert.equal((await one.allow('rzw_wrong')).status, 400);
  assert.equal((await one.allow(undefined)).status, 400);
});

test('tokens end, rotate and can be taken back', { skip }, async t => {
  const host = await startHost(t);
  const key = newKey();
  const { signIn, refresh, id } = await app(host);
  const { web } = await connect(t, host, { key });
  const first = await signIn(key);
  const second = await refresh(first.refresh_token);
  assert.equal(second.status, 200);
  assert.notEqual(second.refresh_token, first.refresh_token);
  // an answer that got lost is repeated for a moment.
  assert.equal((await refresh(first.refresh_token)).refresh_token, second.refresh_token);
  const third = await refresh(second.refresh_token);
  assert.equal(await status(host, third.access_token), 200);
  // the first one is two steps old now: somebody has a copy, so nobody keeps the access.
  assert.equal((await refresh(first.refresh_token)).status, 200, 'still within the minute');
  assert.equal((await refresh(third.refresh_token, { client_id: 'other' })).error, 'invalid_grant');
  assert.equal(await status(host, third.access_token), 200);

  await post(host.address + '/oauth/revoke', new URLSearchParams({ token: 'rza_' + 'A'.repeat(86) }));
  assert.equal(await status(host, third.access_token), 200);
  assert.equal((await post(host.address + '/oauth/revoke', new URLSearchParams({ token: third.refresh_token, client_id: id }))).status, 200);
  assert.equal(await status(host, third.access_token), 401);
  assert.equal((await refresh(third.refresh_token)).error, 'invalid_grant');

  // the owner sees the app and sends it away.
  const other = await signIn(key);
  const { apps: [row, ...rest] } = (await web('/account', { headers: { accept: 'application/json' } })).json();
  assert.equal(rest.length, 0);
  assert.deepEqual([row.name, row.site, row.write, row.commands], ['Test app', 'app.example', false, false]);
  assert.equal((await web('/account/apps/' + row.id, { method: 'DELETE' })).status, 200);
  assert.equal(await status(host, other.access_token), 401);
  // a token opens the tools, not the account and not the files over http.
  const last = await signIn(key);
  for (const [path, options] of [['/account', {}], ['/account', { method: 'DELETE' }], ['/files', {}], ['/account', { method: 'PATCH', body: '{"write":true,"commands":true}' }]]) {
    const answer = await fetch(host.url + path, { ...options, headers: { authorization: 'Bearer ' + last.access_token, 'content-type': 'application/json' } });
    assert.equal(answer.status, 403, path);
  }
  // it belongs to the server that gave it.
  assert.equal(await status(await startHost(t), last.access_token), 401);
});

test('an app may do what the visitor allowed, and no more', { skip }, async t => {
  const host = await startHost(t);
  const key = newKey();
  const { signIn } = await app(host);
  const { send, web, call } = await connect(t, host, { key });
  await send('sample', await readFile(sample));
  const { context_id } = await call('context_create', { path: 'sample' });
  const reader = await signIn(key);
  const writer = await signIn(key, { write: true });
  const all = await signIn(key, { write: true, commands: true });
  assert.deepEqual([reader.scope, writer.scope, all.scope], ['read', 'read write', 'read write commands']);
  const run = async (token, name, args) => {
    const { result } = await modern(host, token)('tools/call', { name, arguments: { context_id, ...args } });
    const { text } = result.content[0];
    return !result.isError ? 'ok' : text.startsWith('{') ? JSON.parse(text).code : text;
  };
  const comment = { address: '0x1000', text: 'seen' };
  assert.equal(await run(reader.access_token, 'set_comment', comment), 'not-permitted');
  assert.equal(await run(key, 'set_comment', comment), 'not-permitted');
  assert.equal(await run(writer.access_token, 'set_comment', comment), 'ok');
  assert.equal(await run(writer.access_token, 'command', { command: 'i' }), 'not-permitted');
  assert.equal(await run(all.access_token, 'command', { command: 'i' }), 'ok');
  // the owner changes it later, for one app and for the key.
  const { apps } = (await web('/account', { headers: { accept: 'application/json' } })).json();
  const app3 = apps.find(row => row.commands);
  const patch = (path, value) => web(path, { method: 'PATCH', body: JSON.stringify(value), headers: { 'content-type': 'application/json' } });
  assert.equal((await patch('/account/apps/' + app3.id, { write: false, commands: false })).status, 200);
  assert.equal(await run(all.access_token, 'command', { command: 'i' }), 'not-permitted');
  assert.equal(await run(writer.access_token, 'set_comment', comment), 'ok');
  assert.equal((await patch('/account', { write: true, commands: false })).status, 200);
  assert.equal(await run(key, 'set_comment', comment), 'ok');
  assert.equal(await run(key, 'command', { command: 'i' }), 'not-permitted');
  assert.equal((await patch('/account', { write: 'yes', commands: false })).status, 400);
  assert.equal((await patch('/account/apps/' + '0'.repeat(32), { write: true, commands: true })).status, 404);
});

test('an app that may only read deletes and replaces nothing', { skip }, async t => {
  const host = await startHost(t);
  const key = newKey();
  const { signIn } = await app(host);
  const { send, web, call } = await connect(t, host, { key });
  await send('sample', 'first');
  const [reader, writer] = [await signIn(key), await signIn(key, { write: true })];
  const run = async ({ access_token }, name, args) => {
    const { result } = await modern(host, access_token)('tools/call', { name, arguments: args });
    return { failed: Boolean(result.isError), ...JSON.parse(result.content[0].text) };
  };
  for (const [name, args] of [['file_delete', { name: 'sample' }], ['account_delete', { confirm: 'delete everything' }]]) {
    const { code, message } = await run(reader, name, args);
    assert.equal(code, 'not-permitted', name);
    assert.match(message, /turn on changes at .*\/account/);
  }
  const put = (link, body, headers) => fetch(link + '/sample', { method: 'PUT', body, headers });
  const { link } = await run(reader, 'file_upload_link', {});
  const refused = await put(link, 'second');
  assert.deepEqual([refused.status, (await refused.json()).code], [409, 'file-exists']);
  assert.equal((await web('/files/sample')).text, 'first');
  // the owner in a browser decides alone, and an app with the right may.
  const cookie = (await fetch(link, { method: 'POST', headers: { authorization: 'Bearer ' + key } })).headers.get('set-cookie').split(';')[0];
  assert.equal((await put(link, 'third', { cookie, origin: host.address })).status, 201);
  assert.equal((await put((await run(writer, 'file_upload_link', {})).link, 'fourth')).status, 201);
  assert.equal((await web('/files/sample')).text, 'fourth');
  assert.equal((await run(writer, 'file_delete', { name: 'sample' })).ok, true);
  assert.equal((await run(writer, 'account_delete', { confirm: 'delete everything' })).ok, true);
  assert.deepEqual((await call('file_list')).files, []);
});

test('an account keeps its newest codes only', { skip }, async t => {
  const host = await startHost(t);
  const { allow, codeOf, redeem } = await app(host);
  const key = newKey();
  const codes = [];
  for (let at = 0; at < 11; at++) codes.push(codeOf(await allow(key)));
  const other = codeOf(await allow(newKey()));
  assert.equal((await redeem(codes[0])).error, 'invalid_grant');
  for (const code of [codes[1], codes[10], other]) assert.equal((await redeem(code)).token_type, 'Bearer');
});

test('an app may bring its own description', { skip }, async t => {
  const host = await startHost(t, { client_documents: true });
  assert.equal((await (await fetch(host.address + '/.well-known/oauth-authorization-server')).json()).client_id_metadata_document_supported, true);
  const id = 'https://app.example/client.json';
  const document = { client_id: id, client_name: 'Described', redirect_uris: ['http://localhost/callback', redirect] };
  const { link, allow, codeOf, redeem } = await app(host);
  const change = { client_id: id, redirect_uri: 'http://localhost:4000/callback' };
  const page = await (await fetch(link(change), { headers: { accept: 'text/html' } })).text();
  assert.match(page, /"document":"https:\/\/app\.example\/client\.json"/);
  assert.match(page, /app\.example/);
  const shown = await post(link(change), { describe: true, document });
  assert.deepEqual([shown.name, shown.site, shown.local], ['Described', 'localhost:4000', true]);
  const key = newKey();
  for (const wrong of [undefined, 'text', { ...document, client_id: id + 'x' }, { ...document, redirect_uris: ['https://app.example/other'] }, { ...document, redirect_uris: undefined }]) {
    assert.equal((await allow(key, { document: wrong }, change)).status, 400, JSON.stringify(wrong));
  }
  for (const other of ['https://app.example/', 'https://app.example/a/../client.json', 'https://app.example/client.json#x', 'https://u:p@app.example/client.json', 'http://app.example/client.json']) {
    assert.equal((await allow(key, { document: { ...document, client_id: other } }, { ...change, client_id: other })).status, 400, other);
  }
  const code = codeOf(await allow(key, { document }, change));
  assert.equal((await redeem(code, { redirect_uri: change.redirect_uri })).error, 'invalid_grant');
  const again = codeOf(await allow(key, { document }, change));
  assert.equal((await redeem(again, { client_id: id, redirect_uri: change.redirect_uri })).status, 200);
});

test('time ends codes, tokens and sign-ins', { skip }, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'rzweb-host-'));
  await writeFile(join(folder, 'config.json'), JSON.stringify({ listen: 0, store: join(folder, 'store'), limits: { disk_reserve_mb: 0 } }));
  t.mock.method(console, 'log', () => {});
  const server = await startHere(readConfig(join(folder, 'config.json')));
  t.after(async () => {
    await server.close(0);
    await rm(folder, { recursive: true, force: true });
  });
  const host = { address: server.address, url: server.address };
  const real = Date.now;
  let ahead = 0;
  t.mock.method(Date, 'now', () => real() + ahead);
  const { allow, codeOf, redeem, signIn, refresh } = await app(host);
  const key = newKey();
  const code = codeOf(await allow(key));
  ahead += 121_000;
  assert.equal((await redeem(code)).error, 'invalid_grant');
  const tokens = await signIn(key);
  assert.equal(tokens.expires_in, 3600);
  ahead += 3_599_000;
  assert.equal(await status(host, tokens.access_token), 200);
  ahead += 2_000;
  assert.equal(await status(host, tokens.access_token), 401);
  const next = await refresh(tokens.refresh_token);
  assert.equal(await status(host, next.access_token), 200);
  // the old refresh token a minute later: a copy is around, so the whole sign-in ends.
  ahead += 61_000;
  assert.equal((await refresh(tokens.refresh_token)).error, 'invalid_grant');
  assert.equal(await status(host, next.access_token), 401);
  const last = await signIn(key);
  ahead += 14 * 24 * 3_600_000 + 1000;
  assert.equal((await refresh(last.refresh_token)).error, 'invalid_grant');
});
