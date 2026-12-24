// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-console.mjs npm run test:offline
import {
  find, all, button, says, pause, check, expect, until, page, program, tab, active, workspace, launch, add, entered, show, home,
  settled, analyzed, view, select, listing, line, pane, submit, command, give, choose, type, question, workers, engines, openPalette, run, offer,
  offers, stroke, openSettings, readTerminal, screen, mod, dismiss, fixture, atOnce,
} from '/suite/page-kit.mjs';
import { command as menuCommand } from '/suite/frame-kit.mjs';

// some webkit builds lack shared memory even when isolated, so only a restart ends a command.
const asks = globalThis.crossOriginIsolated && !!globalThis.SharedArrayBuffer;
readTerminal();
// a narrow terminal wraps sentences.
const prints = text => screen().replace(/\s/g, '').includes(text.replace(/\s/g, ''));
const terminalInput = () => find('.xterm-helper-textarea');
const key = (name, options) => {
  const event = new KeyboardEvent('keydown', {
    key: name, keyCode: { Tab: 9, Enter: 13, Escape: 27 }[name] ?? name.toUpperCase().charCodeAt(0), bubbles: true, cancelable: true, ...options,
  });
  terminalInput().dispatchEvent(event);
  return event;
};
const ctrlC = () => key('c', { ctrlKey: true });
const letters = text => {
  for (const letter of text) key(letter);
};
const bar = () => find('[aria-label="Analysis"]');

check('a terminal draws plain rows where webgl has no graphics card', async () => {
  await workspace('alpha');
  await pane('terminal');
  await until(() => screen().includes('afl lists functions'), 'rows of the terminal', 10000);
});

function calls(count) {
  const one = [0x55, 0x48, 0x89, 0xe5, 0x83, 0xff, 0x05, 0x7e, 0x05, 0xe8, 2, 0, 0, 0, 0x5d, 0xc3];
  const code = new Uint8Array(count * one.length + 1);
  for (let i = 0; i < count; i++) code.set(one, i * one.length);
  code[count * one.length] = 0xc3;
  return program(code);
}

check('ctrl-c ends a long command, keeps the typed line and the session goes on', async () => {
  const engine = await workspace('calls', calls(3000));
  await pane('terminal');
  await command(engine, 'aflc');
  // only a stop ends the loop. without one the command must end by itself, but not before the key.
  if (!asks) engine.hold('executeCommand');
  submit(asks ? 'aaa @@s:0 0xffff 1' : 'aaa');
  await until(() => engine.sent.size && says('Running…'), 'the running command');
  await pause(300);
  letters('next');
  if (asks) engine.hold('executeCommand');
  ctrlC();
  if (!asks) {
    await until(question, 'the question about a restart');
    await until(() => prints('It can be ended only by restarting the engine.'), 'the reason in the terminal');
    button('Keep waiting', question()).click();
    await until(() => engine.held, 'the end of the command', 120000);
    engine.release();
    await until(() => lastLine().endsWith('> next'), 'the typed line after the command');
    return ctrlC();
  }
  await until(() => screen().includes('^C'), 'the mark of the key');
  const [{ result }] = await until(() => engine.held, 'the end of the command');
  expect(result.durationMs < 3000, 'the command went on for ' + result.durationMs + ' ms');
  // on a big file rereading functions takes longer than this.
  await pause(3200);
  expect(says('Stopping…') && !prints('is still running'), 'an ended command is called running\n' + screen());
  engine.release();
  await until(() => prints('Stopped before it finished.'), 'the word about the end');
  await until(() => /\]> next$/.test(screen().trimEnd()), 'the typed line');
  expect(!question(), 'asked about a restart');
  ctrlC();
  await command(engine, '%v 0x2220+2');
  await until(() => screen().includes('0x2222'), 'the next answer');

  engine.hold('executeCommand');
  submit('CCu ended @ 0; %v 0x3330+3');
  await until(() => engine.held, 'the end of the command');
  ctrlC();
  await pause(3200);
  expect(says('Stopping…') && !prints('is still running'), 'a command that had ended is called running\n' + screen());
  engine.release();
  await until(() => screen().includes('0x3333') && atPrompt(), 'the answer of the ended command');
});

check('a command that waits behind the analysis is taken back and never runs', async () => {
  await home();
  const engine = await launch('waiting', calls(10000));
  await pane('terminal');
  await until(() => bar()?.textContent.includes('Running'), 'the running analysis');
  submit('CCu too_late @ entry0');
  await until(() => says('Waiting for the analysis…'), 'what the command waits for');
  ctrlC();
  if (!asks) {
    await until(question, 'the question about a restart');
    button('Keep waiting', question()).click();
    return void await analyzed(engine);
  }
  await until(() => prints('Stopped before it started.'), 'the word about the command', 2000);
  expect(engine.sent.size && !engine.count('startAnalysis'), 'the analysis had ended already');
  await analyzed(engine);
  await command(engine, 'CCu in_time @ entry0+1');
  await select('entry0');
  expect(listing().includes('in_time') && !listing().includes('too_late'), 'the comments are wrong\n' + listing().slice(0, 400));
});

