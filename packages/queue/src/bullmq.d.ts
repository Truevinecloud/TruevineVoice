// Properly typed declarations for bullmq
// Only includes the types actually used by the codebase

declare module 'bullmq' {
  export interface QueueOptions {
    connection?: RedisOptions | Redis;
    defaultJobOptions?: JobOptions;
    prefix?: string;
    limiter?: RateLimiter;
    settings?: QueueSettings;
    streams?: StreamsOptions;
  }

  export interface JobOptions {
    attempts?: number;
    backoff?: BackoffOptions;
    delay?: number;
    jobId?: string | number;
    lifespan?: number;
    removeOnComplete?: boolean | number;
    removeOnFail?: boolean | number;
    priority?: number;
    repeat?: RepeatOptions;
    [key: string]: unknown;
  }

  export interface BackoffOptions {
    type: 'fixed' | 'exponential';
    delay: number;
  }

  export interface RepeatOptions {
    every?: number;
    cron?: string;
    tz?: string;
    startDate?: Date | string | number;
    endDate?: Date | string | number;
    limit?: number;
    count?: number;
  }

  export interface RateLimiter {
    max: number;
    duration: number;
  }

  export interface QueueSettings {
    lockDuration?: number;
    stalledInterval?: number;
    maxStalledCount?: number;
    guardInterval?: number;
    drainDelay?: number;
    lockRenewTime?: number;
  }

  export interface StreamsOptions {
    events?: {
      maxLen?: number;
    };
  }

  export interface RedisOptions {
    host?: string;
    port?: number;
    url?: string;
    lazyConnect?: boolean;
    maxRetriesPerRequest?: number | null;
    enableReadyCheck?: boolean;
    enableOfflineQueue?: boolean;
    retryStrategy?: (times: number) => number | null;
    connectionName?: string;
    family?: number;
    [key: string]: unknown;
  }

  export interface WorkerOptions {
    connection?: RedisOptions | Redis;
    concurrency?: number;
    limiter?: RateLimiter;
    lockDuration?: number;
    stalledInterval?: number;
    maxStalledCount?: number;
    settings?: QueueSettings;
    autorun?: boolean;
    drainDelay?: number;
    removeOnComplete?: boolean | number;
    removeOnFail?: boolean | number;
  }

  export interface Job<Data = unknown, Result = unknown, Name extends string = string> {
    id?: string | number;
    name: Name;
    data: Data;
    opts: JobOptions;
    progress: number;
    returnvalue: Result;
    attemptsMade: number;
    timestamp: number;
    processedOn?: number;
    finishedOn?: number;
    failedReason?: string;
    stacktrace?: string[];
    updateProgress(progress: number): Promise<void>;
    updateData(data: Data): Promise<void>;
    log(row: string): Promise<number>;
    moveToCompleted(returnvalue: Result, replace?: boolean): Promise<void>;
    moveToFailed(err: Error): Promise<void>;
    remove(): Promise<void>;
    retry(): Promise<void>;
    promote(): Promise<void>;
    changePriority(priority: number): Promise<void>;
    discard(): Promise<void>;
  }

  export interface Queue<Data = unknown, Name extends string = string> {
    name: string;
    client: unknown;
    opts: QueueOptions;
    add(name: Name, data: Data, opts?: JobOptions): Promise<Job<Data>>;
    addBulk(jobs: Array<{ name: Name; data: Data; opts?: JobOptions }>): Promise<Array<Job<Data>>>;
    getJob(jobId: string | number): Promise<Job<Data> | undefined>;
    getJobs(jobIds: Array<string | number>): Promise<Array<Job<Data>>>;
    getJobCounts(): Promise<Record<string, number>>;
    getWaiting(start: number, end: number): Promise<Array<Job<Data>>>;
    getActive(start: number, end: number): Promise<Array<Job<Data>>>;
    getDelayed(start: number, end: number): Promise<Array<Job<Data>>>;
    getCompleted(start: number, end: number): Promise<Array<Job<Data>>>;
    getFailed(start: number, end: number): Promise<Array<Job<Data>>>;
    close(): Promise<void>;
    pause(): Promise<void>;
    resume(): Promise<void>;
    drain(): Promise<void>;
    clean(grace: number, limit?: number, type?: 'completed' | 'failed'): Promise<Array<string | number>>;
    on(event: string, listener: (...args: unknown[]) => void): this;
    off(event: string, listener: (...args: unknown[]) => void): this;
  }

  export interface WorkerInterface<_Data = unknown, _Result = unknown, _Name extends string = string> {
    name: string;
    opts: WorkerOptions;
    close(): Promise<void>;
    on(event: 'completed' | 'failed' | 'error' | 'stalled' | 'progress' | 'drained', listener: (...args: unknown[]) => void): this;
    off(event: string, listener: (...args: unknown[]) => void): this;
    waitUntilReady(): Promise<void>;
    run(): Promise<void>;
    pause(): Promise<void>;
    resume(): Promise<void>;
  }

  /* eslint-disable @typescript-eslint/no-unsafe-declaration-merging -- False positive: no interface named Queue exists in this module */
  export class Queue<Data = unknown, Name extends string = string> {
    constructor(name: string, opts?: QueueOptions);
    name: string;
    client: unknown;
    opts: QueueOptions;
    add(name: Name, data: Data, opts?: JobOptions): Promise<Job<Data>>;
    addBulk(jobs: Array<{ name: Name; data: Data; opts?: JobOptions }>): Promise<Array<Job<Data>>>;
    getJob(jobId: string | number): Promise<Job<Data> | undefined>;
    getJobs(jobIds: Array<string | number>): Promise<Array<Job<Data>>>;
    getJobCounts(): Promise<Record<string, number>>;
    getWaiting(start: number, end: number): Promise<Array<Job<Data>>>;
    getActive(start: number, end: number): Promise<Array<Job<Data>>>;
    getDelayed(start: number, end: number): Promise<Array<Job<Data>>>;
    getCompleted(start: number, end: number): Promise<Array<Job<Data>>>;
    getFailed(start: number, end: number): Promise<Array<Job<Data>>>;
    close(): Promise<void>;
    pause(): Promise<void>;
    resume(): Promise<void>;
    drain(): Promise<void>;
    clean(grace: number, limit?: number, type?: 'completed' | 'failed'): Promise<Array<string | number>>;
    on(event: string, listener: (...args: unknown[]) => void): this;
    off(event: string, listener: (...args: unknown[]) => void): this;
  }
  /* eslint-enable @typescript-eslint/no-unsafe-declaration-merging */

  export class Worker<Data = unknown, Result = unknown, _Name extends string = string> {
    constructor(name: string, processor: (job: Job<Data>) => Promise<Result>, opts?: WorkerOptions);
    name: string;
    opts: WorkerOptions;
    close(): Promise<void>;
    on(event: 'completed' | 'failed' | 'error' | 'stalled' | 'progress' | 'drained', listener: (...args: unknown[]) => void): this;
    off(event: string, listener: (...args: unknown[]) => void): this;
    waitUntilReady(): Promise<void>;
    run(): Promise<void>;
    pause(): Promise<void>;
    resume(): Promise<void>;
  }
}