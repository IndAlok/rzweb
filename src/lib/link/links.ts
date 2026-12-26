import { create } from 'zustand';
import type { ToolAnswer } from '../../../mcp/src/reply';
import { linkedTool, linkVersion, type FromTab, type Invite, type LinkClient, type ToTab, type Wire } from '../../../mcp/src/tabLink';
import { useTabStore } from '@/stores/tabStore';
import { atOnce, type ListedTool } from '../rizin/toolHost';
import type { Tools } from '../assistant/talks';
import { cutText, visibleText } from '../visibleText';
import { openWire } from './wires';

export interface LinkCall {
  id: number;
  name: string;
  args: Record<string, unknown>;
  effect: ListedTool['effect'];
  // asks: the person has to allow it.
  state: 'asks' | 'running' | 'done' | 'failed' | 'refused' | 'stopped';
  time?: number;
  text?: string;
}

// what may run without a question. raw is any command of rizin.
export type Allowed = Record<'changes' | 'raw', boolean>;

export interface Link {
  state: 'opening' | 'open' | 'ended';
  client?: LinkClient;
  allowed: Allowed;
  // the last ones, oldest first.
  calls: LinkCall[];
  // why it ended.
  reason?: string;
}

export const IDLE = 60 * 60_000;
const KEPT = 200, SHOWN = 40_000, MOST = 64, LONGEST = 60, LONGEST_REASON = 300;

// by tab. an ended one stays until it is closed or a new one begins.
export const useLinks = create<Record<string, Link | undefined>>()(() => ({}));

interface Running {
  end(reason: string, told?: string): void;
  decide(id: number, yes: boolean): void;
}
const running = new Map<string, Running>();
const isOpen = ({ state }: LinkCall) => state === 'asks' || state === 'running';
// a call that waits for the person stays in the list, whatever comes after it.
function kept(calls: LinkCall[]) {
  let over = calls.length - KEPT;
  return over > 0 ? calls.filter(call => isOpen(call) || over-- <= 0) : calls;
}
const reasonOf = (error: unknown) => error instanceof Error ? error.message : String(error);
const refused = (code: string, message: string): ToolAnswer => ({ content: [{ type: 'text', text: JSON.stringify({ code, message }, null, 2) }], isError: true });

const change = (tab: string, next: (link: Link) => Partial<Link>) => useLinks.setState(all => {
  const link = all[tab];
  return link ? { [tab]: { ...link, ...next(link) } } : {};
});

// one link for each tab. resolves when the client has answered.
export async function startLink(tab: string, invite: Invite, program: Tools, signal: AbortSignal): Promise<void> {
  if (running.has(tab)) throw new Error('This tab is linked already. End that link first.');
  const tools = await program.listTools();
  signal.throwIfAborted();
  const hello: FromTab = { hello: { version: linkVersion, tools: tools.map(linkedTool) } };
  const wire = await openWire(invite, JSON.stringify(hello), signal);
  if (signal.aborted) {
    wire.close();
    throw signal.reason;
  }
  await serve(tab, wire, tools, program);
}

