// each button, field and row menu of the views once, with what a person expects from it. a control without a line here fails, a line without its control too.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-buttons.mjs npm run test:offline
import {
  address, all, button, bytesAt, byteCommand, check, choice, choose, closeNotices, dismiss, expect, find, fixture, functions, line, listingName, notices, offers, page, pane, pause,
  readTerminal, recordType, run, runCommand, saved, screen, select, settled, stroke, submit, type, unlock, until, upload, view, views, workspace,
} from '/suite/page-kit.mjs';
import { answers, askable, at, beside, chosen, closed, dialog, download, each, entries, file, given, labelled, now, reason, same, shows, well, words } from '/suite/press-kit.mjs';

readTerminal();
const main = () => find('main');
const nameOf = node => (node.getAttribute('aria-label') || (/^(INPUT|SELECT|TEXTAREA)$/.test(node.tagName) ? node.labels?.[0]?.textContent : node.textContent) || node.title || '').trim();
const kindOf = name => name.replace(/0x[0-9a-f]+/g, '0x…').replace(/^More for row \d+$/, 'More for row …').replace(/^(\$|saved) .*/, '$1 …');
const controls = root => [...root.querySelectorAll('button, [role=button], select, input:not([type=file]), textarea, summary, a[href]')]
  .filter(node => node.getClientRects().length && !node.closest('[data-menu], .xterm'));
const flat = text => text.replace(/[\s,]/g, '');
const fits = (wanted, name) => wanted instanceof RegExp ? wanted.test(name) : wanted === name;
const rows = () => all('main tbody [aria-rowindex]');
const calm = async () => { await until(() => !all('main [aria-busy=true], main [role=progressbar]').length, 'the end of the reading'); await settled(now.engine); };
const isAt = async place => { await until(() => bytesAt() === place, place + ' in the hex view').catch(error => { throw Error(error.message + ', it is ' + bytesAt()); }); };

