// loaded with --import. a TEST_STUCK command never ends or checks for a stop.
import { isMainThread } from 'node:worker_threads';

if (isMainThread) {
  const { setTimeout: wait } = globalThis;
  globalThis.setTimeout = Object.assign((task, ms, ...rest) => wait(task, ms === 600_000 ? 1500 : ms, ...rest), wait);
} else {
  const { WasmEngine } = await import('../dist/engine.js');
  const loop = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from('0061736d01000000010401600000030201000707010372756e00000a0901070003400c000b0b', 'hex')));
  const { commandResult } = WasmEngine.prototype;
  WasmEngine.prototype.commandResult = function (command, ...rest) {
    if (process.env.TEST_STUCK && command.startsWith(process.env.TEST_STUCK)) loop.exports.run();
    return commandResult.call(this, command, ...rest);
  };
}
