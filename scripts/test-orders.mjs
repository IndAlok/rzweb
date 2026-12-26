// two tabs in a random order of views, long commands, stops, edits, closing and opening again, against what must be left.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-orders.mjs npm run test:offline
import {
  active, analyzed, button, check, command, engines, expect, find, give, home, launch, log, named, pane, pause, question, ready, rename,
  run, saved, says, screen, readTerminal, settled, submit, tab, type, until, upload, view, views, workers,
} from '/suite/page-kit.mjs';

const { seeds = [1, 2], seconds = 60 } = globalThis.orders ?? {};
const asks = globalThis.crossOriginIsolated && !!globalThis.SharedArrayBuffer;
const send = Object.getPrototypeOf(Worker).prototype.postMessage;
readTerminal();
const terminal = () => find('.xterm-helper-textarea');

function numbers(seed) {
  let state = seed;
  const next = () => {
    state = state + 0x6d2b79f5 | 0;
    let mixed = Math.imul(state ^ state >>> 15, 1 | state);
    mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed;
    return ((mixed ^ mixed >>> 14) >>> 0) / 2 ** 32;
  };
  return { chance: part => next() < part, pick: list => list[Math.floor(next() * list.length)], below: limit => Math.floor(next() * limit) };
}

// an answer that the page takes no notice of.
let asked = 1e9;
const tell = (engine, text) => new Promise((resolve, reject) => {
  const id = ++asked;
  engine.addEventListener('message', function heard({ data }) {
    if (data.id !== id || 'rows' in data) return;
    engine.removeEventListener('message', heard);
    if (data.ok) resolve(JSON.stringify(data.result));
    else reject(Error(text + ': ' + data.error));
  });
  send.call(engine, { id, method: 'executeCommand', command: text });
});

