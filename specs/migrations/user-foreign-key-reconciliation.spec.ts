/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'

// Stays on the spawned server: it boots SQLite, and in-process the first engine a worker boots stays bound to its repositories.

/**
 * E2E Tests for boot-time reconciliation of `type: 'user'` foreign-key actions
 *
 * Source: src/infrastructure/database/schema/user-foreign-key-reconciler.ts
 *         src/infrastructure/server/server.ts (`runDatabaseStartup`, post-schema)
 *
 * ── The rule ──────────────────────────────────────────────────────────────
 * The constraint of a `type: 'user'` field is `ON DELETE SET NULL`, so an
 * account whose id is assigned on ANOTHER author's record is erased whole and
 * the record stands. A database written by an older version may hold the
 * constraint without that action, so every boot reconciles it, on both engines
 * and whatever the config says: `generateSchemaChecksum` hashes only
 * `app.tables`, no engine version, and an upgrade with an unchanged config takes
 * the fast path of `resolveSkip`. No migration file of the engine can do it: app
 * tables are created at runtime from arbitrary `app.tables[]` config, so a
 * migration file can only name `auth.*` / `system.*` relations.
 *
 * ── Test shape ────────────────────────────────────────────────────────────
 * Each test boots the SAME per-test database twice. The first boot provisions
 * the table with the CURRENT constraint; the spec then rewrites that one
 * constraint to the older form. The second boot uses a BYTE-IDENTICAL config, so
 * the checksum matches and `resolveSkip` engages the fast path.
 *
 * Downgrading the constraint is dialect-specific and deliberately DERIVES the
 * old form from the live one rather than hardcoding DDL:
 *   - Postgres — one `ALTER TABLE … DROP CONSTRAINT …, ADD CONSTRAINT …` with the
 *     `ON DELETE` clause omitted, which is how an older release wrote it
 *     (defaulting to `NO ACTION`).
 *   - SQLite — SQLite has no `ALTER … DROP CONSTRAINT`, so the spec rebuilds the
 *     table the way an old binary would have created it: the live `CREATE TABLE`
 *     text minus ` ON DELETE SET NULL`, the rows copied across, and the table's
 *     own indexes and triggers re-created from their live DDL. It does NOT write
 *     `sqlite_master` through `PRAGMA writable_schema`: a SQLite running in
 *     defensive mode ignores that pragma and refuses the write with `table
 *     sqlite_master may not be modified`, which is what the harness's
 *     `node:sqlite` does on macOS (the system `libsqlite3`). The product-side
 *     repair cannot use the pragma either, for the same reason, and recreates the
 *     table.
 *
 * Two of these tests assert the outcome rather than the catalog: the purge
 * answers 200 and the account is gone.
 */

/**
 * The purge job is gated on an internal scheduler token so it can be triggered
 * deterministically from a test (mirrors specs/account/account-deletion.spec.ts).
 */
const purgeTriggerHeaders = {
  'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN,
}

/**
 * A table carrying a `type: 'user'` field — the shape whose generated foreign
 * key is the subject of this story. `created_by` is present so a record can be
 * authored by somebody OTHER than the person assigned on it, which is the only
 * way a record outlives the purge's `created_by = userId` sweep.
 */
const tickets = {
  id: 1,
  name: 'tickets',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'assigned_to', type: 'user' as const },
    { id: 3, name: 'created_by', type: 'created-by' as const },
  ],
}

/** The app config, byte-identical across both boots of every test. */
const appSchema = (name: string) =>
  ({
    name,
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [tickets],
  }) as const

/** `pg_constraint.confdeltype`: `'a'` = NO ACTION, `'n'` = SET NULL. */
const PG_NO_ACTION = 'a'
const PG_SET_NULL = 'n'

/** Read the ON DELETE action of the generated `tickets.assigned_to` key (PG). */
const PG_READ_ON_DELETE = `
  SELECT con.confdeltype AS on_delete
  FROM pg_constraint con
  JOIN pg_class cl ON cl.oid = con.conrelid
  JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
  WHERE con.contype = 'f'
    AND cl.relname = 'tickets'
    AND att.attname = 'assigned_to'`

/**
 * Rewrite the live key back to its older form: same name, same columns, no `ON
 * DELETE` clause at all — so Postgres defaults it to NO ACTION. One statement,
 * so the table is never left without the key.
 */
const PG_DOWNGRADE_CONSTRAINT = `
  ALTER TABLE tickets
    DROP CONSTRAINT tickets_assigned_to_fkey,
    ADD CONSTRAINT tickets_assigned_to_fkey
      FOREIGN KEY (assigned_to) REFERENCES auth."user"(id)`

/** Read the ON DELETE action of the same key on SQLite. */
const SQLITE_READ_ON_DELETE = `
  SELECT on_delete FROM pragma_foreign_key_list('tickets') WHERE "from" = 'assigned_to'`