// an open menu: each item once. a line is [the item, what it does]. `off` is an item that says why it cannot be used, `group` a menu whose items all do the same.
const off = 'off';
const group = effect => ({ each: effect });
async function menu(open, there, lines) {
  const get = async name => {
    await there();
    const before = all('[data-menu]').length;
    await open();
    const shown = await until(() => all('[data-menu]').length > before && all('[data-menu]').at(-1), 'the menu');
    return name === undefined ? shown : until(() => entries(shown).find(item => words(item) === name), name + ' in the menu');
  };
  const names = entries(await get()).map(words);
  await closed();
  const unknown = names.filter(name => !lines.some(([wanted]) => fits(wanted, name)));
  expect(!unknown.length, 'nothing says what these items do: ' + unknown.join(', '));
  await each(lines, async ([wanted, effect]) => {
    const name = names.find(name => fits(wanted, name));
    expect(name, 'it is not there');
    if (effect === off) {
      expect(reason(await get(name)), 'it does not say why it cannot be used');
      await closed();
    } else if (effect.each) {
      const inside = async () => { (await get(name)).click(); return until(() => all('[data-menu]').length > 1 && entries(all('[data-menu]').at(-1)), 'its items'); };
      const count = (await inside()).length;
      await closed();
      await each([...Array(count).keys()], async i => {
        const item = (await inside())[i], text = words(item);
        expect(!item.getAttribute('aria-disabled'), text + ': ' + reason(item));
        given.copied = '';
        item.click();
        await effect.each(text, async () => { const again = (await inside())[i].getAttribute('aria-checked'); await closed(); return again === 'true'; });
        await settled(now.engine);
      }, i => 'item ' + (i + 1));
    } else {
      const item = await get(name);
      expect(!item.getAttribute('aria-disabled'), 'it cannot be used: ' + reason(item));
      given.copied = '';
      await effect(() => item.click(), name, async () => { const again = (await get(name)).getAttribute('aria-checked'); await closed(); return again === 'true'; });
    }
    await settled(now.engine);
  }, ([wanted]) => wanted);
}
const then = effect => async (take, ...rest) => { take(); await effect(...rest); };
const copies = then(async () => { await until(() => given.copied, 'copied text'); });
// bytes that are no text in an encoding are not copied, a notice says so.
const ranges = group(async name => {
  if (name === 'Save bytes') return expect((await download()).length, 'an empty file');
  await until(() => given.copied || notices().some(node => /These bytes are not .* text\. Copy them as hex/.test(node.textContent)), 'copied text');
  await closeNotices();
});
// what the controls do that many views have. a rule gets the control again each time, because a view is drawn anew.
const shared = [
  [name => /^Copy /.test(name), async get => {
    const node = await get();
    given.copied = '';
    node.click();
    await until(() => given.copied, 'a copied value');
    const around = node.closest('li, dl > div, tr, p')?.textContent ?? node.parentElement.textContent;
    expect(flat(around).includes(flat(given.copied)) || flat(node.parentElement.parentElement.textContent).includes(flat(given.copied)), `it copies ${given.copied} beside ${around}`);
  }],
  [(name, node) => node.dataset.sort !== undefined, async get => {
    const values = [];
    for (const order of ['ascending', 'descending', 'none']) {
      (await get()).click();
      await until(async () => (await get()).closest('th').getAttribute('aria-sort') === order, 'the order ' + order);
      const th = (await get()).closest('th'), column = [...th.parentElement.children].indexOf(th);
      values.push(rows().map(row => row.querySelectorAll('[data-column]')[column]?.textContent.trim()).filter(text => text && text !== '—'));
    }
    const [up, down] = values;
    expect(new Set(up).size < 2 || up[0] !== down[0], 'both orders begin with ' + up[0]);
  }],
  [(name, node) => node.dataset.more !== undefined, async get => {
    (await get()).click();
    await until(() => find('[data-menu]') && entries(find('[data-menu]')).length > 2, 'the menu of the row');
    await closed();
  }],
  [name => /0x[0-9a-f]+$/.test(name) && !/^(Open|More|\$)/.test(name), async (get, name) => {
    const node = await get(), place = /0x[0-9a-f]+$/.exec(nameOf(node))[0], { kind } = node.dataset;
    node.click();
    if (kind === 'file' || /offset /i.test(name)) {
      await shows('Hex')();
      await isAt(place);
    } else await at(place);
  }],
  [name => /^Export /.test(name), async get => {
    const count = async () => { (await get()).click(); return entries(await until(() => find('[data-menu]'), 'the menu')); };
    const { length } = await count();
    await closed();
    for (let i = 0; i < length; i++) {
      const item = (await count())[i], text = words(item);
      item.click();
      expect((await download()).length > 20, text + ': an empty file');
    }
  }],
  [name => name === 'What the filter finds', async get => {
    const field = () => find('main [aria-label^="Filter "]');
    const open = async () => { (await get()).click(); return entries(await until(() => find('[data-menu]'), 'the menu')); };
    const { length } = await open();
    await closed();
    for (let i = 0; i < length; i++) {
      (await open())[i].click();
      await until(() => field().value && document.activeElement === field(), 'the example in the field');
      await until(() => rows().length, 'rows with ' + field().value);
    }
    type(field(), '');
  }],
  [name => /^Filter /.test(name), async get => {
    const before = rows().length;
    type(await get(), 'zzqqxx');
    await until(() => !rows().length, 'no rows');
    type(await get(), '');
    await until(() => rows().length === before, 'all rows');
  }],
  [(name, node) => node.tagName === 'SELECT', async get => {
    const { value: first, options } = await get();
    for (const { value } of [...options].filter(option => !option.disabled)) {
      choose(await get(), value);
      await calm();
      expect((await get()).value === value, value + ' is not chosen');
      well();
    }
    choose(await get(), first);
    await calm();
  }],
  [(name, node) => node.hasAttribute('aria-pressed'), async get => {
    const pressed = async () => (await get()).getAttribute('aria-pressed'), before = await pressed();
    (await get()).click();
    await until(async () => await pressed() !== before, 'a change');
    (await get()).click();
    await until(async () => await pressed() === before, 'the state before');
  }],
];

// goes through one part of the page. `there` puts it on the screen, a line is [the control, what it does] and goes before what is shared.
async function press(there, root, lines) {
  await there();
  // some parts of a view come a moment later.
  const missing = () => lines.filter(([wanted]) => !controls(root()).some(node => fits(wanted, kindOf(nameOf(node))))).map(([wanted]) => wanted);
  await until(() => !missing().length, 'control', 10000).catch(() => expect(false, 'not there: ' + missing().join(', ')));
  const found = new Map(), unknown = [];
  for (const node of controls(root())) {
    const name = nameOf(node), kind = kindOf(name);
    if (found.has(kind)) { found.get(kind).names.add(name); continue; }
    const own = lines.find(([wanted]) => fits(wanted, kind));
    const rule = own?.[1] ?? shared.find(([is]) => is(name, node))?.[1];
    if (rule) found.set(kind, { rule, names: new Set([name]) });
    else unknown.push(name || node.outerHTML.slice(0, 200));
  }
  expect(!unknown.length, 'nothing says what these do: ' + unknown.join(', '));
  // two of a kind are enough.
  const pairs = [...found.values()].flatMap(({ rule, names }) => [...names].slice(0, 2).map(name => ({ rule, name })));
  await each(pairs, async ({ rule, name }) => {
    await there();
    await rule(() => until(() => controls(root()).find(node => (nameOf(node) === name || /^(\$|saved) /.test(name) && kindOf(nameOf(node)) === kindOf(name)) && !node.disabled), 'the control'), name);
    await settled(now.engine);
  }, ({ name }) => name);
}
const clicks = effect => async (get, ...rest) => { (await get()).click(); await effect(...rest); };
const partOf = () => async () => {};
const opens = lines => async get => { await menu(async () => { (await get()).click(); }, async () => {}, lines); };

