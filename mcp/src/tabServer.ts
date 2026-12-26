// the mcp server of an ai client whose tools run in a tab of the page.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { CallToolRequestSchema, CallToolResultSchema, ListToolsRequestSchema, ToolSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { errorResult, type ToolAnswer } from './reply.js';
import { linkedTool, linkVersion, type FromTab, type LinkedTool, type ToTab, type Wire } from './tabLink.js';
import { tabList } from './tabTable.js';
import { dataNote, version } from './tools.js';

// where tabs come in. each link lets one tab in, once.
export interface Door {
  link(): Promise<string>;
  close(): Promise<void>;
}

const about = 'RzWeb in a browser tab. These tools work on the program that a person has open in the page. '
  + 'Until a tab is linked, every tool answers with a link that this person has to open. Changes may wait until the person allows them. ' + dataNote.trim();
const beat = 5000;

// a page of another version may send anything after its version.
const fromTab = z.union([
  z.object({ hello: z.object({ version: z.literal(linkVersion), tools: z.array(ToolSchema) }) }),
  z.object({ hello: z.object({ version: z.number().refine(version => version !== linkVersion) }) }),
  z.object({ id: z.number(), answer: CallToolResultSchema }), z.object({ id: z.number(), asks: z.literal(true) }), z.object({ bye: z.string() }),
]);

function readMessage(text: string): FromTab | null {
  try {
    return fromTab.parse(JSON.parse(text)) as FromTab;
  } catch {
    return null;
  }
}

export async function serveTab(transport: Transport, open: (attach: (wire: Wire) => void) => Promise<Door>) {
  const offered = tabList().map(linkedTool);
  let tools: LinkedTool[] = offered;
  let tab: Wire | null = null;
  let last = 0;
  let ended = '';
  const waiting = new Map<number, { answer(value: ToolAnswer): void; asks(): void }>();
  const server = new Server({ name: 'rzweb', version }, { capabilities: { tools: { listChanged: true } }, instructions: about });
  const say = (message: ToTab) => tab?.send(JSON.stringify(message));

  const offer = (next: LinkedTool[]) => {
    const changed = JSON.stringify(next) !== JSON.stringify(tools);
    tools = next;
    if (changed) server.sendToolListChanged().catch(error => console.error(String(error)));
  };

  const leave = (wire: Wire, reason: string) => {
    if (tab !== wire) return;
    tab = null;
    ended = reason;
    console.error(reason);
    for (const { answer } of waiting.values()) answer(errorResult('unavailable', reason + ' Whether the call still changed something, the history in the page tells.'));
    waiting.clear();
  };

  const attach = (wire: Wire) => {
    tab = wire;
    ended = '';
    let greeted = false;
    const drop = (reason: string) => {
      say({ bye: reason });
      wire.close();
      leave(wire, reason);
    };
    wire.onclose = reason => leave(wire, reason);
    wire.onmessage = text => {
      const message = readMessage(text);
      if (!message) return drop('The tab sent something that is no message.');
      if ('hello' in message) {
        if (message.hello.version !== linkVersion) return drop('The page and this server have different versions. Update the older one.');
        greeted = true;
        const { name = 'AI client', title, version } = server.getClientVersion() ?? {};
        say({ hello: { version: linkVersion, client: { name: title ?? name, version } } });
        console.error('A tab is linked.');
        offer(message.hello.tools);
      } else if (!greeted) {
        drop('The tab did not introduce itself.');
      } else if ('bye' in message) {
        wire.close();
        leave(wire, message.bye);
      } else if ('answer' in message) {
        waiting.get(message.id)?.answer(message.answer);
      } else {
        waiting.get(message.id)?.asks();
      }
    };
  };

  const door = await open(attach);

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: tools as (LinkedTool & { inputSchema: { type: 'object' } })[] }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params: { name, arguments: args = {} } }, { signal, _meta, sendNotification }) => {
    if (!tab) {
      const link = await door.link();
      return errorResult('unavailable', [ended, `No tab is linked. Ask the person to open this link in a browser on ${link.includes('#link=near.') ? 'this computer' : 'the computer with the file'}, `
        + `or to paste it in RzWeb under Tools, Link an AI client: ${link}`].filter(Boolean).join(' '));
    }
    const id = ++last, token = _meta?.progressToken;
    let message = 'Runs in the tab', step = 0;
    const tell = () => {
      if (token !== undefined) sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: ++step, message } }).catch(error => console.error(String(error)));
    };
    const timer = setInterval(tell, beat);
    try {
      return await new Promise<ToolAnswer>(resolve => {
        waiting.set(id, { answer: resolve, asks: () => { message = 'Waits for the person at the tab to allow it'; tell(); } });
        signal.addEventListener('abort', () => { say({ cancel: id }); resolve(errorResult('cancelled', 'Stopped.')); }, { once: true });
        say({ id, call: { name, args } });
      });
    } finally {
      clearInterval(timer);
      waiting.delete(id);
    }
  });

  await server.connect(transport);
  console.error('Open this link in a browser to link a tab: ' + await door.link());
  return async (reason: string) => {
    say({ bye: reason });
    tab?.close();
    await door.close();
  };
}