check('a cancelled analysis says so at once and keeps the finished stages', async () => {
  await home();
  const engine = await launch('cancelled', calls(1000));
  await until(() => bar()?.textContent.includes('Running aaa'), 'the second stage');
  expect(bar().textContent.includes(asks ? 'Cancel undoes the unfinished stage and keeps the finished ones.' : 'Cancel takes effect after the current stage.'),
    'the bar says ' + bar().textContent);
  // a fast engine stops before the next look at the page.
  const words = [];
  const watch = new MutationObserver(() => {
    if ([...bar()?.querySelectorAll('button') ?? []].some(node => node.textContent === 'Cancelling…' && node.disabled)) words.push(bar().textContent);
  });
  watch.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
  button('Cancel', bar()).click();
  await until(() => words.length, 'the word about the cancel', 1000);
  watch.disconnect();
  expect(words[0].includes('Cancelling the analysis…'), 'the bar says ' + words[0]);
  await until(() => engine.count('startAnalysis'), 'the end of the analysis');
  if (!asks) return;
  await until(() => bar()?.textContent.includes('Analysis was stopped. The unfinished aaa was undone.'), 'what the cancel did');
  expect(button('Continue analysis', bar()), 'no way to go on');
});

check('a script stops with its button, and one that cannot is ended with the engine', async () => {
  const engine = await workspace('calls', calls(1000));
  await pane('none');
  await view('Scripts');
  // a script stopped before it begins never runs, so each says when it does.
  let begun;
  engine.addEventListener('message', ({ data }) => { begun ||= data.event === 'begun'; });
  const write = async (text, name) => {
    give(await until(() => find('input[type=file][accept*=".js"]'), 'script upload'), "postMessage({ event: 'begun' });\n" + text, name);
    await until(() => find('.cm-content')?.textContent.includes(text), name);
    begun = false;
    (await until(() => button('Run'), 'run button')).click();
    await until(() => begun, 'the start of ' + name);
  };
  const press = async name => (await until(() => button(name), name)).click();
  if (asks) {
    await write('for (;;) await rz.cmd("pd 200");', 'loop.js');
    await press('Stop');
    await until(() => !engine.sent.size && button('Run'), 'the end of the script');
    await until(() => find('[aria-label="Script output"]').textContent.includes('The script was stopped.'), 'the word about the stop', 2000);
  }
  await write('for (;;) {}', 'endless.js');
  if (asks) {
    await press('Stop');
    await until(() => says('Stopping…'), 'the word about the stop', 1000);
  }
  await press('Restart engine');
  (await until(() => question() && button('Stop and reopen', question()), 'the question')).click();
  const reopened = await until(() => workers.at(-1) !== engine && active('calls') && workers.at(-1), 'the new engine');
  engines.set('calls', reopened);
  await until(() => button('Run'), 'the panel again');
  await settled(reopened);
  expect(engine.ended, 'the blocked engine still runs');
});

check('a later file starts from the engine that is loaded, also after the first one was closed', async () => {
  await home();
  const phases = new Map();
  page.alter = (data, engine) => {
    if (data.event === 'progress') phases.set(engine, [...phases.get(engine) ?? [], data.phase]);
  };
  const first = await analyzed(await launch('first'));
  await add('second');
  const second = await analyzed(await entered('second'));
  await home();
  await until(() => first.ended && second.ended, 'closed engines');
  const third = await analyzed(await launch('third'));
  page.alter = null;
  for (const engine of [second, third]) expect(!phases.get(engine).includes('downloading'), 'it went through ' + phases.get(engine));
  await select('main');
  await home();
});

const jobs = () => find('[aria-label="Running work"]');
const status = () => find('[title="Show running work"]');

