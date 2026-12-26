// tries the rows of mcp/test/commands.json the same way in the page's session, its terminal and both servers.

// flags stand in front: (?m)^main$
export function pattern(text) {
  const [, flags = '', source] = /^(?:\(\?(\w+)\))?([\s\S]*)$/.exec(text);
  return new RegExp(source, flags);
}

// an emulation in code that another row has changed can go on for ever.
const alone = ({ before = [] }) => before.some(line => /^aei\b/.test(line));

// one part of the rows, those of a file side by side, so that few parts open and analyze the same file.
// what only the terminal knows (q, H) has no file and is tried in scripts/test-console.mjs.
export function rowsOf(table, part = 1, parts = 1, where = 'page') {
  const place = row => `${row.file} ${row.level ?? 2} ${alone(row) ? 1 : 0}`;
  const rows = table.filter(row => row.file && row.verdict !== 'open' && (!row.only || row.only === where))
    .sort((a, b) => place(a) < place(b) ? -1 : place(a) > place(b) ? 1 : 0);
  // opening a file takes as long as twenty commands.
  const costs = rows.map((row, index) => alone(row) || !index || place(row) !== place(rows[index - 1]) ? 20 : 1);
  const whole = costs.reduce((sum, cost) => sum + cost, 0);
  let before = 0;
  return rows.filter((_, index) => {
    const own = Math.floor(before * parts / whole);
    before += costs[index];
    return own === part - 1;
  });
}

// what is wrong with a row. `run` types a command and gives { output, error, log, note, advice }.
export async function faults(row, run, why) {
  const { command, call, before = [], after, sees, step, log, refused, verdict } = row, wrong = [];
  if (verdict === 'not here') {
    const { error } = await run(call);
    return error && error === why(command) ? [] : [`does not say why it cannot run: ${error ?? 'no error'}`];
  }
  // rizin says some results in its log: `log` names the one that is meant.
  const typed = async line => {
    const answer = await run(line);
    if (answer.error) wrong.push(`${line}: ${answer.error}`);
    else if (/\bERROR\b/.test(answer.log ?? '') && !(log && line === call && answer.log.includes(log))) wrong.push(`${line}: ${answer.log.trim()}`);
    return answer;
  };
  if (step) {
    const { error, log: said, note, advice } = await run(call);
    if (![error, said, note, advice].some(text => text?.includes(step))) wrong.push(`does not name the step: ${error ?? advice ?? note ?? 'no word'}`);
  }
  for (const line of before) await typed(line);
  const was = after && await run(after);
  const answer = await typed(call);
  if (log && !answer.log?.includes(log)) wrong.push(`${call} does not say: ${log}`);
  if (refused) {
    // what the call takes away is missing afterwards.
    const { error } = await run(after);
    if (was.error) wrong.push(`${after}: ${was.error}`);
    if (!error?.includes(refused)) wrong.push(`${after} is not refused with "${refused}": ${error ?? 'no error'}`);
    return wrong;
  }
  const shown = after ? await typed(after) : answer;
  if (was && !was.error && pattern(sees).test(was.output)) wrong.push(`${after} says the same before ${call}`);
  if (!pattern(sees).test(shown.output)) wrong.push(`${after ?? call} answers ${JSON.stringify(shown.output.slice(0, 200))}, expected ${sees}`);
  // the result of a comparison is in $?, a server says what lasts for one call. every other effect speaks for itself.
  if (after && answer.note && !/\$\?|does not keep|last for one call/.test(answer.note)) wrong.push(`${call}: ${answer.note}`);
  return wrong;
}

// rows share a session. one that fails there runs once more in a session of its own, so their order decides nothing.
export async function tryRows(rows, open, why) {
  const wrong = [];
  let run, held;
  const attempt = async (row, fresh) => {
    try {
      if (fresh) run = await open(row.file, row.level ?? 2);
      return await faults(row, run, why);
    } catch (error) { return [String(error)]; }
  };
  for (const row of rows) {
    const place = `${row.file} ${row.level ?? 2}`, shared = held === place && !alone(row);
    held = alone(row) ? undefined : place;
    let found = await attempt(row, !shared);
    if (found.length && shared) found = await attempt(row, true);
    if (!found.length) continue;
    held = undefined;
    wrong.push(`${row.command} on ${row.file}: ${found.join(' | ')}`);
  }
  return wrong;
}