/**
 * The statements that put `tickets` back in its older shape: the table as an
 * older release created it (the live `CREATE TABLE` text with ` ON DELETE SET
 * NULL` removed), holding the rows it held, with its indexes and triggers.
 * Everything is derived from the LIVE catalog, so it reproduces what an old
 * binary left on disk rather than guessing at it. Plain DDL only — nothing here
 * writes `sqlite_master`, which a defensive SQLite refuses.
 */
const sqliteDowngradeStatements = (
  liveDdl: string,
  dependentDdl: readonly string[]
): readonly string[] => [
  'PRAGMA foreign_keys = OFF',
  'ALTER TABLE tickets RENAME TO tickets__pre_fix',
  liveDdl.replaceAll(' ON DELETE SET NULL', ''),
  'INSERT INTO tickets SELECT * FROM tickets__pre_fix',
  'DROP TABLE tickets__pre_fix',
  ...dependentDdl,
  'PRAGMA foreign_keys = ON',
]

/** The live `CREATE TABLE tickets` text and the DDL of its indexes and triggers. */
const SQLITE_READ_TABLE_DDL = `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tickets'`
const SQLITE_READ_DEPENDENT_DDL = `
  SELECT sql FROM sqlite_master
  WHERE tbl_name = 'tickets' AND type IN ('index', 'trigger') AND sql IS NOT NULL
  ORDER BY type, name`