check('work in another tab is shown, can be cancelled there and goes away', async () => {
  await workspace('calls', calls(1000));
  await until(() => status().textContent === 'Ready', 'an idle engine');
  const started = workers.length;
  await add('behind', calls(20000));
  const engine = await until(() => workers[started], 'the second engine');
  engines.set('behind', engine);
  await until(() => tab('behind')?.textContent.includes('aaa'), 'the stage in the tab');
  await until(() => status().textContent === 'Busy', 'a busy engine');
  await show('calls');
  await until(() => status().textContent === 'Ready1 in other tabs', 'the count, not ' + status().textContent);
  expect(tab('behind').textContent.includes('aaa'), 'the stage is not in the tab');
  status().click();
  await until(() => /behindWorking on the analysis \(aaa\), \d+ s/.test(jobs()?.textContent), 'the work of the other tab, not ' + jobs()?.textContent);
  button('Cancel', jobs()).click();
  await until(() => jobs().textContent.includes('Cancelling…') || jobs().textContent.includes('Nothing is running.'), 'the word about the cancel', 1500);
  await until(() => jobs().textContent.includes('Nothing is running.'), 'an empty list', 60000);
  expect(tab('behind').textContent === 'behind', 'the tab still says ' + tab('behind').textContent);
  expect(status().textContent === 'Ready', 'the footer says ' + status().textContent);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await until(() => !jobs(), 'the closed list');
  page.answer = true;
  find('[aria-label="Close behind"]').click();
  await until(() => !tab('behind'), 'one tab');
  page.answer = false;
});

function paste(text) {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', text);
  terminalInput().dispatchEvent(new ClipboardEvent('paste', {
    clipboardData, bubbles: true, cancelable: true, dataType: 'text/plain', data: text,
  }));
}
const pasted = () => find('[role=dialog] [aria-label="Pasted commands"]')?.textContent;
const lastLine = () => screen().trimEnd().split('\n').pop();
const atPrompt = () => /^\[0x[0-9a-f]+\]>$/.test(lastLine());

check('pasted lines show the characters that nobody would see', async () => {
  await workspace('alpha');
  await pane('terminal');
  await until(atPrompt, 'prompt');
  terminalInput().focus();
  paste('?e مرحبا \u202egnp.exe\n?e zero\u200bwidth\n');
  await until(() => pasted() === '?e مرحبا \\u202egnp.exe\n?e zero\\u200bwidth', 'the escapes, not ' + pasted());
  // text behind the arabic word is drawn after it.
  const [line] = find('[aria-label="Pasted commands"]').children;
  const at = text => { const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT); for (let node; (node = walk.nextNode());) { const from = node.data.indexOf(text); if (from >= 0) { const range = document.createRange(); range.setStart(node, from); range.setEnd(node, from + text.length); return range.getBoundingClientRect(); } } };
  expect(at('?e').left < at('مرحبا').left && at('مرحبا').right <= at('\\u202e').left + 1 && at('\\u202e').right <= at('gnp.exe').left + 1, 'the signs of the line have changed places');
  await dismiss();
});

check('several pasted lines are shown first and run only when that is confirmed', async () => {
  const engine = await workspace('alpha');
  await pane('terminal');
  await until(atPrompt, 'prompt');
  const before = engine.count('executeCommand');
  paste('%v 0x1110+1\n');
  await until(() => lastLine().endsWith('> %v 0x1110+1'), 'one line without a question');
  expect(!find('[role=dialog]'), 'asked about one line');
  ctrlC();
  await until(atPrompt, 'prompt');

  terminalInput().focus();
  const text = '# two sums and a mistake\n%v 0x2220+2\n\n%v 0x3330+3 # the second\nnosuch\n%v 0x4440+4\n';
  paste(text);
  await until(() => pasted() === '%v 0x2220+2\n%v 0x3330+3\nnosuch\n%v 0x4440+4', 'the commands, not ' + pasted());
  document.documentElement.style.setProperty('--row-min', '32px');
  const line = parseFloat(getComputedStyle(find('[aria-label="Pasted commands"]')).lineHeight);
  document.documentElement.style.removeProperty('--row-min');
  expect(line < 24, 'the lines of a wrapped command are ' + line + ' px apart');
  await pause(300);
  expect(engine.count('executeCommand') === before && !engine.sent.size, 'a paste ran something');
  expect(find('[role=dialog]').contains(document.activeElement) && document.activeElement.tagName !== 'BUTTON', 'enter would run the paste');
  button('Run 4 commands').click();
  await until(() => prints('Not run: “%v 0x4440+4”'), 'the end after the mistake');
  const shown = screen();
  expect(shown.includes('0x2222') && shown.includes('0x3333') && !shown.includes('0x4444'), 'the answers are wrong\n' + shown);
  expect(engine.count('executeCommand') === before + 3, 'other commands ran');
  await until(() => atPrompt() && document.activeElement === terminalInput(), 'the prompt with the focus');

  paste('%v 0x5550+5\r\n%v 0x6660+6 # last\r\n');
  (await until(() => button('Insert as one line'), 'the other choice')).click();
  await until(() => screen().replace(/\s/g, '').endsWith('>%v0x5550+5;%v0x6660+6'), 'the joined line');
  expect(engine.count('executeCommand') === before + 3, 'inserting ran something');
  key('Enter');
  await until(() => screen().includes('0x5555') && screen().includes('0x6666'), 'both answers of the joined line');

  paste(text);
  (await until(() => button('Open in Scripts'), 'the last choice')).click();
  await until(() => find('.cm-content')?.textContent.includes('# two sums and a mistake%v 0x2220+2%v 0x3330+3 # the second'), 'the text in the editor');
  await view('Disasm');
});

