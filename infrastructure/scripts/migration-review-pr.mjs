import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const REVIEW_PATHS = [
  'packages/database/prisma/migrations/',
  'infrastructure/migrations-reviewed.json',
  'infrastructure/independent-migration-reviews.json',
  'infrastructure/scripts/migration-review-pr.',
  'infrastructure/scripts/validate-migration-reviews.',
  '.github/workflows/migration-review.yml',
  '.github/workflows/deploy.yml',
  'docs/release/migration-governance-remediation.md',
];

export const REVIEW_CHECKLIST_TERMS = [
  'sql semantics',
  'prisma parity',
  'organization-scoped uniqueness',
  'expand/contract compatibility',
  'lock impact',
  'failure handling',
  'backup/recovery',
  'rollback limitations',
];

export function isMigrationReviewPath(path) {
  return REVIEW_PATHS.some((prefix) => path === prefix || path.startsWith(prefix));
}

export function requiresMigrationReview(files) {
  return files.some((file) => isMigrationReviewPath(file.filename ?? file));
}

export function sha256Upper(value) {
  return createHash('sha256').update(value).digest('hex').toUpperCase();
}

function reviewBodyCovers(body, expectedSqlHashes) {
  const normalized = String(body ?? '').toLowerCase();
  return (
    REVIEW_CHECKLIST_TERMS.every((term) => normalized.includes(term)) &&
    expectedSqlHashes.every((hash) => normalized.includes(hash.toLowerCase()))
  );
}

export function independentApprovals(pullRequest, reviews, expectedSqlHashes = []) {
  const author = pullRequest.user?.login;
  const headSha = pullRequest.head?.sha;
  return reviews
    .filter(
      (review) =>
        review.state === 'APPROVED' &&
        review.user?.login &&
        review.user.login !== author &&
        review.user.type !== 'Bot' &&
        review.commit_id === headSha,
    )
    .filter((review) => reviewBodyCovers(review.body, expectedSqlHashes));
}

export function assertIndependentApproval(pullRequest, reviews, expectedSqlHashes = []) {
  const approvals = independentApprovals(pullRequest, reviews, expectedSqlHashes);
  if (approvals.length === 0) {
    const hashes =
      expectedSqlHashes.length > 0
        ? ` and the exact SQL hash(es) ${expectedSqlHashes.join(', ')}`
        : '';
    throw new Error(
      `Migration changes require an APPROVED review by someone other than ${pullRequest.user?.login ?? 'the PR author'} on head ${pullRequest.head?.sha}, with the full checklist${hashes}.`,
    );
  }
  return approvals;
}

export function assertReviewRecordMatchesApproval(record, approvals, pullNumber, headSha, sql) {
  if (!record || typeof record !== 'object') {
    throw new Error('migration review record must be an object');
  }
  if (record.reviewPr !== pullNumber || record.reviewedCommit !== headSha) {
    throw new Error('migration review record is not bound to this pull request and head commit');
  }
  const approval = approvals.find(
    (review) =>
      review.id === record.reviewId &&
      review.user?.login === record.reviewer &&
      review.commit_id === record.reviewedCommit,
  );
  if (!approval) {
    throw new Error('migration review record is not bound to an independent approval');
  }
  const expected = sha256Upper(sql);
  if (record.sqlSha256 !== expected) {
    throw new Error(`migration review record SQL checksum does not match: expected ${expected}`);
  }
  if (record.reviewBodySha256 !== sha256Upper(approval.body ?? '')) {
    throw new Error('migration review record body checksum does not match the approved review');
  }
  if (record.status !== 'approved' || approval.state !== 'APPROVED') {
    throw new Error('migration review record status must be approved');
  }
  if (
    typeof record.approvedAt !== 'string' ||
    Number.isNaN(Date.parse(record.approvedAt)) ||
    record.approvedAt !== approval.submitted_at
  ) {
    throw new Error('migration review record approvedAt must equal the GitHub approval timestamp');
  }
  return approval;
}

export async function githubJson(path, token) {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!response.ok) throw new Error(`GitHub API request failed: ${response.status}`);
  return response.json();
}

export async function allPages(path, token) {
  const result = [];
  for (let page = 1; ; page += 1) {
    const current = await githubJson(
      `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`,
      token,
    );
    result.push(...current);
    if (current.length < 100) return result;
  }
}

function contentsPath(path) {
  return path
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

async function readGithubFile(repository, path, ref, token) {
  const response = await githubJson(
    `/repos/${repository}/contents/${contentsPath(path)}?ref=${encodeURIComponent(ref)}`,
    token,
  );
  if (!response || response.type !== 'file' || typeof response.content !== 'string') {
    throw new Error(`GitHub file is not a regular file: ${path}`);
  }
  return Buffer.from(response.content.replace(/\s/g, ''), 'base64');
}

function migrationSqlPath(name) {
  return `packages/database/prisma/migrations/${name}/migration.sql`;
}

function changedMigrationSqlPaths(files) {
  return files
    .map((file) => file.filename ?? file)
    .filter((path) => /^packages\/database\/prisma\/migrations\/[^/]+\/migration\.sql$/.test(path));
}

export async function expectedMigrationSqlHashes(repository, pullRequest, files, token) {
  const paths = new Set(changedMigrationSqlPaths(files));
  const changedPaths = files.map((file) => file.filename ?? file);
  if (
    changedPaths.includes('infrastructure/independent-migration-reviews.json') ||
    changedPaths.includes('infrastructure/migrations-reviewed.json')
  ) {
    const manifest = JSON.parse(
      (
        await readGithubFile(
          repository,
          'infrastructure/independent-migration-reviews.json',
          pullRequest.head.sha,
          token,
        )
      ).toString('utf8'),
    );
    for (const migration of manifest.requiredMigrations ?? []) {
      if (typeof migration === 'string') paths.add(migrationSqlPath(migration));
    }
  }
  const hashes = [];
  for (const path of paths) {
    const sql = await readGithubFile(repository, path, pullRequest.head.sha, token);
    hashes.push({ path, sha256: sha256Upper(sql) });
  }
  return hashes;
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY;
  const pullNumber = process.env.PR_NUMBER;
  if (!token || !repository || !/^\d+$/.test(pullNumber ?? '')) {
    throw new Error('GITHUB_TOKEN, GITHUB_REPOSITORY and PR_NUMBER are required');
  }
  const pullRequest = await githubJson(`/repos/${repository}/pulls/${pullNumber}`, token);
  const files = await allPages(`/repos/${repository}/pulls/${pullNumber}/files`, token);
  if (!requiresMigrationReview(files)) {
    process.stdout.write('No migration review paths changed.\n');
    return;
  }
  const reviews = await allPages(`/repos/${repository}/pulls/${pullNumber}/reviews`, token);
  const expected = await expectedMigrationSqlHashes(repository, pullRequest, files, token);
  const approvals = assertIndependentApproval(
    pullRequest,
    reviews,
    expected.map(({ sha256 }) => sha256),
  );
  process.stdout.write(
    `Independent migration review gate passed with review ${approvals[0].id} by ${approvals[0].user.login} on ${pullRequest.head.sha}. Reviewed SQL: ${expected.map(({ path, sha256 }) => `${path}=${sha256}`).join(', ') || 'none'}.\n`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