test.describe('US-MIGRATIONS-USER-FOREIGN-KEY-RECONCILIATION: an upgrade repairs user-field foreign keys', () => {
  test(
    'MIGRATION-USER-FK-RECONCILE-001: a boot with unchanged config corrects a user key whose delete action is not SET NULL (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a deployment provisioned by an older binary — the generated
      // `type: 'user'` key carries no referential action, so it is NO ACTION.
      await startServerWithSchema(appSchema('user-fk-reconcile-pg-catalog'))
      await executeQuery(PG_DOWNGRADE_CONSTRAINT)

      // GIVEN: the downgrade really landed. Positive control — without it the
      // assertion below would pass trivially against the fresh-boot constraint.
      const before = await executeQuery(PG_READ_ON_DELETE)
      expect(before.rows[0]?.['on_delete']).toBe(PG_NO_ACTION)

      // WHEN: the operator upgrades the binary WITHOUT touching their config. The
      // checksum is unchanged, so `resolveSkip` engages the fast path and
      // `executeMigrationSteps` never runs.
      await startServerWithSchema(appSchema('user-fk-reconcile-pg-catalog'))

      // THEN: the key sheds the identifier on erasure.
      const after = await executeQuery(PG_READ_ON_DELETE)
      expect(after.rows[0]?.['on_delete']).toBe(PG_SET_NULL)
    }
  )

  test(
    'MIGRATION-USER-FK-RECONCILE-002: an account assigned on another author record becomes erasable after the upgrade boot (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signOut, executeQuery }) => {
      // GIVEN: the older deployment shape — table provisioned, key downgraded to NO
      // ACTION exactly as an older binary left it.
      await startServerWithSchema(appSchema('user-fk-reconcile-pg-erasure'))
      await executeQuery(PG_DOWNGRADE_CONSTRAINT)

      // GIVEN: a bystander authors the ticket, so it is NOT swept by the
      // `created_by = userId` step and outlives the erasure subject.
      const bystander = await createAuthenticatedUser({
        email: 'reconcile-pg-bystander@example.com',
        password: 'DeletePassword123!',
        name: 'Ticket Author',
      })
      await signOut()

      // GIVEN: the erasure subject, assigned to the bystander's ticket.
      const auth = await createAuthenticatedUser({
        email: 'reconcile-pg-subject@example.com',
        password: 'DeletePassword123!',
        name: 'Assigned Subject',
      })
      await executeQuery(
        `INSERT INTO tickets (title, created_by, assigned_to) VALUES ('Rotate the API keys', $1, $2)`,
        [bystander.user.id, auth.user.id]
      )

      // GIVEN: the subject scheduled deletion and the grace window is collapsed.
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: the operator upgrades the binary with an unchanged config, then
      // the purge job runs.
      await startServerWithSchema(appSchema('user-fk-reconcile-pg-erasure'))
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })

      // THEN: the purge succeeds.
      expect(purgeResponse.status()).toBe(200)

      // AND: matching on the EMAIL, not the id — an implementation that merely
      // orphaned the row would still leave the address behind.
      const emailRows = await executeQuery('SELECT id FROM auth.user WHERE email = $1', [
        'reconcile-pg-subject@example.com',
      ])
      expect(emailRows.rows).toHaveLength(0)

      // AND: erasure does not over-delete — the bystander's ticket survives with
      // the assignment shed rather than the whole row removed.
      const remaining = await executeQuery(
        `SELECT assigned_to FROM tickets WHERE title = 'Rotate the API keys'`
      )
      expect(remaining.rows).toHaveLength(1)
      expect(remaining.rows[0]?.['assigned_to']).toBeNull()
    }
  )

  test(
    'MIGRATION-USER-FK-RECONCILE-003: a boot with unchanged config corrects a user key whose delete action is not SET NULL (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a SQLite deployment provisioned by an older binary. SQLite has no
      // `ALTER … DROP CONSTRAINT`, so the older state is reproduced from the live
      // CREATE TABLE text.
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(appSchema('user-fk-reconcile-sqlite-catalog'), options)
      const live = await executeQuery(SQLITE_READ_TABLE_DDL)
      const dependents = await executeQuery(SQLITE_READ_DEPENDENT_DDL)
      await executeQuery([
        ...sqliteDowngradeStatements(
          String(live.rows[0]?.['sql']),
          dependents.rows.map((row) => String(row['sql']))
        ),
      ])

      // GIVEN: the downgrade really landed (positive control).
      const before = await executeQuery(SQLITE_READ_ON_DELETE)
      expect(before.rows[0]?.['on_delete']).toBe('NO ACTION')

      // WHEN: the operator upgrades the binary WITHOUT touching their config.
      await startServerWithSchema(appSchema('user-fk-reconcile-sqlite-catalog'), options)

      // THEN: the key sheds the identifier on erasure.
      const after = await executeQuery(SQLITE_READ_ON_DELETE)
      expect(after.rows[0]?.['on_delete']).toBe('SET NULL')
    }
  )

  test(
    'MIGRATION-USER-FK-RECONCILE-004: correcting a user key preserves the rows it holds (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a SQLite deployment provisioned by an older binary, holding data.
      // SQLite cannot alter a constraint in place, so the repair must rebuild the
      // table — this test is the guard that the rebuild never loses a row.
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(appSchema('user-fk-reconcile-sqlite-data'), options)
      const author = await createAuthenticatedUser({
        email: 'reconcile-sqlite-author@example.com',
        password: 'DeletePassword123!',
        name: 'Ticket Author',
      })
      await executeQuery(
        `INSERT INTO tickets (title, created_by, assigned_to) VALUES ('Archive the old exports', ?, ?)`,
        [author.user.id, author.user.id]
      )
      const live = await executeQuery(SQLITE_READ_TABLE_DDL)
      const dependents = await executeQuery(SQLITE_READ_DEPENDENT_DDL)
      await executeQuery([
        ...sqliteDowngradeStatements(
          String(live.rows[0]?.['sql']),
          dependents.rows.map((row) => String(row['sql']))
        ),
      ])

      // WHEN: the operator upgrades the binary with an unchanged config.
      await startServerWithSchema(appSchema('user-fk-reconcile-sqlite-data'), options)

      // THEN: the key is repaired AND the row it held is intact, values and all.
      const after = await executeQuery(SQLITE_READ_ON_DELETE)
      expect(after.rows[0]?.['on_delete']).toBe('SET NULL')
      const rows = await executeQuery(
        `SELECT title, assigned_to, created_by FROM tickets ORDER BY id`
      )
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0]?.['title']).toBe('Archive the old exports')
      expect(rows.rows[0]?.['assigned_to']).toBe(author.user.id)
      expect(rows.rows[0]?.['created_by']).toBe(author.user.id)
    }
  )

  test(
    'MIGRATION-USER-FK-RECONCILE-005: a boot whose keys are already correct rebuilds nothing (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a deployment already carrying the correct key — the overwhelmingly
      // common case, on every boot after the first repaired one.
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(appSchema('user-fk-reconcile-sqlite-noop'), options)
      const before = await executeQuery(
        `SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = 'tickets'`
      )

      // WHEN: the operator reboots with an unchanged config (checksum matches,
      // fast path engages).
      await startServerWithSchema(appSchema('user-fk-reconcile-sqlite-noop'), options)

      // THEN: the table was NOT rebuilt. `rootpage` is the b-tree's physical
      // location, so a recreate-and-copy would move it. The reconciler is a
      // probe first and a repair only on drift — the boot fast path stays
      // O(catalog), not O(rows), for every deployment that is already correct.
      const after = await executeQuery(
        `SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = 'tickets'`
      )
      expect(after.rows[0]?.['rootpage']).toBe(before.rows[0]?.['rootpage'])

      // AND: the key is still the correct one — "rebuilt nothing" must not be
      // achieved by skipping the probe altogether.
      const action = await executeQuery(SQLITE_READ_ON_DELETE)
      expect(action.rows[0]?.['on_delete']).toBe('SET NULL')
    }
  )

  // ==========================================================================
  // @regression - the whole upgrade in one flow
  // ==========================================================================

  test(
    'MIGRATION-USER-FK-RECONCILE-REGRESSION: an operator upgrades a live database and an account assigned on somebody else record becomes erasable',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signOut, executeQuery }) => {
      const bystanderEmail = 'reconcile-regression-bystander@example.com'
      const subjectEmail = 'reconcile-regression-subject@example.com'
      const password = 'DeletePassword123!'

      await test.step('an older binary provisioned the table with a NO ACTION user key', async () => {
        await startServerWithSchema(appSchema('user-fk-reconcile-regression'))
        await executeQuery(PG_DOWNGRADE_CONSTRAINT)
        const before = await executeQuery(PG_READ_ON_DELETE)
        expect(before.rows[0]?.['on_delete']).toBe(PG_NO_ACTION)
      })

      await test.step('a bystander files a ticket and assigns it to a colleague', async () => {
        const bystander = await createAuthenticatedUser({
          email: bystanderEmail,
          password,
          name: 'Ticket Author',
        })
        await signOut()
        const subject = await createAuthenticatedUser({
          email: subjectEmail,
          password,
          name: 'Assigned Subject',
        })
        await executeQuery(
          `INSERT INTO tickets (title, created_by, assigned_to) VALUES ('Renew the TLS cert', $1, $2)`,
          [bystander.user.id, subject.user.id]
        )
        const assigned = await executeQuery('SELECT id FROM tickets WHERE assigned_to = $1', [
          subject.user.id,
        ])
        expect(assigned.rows).toHaveLength(1)
      })

      await test.step('the colleague asks to be deleted and the grace window elapses', async () => {
        const schedule = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(schedule.status()).toBe(202)
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE email = $1`,
          [subjectEmail]
        )
      })

      await test.step('MIGRATION-USER-FK-RECONCILE-001 / MIGRATION-USER-FK-RECONCILE-003: the operator upgrades the binary without touching their config and the key is repaired', async () => {
        // The config is byte-identical, so the checksum matches and the migration fast
        // path engages. The two @spec tests of these ids pin the same assertion per
        // dialect (`pg_constraint.confdeltype` here,
        // `pragma_foreign_key_list.on_delete` on SQLite); the invariant is one.
        // Re-boot: the upgrade reconciles the user key at boot
        await startServerWithSchema(appSchema('user-fk-reconcile-regression'))
        const after = await executeQuery(PG_READ_ON_DELETE)
        expect(after.rows[0]?.['on_delete']).toBe(PG_SET_NULL)
      })

      await test.step('MIGRATION-USER-FK-RECONCILE-004: the repair kept the rows the table already held', async () => {
        const rows = await executeQuery(
          `SELECT title, assigned_to FROM tickets WHERE title = 'Renew the TLS cert'`
        )
        expect(rows.rows).toHaveLength(1)
        expect(rows.rows[0]?.['assigned_to']).not.toBeNull()
      })

      await test.step('MIGRATION-USER-FK-RECONCILE-005: the next boot finds the key correct and rebuilds nothing', async () => {
        // Every boot after the first repaired one. `relfilenode` is the table's
        // physical file, so a rewrite would move it — asserting it is unchanged
        // is what keeps the repair probe-first and the boot O(catalog) rather
        // than O(rows) for the deployments that are already correct.
        const before = await executeQuery(
          `SELECT relfilenode FROM pg_class WHERE relname='tickets'`
        )
        // Re-boot: the next boot must find the key correct and rebuild nothing
        await startServerWithSchema(appSchema('user-fk-reconcile-regression'))
        const after = await executeQuery(`SELECT relfilenode FROM pg_class WHERE relname='tickets'`)
        expect(after.rows[0]?.['relfilenode']).toBe(before.rows[0]?.['relfilenode'])
        // …and "rebuilt nothing" was not achieved by skipping the probe.
        const action = await executeQuery(PG_READ_ON_DELETE)
        expect(action.rows[0]?.['on_delete']).toBe(PG_SET_NULL)
      })

      await test.step('MIGRATION-USER-FK-RECONCILE-002: the purge now succeeds and the account is gone', async () => {
        const purge = await request.post('/api/account/purge-due', {
          headers: purgeTriggerHeaders,
        })
        expect(purge.status()).toBe(200)
        const remainingUser = await executeQuery('SELECT id FROM auth.user WHERE email = $1', [
          subjectEmail,
        ])
        expect(remainingUser.rows).toHaveLength(0)
      })

      await test.step('the bystander ticket survives with the assignment shed', async () => {
        const tickets = await executeQuery(
          `SELECT assigned_to FROM tickets WHERE title = 'Renew the TLS cert'`
        )
        expect(tickets.rows).toHaveLength(1)
        expect(tickets.rows[0]?.['assigned_to']).toBeNull()
      })
    }
  )
})
