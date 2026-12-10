// Type declarations for BullMQ v6
// BullMQ does not publish @types/bullmq, so we declare the module ourselves.

declare module 'bullmq' {
  import type { RedisOptions, Redis } from 'ioredis';

  export interface JobOptions {
    attempts?: number;
    backoff?: number | BackoffOptions;
    delay?: number;
    priority?: number;
    removeOnComplete?: boolean | number;
    removeOnFail?: boolean | number;
    jobId?: string | number;
    [key: string]: unknown;
  }

  export interface BackoffOptions {
    type: 'fixed' | 'exponential';
    delay: number;
  }

  export interface QueueOptions {
    connection: RedisOptions | Redis | RedisConnectionClient | Record<string, unknown>;
    defaultJobOptions?: JobOptions;
    limiter?: RateLimiterOptions;
    prefix?: string;
    [key: string]: unknown;
  }

  export interface RedisConnectionClient {
    connect(): Promise<void>;
    duplicate(): Redis;
    [key: string]: unknown;
  }

  export interface RateLimiterOptions {
    max: number;
    duration: number;
  }

  export interface WorkerOptions {
    connection: RedisOptions | Redis | RedisConnectionClient | Record<string, unknown>;
    concurrency?: number;
    limiter?: RateLimiterOptions;
    prefix?: string;
    [key: string]: unknown;
  }

  export interface FlowProducerOptions {
    connection: RedisOptions | Redis | RedisConnectionClient;
  }

  export interface FlowJobOptions {
    name: string;
    data: unknown;
    queueName: string;
    children?: FlowJobOptions[];
  }

  export interface Job<T = unknown, R = unknown, N extends string = string> {
    id: string | undefined;
    name: N;
    data: T;
    opts: JobOptions;
    progress: number | object;
    returnvalue: R | null;
    failedReason: string | null;
    attemptsMade: number;
    timestamp: number;
    stacktrace: string[];
  }

  export type Processor<T = unknown, R = unknown, N extends string = string> = (
    job: Job<T, R, N>,
  ) => Promise<R>;

  export class Queue<T = unknown, R = unknown, N extends string = string> {
    constructor(name: string, options?: QueueOptions);
    readonly name: string;
    add(name: N, data: T, options?: JobOptions): Promise<Job<T, R, N> | undefined>;
    addBulk(jobs: Array<{ name: N; data: T; opts?: JobOptions }>): Promise<Array<Job<T, R, N> | undefined>>;
    close(): Promise<void>;
    on(event: string, listener: (...args: unknown[]) => void): this;
    // Add other methods as needed
  }

  export class Worker<T = unknown, R = unknown, N extends string = string> {
    constructor(name: string, processor: Processor<T, R, N>, options?: WorkerOptions);
    on(event: string, listener: (...args: unknown[]) => void): this;
    close(): Promise<void>;
    // Add other methods as needed
  }

  export class FlowProducer {
    constructor(options: FlowProducerOptions);
    add(options: FlowJobOptions): Promise<Job[]>;
    close(): Promise<void>;
  }

  export function isWorker(job: unknown): job is Worker;
}
