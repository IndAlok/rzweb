import { AsyncLocalStorage } from 'node:async_hooks';
import { workerData } from 'node:worker_threads';
import { WasmEngine } from '../engine.js';
import { answerInThread } from '../engineServer.js';
import { workAlone } from '../libraryLock.js';
import type { Rights } from '../server.js';
import { rightsKey, type WorkerStart } from './messages.js';
import { AccountFiles, SealedStore } from './space.js';
import { hostedWording } from './wording.js';

const { start: { space, address, idleDays, engineMemory }, refused } = workerData as { start: WorkerStart; refused: Int32Array };

// past the limit, the engine and its programs are told memory is out.
let programs = 0;
function checkRoom(bytes: number) {
  if (bytes <= engineMemory) return;
  Atomics.store(refused, 0, 1);
  throw new RangeError('This account has no more memory.');
}
const { grow } = WebAssembly.Memory.prototype;
WebAssembly.Memory.prototype.grow = function (this: WebAssembly.Memory, pages: number) {
  checkRoom(this.buffer.byteLength + pages * 65536 + programs);
  return grow.call(this, pages);
};

class HostedEngine extends WasmEngine {
  private collected = false;
  protected override readonly reinstall = 'Ask the owner of this server to install the engine again';

  // loading leaves copies of the 50 mb of code behind.
  override async ensureModule() {
    await super.ensureModule();
    const module = this.module!;
    module.programMemory = bytes => {
      checkRoom(module.HEAPU8.byteLength + bytes);
      programs = bytes;
    };
    if (!this.collected) globalThis.gc?.();
    this.collected = true;
  }
}

workAlone();

// clients of one account can have different rights, sent with each call.
const calls = new AsyncLocalStorage<Rights>();
const rights: Rights = {
  get write() { return calls.getStore()?.write === true; },
  get raw() { return calls.getStore()?.raw === true; },
};

await answerInThread({
  store: new SealedStore(space), engine: new HostedEngine(), files: new AccountFiles(space), rights, transport: 'hosted', wording: hostedWording(address, idleDays),
}, (message, receive) => {
  const { _meta } = ('params' in message && message.params || {}) as { _meta?: Record<string, unknown> };
  calls.run((_meta?.[rightsKey] ?? { write: false, raw: false }) as Rights, receive);
});