let start;
const program = async () => {
  now.engine = await workspace('buttons', await fixture('debug-pie'));
  await pane('none');
  start = await select('main');
};
const viewOf = name => async () => {
  if (!find(`main[aria-label="${name}"]`)) await view(name);
  await until(() => find(`main[aria-label="${name}"]`), 'the view ' + name);
  await calm();
};
// a view that shows what belongs to the address.
const ofMain = name => async () => { if (address() !== start) await select('main'); await viewOf(name)(); };
const inView = (name, lines = []) => press(ofMain(name), main, lines);

// the menu of the first row, or of the first with this text.
const rowMenu = (name, lines, text = '') => menu(() => {
  const row = rows().find(row => row.textContent.includes(text));
  const { left, bottom } = row.getBoundingClientRect();
  row.cells[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: left + 8, clientY: bottom - 4 }));
}, ofMain(name), lines);
const ofRows = [
  ['Copy value', copies],
  ['Copy row', copies],
  ['Details', async take => {
    take();
    (await until(() => find('main [aria-label^="Details of "]'), 'the details')).querySelector('button[aria-label^="Close"]').click();
    await until(() => !find('main [aria-label^="Details of "]'), 'closed details');
  }],
];
const opened = [
  [/^Open 0x[0-9a-f]+$/, then(async name => at(name.slice(5)))],
  [/^Open 0x[0-9a-f]+ in second pane$/, then(async () => { await beside('disasm')(); await pane('none'); })],
];
const inHex = [/^Show 0x[0-9a-f]+ in hex$/, then(async name => { await shows('Hex')(); await isAt(/0x[0-9a-f]+/.exec(name)[0]); })];
const asks = then(async () => { await until(() => all('textarea').some(node => /0x[0-9a-f]+/.test(node.value)), 'a question about the address'); await pane('none'); });

// the first one, before a model is set up.
check('the assistant: each button', async () => {
  await program();
  await inView('Assistant', [['Set up a provider', clicks(async () => { await until(() => find('#assistant-provider'), 'the settings'); if (find('[role=dialog]')) await dismiss(); })]]);
  await askable();
  await inView('Assistant', [
    ['Conversations', async get => { (await get()).click(); await until(() => find('[data-menu]') && entries(find('[data-menu]')).length > 3, 'the menu'); await closed(); }],
    [/question/i, async get => { type(await get(), 'what is this'); await until(() => button('Ask', main()), 'a question that can be sent'); type(await get(), ''); }],
    ['Ask', async () => { expect(!button('Ask', main()), 'an empty question can be sent'); }],
  ]);
});

check('the listing: each button and each item of the menu of an instruction', async () => {
  await program();
  await askable();
  const place = address(), first = () => find('main [data-offset]')?.dataset.offset;
  const there = async () => {
    if (!find('main[aria-label=Disasm]') || address() !== place || find('main [data-head]').textContent.startsWith('Linear')) await select('main');
    await settled(now.engine);
  };
  await press(there, main, [
    ['Linear from selection', clicks(async () => { await until(() => find('main [data-head]').textContent.startsWith('Linear'), 'a page of instructions'); })],
    ['Next 64', clicks(async () => {
      await until(() => first() && BigInt(first()) > BigInt(place), 'later instructions');
      (await until(() => button('Previous 64', main()), 'the way back')).click();
      await until(() => first() && BigInt(first()) <= BigInt(place), 'the instructions before');
    })],
    ['Inspect selection', clicks(dialog('Analysis at'))],
    ['More for this instruction', async get => { (await get()).click(); await until(() => find('[data-menu]'), 'the menu'); await closed(); }],
    ['Search instructions', async get => {
      type(await get(), 'ret');
      (await until(() => main().querySelector('[aria-label="Next matching line"]:enabled'), 'a hit')).click();
      type(await get(), '');
      await until(() => !main().querySelector('[aria-label="Next matching line"]'), 'no search');
    }],
  ]);
  await menu(async () => { (await until(() => find('main [aria-label="More for this instruction"]'), 'the button of the row')).click(); }, there, [
    ['Copy address', then(async () => { await until(() => given.copied === place, 'the address, not ' + given.copied); })],
    ['Copy instruction', ranges],
    ['Inspector', async take => {
      take();
      await until(() => !find('aside[aria-label=Inspector]'), 'no inspector');
      await runCommand('Inspector');
      await until(() => find('aside[aria-label=Inspector]'), 'the inspector');
    }],
    ['Go to target', off],
    ['Open in second pane', off],
    ['References', then(shows('Xrefs'))],
    ['Comment', then(async () => { stroke(await until(() => labelled('Instruction comment'), 'the field'), 'Escape'); await until(() => !labelled('Instruction comment'), 'no field'); })],
    ['Rename', async take => {
      await answers('of_the_row', take);
      await until(() => functions().some(row => row.dataset.functionName.endsWith('of_the_row')), 'the new name');
      await settled(now.engine);
      await answers('main', () => runCommand('Rename'));
      await until(() => functions().some(row => row.dataset.functionName.endsWith('main')), 'the old name');
    }],
    ['Set type', then(dialog('Analysis at'))],
    ['Highlight', group(async (name, marked) => { expect(await marked(), name + ' has no mark'); })],
    ['Bookmark address', async take => {
      await answers('of the row', take);
      (await until(() => labelled('Remove bookmark'), 'the bookmark')).click();
      await until(() => labelled('Bookmark address'), 'no bookmark');
    }],
    ['Show in hex', then(shows('Hex'))],
    ['Decode overrides', then(dialog('Analysis at'))],
    ['Evaluate from here', then(dialog('Analysis at'))],
    ['Ask about this', asks],
  ]);
});

