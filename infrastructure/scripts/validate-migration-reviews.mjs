import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  allPages,
  assertIndependentApproval,
  assertReviewRecordMatchesApproval,
  githubJson,
  sha256Upper,
} from './migration-review-pr.mjs';

function localManifest(directory) {
  const path = join(directory, 'infrastructure/independent-migration-reviews.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  if (
    !Array.isArray(manifest.requiredMigrations) ||
    manifest.requiredMigrations.some((name) => typeof name !== 'string') ||
    !Array.isArray(manifest.reviews)
  ) {
    throw new Error(
      'infrastructure/independent-migration-reviews.json must list requiredMigrations and reviews arrays',
    );
  }
  return manifest;
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY;
  const releaseSha = process.argv[2];
  const directory = process.cwd();
  if (!token || !repository || !/^[0-9a-f]{40}$/.test(releaseSha ?? '')) {
    throw new Error('GITHUB_TOKEN, GITHUB_REPOSITORY and a full release SHA are required');
  }

  const { requiredMigrations, reviews } = localManifest(directory);
  const byMigration = new Map();
  for (const review of reviews) {
    if (!review || typeof review !== 'object' || typeof review.migration !== 'string') {
      throw new Error('Migration review records must contain a migration name');
    }
    if (byMigration.has(review.migration)) {
      throw new Error(`Duplicate independent migration review record: ${review.migration}`);
    }
    if (!requiredMigrations.includes(review.migration)) {
      throw new Error(`Migration review record is not required: ${review.migration}`);
    }
    byMigration.set(review.migration, review);
  }

  for (const migration of requiredMigrations) {
    const record = byMigration.get(migration);
    if (!record) {
      throw new Error(`Independent migration review record missing: ${migration}`);
    }
    const sql = readFileSync(
      join(directory, 'packages/database/prisma/migrations', migration, 'migration.sql'),
    );
    const expected = sha256Upper(sql);
    const pullRequest = await githubJson(
      `/repos/${repository}/pulls/${record.reviewPr}`,
      token,
    );
    if (!pullRequest.merged_at) {
      throw new Error(`Independent migration review PR is not merged: ${record.reviewPr}`);
    }
    if (pullRequest.head?.sha !== record.reviewedCommit) {
      throw new Error(`Independent migration review PR head changed: ${record.reviewPr}`);
    }
    const files = await allPages(
      `/repos/${repository}/pulls/${record.reviewPr}/files`,
      token,
    );
    if (
      !files.some(
        (file) => file.filename === 'infrastructure/independent-migration-reviews.json',
      )
    ) {
      throw new Error(`Review PR does not contain the durable review record: ${record.reviewPr}`);
    }
    const reviews = await allPages(
      `/repos/${repository}/pulls/${record.reviewPr}/reviews`,
      token,
    );
    const approvals = assertIndependentApproval(pullRequest, reviews, [expected]);
    assertReviewRecordMatchesApproval(
      record,
      approvals,
      record.reviewPr,
      record.reviewedCommit,
      sql,
    );
  }
  process.stdout.write(
    `Independent migration review provenance verified for ${requiredMigrations.length} migration(s) at ${releaseSha}.\n`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