check('a write command on a locked file asks, and runs after the button or enter', async () => {
  const engine = await workspace('asking');
  await pane('none');
  await select('entry0');
  await pane('terminal');
  await until(atPrompt, 'prompt');
  const asking = () => find('[role=group][aria-label="Unlock editing"]');
  const asks = async text => {
    await command(engine, text);
    await until(() => asking() && prints(text + ' changes the file, which is open read-only.'), 'the question about ' + text);
  };
  const printed = () => atPrompt() && /p8 1\n([0-9a-f]{2})\n+\S+$/.exec(screen().trimEnd())?.[1];
  const byte = async value => {
    await command(engine, 'p8 1');
    await until(() => printed() === value, 'the byte ' + value);
  };
  await command(engine, 'p8 1');
  const first = await until(printed, 'the first byte');
  await asks('wx 90');
  key('Escape');
  await until(() => !asking() && prints('Not run. The file stays read-only.') && find('[title="Unlock editing"]'), 'the file left alone');
  await byte(first);
  await asks('wx 91');
  button('Unlock and run', asking()).click();
  await until(() => !asking() && find('[title="Lock editing"]') && prints('Editing unlocked.') && atPrompt(), 'the command after the button');
  await byte('91');
  await command(engine, 'oo');
  await until(() => find('[title="Unlock editing"]') && atPrompt(), 'the file locked by oo');
  await asks('wx 92');
  key('Enter');
  await until(() => !asking() && find('[title="Lock editing"]') && atPrompt(), 'the command after enter');
  await byte('92');
});

check('a command that needs the emulator offers to prepare it, and runs after that', async () => {
  const engine = await workspace('emulator');
  await pane('terminal');
  await until(atPrompt, 'prompt');
  await command(engine, 'aea 4 @ entry0');
  const offer = await until(() => find('[role=group][aria-label="Run this first"]'), 'the offer');
  await until(() => prints('Enter runs aei; aeim; aeip and then this again.'), 'what enter does');
  button('Run aei; aeim; aeip first', offer).click();
  await until(() => !find('[role=group][aria-label="Run this first"]') && atPrompt() && /all registers|rsp|esp/i.test(screen().split('aea 4 @ entry0').at(-1)), 'the answer after the button');
});

check('the terminal drawer shows the lines of the file in front, and what is typed goes there', async () => {
  await workspace('first file', await fixture('tables'));
  find('[aria-label="Show terminal drawer"]').click();
  await until(() => prints('afl lists functions') && atPrompt(), 'the first terminal');
  await add('second file', await fixture('debug-pie'));
  await analyzed(await entered('second file'));
  await until(() => prints('second file') && atPrompt(), 'the terminal of the second file');
  submit('?e only in the second');
  await until(() => prints('only in the second') && atPrompt(), 'the answer of the second file');
  const opened = find('.xterm');
  await show('first file');
  await until(() => prints('first file') && !prints('second'), () => `the lines of the first file, but\n${screen()}`, 5000);
  submit('?e ' + 'long '.repeat(600) + 'end of the first');
  letters('half');
  await show('second file');
  await until(() => prints('only in the second') && atPrompt() && !prints('long'), () => `the lines of the second file, but\n${screen()}`, 5000);
  await show('first file');
  await until(() => prints('end of the first') && lastLine().endsWith('> half'), () => `the lines and the typed text of the first file, but\n${screen()}`, 5000);
  expect(find('.xterm') === opened, 'a change of file opens a new terminal');
  find('[aria-label="Hide terminal drawer"]').click();
});

const drawer = name => find(`[aria-label="${name} terminal drawer"]`)?.click();
async function twoFiles() {
  await workspace('left');
  if (!tab('right')) {
    await add('right');
    await analyzed(await entered('right'));
  }
  await show('left');
  drawer('Show');
  await until(() => terminalInput() && prints('left') && atPrompt(), 'the terminal of the left file');
}
const shows = (words, name) => until(() => prints(words) && atPrompt(), () => `${words} in ${name}, but\n${screen()}`, 5000);

check('a command typed in the moment the terminal is there runs', async () => {
  await twoFiles();
  drawer('Hide');
  await until(() => !terminalInput(), 'the closed drawer');
  const typed = atOnce(terminalInput, () => submit('%v 0x2220+2'));
  drawer('Show');
  await typed;
  await shows('0x2222', 'the new terminal');
});

