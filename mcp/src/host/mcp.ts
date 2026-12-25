import {
  LATEST_PROTOCOL_VERSION, McpError, SUPPORTED_PROTOCOL_VERSIONS, type CallToolResult, type GetPromptResult, type Prompt, type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Rights } from '../server.js';
import type { HostCallOptions, Question } from './tools.js';

// two generations of the protocol share one address. today's one knows no sessions: every request says what it needs and is
// answered on its own connection. the older one begins with initialize.
const today = '2026-07-28';
const older = SUPPORTED_PROTOCOL_VERSIONS.filter(version => version >= '2025-03-26');
const versions = [today, ...older];
const field = (name: string) => 'io.modelcontextprotocol/' + name;

const serverInfo = { name: 'rzweb', title: 'RzWeb', version: '1.0.0' };
const capabilities = { tools: {}, prompts: {} };
// how long a client may keep a list. it depends on the rights of the caller, so nobody may share it.
const listed = { ttlMs: 300_000, cacheScope: 'private' };

type Id = string | number;
interface Message {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: Record<string, unknown> & { _meta?: Record<string, unknown> };
}

// who calls. a session belongs to its id.
interface McpCaller {
  id: string;
  rights: Rights;
}

export interface McpTools<Caller extends McpCaller> {
  tools(rights: Rights): Promise<Tool[]>;
  prompts(rights: Rights): Promise<Prompt[]>;
  prompt(rights: Rights, name: string, input?: Record<string, string>): Promise<GetPromptResult>;
  call(caller: Caller, name: string, input: Record<string, unknown> | undefined, options: HostCallOptions): Promise<CallToolResult | Question>;
}

class ProtocolError extends Error {
  constructor(readonly status: number, readonly code: number, message: string, readonly data?: unknown) {
    super(message);
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is Id => typeof value === 'string' || Number.isSafeInteger(value);

// an answer is one json object as long as it comes soon. later, or when there is progress to tell, it becomes a stream.
class Answer {
  private streaming = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly res: ServerResponse, private readonly streams: boolean) {
    if (streams) this.timer = setTimeout(() => this.stream(), 3000);
    res.once('close', () => clearTimeout(this.timer));
  }

  private stream() {
    if (this.streaming || this.res.destroyed) return;
    this.streaming = true;
    this.res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    this.res.write(':\n\n');
    clearTimeout(this.timer);
    this.timer = setInterval(() => this.res.write(':\n\n'), 15_000);
  }

  note(message: object) {
    if (!this.streams || this.res.destroyed) return;
    this.stream();
    this.event(message);
  }

  private event(message: object) {
    this.res.write('event: message\ndata: ' + JSON.stringify(message) + '\n\n');
  }

  end(status: number, message: object) {
    clearTimeout(this.timer);
    if (this.res.destroyed) return;
    if (!this.streaming) return sendJson(this.res, status, message);
    this.event(message);
    this.res.end();
  }
}

function sendJson(res: ServerResponse, status: number, body: object) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
}

const problem = (id: Id | undefined, code: number, message: string, data?: unknown) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message, data } });

export class McpEndpoint<Caller extends McpCaller> {
  // calls of older clients, so that a later message can cancel them.
  private readonly open = new Map<string, AbortController>();

  constructor(
    private readonly tools: McpTools<Caller>, private readonly instructions: () => string, private readonly mark: (use: string, text: string) => string,
  ) {}

