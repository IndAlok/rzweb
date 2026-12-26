import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import type { Config } from './config.js';
import { mebibytes } from './space.js';
import { Refused, send } from './web.js';

// markup that is safe as it is. everything else is text.
class Html {
  constructor(readonly text: string) {}
}

type Part = string | number | false | undefined | Html | Html[];

const escaped = (text: string) => text.replace(/[&<>"']/g, letter => `&#${letter.charCodeAt(0)};`);

function show(part: Part): string {
  if (part === false || part === undefined) return '';
  if (Array.isArray(part)) return part.map(show).join('');
  return part instanceof Html ? part.text : escaped(String(part));
}

const html = (strings: TemplateStringsArray, ...parts: Part[]) => new Html(strings.reduce((text, next, at) => text + show(parts[at - 1]) + next));

const style = `
:root{--sheet:#fcfdfb;--chrome:#eceeea;--rule:#d6dad1;--edge:#81887b;--ink:#191b18;--ink-2:#474c44;--ink-3:#5a6055;--danger:#b32513;
--face:system-ui,-apple-system,'Segoe UI',Roboto,'Noto Sans',sans-serif;--code:ui-monospace,'Cascadia Mono',Menlo,Consolas,'DejaVu Sans Mono',monospace;color-scheme:light dark}
@media(prefers-color-scheme:dark){:root{--sheet:#141613;--chrome:#1c1e1b;--rule:#2d312b;--edge:#777e72;--ink:#e6e8e3;--ink-2:#aab0a5;--ink-3:#8f968a;--danger:#ff8472}}
*{box-sizing:border-box}
[hidden]{display:none!important}
html{background:var(--sheet);color:var(--ink);font:16px/1.5 var(--face);-webkit-text-size-adjust:100%;font-variant-ligatures:none}
body{margin:0;min-height:100vh;display:flex;flex-direction:column}
header,footer{background:var(--chrome);padding:0 max(16px,calc(50% - 340px));display:flex;flex-wrap:wrap;gap:4px 20px;align-items:center;min-height:44px;font-size:14px}
header{border-bottom:1px solid var(--rule)}
footer{border-top:1px solid var(--rule);margin-top:auto;padding-top:8px;padding-bottom:8px;color:var(--ink-2)}
header a{display:flex;align-items:center;gap:8px;font-weight:600;text-decoration:none}
header svg{width:18px;height:18px;fill:currentColor}
header span{color:var(--ink-3);overflow-wrap:anywhere}
main{width:100%;max-width:712px;margin:0 auto;padding:32px 16px 48px}
h1{font-size:24px;line-height:1.25;font-weight:600;margin:0 0 12px;overflow-wrap:break-word}
h2{font-size:17px;line-height:1.4;font-weight:600;margin:32px 0 6px}
p,ul,dl{margin:0 0 12px;max-width:64ch}
ul{padding-left:20px}
strong{font-weight:600;overflow-wrap:anywhere}
a{color:inherit;text-underline-offset:3px;overflow-wrap:anywhere}
code,pre,input[type=text],input[type=password]{font-family:var(--code);font-size:14px;overflow-wrap:anywhere}
pre{margin:0 0 12px;padding:10px 12px;border:1px solid var(--rule);background:var(--chrome);white-space:pre-wrap}
label{display:block}
.name{font-weight:600;margin-bottom:4px}
fieldset{border:0;margin:20px 0 0;padding:0;min-width:0}
legend{padding:0}
input[type=text],input[type=password]{width:100%;min-width:0;height:44px;padding:0 10px;border:1px solid var(--edge);border-radius:3px;background:var(--sheet);color:var(--ink);font-size:16px}
input[type=checkbox]{width:18px;height:18px;margin:3px 10px 0 0;flex:none;accent-color:var(--ink)}
.box{display:flex;align-items:flex-start;padding:6px 0;min-height:36px}
button,.choose{display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:0 16px;border:1px solid var(--edge);border-radius:3px;background:var(--sheet);color:var(--ink);font:inherit;cursor:pointer}
button.main{background:var(--ink);border-color:var(--ink);color:var(--sheet);font-weight:600}
button.danger{border-color:var(--danger);color:var(--danger)}
button[aria-disabled=true]{cursor:progress;opacity:.6}
@media(hover:hover){button:hover,.choose:hover{border-color:var(--ink)}}
:focus-visible,.choose:focus-within{outline:2px solid var(--ink);outline-offset:2px}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:12px 0}
.field{display:flex;gap:8px}
.field button{flex:none}
#made{border:1px solid var(--edge);border-radius:3px;padding:12px 14px;margin:12px 0}
#made p{margin:0}
#said{min-height:24px;margin:12px 0;overflow-wrap:anywhere}
#said.bad{color:var(--danger)}
.quiet{color:var(--ink-2)}
progress{width:100%;height:8px;accent-color:var(--ink)}
.drop{border:1px dashed var(--edge);border-radius:3px;padding:28px 16px;display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center}
.choose{position:relative;overflow:hidden}
.choose input{position:absolute;inset:0;opacity:0;font-size:100px;cursor:pointer}
table{width:100%;border-collapse:collapse;margin:0 0 12px}
th,td{padding:8px 12px 8px 0;border-bottom:1px solid var(--rule);text-align:left;font-weight:400;vertical-align:middle;white-space:nowrap}
tbody th{white-space:normal;overflow-wrap:anywhere}
thead th{color:var(--ink-3);font-size:14px}
.number{text-align:right;font-variant-numeric:tabular-nums}
.actions{padding-right:0;text-align:right}
.actions button{margin-left:6px;min-height:36px;padding:0 10px}
.list{list-style:none;padding:0;max-width:none}
.list li{border-top:1px solid var(--rule);padding:12px 0}
.list p{margin:0;max-width:none;color:var(--ink-2)}
.list strong{color:var(--ink)}
.boxes{display:flex;flex-wrap:wrap;gap:0 24px;margin:4px 0}
@media(max-width:560px){thead{display:none}tr{display:grid;grid-template-columns:1fr auto;border-bottom:1px solid var(--rule);padding:8px 0}th,td{border:0;padding:2px 0}td:nth-child(n+3){grid-column:1/-1}td.actions{text-align:left;white-space:normal}.actions button{margin:4px 6px 0 0;min-height:40px}.field{flex-wrap:wrap}}
@media(forced-colors:active){button.main{border-width:2px}}
`;
const styleHash = `'sha256-${createHash('sha256').update(style).digest('base64')}'`;

const mark = '<path d="M5 1h3v3h-3zM9 1h3v3h-3zM13 1h3v3h-3zM9 5h3v3h-3zM5 9h3v3h-3zM9 9h3v3h-3zM13 9h3v3h-3zM1 13h3v3h-3zM9 13h3v3h-3z"/>';
const icon = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 17 17"><style>path{fill:#191b18}@media(prefers-color-scheme:dark){path{fill:#e6e8e3}}</style>${mark}</svg>`);

// the scripts of the pages. their addresses keep the places that the modules have to each other.
const scripts = ['host/page/kit.js', 'host/page/signIn.js', 'host/page/upload.js', 'host/page/account.js', 'host/accountKey.js', 'sha256.js'];
const scriptPath = '/account/js/';

interface Page {
  title: string;
  body: Html;
  // the script of the page and what it has to know.
  script?: 'signIn' | 'upload' | 'account';
  facts?: object;
  // a foreign address that this page reads.
  reads?: string;
  status?: number;
  headers?: Record<string, string>;
}

const keyField = (go: string, more?: Html) => html`<form id="who" autocomplete="on">
<input type="text" name="username" value="RzWeb" autocomplete="username" hidden>
<label class="name" for="key">Key of your account</label>
<div class="field"><input id="key" name="key" type="password" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" aria-describedby="said">
<button type="button" id="show">Show</button></div>
<div class="row"><button type="button" id="make">Make a new key</button><span class="quiet">No key yet? A new one is a new account.</span></div>
<div id="made" hidden><p>Whoever has this key has the account. The server does not keep it, so nobody can give it back to you: lose it and the files are lost.</p>
<div class="row"><button type="button" id="copy">Copy</button><button type="button" id="keep">Save as a file</button></div>
<label class="box"><input type="checkbox" id="saved">I have saved the key</label></div>
${more}
<div class="row"><button class="main" id="go">${go}</button>${more && html`<button type="button" id="refuse">Cancel</button>`}</div>
</form>`;

const said = html`<p id="said" role="status" aria-live="polite"></p>`;

export interface SignInFacts {
  name?: string;
  site: string;
  local?: boolean;
  wants?: string[];
  document?: string;
}

export class Pages {
  constructor(private readonly address: () => string, private readonly config: Pick<Config, 'space' | 'idleDays' | 'emptyDays' | 'engines' | 'operator' | 'machine' | 'jobs'>) {}

  // true when the path was one of a script.
  script(res: ServerResponse, pathname: string) {
    const name = pathname.startsWith(scriptPath) ? pathname.slice(scriptPath.length) : '';
    if (!scripts.includes(name)) return false;
    send(res, 200, readFileSync(new URL('../' + name, import.meta.url), 'utf8'), 'text/javascript; charset=utf-8', { 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
    return true;
  }

  private send(res: ServerResponse, { title, body, script, facts, reads, status = 200, headers }: Page) {
    const policy = ["default-src 'none'", `style-src ${styleHash}`, 'img-src data:', "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
      ...script ? ["script-src 'self'", `connect-src 'self'${reads ? ' ' + reads : ''}`] : []].join('; ');
    const { text } = html`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="icon" href="${icon}">
<style>${new Html(style)}</style>
<header><a href="/"><svg viewBox="0 0 17 17" aria-hidden="true">${new Html(mark)}</svg>RzWeb</a><span>${new URL(this.address()).host}</span></header>
<main>${body}${script && html`<noscript><p>This page needs JavaScript. Your key is checked in the browser before it is sent.</p></noscript>`}</main>
<footer><a href="/account">Your account</a><a href="/privacy">Privacy</a><a href="https://github.com/IndAlok/rzweb">Source code</a></footer>
${facts && html`<script type="application/json" id="facts">${new Html(JSON.stringify(facts).replace(/</g, '\\u003c'))}</script>`}
${script && html`<script type="module" src="${scriptPath}host/page/${script}.js"></script>`}
</html>
`;
    send(res, status, text, 'text/html; charset=utf-8', {
      'content-security-policy': policy, 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', ...headers,
    });
  }

  // a browser gets a page where a program gets json.
  error(res: ServerResponse, { status, message, headers }: Pick<Refused, 'status' | 'message' | 'headers'>) {
    this.send(res, { title: 'RzWeb', status, headers, body: html`<h1>${status === 404 ? 'Nothing here' : 'This did not work'}</h1><p>${message}</p>` });
  }

  signIn(res: ServerResponse, { name, site, local = false, wants = [], document }: SignInFacts) {
    this.send(res, {
      title: 'Connect an app to RzWeb', script: 'signIn', facts: { document }, reads: document && new URL(document).origin,
      body: html`<h1>Connect an app</h1>
<p>The app calls itself <strong id="name">${name || (document ? 'unknown so far' : 'nothing')}</strong>. After this page your browser goes to <strong id="site">${site}</strong>.</p>
<p id="local"${local ? '' : html` hidden`}>That is a program on this computer. Go on only if you started the connection yourself just now.</p>
<p>It will read and analyze the files and projects of your account.</p>
${keyField('Connect', html`<fieldset><legend class="name">It may also</legend>
<label class="box"><input type="checkbox" id="write">Change projects: names, comments, types and bytes${wants.includes('write') && ' (the app asks for this)'}</label>
<label class="box"><input type="checkbox" id="commands">Run Rizin commands${wants.includes('commands') && ' (the app asks for this)'}</label></fieldset>`)}${said}`,
    });
  }

  noSignIn(res: ServerResponse, message: string, back?: string) {
    const way = back && html`<p><a href="${back}">Tell the app and go to ${new URL(back).host}</a></p>`;
    this.send(res, { title: 'Connect an app to RzWeb', status: 400, body: html`<h1>This app cannot be connected</h1><p>${message}</p>${way}` });
  }

  upload(res: ServerResponse, { known, name, until }: { known: boolean; name?: string; until: number }) {
    const { fileLimit } = this.config.space;
    this.send(res, {
      title: 'Send a file to RzWeb', script: 'upload', facts: { known, name, limit: fileLimit },
      body: html`<h1>Send a file to your account</h1>
<p>An app that is connected to your account asked for ${name ? html`a file. It is called <strong>${name}</strong> there.` : 'a file.'}
The file goes to ${new URL(this.address()).host}, encrypted with your key, and is deleted ${this.config.idleDays} days after the last use of the account.</p>
<p class="quiet">Up to ${mebibytes(fileLimit)}. The link works once, for the next ${Math.max(1, Math.round((until - Date.now()) / 60_000))} minutes.</p>
${keyField('Go on')}
<div id="send" hidden><div id="choose" class="drop"><span class="choose">Choose a file<input type="file" id="file" aria-label="Choose a file"></span><span class="quiet">or drop it here</span></div>
<div id="running" hidden><progress id="bar" max="1" value="0" aria-label="Sent"></progress><div class="row"><button type="button" id="stop">Stop</button><span id="sent" class="quiet number"></span></div></div></div>${said}`,
    });
  }

  account(res: ServerResponse) {
    this.send(res, {
      title: 'Your RzWeb account', script: 'account',
      body: html`<h1>Your account</h1>
${keyField('Open')}
<div id="all" hidden>
<p id="room" tabindex="-1"></p>
<h2>Files</h2>
<table id="file-table"><thead><tr><th scope="col">Name<th scope="col" class="number">Size<th scope="col">Changed<th scope="col"></thead><tbody id="files"></tbody></table>
<p id="no-files">No files.</p>
<p id="damaged" hidden>Some files are damaged and cannot be opened any more.</p>
<div class="row"><span class="choose">Send files<input type="file" id="file" multiple aria-label="Send files"></span></div>
<h2>What your key may do</h2>
<p>Counts for apps that send the key itself. Reading and analyzing are always on.</p>
<div id="own" class="boxes"></div>
<h2>Connected apps</h2>
<ul id="apps" class="list"></ul>
<p id="no-apps">No app is connected.</p>
<h2>Delete everything</h2>
<p>Files, projects and the connections of all apps, at once. Nobody can bring them back.</p>
<div class="row"><button type="button" class="danger" id="delete">Delete everything</button></div>
<div id="sure" class="row" role="group" aria-label="Delete everything?" hidden><span>Delete it all now?</span><button type="button" class="danger" id="delete-all">Yes, delete it</button><button type="button" id="keep-all">Keep it</button></div>
</div>${said}`,
    });
  }

  home(res: ServerResponse) {
    const { space, idleDays } = this.config;
    const address = this.address();
    this.send(res, {
      title: 'RzWeb online server',
      body: html`<h1>RzWeb online server</h1>
<p>Rizin analyzes programs here for apps that speak the Model Context Protocol. The programs are read, never run.</p>
<h2>Connect an app</h2>
<p>Give the app this address:</p>
<pre>${address}/mcp</pre>
<p>Most apps then open a page of this server where you enter your key or make one. An app that wants a header instead gets <code>Authorization: Bearer</code> and your key.
You make the key on the page of <a href="/account">your account</a>. It is the account: no name, no mail address.</p>
<h2>Send a file</h2>
<p>Ask the app for an upload link, use the page of your account, or a terminal:</p>
<pre>curl -T FILE -H "Authorization: Bearer YOUR_KEY" ${address}/files/</pre>
<h2>Limits</h2>
<p>${mebibytes(space.fileLimit)} for a file and ${mebibytes(space.limit)} for everything in an account. ${idleDays} days after the last use everything in it is deleted.</p>`,
    });
  }

  privacy(res: ServerResponse) {
    const { idleDays, emptyDays, operator, machine, engines: { idle }, jobs: { kept } } = this.config;
    this.send(res, {
      title: 'Privacy of the RzWeb online server',
      body: html`<h1>Privacy</h1>
<h2>What is stored</h2>
<p>The files that you or your apps send, the projects made from them, and what the tools export. The server encrypts all of it with a key that it works out from yours.
It writes down a hash of your key, never the key. Neither the operator nor a copy of the disk can open the files without it.</p>
<p>Readable without your key are the number and size of the files, when they changed, when the account was used last, and how many apps are connected.</p>
<p>While you work, the engine has your file in the memory of the machine, for up to ${Math.ceil(idle / 60)} minutes after the last call. Whoever controls the machine could read it there. For files that nobody else may see, use RzWeb in the browser: it sends nothing.</p>
<h2>Programs that the page sends to be analyzed</h2>
<p>RzWeb in the browser asks before it sends one. The server gets the program with its project, without your notes and without the name of the file, and encrypts it with a key that is only in its memory.
The program is deleted when the analysis ends, the result as soon as your browser has it. If the browser does not come back for it, that happens after ${Math.ceil(kept / 60)} minutes.</p>
<h2>Shared projects</h2>
<p>Your browser encrypts a project before it sends it, and the key is only in the link. The server cannot read it. It keeps the encrypted project until the link ends, or until you delete it in the browser that made it.</p>
<h2>How long</h2>
<p>${idleDays} days after the last use the server deletes the account with everything in it. ${emptyDays < idleDays && `An account that never stored a file goes after ${emptyDays} days. `}You can do that at once: with the button on the page of <a href="/account">your account</a>, or with the tool <code>account_delete</code>.</p>
${machine?.backup_days && html`<p>${machine.name ?? 'The company behind the machine'} copies the whole disk every night and keeps each copy for ${machine.backup_days} days. Deleted files are still in those copies, encrypted.</p>`}
<h2>What is not stored</h2>
<p>No names, no mail addresses. Your IP address stays in memory for about a day, to count new accounts, programs, links and wrong keys. The log has times and error codes, without addresses, file names or content.
There is one cookie: it tells the upload page that this browser belongs to your account, opens nothing, and ends after ${idleDays} days.</p>
<h2>Where it goes</h2>
<p>The server passes nothing on and opens no connections. What the tools answer goes to your app, and from there to the company that runs its model, if it has one.</p>
<h2>Who runs this server</h2>
<p>${operator ? html`${operator.name}. ${machine?.name && `The machine belongs to ${machine.name}.`}` : 'Whoever set it up has not entered a name yet.'}</p>
<h2>Report abuse</h2>
<p>${operator ? html`Write to ${contact(operator.contact)}.` : 'Ask the person who gave you this address.'} The operator cannot look into an account or a shared project, only delete it. For a shared project send its link without what comes after the last dot. That is the key.</p>`,
    });
  }
}

const contact = (text: string) => /^https:\/\//.test(text) ? html`<a href="${text}">${text}</a>` : text.includes('@') ? html`<a href="mailto:${text}">${text}</a>` : html`${text}`;