check('a terminal that is scrolled while the file changes shows its lines', async () => {
  await twoFiles();
  for (const name of ['right', 'left']) {
    await show(name);
    await until(() => prints(name) && atPrompt(), 'the terminal of ' + name);
    submit('?e ' + 'long '.repeat(300) + 'end of ' + name);
    await shows('end of ' + name, name);
  }
  const viewport = find('.xterm-viewport');
  for (const name of ['right', 'left']) {
    tab(name).click();
    for (const end = performance.now() + 500; performance.now() < end; await pause(0)) {
      viewport.scrollTop = 1;
      viewport.scrollTop = 0;
    }
    await until(() => {
      viewport.scrollTop = viewport.scrollHeight;
      return prints('end of ' + name) && atPrompt();
    }, () => `the last lines of ${name}, but\n${screen()}`, 5000);
  }
});

check('what is typed in the moment the file changes goes to the file in front', async () => {
  await twoFiles();
  // a finger has larger controls, leaving four rows.
  const edge = () => find('[aria-label="Resize terminal drawer"]');
  stroke(edge(), 'End');
  await until(() => edge().getAttribute('aria-valuenow') === edge().getAttribute('aria-valuemax'), 'a high drawer');
  const change = async (name, act) => {
    const typed = atOnce(() => active(name), act);
    tab(name).click();
    await typed;
  };
  await change('right', () => submit('%v 0x3330+3'));
  await shows('0x3333', 'the right file');
  await change('left', () => submit('%v 0x4440+4'));
  await shows('0x4444', 'the left file');
  expect(!prints('0x3333'), 'the command for the right file ran in the left one\n' + screen());
  await change('right', () => paste('%v 0x5550+5\n%v 0x6660+6\n'));
  (await until(() => find('[role=dialog]') && button('Run 2 commands', find('[role=dialog]')), 'the question about the pasted lines')).click();
  await shows('0x6666', 'the right file');
  expect(prints('0x5555') && !prints('0x4444'), 'the right file has other lines\n' + screen());
  await settled(engines.get('right'));
  const typed = atOnce(() => active('left'), () => submit('%v 0x7770+7'));
  find('[aria-label="Close right"]').click();
  await typed;
  await shows('0x7777', 'the file that is left');
  expect(prints('0x4444') && !prints('0x6666'), 'the left file has other lines\n' + screen());
  stroke(edge(), 'Enter');
});

check('a running command and the typed line stay with their file, also when its engine is restarted', async () => {
  await twoFiles();
  const engine = engines.get('left');
  engine.hold('executeCommand');
  submit('%v 0x1110+1');
  await until(() => engine.held, 'the end of the command');
  letters('half');
  await show('right');
  submit('%v 0x2220+2');
  await shows('0x2222', 'the right file');
  await show('left');
  await until(() => says('Running…') && lastLine() === 'half', () => 'the typed line behind the command, but\n' + screen(), 5000);
  await until(() => {
    if (!question()) ctrlC();
    return question();
  }, 'the question about a restart');
  button('Stop and reopen', question()).click();
  await until(() => !terminalInput(), 'the end of the terminal');
  await atOnce(terminalInput, () => letters('way'));
  await until(() => prints('The engine was restarted.') && lastLine().endsWith('> halfway'), () => 'the typed line in the new engine, but\n' + screen());
  expect(engine.ended && !prints('0x2222'), 'the old engine still runs or its terminal has other lines\n' + screen());
  ctrlC();
  submit('%v 0x3330+3');
  await shows('0x3333', 'the new engine');
});

check('a terminal that is closed as soon as it is open leaves no error', async () => {
  await twoFiles();
  // over one screen, which xterm measures again on return.
  submit('?e ' + 'long '.repeat(600) + 'end');
  await shows('long end', 'the terminal');
  drawer('Hide');
  await until(() => !terminalInput(), 'the closed drawer');
  // a slow screen, so the terminal goes before its requested frame.
  const { requestAnimationFrame } = window;
  window.requestAnimationFrame = draw => setTimeout(() => requestAnimationFrame(draw), 300);
  try {
    const opened = atOnce(terminalInput, () => pause(100));
    drawer('Show');
    await opened;
    drawer('Hide');
    await pause(1000);
  } finally {
    window.requestAnimationFrame = requestAnimationFrame;
  }
  drawer('Show');
  await until(() => terminalInput() && atPrompt(), 'the terminal');
  drawer('Hide');
});

check('clear empties the terminal and leaves the prompt', async () => {
  const engine = await workspace('alpha');
  await pane('terminal');
  await until(atPrompt, 'prompt');
  await command(engine, 'echo before');
  await until(() => prints('before') && atPrompt(), 'something to clear');
  await command(engine, 'clear; echo after');
  await until(() => prints('after') && atPrompt() && !prints('before'), 'an empty terminal');
});

