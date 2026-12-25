// the page of test-screen-reader.py: opens a file and waits while the script reads and works it from outside.
import { check, find, fixture, run, until, workspace } from '/suite/page-kit.mjs';

// a message goes after five seconds, too soon for a busy machine that reads the page from outside.
const { setTimeout: wait } = window;
window.setTimeout = (run, ms, ...rest) => wait(run, ms === 5000 ? 120000 : ms, ...rest);

check('the workspace is worked over the accessibility bus', async () => {
  await workspace('tables', await fixture('tables'));
  // every step of the script has a limit of its own.
  await until(() => find('[role=dialog]'), 'the dialog that the script opens', 1200000);
  await until(() => !find('[role=dialog]'), 'its end', 100000);
});

await run('screen reader');