const scale = () => Number(all('main button').find(node => node.title === 'Actual size').textContent.slice(0, -2));
const ofGraphs = title => [
  ['Filter graph nodes', async get => {
    type(await get(), 'zzqqxx');
    await until(() => main().textContent.includes('Nothing matches this filter.'), 'an empty graph');
    type(await get(), '');
    await until(() => !main().textContent.includes('Nothing matches this filter.'), 'the graph');
  }],
  ['List and paths', async get => {
    (await get()).click();
    const list = await until(() => labelled('Graph connections'), 'the list');
    (await until(() => button('From here', list), 'the start of a path')).click();
    (await until(() => all('main article button').filter(node => node.textContent === 'To here')[1], 'the end of a path')).click();
    await until(() => /, (\d+ edges?|no directed path in this graph)/.test(main().textContent), 'the path');
    button('Clear path', main()).click();
    await until(() => !button('Clear path', main()), 'no path');
    button('Diagram', main()).click();
    await until(() => find('main [data-graph]')?.getClientRects().length, 'the diagram');
  }],
  ['Export', opens([['JSON', then(async () => { const text = new TextDecoder().decode(await download()); expect(JSON.parse(text).nodes.length, 'no nodes'); })], ['SVG', then(async () => { const text = new TextDecoder().decode(await download()); expect(text.includes('</svg>') && /<text/.test(text), 'no picture'); })]])],
  ['Fit', clicks(async () => { await pause(300); expect(scale() > 0, 'no scale'); })],
  ['Zoom out', async get => { const before = scale(); (await get()).click(); await until(() => scale() < before, 'a smaller graph'); }],
  [/^\d+ %$/, async () => { all('main button').find(node => node.title === 'Actual size').click(); await until(() => scale() === 100, 'the actual size'); }],
  ['Zoom in', async get => { const before = scale(); (await get()).click(); await until(() => scale() > before, 'a larger graph'); }],
];
const drawn = name => async () => { await ofMain(name)(); await until(() => button('Fit', main()) || labelled('Graph connections'), 'the graph'); };

check('the graph: each button', async () => {
  await program();
  await press(drawn('Graph'), main, [
    ...ofGraphs(),
    ['More for the graph', async get => {
      const marked = async () => { (await get()).click(); const item = entries(await until(() => find('[data-menu]'), 'the menu'))[0]; return { item, on: item.getAttribute('aria-checked') }; };
      const { item, on } = await marked();
      expect(words(item) === 'Block text', 'it begins with ' + words(item));
      item.click();
      await pause(100);
      const next = await marked();
      expect(next.on !== on, 'the mark stays');
      next.item.click();
    }],
  ]);
});

check('the call graph: each button', async () => {
  await program();
  const kind = async get => { (await get()).click(); await until(async () => (await get()).getAttribute('aria-pressed') === 'true', 'this kind'); await calm(); await until(() => button('Fit', main()), 'its graph'); };
  const back = async () => { await drawn('Call graph')(); if (button('Neighborhood', main()).getAttribute('aria-pressed') !== 'true') { button('Neighborhood', main()).click(); await calm(); await drawn('Call graph')(); } };
  await press(back, main, [
    ...ofGraphs(),
    ['Neighborhood', kind], ['Callers', kind], ['Callees', kind], ['Whole program', kind],
    ['Open', clicks(async () => { await until(() => !find('main[aria-label="Call graph"]') || address(), 'the function'); })],
    ['Center here', clicks(async () => { await calm(); await until(() => button('Fit', main()), 'the graph around it'); })],
  ]);
});

check('the pseudocode: each button and each item of its menu', async () => {
  await program();
  const name = listingName();
  await press(ofMain(name), main, [
    ['Search listing', async get => {
      type(await get(), 'main');
      const next = await until(() => main().querySelector('[aria-label="Next matching line"]:enabled'), 'a hit');
      next.click();
      main().querySelector('[aria-label="Previous matching line"]').click();
      type(await get(), '');
      await until(() => !main().querySelector('[aria-label="Next matching line"]:enabled'), 'no search');
    }],
    ['More for the listing', opens([
      ['Copy all', copies],
      ['Save text', then(file(undefined, 20))],
      ['Save JSON', then(async () => { expect(JSON.parse(new TextDecoder().decode(await download())).address, 'no address in it'); })],
      ['Retry', then(calm)],
    ])],
  ]);
});

