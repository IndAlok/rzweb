import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { readerOf } from '../../../mcp/src/answerReader';

setFlagsFromString('--expose-gc');
const collect = runInNewContext('gc') as () => void;
const settled = () => new Promise(resolve => setTimeout(resolve));

it('holds an answer until its content was read or broke off', async () => {
  for (const ends of ['close', 'break'] as const) {
    let end = () => {};
    const closed = new Promise<undefined>((resolve, reject) => {
      end = ends === 'close' ? () => resolve(undefined) : () => reject(new Error('gone'));
    });
    const reader = { closed, read: () => new Promise(() => {}) };
    const answer = (() => {
      const response = { body: { getReader: () => reader } } as unknown as Response;
      expect(readerOf(response)).toBe(reader);
      return new WeakRef(response);
    })();
    await settled();
    collect();
    expect(answer.deref()).toBeDefined();
    await settled();
    end();
    await settled();
    collect();
    expect(answer.deref()).toBeUndefined();
  }
});
