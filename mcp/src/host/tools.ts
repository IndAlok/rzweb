import { AsyncLocalStorage } from 'node:async_hooks';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult, GetPromptResult, Prompt, Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { WasmEngine } from '../engine.js';
import { failure, errorResult, jsonResult } from '../reply.js';
import { createRzwebMcpServer, type Rights } from '../server.js';
import { DiskContextStore } from '../store.js';
import type { Accounts } from './accounts.js';
import type { CallOptions, Engines } from './engines.js';
import { linkMinutes, type Links } from './links.js';
import { AccountFiles, folderSize, mebibytes, type Space } from './space.js';
import { hostedWording } from './wording.js';

export interface Caller {
  id: string;
  space: Space;
  rights: Rights;
  // came with the key itself, not with the sign-in of an app.
  withKey: boolean;
  // the network that the call comes from.
  visitor: string;
}

export interface HostCallOptions extends CallOptions {
  // makes the folder of the account, if this visitor may.
  begin(): Promise<void>;
  // the client can show a link to its user, and what the user answered.
  opensLinks?: boolean;
  answers?: Record<string, { action?: string } | undefined>;
  state?: string;
}

// a tool that waits for the user gives a question instead of its result.
export interface Question {
  inputRequests: Record<string, { method: 'elicitation/create'; params: { mode: 'url'; url: string; message: string } }>;
  requestState: string;
}

export interface Host {
  address: string;
  accounts: Accounts;
  engines: Engines;
  links: Links;
}

interface Catalog {
  client: Client;
  tools: Tool[];
  prompts: Prompt[];
}

// what is left of the account and until when.
export async function accountState({ accounts }: Host, { id, space }: Pick<Caller, 'id' | 'space'>) {
  const exists = await accounts.exists(id);
  return {
    used: exists ? await folderSize(space.folder) : 0, limit: space.limit, file_limit: space.fileLimit,
    kept_until: exists ? new Date(accounts.goesAt(await accounts.lastUse(id))).toISOString() : undefined,
  };
}

export async function downloadLink({ address, links }: Host, caller: Pick<Caller, 'id' | 'space'>, name: string) {
  await new AccountFiles(caller.space).about(name);
  return `${address}/files/link/${links.create('download', caller, name).token}`;
}

export async function deleteAccount({ accounts, engines, links }: Pick<Host, 'accounts' | 'engines' | 'links'>, id: string) {
  links.forget(id);
  return engines.without(id, () => accounts.remove(id));
}

const replaces = ({ withKey, rights }: Caller) => withKey || rights.write;

// all tools for all accounts. those of the local server run in the engine process of the account, the others here.
export class HostTools {
  private readonly catalogs = new Map<string, Promise<Catalog>>();
  private readonly own = new Set<string>();
  private readonly calls = new AsyncLocalStorage<{ caller: Caller; options: HostCallOptions; question?: Question }>();

  constructor(private readonly host: Host) {}

  // the lists depend on the rights only.
  private catalog({ write, raw }: Rights) {
    const name = `${write} ${raw}`;
    const known = this.catalogs.get(name) ?? this.build({ write, raw });
    this.catalogs.set(name, known);
    return known;
  }

