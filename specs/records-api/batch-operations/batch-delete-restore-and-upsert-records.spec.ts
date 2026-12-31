/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { validationErrorResponseSchema } from '@/domain/models/api/error'
import { test, expect } from '@/specs/fixtures'
import {
  expect401Unauthorized,
  expect404NotFound,
  expect413PayloadTooLarge,
} from '@/specs/fixtures/auth'

/**
 * E2E Tests for Batch delete, restore, and upsert records
 * Scope: the base lifecycle and synchronization contract. The guarantee that upsert stores the
 * value it was given and answers the same status batch create would have answered (array binding,
 * constraint wording, unique violations) lives in the sibling
 * batch-upsert-parity-and-constraint-handling.spec.ts.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression test - ONE combined integration test - Single-server boot
 */

test.describe('US-RECORDS-API-BATCH-OPERATIONS-DELETE-RESTORE-UPSERT: Batch delete, restore, and upsert records', () => {
  // ============================================================================
  // @spec tests - Exhaustive coverage (one per acceptance criterion)
  // ============================================================================

  test.describe('Batch delete records', () => {
    test(
      'API-TABLES-RECORDS-BATCH-DELETE-001: should return 200 with soft deleted count',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table 'users' with 3 records (ID=1, ID=2, ID=3)
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
        INSERT INTO users (id, email, name) VALUES
          (1, 'user1@example.com', 'User One'),
          (2, 'user2@example.com', 'User Two'),
          (3, 'user3@example.com', 'User Three')
      `)

        // WHEN: Batch delete IDs [1, 2]
        const response = await request.delete('/api/tables/1/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            ids: [1, 2],
          },
        })

        // THEN: Returns 200 with deleted=2
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.deleted).toBe(2)

        // THEN: Records are soft deleted (deleted_at is set)
        const deletedCheck = await executeQuery(`
        SELECT COUNT(*) as count FROM users WHERE id IN (1, 2) AND deleted_at IS NOT NULL
      `)
        expect(deletedCheck.rows[0].count).toBe('2')

        // THEN: Remaining record is still active (deleted_at is NULL)
        const remainingCheck = await executeQuery(`
        SELECT deleted_at FROM users WHERE id=3
      `)
        expect(remainingCheck.deleted_at).toBeNull()
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-DELETE-002: should return 404 and rollback transaction',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table 'users' with record ID=1 only
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 2,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
        INSERT INTO users (id, email, name) VALUES (1, 'john@example.com', 'John')
      `)

        // WHEN: Batch delete includes ID=1 (exists) and ID=9999 (not found)
        const response = await request.delete('/api/tables/2/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            ids: [1, 9999],
          },
        })

        // THEN: Returns 404 NotFound, no records soft deleted (rollback)
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBeDefined()

        // THEN: Record remains active due to transaction rollback
        const rollbackCheck = await executeQuery(`
        SELECT deleted_at FROM users WHERE id=1
      `)
        expect(rollbackCheck.deleted_at).toBeNull()
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-DELETE-003: should return 413 Payload Too Large',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: Table 'users' exists
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 3,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: Batch delete request exceeds 1000 ID limit
        const ids = Array.from({ length: 1001 }, (_, i) => i + 1)
        const response = await request.delete('/api/tables/3/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            ids,
          },
        })

        // THEN: Returns 413 PayloadTooLarge using the canonical envelope, with
        // the literal message pinned so the wire contract stays locked.
        expect(response.status()).toBe(413)
        await expect413PayloadTooLarge(response, {
          errorMessage: 'Batch size exceeds maximum of 1000 records',
        })
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-DELETE-004: should return 401 Unauthorized',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery }) => {
        // GIVEN: An unauthenticated user with auth enabled
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 4,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await executeQuery(`
        INSERT INTO employees (id, name) VALUES
          (1, 'Alice Cooper'),
          (2, 'Bob Smith')
      `)

        // WHEN: User attempts batch delete without auth token
        const response = await request.delete('/api/tables/4/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            ids: [1, 2],
          },
        })

        // THEN: Returns 401 Unauthorized error
        expect(response.status()).toBe(401)

        // THEN: Records remain active (not soft deleted)
        const result = await executeQuery(`
        SELECT COUNT(*) as count FROM employees WHERE deleted_at IS NULL
      `)
        expect(result.rows[0].count).toBe('2')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-DELETE-005: should return 404 for member without delete permission (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: A member user without delete permission
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 5,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
              permissions: {
                delete: ['admin'],
              },
            },
          ],
        })
        await createAuthenticatedMember()
        await executeQuery(`
        INSERT INTO employees (id, name) VALUES
          (1, 'Alice Cooper'),
          (2, 'Bob Smith')
      `)

        // WHEN: Member attempts batch delete
        const response = await request.delete('/api/tables/5/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            ids: [1, 2],
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')

        // THEN: Records remain active
        const result = await executeQuery(`
        SELECT COUNT(*) as count FROM employees WHERE deleted_at IS NULL
      `)
        expect(result.rows[0].count).toBe('2')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-DELETE-006: should return 404 for viewer (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
        // GIVEN: A viewer user with read-only access
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 6,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedViewer()
        await executeQuery(`
        INSERT INTO projects (id, name) VALUES
          (1, 'Project Alpha'),
          (2, 'Project Beta')
      `)

        // WHEN: Viewer attempts batch delete
        const response = await request.delete('/api/tables/6/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            ids: [1, 2],
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-DELETE-007: should return 200 for admin with full access',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
        // GIVEN: An admin user with full delete permissions
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 8,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email', required: true },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        await executeQuery(`
        INSERT INTO employees (id, name, email) VALUES
          (1, 'Alice Cooper', 'alice@example.com'),
          (2, 'Bob Smith', 'bob@example.com'),
          (3, 'Charlie Davis', 'charlie@example.com')
      `)

        // WHEN: Admin batch deletes records
        const response = await request.delete('/api/tables/8/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            ids: [1, 2],
          },
        })

        // THEN: Returns 200 with deleted count
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.deleted).toBe(2)

        // THEN: Records are soft deleted (deleted_at is set)
        const deletedCheck = await executeQuery(`
        SELECT COUNT(*) as count FROM employees WHERE id IN (1, 2) AND deleted_at IS NOT NULL
      `)
        expect(deletedCheck.rows[0].count).toBe('2')

        // THEN: Remaining record is still active
        const remainingCheck = await executeQuery(`
        SELECT deleted_at FROM employees WHERE id=3
      `)
        expect(remainingCheck.deleted_at).toBeNull()
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-DELETE-008: should return 200 for authenticated user with delete permission',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: An authenticated user with delete permissions
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 9,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'status', type: 'single-line-text' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
        INSERT INTO projects (id, name, status) VALUES
          (1, 'Project Alpha', 'active'),
          (2, 'Project Beta', 'active'),
          (3, 'Project Gamma', 'active')
      `)

        // WHEN: User batch deletes records
        const response = await request.delete('/api/tables/9/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            ids: [1, 2],
          },
        })

        // THEN: Returns 200 with deleted count
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.deleted).toBe(2)

        // THEN: Records are soft deleted
        const result = await executeQuery(`
        SELECT COUNT(*) as count FROM projects WHERE id IN (1, 2) AND deleted_at IS NOT NULL
      `)
        expect(result.rows[0].count).toBe('2')
      }
    )

    // ============================================================================
    // Soft Delete Specific Tests
    // ============================================================================

    test(
      'API-TABLES-RECORDS-BATCH-DELETE-009: should skip already soft-deleted records in batch',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Mix of active and soft-deleted records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 12,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
        INSERT INTO tasks (id, title, deleted_at) VALUES
          (1, 'Active Task', NULL),
          (2, 'Already Deleted', NOW()),
          (3, 'Another Active', NULL)
      `)

        // WHEN: Batch delete includes both active and already-deleted records
        const response = await request.delete('/api/tables/12/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            ids: [1, 2, 3],
          },
        })

        // THEN: Returns 200 with count of newly deleted records only
        expect(response.status()).toBe(200)

        const data = await response.json()
        // Only 2 records were active and got soft-deleted
        expect(data.deleted).toBe(2)

        // THEN: All 3 records now have deleted_at set
        const result = await executeQuery(`
        SELECT COUNT(*) as count FROM tasks WHERE deleted_at IS NOT NULL
      `)
        expect(result.rows[0].count).toBe('3')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-DELETE-010: should hard delete batch with permanent=true (admin only)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
        // GIVEN: An admin user and active records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 13,
              name: 'logs',
              fields: [
                { id: 1, name: 'message', type: 'single-line-text', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        await executeQuery(`
        INSERT INTO logs (id, message) VALUES
          (1, 'Log entry 1'),
          (2, 'Log entry 2'),
          (3, 'Log entry 3')
      `)

        // WHEN: Admin batch deletes with permanent: true. The flag travels in the
        // BODY, where the request schema validates it -- a `?permanent=true` query string is not
        // read.
        const response = await request.delete('/api/tables/13/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            ids: [1, 2],
            permanent: true,
          },
        })

        // THEN: Returns 200 with deleted count
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.deleted).toBe(2)

        // THEN: Records are permanently removed from database
        const result = await executeQuery(`
        SELECT COUNT(*) as count FROM logs WHERE id IN (1, 2)
      `)
        expect(result.rows[0].count).toBe('0')

        // THEN: Remaining record still exists
        const remaining = await executeQuery(`SELECT COUNT(*) as count FROM logs WHERE id=3`)
        expect(remaining.rows[0].count).toBe('1')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-DELETE-011: batch delete skips already soft-deleted records and returns count of newly deleted only',
      { tag: ['@spec', '@domain:records'] },
      async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
        // GIVEN: a table with records where some are already soft-deleted
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
        INSERT INTO tasks (id, title, deleted_at) VALUES
          (1, 'Active Task', NULL),
          (2, 'Another Active', NULL),
          (3, 'Already Deleted', NOW())
      `)

        // WHEN: a batch delete request includes both active and already-deleted record IDs
        const response = await request.delete('/api/tables/1/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: [1, 2, 3] },
        })

        // THEN: only newly deleted records are counted in the response
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.deleted).toBe(2)

        // Verify all three now have deleted_at set
        const result = await executeQuery(`
        SELECT COUNT(*) as count FROM tasks WHERE deleted_at IS NOT NULL
      `)
        expect(result.rows[0].count).toBe('3')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-DELETE-012: admin permanent delete with permanent=true hard deletes records',
      { tag: ['@spec', '@domain:records'] },
      async ({ startServerWithSchema, executeQuery, request, createAuthenticatedAdmin }) => {
        // GIVEN: a table with soft-deleted records and an admin user
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        })
        await createAuthenticatedAdmin()

        // Create and soft-delete a record
        const createRes = await request.post('/api/tables/tasks/records', {
          data: { fields: { title: 'To Be Purged' } },
        })
        const record = await createRes.json()
        await request.delete(`/api/tables/tasks/records/${record.id}`)

        // WHEN: admin sends batch delete with permanent=true
        const deleteRes = await request.post('/api/tables/tasks/records/batch/delete', {
          data: { ids: [record.id], permanent: true },
        })
        expect(deleteRes.status()).toBe(200)

        // THEN: records are hard deleted from the database (not just soft-deleted)
        const rows = await executeQuery(`SELECT count(*) as cnt FROM tasks WHERE id = ${record.id}`)
        expect(Number(rows.rows[0].cnt)).toBe(0)
      }
    )

    // ============================================================================
    // Observability: namespaced error logging on batch-delete failure
    //
    // When `batchDeleteProgram`'s Effect pipeline fails for a non-NOT_FOUND
    // reason (e.g. the underlying dynamic table was dropped between auth and
    // delete), the route handler MUST:
    //   1. Surface a sanitized HTTP 5xx with `code: 'INTERNAL_ERROR'` (no
    //      stack traces, no SQL fragments — the existing `sanitizeError`
    //      pipeline already does this).
    //   2. Emit a namespaced stderr log `[tables] batch soft-delete failed`
    //      following the convention of the webhook handler — so operators can grep their production
    //      logs for table-route failures.
    //
    // The HTTP contract is what is asserted here.
    // ============================================================================
    test(
      'APP-TABLES-RECORDS-BATCH-DELETE-ERROR-LOG-001: internal batch-delete failure surfaces 5xx with sanitized shape and a [tables] namespaced log',
      { tag: ['@spec', '@domain:records'] },
      async ({ startServerWithSchema, executeQuery, request, createAuthenticatedAdmin }) => {
        // GIVEN: An admin user and a table with two real records — establishes
        // a baseline batch-delete success path before forcing the failure.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const aRes = await request.post('/api/tables/tasks/records', {
          data: { fields: { title: 'Task A' } },
        })
        const bRes = await request.post('/api/tables/tasks/records', {
          data: { fields: { title: 'Task B' } },
        })
        const a = await aRes.json()
        const b = await bRes.json()

        // WHEN: The underlying physical table is dropped out from under the
        // route — the Hono auth/RBAC gate still passes (the table exists in
        // the `App` schema), but the Effect pipeline's actual DELETE fails
        // at the database layer with a "relation does not exist" error.
        // This is the same failure-injection pattern as the established
        // APP-AUTOMATION-TRIGGER-WEBHOOK-SYNC-DISPATCH-ERROR-LOG-001 spec
        // (drop a system table to force a SeedError).
        await executeQuery(`DROP TABLE tasks`)

        const response = await request.post('/api/tables/tasks/records/batch/delete', {
          data: { ids: [a.id, b.id] },
        })

        // THEN: The route surfaces a sanitized 5xx with the stable error
        // envelope — no raw SQL/stack-trace, no false 2xx that would mask
        // the failure from upstream callers.
        expect(response.status()).toBeGreaterThanOrEqual(500)
        expect(response.status()).toBeLessThan(600)
        const body = (await response.json()) as {
          success?: boolean
          code?: string
          message?: string
        }
        expect(body.success).toBe(false)
        expect(typeof body.code).toBe('string')
        // The sanitized envelope must NOT leak Postgres / SQLite internals.
        const bodyStr = JSON.stringify(body)
        expect(bodyStr).not.toMatch(/relation .* does not exist/i)
        expect(bodyStr).not.toMatch(/SQLITE_ERROR/i)
        expect(bodyStr).not.toMatch(/at Object\./) // no stack frames
      }
    )
  })

  test.describe('Batch restore records', () => {
    test(
      'API-TABLES-RECORDS-BATCH-RESTORE-008: should enforce maximum batch size of 100 records',
      { tag: ['@spec', '@domain:records'] },
      async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
        // GIVEN: A running server with a table that supports delete and restore
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            defaultRole: 'member',
          },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: 'authenticated', delete: 'authenticated' },
            },
          ],
        })

        // WHEN: Attempt to restore 101 record IDs
        await createAuthenticatedMember({ email: 'member@example.com' })
        const ids = Array.from({ length: 101 }, (_, i) => String(i + 1))
        const response = await request.post('/api/tables/1/records/batch/restore', {
          data: { ids },
        })

        // THEN: Returns 400 for exceeding batch size
        expect(response.status()).toBe(400)
      }
    )
  })

  test.describe('Upsert records', () => {
    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-001: should create new records when no match found on matchFields',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with a unique email field and no existing records
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'email', type: 'email' },
                { name: 'name', type: 'single-line-text' },
                { name: 'status', type: 'single-line-text' },
              ],
            },
          ],
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })

        await createAuthenticatedUser({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })

        // WHEN: Batch upsert request is sent with records that don't match any existing ones
        const response = await request.post('/api/tables/contacts/records/upsert', {
          data: {
            records: [
              { fields: { email: 'alice@example.com', name: 'Alice', status: 'active' } },
              { fields: { email: 'bob@example.com', name: 'Bob', status: 'pending' } },
            ],
            matchFields: ['email'],
          },
        })

        // THEN: All records are created with created count in response
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.created).toBe(2)
        expect(body.updated).toBe(0)

        // AND: the rows exist with the values sent. `created`/`updated` are
        // counters the handler computes; a handler that derived `created` from
        // `request.records.length` and inserted nothing would satisfy both
        // assertions above. Count AND read one value back, so the counter is
        // tied to real rows rather than to the request.
        const stored = await executeQuery('SELECT email, name, status FROM contacts ORDER BY email')
        expect(stored.rows).toHaveLength(2)
        expect(stored.rows[0].email).toBe('alice@example.com')
        expect(stored.rows[0].status).toBe('active')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-002: should update existing records when match found on matchFields',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: A table with existing records
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'email', type: 'email' },
                { name: 'name', type: 'single-line-text' },
                { name: 'status', type: 'single-line-text' },
              ],
            },
          ],
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })

        await createAuthenticatedUser({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })

        await executeQuery(
          "INSERT INTO contacts (email, name, status) VALUES ('alice@example.com', 'Alice', 'pending')"
        )

        // WHEN: Batch upsert request matches an existing record by email
        const response = await request.post('/api/tables/contacts/records/upsert', {
          data: {
            records: [
              { fields: { email: 'alice@example.com', name: 'Alice Updated', status: 'active' } },
              { fields: { email: 'charlie@example.com', name: 'Charlie', status: 'new' } },
            ],
            matchFields: ['email'],
          },
        })

        // THEN: Matched record is updated and new record is created
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.created).toBe(1)
        expect(body.updated).toBe(1)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-003: should enforce maximum batch size of 100 records',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A table and an authenticated user
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'email', type: 'email' },
                { name: 'name', type: 'single-line-text' },
              ],
            },
          ],
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })

        await createAuthenticatedUser({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })

        // WHEN: Batch upsert request exceeds 100 records
        const oversizedBatch = Array.from({ length: 101 }, (_, i) => ({
          fields: { email: `user${i}@example.com`, name: `User ${i}` },
        }))

        const response = await request.post('/api/tables/contacts/records/upsert', {
          data: {
            records: oversizedBatch,
            matchFields: ['email'],
          },
        })

        // THEN: Returns 400 Bad Request indicating batch size exceeded
        expect(response.status()).toBe(400)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-004: should return 400 when matchFields array is empty',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A table and an authenticated user
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'email', type: 'email' },
                { name: 'name', type: 'single-line-text' },
              ],
            },
          ],
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })

        await createAuthenticatedUser({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })

        // WHEN: Batch upsert request is sent with empty matchFields
        const response = await request.post('/api/tables/contacts/records/upsert', {
          data: {
            records: [{ fields: { email: 'test@example.com', name: 'Test' } }],
            matchFields: [],
          },
        })

        // THEN: Returns 400 Bad Request
        expect(response.status()).toBe(400)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-005: should return 401 when not authenticated',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema }) => {
        // GIVEN: A table with auth enabled but no authenticated session
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'email', type: 'email' },
                { name: 'name', type: 'single-line-text' },
              ],
            },
          ],
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })

        // WHEN: Batch upsert request is sent without authentication
        const response = await request.post('/api/tables/contacts/records/upsert', {
          data: {
            records: [{ fields: { email: 'test@example.com', name: 'Test' } }],
            matchFields: ['email'],
          },
        })

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-006: should return response with created and updated counts',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: A table with some existing records
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'email', type: 'email' },
                { name: 'name', type: 'single-line-text' },
              ],
            },
          ],
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })

        await createAuthenticatedUser({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })

        await executeQuery(
          "INSERT INTO contacts (email, name) VALUES ('existing@example.com', 'Existing User')"
        )

        // WHEN: Batch upsert mixes creates and updates
        const response = await request.post('/api/tables/contacts/records/upsert', {
          data: {
            records: [
              { fields: { email: 'existing@example.com', name: 'Updated User' } },
              { fields: { email: 'new1@example.com', name: 'New User 1' } },
              { fields: { email: 'new2@example.com', name: 'New User 2' } },
            ],
            matchFields: ['email'],
          },
        })

        // THEN: Response includes separate created and updated counts
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.created).toBe(2)
        expect(body.updated).toBe(1)
      }
    )
  })

  test.describe('Malformed request body', () => {
    /**
     * `handleBatchDelete` and `handleBatchRestore` each read the body twice: a pre-guard for the
     * size limit, then `validateRequest(c, <schema>)` for the real decode. A body that is not JSON
     * — or a `DELETE` sent with no body at all, since the same handler serves `DELETE
     * /api/tables/:tableId/records/batch` — must get through the first read and reach the
     * validator, whose canonical answer is a 400: a caller's typo is a client error, never a 500
     * that reads like a server fault.
     *
     * The malformed body MUST be a `Buffer`. Playwright's `data` option is JSON-serialised when it
     * is a plain string and the content-type is JSON, so passing the truncated text as a string
     * puts a VALID JSON string on the wire (the text, quoted and escaped) rather than the invalid
     * JSON: the route then answers 400 `'Validation failed'` (the schema rejecting a string where
     * an object was due) — the right status for the wrong reason.
     */
    test(
      'API-TABLES-RECORDS-BATCH-DELETE-014: a non-JSON body returns the canonical 400, not a 500',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: An authenticated user and a table holding one deletable row
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 14,
              name: 'bd_014',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`INSERT INTO bd_014 (id, name) VALUES (7001, 'Deletable')`)

        // Positive control: this caller really can delete through this route,
        // so the failure below is about the BODY and not about auth or the table.
        const ok = await request.post('/api/tables/14/records/batch/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: ['7001'] },
        })
        expect(ok.status()).toBe(200)

        // WHEN: The same caller sends a body that is not JSON
        const response = await request.post('/api/tables/14/records/batch/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: Buffer.from('{"ids": ['),
        })

        // THEN: 400 with the canonical validation envelope.
        expect(response.status()).toBe(400)
        const body = decodeOrThrow(validationErrorResponseSchema)(await response.json())
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.message).toBe('Invalid JSON body')
        expect(body.errors.map((e) => e.field)).toContain('body')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-RESTORE-011: a non-JSON body returns the canonical 400, not a 500',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: An authenticated user and a soft-deleted row to restore
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 11,
              name: 'br_011',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`INSERT INTO br_011 (id, name) VALUES (8001, 'Restorable')`)
        const deleted = await request.post('/api/tables/11/records/batch/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: ['8001'] },
        })
        expect(deleted.status()).toBe(200)

        // Positive control: restore genuinely works for this caller and row.
        const ok = await request.post('/api/tables/11/records/batch/restore', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: ['8001'] },
        })
        expect(ok.status()).toBe(200)

        // WHEN: The same caller sends a body that is not JSON
        const response = await request.post('/api/tables/11/records/batch/restore', {
          headers: { 'Content-Type': 'application/json' },
          data: Buffer.from('not json at all'),
        })

        // THEN: 400 with the canonical validation envelope.
        expect(response.status()).toBe(400)
        const body = decodeOrThrow(validationErrorResponseSchema)(await response.json())
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.message).toBe('Invalid JSON body')
        expect(body.errors.map((e) => e.field)).toContain('body')
      }
    )
  })

  // ============================================================================
  // @regression test (exactly one) - OPTIMIZED integration
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // tables[] schema (19 distinct bd_NNN / br_NNN / bup_NNN tables, one per
  // @spec). Each test.step hits its own table via /api/tables/N/... and uses
  // a distinct user email (signOut() between fixture calls). @spec tests
  // cover the identical scenarios with their own per-test server.
  // ============================================================================

  test(
    'API-RECORDS-BATCH-OPERATIONS-DELETE-RESTORE-UPSERT-REGRESSION: developer can complete full batch delete, restore, and upsert workflows',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      signOut,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
    }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned tables schema covering all 19 scenarios', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              defaultRole: 'member',
            },
            tables: [
              // ───────── Batch Delete steps 1-12 ─────────
              // BD-001: 200 with soft deleted count
              {
                id: 1,
                name: 'bd_001',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // BD-002: 404 + rollback on missing id
              {
                id: 2,
                name: 'bd_002',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // BD-003: 413 over 1000 IDs
              {
                id: 3,
                name: 'bd_003',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // BD-004: 401 unauthenticated
              {
                id: 4,
                name: 'bd_004',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // BD-005: 403 member denied (admin-only delete)
              {
                id: 5,
                name: 'bd_005',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
                permissions: { delete: ['admin'] },
              },
              // BD-006: 403 viewer denied
              {
                id: 6,
                name: 'bd_006',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // BD-007: admin full delete
              {
                id: 7,
                name: 'bd_007',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email', required: true },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // BD-008: authenticated user with delete permission
              {
                id: 8,
                name: 'bd_008',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-line-text' },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // BD-009: skip already soft-deleted (count newly deleted only)
              {
                id: 9,
                name: 'bd_009',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // BD-010: permanent=true hard delete (admin)
              {
                id: 10,
                name: 'bd_010',
                fields: [
                  { id: 1, name: 'message', type: 'single-line-text', required: true },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // BD-011: skip already soft-deleted (duplicate of BD-009 with different setup)
              {
                id: 11,
                name: 'bd_011',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // BD-012: permanent=true hard delete after soft-delete (admin)
              {
                id: 12,
                name: 'bd_012',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
              // ───────── Batch Restore step (1 step) ─────────
              // BR-008: 400 on >100 restore IDs (needs authenticated read+delete perms)
              {
                id: 13,
                name: 'br_008',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'authenticated', delete: 'authenticated' },
              },
              // ───────── Upsert steps 1-6 (ids 14-19) ─────────
              // BUP-001: creates new records
              {
                id: 14,
                name: 'bup_001',
                fields: [
                  { name: 'email', type: 'email' },
                  { name: 'name', type: 'single-line-text' },
                  { name: 'status', type: 'single-line-text' },
                ],
              },
              // BUP-002: updates existing
              {
                id: 15,
                name: 'bup_002',
                fields: [
                  { name: 'email', type: 'email' },
                  { name: 'name', type: 'single-line-text' },
                  { name: 'status', type: 'single-line-text' },
                ],
              },
              // BUP-003: 400 over 100 records
              {
                id: 16,
                name: 'bup_003',
                fields: [
                  { name: 'email', type: 'email' },
                  { name: 'name', type: 'single-line-text' },
                ],
              },
              // BUP-004: 400 empty matchFields
              {
                id: 17,
                name: 'bup_004',
                fields: [
                  { name: 'email', type: 'email' },
                  { name: 'name', type: 'single-line-text' },
                ],
              },
              // BUP-005: 401 unauthenticated
              {
                id: 18,
                name: 'bup_005',
                fields: [
                  { name: 'email', type: 'email' },
                  { name: 'name', type: 'single-line-text' },
                ],
              },
              // BUP-006: created + updated counts
              {
                id: 19,
                name: 'bup_006',
                fields: [
                  { name: 'email', type: 'email' },
                  { name: 'name', type: 'single-line-text' },
                ],
              },
            ],
          },
          // Short rate-limit window so 19 sequential sign-ups don't trip
          // the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      // ───────────────────────── Batch Delete ─────────────────────────

      await test.step('API-TABLES-RECORDS-BATCH-DELETE-001: returns 200 with soft deleted count', async () => {
        await executeQuery(`
          INSERT INTO bd_001 (id, email, name) VALUES
            (1, 'u1@example.com', 'One'),
            (2, 'u2@example.com', 'Two'),
            (3, 'u3@example.com', 'Three')
        `)
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bd001@example.com' })
        const response = await request.delete('/api/tables/1/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: [1, 2] },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.deleted).toBe(2)
      })

      await test.step('API-TABLES-RECORDS-BATCH-DELETE-002: non-existent ID returns 404 and rolls back', async () => {
        await executeQuery(
          `INSERT INTO bd_002 (id, email, name) VALUES (1, 'john@example.com', 'John')`
        )
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bd002@example.com' })
        const response = await request.delete('/api/tables/2/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: [1, 9999] },
        })
        await expect404NotFound(response)
        const rollbackCheck = await executeQuery(`SELECT deleted_at FROM bd_002 WHERE id=1`)
        expect(rollbackCheck.deleted_at).toBeNull()
      })

      await test.step('API-TABLES-RECORDS-BATCH-DELETE-003: exceeding 1000 ID limit returns 413', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bd003@example.com' })
        const ids = Array.from({ length: 1001 }, (_, i) => i + 1)
        const response = await request.delete('/api/tables/3/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids },
        })
        await expect413PayloadTooLarge(response, {
          errorMessage: 'Batch size exceeds maximum of 1000 records',
        })
      })

      await test.step('API-TABLES-RECORDS-BATCH-DELETE-004: unauthenticated request returns 401', async () => {
        await executeQuery(`
          INSERT INTO bd_004 (id, name) VALUES (1, 'Alice'), (2, 'Bob')
        `)
        await signOut().catch(() => {})
        const response = await request.delete('/api/tables/4/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: [1, 2] },
        })
        await expect401Unauthorized(response)
      })

      await test.step('API-TABLES-RECORDS-BATCH-DELETE-005: member without delete permission is denied (404 S1)', async () => {
        await executeQuery(`
          INSERT INTO bd_005 (id, name) VALUES (1, 'Alice'), (2, 'Bob')
        `)
        await signOut().catch(() => {})
        await createAuthenticatedMember({ name: 'Member', email: 'member-bd005@example.com' })
        const response = await request.delete('/api/tables/5/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: [1, 2] },
        })
        // S1: anti-enumeration
        expect(response.status()).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-BATCH-DELETE-006: viewer is denied (404 S1)', async () => {
        await executeQuery(`
          INSERT INTO bd_006 (id, name) VALUES (1, 'P1'), (2, 'P2')
        `)
        await signOut().catch(() => {})
        await createAuthenticatedViewer({ name: 'Viewer', email: 'viewer-bd006@example.com' })
        const response = await request.delete('/api/tables/6/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: [1, 2] },
        })
        // S1: anti-enumeration
        expect(response.status()).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-BATCH-DELETE-007: admin has full delete access', async () => {
        await executeQuery(`
          INSERT INTO bd_007 (id, name, email) VALUES
            (1, 'Alice', 'a@example.com'),
            (2, 'Bob', 'b@example.com'),
            (3, 'Charlie', 'c@example.com')
        `)
        await signOut().catch(() => {})
        await createAuthenticatedAdmin({ name: 'Admin', email: 'admin-bd007@example.com' })
        const response = await request.delete('/api/tables/7/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: [1, 2] },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.deleted).toBe(2)
      })

      await test.step('API-TABLES-RECORDS-BATCH-DELETE-008: authenticated user with delete permission succeeds', async () => {
        await executeQuery(`
          INSERT INTO bd_008 (id, name, status) VALUES
            (1, 'Project Alpha', 'active'),
            (2, 'Project Beta', 'active'),
            (3, 'Project Gamma', 'active')
        `)
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bd008@example.com' })
        const response = await request.delete('/api/tables/8/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: [1, 2] },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.deleted).toBe(2)
      })

      await test.step('API-TABLES-RECORDS-BATCH-DELETE-009: skips already soft-deleted records (counts newly deleted only)', async () => {
        await executeQuery(`
          INSERT INTO bd_009 (id, title, deleted_at) VALUES
            (1, 'Active', NULL),
            (2, 'Already Deleted', NOW()),
            (3, 'Another Active', NULL)
        `)
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bd009@example.com' })
        const response = await request.delete('/api/tables/9/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: [1, 2, 3] },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.deleted).toBe(2)
      })

      await test.step('API-TABLES-RECORDS-BATCH-DELETE-010: permanent=true hard deletes (admin)', async () => {
        await executeQuery(`
          INSERT INTO bd_010 (id, message) VALUES (1, 'Log 1'), (2, 'Log 2'), (3, 'Log 3')
        `)
        await signOut().catch(() => {})
        await createAuthenticatedAdmin({ name: 'Admin', email: 'admin-bd010@example.com' })
        const response = await request.delete('/api/tables/10/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: [1, 2], permanent: true },
        })
        expect(response.status()).toBe(200)
        const result = await executeQuery(`SELECT COUNT(*) as count FROM bd_010 WHERE id IN (1, 2)`)
        expect(result.rows[0].count).toBe('0')
      })

      await test.step('API-TABLES-RECORDS-BATCH-DELETE-011: skips already soft-deleted and returns count of newly deleted only', async () => {
        await executeQuery(`
          INSERT INTO bd_011 (id, title, deleted_at) VALUES
            (1, 'Active', NULL),
            (2, 'Another Active', NULL),
            (3, 'Already Deleted', NOW())
        `)
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bd011@example.com' })
        const response = await request.delete('/api/tables/11/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: [1, 2, 3] },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.deleted).toBe(2)
      })

      await test.step('API-TABLES-RECORDS-BATCH-DELETE-012: admin permanent=true hard deletes after soft-delete', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedAdmin({ name: 'Admin', email: 'admin-bd012@example.com' })
        const createRes = await request.post('/api/tables/12/records', {
          data: { fields: { title: 'To Be Purged' } },
        })
        const record = await createRes.json()
        await request.delete(`/api/tables/12/records/${record.id}`)
        const deleteRes = await request.post('/api/tables/12/records/batch/delete', {
          data: { ids: [record.id], permanent: true },
        })
        expect(deleteRes.status()).toBe(200)
        const rows = await executeQuery(
          `SELECT count(*) as cnt FROM bd_012 WHERE id = ${record.id}`
        )
        expect(Number(rows.rows[0].cnt)).toBe(0)
      })

      await test.step('API-TABLES-RECORDS-BATCH-DELETE-014: a non-JSON body returns the canonical 400, not a 500', async () => {
        // Reuses `bd_012` and the admin session established above: this step is
        // about the BODY. The soft delete below is the control that the route
        // still works for this caller on this table.
        const createRes = await request.post('/api/tables/12/records', {
          data: { fields: { title: 'Deletable' } },
        })
        const record = await createRes.json()
        const ok = await request.post('/api/tables/12/records/batch/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { ids: [String(record.id)] },
        })
        expect(ok.status()).toBe(200)

        // The malformed body MUST be a `Buffer`: a plain string is
        // JSON-serialised by Playwright under a JSON content-type and reaches
        // the 400 from the schema branch instead of the parse branch.
        const response = await request.post('/api/tables/12/records/batch/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: Buffer.from('{"ids": ['),
        })
        expect(response.status()).toBe(400)
        const body = decodeOrThrow(validationErrorResponseSchema)(await response.json())
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.message).toBe('Invalid JSON body')
        expect(body.errors.map((e) => e.field)).toContain('body')
      })

      // ───────────────────────── Batch Restore ─────────────────────────

      await test.step('API-TABLES-RECORDS-BATCH-RESTORE-008: enforces maximum batch size of 100 records', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedMember({ name: 'Member', email: 'member-br008@example.com' })
        const ids = Array.from({ length: 101 }, (_, i) => String(i + 1))
        const response = await request.post('/api/tables/13/records/batch/restore', {
          data: { ids },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-TABLES-RECORDS-BATCH-RESTORE-011: a non-JSON body returns the canonical 400, not a 500', async () => {
        // Same table and session as the step above. The restore handler reads the body as delete
        // does, so it is asserted on the same boot.
        const response = await request.post('/api/tables/13/records/batch/restore', {
          headers: { 'Content-Type': 'application/json' },
          data: Buffer.from('{"ids": ['),
        })
        expect(response.status()).toBe(400)
        const body = decodeOrThrow(validationErrorResponseSchema)(await response.json())
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.message).toBe('Invalid JSON body')
        expect(body.errors.map((e) => e.field)).toContain('body')
      })

      // ───────────────────────── Upsert ─────────────────────────

      await test.step('API-TABLES-RECORDS-BATCH-UPSERT-001: creates new records when no match found', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          email: 'admin-bup001@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })
        const response = await request.post('/api/tables/14/records/upsert', {
          data: {
            records: [
              { fields: { email: 'alice@example.com', name: 'Alice', status: 'active' } },
              { fields: { email: 'bob@example.com', name: 'Bob', status: 'pending' } },
            ],
            matchFields: ['email'],
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.created).toBe(2)
        expect(body.updated).toBe(0)
      })

      await test.step('API-TABLES-RECORDS-BATCH-UPSERT-002: updates existing records when match found', async () => {
        await executeQuery(
          "INSERT INTO bup_002 (email, name, status) VALUES ('alice@example.com', 'Alice', 'pending')"
        )
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          email: 'admin-bup002@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })
        const response = await request.post('/api/tables/15/records/upsert', {
          data: {
            records: [
              { fields: { email: 'alice@example.com', name: 'Alice Updated', status: 'active' } },
              { fields: { email: 'charlie@example.com', name: 'Charlie', status: 'new' } },
            ],
            matchFields: ['email'],
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.created).toBe(1)
        expect(body.updated).toBe(1)
      })

      await test.step('API-TABLES-RECORDS-BATCH-UPSERT-003: enforces maximum batch size of 100 records', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          email: 'admin-bup003@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })
        const oversized = Array.from({ length: 101 }, (_, i) => ({
          fields: { email: `user${i}@example.com`, name: `User ${i}` },
        }))
        const response = await request.post('/api/tables/16/records/upsert', {
          data: { records: oversized, matchFields: ['email'] },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-TABLES-RECORDS-BATCH-UPSERT-004: returns 400 when matchFields array is empty', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          email: 'admin-bup004@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })
        const response = await request.post('/api/tables/17/records/upsert', {
          data: {
            records: [{ fields: { email: 'test@example.com', name: 'Test' } }],
            matchFields: [],
          },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-TABLES-RECORDS-BATCH-UPSERT-005: returns 401 when not authenticated', async () => {
        await signOut().catch(() => {})
        // No authentication
        const response = await request.post('/api/tables/18/records/upsert', {
          data: {
            records: [{ fields: { email: 'test@example.com', name: 'Test' } }],
            matchFields: ['email'],
          },
        })
        expect(response.status()).toBe(401)
      })

      await test.step('API-TABLES-RECORDS-BATCH-UPSERT-006: returns response with created and updated counts', async () => {
        await executeQuery(
          "INSERT INTO bup_006 (email, name) VALUES ('existing@example.com', 'Existing')"
        )
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          email: 'admin-bup006@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })
        const response = await request.post('/api/tables/19/records/upsert', {
          data: {
            records: [
              { fields: { email: 'existing@example.com', name: 'Updated User' } },
              { fields: { email: 'new1@example.com', name: 'New User 1' } },
              { fields: { email: 'new2@example.com', name: 'New User 2' } },
            ],
            matchFields: ['email'],
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.created).toBe(2)
        expect(body.updated).toBe(1)
      })

      // LAST: this step DROPS a physical table to inject the failure, so nothing
      // may run after it. `bd_001` is chosen because the very first step is its only other user.
      await test.step('APP-TABLES-RECORDS-BATCH-DELETE-ERROR-LOG-001: an internal batch-delete failure surfaces a sanitized 5xx', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedAdmin({
          email: 'admin-bd-errorlog@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })

        // Seeded through SQL with EXPLICIT ids, matching how BD-001 seeded this
        // table. Creating through the API instead returns 409: the earlier raw
        // INSERT named ids 1-3 without advancing the Postgres sequence, so the
        // API's next insert collides on id 1.
        await executeQuery(`
          INSERT INTO bd_001 (id, email, name) VALUES
            (9001, 'errorlog-a@example.com', 'Task A'),
            (9002, 'errorlog-b@example.com', 'Task B')
        `)

        // Control: the rows really are there and deletable through this route
        // BEFORE the fault is injected, so the 5xx below is the dropped table and
        // not a route that always fails.
        const baseline = await request.post('/api/tables/bd_001/records/batch/delete', {
          data: { ids: ['9001'] },
        })
        expect(baseline.status()).toBe(200)

        // The Hono auth/RBAC gate still passes -- the table exists in the `App`
        // schema -- but the Effect pipeline's DELETE now fails at the database
        // layer. Same failure-injection pattern as the established
        // APP-AUTOMATION-TRIGGER-WEBHOOK-SYNC-DISPATCH-ERROR-LOG-001 spec.
        await executeQuery(`DROP TABLE bd_001`)

        const response = await request.post('/api/tables/bd_001/records/batch/delete', {
          data: { ids: ['9002'] },
        })

        // A sanitized 5xx, not a false 2xx that would mask the failure upstream.
        expect(response.status()).toBeGreaterThanOrEqual(500)
        expect(response.status()).toBeLessThan(600)
        const body = (await response.json()) as {
          success?: boolean
          code?: string
        }
        expect(body.success).toBe(false)
        expect(typeof body.code).toBe('string')

        // ...and the envelope leaks no engine internals or stack frames.
        const bodyStr = JSON.stringify(body)
        expect(bodyStr).not.toMatch(/relation .* does not exist/i)
        expect(bodyStr).not.toMatch(/SQLITE_ERROR/i)
        expect(bodyStr).not.toMatch(/at Object\./)
      })
    }
  )
})