for (const seed of seeds) check('nothing is lost in a random order of work in two tabs, seed ' + seed, async () => {
  const { chance, pick, below } = numbers(seed);
  const trail = [];
  const files = new Map();
  const names = ['a', 'b'].map(letter => `order-${seed}-${letter}`);
  let count = 0;
  // the home page does not show the tabs that stay open behind it.
  const isOpen = name => files.get(name)?.open;
  const current = () => names.find(active);

  // an edit without an answer may be there or not. an engine that was ended goes back to a state since the last save.
  const edited = (slot, value, sure) => {
    if (sure) slot.now.clear();
    slot.now.add(value);
    slot.since.add(value);
  };
  const lost = name => {
    for (const slot of Object.values(files.get(name).slots)) slot.now = new Set(slot.since);
  };

  // a tab starts its engine when it comes to the front, and all of them end behind the home page.
  async function joined(name) {
    if (engines.has(name) && !engines.get(name).ended) return;
    engines.set(name, await until(() => ready(name) && workers.find(worker => worker.file === name && !worker.ended), 'the engine of ' + name));
  }
  async function reopened(name, ended) {
    lost(name);
    await until(() => ended.ended, 'the end of the engine of ' + name);
    await joined(name);
  }
  // the tab in front ends what it does, with a new engine where nothing else helps.
  async function free(name) {
    for (const end = performance.now() + 120000; engines.get(name).sent.size;) {
      expect(performance.now() < end, `${name} never ends ${[...engines.get(name).sent.values()]}`);
      const engine = engines.get(name);
      const restart = question() && button('Stop and reopen', question());
      if (restart) {
        restart.click();
        await reopened(name, engine);
        continue;
      }
      (button('Stop') ?? button('Cancel') ?? button('Restart engine'))?.click();
      if (terminal()) terminal().dispatchEvent(new KeyboardEvent('keydown', { key: 'c', keyCode: 67, ctrlKey: true, bubbles: true, cancelable: true }));
      await pause(200);
    }
    await settled(engines.get(name));
  }
  async function front(name) {
    await until(() => tab(name), 'the tab of ' + name);
    if (!active(name)) tab(name).click();
    await until(() => active(name), name + ' in front');
    await joined(name);
  }
  // a stop that is not heard can ask for a new engine. nothing behind the question can be pressed.
  async function waitsOn() {
    if (!question()) return;
    trail.push('keep waiting');
    button('Keep waiting', question())?.click();
    await until(() => !question(), 'the closed question about the engine');
  }
  // the question about unsaved work comes when the engine does not answer in time.
  async function answered(left, names) {
    await until(() => left() || question(), 'the end of ' + names, 30000);
    if (!question()) return true;
    const keep = chance(0.5);
    trail.push(keep ? 'keep open' : 'close without saving');
    if (!keep) names.forEach(lost);
    // the question goes by itself when the work was saved after all.
    const press = question() && button(keep ? 'Keep open' : 'Close without saving', question());
    press?.click();
    if (press && keep) {
      await until(() => !question(), 'the closed question');
      return false;
    }
    await until(left, 'the end of ' + names);
    return true;
  }
  async function open(name) {
    if (!upload()) {
      const left = names.filter(isOpen);
      // the page goes home by itself after the last tab.
      if (left.length) window.history.back();
      if (!await answered(upload, left)) return;
    }
    type(await until(() => find('[aria-label="Search projects"]'), 'library'), name);
    (await until(() => saved(name), name + ' in the library')).click();
    await front(name);
    files.get(name).open = true;
  }
  async function look(name) {
    while (!isOpen(name) || upload()) await open(name);
    await front(name);
    await free(name);
    await until(() => !says('Project changes pending'), 'the save of ' + name);
    for (const [what, slot] of Object.entries(files.get(name).slots)) {
      const [, found = 'none'] = slot.reads.exec(await tell(engines.get(name), slot.asks)) ?? [];
      expect(slot.now.has(found), `${what} of ${name} is ${found}, not ${[...slot.now]}`);
      slot.now = new Set([found]);
      slot.since = new Set([found]);
    }
  }
  const living = async () => {
    const left = names.filter(isOpen);
    for (const name of left) await front(name);
    const alive = () => workers.filter(worker => !worker.ended);
    await until(() => alive().length === left.length, `${left.length} engines, not ${alive().length}`, 20000);
  };

  await home();
  for (const name of names) {
    if (files.size) {
      window.history.back();
      await until(upload, 'home page');
    }
    await analyzed(await launch(name));
    const at = Object.fromEntries(['main', 'inc'].map(part => [part, named(part).dataset.functionAddress]));
    const slot = (text, value, reads, edit) => ({ asks: text, reads, edit, now: new Set([value]), since: new Set([value]) });
    files.set(name, { open: true, slots: {
      'the comment of main': slot('CC. @ ' + at.main, 'none', /(note\d+)/, value => `CCu note${value} @ ${at.main}`),
      'the comment of inc': slot('CC. @ ' + at.inc, 'none', /(note\d+)/, value => `CCu note${value} @ ${at.inc}`),
      'the name of inc': slot('afij @ ' + at.inc, 'inc', /\\"name\\":\\"(?:dbg\.)?(\w+)/, value => `afn note${value} @ ${at.inc}`),
    } });
    await look(name);
  }
  const all = await views();
  const steps = {
    async view(name) {
      const next = pick(all);
      trail.push(next);
      await view(next);
    },
    async work(name) {
      if (engines.get(name).sent.size) return;
      if (chance(0.7)) {
        if (!terminal()) await pane('terminal');
        submit(pick(asks ? ['aaa @@s:0 0xffff 1', 'pd 5 @@s:0 0xffff 1', 'pd 3000'] : ['aaa', 'pd 3000']));
        return;
      }
      const text = pick(asks ? ['for (;;) await rz.cmd("pd 20");', 'for (;;) {}', 'await rz.cmd("aaa");'] : ['for (;;) {}', 'await rz.cmd("aaa");']);
      trail.push(text);
      await view('Scripts');
      give(await until(() => find('input[type=file][accept*=".js"]'), 'script upload'), text, 'order.js');
      await until(() => find('.cm-content')?.textContent.includes(text), 'the script');
      (await until(() => button('Run'), 'run button')).click();
    },
    async stop(name) {
      const press = button('Stop') ?? button('Cancel');
      if (press) press.click();
      else if (terminal()) terminal().dispatchEvent(new KeyboardEvent('keydown', { key: 'c', keyCode: 67, ctrlKey: true, bubbles: true, cancelable: true }));
    },
    async edit(name) {
      if (engines.get(name).sent.size && chance(0.7)) await free(name);
      if (engines.get(name).sent.size) return;
      const slot = pick(Object.values(files.get(name).slots));
      const value = ++count;
      if (!terminal()) await pane('terminal');
      const waits = chance(0.6);
      trail.push(`note${value}${waits ? '' : ' without waiting'}`);
      if (waits) await command(engines.get(name), slot.edit(value));
      else submit(slot.edit(value));
      edited(slot, 'note' + value, waits);
    },
    async rename(name) {
      await look(name);
      const slot = files.get(name).slots['the name of inc'];
      const value = 'note' + ++count;
      trail.push(value);
      await rename([...slot.now][0], value);
      await until(() => named(value), 'the new name ' + value);
      edited(slot, value, true);
    },
    async change() {
      const next = pick(names.filter(isOpen));
      trail.push(next);
      tab(next).click();
    },
    async close(name) {
      find(`[aria-label="Close ${name}"]`).click();
      if (await answered(() => !tab(name), [name])) files.get(name).open = false;
    },
    look,
    async leave() {
      window.history.back();
      await answered(upload, names.filter(isOpen));
    },
  };
  const often = ['view', 'view', 'view', 'work', 'work', 'stop', 'stop', 'edit', 'edit', 'edit', 'rename', 'change', 'change', 'close', 'look', 'leave'];
  try {
    for (const end = performance.now() + seconds * 1000; performance.now() < end;) {
      if (upload() || !names.some(isOpen)) {
        const next = pick(names);
        trail.push('open ' + next);
        await open(next);
      }
      const name = current();
      const step = pick(often);
      if (!name) continue;
      if (!['change', 'close', 'leave'].includes(step)) await joined(name);
      trail.push(`${step} ${name.at(-1)}`);
      await steps[step](name);
      if (chance(0.5)) await pause(below(500));
      await waitsOn();
    }
    for (const name of names) await look(name);
    await living();
    await home();
    for (const file of files.values()) file.open = false;
    await until(() => workers.every(worker => worker.ended), 'the end of all engines', 20000);
    for (const name of names) await look(name);
  } catch (error) {
    await log([document.querySelectorAll('.xterm-helper-textarea').length, current(), workers.map(w => w.ended ? 'x' : [...w.sent.values()] + '/' + w.commands.slice(-3)).join(' | '), screen().slice(-600), document.body.innerText.slice(0, 1500)].join('\n--\n'));
    throw Object.assign(error, { message: `${error.message}\nafter ${trail.length} steps: ${trail.slice(-40).join(', ')}` });
  }
});

await run('orders');