check('ctrl-c copies selected output and ctrl-v pastes', async () => {
  await workspace('alpha');
  await pane('terminal');
  await until(atPrompt, 'prompt');
  letters('draft');
  await until(() => lastLine().endsWith('> draft'), 'typed line');
  const copies = () => {
    const event = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    terminalInput().dispatchEvent(event);
    // firefox substitutes its own clipboard object.
    return event.clipboardData.getData('text/plain');
  };
  const row = all('.xterm-rows > div').filter(node => node.textContent.includes('draft')).pop();
  const { left, top, width, height } = row.getBoundingClientRect();
  const mouse = (name, x, more) => (name === 'mousedown' ? row : document).dispatchEvent(new MouseEvent(name, {
    bubbles: true, cancelable: true, view: window, clientX: x, clientY: top + height / 2, button: 0, buttons: 1, detail: 1, ...more,
  }));
  mouse('mousedown', left + 1);
  mouse('mousemove', left + width - 1);
  mouse('mouseup', left + width - 1, { buttons: 0 });
  expect(!key('c', mod).defaultPrevented, 'the browser cannot copy');
  const text = copies();
  expect(/^\[0x[0-9a-f]+\]> draft$/.test(text.trim()), 'copied ' + text);
  await pause(100);
  expect(lastLine().endsWith('> draft'), 'the typed line is gone');
  expect(!key('v', mod).defaultPrevented, 'the browser cannot paste');
  expect(ctrlC().defaultPrevented, 'the second key did not reach the terminal');
  await until(atPrompt, 'an empty line');
});

check('a typed command that cannot run here says why, H lists what was typed and q leaves the file', async () => {
  await workspace('alpha');
  await pane('terminal');
  await until(atPrompt, 'prompt');
  const typed = async (text, answer) => {
    paste(text);
    await until(() => lastLine().endsWith('> ' + text), text + ' on the line');
    key('Enter');
    await until(() => (answer.test?.(screen()) ?? prints(answer)) && atPrompt(), `“${answer}” after ${text}`, 5000, () => ', but\n' + screen());
  };
  await typed('!ls', 'Programs of the computer cannot be started here.');
  await typed('rz-ax 10', '`% 10` shows a number in every form');
  await typed('rz-hash -B file', '-B: `ph md5 @! 16 @@s:');
  await typed('dcu main', '`aecu <address>` up to an address');
  await typed('%v 0x1110+1', '0x1111');
  await typed('H', /^ +\d+  dcu main$/m);
  letters('dc');
  key('Tab');
  await until(() => [...all('[aria-label="Completions"] [role="option"]')].some(row => /^dc.*Not possible here\./.test(row.textContent)), 'the mark in the completion');
  key('Escape');
  ctrlC();
  await until(atPrompt, 'an empty line');
  paste('q');
  await until(() => lastLine().endsWith('> q'), 'q on the line');
  key('Enter');
  await until(() => find('[aria-label="File upload"]'), 'the start page');
});

check('the drawer keeps its terminal while the page moves', async () => {
  await workspace('alpha');
  await pane('none');
  await view('Disasm');
  (await until(() => find('[aria-label="Show terminal drawer"]:enabled'), 'the button of the drawer')).click();
  const input = await until(terminalInput, 'the terminal of the drawer');
  await until(atPrompt, 'its prompt');
  const places = all('[data-offset]').slice(1, 4).map(row => '0x' + BigInt(row.dataset.offset).toString(16));
  for (const at of places) {
    (await until(() => line(at), 'the row at ' + at)).click();
    await until(() => line(at)?.getAttribute('aria-selected') === 'true', 'the page at ' + at, 10000);
    await pause(100);
    expect(terminalInput() === input, 'a new terminal after the step to ' + at);
  }
  letters('s');
  key('Enter');
  await until(() => screen().split('\n').some(row => /^0x[0-9a-f]+$/.test(row) && BigInt(row) === BigInt(places[2])), 'the place of the page as an answer');
  find('[aria-label="Hide terminal drawer"]').click();
});

check('an answer stays in view when the terminal gets taller at that moment', async () => {
  const engine = await workspace('alpha');
  await pane('terminal');
  await until(atPrompt, 'prompt');
  await command(engine, 'pd 40');
  await until(atPrompt, 'more than a screen of rows');
  const box = find('.terminal-container');
  const rows = () => all('.xterm-rows > div').length;
  const usual = rows();
  for (let i = 1; i <= 8; i++) {
    box.style.height = 'calc(100% - 3rem)';
    await until(() => rows() < usual, 'fewer rows');
    engine.hold('executeCommand');
    submit('%v 0x' + i + '0000+1');
    await until(() => engine.held, 'the answer');
    new MutationObserver((_, observer) => {
      observer.disconnect();
      engine.release();
    }).observe(find('.xterm-rows'), { childList: true });
    box.style.height = '';
    await until(() => rows() === usual && !engine.held, 'the old height');
    await until(() => atPrompt() && screen().includes('0x' + i + '0001'), 'answer ' + i + ' above the prompt\n' + screen(), 3000);
  }
});

