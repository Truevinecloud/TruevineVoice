import { Queue } from 'bullmq';
import IORedis from 'ioredis';

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error('REDIS_URL missing');

const queueNames = (process.env.QUEUE_NAMES || `${process.env.CAMPAIGN_EXECUTION_QUEUE_NAME || 'campaign-execution'},voice-callback-receipts`)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const connection = new IORedis(redisUrl, { maxRetriesPerRequest: 1 });
const result = [];

try {
  for (const name of queueNames) {
    const queue = new Queue(name, { connection });
    try {
      const counts = await queue.getJobCounts('waiting', 'delayed', 'active', 'failed', 'prioritized', 'paused', 'waiting-children');
      result.push({ queue: name, ...counts });
    } finally {
      await queue.close();
    }
  }
  // eslint-disable-next-line no-console -- CLI script output
  console.log(JSON.stringify({ ok: true, queues: result }));
} finally {
  await connection.quit();
}