const hexThere = async () => {
  await viewOf('Hex')();
  await until(() => find('main [aria-label="File bytes"] [role=gridcell]'), 'the bytes');
};
const search = async text => {
  type(labelled('Search bytes'), text);
  stroke(labelled('Search bytes'), 'Enter');
  await until(() => find('main [title="Next (Enter)"]:enabled'), 'hits of ' + text);
};
const flips = async (take, name, marked) => {
  take();
  const first = await marked();
  await moreForBytes(name);
  expect(await marked() !== first, 'the mark stays');
};
async function moreForBytes(name) {
  (await until(() => labelled('More for these bytes'), 'the menu')).click();
  entries(await until(() => find('[data-menu]'), 'the menu')).find(item => words(item) === name).click();
}
check('the hex view: each button and each item of its menu', async () => {
  await program();
  await press(hexThere, main, [
    ['Search bytes', async () => {
      await search('main');
      expect(/\d/.test(main().querySelector('[role=status]').textContent), 'no count');
      type(labelled('Search bytes'), '');
    }],
    ['Search (Enter)', async get => {
      type(labelled('Search bytes'), 'ELF');
      (await get()).click();
      await until(() => find('main [title="Next (Enter)"]:enabled'), 'a hit');
      await isAt('0x1');
    }],
    ['Next (Enter)', async get => {
      await search('main');
      const first = bytesAt();
      (await get()).click();
      await until(() => bytesAt() !== first, 'another hit');
      find('main [title="Previous (Shift+Enter)"]').click();
      await isAt(first);
    }],
    ['Previous (Shift+Enter)', partOf('Next (Enter)')],
    ['More for these bytes', async get => { (await get()).click(); await until(() => find('[data-menu]'), 'the menu'); await closed(); }],
  ]);
  const title = order => all('aside [title], [data-bytes] ~ button').find(node => node.textContent.trim() === order);
  await until(() => title('LE'), 'the order of the bytes');
  title('LE').click();
  (await until(() => title('BE'), 'the other order')).click();
  await until(() => title('LE'), 'the order before');
  await answers('0x1170', () => byteCommand('Go to offset'));
  const code = await until(() => all('button').find(node => /^Code at 0x/.test(node.textContent.trim())), 'the address of the byte');
  code.click();
  await shows('Disasm')();
  await at(/0x[0-9a-f]+/.exec(code.textContent)[0]);
  await hexThere();
  const size = (await fixture('debug-pie')).size + 'buttons'.length;
  const open = async () => { labelled('More for these bytes').click(); };
  const usual = async () => { if (labelled('Search bytes').value) type(labelled('Search bytes'), ''); await hexThere(); };
  await menu(open, usual, [
    ['Go to offset', async take => { await answers('0x10', take); await isAt('0x10'); }],
    ['Jump to end', then(() => isAt('0x' + (size - 1).toString(16)))],
    ['Jump to start', then(() => isAt('0x0'))],
    ['Copy or save range', ranges],
    ['Start selection', async take => { take(); await moreForBytes('Clear selection'); }],
    ['Checksums', then(dialog('Checksums', 'dd'))],
    ['Select all', then(async () => { await until(() => bytesAt() === `0x0 to 0x${(size - 1).toString(16)}, ${size.toLocaleString('en-US')} bytes`, 'the selection'); await moreForBytes('Jump to start'); })],
    ...['Edit byte', 'Edit text', 'Paste bytes', 'Fill range', 'Insert bytes', 'Remove byte', 'Undo', 'Redo', 'Resize'].map(name => [name, off]),
    ['Changes', async take => { take(); await until(() => labelled('File differences'), 'the changes'); await moreForBytes('Changes'); await until(() => !labelled('File differences'), 'no changes'); }],
    ['Search alignment', group(async (name, marked) => { expect(await marked(), name + ' has no mark'); })],
    ['Reverse', flips],
    ['Columns', group(async (name, marked) => { expect(await marked(), name + ' has no mark'); })],
    ['Text column', flips],
    ['Data inspector', flips],
  ]);
  // the same menu with editing unlocked. each change is taken back.
  await moreForBytes('Search alignment');
  await until(() => all('[data-menu]').length > 1, 'the widths');
  entries(all('[data-menu]').at(-1))[0].click();
  await unlock();
  const bytes = () => document.getElementById(labelled('File bytes').getAttribute('aria-activedescendant'))?.textContent;
  const undone = async first => { await settled(now.engine); await moreForBytes('Undo'); await until(() => bytes() === first, 'the bytes of the file'); };
  const start = async () => { await hexThere(); await moreForBytes('Jump to start'); await isAt('0x0'); };
  const editing = async (name, act) => {
    try {
      await start();
      await act();
      await undone('7f');
      well();
    } catch (error) { error.message = name + ': ' + error.message; throw error; }
  };
  await editing('Edit byte', async () => {
    await moreForBytes('Edit byte');
    type(await until(() => labelled('Edit byte'), 'the field'), '41');
    stroke(labelled('Edit byte'), 'Enter');
    await until(() => find('main [aria-label="File bytes"] [role=gridcell][id$="-0"]')?.textContent !== '7f' || bytes() !== '7f', 'the byte');
  });
  await moreForBytes('Redo');
  await settled(now.engine);
  await moreForBytes('Undo');
  await settled(now.engine);
  await editing('Paste bytes', async () => { await answers('42 43', () => moreForBytes('Paste bytes')); await settled(now.engine); });
  await editing('Remove byte', async () => { page.answer = true; await moreForBytes('Remove byte'); await until(() => bytes() === '45', 'the next byte'); });
  find('[title="Lock editing"]').click();
  await until(() => find('[title="Unlock editing"]'), 'closed editing');
});

