import { expect, it, vi } from 'vitest';
import { ListReceiver, ListSender } from '../longLists';
import { RizinInstance } from '../RizinInstance';

const rows = (count: number, name = 'row') => Array.from({ length: count }, (_, i) => ({ name: name + i }));

// what the page has after a message went through the worker's port.
function wire() {
  const [sender, receiver] = [new ListSender(), new ListReceiver()];
  const sent: number[] = [];
  return { sent, pass: <T extends object>(whole: T) => {
    const { parts, message } = sender.cut(whole);
    sent.push(parts.length);
    // no long list goes a second time inside of its message.
    expect(JSON.stringify(message).length).toBeLessThan(2 ** 16);
    for (const part of parts) receiver.add(structuredClone(part));
    return receiver.join(structuredClone(message));
  } };
}

it('sends a long list in parts and puts it back where it was', () => {
  const { pass, sent } = wire();
  const answer = { id: 4, ok: true, result: { flags: rows(5000), spaces: rows(3), space: '*' }, state: { edits: [] } };
  const got = pass(answer);
  expect(got).toMatchObject(answer);
  expect(got.result.flags).toHaveLength(5000);
  // both sides of the references, and nothing is left for the next message.
  const both = { id: 5, result: { xrefs: { from: rows(2001, 'from'), to: rows(4001, 'to'), scope: 'function' } } };
  expect(pass(both).result).toEqual(both.result);
  expect(pass({ id: 6, result: { items: rows(2000) } }).result.items).toHaveLength(2000);
  expect(sent).toEqual([3, 5, 0]);
  expect(answer.result.flags).toHaveLength(5000);
});

it('does not send a list of the analysis again that has not changed', () => {
  const { pass, sent } = wire();
  const analysis = { functions: rows(3000, 'fcn.'), strings: rows(2500), imports: rows(2), exports: [], info: { bits: 64 } };
  const first = pass({ id: 1, result: { analysis, commandCatalog: {} } }).result.analysis;
  const renamed = { ...analysis, functions: [{ name: 'main' }, ...analysis.functions.slice(1)] };
  const next = pass({ event: 'analysisChanged', analysis: renamed }).analysis;
  expect(next).toEqual(renamed);
  expect([next.strings === first.strings, next.imports === first.imports, next.functions === first.functions]).toEqual([true, true, false]);
  const again = pass({ event: 'analysisChanged', analysis: { ...renamed, strings: [] } }).analysis;
  expect([again.strings.length, again.functions === next.functions]).toEqual([0, true]);
  expect(sent).toEqual([4, 2, 0]);
});

it('does not send the facts of the file again that have not changed', () => {
  const { pass, sent } = wire();
  const analysis = { functions: [], strings: [], info: { overview: { bits: 64 }, relocations: rows(2500), entries: rows(1) } };
  const first = pass({ event: 'analysisChanged', analysis }).analysis;
  const answered = pass({ id: 1, result: { analysis } }).result.analysis;
  expect(answered.info).toBe(first.info);
  const info = { ...analysis.info, entries: rows(2) };
  const next = pass({ event: 'analysisChanged', analysis: { ...analysis, info } }).analysis;
  expect(next.info).toEqual(info);
  expect([next.info.relocations === first.info.relocations, next.info.overview === first.info.overview]).toEqual([true, true]);
  expect(sent).toEqual([2, 0, 0]);
});

it('leaves bytes and other objects as they are', () => {
  const data = new Uint8Array(5000);
  const { parts, message } = new ListSender().cut({ id: 1, result: { data } });
  expect([parts, message.result.data]).toEqual([[], data]);
});

it('answers a request with its complete list', async () => {
  const worker = Object.assign(new EventTarget(), { postMessage: vi.fn(), terminate: () => {} });
  const instance = new RizinInstance(worker as unknown as Worker);
  const reading = instance.flags('*');
  const { parts, message } = new ListSender().cut({ id: 1, ok: true, state: {}, result: { space: '*', spaces: [], flags: rows(4500) } });
  for (const data of [...parts, message]) worker.dispatchEvent(new MessageEvent('message', { data }));
  const { flags } = await reading;
  expect([parts.length, flags.length, flags[4499].name]).toEqual([3, 4500, 'row4499']);
  instance.abandon();
});
