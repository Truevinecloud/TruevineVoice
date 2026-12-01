declare module 'bullmq' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  export class Worker<T = unknown> {
    constructor(
      queueName: string,
      processor: (job: unknown) => Promise<unknown>,
      options?: unknown,
    );
    on(event: string, listener: (...args: unknown[]) => void): this;
    close(): Promise<void>;
    waitUntilReady(): Promise<void>;
  }

  export class Queue {
    constructor(name: string, options?: unknown);
    name: string;
    getWaiting(start: number, end: number): Promise<Array<{ readonly timestamp?: number }>>;
    getActive(start: number, end: number): Promise<Array<{ readonly timestamp?: number; readonly attemptsMade?: number }>>;
    getJobCounts(): Promise<Record<string, number>>;
    getWaitingCount?(): Promise<number>;
    getActiveCount?(): Promise<number>;
    getDelayedCount?(): Promise<number>;
    getFailedCount?(): Promise<number>;
    close(): Promise<void>;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  export interface Job<T = unknown> {
    data: T;
  }
}