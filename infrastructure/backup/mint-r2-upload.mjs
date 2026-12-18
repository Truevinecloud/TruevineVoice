import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

const APPROVED_BUCKET = 'truevinevoice-prod-backups';
const APPROVED_KEY_PREFIX = 'prod/postgres';
const APPROVED_CONFIG_PREFIX = 'prod/config';

try {
  const settings = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const { accountId, accessKeyId, secretAccessKey, bucket, endpoint, keyPrefix, configPrefix } =
    settings;
  const stamp = process.env.SSH_ORIGINAL_COMMAND;
  const fields = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(stamp ?? '');
  if (!fields) throw new Error();
  const [, y, m, d, hh, mm, ss] = fields;
  const iso = `${y}-${m}-${d}T${hh}:${mm}:${ss}.000Z`;
  const start = new Date(iso);
  const now = Math.floor(Date.now() / 1000);
  const age = now - Math.floor(start.getTime() / 1000);
  if (start.toISOString() !== iso || age < -60 || age > 6 * 3600) throw new Error();
  const url = new URL(endpoint);
  if (
    !/^[0-9a-f]{32}$/.test(accountId) ||
    url.origin !== endpoint ||
    url.protocol !== 'https:' ||
    ![accountId, `${accountId}.eu`, `${accountId}.us`, `${accountId}.fedramp`].some(
      (host) => url.hostname === `${host}.r2.cloudflarestorage.com`,
    ) ||
    bucket !== APPROVED_BUCKET ||
    keyPrefix !== APPROVED_KEY_PREFIX ||
    configPrefix !== APPROVED_CONFIG_PREFIX ||
    ![accessKeyId, secretAccessKey, bucket, keyPrefix, configPrefix].every(
      (value) => typeof value === 'string' && value.length > 0,
    )
  ) {
    throw new Error();
  }

  const expires = now + 3600;
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const payload = encode({
    bucket,
    actions: ['PutObject', 'GetObject'],
    paths: {
      prefixPaths: [],
      objectPaths: [
        `${keyPrefix}/${stamp}.dump.age`,
        `${keyPrefix}/${stamp}.manifest.json.age`,
        `${configPrefix}/config-${stamp}.tar.gz.age`,
      ],
    },
    sub: accountId,
    iss: accessKeyId,
    aud: url.host,
    iat: now,
    exp: expires,
  });
  const message = `${header}.${payload}`;
  const signature = createHmac('sha256', secretAccessKey).update(message).digest('base64url');
  const jwt = `${message}.${signature}`;
  process.stdout.write(
    JSON.stringify({
      Version: 1,
      AccessKeyId: accessKeyId,
      SecretAccessKey: createHash('sha256').update(jwt).digest('hex'),
      SessionToken: Buffer.from(`jwt/${jwt}`).toString('base64'),
      Expiration: new Date(expires * 1000).toISOString(),
    }),
  );
} catch {
  process.stderr.write('R2 signing request rejected\n');
  process.exitCode = 1;
}
