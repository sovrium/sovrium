/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

/**
 * E2E Tests for Composite Key Record Addressing
 *
 * Source: src/domain/models/app/tables/primary-key.ts
 * Source story: docs/user-stories/as-developer/tables/table-definition.md
 *   → US-TABLES-TABLE-DEFINITION-007
 *
 * Separate from `primary-keys-and-fields.spec.ts`, which covers how a key is
 * DECLARED and what DDL it produces. This file covers what a declared key means
 * for the records API's single-record routes — a different question, answered on
 * a different layer, and one the declaration specs cannot reach.
 */

const membershipsApp = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'memberships',
      fields: [
        { id: 1, name: 'tenant_ref', type: 'integer' as const, required: true },
        { id: 2, name: 'member_ref', type: 'integer' as const, required: true },
        { id: 3, name: 'role_label', type: 'single-line-text' as const, required: true },
      ],
      primaryKey: { type: 'composite' as const, fields: ['tenant_ref', 'member_ref'] },
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/**
 * The refusal every single-record verb owes a composite-key table.
 *
 * Named `expect*` because it ASSERTS — a criterion helper that does not
 * carry the prefix reads as a fixture and can be dropped from a test body
 * without anything failing.
 */
const expectNoSingleIdAddress = async (res: {
  status: () => number
  text: () => Promise<string>
}): Promise<void> => {
  expect(res.status()).toBe(400)
  const body = await res.text()
  // Names BOTH key columns, so the caller learns what actually keys the row.
  expect(body).toContain('tenant_ref')
  expect(body).toContain('member_ref')
  // And does NOT reuse the driver-failure sanitizer's wording, which
  // attributes a server-side column to the caller's own payload.
  expect(body).not.toContain('A submitted field is not recognised')
}

