import type { OpenedWith } from '../../../mcp/src/startOptions';
import type { RawTarget } from '../../../mcp/src/target';
import { RizinInstance } from './RizinInstance';
import { createRizinWorker } from './RizinLoader';

export class TargetPreview {
  private readonly ended = new AbortController();
  private engine: Promise<RizinInstance> | null = null;
  private sent = false;

  constructor(private readonly file: Blob) {}

  private async ready(): Promise<RizinInstance> {
    this.engine ??= createRizinWorker({ signal: this.ended.signal, name: 'preview' }).then(worker => new RizinInstance(worker));
    const engine = await this.engine.catch(error => {
      this.engine = null;
      throw error;
    });
    if (!engine.failure) return engine;
    this.engine = null;
    this.sent = false;
    return this.ready();
  }

  async describe(target?: RawTarget, loadBase?: string, options?: OpenedWith) {
    const engine = await this.ready();
    const data = this.sent ? undefined : this.file;
    this.sent = true;
    return engine.describeTarget({ data, target, loadBase, options });
  }

  async propose() {
    return (await this.ready()).proposeTargets();
  }

  async listProcessors() {
    return (await this.ready()).listProcessors();
  }

  async describeProcessor(arch: string) {
    return (await this.ready()).describeProcessor(arch);
  }

  close() {
    this.ended.abort(new Error('The preview was closed.'));
    void this.engine?.then(engine => engine.discard(), () => undefined);
  }
}