  private async build(rights: Rights): Promise<Catalog> {
    const unused = async (): Promise<never> => { throw new Error('Files are used in the process of their account.'); };
    const server = createRzwebMcpServer({
      store: new DiskContextStore(), engine: new WasmEngine(), rights, files: { open: unused, target: unused, save: unused },
      transport: 'hosted', wording: hostedWording(this.host.address, this.host.accounts.idleDays),
    });
    this.addTools(server);
    const client = new Client({ name: 'rzweb-host', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    return { client, tools: (await client.listTools()).tools, prompts: (await client.listPrompts()).prompts };
  }

  async tools(rights: Rights) {
    return (await this.catalog(rights)).tools;
  }

  async prompts(rights: Rights) {
    return (await this.catalog(rights)).prompts;
  }

  async prompt(rights: Rights, name: string, input: Record<string, string> | undefined): Promise<GetPromptResult> {
    return (await this.catalog(rights)).client.getPrompt({ name, arguments: input });
  }

  async call(caller: Caller, name: string, input: Record<string, unknown> | undefined, options: HostCallOptions): Promise<CallToolResult | Question> {
    const { client, tools } = await this.catalog(caller.rights);
    if (!tools.some(tool => tool.name === name) || this.own.has(name)) {
      const call = { caller, options, question: undefined as Question | undefined };
      const result = await this.calls.run(call, () => client.callTool({ name, arguments: input }, undefined, { signal: options.signal, timeout: 600_000 }));
      return call.question ?? result as CallToolResult;
    }
    try {
      await options.begin();
    } catch (error) {
      return failure(error);
    }
    return this.host.engines.call(caller, { name, arguments: input }, options);
  }

  private addTools(server: ReturnType<typeof createRzwebMcpServer>) {
    const { host, own, calls } = this;
    const add = <Shape extends z.ZodRawShape>(
      name: string, description: string, shape: Shape, hints: { readOnlyHint?: boolean; destructiveHint?: boolean },
      handler: (input: z.output<z.ZodObject<Shape>>, call: { caller: Caller; files: AccountFiles; options: HostCallOptions; ask(question: Question): CallToolResult }) => Promise<CallToolResult>,
    ) => {
      own.add(name);
      server.registerTool(name, {
        description, inputSchema: z.strictObject(shape), annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false, ...hints },
      }, (async (input: z.output<z.ZodObject<Shape>>) => {
        const call = calls.getStore()!;
        const { caller, options } = call;
        const ask = (question: Question) => {
          call.question = question;
          return jsonResult({});
        };
        return handler(input, { caller, options, ask, files: new AccountFiles(caller.space) }).catch(failure);
      }) as never);
    };
    const name = z.string().min(1).max(1000);
    const { grant } = hostedWording(host.address, host.accounts.idleDays);
    const refuse = () => errorResult('not-permitted', 'An app that may only read deletes nothing. ' + grant('write'));

    add('file_list', 'The files of this account that other tools take as path: sent with an upload link or written by an export. Also tells how much room is left and when everything is deleted.',
      {}, { readOnlyHint: true }, async (_, { caller, files }) => {
        const { files: rows, damaged } = await files.list();
        return jsonResult({ files: rows.map(({ changed, ...row }) => ({ ...row, changed: new Date(changed).toISOString() })), damaged: damaged || undefined, ...await accountState(host, caller) });
      });

    add('file_upload_link', `A link where the user can send one file to this account, for clients that cannot send files themselves. It works once and for ${linkMinutes} minutes. `
      + 'Show link to the user and wait until file_list has the file. curl does the same from a terminal.',
      { name: name.optional().describe('The name of the file here. Without it the file keeps its own.') }, {},
      async ({ name }, { caller, options, ask }) => {
        const { answers, state, opensLinks, signal } = options;
        const upload = state === undefined ? undefined : host.links.known(state, caller.id);
        if (state !== undefined && !upload) return errorResult('not-found', 'This upload link has ended. Ask for a new one.');
        if (upload) {
          if (answers?.upload?.action !== 'accept') return errorResult('cancelled', 'The user did not send a file.');
          await host.links.arrival(upload, 120, signal);
          return upload.received ? jsonResult(upload.received)
            : errorResult('not-found', 'No file has arrived yet. The link still works. file_list shows the file as soon as it is there.');
        }
        await options.begin();
        const { token } = host.links.create('upload', caller, name, replaces(caller));
        const link = `${host.address}/files/link/${token}`;
        const limit = mebibytes(caller.space.fileLimit);
        if (opensLinks) {
          return ask({
            inputRequests: { upload: { method: 'elicitation/create', params: { mode: 'url', url: link, message: `Choose a file of up to ${limit} for your RzWeb account.` } } },
            requestState: token,
          });
        }
        return jsonResult({ link, curl: `curl -T FILE ${link}/`, minutes: linkMinutes, file_limit: limit });
      });

    add('file_download_link', `A link where the user can get one file of this account, for example an export. It works for ${linkMinutes} minutes. Whoever has the link gets the file.`,
      { name }, { readOnlyHint: true }, async ({ name }, { caller, files }) => {
        const { size } = await files.about(name);
        return jsonResult({ link: await downloadLink(host, caller, name), name, size, minutes: linkMinutes });
      });

    add('file_delete', 'Delete one file of this account. Projects made from it keep their own copy.', { name }, { destructiveHint: true }, async ({ name }, { caller, files }) => {
      if (!replaces(caller)) return refuse();
      await files.remove(name);
      return jsonResult({ ok: true });
    });

    add('account_delete', 'Delete everything of this account from the server at once: files, projects, revisions and the sign-ins of all apps. Nothing can be brought back. Ask the user first.',
      { confirm: z.literal('delete everything') }, { destructiveHint: true }, async (_, { caller }) => {
        if (!replaces(caller)) return refuse();
        await deleteAccount(host, caller.id);
        return jsonResult({ ok: true, deleted: 'everything' });
      });
  }
}
