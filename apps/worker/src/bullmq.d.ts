declare module 'bullmq' {
  export class Worker<T = any> {
    constructor(
      queueName: string,
      processor: (job: any) => Promise<any>,
      options?: any,
    );
    on(event: string, listener: (...args: any[]) => void): this;
    close(): Promise<void>;
    waitUntilReady(): Promise<void>;
  }

  export class Queue {
    constructor(name: string, options?: any);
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

  export interface Job<T = any> {
    data: T;
  }
}