const table = async (name, own, ofRow, text) => {
  await program();
  if (name === 'Strings') await askable();
  await inView(name, own);
  await rowMenu(name, [...ofRow, ...ofRows], text);
};
const number = async get => { type(await get(), '30'); await calm(); const few = rows().length; type(await get(), ''); await until(() => rows().length > few, 'all rows'); };

check('strings: each button and each item of the menu of a row', () => table('Strings', [
  ['Show guessed strings', async get => {
    (await get()).click();
    (await until(() => labelled('Hide guessed strings'), 'the way back')).click();
    await until(() => labelled('Show guessed strings'), 'hidden guesses');
  }],
  ['Min length', number],
  ['Shortest string to read', partOf('Read again')],
  ['Read strings as', partOf('Read again')],
  ['Read again', async get => {
    type(labelled('Shortest string to read'), '12');
    choose(labelled('Read strings as'), 'utf8');
    (await get()).click();
    await calm();
    const lengths = () => { const at = all('main thead th').findIndex(node => node.textContent.trim() === 'Length'); return rows().map(row => Number(row.querySelectorAll('[data-column]')[at].textContent)); };
    await until(() => lengths().length && lengths().every(length => length >= 12), 'long strings only');
    type(labelled('Shortest string to read'), '5');
    choose(labelled('Read strings as'), 'guess');
    (await get()).click();
    await calm();
  }],
], [
  ...opened,
  inHex,
  ['References', then(shows('Xrefs'))],
  ['Ask about this', asks],
]));
check('imports: each button and each item of the menu of a row', () => table('Imports', [], opened, 'printf'));
check('exports: each button and each item of the menu of a row', () => table('Exports', [], [...opened, inHex], 'main'));
check('sections: each button and each item of the menu of a row', () => table('Sections', [], [...opened, inHex], '.text'));

check('flags: each button and each item of the menu of a row', async () => {
  const filter = text => type(labelled('Filter Flags'), text);
  const has = name => rows().some(row => row.textContent.includes(name));
  await program();
  await inView('Flags', [
    ['Refresh flags', clicks(calm)],
    ['Flag or space name', partOf('Create')], ['Flag address', partOf('Create')], ['Size', partOf('Create')],
    ['Create', async get => {
      type(labelled('Flag or space name'), 'pressed_flag');
      type(labelled('Flag address'), '0x1170');
      (await get()).click();
      await calm();
      filter('pressed_flag');
      await until(() => has('pressed_flag'), 'the new flag');
      filter('');
    }],
  ]);
  await viewOf('Flags')();
  filter('pressed_flag');
  await until(() => has('pressed_flag'), 'the new flag');
  await rowMenu('Flags', [
    ...opened,
    [/^Rename flag /, then(async () => {
      const renamed = async (from, to) => {
        await until(() => labelled('Flag or space name').value === from, from + ' in the field');
        type(labelled('Flag or space name'), to);
        button('Rename', main()).click();
        await calm();
        await until(() => has(to) && (to.endsWith('2') || !has('pressed_flag_2')), to + ' in the list');
      };
      await renamed('pressed_flag', 'pressed_flag_2');
      await choice(() => find('main tbody [data-more]'), 'Rename flag pressed_flag_2');
      await renamed('pressed_flag_2', 'pressed_flag');
    })],
    [/^Edit flag /, then(async () => { (await until(() => button('Cancel', main()), 'the form')).click(); await until(() => !button('Cancel', main()), 'the usual form'); })],
    ...ofRows,
    [/^Remove flag /, async take => {
      page.answer = true;
      take();
      await calm();
      await until(() => !has('pressed_flag'), 'no flag');
    }],
  ], 'pressed_flag');
});