test.describe('US-TABLES-TABLE-DEFINITION-007: Composite Key Record Addressing', () => {
  // ==========================================================================
  // A COMPOSITE-KEY TABLE HAS NO SINGLE-VALUE RECORD ADDRESS
  //
  // `/api/tables/:tableId/records/:recordId` spends ONE path segment on the
  // record's identity, and every single-record verb resolves it as
  // `WHERE id = :recordId`. A table declaring `primaryKey: { type: 'composite',
  // fields: [...] }` over fields other than `id` HAS NO `id` COLUMN —
  // `needsAutomaticIdColumn` suppresses it, because the composite constraint
  // already keys the relation — so that clause names a column that is not
  // there, and no value a caller could put in the segment would ever match.
  //
  // The caller's request is well formed; the table's declared key simply cannot be spelled in one
  // path segment. So the contract asserted here is an explicit, named REFUSAL that says which
  // columns key the table — a 400 the caller can act on, identical on both engines.
  //
  // The message is the load-bearing assertion, NOT the status and NOT the code:
  // PostgreSQL's own undefined-column error is also answered as a 400 / VALIDATION_ERROR, so a spec
  // that stopped at those two could not tell the two answers apart there. Naming the key columns is
  // what makes the refusal actionable.
  //
  // Composite over TWO fields on purpose. Two is the shape a real composite key has, and the one
  // for which no single-segment address can exist even in principle.
  // ==========================================================================
  eachDialect('APP-TABLES-PRIMARYKEY-012', (dialect) => {
    test(
      'APP-TABLES-PRIMARYKEY-012: should refuse to read a single record of a composite-key table by id, naming the key columns',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: a table keyed on (tenant_ref, member_ref), so no `id` column exists
        await startServerWithSchema(membershipsApp, { databaseEngine: dialect })
        await executeQuery(
          "INSERT INTO memberships (tenant_ref, member_ref, role_label) VALUES (1, 1, 'owner')"
        )

        // WHEN: the caller addresses one record by a single id
        const res = await request.get('/api/tables/memberships/records/1')

        // THEN: a named 400 naming the key columns, not a 500 (SQLite) and not
        // the sanitized undefined-column 400 that blames the caller (Postgres)
        await expectNoSingleIdAddress(res)
      }
    )
  })

  eachDialect('APP-TABLES-PRIMARYKEY-013', (dialect) => {
    test(
      'APP-TABLES-PRIMARYKEY-013: should refuse to update a single record of a composite-key table by id, naming the key columns',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: a table keyed on (tenant_ref, member_ref), so no `id` column exists
        await startServerWithSchema(membershipsApp, { databaseEngine: dialect })
        await executeQuery(
          "INSERT INTO memberships (tenant_ref, member_ref, role_label) VALUES (1, 1, 'owner')"
        )

        // WHEN: the caller patches one record by a single id
        const res = await request.patch('/api/tables/memberships/records/1', {
          data: { role_label: 'admin' },
        })

        // THEN: the same named refusal, and the row is untouched
        await expectNoSingleIdAddress(res)
        const after = await executeQuery('SELECT role_label FROM memberships')
        expect(after.rows[0]).toMatchObject({ role_label: 'owner' })
      }
    )
  })

  eachDialect('APP-TABLES-PRIMARYKEY-014', (dialect) => {
    test(
      'APP-TABLES-PRIMARYKEY-014: should refuse to delete a single record of a composite-key table by id, naming the key columns',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: a table keyed on (tenant_ref, member_ref), so no `id` column exists
        await startServerWithSchema(membershipsApp, { databaseEngine: dialect })
        await executeQuery(
          "INSERT INTO memberships (tenant_ref, member_ref, role_label) VALUES (1, 1, 'owner')"
        )

        // WHEN: the caller deletes one record by a single id
        const res = await request.delete('/api/tables/memberships/records/1')

        // THEN: the same named refusal, and the row is neither soft- nor hard-deleted
        await expectNoSingleIdAddress(res)
        const after = await executeQuery(
          'SELECT role_label FROM memberships WHERE deleted_at IS NULL'
        )
        expect(after.rows).toHaveLength(1)
      }
    )
  })

  eachDialect('APP-TABLES-PRIMARYKEY-015', (dialect) => {
    test(
      'APP-TABLES-PRIMARYKEY-015: should refuse to restore a single record of a composite-key table by id, naming the key columns',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: a composite-key table holding one already soft-deleted row.
        // Seeded through SQL rather than through DELETE, because the delete
        // verb is refused for the same reason this one is (`-014`).
        await startServerWithSchema(membershipsApp, { databaseEngine: dialect })
        await executeQuery(
          "INSERT INTO memberships (tenant_ref, member_ref, role_label) VALUES (1, 1, 'owner')"
        )
        await executeQuery(
          dialect === 'postgres'
            ? 'UPDATE memberships SET deleted_at = NOW()'
            : "UPDATE memberships SET deleted_at = '2026-01-01T00:00:00.000Z'"
        )

        // WHEN: the caller restores that record by a single id
        const res = await request.post('/api/tables/memberships/records/1/restore')

        // THEN: the same named refusal, and the row stays in the trash
        await expectNoSingleIdAddress(res)
        const after = await executeQuery(
          'SELECT role_label FROM memberships WHERE deleted_at IS NOT NULL'
        )
        expect(after.rows).toHaveLength(1)
      }
    )
  })

  // ── @regression test ─────────────────────────────────────────────────────
  // ONE boot, all four verbs. Dialect-blind on purpose: the refusal fires before
  // any SQL runs, so both engines give one answer. The per-dialect halves stay in the @spec
  // siblings above.
  test(
    'APP-TABLES-PK-ADDRESSING-REGRESSION: an author reaches a clear refusal from every single-record verb of a composite-key table',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a table keyed on (tenant_ref, member_ref), holding one row
      await startServerWithSchema(membershipsApp)
      await executeQuery(
        "INSERT INTO memberships (tenant_ref, member_ref, role_label) VALUES (1, 1, 'owner')"
      )

      await test.step('Control: the LIST of the same table still reads', async () => {
        // Without this, every refusal below is indistinguishable from a table
        // that never became reachable at all.
        const list = await request.get('/api/tables/memberships/records')
        expect(list.status()).toBe(200)
        expect(((await list.json()) as { records: unknown[] }).records).toHaveLength(1)
      })

      await test.step('APP-TABLES-PRIMARYKEY-012: reading one record by id is refused', async () => {
        await expectNoSingleIdAddress(await request.get('/api/tables/memberships/records/1'))
      })

      await test.step('APP-TABLES-PRIMARYKEY-013: updating one record by id is refused', async () => {
        await expectNoSingleIdAddress(
          await request.patch('/api/tables/memberships/records/1', {
            data: { role_label: 'admin' },
          })
        )
      })

      await test.step('APP-TABLES-PRIMARYKEY-014: deleting one record by id is refused', async () => {
        await expectNoSingleIdAddress(await request.delete('/api/tables/memberships/records/1'))
      })

      await test.step('APP-TABLES-PRIMARYKEY-015: restoring one record by id is refused', async () => {
        await expectNoSingleIdAddress(
          await request.post('/api/tables/memberships/records/1/restore')
        )
      })

      await test.step('Nothing was written: the row is untouched and still live', async () => {
        const after = await executeQuery(
          'SELECT role_label FROM memberships WHERE deleted_at IS NULL'
        )
        expect(after.rows).toHaveLength(1)
        expect(after.rows[0]).toMatchObject({ role_label: 'owner' })
      })
    }
  )
})
