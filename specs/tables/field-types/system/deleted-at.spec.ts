/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Deleted At Field
 *
 * Source: src/domain/models/app/table/field-types/deleted-at-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-TABLES-FIELD-TYPES-SYSTEM-DELETED-AT: Deleted At Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-DELETED-AT-001: should create PostgreSQL TIMESTAMP column with NULL default',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with deleted_at field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'records',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'deleted_at', type: 'deleted-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database column info
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name='records' AND column_name='deleted_at'"
      )

      // THEN: column should be TIMESTAMP type
      expect(columnInfo.data_type).toMatch(/timestamp/)
      // THEN: column default should be NULL (no default set, unlike created_at)
      expect(columnInfo.column_default).toBeNull()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DELETED-AT-002: should allow NULL values (nullable by design)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with deleted_at field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'posts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'deleted_at', type: 'deleted-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the column nullable info
      const nullableCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='posts' AND column_name='deleted_at'"
      )

      // THEN: column should be nullable (YES) - NULL means record is active
      expect(nullableCheck.is_nullable).toBe('YES')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DELETED-AT-003: should allow setting timestamp for soft delete',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with deleted_at field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'deleted_at', type: 'deleted-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // GIVEN: a record exists without deleted_at
      await executeQuery('INSERT INTO tasks (id) VALUES (1)')

      // WHEN: soft deleting the record by setting deleted_at
      await executeQuery('UPDATE tasks SET deleted_at = NOW() WHERE id = 1')

      // THEN: deleted_at should be set to current timestamp
      const result = await executeQuery('SELECT deleted_at FROM tasks WHERE id = 1')
      expect(result.deleted_at).toBeTruthy()
      const deletedDate = new Date(result.deleted_at)
      expect(deletedDate.getFullYear()).toBeGreaterThanOrEqual(2025)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DELETED-AT-004: should allow clearing timestamp for restore',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with deleted_at field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'items',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'deleted_at', type: 'deleted-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // GIVEN: a soft-deleted record exists
      await executeQuery('INSERT INTO items (id, deleted_at) VALUES (1, NOW())')

      // Verify record is soft-deleted
      const beforeRestore = await executeQuery('SELECT deleted_at FROM items WHERE id = 1')
      expect(beforeRestore.deleted_at).toBeTruthy()

      // WHEN: restoring the record by clearing deleted_at
      await executeQuery('UPDATE items SET deleted_at = NULL WHERE id = 1')

      // THEN: deleted_at should be NULL (record is active again)
      const afterRestore = await executeQuery('SELECT deleted_at FROM items WHERE id = 1')
      expect(afterRestore.deleted_at).toBeNull()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DELETED-AT-005: should index the deletion time of every table, whatever the app reads, for fast soft-delete filtering',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an audit table with a deleted_at field and no read declared on it
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'audit',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'deleted_at', type: 'deleted-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying for the index
      const indexExists = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE indexname = 'idx_audit_deleted_at'"
      )

      // THEN: the engine's own btree index over the deletion time exists, for fast soft-delete filtering
      expect(indexExists.indexname).toBe('idx_audit_deleted_at')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DELETED-AT-006: a deleted-at field with dateFormat ISO shows a trashed record as deleted on 2026-11-17 when it is read for display, like a datetime field with the same option, while the stored instant is unchanged',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a parts catalogue whose trash shows when each part was
      // withdrawn as an ISO date, a datetime of the last stock check with the
      // same option as the control, and a part trashed at 14:20 UTC on
      // 17 November 2026, the minute of its last check
      await startServerWithSchema({
        name: 'parts-catalogue',
        tables: [
          {
            id: 1,
            name: 'parts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'deleted_at', type: 'deleted-at', dateFormat: 'ISO' },
              { id: 3, name: 'checked_at', type: 'datetime', dateFormat: 'ISO' },
            ],
            permissions: { read: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        "INSERT INTO parts (id, name, deleted_at, checked_at) VALUES (1, 'Brass hinge', '2026-11-17T14:20:00Z', '2026-11-17T14:20:00Z')",
      ])

      // WHEN: a client reads the trashed part with its values rendered for a reader
      const shown = await request.get(
        '/api/tables/parts/records/1?includeDeleted=true&format=display'
      )
      expect(shown.status()).toBe(200)
      const display: { fields: Readonly<Record<string, unknown>> } = await shown.json()

      // THEN (control): the datetime reads as the ISO date, then the time
      expect(display.fields.checked_at).toBe('2026-11-17 14:20')

      // THEN: so does the deletion, which declares the same option
      expect(display.fields.deleted_at).toBe('2026-11-17 14:20')

      // WHEN: the same part is read as stored
      const stored = await request.get('/api/tables/parts/records/1?includeDeleted=true')
      const raw: { fields: Readonly<Record<string, unknown>> } = await stored.json()

      // THEN: the instant comes back unchanged, in ISO 8601 UTC
      expect(String(raw.fields.deleted_at)).toMatch(/^2026-11-17T14:20:00(\.000)?Z$/)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-DELETED-AT-REGRESSION: user can complete full deleted-at-field workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // Setup: Start server with deleted-at fields demonstrating all configurations
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'data',
            fields: [
              { id: 1, name: 'deleted_at', type: 'deleted-at' },
              { id: 2, name: 'deleted_at_indexed', type: 'deleted-at' },
            ],
            permissions: { read: 'all' },
            views: [
              {
                id: 'recently_deleted',
                name: 'Recently deleted',
                sorts: [{ field: 'deleted_at_indexed', direction: 'desc' }],
              },
            ],
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-DELETED-AT-001: Creates PostgreSQL TIMESTAMP column with NULL default', async () => {
        // WHEN: querying column info for deleted-at field
        const columnInfo = await executeQuery(
          "SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name='data' AND column_name='deleted_at'"
        )
        // THEN: TIMESTAMP column is created with NULL default
        expect(columnInfo.data_type).toMatch(/timestamp/)
        expect(columnInfo.column_default).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-TYPES-DELETED-AT-002: Allows NULL values (nullable by design)', async () => {
        // WHEN: checking nullable constraint on deleted-at field
        const nullableCheck = await executeQuery(
          "SELECT is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='deleted_at'"
        )
        // THEN: column is nullable by design
        expect(nullableCheck.is_nullable).toBe('YES')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DELETED-AT-003: Allows setting timestamp for soft delete', async () => {
        // WHEN: inserting a row and then soft-deleting it
        await executeQuery('INSERT INTO data DEFAULT VALUES')
        const inserted = await executeQuery('SELECT id FROM data ORDER BY id DESC LIMIT 1')
        await executeQuery(`UPDATE data SET deleted_at = NOW() WHERE id = ${inserted.id}`)
        const result = await executeQuery(`SELECT deleted_at FROM data WHERE id = ${inserted.id}`)
        // THEN: deleted_at timestamp is set
        expect(result.deleted_at).toBeTruthy()
        const deletedDate = new Date(result.deleted_at)
        expect(deletedDate.getFullYear()).toBeGreaterThanOrEqual(2025)
      })

      await test.step('APP-TABLES-FIELD-TYPES-DELETED-AT-004: Allows clearing timestamp for restore', async () => {
        // WHEN: inserting a soft-deleted row and then restoring it
        await executeQuery('INSERT INTO data (deleted_at) VALUES (NOW())')
        const inserted = await executeQuery(
          'SELECT id FROM data WHERE deleted_at IS NOT NULL ORDER BY id DESC LIMIT 1'
        )
        const beforeRestore = await executeQuery(
          `SELECT deleted_at FROM data WHERE id = ${inserted.id}`
        )
        // THEN: row is soft-deleted
        expect(beforeRestore.deleted_at).toBeTruthy()
        // WHEN: clearing deleted_at to restore
        await executeQuery(`UPDATE data SET deleted_at = NULL WHERE id = ${inserted.id}`)
        const afterRestore = await executeQuery(
          `SELECT deleted_at FROM data WHERE id = ${inserted.id}`
        )
        // THEN: row is restored (deleted_at is NULL)
        expect(afterRestore.deleted_at).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-TYPES-DELETED-AT-005: The deletion time a view sorts on is indexed', async () => {
        // WHEN: checking for the btree index on the deletion time the view sorts on
        const indexExists = await executeQuery(
          "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_data_deleted_at_indexed'"
        )
        // THEN: btree index exists
        expect(indexExists.indexname).toBe('sovrium_data_deleted_at_indexed')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DELETED-AT-006: a stamp with dateFormat ISO reads 2026-11-17 14:20 on a trashed record read for display, like a datetime with the same option', async () => {
        await startServerWithSchema(
          {
            name: 'parts-catalogue',
            tables: [
              {
                id: 1,
                name: 'parts',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at', dateFormat: 'ISO' },
                  { id: 3, name: 'checked_at', type: 'datetime', dateFormat: 'ISO' },
                ],
                permissions: { read: 'all', delete: 'all' },
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery([
          "INSERT INTO parts (id, name, deleted_at, checked_at) VALUES (1, 'Brass hinge', '2026-11-17T14:20:00Z', '2026-11-17T14:20:00Z')",
        ])
        const shown = await request.get(
          '/api/tables/parts/records/1?includeDeleted=true&format=display'
        )
        expect(shown.status()).toBe(200)
        const display: { fields: Readonly<Record<string, unknown>> } = await shown.json()
        expect(display.fields.checked_at).toBe('2026-11-17 14:20')
        expect(display.fields.deleted_at).toBe('2026-11-17 14:20')
        const stored = await request.get('/api/tables/parts/records/1?includeDeleted=true')
        const raw: { fields: Readonly<Record<string, unknown>> } = await stored.json()
        expect(String(raw.fields.deleted_at)).toMatch(/^2026-11-17T14:20:00(\.000)?Z$/)
      })
    }
  )
})
