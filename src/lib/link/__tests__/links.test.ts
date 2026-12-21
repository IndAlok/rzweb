import { afterEach, expect, test, vi } from 'vitest';
import type { FromTab, ToTab, Wire } from '../../../../mcp/src/tabLink';
import type { ListedTool } from '../../rizin/toolHost';
import { allow, decide, endLink, IDLE, serve, useLinks } from '../links';

const tool = (name: string, effect: ListedTool['effect']): ListedTool => (
  { name, effect, description: '', inputSchema: {}, annotations: { readOnlyHint: effect === 'reads', destructiveHint: false, openWorldHint: false } });
const tools = [tool('list', 'reads'), tool('rename', 'changes'), tool('command', 'raw'), tool('analysis_cancel', 'changes')];

async function linked(callTool = vi.fn(async (name: string) => ({ content: [{ type: 'text' as const, text: name + ' ran' }] }))) {
  const heard: FromTab[] = [], tab = crypto.randomUUID();
  const wire: Wire = { send: text => { heard.push(JSON.parse(text)); }, close: vi.fn(), onmessage: () => {}, onclose: () => {} };
  const say = (message: ToTab) => wire.onmessage(JSON.stringify(message));
  const ready = serve(tab, wire, tools, { listTools: async () => tools, callTool });
  say({ hello: { version: 1, client: { name: 'Pretend' } } });
  await ready;
  const call = (id: number, name: string, args = {}) => say({ id, call: { name, args } });
  const link = () => useLinks.getState()[tab]!;
  return { tab, wire, heard, say, call, callTool, link, states: () => link().calls.map(({ state }) => state) };
}
afterEach(() => { vi.useRealTimers(); });

test('a reading call runs at once, a change waits for the person', async () => {
  const { tab, heard, call, callTool, link, states } = await linked();
  expect(link()).toMatchObject({ state: 'open', client: { name: 'Pretend' } });
  call(1, 'list', { limit: 1 });
  call(2, 'rename');
  call(3, 'analysis_cancel');
  await vi.waitFor(() => expect(states()).toEqual(['done', 'asks', 'done']));
  expect(callTool.mock.calls.map(([name]) => name)).toEqual(['list', 'analysis_cancel']);
  expect(heard).toContainEqual({ id: 2, asks: true });
  decide(tab, 2, true);
  await vi.waitFor(() => expect(heard).toContainEqual({ id: 2, answer: { content: [{ type: 'text', text: 'rename ran' }] } }));
  call(4, 'rename');
  await vi.waitFor(() => expect(states().at(-1)).toBe('asks'));
  decide(tab, 4, false);
  await vi.waitFor(() => expect(states().at(-1)).toBe('refused'));
  expect(JSON.stringify(heard.at(-1))).toContain('not-permitted');
  expect(callTool).toHaveBeenCalledTimes(3);
});

test('a question stays in the list, whatever is called after it', async () => {
  const { tab, call, states, heard } = await linked();
  call(1, 'rename');
  for (let id = 2; id < 250; id++) {
    call(id, 'list');
    if (id % 50 === 0) await vi.waitFor(() => expect(states()).not.toContain('running'));
  }
  expect(states()).toHaveLength(200);
  expect(states()[0]).toBe('asks');
  decide(tab, 1, true);
  await vi.waitFor(() => expect(heard).toContainEqual({ id: 1, answer: { content: [{ type: 'text', text: 'rename ran' }] } }));
});

test('changes that are allowed for the link do not allow commands', async () => {
  const { tab, call, states } = await linked();
  call(1, 'rename');
  call(2, 'command');
  await vi.waitFor(() => expect(states()).toEqual(['asks', 'asks']));
  allow(tab, 'changes', true);
  await vi.waitFor(() => expect(states()).toEqual(['done', 'asks']));
  call(3, 'rename');
  await vi.waitFor(() => expect(states()).toEqual(['done', 'asks', 'done']));
});

test('the end stops what runs and drops what waits', async () => {
  let signal!: AbortSignal;
  const { tab, wire, heard, call, link, states } = await linked(vi.fn((...[, , given]: unknown[]) => { signal = given as AbortSignal; return new Promise<never>(() => {}); }) as never);
  call(1, 'list');
  call(2, 'rename');
  await vi.waitFor(() => expect(states()).toEqual(['running', 'asks']));
  endLink(tab);
  expect(signal.aborted).toBe(true);
  expect(states()).toEqual(['stopped', 'stopped']);
  expect(link()).toMatchObject({ state: 'ended', reason: 'You have ended the link.' });
  expect(heard.at(-1)).toEqual({ bye: 'The person has ended the link.' });
  expect(wire.close).toHaveBeenCalled();
});

test('the client that leaves and one that cancels', async () => {
  const { say, call, link, states } = await linked();
  call(1, 'rename');
  await vi.waitFor(() => expect(states()).toEqual(['asks']));
  say({ cancel: 1 });
  await vi.waitFor(() => expect(states()).toEqual(['stopped']));
  say({ bye: 'The AI client was closed.' });
  expect(link()).toMatchObject({ state: 'ended', reason: 'The AI client was closed.' });
});

test('an hour without a call ends the link', async () => {
  vi.useFakeTimers();
  const { call, link } = await linked();
  await vi.advanceTimersByTimeAsync(IDLE - 60_000);
  call(1, 'list');
  await vi.advanceTimersByTimeAsync(IDLE - 60_000);
  expect(link().state).toBe('open');
  await vi.advanceTimersByTimeAsync(3 * 60_000);
  expect(link()).toMatchObject({ state: 'ended', reason: expect.stringContaining('after an hour') });
});

test('a client that sends one number twice, or no call at all, is let go', async () => {
  for (const second of [{ id: 1, call: { name: 'rename', args: { name: 'other' } } }, { id: 2, call: { name: 'rename', args: null } }, { id: 2, call: null }, null, {}, [], { bye: null }]) {
    const { tab, say, call, callTool, link, states } = await linked();
    call(1, 'rename', { name: 'shown' });
    await vi.waitFor(() => expect(states()).toEqual(['asks']));
    say(second as never);
    decide(tab, 1, true);
    await vi.waitFor(() => expect(link()).toMatchObject({ state: 'ended', reason: 'The AI client sent something that is no message.' }));
    expect(states()).toEqual(['stopped']);
    expect(callTool).not.toHaveBeenCalled();
  }
});

test('the name of a client leaves room for the question', async () => {
  const { say, link } = await linked();
  say({ hello: { version: 1, client: { name: 'n'.repeat(5000) } } });
  expect(link().client!.name).toHaveLength(60);
  say({ hello: { version: 1 } } as never);
  expect(link().client!.name).toBe('AI client');
});

test('the last word of a client is short and shows what is hidden in it', async () => {
  const { say, link } = await linked();
  say({ bye: 'done\u202e' + 'x'.repeat(5000) });
  expect(link().state).toBe('ended');
  expect(link().reason).toMatch(/^done\\u202ex+…$/);
  expect(link().reason).toHaveLength(300);
});

test('a greeting without a content ends the link', async () => {
  const { say, link } = await linked();
  say({ hello: null } as never);
  expect(link()).toMatchObject({ state: 'ended', reason: 'The AI client has another version of RzWeb. Update the older one.' });
});
