import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import {
  assertIndependentApproval,
  assertIndependentReviewRecordManifest,
  assertIndependentReviewRecordProvenance,
  assertReviewRecordMatchesApproval,
  independentApprovals,
  isIndependentReviewRecordOnly,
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
    expect(
      isIndependentReviewRecordOnly([
        { filename: 'infrastructure/independent-migration-reviews.json' },
      ]),
    ).toBe(true);
    expect(
      isIndependentReviewRecordOnly([
        { filename: 'infrastructure/independent-migration-reviews.json' },
        { filename: 'docs/release/migration-governance-remediation.md' },
      ]),
    ).toBe(false);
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
      recordPr: 400,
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

  it('requires a separate record PR so adding provenance cannot stale the source approval', () => {
    const record = {
      migration: '20261220090000_campaign_activation_idempotency',
      recordPr: 400,
      reviewPr: 358,
    };
    expect(
      assertIndependentReviewRecordManifest(
        {
          requiredMigrations: [record.migration],
          reviews: [record],
        },
        400,
      ),
    ).toEqual([record]);
    expect(() =>
      assertIndependentReviewRecordManifest(
        {
          requiredMigrations: [record.migration],
          reviews: [{ ...record, recordPr: 358 }],
        },
        358,
      ),
    ).toThrow('different source review PR');
  });

  it('verifies the source approval while the record PR has a different head', async () => {
    const sourceHead = 'a'.repeat(40);
    const recordHead = 'b'.repeat(40);
    const sql = 'ALTER TABLE example ADD COLUMN reviewed BOOLEAN;';
    const sqlHash = createHash('sha256').update(sql).digest('hex').toUpperCase();
    const approvedReview = {
      ...reviewer,
      body: `${reviewer.body} Reviewed SQL SHA-256: ${sqlHash}`,
    };
    const record = {
      status: 'approved',
      migration: '20261220090000_campaign_activation_idempotency',
      sqlSha256: sqlHash,
      reviewedCommit: sourceHead,
      reviewPr: 358,
      recordPr: 400,
      reviewId: approvedReview.id,
      reviewer: 'reviewer',
      approvedAt: approvedReview.submitted_at,
      reviewBodySha256: createHash('sha256')
        .update(approvedReview.body)
        .digest('hex')
        .toUpperCase(),
    };
    const manifest = {
      requiredMigrations: [record.migration],
      reviews: [record],
    };
    const repository = 'Truevinecloud/TruevineVoice';
    const responses = new Map([
      [
        `/repos/${repository}/contents/infrastructure/independent-migration-reviews.json?ref=${recordHead}`,
        manifest,
      ],
      [
        `/repos/${repository}/pulls/358`,
        { number: 358, user: { login: 'author' }, head: { sha: sourceHead } },
      ],
      [
        `/repos/${repository}/contents/packages/database/prisma/migrations/${record.migration}/migration.sql?ref=${sourceHead}`,
        sql,
      ],
      [`/repos/${repository}/pulls/358/reviews?per_page=100&page=1`, [approvedReview]],
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input) => {
        const value = responses.get(String(input).replace('https://api.github.com', ''));
        if (value === undefined) return new Response('', { status: 404 });
        const content =
          typeof value === 'string'
            ? Buffer.from(value).toString('base64')
            : Buffer.from(JSON.stringify(value)).toString('base64');
        if (String(input).includes('/contents/')) {
          return new Response(JSON.stringify({ type: 'file', content }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify(value), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );
    try {
      await expect(
        assertIndependentReviewRecordProvenance(
          repository,
          { number: 400, user: { login: 'record-author' }, head: { sha: recordHead } },
          [{ filename: 'infrastructure/independent-migration-reviews.json' }],
          'token',
        ),
      ).resolves.toEqual([record]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
