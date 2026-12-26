import { log, all, find, until, tab, ready, address, launch, add, show, analyzed, settled, functions, painted, page, workers } from '/suite/page-kit.mjs';
try {
  const file = async size => (await fetch('/benchmark/' + size)).blob();
  const one = await launch('one', await file(1)); await analyzed(one);
  await add('two', await file(1)); await until(() => ready('two'), 'two'); await analyzed(workers.at(-1));
  const rows = () => all('[role=grid][aria-label=Instructions] [role=row]').length;
  for (const v of (globalThis.views ?? ['as it is'])) {
    const out = [];
    for (let i = 0; i < 12; i++) for (const t of ['one', 'two']) {
      const s = performance.now(); const line = []; let gone, back, frames = 0, prev = s, longest = 0, blank = 0;
      tab(t).click(); const sync = performance.now() - s;
      while (!ready(t) || !rows()) { await new Promise(r => requestAnimationFrame(r)); const n = performance.now(); longest = Math.max(longest, n - prev); prev = n; frames++; if (!rows()) blank++; if (ready(t) && !back) back = n - s; if (n - s > 5000) break; }
      const r = performance.now() - s; await painted(); out.push([sync, back, r, performance.now() - s, longest, frames, blank].map(x => Math.round(x)));
      await new Promise(r => setTimeout(r, 200));
    }
    await log('SWITCH sync ready rows painted longest frames blank ' + JSON.stringify(out));
    const m = i => out.map(x => x[i]).sort((a, b) => a - b)[out.length >> 1];
    await log('MEDIAN ' + JSON.stringify([0, 1, 2, 3, 4, 5, 6].map(m)));
  }
  await log('PASS {}');
} catch (e) { await log('FAIL ' + e + ' ' + e.stack); }
