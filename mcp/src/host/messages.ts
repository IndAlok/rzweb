import type { Space } from './space.js';

// the first message to the process of an account.
export interface WorkerStart {
  space: Space;
  address: string;
  idleDays: number;
  // seconds of processor time for one call, and bytes for the engine and for the whole process.
  seconds: number;
  engineMemory: number;
  memory: number;
}

// everything else that such a process sends is an answer or a notification.
// running is the number of the call that the engine works on.
export type WorkerNote = { ready: true } | { over: 'time' | 'memory' } | { running: number | undefined };

// where a call carries what its caller may do.
export const rightsKey = 'rzweb/rights';
