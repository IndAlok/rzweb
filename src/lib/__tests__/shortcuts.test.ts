import { expect, it } from 'vitest';
import { composes, copiesOrPastes, historyKey, typesSymbol } from '../shortcuts';

const press = (key: string, tagName: string, mac = true) =>
  typesSymbol({ key, target: { tagName } as unknown as EventTarget }, mac);

it.each(['[', ']', '{', '}', '|', '@', '#'])('lets option and a digit type %s in a text field on a mac', key => {
  expect(press(key, 'INPUT')).toBe(true);
  expect(press(key, 'TEXTAREA')).toBe(true);
});

it('keeps the view shortcut for a digit, for symbols nobody types in a listing and outside text fields', () => {
  for (const key of ['5', '¡', '™', '•', 'Dead']) expect(press(key, 'TEXTAREA')).toBe(false);
  expect(press('[', 'BUTTON')).toBe(false);
  expect(typesSymbol({ key: '[', target: null }, true)).toBe(false);
});

it('keeps the shortcut elsewhere, where alt types nothing and the plain digit row can hold symbols', () => {
  expect(press('(', 'TEXTAREA', false)).toBe(false);
});

it('moves through the history with alt and an arrow, but not while text is typed or a dialog is open', () => {
  const pressed = (target: object | null, mac: boolean) => historyKey({ target: target as EventTarget | null }, mac);
  const inside = (selector: string) => ({ tagName: 'BUTTON', closest: (wanted: string) => wanted.includes(selector) || null });
  for (const mac of [true, false]) {
    expect(pressed(inside('nothing'), mac)).toBe('go');
    expect(pressed(null, mac)).toBe('go');
    expect(pressed(inside('[role=dialog]'), mac)).toBe('stay');
    for (const typing of [{ tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'DIV', isContentEditable: true }]) {
      expect(pressed(typing, mac)).toBe(mac ? null : 'stay');
    }
  }
});

it('leaves copy and paste in the terminal to the browser, and ctrl+c on a mac to the command', () => {
  const held = { ctrlKey: true, altKey: false, metaKey: false, shiftKey: false };
  const [c, v] = [{ ...held, keyCode: 67 }, { ...held, keyCode: 86 }];
  expect([copiesOrPastes(c, true, false), copiesOrPastes(c, false, false), copiesOrPastes(v, false, false)]).toEqual([true, false, true]);
  expect(copiesOrPastes({ ...v, altKey: true }, true, false)).toBe(false);
  expect([copiesOrPastes(c, true, true), copiesOrPastes(v, true, true)]).toEqual([false, false]);
});

it('leaves the key that ends a composition alone, which safari sends after it', () => {
  expect([[true, 13], [true, 229], [false, 229], [false, 13]].map(([isComposing, keyCode]) => composes({ isComposing, keyCode } as KeyboardEvent)))
    .toEqual([true, true, true, false]);
});
