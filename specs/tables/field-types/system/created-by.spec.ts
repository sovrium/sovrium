/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Created By Field
 *
 * Source: src/domain/models/app/table/field-types/created-by-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * NOTE: Created-by fields reference Better Auth's users table which has TEXT ids (UUIDs).
 * Tests use createAuthenticatedUser fixture to create users with proper Better Auth structure.
 */

test.describe('US-TABLES-FIELD-TYPES-SYSTEM-CREATED-BY: Created By Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-CREATED-BY-001: should create PostgreSQL TEXT NOT NULL column',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'posts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'created_by', type: 'created-by' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      // WHEN: querying the database
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='posts' AND column_name='created_by'"
      )
      // THEN: column should be TEXT (compatible with Better Auth TEXT id)
      expect(columnInfo.column_name).toBe('created_by')
      expect(columnInfo.data_type).toBe('text')
      // THEN: should be NOT NULL
      expect(columnInfo.is_nullable).toBe('NO')

      // The foreign key to Better Auth's users table is not asserted here.
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CREATED-BY-002: should populate created_by with the authenticated caller on an API write',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser, signIn }) => {
      // Written through the HTTP API as an authenticated user, then read straight from the column.
      // The test never names the value it expects to find: the application has to put it there.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 2,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'created_by', type: 'created-by' },
            ],
          },
        ],
      })

      // GIVEN: Alice authenticated, and a second user who writes nothing —
      // present so "created_by holds A user id" cannot pass by coincidence.
      const { user: alice } = await createAuthenticatedUser({
        name: 'Alice',
        email: 'alice@example.com',
        password: 'AlicePass123!',
      })
      const { user: bob } = await createAuthenticatedUser({
        name: 'Bob',
        email: 'bob@example.com',
        password: 'BobPass123!',
      })
      // Back to Alice's session — `createAuthenticatedUser` leaves the LAST
      // user signed in, and it SIGNS UP, so re-calling it for Alice would 422
      // on the existing address. `signIn` is the re-authentication path.
      await signIn({ email: 'alice@example.com', password: 'AlicePass123!' })

      // WHEN: Alice creates three documents through the records API
      const ids: string[] = []
      for (const title of ['First Doc', 'Second Doc', 'Third Doc']) {
        const response = await request.post('/api/tables/documents/records', {
          data: { fields: { title } },
        })
        expect(response.status()).toBe(201)
        ids.push(String((await response.json()).id))
      }

      // THEN: the application stamped every row with Alice's id
      const rows = await executeQuery(
        `SELECT title, created_by FROM documents WHERE id IN (${ids.join(', ')}) ORDER BY id`
      )
      expect(rows.rowCount).toBe(3)
      for (const row of rows.rows) {
        expect(row.created_by).toBe(alice.id)
      }
      // AND: demonstrably NOT the other real user — the assertion above would
      // also hold if every write were stamped with a single hardcoded id.
      expect(alice.id).not.toBe(bob.id)

      // AND: the stamped id resolves to the real Better Auth user
      const creatorInfo = await executeQuery(
        `SELECT d.title, u.name AS creator_name FROM documents d JOIN auth.user u ON d.created_by = u.id WHERE d.id = ${ids[0]}`
      )
      expect(creatorInfo.rows[0].title).toBe('First Doc')
      expect(creatorInfo.rows[0].creator_name).toBe('Alice')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CREATED-BY-003: should keep created_by at the original author when a different user updates the record',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // The property is that the APPLICATION never rewrites `created_by` on a legitimate update;
      // that the database would permit such an UPDATE says nothing about it.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 3,
            name: 'issues',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'created_by', type: 'created-by' },
              { id: 3, name: 'updated_by', type: 'updated-by' },
            ],
          },
        ],
      })

      // GIVEN: John creates a record through the API
      const { user: john } = await createAuthenticatedUser({
        name: 'John',
        email: 'john@example.com',
      })
      const created = await request.post('/api/tables/issues/records', {
        data: { fields: { title: 'Bug #1' } },
      })
      expect(created.status()).toBe(201)
      const recordId = String((await created.json()).id)

      // WHEN: Jane — a DIFFERENT authenticated user — updates it
      const { user: jane } = await createAuthenticatedUser({
        name: 'Jane',
        email: 'jane@example.com',
      })
      const updated = await request.patch(`/api/tables/issues/records/${recordId}`, {
        data: { fields: { title: 'Bug #1 (triaged)' } },
      })
      expect(updated.status()).toBe(200)

      // THEN: authorship split — created_by still John, updated_by now Jane.
      // The `updated_by` half is what makes the `created_by` half meaningful:
      // without it, "created_by is unchanged" would also hold against a build
      // that ignored the second user's write entirely.
      const row = await executeQuery(
        `SELECT title, created_by, updated_by FROM issues WHERE id = ${recordId}`
      )
      expect(row.rows[0].title).toBe('Bug #1 (triaged)')
      expect(row.rows[0].created_by).toBe(john.id)
      expect(row.rows[0].updated_by).toBe(jane.id)
      expect(john.id).not.toBe(jane.id)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CREATED-BY-004: should support efficient filtering by creator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 4,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'created_by', type: 'created-by' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      // GIVEN: users created via Better Auth
      const alice = await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      const bob = await createAuthenticatedUser({ name: 'Bob', email: 'bob@example.com' })
      const charlie = await createAuthenticatedUser({
        name: 'Charlie',
        email: 'charlie@example.com',
      })

      // WHEN: inserting tasks
      await executeQuery(
        `INSERT INTO tasks (title, created_by) VALUES
          ('Task 1', '${alice.user.id}'),
          ('Task 2', '${bob.user.id}'),
          ('Task 3', '${alice.user.id}'),
          ('Task 4', '${charlie.user.id}'),
          ('Task 5', '${alice.user.id}')`
      )

      // WHEN: counting Alice's tasks
      const aliceTasks = await executeQuery(
        `SELECT COUNT(*) as count FROM tasks WHERE created_by = '${alice.user.id}'`
      )
      // THEN: Alice should have 3 tasks
      expect(Number(aliceTasks.count)).toBe(3)

      // WHEN: counting Bob's tasks
      const bobTasks = await executeQuery(
        `SELECT COUNT(*) as count FROM tasks WHERE created_by = '${bob.user.id}'`
      )
      // THEN: Bob should have 1 task
      expect(Number(bobTasks.count)).toBe(1)

      // WHEN: querying creators with JOIN
      const creatorNames = await executeQuery(
        `SELECT t.title, u.name as creator FROM tasks t JOIN auth.user u ON t.created_by = u.id WHERE t.created_by IN ('${alice.user.id}', '${charlie.user.id}') ORDER BY t.id`
      )
      // THEN: should return tasks with creator names
      expect(creatorNames.rows).toEqual([
        { title: 'Task 1', creator: 'Alice' },
        { title: 'Task 3', creator: 'Alice' },
        { title: 'Task 4', creator: 'Charlie' },
        { title: 'Task 5', creator: 'Alice' },
      ])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CREATED-BY-005: should index the creator a view filters on, for fast creator filtering',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: comments read by a "My comments" view keeping the ones whose created_by is the reader
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 5,
            name: 'comments',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'content', type: 'single-line-text' },
              { id: 3, name: 'created_by', type: 'created-by' },
            ],
            views: [
              {
                id: 'mine',
                name: 'My comments',
                filters: { field: 'created_by', operator: 'equals', value: '$currentUser.id' },
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      // WHEN: querying index information
      const indexInfo = await executeQuery(
        "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_comments_created_by'"
      )
      // THEN: index should exist
      expect(indexInfo.indexname).toBe('sovrium_comments_created_by')
      expect(indexInfo.tablename).toBe('comments')

      // WHEN: querying index definition
      const indexDef = await executeQuery(
        "SELECT indexdef FROM pg_indexes WHERE indexname = 'sovrium_comments_created_by'"
      )
      // THEN: should be btree index
      expect(indexDef.indexdef).toBe(
        'CREATE INDEX sovrium_comments_created_by ON public.comments USING btree (created_by)'
      )
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-CREATED-BY-REGRESSION: user can complete full created-by-field workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // Setup: Create unified schema with all tables at once
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'posts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'created_by', type: 'created-by' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
          {
            id: 2,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'created_by', type: 'created-by' },
            ],
          },
          {
            id: 3,
            name: 'issues',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'created_by', type: 'created-by' },
              { id: 3, name: 'updated_by', type: 'updated-by' },
            ],
          },
          {
            id: 4,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'created_by', type: 'created-by' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
          {
            id: 5,
            name: 'comments',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'content', type: 'single-line-text' },
              { id: 3, name: 'created_by', type: 'created-by' },
            ],
            views: [
              {
                id: 'mine',
                name: 'My comments',
                filters: { field: 'created_by', operator: 'equals', value: '$currentUser.id' },
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-CREATED-BY-001: Creates PostgreSQL TEXT NOT NULL column', async () => {
        const columnInfo = await executeQuery(
          "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='posts' AND column_name='created_by'"
        )
        expect(columnInfo.column_name).toBe('created_by')
        expect(columnInfo.data_type).toBe('text')
        expect(columnInfo.is_nullable).toBe('NO')
      })

      await test.step('APP-TABLES-FIELD-TYPES-CREATED-BY-002: Populates created_by with the authenticated caller on an API write', async () => {
        // Written through the HTTP API, read back from the column — the step
        // never names the value it expects the application to store.
        const { user: alice } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-step2@example.com',
        })
        const response = await request.post('/api/tables/documents/records', {
          data: { fields: { title: 'First Doc' } },
        })
        expect(response.status()).toBe(201)
        const documentId = String((await response.json()).id)

        const row = await executeQuery(`SELECT created_by FROM documents WHERE id = ${documentId}`)
        expect(row.rows[0].created_by).toBe(alice.id)

        const creatorInfo = await executeQuery(
          `SELECT d.title, u.name AS creator_name FROM documents d JOIN auth.user u ON d.created_by = u.id WHERE d.id = ${documentId}`
        )
        expect(creatorInfo.rows[0].title).toBe('First Doc')
        expect(creatorInfo.rows[0].creator_name).toBe('Alice')
      })

      await test.step('APP-TABLES-FIELD-TYPES-CREATED-BY-003: Keeps created_by at the original author when a different user updates the record', async () => {
        const { user: john } = await createAuthenticatedUser({
          name: 'John',
          email: 'john-step3@example.com',
        })
        const created = await request.post('/api/tables/issues/records', {
          data: { fields: { title: 'Bug #1' } },
        })
        expect(created.status()).toBe(201)
        const issueId = String((await created.json()).id)

        const { user: jane } = await createAuthenticatedUser({
          name: 'Jane',
          email: 'jane-step3@example.com',
        })
        const updated = await request.patch(`/api/tables/issues/records/${issueId}`, {
          data: { fields: { title: 'Bug #1 (triaged)' } },
        })
        expect(updated.status()).toBe(200)

        // The updated_by half is what makes the created_by half meaningful.
        const row = await executeQuery(
          `SELECT created_by, updated_by FROM issues WHERE id = ${issueId}`
        )
        expect(row.rows[0].created_by).toBe(john.id)
        expect(row.rows[0].updated_by).toBe(jane.id)
      })

      await test.step('APP-TABLES-FIELD-TYPES-CREATED-BY-004: Supports efficient filtering by creator', async () => {
        const alice = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-step4@example.com',
        })
        const bob = await createAuthenticatedUser({ name: 'Bob', email: 'bob-step4@example.com' })
        const charlie = await createAuthenticatedUser({
          name: 'Charlie',
          email: 'charlie-step4@example.com',
        })
        await executeQuery(
          `INSERT INTO tasks (title, created_by) VALUES
            ('Task 1', '${alice.user.id}'),
            ('Task 2', '${bob.user.id}'),
            ('Task 3', '${alice.user.id}'),
            ('Task 4', '${charlie.user.id}'),
            ('Task 5', '${alice.user.id}')`
        )
        const aliceTasks = await executeQuery(
          `SELECT COUNT(*) as count FROM tasks WHERE created_by = '${alice.user.id}'`
        )
        expect(Number(aliceTasks.count)).toBe(3)
        const bobTasks = await executeQuery(
          `SELECT COUNT(*) as count FROM tasks WHERE created_by = '${bob.user.id}'`
        )
        expect(Number(bobTasks.count)).toBe(1)
        const creatorNames = await executeQuery(
          `SELECT t.title, u.name as creator FROM tasks t JOIN auth.user u ON t.created_by = u.id WHERE t.created_by IN ('${alice.user.id}', '${charlie.user.id}') ORDER BY t.id`
        )
        expect(creatorNames.rows).toEqual([
          { title: 'Task 1', creator: 'Alice' },
          { title: 'Task 3', creator: 'Alice' },
          { title: 'Task 4', creator: 'Charlie' },
          { title: 'Task 5', creator: 'Alice' },
        ])
      })

      await test.step('APP-TABLES-FIELD-TYPES-CREATED-BY-005: The created_by a view filters on is indexed', async () => {
        const indexInfo = await executeQuery(
          "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_comments_created_by'"
        )
        expect(indexInfo.indexname).toBe('sovrium_comments_created_by')
        expect(indexInfo.tablename).toBe('comments')
        const indexDef = await executeQuery(
          "SELECT indexdef FROM pg_indexes WHERE indexname = 'sovrium_comments_created_by'"
        )
        expect(indexDef.indexdef).toBe(
          'CREATE INDEX sovrium_comments_created_by ON public.comments USING btree (created_by)'
        )
      })
    }
  )
})