check('a terminal that gets narrow and wide again keeps its text', async () => {
  await workspace('alpha');
  await pane('terminal');
  await until(atPrompt, 'prompt');
  submit('%v 0x51234+1');
  await until(() => atPrompt() && screen().includes('0x51235'), 'the answer');
  letters('af');
  const box = find('.terminal-container');
  const columns = () => find('.xterm-screen').clientWidth;
  const usual = columns();
  box.style.width = '50%';
  await until(() => columns() < usual, 'fewer columns');
  await until(() => screen().includes('0x51235') && screen().trimEnd().endsWith('af'), 'the text in a narrow terminal, not ' + screen());
  box.style.width = '';
  await until(() => columns() === usual, 'the old width');
  await until(() => screen().includes('0x51235') && screen().trimEnd().endsWith('af'), 'the text in the wide terminal, not ' + screen());
  key('c', { ctrlKey: true });
});

check('a box holds the same columns after a narrow and after a wide one', async () => {
  await workspace('alpha');
  await pane('terminal');
  await until(atPrompt, 'prompt');
  const box = find('.terminal-container');
  const columns = () => find('.xterm-screen').clientWidth;
  const from = async width => {
    box.style.width = width + 'px';
    await until(() => columns() < width && columns() > width - 60, width + ' px in use');
    box.style.width = '443px';
    await until(() => columns() < 443 && columns() > 443 - 60, '443 px in use');
    await pause(100);
    return columns();
  };
  const [narrow, wide] = [await from(222), await from(700)];
  box.style.width = '';
  expect(narrow === wide, narrow + ' px of text after the narrow box, ' + wide + ' px after the wide one');
});

check('the find command of the menu searches the terminal and counts what it finds', async () => {
  const engine = await workspace('alpha');
  await view('Terminal');
  await until(atPrompt, 'prompt');
  await command(engine, '?e needle; ?e needle');
  await menuCommand('Find in this view');
  const field = await until(() => find('[aria-label="Find in terminal"]'), 'the field');
  await until(() => document.activeElement === field, 'the field with the keyboard');
  type(field, 'needle');
  const count = () => field.parentElement.querySelector('[role=status]')?.textContent;
  await until(() => /^\d+ \/ 4$/.test(count()), 'four places', 3000, () => ', but ' + count());
  type(field, 'no such words');
  await until(() => count() === 'No matches', 'the word that nothing was found');
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await until(() => !find('[aria-label="Find in terminal"]') && document.activeElement === terminalInput(), 'the keyboard back in the terminal');
});

check('saving a project does not move the page', async () => {
  const engine = await workspace('alpha');
  await until(() => !says('Project changes pending'), 'a saved project');
  document.body.style.width = '800px';
  await pause(300);
  const footer = find('footer[aria-label=Status]');
  const before = footer.offsetHeight;
  await pane('terminal');
  await command(engine, 'f console.mark @ 0x401000');
  await until(() => says('Project changes pending'), 'the word about the changes');
  const during = footer.offsetHeight;
  document.body.style.width = '';
  expect(during === before, 'the footer went from ' + before + ' to ' + during + ' px');
});

check('help finds a command by what it does and types it without running it', async () => {
  const engine = await workspace('alpha');
  await view('Disasm');
  const before = engine.commands.length;
  type(await openPalette(), '?');
  await until(() => says('Type what the command does'), 'what to type');
  const box = find('[aria-label="Go to virtual address"]');
  type(box, '?rename function');
  const row = await until(() => offer('afn <new name>'), 'the command that renames');
  expect(row.textContent.includes('Rename function at current seek'), 'no summary in ' + row.textContent);
  expect(offers().every(node => node.dataset.value.startsWith('help-')), 'other results in the help');
  type(box, '?e');
  await until(() => find('[aria-label="Help for e"]')?.textContent.includes('e asm.bytes=true Set config variable'), 'the examples of the marked command');
  // full width question mark from an input method.
  type(box, '？afn');
  await until(() => offers().find(node => node.getAttribute('aria-selected') === 'true')?.textContent.startsWith('afn '), 'the marked command');
  stroke(box, 'Enter');
  await until(() => terminalInput() && lastLine().endsWith('> afn'), 'the command on the line');
  await until(() => document.activeElement === terminalInput(), 'the focus in the terminal');
  expect(!engine.commands.slice(before).some(text => text.startsWith('afn')), 'the command ran');
  letters('begin');
  await until(() => lastLine().endsWith('> afn begin'), 'its argument');
  ctrlC();
  await view('Disasm');
});

