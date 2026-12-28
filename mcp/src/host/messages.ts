import type { Space } from './space.js';

export interface WorkerStart {
  space: Space;
  address: string;
  idleDays: number;
  seconds: number;
  engineMemory: number;
  memory: number;
}

export type WorkerNote = { ready: true } | { over: 'time' | 'memory' } | { running: number | undefined };

// ends an overlong call. unlike a cancel, it still answers with what it has.
export interface TimeIsUp { late: number }

export const rightsKey = 'rzweb/rights';
