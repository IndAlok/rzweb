import { MessageChannel, receiveMessageOnPort, Worker } from 'node:worker_threads';

// the reader that browsers have in a worker. another thread reads while this one waits.
const answered = new Int32Array(new SharedArrayBuffer(4));
const { port1: port, port2 } = new MessageChannel();
const thread = new Worker(`
  const { workerData: { port, answered } } = require('node:worker_threads');
  port.on('message', async (blob) => {
    port.postMessage(await blob.arrayBuffer());
    Atomics.store(answered, 0, 1);
    Atomics.notify(answered, 0);
  });
`, { eval: true, workerData: { port: port2, answered }, transferList: [port2] });
thread.unref();
port.unref();

export class FileReaderSync {
  readAsArrayBuffer(blob: Blob): ArrayBuffer {
    Atomics.store(answered, 0, 0);
    port.postMessage(blob);
    Atomics.wait(answered, 0, 0);
    return receiveMessageOnPort(port)!.message;
  }
}

const MiB = 2 ** 20;
// a file of any size that takes no more memory than one mebibyte. each mebibyte begins with its own number.
export function largeFile(size: number, name = 'disk.img') {
  const rest = new Blob([new Uint8Array(MiB - 4).fill(0x90)]);
  const parts: BlobPart[] = [];
  for (let at = 0; at < size; at += MiB) {
    const number = new Uint8Array(Uint32Array.of(at / MiB).buffer);
    parts.push(number.slice(0, size - at), size - at < MiB ? rest.slice(0, Math.max(0, size - at - 4)) : rest);
  }
  return new File(parts, name);
}