const report = (await (await fetch('/offline.js')).text()).includes('inventory.bin');
check('completion, help and the command finder say what the comparison with native rizin left open', async () => {
  await workspace('alpha');
  await pane('terminal');
  await until(atPrompt, 'the prompt');
  letters('afl');
  key('Tab');
  const offered = name => all('[aria-label="Completions"] [role=option]').find(row => row.firstElementChild.firstChild.textContent === name);
  await until(() => offered('afl')?.lastElementChild.textContent === 'partial', 'the word behind afl');
  ctrlC();
  await until(atPrompt, 'a line without afl');
  letters('afn');
  key('Tab');
  await until(() => offered('afn'), 'afn in the list');
  expect(!/verified|partial|unsupported/.test(offered('afn').lastElementChild.textContent), 'a word behind a command that is the same: ' + offered('afn').textContent);
  ctrlC();
  await until(atPrompt, 'an empty line');
  submit('afl?');
  await until(() => prints('afl is partial. ') && /\| afl\b.*partial/.test(screen()), 'the word and the reason in the help');
  const box = await openPalette();
  type(box, '?afl');
  await until(() => offer('afl')?.textContent.includes('partial'), 'the word in the command finder');
  await until(() => find('[aria-label="Help for afl"]')?.textContent.startsWith('afl is partial. '), 'the reason in the command finder');
  type(box, '?VV');
  const visual = await until(() => offer('VV'), 'a command that cannot run');
  expect(visual.textContent.includes('Not possible here') && !visual.textContent.includes('unsupported'), 'two marks in ' + visual.textContent);
  stroke(box, 'Escape');
}, !report && 'this engine has no report');

check('a setting of the engine is changed, refused, kept with the project and reset', async () => {
  await workspace('alpha');
  await pane('none');
  await select('main');
  const settings = async () => {
    await openSettings('Engine');
    return until(() => find('[aria-label="Search engine settings"]'), 'the settings of the engine');
  };
  const done = async () => {
    button('Close').click();
    await until(() => !find('[role=dialog]'), 'closed settings');
  };
  const control = name => find('[id="setting-' + name + '"]');
  const alert = () => find('[role=dialog] [role=alert]')?.textContent ?? '';
  const enter = value => {
    type(control('asm.pcalign'), value);
    control('asm.pcalign').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  };
  const search = await settings();
  expect(says('Settings of Rizin for alpha') && says('They belong to this project'), 'no word about the project');
  type(search, 'asm.syntax');
  await until(() => control('asm.syntax')?.value === 'intel', 'the first value');
  choose(control('asm.syntax'), 'att');
  await until(() => says('It was intel when the file was opened.'), 'the mark of the change');

  type(search, 'pcalign');
  await until(() => control('asm.pcalign'), 'the number');
  enter('many');
  await until(() => alert() === 'asm.pcalign takes a whole number.', 'the reason, not ' + alert());
  enter('7');
  await until(() => /^Rizin does not take "7" for asm\.pcalign\. Alignment is only defined/.test(alert()), 'the reason of the engine, not ' + alert());
  type(search, 'io.va');
  await until(() => says('The app sets it.') && !control('io.va'), 'a value that can only be read');
  await done();
  await until(() => listing().includes('%rbp'), 'the listing in the other syntax');

  await settings();
  await until(() => find('[role=dialog] li')?.textContent.startsWith('asm.syntax'), 'the change on top');
  expect(all('[role=dialog] li')[1].textContent.startsWith('analysis.'), 'more changes than one');
  find('[aria-label="Reset asm.syntax"]').click();
  await until(() => !says('It was intel') && control('asm.syntax').value === 'intel', 'the first value again');
  await done();
  await until(() => listing().includes('rbp, rsp') && !listing().includes('%'), 'the first syntax');

  type(await settings(), 'pcalign');
  const number = await until(() => control('asm.pcalign'), 'the number again');
  number.focus();
  type(number, 'many');
  button('Close').focus();
  await done();
  await until(() => says('asm.pcalign not changed') && says('asm.pcalign takes a whole number.'), 'the reason after the dialog was closed', 10000);

  type(await settings(), 'asm.sub.reg');
  (await until(() => control('asm.sub.reg'), 'the switch')).click();
  await until(() => control('asm.sub.reg').checked, 'the switch turned on');
  await done();
  await until(() => listing().includes('push BP'), 'the registers by their roles');
  await home();
  const again = await workspace('alpha');
  await select('main');
  expect(listing().includes('push BP'), 'the project that is opened again shows\n' + listing().slice(0, 300));
  await settings();
  (await until(() => find('[aria-label="Reset asm.sub.reg"]'), 'the change on top')).click();
  await until(() => !find('[aria-label="Reset asm.sub.reg"]'), 'the first value again');
  await done();
  await until(() => listing().includes('push rbp'), 'the registers by their names');
  await settled(again);
});

run('console');