export function serve(tab: string, wire: Wire, tools: ListedTool[], program: Tools): Promise<void> {
  const effects = new Map(tools.map(({ name, effect }) => [name, effect]));
  const open = new Map<number, { stop: AbortController; decide?: (yes: boolean) => void }>();
  const say = (message: FromTab) => wire.send(JSON.stringify(message));
  let over = false, timer: ReturnType<typeof setTimeout> | undefined, last = Date.now(), newest = 0;
  useLinks.setState({ [tab]: { state: 'opening', allowed: { changes: false, raw: false }, calls: [] } });

  return new Promise((ready, fail) => {
    const update = (id: number, patch: Partial<LinkCall>) => change(tab, ({ calls }) => ({ calls: calls.map(call => call.id === id ? { ...call, ...patch } : call) }));
    const finish = (reason: string) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      running.delete(tab);
      for (const { stop, decide } of open.values()) { stop.abort(); decide?.(false); }
      const { state } = useLinks.getState()[tab]!;
      change(tab, ({ calls }) => ({ state: 'ended', reason, calls: calls.map(call => isOpen(call) ? { ...call, state: 'stopped' } : call) }));
      if (state === 'opening') fail(new Error(reason));
    };
    // a sleeping computer lets a timer run late, so the clock decides.
    const watch = () => {
      const left = last + IDLE - Date.now();
      if (left <= 0 && !open.size) return end('It ended by itself after an hour without a call.', 'The link ended after an hour without a call.');
      timer = setTimeout(watch, Math.max(left, 60_000));
    };
    const end = (reason: string, told = 'The person has ended the link.') => {
      if (over) return;
      say({ bye: told });
      wire.close();
      finish(reason);
    };

    const answer = async (id: number, name: string, args: Record<string, unknown>) => {
      last = Date.now();
      const stop = new AbortController(), effect = effects.get(name) ?? 'reads';
      const asks = effect !== 'reads' && !atOnce.includes(name) && !useLinks.getState()[tab]!.allowed[effect];
      const call: { stop: AbortController; decide?: (yes: boolean) => void } = { stop };
      open.set(id, call);
      change(tab, ({ calls }) => ({ calls: kept([...calls, { id, name, args, effect, state: asks ? 'asks' : 'running' }]) }));
      const reply = (state: LinkCall['state'], value: ToolAnswer, time?: number) => {
        update(id, { state, time, text: value.content.map(({ text }) => text).join('\n').slice(0, SHOWN) });
        if (!stop.signal.aborted) say({ id, answer: value });
      };
      try {
        if (asks) {
          say({ id, asks: true });
          const yes = await new Promise<boolean>(resolve => {
            call.decide = resolve;
            stop.signal.addEventListener('abort', () => resolve(false), { once: true });
          });
          call.decide = undefined;
          if (stop.signal.aborted) return update(id, { state: 'stopped' });
          if (!yes) return reply('refused', refused('not-permitted', 'The person at the tab has refused this. Ask before you try it again.'));
          update(id, { state: 'running' });
        }
        const began = performance.now();
        try {
          const value = await program.callTool(name, args, stop.signal);
          reply(stop.signal.aborted ? 'stopped' : value.isError ? 'failed' : 'done', value, performance.now() - began);
        } catch (error) {
          reply(stop.signal.aborted ? 'stopped' : 'failed', refused('failed', reasonOf(error)), performance.now() - began);
        }
      } finally {
        open.delete(id);
        last = Date.now();
      }
    };

    wire.onclose = finish;
    wire.onmessage = text => {
      if (over) return;
      const wrong = () => end('The AI client sent something that is no message.', 'The server sent something that is no message.');
      let message: ToTab;
      try {
        message = JSON.parse(text) as ToTab;
        if (!message || typeof message !== 'object') return wrong();
      } catch {
        return wrong();
      }
      if ('hello' in message) {
        if (message.hello?.version !== linkVersion) return end('The AI client has another version of RzWeb. Update the older one.', 'The page and this server have different versions. Update the older one.');
        const { name, version } = message.hello.client ?? {};
        change(tab, () => ({ state: 'open', client: { name: cutText(String(name ?? 'AI client'), LONGEST), version } }));
        ready();
      } else if ('call' in message) {
        const { name, args } = message.call ?? {};
        // a number that comes twice would let the answer to one question agree to another call.
        if (!Number.isSafeInteger(message.id) || message.id <= newest || typeof name !== 'string' || !args || typeof args !== 'object') return wrong();
        newest = message.id;
        if (open.size >= MOST) say({ id: message.id, answer: refused('busy', 'Too many calls at once. Wait for the earlier ones.') });
        else void answer(message.id, name, args);
      } else if ('cancel' in message) {
        open.get(message.cancel)?.stop.abort();
      } else {
        if (typeof message.bye !== 'string') return wrong();
        wire.close();
        finish(cutText(visibleText(message.bye), LONGEST_REASON));
      }
    };
    running.set(tab, { end, decide: (id, yes) => open.get(id)?.decide?.(yes) });
    watch();
  });
}

export const endLink = (tab: string) => running.get(tab)?.end('You have ended the link.');
export const decide = (tab: string, id: number, yes: boolean) => running.get(tab)?.decide(id, yes);
export const forget = (tab: string) => { if (!running.has(tab)) useLinks.setState({ [tab]: undefined }); };

// also lets in what is already waiting.
export function allow(tab: string, what: keyof Allowed, yes: boolean) {
  change(tab, ({ allowed }) => ({ allowed: { ...allowed, [what]: yes } }));
  if (yes) for (const { id, effect, state } of useLinks.getState()[tab]?.calls ?? []) if (state === 'asks' && effect === what) decide(tab, id, true);
}

// a closed file has no link.
useTabStore.subscribe(({ tabs }, before) => {
  if (tabs === before.tabs) return;
  for (const { id } of before.tabs) if (useLinks.getState()[id] && !tabs.some(tab => tab.id === id)) {
    running.get(id)?.end('The file was closed.', 'The file was closed in the tab.');
    useLinks.setState({ [id]: undefined });
  }
});