check('the explorer: each button, each table and each item of the menu of a row', async () => {
  const more = [
    ['Import C header', then(dialog('Import C declarations'))],
    ['Findings report', then(dialog('Findings report'))],
    ['Attach debug file', then(chosen('Debug file'))],
    ['Find debug file', then(dialog('Find debug file'))],
  ];
  await program();
  await viewOf('Explorer')();
  await recordType('tj');
  const files = () => find('main [aria-label="Files of this project"] [aria-expanded]');
  await press(async () => { await viewOf('Explorer')(); if (files().getAttribute('aria-expanded') === 'false') files().click(); }, main, [
    ['No files beside the program', clicks(async () => { await until(() => files().getAttribute('aria-expanded') === 'false' && !button('Add files', main()), 'closed files'); })],
    ['Add files', clicks(async () => { await until(() => given.picker, 'the question for files'); given.picker = null; })],
    ['Attach debug file', clicks(chosen('Debug file'))],
    ['Find debug file', clicks(dialog('Find debug file'))],
    ['Attach source folder', clicks(async () => { await until(() => given.picker?.webkitdirectory, 'the question for a folder'); given.picker = null; })],
    ['Refresh', clicks(calm)],
    ['More', opens(more)],
  ]);
  await rowMenu('Explorer', [['Type details', then(async () => { await until(() => find('[role=dialog]'), 'the type'); await settled(now.engine); await dismiss(); })], ...ofRows]);
  for (const kind of all('[data-table]').map(node => node.dataset.table)) {
    await recordType(kind);
    await calm();
    try { well(); } catch (error) { throw Error(kind + ': ' + error.message); }
  }
  await recordType('tj');
});

check('references: each button and each item of the menu of a row', () => table('Xrefs', [], [...opened.slice(1), [/^Open 0x[0-9a-f]+$/, opened[0][1]]]));

check('info: each button', async () => {
  await program();
  await inView('Info', [
    ['What they mean', clicks(async () => { (await until(() => button('Hide meanings', main()), 'the meanings')).click(); await until(() => button('What they mean', main()), 'no meanings'); })],
    [/^Open in Explorer, /, clicks(shows('Explorer'))],
  ]);
});

check('the terminal and the scripts: each button', async () => {
  await program();
  await inView('Terminal', [
    ['Find', async get => {
      await until(() => find('.xterm-helper-textarea'), 'the terminal');
      submit('echo pressed pressed');
      await until(() => /pressed pressed[^]*pressed pressed/.test(screen()), 'the answer');
      (await get()).click();
      type(await until(() => labelled('Find in terminal'), 'the field'), 'pressed');
      await until(() => /\/ \d/.test(main().querySelector('[role=search]').textContent), 'hits');
      const count = main().querySelector('[role=search] [role=status]').textContent;
      labelled('Next (Enter)').click();
      await until(() => main().querySelector('[role=search] [role=status]').textContent !== count, 'the next hit');
      labelled('Previous (Shift+Enter)').click();
      await until(() => main().querySelector('[role=search] [role=status]').textContent === count, 'the hit before');
      labelled('Close (Esc)').click();
      await until(() => !labelled('Find in terminal'), 'no field');
    }],
    ['Save transcript', clicks(async () => { expect(new TextDecoder().decode(await download('terminal.txt')).includes('pressed'), 'the answer is not in it'); })],
  ]);

  const loaded = name => until(() => labelled('Script name').value === name, name + ' in the editor');
  const load = async name => { button(name, main()).click(); await loaded(name); };
  await inView('Scripts', [
    ['Script name', async get => { type(await get(), 'typed.rz'); await until(async () => (await get()).value === 'typed.rz', 'the name'); type(await get(), ''); }],
    ['More for scripts', opens([
      ['Upload script', then(chosen(/\.rz/))],
      ['Download script', async take => { await load('overview.rz'); await closed(); (await until(() => find('main [title="More for scripts"]'), 'the menu')).click(); entries(await until(() => find('[data-menu]'), 'the menu'))[1].click(); expect((await download('overview.rz')).length > 5, 'an empty script'); }],
    ])],
    ['Save', async get => { await load('overview.rz'); (await get()).click(); await settled(now.engine); }],
    ['Run', async get => {
      await load('overview.rz');
      (await get()).click();
      (await until(() => button('Clear', main()), 'its output')).click();
      await until(() => !button('Clear', main()), 'no output');
    }],
    ['New script', clicks(() => loaded(''))],
    ['Find', async get => {
      (await get()).click();
      stroke(await until(() => find('.cm-search [name=search]'), 'the field'), 'Escape');
      await until(() => !find('.cm-search'), 'no field');
    }],
    [/^Delete /, async (get, name) => {
      const script = name.slice(7);
      (await get()).click();
      await until(() => !labelled(name), 'no ' + script);
    }],
    [/^[\w-]+\.(rz|js)$/, async (get, name) => { (await get()).click(); await loaded(name); }],
  ]);
});

