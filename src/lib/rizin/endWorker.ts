import { isWebKit } from '../webkit';
import { storageAtRest } from './transaction';

// a busy worker answers nothing and its transactions stall.
const PATIENCE = 1000;

// webkit never frees a transaction whose worker dies between request and answer, blocking all windows.
// so there a storage worker finishes first.
export function endWorker(worker: Worker): Promise<void> {
  if (!isWebKit()) {
    worker.terminate();
    return Promise.resolve();
  }
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    const end = () => {
      clearTimeout(timer);
      port1.close();
      worker.terminate();
      resolve();
    };
    const timer = setTimeout(end, PATIENCE);
    port1.onmessage = ({ data }: MessageEvent<'heard' | 'rests'>) => data === 'rests' ? end() : clearTimeout(timer);
    worker.postMessage({ end: port2 }, [port2]);
  });
}

// must be registered before every other listener.
export function endWhenAsked() {
  self.addEventListener('message', event => {
    const port: MessagePort | undefined = event.data?.end;
    if (!(port instanceof MessagePort)) return;
    event.stopImmediatePropagation();
    port.postMessage('heard');
    void storageAtRest().then(() => port.postMessage('rests'));
  });
}
