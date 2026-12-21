import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  assertIndependentApproval,
  assertReviewRecordMatchesApproval,
  independentApprovals,
  isMigrationReviewPath,
  requiresMigrationReview,
} from './migration-review-pr.mjs';

const head = 'a'.repeat(40);
const pullRequest = { user: { login: 'author' }, head: { sha: head } };
const reviewer = {
  id: 42,
  state: 'APPROVED',
  user: { login: 'reviewer' },
  commit_id: head,
  type: 'User',
  body: [
    'SQL semantics; Prisma parity; organization-scoped uniqueness;',
    'expand/contract compatibility; lock impact; failure handling;',
    'backup/recovery; rollback limitations.',
  ].join(' '),
  submitted_at: '2026-12-21T00:00:00Z',
};

describe('independent migration review gate', () => {
  it('recognizes migration review paths and ignores unrelated paths', () => {
    expect(isMigrationReviewPath('packages/database/prisma/migrations/001/migration.sql')).toBe(
      true,
    );
    expect(isMigrationReviewPath('apps/web/src/page.tsx')).toBe(false);
    expect(requiresMigrationReview([{ filename: 'docs/README.md' }])).toBe(false);
  });

  it('requires approval from someone other than the pull request author on the current head', () => {
    expect(independentApprovals(pullRequest, [reviewer])).toEqual([reviewer]);
    expect(() =>
      assertIndependentApproval(pullRequest, [
        { ...reviewer, user: { login: 'author' } },
        { ...reviewer, commit_id: 'b'.repeat(40) },
      ]),
    ).toThrow('someone other than author');
  });

  it('requires the exact SQL checksum in the review body when one is expected', () => {
    const hash = 'B'.repeat(64);
    expect(independentApprovals(pullRequest, [reviewer], [hash])).toEqual([]);
    expect(
      independentApprovals(
        pullRequest,
        [{ ...reviewer, body: `${reviewer.body} Reviewed SQL SHA-256: ${hash}` }],
        [hash],
      ),
    ).toHaveLength(1);
  });

  it('binds a review record to the approved review and exact SQL checksum', () => {
    const sql = 'ALTER TABLE example ADD COLUMN reviewed BOOLEAN;';
    const record = {
      status: 'approved',
      migration: '20261220090000_campaign_activation_idempotency',
      sqlSha256: createHash('sha256').update(sql).digest('hex').toUpperCase(),
      reviewedCommit: head,
      reviewPr: 358,
      reviewId: reviewer.id,
      reviewer: 'reviewer',
      approvedAt: '2026-12-21T00:00:00Z',
      reviewBodySha256: createHash('sha256').update(reviewer.body).digest('hex').toUpperCase(),
    };
    expect(assertReviewRecordMatchesApproval(record, [reviewer], 358, head, sql)).toBe(reviewer);
    expect(() =>
      assertReviewRecordMatchesApproval(
        { ...record, sqlSha256: '0'.repeat(64) },
        [reviewer],
        358,
        head,
        sql,
      ),
    ).toThrow('SQL checksum');
  });
});
