/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E specs for audit-log retention across a server restart.
 *
 * Source story: docs/user-stories/as-business-admin/admin/audit-log/boot-retention.md
 * Schemas:
 *   - Table  — src/infrastructure/database/drizzle/schema/audit-log.ts (`system.audit_log`)
 *   - Store  — src/infrastructure/audit-log/drizzle-store.ts
 *
 * THE CONTRACT
 * ------------
 * The operator's audit log is a durable record. A restart (a deploy, a config
 * change, a crash) removes nothing from it, `account.deletion.purged` included:
 * that row is the GDPR Art. 5(2) accountability record, and it outlives the
 * erased user (`API-ACCOUNT-DELETE-010`).
 *
 * ASSERTING ON EFFECTS
 * --------------------
 * Every assertion reads the `system.audit_log` TABLE directly through `executeQuery`,
 * not the `GET /api/admin/audit-log` response, so it can tell "the rows are
 * gone" from "the reader is filtering them".
 *
 * FALSIFIABILITY
 * --------------
 * Each test asserts the row is PRESENT before the restart and PRESENT after.
 * The pre-restart assertion is the positive control: without it, a spec that
 * only checked the post-restart state would pass trivially against an
 * implementation that never wrote the row in the first place, and would keep
 * passing if audit emission were removed entirely.
 *
 * THE TWO-BOOT HARNESS
 * --------------------
 * `startServerWithSchema` memoises the database on `testInfo`, so a SECOND
 * call in the same test reboots the server against the SAME database
 * (precedent: `specs/migrations/upgrade-path-idempotency.spec.ts`). That is
 * what makes a restart observable from inside one spec.
 *
 * DIALECT
 * -------
 * Not parameterised: retention does not depend on the database engine, so per
 * `docs/architecture/testing-strategy/sqlite-parameterization-coverage.md`
 * this stays on the default engine rather than doubling CI cost for no signal.
 */

const auditRetentionSchema = {
  name: 'audit-retention-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
}

/** Rows in `system.audit_log` carrying `action`, oldest-agnostic. */
const auditRowsForAction = async (
  executeQuery: (sql: string) => Promise<{ rowCount: number; rows: Record<string, unknown>[] }>,
  action: string
): Promise<{ rowCount: number; rows: Record<string, unknown>[] }> =>
  executeQuery(`SELECT id, action, resource_id FROM system.audit_log WHERE action = '${action}'`)

test.describe('US-ADMIN-AUDIT-LOG-BOOT-RETENTION: Audit log survives a restart', () => {
  test(
    'ADMIN-AUDIT-LOG-RETENTION-001: a GDPR account-purge record survives a server restart',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a running app whose audit log already holds the Art. 5(2)
      // accountability record written when a user exercised their right to
      // erasure. Seeded as raw SQL because that is what the row looks like
      // when a PRIOR run of the binary wrote it — which is the whole point:
      // the record must outlive not just the user, but the process.
      await startServerWithSchema(auditRetentionSchema)

      await executeQuery(
        `INSERT INTO system.audit_log (action, actor_type, actor_role, resource_type, resource_id, severity, result)
         VALUES ('account.deletion.purged', 'system', 'system', 'account', 'erased-user-001', 'critical', 'success')`
      )

      // POSITIVE CONTROL: the record is really there before the restart.
      // Without this, the post-restart assertion below could not fail.
      const before = await auditRowsForAction(executeQuery, 'account.deletion.purged')
      expect(before.rowCount).toBe(1)
      expect(before.rows[0]?.['resource_id']).toBe('erased-user-001')

      // WHEN: the operator restarts the server — a deploy, a crash-loop, or a
      // plain `systemctl restart`. Same database, new process.
      await startServerWithSchema(auditRetentionSchema)

      // THEN: the accountability record is still there, so the operator can
      // still demonstrate that the erasure happened.
      const after = await auditRowsForAction(executeQuery, 'account.deletion.purged')
      expect(after.rowCount).toBe(1)
      expect(after.rows[0]?.['resource_id']).toBe('erased-user-001')
      expect(after.rows[0]?.['id']).toBe(before.rows[0]?.['id'])
    }
  )

  test(
    'ADMIN-AUDIT-LOG-RETENTION-002: an organically emitted operator action survives a server restart',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedAdmin }) => {
      // GIVEN: a signed-in operator whose real admin request emits a real
      // audit entry through the product's own write path. -001 covers a
      // historical row; this covers a row the running system just wrote.
      await startServerWithSchema(auditRetentionSchema)
      await createAuthenticatedAdmin()

      const probe = await request.get('/api/admin/config/version')
      expect(probe.status()).toBe(200)

      // POSITIVE CONTROL: the operator's action was audited.
      const before = await executeQuery(
        `SELECT id, action FROM system.audit_log WHERE resource_type = 'config'`
      )
      expect(before.rowCount).toBeGreaterThan(0)
      const totalBefore = await executeQuery(`SELECT COUNT(*) AS n FROM system.audit_log`)
      expect(Number(totalBefore.rows[0]?.['n'])).toBeGreaterThan(0)

      // WHEN: the server restarts against the same database.
      await startServerWithSchema(auditRetentionSchema)

      // THEN: the operator's audit trail is intact: nothing was dropped on
      // the way up.
      const after = await executeQuery(
        `SELECT id, action FROM system.audit_log WHERE resource_type = 'config'`
      )
      expect(after.rowCount).toBe(before.rowCount)
      expect(after.rows[0]?.['id']).toBe(before.rows[0]?.['id'])
    }
  )

  test(
    'ADMIN-AUDIT-LOG-RETENTION-REGRESSION: an operator restarts the server and keeps a complete audit trail',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedAdmin }) => {
      await test.step('ADMIN-AUDIT-LOG-RETENTION-002: an operator action is audited before the restart', async () => {
        await startServerWithSchema(auditRetentionSchema)
        await createAuthenticatedAdmin()
        const probe = await request.get('/api/admin/config/version')
        expect(probe.status()).toBe(200)
      })

      await test.step('ADMIN-AUDIT-LOG-RETENTION-001: a GDPR purge record is on file alongside it', async () => {
        await executeQuery(
          `INSERT INTO system.audit_log (action, actor_type, actor_role, resource_type, resource_id, severity, result)
           VALUES ('account.deletion.purged', 'system', 'system', 'account', 'erased-user-002', 'critical', 'success')`
        )
        const seeded = await executeQuery(`SELECT COUNT(*) AS n FROM system.audit_log`)
        expect(Number(seeded.rows[0]?.['n'])).toBeGreaterThanOrEqual(2)
      })

      await test.step('the restart preserves BOTH kinds of record', async () => {
        const before = await executeQuery(`SELECT COUNT(*) AS n FROM system.audit_log`)

        // Re-boot: retention is applied at boot
        await startServerWithSchema(auditRetentionSchema)

        const after = await executeQuery(`SELECT COUNT(*) AS n FROM system.audit_log`)
        expect(Number(after.rows[0]?.['n'])).toBe(Number(before.rows[0]?.['n']))

        const purge = await auditRowsForAction(executeQuery, 'account.deletion.purged')
        expect(purge.rowCount).toBe(1)
        expect(purge.rows[0]?.['resource_id']).toBe('erased-user-002')
      })
    }
  )
})
