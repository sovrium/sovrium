/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Upgrade-Path Idempotency (cross-version schema re-initialization)
 *
 * Source: src/domain/models/migrations/
 *
 * Regression guarantee: booting a NEW Sovrium version over a database a PRIOR version provisioned
 * must not crash at startup on a pre-existing single-field unique constraint.
 *
 * A version upgrade changes the schema checksum, which runs a full migration over the existing
 * tables. A table with NO structural change needs no statement, and must not be rebuilt for that:
 * a rebuild's temp table would ask for the LIVE table's constraint name
 * (`newsletter_signups_email_key`).
 *
 * These specs reproduce the upgrade path by booting the SAME per-test database twice: first with
 * the prior-version config (which provisions the unique constraint), then with a later-version
 * config where the constrained table is byte-identical but the app has grown a second table — so
 * the checksum differs and a full migration runs (precedent: MIGRATION-CHECKSUM-004, "minor
 * schema changes trigger re-migration"). See US-MIGRATIONS-UPGRADE-PATH-IDEMPOTENCY, DEC-063.
 */

// A newsletter-capture table: a single-field `unique` email is what the initial
// boot turns into `newsletter_signups_email_key` — a UNIQUE constraint up to
// 0.37, a unique index over live records since (DEC-525).
const newsletterSignups = {
  id: 1,
  name: 'newsletter_signups',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true, unique: true },
    { id: 2, name: 'source', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all' } as const,
}

// A second table the later app version adds. Its only role here is to change the
// overall schema checksum so the upgrade boot runs a FULL migration over the
// (unchanged) newsletter_signups table instead of taking the fast-path skip.
const feedback = {
  id: 2,
  name: 'feedback',
  fields: [
    { id: 1, name: 'message', type: 'long-text' as const, required: true },
    { id: 2, name: 'rating', type: 'integer' as const },
  ],
  permissions: { read: 'all' } as const,
}

test.describe('US-MIGRATIONS-UPGRADE-PATH-IDEMPOTENCY: Idempotent schema re-initialization across version upgrades', () => {
  test(
    'MIGRATION-UPGRADE-PATH-001: should start without crashing when a later version re-initializes over a table with a pre-existing unique constraint',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a prior version provisioned newsletter_signups, creating the
      // Postgres UNIQUE constraint newsletter_signups_email_key from the
      // single-field `unique` email.
      await startServerWithSchema({ name: 'website', tables: [newsletterSignups] })

      // WHEN: a later version boots — newsletter_signups is byte-identical, but
      // the app added a second table, so the schema checksum differs and a full
      // migration runs over the existing (unchanged) newsletter_signups table.
      await startServerWithSchema({ name: 'website', tables: [newsletterSignups, feedback] })

      // THEN: the upgrade boot completed — schema initialization did NOT crash
      // re-creating the pre-existing newsletter_signups_email_key constraint, and
      // the table is still present and queryable.
      const present = await executeQuery(
        `SELECT to_regclass('public.newsletter_signups') IS NOT NULL AS present`
      )
      expect(present.present).toBe(true)
    }
  )

  test(
    'MIGRATION-UPGRADE-PATH-002: should preserve prior-version data and keep the pre-existing unique constraint enforced after an upgrade boot',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the prior version provisioned the table and captured a subscriber.
      await startServerWithSchema({ name: 'website', tables: [newsletterSignups] })
      await executeQuery(
        `INSERT INTO newsletter_signups (email, source) VALUES ('alice@example.com', 'footer')`
      )

      // WHEN: the upgrade boot runs a full migration over the unchanged table.
      await startServerWithSchema({ name: 'website', tables: [newsletterSignups, feedback] })

      // THEN: the subscriber written under the prior version survived the upgrade.
      const row = await executeQuery(
        `SELECT email FROM newsletter_signups WHERE email = 'alice@example.com'`
      )
      expect(row.email).toBe('alice@example.com')

      // AND: the unique constraint is still enforced — a duplicate email is rejected.
      await expect(
        executeQuery(`INSERT INTO newsletter_signups (email) VALUES ('alice@example.com')`)
      ).rejects.toThrow(/duplicate key value|unique constraint/i)
    }
  )

  test(
    'MIGRATION-UPGRADE-PATH-003: should keep exactly one unique index over live records in the catalog after re-initializing over it',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the prior version created the UNIQUE constraint newsletter_signups_email_key.
      await startServerWithSchema({ name: 'website', tables: [newsletterSignups] })

      // WHEN: the upgrade boot re-initializes over the existing constraint.
      await startServerWithSchema({ name: 'website', tables: [newsletterSignups, feedback] })

      // THEN: the re-initialization is catalog-idempotent — exactly one unique
      // index named newsletter_signups_email_key remains (not dropped, not
      // duplicated by a temp-table recreate), partial over live records.
      const result = await executeQuery(
        `SELECT (SELECT count(*)::int FROM pg_indexes WHERE indexname = 'newsletter_signups_email_key' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)') AS n, (SELECT count(*)::int FROM pg_constraint WHERE conrelid = 'public.newsletter_signups'::regclass AND contype = 'u') AS constraints`
      )
      expect(Number(result.n)).toBe(1)
      // AND: it is the partial index over live records — no table-level UNIQUE
      // constraint is left beside it (DEC-525)
      expect(Number(result.constraints)).toBe(0)
    }
  )

  // ============================================================================
  // @regression — consolidated upgrade workflow (one two-boot sequence covering
  // all three acceptance criteria above).
  // ============================================================================
  test(
    'MIGRATION-UPGRADE-PATH-REGRESSION: operator upgrades over a live database and the unchanged unique-constraint table survives intact',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the prior version provisioned newsletter_signups and captured a subscriber.
      await startServerWithSchema({ name: 'website', tables: [newsletterSignups] })
      await executeQuery(
        `INSERT INTO newsletter_signups (email, source) VALUES ('alice@example.com', 'footer')`
      )

      await test.step('MIGRATION-UPGRADE-PATH-001: upgrade boot re-initializes over the pre-existing constraint without crashing', async () => {
        // WHEN: a later version (grown by one table → different checksum → full
        // migration) boots over the unchanged newsletter_signups table.
        await startServerWithSchema({ name: 'website', tables: [newsletterSignups, feedback] })

        // THEN: the boot completed and the table is still present.
        const present = await executeQuery(
          `SELECT to_regclass('public.newsletter_signups') IS NOT NULL AS present`
        )
        expect(present.present).toBe(true)
      })

      await test.step('MIGRATION-UPGRADE-PATH-002: prior data survives and the unique constraint stays enforced', async () => {
        const row = await executeQuery(
          `SELECT email FROM newsletter_signups WHERE email = 'alice@example.com'`
        )
        expect(row.email).toBe('alice@example.com')

        await expect(
          executeQuery(`INSERT INTO newsletter_signups (email) VALUES ('alice@example.com')`)
        ).rejects.toThrow(/duplicate key value|unique constraint/i)
      })

      await test.step('MIGRATION-UPGRADE-PATH-003: exactly one unique index over live records remains in the catalog', async () => {
        const result = await executeQuery(
          `SELECT (SELECT count(*)::int FROM pg_indexes WHERE indexname = 'newsletter_signups_email_key' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)') AS n, (SELECT count(*)::int FROM pg_constraint WHERE conrelid = 'public.newsletter_signups'::regclass AND contype = 'u') AS constraints`
        )
        expect(Number(result.n)).toBe(1)
        expect(Number(result.constraints)).toBe(0)
      })
    }
  )
})