check('what stands around the views: tabs, lists, inspector and status line', async () => {
  await program();
  const place = address();
  const there = async () => {
    if (upload()) await program();
    if (!find('main[aria-label=Disasm]') || address() !== place) await select('main');
    await settled(now.engine);
  };
  const around = () => {
    // everything but the view itself.
    const box = document.createElement('div');
    box.querySelectorAll = selector => all(selector).filter(node => !node.closest('main, [aria-label=Messages]'));
    return box;
  };
  const tab = async (get, name) => { const node = await get(); node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); node.click(); await shows(name)(); };
  const goes = async get => { (await get()).click(); await until(() => address(), 'an address'); };
  const popup = clicks(async () => { await until(() => find('[data-radix-popper-content-wrapper]'), 'what it opens'); stroke(document.activeElement, 'Escape'); await until(() => !find('[data-radix-popper-content-wrapper]'), 'it closed'); });
  const aMenu = async get => { (await get()).click(); await until(() => find('[data-menu]') && entries(find('[data-menu]')).length, 'the menu'); await closed(); };
  await press(there, around, [
    ['Back to home', async get => { (await get()).click(); await until(() => upload() && saved('buttons'), 'the start page'); }],
    ['buttons', async get => { expect((await get()).getAttribute('aria-pressed') === 'true', 'it is not the open one'); }],
    ['Close buttons', async get => { (await get()).click(); await until(() => upload() && saved('buttons'), 'the start page'); }],
    ['Open another binary', clicks(chosen('Add binary'))],
    ['Previous address', async get => { const entry = functions().find(row => row.dataset.functionName === 'entry0').dataset.functionAddress; await runCommand('Entry point'); await at(entry); (await get()).click(); await at(place); labelled('Next address').click(); await at(entry); }],
    ['Next address', partOf('Previous address')],
    ['Go to virtual address', async get => { const node = await get(); node.focus(); type(node, 'entry0'); await until(() => offers().length, 'places'); await dismiss(); }],
    ['Bookmark address', async get => { await answers('kept', async () => { (await get()).click(); await until(() => labelled('Remove bookmark'), 'the bookmark'); }); labelled('Remove bookmark').click(); await until(() => labelled('Bookmark address'), 'no bookmark'); }],
    ['Order', opens([
      ...['Address', 'Name', 'Largest first', 'Most callers first'].map(name => [name, then(async (_, marked) => { expect(await marked(), 'no mark'); })]),
      ['Jump to start', then(async () => {})], ['Jump to end', then(async () => {})],
    ])],
    ['Search functions', async get => { const { length } = functions(); type(await get(), 'main'); await until(() => functions().length < length, 'fewer functions'); type(await get(), ''); await until(() => functions().length === length, 'all functions'); }],
    [/^Open function /, async (get, name) => { (await get()).click(); await at(/0x[0-9a-f]+$/.exec(name)[0]); }],
    ['Bookmarks and notes', async get => { (await get()).click(); await until(() => labelled('Bookmarks and notes').textContent.includes('No address has a bookmark yet.'), 'the empty list'); (await get()).click(); }],
    ['Hide function list', async get => { (await get()).click(); (await until(() => labelled('Show function list'), 'the way back')).click(); await until(() => labelled('Hide function list'), 'the list'); }],
    ['Hide inspector', async get => { (await get()).click(); (await until(() => labelled('Show inspector'), 'the way back')).click(); await until(() => labelled('Hide inspector'), 'the inspector'); }],
    ['Show terminal drawer', async get => { (await get()).click(); (await until(() => labelled('Hide terminal drawer'), 'the way back')).click(); await until(() => labelled('Show terminal drawer'), 'no drawer'); }],
    ['Second pane', aMenu], ['More views', aMenu],
    // the menu, and the button of the inspector.
    ['Edit', async get => { await aMenu(get); button('Edit', find('aside[aria-label=Inspector]')).click(); await dialog('Analysis at')(); }],
    [/^(File|View|Go|Analysis|Tools|Help)$/, aMenu],
    ...(await views()).filter(name => all('[role=tablist][aria-label=Views] [role=tab]').some(node => node.textContent.trim() === name)).map(name => [name, tab]),
    ['Add', async get => {
      const comment = () => all('aside[aria-label=Inspector] section').find(node => node.querySelector('h2, h3')?.textContent === 'Comment');
      await answers('said in the inspector', async () => (await get()).click());
      await until(() => comment().textContent.includes('said in the inspector'), 'the comment');
      await answers('', async () => button('Edit', comment()).click());
      await until(() => button('Add', comment()), 'no comment');
    }],
    [/^(dbg|sym)\.\w+$/, goes], [/^0x…$/, goes], ['.text', goes],
    [/^\$ /, opens([['Copy command', then(async () => { await until(() => given.copied, 'the command'); })], ['Run in the terminal', then(async () => { await until(() => labelled('Hide terminal drawer') || find('main[aria-label=Terminal]'), 'the terminal'); await settled(now.engine); labelled('Hide terminal drawer')?.click(); })], ['Engine log', then(dialog('Engine log'))]])],
    ['read only', async get => { (await get()).click(); (await until(() => find('[title="Lock editing"]'), 'open editing')).click(); await until(() => find('[title="Unlock editing"]'), 'closed editing'); }],
    [/^saved /, popup], ['Ready', popup],
  ]);
});

await run('buttons');