  async handle(req: IncomingMessage, res: ServerResponse, caller: Caller, text: string, begin: HostCallOptions['begin']) {
    let message: Message;
    try {
      message = JSON.parse(text) as Message;
    } catch {
      return sendJson(res, 400, problem(undefined, -32700, 'The body is not JSON.'));
    }
    const id = isObject(message) && isId(message.id) ? message.id : undefined;
    try {
      if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string' || (message.id !== undefined && id === undefined)
        || (message.params !== undefined && !isObject(message.params)) || (message.params?._meta !== undefined && !isObject(message.params._meta))) {
        throw new ProtocolError(400, -32600, 'The body has to be one JSON-RPC request or notification.');
      }
      const version = req.headers['mcp-protocol-version'];
      const isToday = message.params?._meta?.[field('protocolVersion')] !== undefined
        || (typeof version === 'string' && !(SUPPORTED_PROTOCOL_VERSIONS as string[]).includes(version) && message.method !== 'initialize');
      if (isToday) await this.current(req, res, caller, message, id, begin);
      else await this.previous(req, res, caller, message, id, begin);
    } catch (error) {
      if (!(error instanceof ProtocolError)) throw error;
      sendJson(res, error.status, problem(id, error.code, error.message, error.data));
    }
  }

  private async current(req: IncomingMessage, res: ServerResponse, caller: Caller, { method, params }: Message, id: Id | undefined, begin: HostCallOptions['begin']) {
    if (id === undefined) return void res.writeHead(202).end();
    checkHeaders(req, method as string, params);
    const meta = params?._meta ?? {};
    const requested = meta[field('protocolVersion')];
    if (requested !== today) throw new ProtocolError(400, -32022, 'Unsupported protocol version', { supported: versions, requested });
    const abilities = meta[field('clientCapabilities')];
    if (!isObject(abilities)) throw new ProtocolError(400, -32602, `_meta has to name ${field('clientCapabilities')}.`);
    const { elicitation } = abilities;
    const stop = new AbortController();
    // closing the connection is how a client of today cancels.
    res.once('close', () => stop.abort());
    const answer = new Answer(res, accepts(req, 'text/event-stream'));
    const complete = (result: object) => ({
      resultType: 'complete', ...result, _meta: { ...(result as { _meta?: object })._meta, [field('serverInfo')]: serverInfo },
    });
    const { inputResponses, requestState } = params!;
    await this.reply(answer, id, async () => {
      if (method === 'server/discover') return complete({ supportedVersions: versions, capabilities, instructions: this.instructions(), ...listed });
      const result = await this.run(caller, method as string, params, {
        begin, signal: stop.signal, progress: progressTo(answer, meta.progressToken),
        opensLinks: isObject(elicitation) && isObject(elicitation.url),
        answers: isObject(inputResponses) ? inputResponses as HostCallOptions['answers'] : undefined, state: typeof requestState === 'string' ? requestState : undefined,
      });
      if ('inputRequests' in result) return { resultType: 'input_required', ...result };
      return complete((method as string).endsWith('/list') ? { ...result, ...listed } : result);
    });
  }

  private async previous(req: IncomingMessage, res: ServerResponse, caller: Caller, { method, params }: Message, id: Id | undefined, begin: HostCallOptions['begin']) {
    const session = req.headers['mcp-session-id'];
    if (method !== 'initialize' && session !== undefined && !this.ownSession(String(session), caller)) throw new ProtocolError(404, -32001, 'Session not found');
    const open = (request: unknown) => JSON.stringify([caller.id, session ?? '', request]);
    if (id === undefined) {
      if (method === 'notifications/cancelled') this.open.get(open(params?.requestId))?.abort();
      return void res.writeHead(202).end();
    }
    const answer = new Answer(res, accepts(req, 'text/event-stream'));
    if (method === 'initialize') {
      const requested = params?.protocolVersion;
      res.setHeader('mcp-session-id', this.newSession(caller));
      return answer.end(200, { jsonrpc: '2.0', id, result: {
        protocolVersion: older.includes(requested as string) ? requested : LATEST_PROTOCOL_VERSION, capabilities, serverInfo, instructions: this.instructions(),
      } });
    }
    // here a lost connection is no wish to stop. the call goes on, and what it changed is saved.
    const stop = new AbortController();
    const name = open(id);
    this.open.set(name, stop);
    try {
      await this.reply(answer, id, async () => method === 'ping' ? {}
        : this.run(caller, method as string, params, { begin, signal: stop.signal, progress: progressTo(answer, params?._meta?.progressToken) }), 200);
    } finally {
      if (this.open.get(name) === stop) this.open.delete(name);
    }
  }

  private async reply(answer: Answer, id: Id, task: () => Promise<object>, status?: number) {
    try {
      answer.end(200, { jsonrpc: '2.0', id, result: await task() });
    } catch (error) {
      if (error instanceof ProtocolError) answer.end(status ?? error.status, problem(id, error.code, error.message, error.data));
      else if (error instanceof McpError) answer.end(status ?? 400, problem(id, error.code, error.message, error.data));
      else {
        answer.end(status ?? 500, problem(id, -32603, 'The server failed to answer this request.'));
        throw error;
      }
    }
  }

  private async run(caller: Caller, method: string, params: Message['params'], options: HostCallOptions) {
    switch (method) {
      case 'tools/list': return { tools: await this.tools.tools(caller.rights) };
      case 'prompts/list': return { prompts: await this.tools.prompts(caller.rights) };
      case 'prompts/get': {
        const { name, input } = named(params);
        return this.tools.prompt(caller.rights, name, input as Record<string, string> | undefined);
      }
      case 'tools/call': {
        const { name, input } = named(params);
        return this.tools.call(caller, name, input, options) as Promise<CallToolResult & object>;
      }
      default: throw new ProtocolError(404, -32601, 'Method not found: ' + method);
    }
  }

  // a session holds nothing, so it survives a restart. it only tells apart the clients of one account.
  private newSession({ id }: Caller) {
    const name = randomBytes(12).toString('base64url');
    return name + '.' + this.mark('session', name + id);
  }

  private ownSession(session: string, { id }: Caller) {
    const [name, mark] = session.split('.');
    return mark === this.mark('session', name + id);
  }
}

function named(params: Message['params']) {
  const { name, arguments: input } = params ?? {};
  if (typeof name !== 'string') throw new ProtocolError(400, -32602, 'params.name is missing.');
  if (input !== undefined && !isObject(input)) throw new ProtocolError(400, -32602, 'params.arguments has to be an object.');
  return { name, input };
}

const accepts = (req: IncomingMessage, type: string) => {
  const accept = req.headers.accept ?? '*/*';
  return accept.includes(type) || accept.includes('*/*');
};

const progressTo = (answer: Answer, token: unknown): HostCallOptions['progress'] => ({ progress, total, message }) => {
  if (isId(token)) answer.note({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress, total, message } });
};

// others on the way decide by the headers, so they have to say the same as the body.
function checkHeaders(req: IncomingMessage, method: string, params: Message['params']) {
  const check = (header: string, value: unknown) => {
    const given = req.headers[header.toLowerCase()];
    const encoded = typeof given === 'string' ? /^=\?base64\?(.*)\?=$/.exec(given) : null;
    const said = header === 'Mcp-Name' && encoded ? Buffer.from(encoded[1], 'base64').toString() : given;
    if (said !== value) throw new ProtocolError(400, -32020, given === undefined ? `Header mismatch: ${header} is missing` : `Header mismatch: ${header} does not match the body`);
  };
  const version = params?._meta?.[field('protocolVersion')];
  if (typeof version !== 'string') throw new ProtocolError(400, -32602, `_meta has to name ${field('protocolVersion')}.`);
  check('MCP-Protocol-Version', version);
  check('Mcp-Method', method);
  if (['tools/call', 'prompts/get'].includes(method)) check('Mcp-Name', params?.name);
  if (method === 'resources/read') check('Mcp-Name', params?.uri);
}
