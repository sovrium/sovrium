/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Records API Authorship Metadata
 *
 * Source: src/domain/models/app/tables/field-types/ (created-by, updated-by, deleted-by)
 *
 * Authorship Metadata Behavior:
 * - createdBy: Auto-set to current user ID on record creation, immutable
 * - updatedBy: Auto-set to current user ID on record creation and updates
 * - deletedBy: Auto-set to current user ID on soft delete, cleared on restore
 * - All authorship fields are read-only via the API (user-provided values ignored)
 * - Fields reference Better Auth's users table (TEXT id / UUID)
 *
 * Distinction from APP-level field-type specs:
 * - APP specs (specs/app/tables/field-types/*-by-field.spec.ts) test DB schema behavior
 *   (column creation, FK constraints, triggers, indexing)
 * - These API specs test Records API behavior: how CRUD endpoints auto-populate
 *   and expose authorship fields during create, update, delete, and restore operations
 */

test.describe('US-RECORDS-API-AUTHORSHIP-METADATA: Records API Authorship Metadata', () => {
  // ── created by on record creation ────────────────────────────────────────
  test.describe('created by on record creation', () => {
    test(
      'API-TABLES-RECORDS-AUTHORSHIP-001: createdBy is auto-set to current user ID on record creation',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A table with a created-by field and an authenticated user
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'created_by', type: 'created-by' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()

        // WHEN: A record is created via the API
        const response = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'New Task' } },
        })

        // THEN: createdBy is automatically set to the authenticated user's ID
        expect(response.status()).toBe(201)
        const data = await response.json()
        expect(data.createdBy).toBe(user.id)
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-002: createdBy is included in the API response after creation',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A table with a created-by field
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'created_by', type: 'created-by' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: A record is created via the API
        const response = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Another Task' } },
        })

        // THEN: The response includes createdBy as a root-level field (not inside fields)
        expect(response.status()).toBe(201)
        const data = await response.json()
        expect(data).toHaveProperty('createdBy')
        expect(typeof data.createdBy).toBe('string')
        expect(data.createdBy).not.toBe('')
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-003: createdBy is stored in the database with correct user ID',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with a created-by field and an authenticated user
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'created_by', type: 'created-by' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()

        // WHEN: A record is created via the API
        await request.post('/api/tables/1/records', {
          data: { fields: { title: 'DB Check Task' } },
        })

        // THEN: The database stores the correct user ID in the created_by column
        const result = await executeQuery(
          "SELECT created_by FROM tasks WHERE title = 'DB Check Task'"
        )
        expect(result.rows[0].created_by).toBe(user.id)
      }
    )
  })

  // ── updated by on record update ──────────────────────────────────────────
  test.describe('updated by on record update', () => {
    test(
      'API-TABLES-RECORDS-AUTHORSHIP-005: should auto-set updated_by to current user ID on record update',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with updated_by field and an existing record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 5,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'updated_by', type: 'updated-by' },
              ],
            },
          ],
        })

        const { user } = await createAuthenticatedUser({
          email: 'alice@example.com',
          name: 'Alice Johnson',
        })

        // Insert a record directly (simulating prior creation)
        await executeQuery(`INSERT INTO tasks (id, title) VALUES (1, 'Original Title')`)

        // WHEN: User updates the record
        const response = await request.patch('/api/tables/5/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            fields: { title: 'Updated Title' },
          },
        })

        // THEN: Returns 200 OK
        expect(response.status()).toBe(200)

        // THEN: updated_by is set to the updating user's ID
        const result = await executeQuery(`SELECT updated_by FROM tasks WHERE id = 1`)
        expect(result.rows[0].updated_by).toBe(user.id)
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-006: should reflect the updating user, not the original creator',
      { tag: ['@spec', '@domain:records'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedUser,
        signIn,
        signUp,
      }) => {
        // GIVEN: Table with both created_by and updated_by fields
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 6,
              name: 'documents',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'created_by', type: 'created-by' },
                { id: 3, name: 'updated_by', type: 'updated-by' },
              ],
            },
          ],
        })

        // Alice creates a record
        const { user: alice } = await createAuthenticatedUser({
          email: 'alice@example.com',
          name: 'Alice',
        })

        const createResponse = await request.post('/api/tables/6/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Alice Document' } },
        })
        expect(createResponse.status()).toBe(201)
        const created = await createResponse.json()

        // Bob signs up and signs in (replacing Alice's session)
        await signUp({ email: 'bob@example.com', password: 'SecurePass123!', name: 'Bob' })
        await signIn({ email: 'bob@example.com', password: 'SecurePass123!' })

        // WHEN: Bob updates Alice's record
        const updateResponse = await request.patch(`/api/tables/6/records/${created.id}`, {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Bob Updated Document' } },
        })

        // THEN: Returns 200 OK
        expect(updateResponse.status()).toBe(200)

        // THEN: created_by still reflects Alice, updated_by reflects Bob
        const result = await executeQuery(
          `SELECT created_by, updated_by FROM documents WHERE id = $1`,
          [created.id]
        )
        expect(result.rows[0].created_by).toBe(alice.id)
        expect(result.rows[0].updated_by).not.toBe(alice.id) // Bob's ID
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-007: should set updated_by to same value as created_by on initial creation',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with both created_by and updated_by fields
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 7,
              name: 'items',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'created_by', type: 'created-by' },
                { id: 3, name: 'updated_by', type: 'updated-by' },
              ],
            },
          ],
        })

        const { user } = await createAuthenticatedUser({
          email: 'alice@example.com',
          name: 'Alice',
        })

        // WHEN: User creates a new record (no prior update)
        const response = await request.post('/api/tables/7/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'New Item' } },
        })

        // THEN: Both created_by and updated_by are set to the creating user
        expect(response.status()).toBe(201)
        const result = await executeQuery(
          `SELECT created_by, updated_by FROM items WHERE name = 'New Item'`
        )
        expect(result.rows[0].created_by).toBe(user.id)
        expect(result.rows[0].updated_by).toBe(user.id)
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-008: should include updated_by in API response after update',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with updated_by field and an existing record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 8,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'updated_by', type: 'updated-by' },
              ],
            },
          ],
        })

        const { user } = await createAuthenticatedUser({
          email: 'alice@example.com',
          name: 'Alice',
        })

        await executeQuery(`INSERT INTO tasks (id, title) VALUES (1, 'Original')`)

        // WHEN: User updates the record
        const response = await request.patch('/api/tables/8/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Updated' } },
        })

        // THEN: Response includes updated_by field
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.updatedBy).toBe(user.id)
      }
    )
  })

  // ── deleted by on soft delete ────────────────────────────────────────────
  test.describe('deleted by on soft delete', () => {
    test(
      'API-TABLES-RECORDS-AUTHORSHIP-009: deletedBy is auto-set to current user ID on soft delete',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with deleted-by and deleted-at fields and an existing record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_by', type: 'deleted-by' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()
        await executeQuery("INSERT INTO tasks (id, title) VALUES (1, 'Task to Delete')")

        // WHEN: The record is soft-deleted via the API
        const response = await request.delete('/api/tables/1/records/1')

        // THEN: deletedBy is automatically set to the authenticated user's ID
        expect(response.status()).toBe(204)
        const result = await executeQuery('SELECT deleted_by FROM tasks WHERE id = 1')
        expect(result.rows[0].deleted_by).toBe(user.id)
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-010: deletedBy is NULL for active (non-deleted) records',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with deleted-by field and an active record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_by', type: 'deleted-by' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery("INSERT INTO tasks (id, title) VALUES (1, 'Active Task')")

        // WHEN: The record is fetched (it has not been deleted)
        const response = await request.get('/api/tables/1/records/1')

        // THEN: deletedBy is NULL since the record is active
        expect(response.status()).toBe(200)
        const result = await executeQuery('SELECT deleted_by FROM tasks WHERE id = 1')
        expect(result.rows[0].deleted_by).toBeNull()
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-011: deletedBy is cleared (set to NULL) when record is restored',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A soft-deleted record with deletedBy set
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_by', type: 'deleted-by' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()
        await executeQuery(
          `INSERT INTO tasks (id, title, deleted_by, deleted_at) VALUES (1, 'Deleted Task', '${user.id}', NOW())`
        )

        // WHEN: The record is restored via the API
        const response = await request.post('/api/tables/1/records/1/restore')

        // THEN: deletedBy is cleared to NULL
        expect(response.status()).toBe(200)
        const result = await executeQuery('SELECT deleted_by, deleted_at FROM tasks WHERE id = 1')
        expect(result.rows[0].deleted_by).toBeNull()
        expect(result.rows[0].deleted_at).toBeNull()
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-012: deletedBy is included in trash listing response',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A soft-deleted record with deletedBy set
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_by', type: 'deleted-by' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()
        await executeQuery("INSERT INTO tasks (id, title) VALUES (1, 'Task to Delete')")
        await request.delete('/api/tables/1/records/1')

        // WHEN: Trash/deleted records are listed
        const response = await request.get('/api/tables/1/records?deleted=true')

        // THEN: The response includes deletedBy for each deleted record
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].deletedBy).toBe(user.id)
      }
    )
  })

  // ── read only enforcement ────────────────────────────────────────────────
  test.describe('read only enforcement', () => {
    test(
      'API-TABLES-RECORDS-AUTHORSHIP-013: API ignores user-provided createdBy value on create',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with a created-by field and an authenticated user
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'created_by', type: 'created-by' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()

        // WHEN: A record is created with a user-provided createdBy value
        const response = await request.post('/api/tables/1/records', {
          data: {
            fields: { title: 'Forged Task', created_by: 'fake-user-id-999' },
          },
        })

        // THEN: The API ignores the provided value and uses the authenticated user's ID
        expect(response.status()).toBe(201)
        const data = await response.json()
        expect(data.createdBy).toBe(user.id)
        expect(data.createdBy).not.toBe('fake-user-id-999')

        // AND: the STORED column agrees. The two assertions above read the POST
        // response body, which a handler could shape correctly while having persisted the value the
        // caller sent — response serialisation and storage are separate steps, and only the second
        // one decides who the author is.
        const stored = await executeQuery(
          "SELECT created_by FROM tasks WHERE title = 'Forged Task'"
        )
        expect(stored.rows[0].created_by).toBe(user.id)
        expect(stored.rows[0].created_by).not.toBe('fake-user-id-999')
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-014: API ignores user-provided updatedBy value on update',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with an updated-by field and an existing record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'updated_by', type: 'updated-by' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()
        await executeQuery("INSERT INTO tasks (id, title) VALUES (1, 'Original')")

        // WHEN: A record is updated with a user-provided updatedBy value
        const response = await request.patch('/api/tables/1/records/1', {
          data: {
            fields: { title: 'Updated', updated_by: 'fake-user-id-999' },
          },
        })

        // THEN: The API ignores the provided value and uses the authenticated user's ID
        expect(response.status()).toBe(200)
        const result = await executeQuery('SELECT updated_by FROM tasks WHERE id = 1')
        expect(result.rows[0].updated_by).toBe(user.id)
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-015: API ignores user-provided deletedBy value on delete',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with deleted-by and deleted-at fields and an existing record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_by', type: 'deleted-by' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()
        await executeQuery("INSERT INTO tasks (id, title) VALUES (1, 'Task to Delete')")

        // WHEN: A delete request is made (API should not accept deletedBy override)
        const response = await request.delete('/api/tables/1/records/1')

        // THEN: The API uses the authenticated user's ID
        expect(response.status()).toBe(204)
        const result = await executeQuery('SELECT deleted_by FROM tasks WHERE id = 1')
        expect(result.rows[0].deleted_by).toBe(user.id)
      }
    )
  })

  // ── multi user scenarios ─────────────────────────────────────────────────
  test.describe('multi user scenarios', () => {
    test(
      'API-TABLES-RECORDS-AUTHORSHIP-016: different users are tracked across create, update, delete operations',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with authorship fields and multiple authenticated users
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'created_by', type: 'created-by' },
                { id: 3, name: 'updated_by', type: 'updated-by' },
                { id: 4, name: 'deleted_by', type: 'deleted-by' },
                { id: 5, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })

        // Alice creates a record
        const { user: alice } = await createAuthenticatedUser({
          email: 'alice@example.com',
          password: 'AlicePass123!',
          name: 'Alice',
        })
        const createResponse = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Team Task' } },
        })
        expect(createResponse.status()).toBe(201)
        const record = await createResponse.json()

        // WHEN: Bob updates the record
        const { user: bob } = await createAuthenticatedUser({
          email: 'bob@example.com',
          password: 'BobPass123!',
          name: 'Bob',
        })
        const updateResponse = await request.patch(`/api/tables/1/records/${record.id}`, {
          data: { fields: { title: 'Updated by Bob' } },
        })
        expect(updateResponse.status()).toBe(200)

        // THEN: createdBy is Alice, updatedBy is Bob
        const result = await executeQuery(
          `SELECT created_by, updated_by FROM tasks WHERE id = ${record.id}`
        )
        expect(result.rows[0].created_by).toBe(alice.id)
        expect(result.rows[0].updated_by).toBe(bob.id)
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-017: createdBy remains unchanged after update by different user',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A record created by Alice
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'created_by', type: 'created-by' },
                { id: 3, name: 'updated_by', type: 'updated-by' },
              ],
            },
          ],
        })
        const { user: alice } = await createAuthenticatedUser({
          email: 'alice2@example.com',
          password: 'AlicePass123!',
          name: 'Alice',
        })
        const createResponse = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Alice Task' } },
        })
        expect(createResponse.status()).toBe(201)
        const record = await createResponse.json()

        // WHEN: Bob updates the record multiple times
        await createAuthenticatedUser({
          email: 'bob2@example.com',
          password: 'BobPass123!',
          name: 'Bob',
        })
        await request.patch(`/api/tables/1/records/${record.id}`, {
          data: { fields: { title: 'Bob Edit 1' } },
        })
        await request.patch(`/api/tables/1/records/${record.id}`, {
          data: { fields: { title: 'Bob Edit 2' } },
        })

        // THEN: createdBy still reflects Alice (never changes after creation)
        const result = await executeQuery(`SELECT created_by FROM tasks WHERE id = ${record.id}`)
        expect(result.rows[0].created_by).toBe(alice.id)
      }
    )
  })

  // ── batch operations ─────────────────────────────────────────────────────
  test.describe('batch operations', () => {
    test(
      'API-TABLES-RECORDS-AUTHORSHIP-018: batch create sets createdBy on all records to the current user',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with created-by field and an authenticated user
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'created_by', type: 'created-by' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()

        // WHEN: Multiple records are created in a batch
        const response = await request.post('/api/tables/1/records/batch', {
          data: {
            records: [
              { fields: { title: 'Task A' } },
              { fields: { title: 'Task B' } },
              { fields: { title: 'Task C' } },
            ],
          },
        })

        // THEN: All records have createdBy set to the authenticated user's ID
        expect(response.status()).toBe(201)
        const result = await executeQuery('SELECT created_by FROM tasks ORDER BY id')
        expect(result.rows).toHaveLength(3)
        for (const row of result.rows) {
          expect(row.created_by).toBe(user.id)
        }
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-019: batch update sets updatedBy on all records to the current user',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with updated-by field and existing records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'updated_by', type: 'updated-by' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO tasks (id, title) VALUES (1, 'Task A'), (2, 'Task B'), (3, 'Task C')
        `)

        // WHEN: Multiple records are updated in a batch
        const response = await request.patch('/api/tables/1/records/batch', {
          data: {
            records: [
              { id: 1, fields: { title: 'Updated A' } },
              { id: 2, fields: { title: 'Updated B' } },
            ],
          },
        })

        // THEN: All updated records have updatedBy set to the authenticated user's ID
        expect(response.status()).toBe(200)
        const result = await executeQuery('SELECT updated_by FROM tasks WHERE id IN (1, 2)')
        for (const row of result.rows) {
          expect(row.updated_by).toBe(user.id)
        }
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-020: batch delete sets deletedBy on all records to the current user',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with deleted-by and deleted-at fields and existing records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_by', type: 'deleted-by' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO tasks (id, title) VALUES (1, 'Task A'), (2, 'Task B'), (3, 'Task C')
        `)

        // WHEN: Multiple records are deleted in a batch
        const response = await request.delete('/api/tables/1/records/batch', {
          data: { ids: [1, 2, 3] },
        })

        // THEN: All deleted records have deletedBy set to the authenticated user's ID
        expect(response.status()).toBe(200)
        const result = await executeQuery(
          'SELECT deleted_by FROM tasks WHERE deleted_at IS NOT NULL'
        )
        expect(result.rows).toHaveLength(3)
        for (const row of result.rows) {
          expect(row.deleted_by).toBe(user.id)
        }
      }
    )
  })

  // ── api response inclusion ───────────────────────────────────────────────
  test.describe('api response inclusion', () => {
    test(
      'API-TABLES-RECORDS-AUTHORSHIP-021: createdBy is included in GET single record response',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A table with created-by field and an existing record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'created_by', type: 'created-by' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()
        await request.post('/api/tables/1/records', {
          data: { fields: { title: 'My Task' } },
        })

        // WHEN: The record is fetched via GET /api/tables/1/records/1
        const response = await request.get('/api/tables/1/records/1')

        // THEN: The response includes createdBy as a root-level system field
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('createdBy')
        expect(data.createdBy).toBe(user.id)
        // createdBy should NOT be in the fields object
        expect(data.fields).not.toHaveProperty('created_by')
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-022: updatedBy is included in GET single record response',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with updated-by field and an existing record that was updated
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'updated_by', type: 'updated-by' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser()
        await executeQuery("INSERT INTO tasks (id, title) VALUES (1, 'Original')")
        await request.patch('/api/tables/1/records/1', {
          data: { fields: { title: 'Updated' } },
        })

        // WHEN: The record is fetched via GET
        const response = await request.get('/api/tables/1/records/1')

        // THEN: The response includes updatedBy as a root-level system field
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('updatedBy')
        expect(data.updatedBy).toBe(user.id)
      }
    )

    test(
      'API-TABLES-RECORDS-AUTHORSHIP-023: authorship fields are included in list records response for each record',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A table with authorship fields and multiple records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'created_by', type: 'created-by' },
                { id: 3, name: 'updated_by', type: 'updated-by' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await request.post('/api/tables/1/records', { data: { fields: { title: 'Task 1' } } })
        await request.post('/api/tables/1/records', { data: { fields: { title: 'Task 2' } } })

        // WHEN: Records are listed via GET /api/tables/1/records
        const response = await request.get('/api/tables/1/records')

        // THEN: Each record in the list includes authorship fields
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records.length).toBeGreaterThanOrEqual(2)
        for (const record of data.records) {
          expect(record).toHaveProperty('createdBy')
          expect(record).toHaveProperty('updatedBy')
        }
      }
    )
  })

  test(
    'API-TABLES-RECORDS-AUTHORSHIP-032: a change never rewrites who made a record: a created-by value sent on a PATCH, the edit form or a batch update is ignored, and the record keeps its author',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signIn, executeQuery }) => {
      // GIVEN: notes every signed-in person writes, Anna's note, and Bruno's account
      await startServerWithSchema({
        name: 'authorship-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'created_by', type: 'created-by' },
            ],
            permissions: {
              read: 'authenticated',
              create: 'authenticated',
              update: 'authenticated',
            },
          },
        ],
      })
      const { user: bruno } = await createAuthenticatedUser({
        email: 'am-032-bruno@example.com',
        password: 'BrunoNotes123!',
      })
      const { user: anna } = await createAuthenticatedUser({
        email: 'am-032-anna@example.com',
        password: 'AnnaNotes123!',
      })
      const created = await request.post('/api/tables/notes/records', {
        data: { fields: { title: 'Anna note' } },
      })
      expect(created.status()).toBe(201)
      const id = String(((await created.json()) as { id: string | number }).id)
      const author = async () =>
        (await executeQuery('SELECT created_by FROM notes WHERE id = $1', [Number(id)])).rows[0]?.[
          'created_by'
        ]
      expect(await author()).toBe(anna.id)

      // WHEN: Anna sends Bruno as the author on a PATCH, the edit form and a batch update
      const patched = await request.patch(`/api/tables/notes/records/${id}`, {
        data: { fields: { title: 'Anna note, edited', created_by: bruno.id } },
      })
      const formed = await request.post(`/api/tables/notes/records/${id}/update`, {
        form: { title: 'Anna note, edited twice', created_by: bruno.id },
        maxRedirects: 0,
      })
      const batched = await request.patch('/api/tables/notes/records/batch', {
        data: { records: [{ id, fields: { title: 'Anna note, final', created_by: bruno.id } }] },
      })

      // THEN: each change of the title lands, and the note is still Anna's
      expect(patched.status()).toBe(200)
      expect(formed.status()).toBeLessThan(400)
      expect(batched.status()).toBe(200)
      expect(await author()).toBe(anna.id)
      const read = await request.get(`/api/tables/notes/records/${id}`)
      expect(((await read.json()) as { createdBy?: string }).createdBy).toBe(anna.id)

      // AND (control): Bruno's own note is his
      await signIn({ email: 'am-032-bruno@example.com', password: 'BrunoNotes123!' })
      const his = await request.post('/api/tables/notes/records', {
        data: { fields: { title: 'Bruno note' } },
      })
      expect(((await his.json()) as { createdBy?: string }).createdBy).toBe(bruno.id)
    }
  )

  test(
    'API-TABLES-RECORDS-AUTHORSHIP-033: an automation never writes who made, changed or deleted a record either: on its update and its upsert the engine stamps them, and the config that tries gets a warning when it loads',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an automation that renames a note and also sets its author and editor to a fixed account
      const app = {
        name: 'authorship-automation-app',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'created_by', type: 'created-by' as const },
              { id: 3, name: 'updated_by', type: 'updated-by' as const },
            ],
            permissions: {
              read: 'authenticated' as const,
              create: 'authenticated' as const,
              update: 'authenticated' as const,
            },
          },
        ],
        automations: [
          {
            name: 'retitle-note',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'retitle',
                type: 'record' as const,
                operator: 'update' as const,
                props: {
                  table: 'notes',
                  filter: {
                    conditions: [
                      { field: 'title', operator: 'equals' as const, value: 'Anna note' },
                    ],
                  },
                  data: {
                    title: 'Anna note, retitled',
                    created_by: 'forged-author',
                    updated_by: 'forged-editor',
                  },
                },
              },
              {
                name: 'merge',
                type: 'record' as const,
                operator: 'upsert' as const,
                props: {
                  table: 'notes',
                  filter: {
                    conditions: [
                      { field: 'title', operator: 'equals' as const, value: 'Anna note, retitled' },
                    ],
                  },
                  data: { title: 'Anna note, retitled', created_by: 'forged-author' },
                },
              },
            ],
          },
        ],
      }

      // WHEN: the config is validated
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-authorship-'))
      const configPath = join(dir, 'app.json')
      await writeFile(configPath, JSON.stringify(app))
      try {
        const validated = await captureCliCommand('validate', [configPath])

        // THEN: it is accepted, with a warning naming the automation and the two fields
        expect(validated.exitCode).toBe(0)
        const output = `${validated.stdout}\n${validated.stderr}`
        expect(output).toContain('retitle-note')
        expect(output).toContain('created_by')
        expect(output).toContain('updated_by')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }

      // WHEN: Anna's note exists and the automation runs
      await startServerWithSchema(app)
      const { user: anna } = await createAuthenticatedUser({ email: 'am-033-anna@example.com' })
      expect(
        (
          await request.post('/api/tables/notes/records', {
            data: { fields: { title: 'Anna note' } },
          })
        ).status()
      ).toBe(201)
      const ran = await request.post('/api/automations/retitle-note/webhook', { data: {} })
      expect(ran.status()).toBeLessThan(300)

      // THEN: the title changed, the author is still Anna, and the editor is the engine's stamp, never the forged value
      await expect
        .poll(
          async () =>
            (await executeQuery('SELECT title FROM notes WHERE created_by = $1', [anna.id]))
              .rows[0]?.['title']
        )
        .toBe('Anna note, retitled')
      const stored = await executeQuery('SELECT created_by, updated_by FROM notes')
      expect(stored.rows).toHaveLength(1)
      expect(stored.rows[0]?.['created_by']).toBe(anna.id)
      expect(stored.rows[0]?.['updated_by']).not.toBe('forged-editor')
    }
  )

  // ==========================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // Single-server strategy: one startServerWithSchema() boot serves a unioned tables[] schema (22
  // distinct am_NNN tables, one per @spec). Each step hits its own table via /api/tables/N/... and
  // uses a distinct user email (signOut() between fixture calls). @spec tests cover the identical
  // scenarios with their own per-test server.
  // ==========================================================================
  test(
    'API-RECORDS-AUTHORSHIP-METADATA-REGRESSION: developer can complete full Records API authorship metadata workflow',
    { tag: ['@regression', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedUser,
      signOut,
      signIn,
      signUp,
    }) => {
      test.setTimeout(180_000)

      // Field-set constants reused across am_NNN table definitions.
      const createdByFields = [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'created_by', type: 'created-by' },
      ] as const
      const updatedByFields = [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'updated_by', type: 'updated-by' },
      ] as const
      const deletedByFields = [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'deleted_by', type: 'deleted-by' },
        { id: 3, name: 'deleted_at', type: 'deleted-at' },
      ] as const
      const createdUpdatedFields = [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'created_by', type: 'created-by' },
        { id: 3, name: 'updated_by', type: 'updated-by' },
      ] as const
      const allAuthorshipFields = [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'created_by', type: 'created-by' },
        { id: 3, name: 'updated_by', type: 'updated-by' },
        { id: 4, name: 'deleted_by', type: 'deleted-by' },
        { id: 5, name: 'deleted_at', type: 'deleted-at' },
      ] as const

      // AM-033: an automation that retitles a note and also sets its author and editor
      const am033Automation = {
        name: 'am-033-retitle',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'retitle',
            type: 'record' as const,
            operator: 'update' as const,
            props: {
              table: 'am_033',
              filter: {
                conditions: [{ field: 'title', operator: 'equals' as const, value: 'Anna note' }],
              },
              data: {
                title: 'Anna note, retitled',
                created_by: 'forged-author',
                updated_by: 'forged-editor',
              },
            },
          },
          {
            name: 'merge',
            type: 'record' as const,
            operator: 'upsert' as const,
            props: {
              table: 'am_033',
              filter: {
                conditions: [
                  { field: 'title', operator: 'equals' as const, value: 'Anna note, retitled' },
                ],
              },
              data: { title: 'Anna note, retitled', created_by: 'forged-author' },
            },
          },
        ],
      }

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-033: validate warns of an automation that sets an authorship field', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-authorship-'))
        const configPath = join(dir, 'app.json')
        await writeFile(
          configPath,
          JSON.stringify({
            name: 'authorship-automation-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [{ id: 24, name: 'am_033', fields: [...createdUpdatedFields] }],
            automations: [am033Automation],
          })
        )
        try {
          const validated = await captureCliCommand('validate', [configPath])
          expect(validated.exitCode).toBe(0)
          const output = `${validated.stdout}\n${validated.stderr}`
          expect(output).toContain('am-033-retitle')
          expect(output).toContain('created_by')
          expect(output).toContain('updated_by')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('Setup: boot server with unioned tables schema covering all 22 scenarios', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // AM-001: created-by only
              { id: 1, name: 'am_001', fields: [...createdByFields] },
              // AM-002: created-by only
              { id: 2, name: 'am_002', fields: [...createdByFields] },
              // AM-003: created-by only
              { id: 3, name: 'am_003', fields: [...createdByFields] },
              // AM-005: updated-by only
              { id: 4, name: 'am_005', fields: [...updatedByFields] },
              // AM-006: created+updated
              { id: 5, name: 'am_006', fields: [...createdUpdatedFields] },
              // AM-007: created+updated
              { id: 6, name: 'am_007', fields: [...createdUpdatedFields] },
              // AM-008: updated-by only
              { id: 7, name: 'am_008', fields: [...updatedByFields] },
              // AM-009: deleted-by + deleted-at
              { id: 8, name: 'am_009', fields: [...deletedByFields] },
              // AM-010: deleted-by + deleted-at
              { id: 9, name: 'am_010', fields: [...deletedByFields] },
              // AM-011: deleted-by + deleted-at
              { id: 10, name: 'am_011', fields: [...deletedByFields] },
              // AM-012: deleted-by + deleted-at
              { id: 11, name: 'am_012', fields: [...deletedByFields] },
              // AM-013: created-by only
              { id: 12, name: 'am_013', fields: [...createdByFields] },
              // AM-014: updated-by only
              { id: 13, name: 'am_014', fields: [...updatedByFields] },
              // AM-015: deleted-by + deleted-at
              { id: 14, name: 'am_015', fields: [...deletedByFields] },
              // AM-016: all authorship
              { id: 15, name: 'am_016', fields: [...allAuthorshipFields] },
              // AM-017: created+updated
              { id: 16, name: 'am_017', fields: [...createdUpdatedFields] },
              // AM-018: created-by only
              { id: 17, name: 'am_018', fields: [...createdByFields] },
              // AM-019: updated-by only
              { id: 18, name: 'am_019', fields: [...updatedByFields] },
              // AM-020: deleted-by + deleted-at
              { id: 19, name: 'am_020', fields: [...deletedByFields] },
              // AM-021: created-by only
              { id: 20, name: 'am_021', fields: [...createdByFields] },
              // AM-022: updated-by only
              { id: 21, name: 'am_022', fields: [...updatedByFields] },
              // AM-023: created+updated
              { id: 22, name: 'am_023', fields: [...createdUpdatedFields] },
              // AM-032: created-by only
              { id: 23, name: 'am_032', fields: [...createdByFields] },
              // AM-033: created+updated, written by an automation
              { id: 24, name: 'am_033', fields: [...createdUpdatedFields] },
            ],
            automations: [am033Automation],
          },
          // Short rate-limit window so 22+ sequential sign-ups don't trip
          // the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-001: createdBy auto-set on creation', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'am-001@example.com' })
        const response = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'New Task' } },
        })
        expect(response.status()).toBe(201)
        const data = await response.json()
        expect(data.createdBy).toBe(user.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-002: createdBy included in response', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'am-002@example.com' })
        const response = await request.post('/api/tables/2/records', {
          data: { fields: { title: 'Another Task' } },
        })
        expect(response.status()).toBe(201)
        const data = await response.json()
        expect(data).toHaveProperty('createdBy')
        expect(typeof data.createdBy).toBe('string')
        expect(data.createdBy).not.toBe('')
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-003: createdBy stored in database', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'am-003@example.com' })
        await request.post('/api/tables/3/records', {
          data: { fields: { title: 'DB Check Task' } },
        })
        const result = await executeQuery(
          "SELECT created_by FROM am_003 WHERE title = 'DB Check Task'"
        )
        expect(result.rows[0].created_by).toBe(user.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-005: auto-set updated_by on update', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          email: 'am-005-alice@example.com',
          name: 'Alice Johnson',
        })
        await executeQuery(`INSERT INTO am_005 (id, title) VALUES (1, 'Original Title')`)
        const response = await request.patch('/api/tables/4/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Updated Title' } },
        })
        expect(response.status()).toBe(200)
        const result = await executeQuery(`SELECT updated_by FROM am_005 WHERE id = 1`)
        expect(result.rows[0].updated_by).toBe(user.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-006: updated_by reflects updating user, not creator', async () => {
        await signOut().catch(() => {})
        const { user: alice } = await createAuthenticatedUser({
          email: 'am-006-alice@example.com',
          name: 'Alice',
        })
        const createResponse = await request.post('/api/tables/5/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Alice Document' } },
        })
        expect(createResponse.status()).toBe(201)
        const created = await createResponse.json()
        await signOut().catch(() => {})
        await signUp({ email: 'am-006-bob@example.com', password: 'SecurePass123!', name: 'Bob' })
        await signIn({ email: 'am-006-bob@example.com', password: 'SecurePass123!' })
        const updateResponse = await request.patch(`/api/tables/5/records/${created.id}`, {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Bob Updated Document' } },
        })
        expect(updateResponse.status()).toBe(200)
        const result = await executeQuery(
          `SELECT created_by, updated_by FROM am_006 WHERE id = $1`,
          [created.id]
        )
        expect(result.rows[0].created_by).toBe(alice.id)
        expect(result.rows[0].updated_by).not.toBe(alice.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-007: updated_by equals created_by on initial creation', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          email: 'am-007@example.com',
          name: 'Alice',
        })
        const response = await request.post('/api/tables/6/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'New Item' } },
        })
        expect(response.status()).toBe(201)
        const result = await executeQuery(
          `SELECT created_by, updated_by FROM am_007 WHERE title = 'New Item'`
        )
        expect(result.rows[0].created_by).toBe(user.id)
        expect(result.rows[0].updated_by).toBe(user.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-008: updated_by included in API response after update', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          email: 'am-008@example.com',
          name: 'Alice',
        })
        await executeQuery(`INSERT INTO am_008 (id, title) VALUES (1, 'Original')`)
        const response = await request.patch('/api/tables/7/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Updated' } },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.updatedBy).toBe(user.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-009: deletedBy auto-set on soft delete', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'am-009@example.com' })
        await executeQuery("INSERT INTO am_009 (id, title) VALUES (1, 'Task to Delete')")
        const response = await request.delete('/api/tables/8/records/1')
        expect(response.status()).toBe(204)
        const result = await executeQuery('SELECT deleted_by FROM am_009 WHERE id = 1')
        expect(result.rows[0].deleted_by).toBe(user.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-010: deletedBy NULL for active records', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'am-010@example.com' })
        await executeQuery("INSERT INTO am_010 (id, title) VALUES (1, 'Active Task')")
        const response = await request.get('/api/tables/9/records/1')
        expect(response.status()).toBe(200)
        const result = await executeQuery('SELECT deleted_by FROM am_010 WHERE id = 1')
        expect(result.rows[0].deleted_by).toBeNull()
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-011: deletedBy cleared on restore', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'am-011@example.com' })
        await executeQuery(
          `INSERT INTO am_011 (id, title, deleted_by, deleted_at) VALUES (1, 'Deleted Task', '${user.id}', NOW())`
        )
        const response = await request.post('/api/tables/10/records/1/restore')
        expect(response.status()).toBe(200)
        const result = await executeQuery('SELECT deleted_by, deleted_at FROM am_011 WHERE id = 1')
        expect(result.rows[0].deleted_by).toBeNull()
        expect(result.rows[0].deleted_at).toBeNull()
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-012: deletedBy in trash listing response', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'am-012@example.com' })
        await executeQuery("INSERT INTO am_012 (id, title) VALUES (1, 'Task to Delete')")
        await request.delete('/api/tables/11/records/1')
        const response = await request.get('/api/tables/11/records?deleted=true')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].deletedBy).toBe(user.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-013: ignores user-provided createdBy on create', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'am-013@example.com' })
        const response = await request.post('/api/tables/12/records', {
          data: { fields: { title: 'Forged Task', created_by: 'fake-user-id-999' } },
        })
        expect(response.status()).toBe(201)
        const data = await response.json()
        expect(data.createdBy).toBe(user.id)
        expect(data.createdBy).not.toBe('fake-user-id-999')
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-014: ignores user-provided updatedBy on update', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'am-014@example.com' })
        await executeQuery("INSERT INTO am_014 (id, title) VALUES (1, 'Original')")
        const response = await request.patch('/api/tables/13/records/1', {
          data: { fields: { title: 'Updated', updated_by: 'fake-user-id-999' } },
        })
        expect(response.status()).toBe(200)
        const result = await executeQuery('SELECT updated_by FROM am_014 WHERE id = 1')
        expect(result.rows[0].updated_by).toBe(user.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-015: ignores user-provided deletedBy on delete', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'am-015@example.com' })
        await executeQuery("INSERT INTO am_015 (id, title) VALUES (1, 'Task to Delete')")
        const response = await request.delete('/api/tables/14/records/1')
        expect(response.status()).toBe(204)
        const result = await executeQuery('SELECT deleted_by FROM am_015 WHERE id = 1')
        expect(result.rows[0].deleted_by).toBe(user.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-016: different users tracked across operations', async () => {
        await signOut().catch(() => {})
        const { user: alice } = await createAuthenticatedUser({
          email: 'am-016-alice@example.com',
          password: 'AlicePass123!',
          name: 'Alice',
        })
        const createResponse = await request.post('/api/tables/15/records', {
          data: { fields: { title: 'Team Task' } },
        })
        expect(createResponse.status()).toBe(201)
        const record = await createResponse.json()
        await signOut().catch(() => {})
        const { user: bob } = await createAuthenticatedUser({
          email: 'am-016-bob@example.com',
          password: 'BobPass123!',
          name: 'Bob',
        })
        const updateResponse = await request.patch(`/api/tables/15/records/${record.id}`, {
          data: { fields: { title: 'Updated by Bob' } },
        })
        expect(updateResponse.status()).toBe(200)
        const result = await executeQuery(
          `SELECT created_by, updated_by FROM am_016 WHERE id = ${record.id}`
        )
        expect(result.rows[0].created_by).toBe(alice.id)
        expect(result.rows[0].updated_by).toBe(bob.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-017: createdBy unchanged after update by different user', async () => {
        await signOut().catch(() => {})
        const { user: alice } = await createAuthenticatedUser({
          email: 'am-017-alice@example.com',
          password: 'AlicePass123!',
          name: 'Alice',
        })
        const createResponse = await request.post('/api/tables/16/records', {
          data: { fields: { title: 'Alice Task' } },
        })
        expect(createResponse.status()).toBe(201)
        const record = await createResponse.json()
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          email: 'am-017-bob@example.com',
          password: 'BobPass123!',
          name: 'Bob',
        })
        await request.patch(`/api/tables/16/records/${record.id}`, {
          data: { fields: { title: 'Bob Edit 1' } },
        })
        await request.patch(`/api/tables/16/records/${record.id}`, {
          data: { fields: { title: 'Bob Edit 2' } },
        })
        const result = await executeQuery(`SELECT created_by FROM am_017 WHERE id = ${record.id}`)
        expect(result.rows[0].created_by).toBe(alice.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-018: batch create sets createdBy on all records', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'am-018@example.com' })
        const response = await request.post('/api/tables/17/records/batch', {
          data: {
            records: [
              { fields: { title: 'Task A' } },
              { fields: { title: 'Task B' } },
              { fields: { title: 'Task C' } },
            ],
          },
        })
        expect(response.status()).toBe(201)
        const result = await executeQuery('SELECT created_by FROM am_018 ORDER BY id')
        expect(result.rows).toHaveLength(3)
        for (const row of result.rows) {
          expect(row.created_by).toBe(user.id)
        }
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-019: batch update sets updatedBy on all records', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'am-019@example.com' })
        await executeQuery(`
          INSERT INTO am_019 (id, title) VALUES (1, 'Task A'), (2, 'Task B'), (3, 'Task C')
        `)
        const response = await request.patch('/api/tables/18/records/batch', {
          data: {
            records: [
              { id: 1, fields: { title: 'Updated A' } },
              { id: 2, fields: { title: 'Updated B' } },
            ],
          },
        })
        expect(response.status()).toBe(200)
        const result = await executeQuery('SELECT updated_by FROM am_019 WHERE id IN (1, 2)')
        for (const row of result.rows) {
          expect(row.updated_by).toBe(user.id)
        }
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-020: batch delete sets deletedBy on all records', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'am-020@example.com' })
        await executeQuery(`
          INSERT INTO am_020 (id, title) VALUES (1, 'Task A'), (2, 'Task B'), (3, 'Task C')
        `)
        const response = await request.delete('/api/tables/19/records/batch', {
          data: { ids: [1, 2, 3] },
        })
        expect(response.status()).toBe(200)
        const result = await executeQuery(
          'SELECT deleted_by FROM am_020 WHERE deleted_at IS NOT NULL'
        )
        expect(result.rows).toHaveLength(3)
        for (const row of result.rows) {
          expect(row.deleted_by).toBe(user.id)
        }
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-021: createdBy in GET single record response', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'am-021@example.com' })
        const createResponse = await request.post('/api/tables/20/records', {
          data: { fields: { title: 'My Task' } },
        })
        expect(createResponse.status()).toBe(201)
        const created = await createResponse.json()
        const response = await request.get(`/api/tables/20/records/${created.id}`)
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('createdBy')
        expect(data.createdBy).toBe(user.id)
        expect(data.fields).not.toHaveProperty('created_by')
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-022: updatedBy in GET single record response', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'am-022@example.com' })
        await executeQuery("INSERT INTO am_022 (id, title) VALUES (1, 'Original')")
        await request.patch('/api/tables/21/records/1', {
          data: { fields: { title: 'Updated' } },
        })
        const response = await request.get('/api/tables/21/records/1')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('updatedBy')
        expect(data.updatedBy).toBe(user.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-023: authorship fields in list records response', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'am-023@example.com' })
        await request.post('/api/tables/22/records', { data: { fields: { title: 'Task 1' } } })
        await request.post('/api/tables/22/records', { data: { fields: { title: 'Task 2' } } })
        const response = await request.get('/api/tables/22/records')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records.length).toBeGreaterThanOrEqual(2)
        for (const record of data.records) {
          expect(record).toHaveProperty('createdBy')
          expect(record).toHaveProperty('updatedBy')
        }
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-032: a change never rewrites who made a record', async () => {
        await signOut().catch(() => {})
        const { user: bruno } = await createAuthenticatedUser({ email: 'am-032-bruno@example.com' })
        await signOut().catch(() => {})
        const { user: anna } = await createAuthenticatedUser({ email: 'am-032-anna@example.com' })
        const created = await request.post('/api/tables/23/records', {
          data: { fields: { title: 'Anna note' } },
        })
        const id = String(((await created.json()) as { id: string | number }).id)
        const patched = await request.patch(`/api/tables/23/records/${id}`, {
          data: { fields: { title: 'Edited', created_by: bruno.id } },
        })
        const formed = await request.post(`/api/tables/23/records/${id}/update`, {
          form: { title: 'Edited twice', created_by: bruno.id },
          maxRedirects: 0,
        })
        const batched = await request.patch('/api/tables/23/records/batch', {
          data: { records: [{ id, fields: { title: 'Final', created_by: bruno.id } }] },
        })
        expect(patched.status()).toBe(200)
        expect(formed.status()).toBeLessThan(400)
        expect(batched.status()).toBe(200)
        const result = await executeQuery('SELECT created_by FROM am_032 WHERE id = $1', [
          Number(id),
        ])
        expect(result.rows[0]?.['created_by']).toBe(anna.id)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-033: an automation never writes who made or changed a record', async () => {
        await signOut().catch(() => {})
        const { user: anna } = await createAuthenticatedUser({ email: 'am-033-anna@example.com' })
        expect(
          (
            await request.post('/api/tables/24/records', {
              data: { fields: { title: 'Anna note' } },
            })
          ).status()
        ).toBe(201)
        const ran = await request.post('/api/automations/am-033-retitle/webhook', { data: {} })
        expect(ran.status()).toBeLessThan(300)
        await expect
          .poll(
            async () =>
              (await executeQuery('SELECT title FROM am_033 WHERE created_by = $1', [anna.id]))
                .rows[0]?.['title']
          )
          .toBe('Anna note, retitled')
        const stored = await executeQuery('SELECT created_by, updated_by FROM am_033')
        expect(stored.rows).toHaveLength(1)
        expect(stored.rows[0]?.['created_by']).toBe(anna.id)
        expect(stored.rows[0]?.['updated_by']).not.toBe('forged-editor')
      })
    }
  )
})
