/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Comment reads and record history (list, get, view history)
 *
 * Comments + History Feature:
 * - Authentication required (no anonymous access)
 * - User-scoped (user-level multi-tenancy)
 * - Validates content (not empty, max length)
 * - Supports @mentions stored as @[user_id]
 * - Soft-delete by default; supports permanent delete
 * - History tracked automatically per record
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 */

test.describe('US-RECORDS-API-RECORD-HISTORY-COMMENT-READ-AND-HISTORY: Comment read and history', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ============================================================================

  test(
    'API-ACTIVITY-RECORD-HISTORY-001: should return 200 with chronological change history',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Table with a record and multiple activities
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
              { id: 3, name: 'status', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      const { user } = await createAuthenticatedUser()

      // Create record and activity history
      await executeQuery(`INSERT INTO tasks (id, title, status) VALUES (1, 'Task 1', 'pending')`)
      await executeQuery(`
        INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at)
        VALUES
          (gen_random_uuid(), '1', '${user.id}', 'create', 'tasks', '1', '{"title": "Task 1", "status": "pending"}', NOW() - INTERVAL '10 minutes'),
          (gen_random_uuid(), '1', '${user.id}', 'update', 'tasks', '1', '{"status": {"old": "pending", "new": "active"}}', NOW() - INTERVAL '5 minutes'),
          (gen_random_uuid(), '1', '${user.id}', 'update', 'tasks', '1', '{"title": {"old": "Task 1", "new": "Updated Task"}}', NOW() - INTERVAL '2 minutes')
      `)

      // WHEN: User requests record history
      const response = await request.get('/api/tables/1/records/1/history')

      // THEN: Returns chronological change history
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.history).toHaveLength(3)
      expect(data.history[0].action).toBe('create')
      expect(data.history[1].action).toBe('update')
      expect(data.history[2].action).toBe('update')
      // Verify chronological order (oldest to newest)
      expect(new Date(data.history[0].createdAt).getTime()).toBeLessThan(
        new Date(data.history[1].createdAt).getTime()
      )
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-002: should return 401 when user is not authenticated',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Application with auth enabled but user not signed in
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      // WHEN: Unauthenticated user requests record history
      const response = await request.get('/api/tables/1/records/1/history')

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-003: should return 404 when table does not exist',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Application with authenticated user but no table ID 9999
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      await createAuthenticatedUser()

      // WHEN: User requests history for non-existent table
      const response = await request.get('/api/tables/9999/records/1/history')

      // THEN: Returns 404 Not Found
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-004: should return 404 when record does not exist',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Table exists but record ID 99999 does not
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: User requests history for non-existent record
      const response = await request.get('/api/tables/1/records/99999/history')

      // THEN: Returns 404 Not Found
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-005: should return empty history when no activities exist',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Table with record but no activity logs
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      await createAuthenticatedUser()
      await executeQuery(`INSERT INTO tasks (id, title) VALUES (1, 'Task 1')`)

      // WHEN: User requests history for record with no activities
      const response = await request.get('/api/tables/1/records/1/history')

      // THEN: Returns empty history array
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.history).toHaveLength(0)
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-006: should include user metadata for each activity',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Record with activities from multiple users
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      const user1 = await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      const user2 = await createAuthenticatedUser({ name: 'Bob', email: 'bob@example.com' })

      await executeQuery(`INSERT INTO tasks (id, title) VALUES (1, 'Task 1')`)
      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${user1.user.id}', 'create', 'tasks', 1, '{"title": "Task 1"}', NOW() - INTERVAL '10 minutes'),
          ('${user2.user.id}', 'update', 'tasks', 1, '{"title": {"old": "Task 1", "new": "Updated"}}', NOW() - INTERVAL '5 minutes')
      `)

      // WHEN: User requests record history
      const response = await request.get('/api/tables/1/records/1/history')

      // THEN: Each activity includes user metadata
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.history).toHaveLength(2)
      expect(data.history[0].user.name).toBe('Alice')
      expect(data.history[1].user.name).toBe('Bob')
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-007: should exclude activities older than 1 year (retention policy)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Record with activities older and newer than 1 year
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      const { user } = await createAuthenticatedUser()

      await executeQuery(`INSERT INTO tasks (id, title) VALUES (1, 'Task 1')`)
      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${user.id}', 'create', 'tasks', 1, '{"title": "Old Activity"}', NOW() - INTERVAL '400 days'),
          ('${user.id}', 'update', 'tasks', 1, '{"title": {"old": "Old", "new": "Recent"}}', NOW() - INTERVAL '30 days'),
          ('${user.id}', 'update', 'tasks', 1, '{"title": {"old": "Recent", "new": "Current"}}', NOW())
      `)

      // WHEN: User requests record history
      const response = await request.get('/api/tables/1/records/1/history')

      // THEN: Returns only activities within 1 year retention period
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.history).toHaveLength(2)
      expect(data.history.every((a: any) => a.changes.title !== 'Old Activity')).toBe(true)
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-008: should support pagination for record history',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Record with many activities (30 activities)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'counter', type: 'integer' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      const { user } = await createAuthenticatedUser()

      await executeQuery(`INSERT INTO tasks (id, counter) VALUES (1, 0)`)

      // Create 30 activities
      const insertValues = Array.from(
        { length: 30 },
        (_, i) =>
          `('${user.id}', 'update', 'tasks', 1, '{"counter": {"old": ${i}, "new": ${i + 1}}}', NOW() - INTERVAL '${30 - i} minutes')`
      ).join(',')
      await executeQuery(
        `INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at) VALUES ${insertValues}`
      )

      // WHEN: User requests second page of history with limit 10 and offset 10
      const response = await request.get('/api/tables/1/records/1/history?limit=10&offset=10')

      // THEN: Returns paginated history
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.history).toHaveLength(10)
      expect(data.pagination.limit).toBe(10)
      expect(data.pagination.offset).toBe(10)
      expect(data.pagination.total).toBe(30)
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-009: should show complete lifecycle including delete',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Record that was created, updated, and deleted
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      const { user } = await createAuthenticatedUser()

      // Note: Record may be soft-deleted, so history should still be accessible
      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${user.id}', 'create', 'tasks', 1, '{"title": "New Task"}', NOW() - INTERVAL '10 minutes'),
          ('${user.id}', 'update', 'tasks', 1, '{"title": {"old": "New Task", "new": "Updated Task"}}', NOW() - INTERVAL '5 minutes'),
          ('${user.id}', 'delete', 'tasks', 1, NULL, NOW() - INTERVAL '1 minute')
      `)

      // WHEN: User requests history for deleted record
      const response = await request.get('/api/tables/1/records/1/history')

      // THEN: Returns complete lifecycle including delete action
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.history).toHaveLength(3)
      expect(data.history[0].action).toBe('create')
      expect(data.history[1].action).toBe('update')
      expect(data.history[2].action).toBe('delete')
      expect(data.history[2].changes).toBeNull()
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-010: should return 401 Unauthorized when user is not authenticated',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Application with auth configured but user not authenticated
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      // WHEN: Unauthenticated user requests record history
      const response = await request.get('/api/tables/1/records/1/history')

      // THEN: Returns 401 Unauthorized (activity APIs always require auth)
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-GET-001: should return 200 with complete comment data',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Table with record that has a comment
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
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email) VALUES ('user_1', 'Alice', 'alice@example.com')
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at, updated_at)
        VALUES ('comment_1', '1', '1', 'user_1', 'This is a test comment', NOW(), NOW())
      `)

      // WHEN: User requests comment by ID
      const response = await request.get('/api/tables/1/records/1/comments/comment_1', {})

      // THEN: Returns 200 with complete comment data including user metadata
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.comment.id).toBe('comment_1')
      expect(data.comment.content).toBe('This is a test comment')
      expect(data.comment.userId).toBe('user_1')
      expect(data.comment.recordId).toBe('1')
      expect(data.comment.tableId).toBe('1')
      expect(data.comment).toHaveProperty('createdAt')
      expect(data.comment).toHaveProperty('updatedAt')
      expect(data.comment.user).toMatchObject({
        id: 'user_1',
        name: 'Alice',
      })
      // Privacy: commenter email must NOT be surfaced on the wire
      expect(data.comment.user).not.toHaveProperty('email')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-GET-002: should return 404 Not Found',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Table with record but comment does not exist
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 2,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)

      // WHEN: User requests non-existent comment
      const response = await request.get('/api/tables/2/records/1/comments/nonexistent', {})

      // THEN: Returns 404 Not Found
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.message).toBe('Resource not found')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-GET-003: should return 401 Unauthorized',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: Record with comment in authenticated app
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 3,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Private Task')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email) VALUES ('user_1', 'Test User', 'user1@example.com')
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '1', 'user_1', 'Private comment')
      `)

      // WHEN: Unauthenticated user attempts to fetch comment
      const response = await request.get('/api/tables/3/records/1/comments/comment_1')

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-GET-004: should return 200 OK for role-based access',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Comment created by different user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 4,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'owner_id', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO auth.user (id, name, email) VALUES ('user_2', 'Bob', 'bob@example.com')
      `)
      await executeQuery(`
        INSERT INTO tasks (id, title, owner_id) VALUES (1, 'Task created by user_2', 'user_2')
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '4', 'user_2', 'Comment by user_2')
      `)

      // WHEN: user_1 attempts to fetch comment on record created by user_2
      const response = await request.get('/api/tables/4/records/1/comments/comment_1', {
        headers: {},
      })

      // THEN: Returns 200 OK (role-based permissions allow viewing)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.comment.id).toBe('comment_1')
      expect(data.comment.content).toBe('Comment by user_2')
      expect(data.comment.userId).toBe('user_2')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-GET-005: should return 404 Not Found for soft-deleted comment',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Record with soft-deleted comment
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 5,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email) VALUES ('user_1', 'Test User', 'test@example.com')
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, deleted_at)
        VALUES ('comment_1', '1', '1', 'user_1', 'Deleted comment', NOW())
      `)

      // WHEN: User attempts to fetch soft-deleted comment
      const response = await request.get('/api/tables/5/records/1/comments/comment_1', {})

      // THEN: Returns 404 Not Found (soft-deleted comments are hidden)
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.message).toBe('Resource not found')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-GET-006: should return 404 (S1)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: User without read permission for the record
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 6,
            name: 'confidential_tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
            permissions: {
              read: ['admin'],
            },
          },
        ],
      })
      await createAuthenticatedViewer()
      await executeQuery(`
        INSERT INTO confidential_tasks (id, title) VALUES (1, 'Secret Task')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email) VALUES ('user_1', 'Test User', 'test@example.com')
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '1', 'user_1', 'Confidential comment')
      `)

      // WHEN: User without permission attempts to fetch comment
      const response = await request.get('/api/tables/6/records/1/comments/comment_1', {})

      // THEN: Returns 404 (S1: anti-enumeration)
      // S1: anti-enumeration
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-GET-007: should show updated timestamp for edited comments',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Record with an edited comment (updatedAt > createdAt)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 7,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email) VALUES ('user_1', 'Alice', 'alice@example.com')
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at, updated_at)
        VALUES ('comment_1', '1', '7', 'user_1', 'Edited comment', NOW() - INTERVAL '1 hour', NOW())
      `)

      // WHEN: User fetches the edited comment
      const response = await request.get('/api/tables/7/records/1/comments/comment_1', {})

      // THEN: updatedAt is more recent than createdAt
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.comment.content).toBe('Edited comment')
      expect(new Date(data.comment.updatedAt).getTime()).toBeGreaterThan(
        new Date(data.comment.createdAt).getTime()
      )
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-001: should return 200 with comments array',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Table with a record that has multiple comments
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title, status) VALUES (1, 'Task One', 'in-progress')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email, email_verified) VALUES
          ('user_1', 'Alice Johnson', 'alice@example.com', true),
          ('user_2', 'Bob Smith', 'bob@example.com', true)
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at)
        VALUES
          ('comment_1', '1', '1', 'user_1', 'First comment', NOW() - INTERVAL '2 hours'),
          ('comment_2', '1', '1', 'user_2', 'Second comment', NOW() - INTERVAL '1 hour'),
          ('comment_3', '1', '1', 'user_1', 'Third comment', NOW())
      `)

      // WHEN: User requests all comments for the record
      const response = await request.get('/api/tables/1/records/1/comments', {})

      // THEN: Returns 200 with comments array in chronological order (newest first)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.comments).toHaveLength(3)
      expect(data.comments[0].id).toBe('comment_3')
      expect(data.comments[0].content).toBe('Third comment')
      expect(data.comments[0].userId).toBe('user_1')
      expect(data.comments[1].id).toBe('comment_2')
      expect(data.comments[2].id).toBe('comment_1')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-002: should return empty array when no comments exist',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Table with a record that has no comments
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 2,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task Without Comments')
      `)

      // WHEN: User requests comments for the record
      const response = await request.get('/api/tables/2/records/1/comments', {})

      // THEN: Returns 200 with empty comments array
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.comments).toEqual([])
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-003: should return 401 Unauthorized',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A record with comments in an authenticated app
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 3,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Private Task')
      `)

      // WHEN: Unauthenticated user attempts to list comments
      const response = await request.get('/api/tables/3/records/1/comments')

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-004: should return 404 Not Found',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Table exists but record does not
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 4,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: User requests comments for non-existent record
      const response = await request.get('/api/tables/4/records/9999/comments', {})

      // THEN: Returns 404 Not Found
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.message).toBe('Resource not found')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-005: should exclude soft-deleted comments by default',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Record with active and soft-deleted comments
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 6,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task with deleted comments')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email, email_verified) VALUES
          ('user_1', 'Test User', 'user1@example.com', true)
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, deleted_at)
        VALUES
          ('comment_1', '1', '6', 'user_1', 'Active comment', NULL),
          ('comment_2', '1', '6', 'user_1', 'Deleted comment', NOW())
      `)

      // WHEN: User lists comments without includeDeleted parameter
      const response = await request.get('/api/tables/6/records/1/comments', {})

      // THEN: Returns only active comments (soft-deleted excluded)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.comments).toHaveLength(1)
      expect(data.comments[0].id).toBe('comment_1')
      expect(data.comments[0].content).toBe('Active comment')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-006: should include user metadata with each comment',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Record with comments from different users
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 7,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Collaborative Task')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email, email_verified) VALUES
          ('user_1', 'Alice Johnson', 'alice@example.com', true),
          ('user_2', 'Bob Smith', 'bob@example.com', true)
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES
          ('comment_1', '1', '7', 'user_1', 'Comment by Alice'),
          ('comment_2', '1', '7', 'user_2', 'Comment by Bob')
      `)

      // WHEN: User lists comments
      const response = await request.get('/api/tables/7/records/1/comments', {})

      // THEN: Each comment includes reader-safe user metadata (id, name, image)
      // — never the commenter's email (privacy)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.comments).toHaveLength(2)
      expect(data.comments[0].user).toMatchObject({
        id: 'user_2',
        name: 'Bob Smith',
      })
      expect(data.comments[1].user).toMatchObject({
        id: 'user_1',
        name: 'Alice Johnson',
      })
      // Privacy: commenter email must NOT be surfaced on the wire
      expect(data.comments[0].user).not.toHaveProperty('email')
      expect(data.comments[1].user).not.toHaveProperty('email')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-011: non-admin comment list exposes user.name but never user.email',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: an app with default roles (the authenticated user below is a
      // non-admin reader — admin/member/viewer all share the same comment
      // read surface, so an email leak here is reader-exposed).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 31,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      // A non-admin reader account performing the GET.
      await createAuthenticatedUser({ name: 'Reader', email: 'reader@example.com' })
      await executeQuery(`INSERT INTO tasks (id, title) VALUES (1, 'Task')`)
      // A DIFFERENT user authored the comment — their email must not leak to the reader.
      await executeQuery(`
        INSERT INTO auth.user (id, name, email, email_verified) VALUES
          ('author_1', 'Comment Author', 'author-secret@example.com', true)
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '31', 'author_1', 'Hello')
      `)

      // WHEN: the non-admin reader lists the record's comments
      const response = await request.get('/api/tables/31/records/1/comments', {})

      // THEN: name is exposed for attribution, email is NOT present anywhere
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.comments).toHaveLength(1)
      expect(data.comments[0].user).toMatchObject({ id: 'author_1', name: 'Comment Author' })
      expect(data.comments[0].user).not.toHaveProperty('email')
      // Belt-and-braces: the raw payload string must not contain the email.
      expect(JSON.stringify(data)).not.toContain('author-secret@example.com')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-007: should support pagination with limit and offset',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Record with many comments (15 comments)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 8,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Popular Task')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email, email_verified) VALUES
          ('user_1', 'Test User', 'user1@example.com', true)
      `)
      // Insert 15 comments
      const values = Array.from({ length: 15 }, (_, i) => {
        const commentId = i + 1
        return `('comment_${commentId}', '1', '8', 'user_1', 'Comment ${commentId}', NOW() - INTERVAL '${15 - commentId} hours')`
      }).join(',')
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at)
        VALUES ${values}
      `)

      // WHEN: User requests page 2 with limit=5 (offset=5)
      const response = await request.get('/api/tables/8/records/1/comments', {
        params: {
          limit: '5',
          offset: '5',
        },
      })

      // THEN: Returns 5 comments (comments 6-10) with pagination metadata
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.comments).toHaveLength(5)
      expect(data.comments[0].id).toBe('comment_10')
      expect(data.pagination).toMatchObject({
        total: 15,
        limit: 5,
        offset: 5,
        hasMore: true,
      })
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-008: should support sorting by createdAt',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Record with comments at different times
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 9,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task with sorted comments')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email, email_verified) VALUES
          ('user_1', 'Test User', 'user1@example.com', true)
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at)
        VALUES
          ('comment_1', '1', '9', 'user_1', 'Oldest', NOW() - INTERVAL '3 days'),
          ('comment_2', '1', '9', 'user_1', 'Middle', NOW() - INTERVAL '2 days'),
          ('comment_3', '1', '9', 'user_1', 'Newest', NOW())
      `)

      // WHEN: User requests comments sorted oldest first
      const response = await request.get('/api/tables/9/records/1/comments', {
        params: {
          sort: 'createdAt:asc',
        },
      })

      // THEN: Returns comments in ascending chronological order
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.comments).toHaveLength(3)
      expect(data.comments[0].id).toBe('comment_1')
      expect(data.comments[0].content).toBe('Oldest')
      expect(data.comments[1].id).toBe('comment_2')
      expect(data.comments[2].id).toBe('comment_3')
      expect(data.comments[2].content).toBe('Newest')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-009: should include timestamps for each comment',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Record with a comment that was edited
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 10,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task with edited comment')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email, email_verified) VALUES
          ('user_1', 'Test User', 'user1@example.com', true)
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at, updated_at)
        VALUES ('comment_1', '1', '10', 'user_1', 'Edited comment', NOW() - INTERVAL '1 hour', NOW())
      `)

      // WHEN: User lists comments
      const response = await request.get('/api/tables/10/records/1/comments', {})

      // THEN: Each comment includes createdAt and updatedAt timestamps
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.comments).toHaveLength(1)
      expect(data.comments[0]).toHaveProperty('createdAt')
      expect(data.comments[0]).toHaveProperty('updatedAt')
      // updatedAt should be more recent than createdAt for edited comment
      expect(new Date(data.comments[0].updatedAt).getTime()).toBeGreaterThan(
        new Date(data.comments[0].createdAt).getTime()
      )
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-010: should return 404 (S1)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: User without read permission for the table
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 11,
            name: 'confidential_tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedViewer()
      await executeQuery(`
        INSERT INTO confidential_tasks (id, title) VALUES (1, 'Secret Task')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email, email_verified) VALUES
          ('user_1', 'Test User', 'user1@example.com', true)
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '1', 'user_1', 'Confidential comment')
      `)

      // WHEN: User without read permission attempts to list comments
      const response = await request.get('/api/tables/11/records/1/comments', {})

      // THEN: Returns 404 (S1: anti-enumeration — hides protected record's comments)
      // S1: anti-enumeration
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  // ── group-aware comment READ gates ───────────────────────────────────────
  //
  // Sibling of the write gates locked in
  // `specs/tables/permissions/table-level-access-control.spec.ts`. Both gates
  // below build the caller's effective-role set from the `userGroups` that
  // `getTableContext(c)` carries, so a `group:<name>` entry in
  // `permissions.read` matches here exactly as it does on the records path
  // (`row-level-read-helpers.ts` -> `checkRoleOnlyReadGate`). One table, one
  // grant, one answer.
  //
  // DIRECTION: fails CLOSED. A member outside the group is refused with 404
  // (S1 anti-enumeration) rather than 403.

  /**
   * LOCKS TWO call sites in one test, because they are one route family reached
   * by one fixture and a regression would touch them identically:
   *   `comment-handlers.ts` — `resolveTableForListing`, serving GET
   *   /api/tables/:t/records/:r/comments
   * `comment-handlers.ts` — `handleGetComment`, serving GET /api/tables/:t/records/:r/comments/:id
   *
   * They are asserted in sequence rather than split, so a regression on either
   * one alone turns this red.
   *
   * Covered elsewhere: `comment-read-handler.ts` (see API-TABLES-RECORDS-COMMENTS-READ-STATE-006,
   * which needs the `comments.readTracking` fixture), and `comment-create-handler.ts` (see
   * API-TABLES-RECORDS-COMMENTS-PERMISSION-004, which locks that its second gate,
   * `hasCommentPermissionForRoles`, matches a `group:` entry too).
   *
   * NO `rowLevelPermissions` in the fixture, deliberately: this test locks the
   * TABLE-level group grant in the default configuration, and a row rule would
   * change which records the member may read and blur what the assertion means.
   * The row-level half of the thread's read gate — a record the table's
   * `rowLevelPermissions.read` rule hides answers every comment route exactly as
   * a missing record — is its own contract, specified route by route in
   * `comment-permission-enforcement.spec.ts` (PERMISSION-005 to -012).
   */
  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-012: the comment list and get-by-id read gates honour a group: grant',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: `shipments` grants read to `admin` and `group:ops` — never to a
      // bare `member`, so ONLY the group overlay can satisfy the gate.
      await startServerWithSchema({
        name: 'comment-group-read-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'ops' }] },
        tables: [
          {
            id: 40,
            name: 'shipments',
            fields: [{ id: 1, name: 'code', type: 'single-line-text', required: true }],
            permissions: { read: ['admin', 'group:ops'] },
          },
        ],
      })

      // An administrator — `add-team-member` below is an administrator's act.
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'ops@example.com',
        password: 'Pass123!',
        name: 'Ops',
      })

      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const teams = await (await request.get('/api/auth/organization/list-teams')).json()
      const teamId = teams.teams.find((t: { name: string }) => t.name === 'ops')?.id
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      await executeQuery(`INSERT INTO shipments (id, code) VALUES (1, 'SHP-1')`)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_g1', '1', '40', '${user.id}', 'Parti ce matin')
      `)

      await signIn({ email: 'ops@example.com', password: 'Pass123!' })

      // POSITIVE CONTROL: the same member reads the RECORD itself. The records
      // read gate is the known-good group-AWARE one
      // (`row-level-read-helpers.ts` -> `checkRoleOnlyReadGate`, which calls
      // `hasReadPermissionForRoles`), so a 200 here proves the membership took
      // effect and `group:ops` is live on this request — making the comment
      // failures below the comment gates' doing and not a broken group fixture.
      // Deliberately NOT another comment endpoint: the control stands on a gate this test is not
      // about.
      const control = await request.get('/api/tables/40/records')
      expect(control.status()).toBe(200)
      expect(((await control.json()) as { records: unknown[] }).records).toHaveLength(1)

      // WHEN: the same member lists that record's comments.
      const list = await request.get('/api/tables/40/records/1/comments')

      // THEN: the group grant applies here too — the gate resolves effective
      // roles, so 'group:ops' matches. A caller outside the group gets 404
      // (S1 anti-enumeration) rather than 403.
      expect(list.status()).toBe(200)

      // THEN — THE EFFECT: the comment is actually in the payload. A 200 that
      // returned an empty list would satisfy the status assertion and still be
      // a broken grant.
      const listed = (await list.json()) as { comments: { id: string }[] }
      expect(listed.comments.map((comment) => comment.id)).toEqual(['comment_g1'])

      // WHEN: the same member fetches that one comment by id — the SECOND gate.
      const one = await request.get('/api/tables/40/records/1/comments/comment_g1')

      // THEN: same verdict. Asserted separately because `resolveTableForListing` does not serve
      // this route.
      expect(one.status()).toBe(200)
      expect((await one.json()).comment.content).toBe('Parti ce matin')
    }
  )

  // ============================================================================
  // API-TABLES-RECORDS-COMMENTS-LIST-014 — comments stamped with the same
  // millisecond keep the order they were written in (DEC-1819 point 4)
  //
  // Ordering a tie on the comment id — a random UUID — would answer it in an arbitrary order. Six
  // comments are posted one after the other, then given one shared millisecond, so the tie is
  // certain: the chance that random ids happen to sort six comments in writing order is one in 720.
  // Each order is read three times.
  // ============================================================================
  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-014: comments stamped with the same millisecond are listed in the order they were written oldest first, in the reverse order newest first, the same on every read',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a delivery whose driver logged six steps on it, one after the other,
      // all six then stamped with one creation millisecond
      // WHEN: the comments are listed oldest first, then newest first, three times
      // THEN: in the order they were written, and in its reverse
      await expectTiedCommentsListedInWritingOrder({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedUser,
      })
    }
  )

  // ============================================================================
  // API-TABLES-RECORDS-COMMENTS-LIST-015 — a record's published comment count,
  // one number for every reader (DEC-1823 point 2, DEC-1827 points 1 and 2)
  //
  // The list's `pagination.total` counts what THIS reader's thread lists (her
  // own comments awaiting review, every held comment for a moderator), which
  // paging needs. A count needs the record's published total, the same for
  // all, read on its own or inside the page's batch.
  // ============================================================================
  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-015: the comment count of a record answers its published comments, the same number to its author and to a moderator, alone or in a batch, and 404 to a reader who may not read the record',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: a moderated support desk ticket with two published replies, one
      // turned down, and one awaiting review written by Nina
      // WHEN: Nina, then a moderator, then a viewer ask for its comment count
      // THEN: 2 for both readers, alone and in a batch; 404 for the viewer
      await expectPublishedCommentCount({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      })
    }
  )

  // API-TABLES-RECORDS-COMMENTS-LIST-016 — a count is read fresh every time
  // (DEC-1837): no cache along the way may keep it.
  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-016: the comment count of a record is never kept by a cache: it answers Cache-Control private, no-store',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a buyer with one comment on supplier Ravel
      await startServerWithSchema({
        name: 'purchasing-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'suppliers',
            fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
            permissions: {
              read: ['admin', 'member'],
              create: ['admin', 'member'],
              comment: ['admin', 'member'],
            },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'lea@purchasing.example', name: 'Léa Moreau' })
      await request.post('/api/tables/suppliers/records', {
        data: { fields: { name: 'Ravel Emballages' } },
      })
      await request.post('/api/tables/suppliers/records/1/comments', {
        data: { content: 'Quote expected Friday.' },
      })

      // WHEN: she reads the record's comment count
      const counted = await request.get('/api/tables/suppliers/records/1/comments/count')

      // THEN: it answers her count, marked for no cache to keep
      expect(counted.status()).toBe(200)
      expect(await counted.json()).toEqual({ count: 1 })
      const caching = (counted.headers()['cache-control'] ?? '').split(/\s*,\s*/)
      expect(caching).toEqual(expect.arrayContaining(['private', 'no-store']))
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying the complete comment read and record history (list, get, view history) workflow.
  // The last steps boot their own apps. Single-server strategy: one startServerWithSchema() boot
  // serves a unioned tables[] schema (27 distinct tasks_NNN / confidential_tasks_NNN tables). Each
  // test.step hits its own table via /api/tables/N/... and uses distinct user emails +
  // comment/auth.user/activity_logs ids to avoid cross-step collisions in the shared database.
  // Activity-log rows use the step's distinct table_name so the history endpoint resolves only that
  // step's entries when filtering by table_id.
  // ============================================================================
  test(
    'API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-HISTORY-REGRESSION: developer can complete the full comment read and record history (list, get, view history) workflow',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      signOut,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      signIn,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned tables schema covering all 27 scenarios', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // ----- HISTORY steps (1-10) -----
              // Step 1: HISTORY-001 (id, title, status)
              {
                id: 1,
                name: 'tasks_001',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                  { id: 3, name: 'status', type: 'single-line-text' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // Step 2: HISTORY-002 (401 unauthenticated)
              {
                id: 2,
                name: 'tasks_002',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // Step 3: HISTORY-003 (404 - test queries tables/9999, not this one)
              {
                id: 3,
                name: 'tasks_003',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // Step 4: HISTORY-004 (404 missing record)
              {
                id: 4,
                name: 'tasks_004',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // Step 5: HISTORY-005 (empty history)
              {
                id: 5,
                name: 'tasks_005',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // Step 6: HISTORY-006 (multi-user metadata)
              {
                id: 6,
                name: 'tasks_006',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // Step 7: HISTORY-007 (retention policy)
              {
                id: 7,
                name: 'tasks_007',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // Step 8: HISTORY-008 (pagination, counter field)
              {
                id: 8,
                name: 'tasks_008',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'counter', type: 'integer' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // Step 9: HISTORY-009 (lifecycle including delete)
              {
                id: 9,
                name: 'tasks_009',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // Step 10: HISTORY-010 (401 unauthenticated)
              {
                id: 10,
                name: 'tasks_010',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // ----- COMMENTS GET steps (11-17) -----
              // Step 11: GET-001 (200 complete data)
              {
                id: 11,
                name: 'tasks_011',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 12: GET-002 (404 comment not found)
              {
                id: 12,
                name: 'tasks_012',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 13: GET-003 (401 unauthenticated)
              {
                id: 13,
                name: 'tasks_013',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 14: GET-004 (role-based access; with owner_id)
              {
                id: 14,
                name: 'tasks_014',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'owner_id', type: 'single-line-text' },
                ],
              },
              // Step 15: GET-005 (404 soft-deleted)
              {
                id: 15,
                name: 'tasks_015',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 16: GET-006 (403 forbidden, admin-only read)
              {
                id: 16,
                name: 'confidential_tasks_016',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
                permissions: {
                  read: ['admin'],
                },
              },
              // Step 17: GET-007 (updated timestamp)
              {
                id: 17,
                name: 'tasks_017',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // ----- COMMENTS LIST steps (18-27) -----
              // Step 18: LIST-001 (200 with comments array)
              {
                id: 18,
                name: 'tasks_018',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'status', type: 'single-line-text' },
                ],
              },
              // Step 19: LIST-002 (empty array)
              {
                id: 19,
                name: 'tasks_019',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 20: LIST-003 (401 unauthenticated)
              {
                id: 20,
                name: 'tasks_020',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 21: LIST-004 (404 missing record)
              {
                id: 21,
                name: 'tasks_021',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 22: LIST-005 (excludes soft-deleted)
              {
                id: 22,
                name: 'tasks_022',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 23: LIST-006 (user metadata)
              {
                id: 23,
                name: 'tasks_023',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 24: LIST-007 (pagination)
              {
                id: 24,
                name: 'tasks_024',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 25: LIST-008 (sorting)
              {
                id: 25,
                name: 'tasks_025',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 26: LIST-009 (timestamps)
              {
                id: 26,
                name: 'tasks_026',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 27: LIST-010 (403 forbidden, viewer)
              {
                id: 27,
                name: 'confidential_tasks_027',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 28: LIST-011 (email privacy, non-admin reader)
              {
                id: 28,
                name: 'tasks_028',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
            ],
          },
          // Short rate-limit window so 27 sequential sign-ups across steps
          // don't trip the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      await test.step('API-ACTIVITY-RECORD-HISTORY-001: should return 200 with chronological change history', async () => {
        // GIVEN: Table with a record and multiple activities
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-h001@example.com',
        })

        // Create record and activity history
        await executeQuery(
          `INSERT INTO tasks_001 (id, title, status) VALUES (1, 'Task 1', 'pending')`
        )
        await executeQuery(`
          INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at)
          VALUES
            (gen_random_uuid(), '1', '${user.id}', 'create', 'tasks_001', '1', '{"title": "Task 1", "status": "pending"}', NOW() - INTERVAL '10 minutes'),
            (gen_random_uuid(), '1', '${user.id}', 'update', 'tasks_001', '1', '{"status": {"old": "pending", "new": "active"}}', NOW() - INTERVAL '5 minutes'),
            (gen_random_uuid(), '1', '${user.id}', 'update', 'tasks_001', '1', '{"title": {"old": "Task 1", "new": "Updated Task"}}', NOW() - INTERVAL '2 minutes')
        `)

        // WHEN: User requests record history
        const response = await request.get('/api/tables/1/records/1/history')

        // THEN: Returns chronological change history
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.history).toHaveLength(3)
        expect(data.history[0].action).toBe('create')
        expect(data.history[1].action).toBe('update')
        expect(data.history[2].action).toBe('update')
        // Verify chronological order (oldest to newest)
        expect(new Date(data.history[0].createdAt).getTime()).toBeLessThan(
          new Date(data.history[1].createdAt).getTime()
        )
      })

      await test.step('API-ACTIVITY-RECORD-HISTORY-002: should return 401 when user is not authenticated', async () => {
        // GIVEN: Application with auth enabled but user not signed in
        await signOut().catch(() => {})

        // WHEN: Unauthenticated user requests record history
        const response = await request.get('/api/tables/2/records/1/history')

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
      })

      await test.step('API-ACTIVITY-RECORD-HISTORY-003: should return 404 when table does not exist', async () => {
        // GIVEN: Application with authenticated user but no table ID 9999
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-h003@example.com',
        })

        // WHEN: User requests history for non-existent table
        const response = await request.get('/api/tables/9999/records/1/history')

        // THEN: Returns 404 Not Found
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
      })

      await test.step('API-ACTIVITY-RECORD-HISTORY-004: should return 404 when record does not exist', async () => {
        // GIVEN: Table exists but record ID 99999 does not
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-h004@example.com',
        })

        // WHEN: User requests history for non-existent record
        const response = await request.get('/api/tables/4/records/99999/history')

        // THEN: Returns 404 Not Found
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
      })

      await test.step('API-ACTIVITY-RECORD-HISTORY-005: should return empty history when no activities exist', async () => {
        // GIVEN: Table with record but no activity logs
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-h005@example.com',
        })
        await executeQuery(`INSERT INTO tasks_005 (id, title) VALUES (1, 'Task 1')`)

        // WHEN: User requests history for record with no activities
        const response = await request.get('/api/tables/5/records/1/history')

        // THEN: Returns empty history array
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.history).toHaveLength(0)
      })

      await test.step('API-ACTIVITY-RECORD-HISTORY-006: should include user metadata for each activity', async () => {
        // GIVEN: Record with activities from multiple users
        await signOut().catch(() => {})

        const user1 = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-h006@example.com',
        })
        const user2 = await createAuthenticatedUser({
          name: 'Bob',
          email: 'bob-h006@example.com',
        })

        await executeQuery(`INSERT INTO tasks_006 (id, title) VALUES (1, 'Task 1')`)
        await executeQuery(`
          INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
          VALUES
            ('${user1.user.id}', 'create', 'tasks_006', 1, '{"title": "Task 1"}', NOW() - INTERVAL '10 minutes'),
            ('${user2.user.id}', 'update', 'tasks_006', 1, '{"title": {"old": "Task 1", "new": "Updated"}}', NOW() - INTERVAL '5 minutes')
        `)

        // WHEN: User requests record history
        const response = await request.get('/api/tables/6/records/1/history')

        // THEN: Each activity includes user metadata
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.history).toHaveLength(2)
        expect(data.history[0].user.name).toBe('Alice')
        expect(data.history[1].user.name).toBe('Bob')
      })

      await test.step('API-ACTIVITY-RECORD-HISTORY-007: should exclude activities older than 1 year (retention policy)', async () => {
        // GIVEN: Record with activities older and newer than 1 year
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-h007@example.com',
        })

        await executeQuery(`INSERT INTO tasks_007 (id, title) VALUES (1, 'Task 1')`)
        await executeQuery(`
          INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
          VALUES
            ('${user.id}', 'create', 'tasks_007', 1, '{"title": "Old Activity"}', NOW() - INTERVAL '400 days'),
            ('${user.id}', 'update', 'tasks_007', 1, '{"title": {"old": "Old", "new": "Recent"}}', NOW() - INTERVAL '30 days'),
            ('${user.id}', 'update', 'tasks_007', 1, '{"title": {"old": "Recent", "new": "Current"}}', NOW())
        `)

        // WHEN: User requests record history
        const response = await request.get('/api/tables/7/records/1/history')

        // THEN: Returns only activities within 1 year retention period
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.history).toHaveLength(2)
        expect(data.history.every((a: any) => a.changes.title !== 'Old Activity')).toBe(true)
      })

      await test.step('API-ACTIVITY-RECORD-HISTORY-008: should support pagination for record history', async () => {
        // GIVEN: Record with many activities (30 activities)
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-h008@example.com',
        })

        await executeQuery(`INSERT INTO tasks_008 (id, counter) VALUES (1, 0)`)

        // Create 30 activities
        const insertValues = Array.from(
          { length: 30 },
          (_, i) =>
            `('${user.id}', 'update', 'tasks_008', 1, '{"counter": {"old": ${i}, "new": ${i + 1}}}', NOW() - INTERVAL '${30 - i} minutes')`
        ).join(',')
        await executeQuery(
          `INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at) VALUES ${insertValues}`
        )

        // WHEN: User requests second page of history with limit 10 and offset 10
        const response = await request.get('/api/tables/8/records/1/history?limit=10&offset=10')

        // THEN: Returns paginated history
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.history).toHaveLength(10)
        expect(data.pagination.limit).toBe(10)
        expect(data.pagination.offset).toBe(10)
        expect(data.pagination.total).toBe(30)
      })

      await test.step('API-ACTIVITY-RECORD-HISTORY-009: should show complete lifecycle including delete', async () => {
        // GIVEN: Record that was created, updated, and deleted
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-h009@example.com',
        })

        // Note: Record may be soft-deleted, so history should still be accessible
        await executeQuery(`
          INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
          VALUES
            ('${user.id}', 'create', 'tasks_009', 1, '{"title": "New Task"}', NOW() - INTERVAL '10 minutes'),
            ('${user.id}', 'update', 'tasks_009', 1, '{"title": {"old": "New Task", "new": "Updated Task"}}', NOW() - INTERVAL '5 minutes'),
            ('${user.id}', 'delete', 'tasks_009', 1, NULL, NOW() - INTERVAL '1 minute')
        `)

        // WHEN: User requests history for deleted record
        const response = await request.get('/api/tables/9/records/1/history')

        // THEN: Returns complete lifecycle including delete action
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.history).toHaveLength(3)
        expect(data.history[0].action).toBe('create')
        expect(data.history[1].action).toBe('update')
        expect(data.history[2].action).toBe('delete')
        expect(data.history[2].changes).toBeNull()
      })

      await test.step('API-ACTIVITY-RECORD-HISTORY-010: should return 401 Unauthorized when user is not authenticated', async () => {
        // GIVEN: Application with auth configured but user not authenticated
        await signOut().catch(() => {})

        // WHEN: Unauthenticated user requests record history
        const response = await request.get('/api/tables/10/records/1/history')

        // THEN: Returns 401 Unauthorized (activity APIs always require auth)
        expect(response.status()).toBe(401)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-GET-001: should return 200 with complete comment data', async () => {
        // GIVEN: Table with record that has a comment
        // Using record_id='11' (matches step's table_id) so list endpoints in
        // other steps don't see this row's comments via shared record_comments table.
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-g001@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_011 (id, title) VALUES (11, 'Task One')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email) VALUES ('g011_user_1', 'Alice', 'alice-g001@example.com')
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at, updated_at)
          VALUES ('g011_comment_1', '11', '11', 'g011_user_1', 'This is a test comment', NOW(), NOW())
        `)

        // WHEN: User requests comment by ID
        const response = await request.get('/api/tables/11/records/11/comments/g011_comment_1', {})

        // THEN: Returns 200 with complete comment data including user metadata
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.comment.id).toBe('g011_comment_1')
        expect(data.comment.content).toBe('This is a test comment')
        expect(data.comment.userId).toBe('g011_user_1')
        expect(data.comment.recordId).toBe('11')
        expect(data.comment.tableId).toBe('11')
        expect(data.comment).toHaveProperty('createdAt')
        expect(data.comment).toHaveProperty('updatedAt')
        expect(data.comment.user).toMatchObject({
          id: 'g011_user_1',
          name: 'Alice',
        })
        // Privacy: commenter email must NOT be surfaced on the wire
        expect(data.comment.user).not.toHaveProperty('email')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-GET-002: should return 404 Not Found', async () => {
        // GIVEN: Table with record but comment does not exist
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-g002@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_012 (id, title) VALUES (12, 'Task One')
        `)

        // WHEN: User requests non-existent comment
        const response = await request.get('/api/tables/12/records/12/comments/nonexistent', {})

        // THEN: Returns 404 Not Found
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-GET-003: should return 401 Unauthorized', async () => {
        // GIVEN: Record with comment in authenticated app
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO tasks_013 (id, title) VALUES (13, 'Private Task')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email) VALUES ('g013_user_1', 'Test User', 'user1-g003@example.com')
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('g013_comment_1', '13', '13', 'g013_user_1', 'Private comment')
        `)

        // WHEN: Unauthenticated user attempts to fetch comment
        const response = await request.get('/api/tables/13/records/13/comments/g013_comment_1')

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-GET-004: should return 200 OK for role-based access', async () => {
        // GIVEN: Comment created by different user
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-g004@example.com',
        })
        await executeQuery(`
          INSERT INTO auth.user (id, name, email) VALUES ('g014_user_2', 'Bob', 'bob-g004@example.com')
        `)
        await executeQuery(`
          INSERT INTO tasks_014 (id, title, owner_id) VALUES (14, 'Task created by user_2', 'g014_user_2')
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('g014_comment_1', '14', '14', 'g014_user_2', 'Comment by user_2')
        `)

        // WHEN: user_1 attempts to fetch comment on record created by user_2
        const response = await request.get('/api/tables/14/records/14/comments/g014_comment_1', {
          headers: {},
        })

        // THEN: Returns 200 OK (role-based permissions allow viewing)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.comment.id).toBe('g014_comment_1')
        expect(data.comment.content).toBe('Comment by user_2')
        expect(data.comment.userId).toBe('g014_user_2')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-GET-005: should return 404 Not Found for soft-deleted comment', async () => {
        // GIVEN: Record with soft-deleted comment
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-g005@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_015 (id, title) VALUES (15, 'Task One')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email) VALUES ('g015_user_1', 'Test User', 'test-g005@example.com')
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, deleted_at)
          VALUES ('g015_comment_1', '15', '15', 'g015_user_1', 'Deleted comment', NOW())
        `)

        // WHEN: User attempts to fetch soft-deleted comment
        const response = await request.get('/api/tables/15/records/15/comments/g015_comment_1', {})

        // THEN: Returns 404 Not Found (soft-deleted comments are hidden)
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-GET-006: should return 404 (S1)', async () => {
        // GIVEN: User without read permission for the record
        await signOut().catch(() => {})
        await createAuthenticatedViewer({
          name: 'Viewer',
          email: 'viewer-g006@example.com',
        })
        await executeQuery(`
          INSERT INTO confidential_tasks_016 (id, title) VALUES (16, 'Secret Task')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email) VALUES ('g016_user_1', 'Test User', 'test-g006@example.com')
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('g016_comment_1', '16', '16', 'g016_user_1', 'Confidential comment')
        `)

        // WHEN: User without permission attempts to fetch comment
        const response = await request.get('/api/tables/16/records/16/comments/g016_comment_1', {})

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-GET-007: should show updated timestamp for edited comments', async () => {
        // GIVEN: Record with an edited comment (updatedAt > createdAt)
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-g007@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_017 (id, title) VALUES (17, 'Task One')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email) VALUES ('g017_user_1', 'Alice', 'alice-g007@example.com')
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at, updated_at)
          VALUES ('g017_comment_1', '17', '17', 'g017_user_1', 'Edited comment', NOW() - INTERVAL '1 hour', NOW())
        `)

        // WHEN: User fetches the edited comment
        const response = await request.get('/api/tables/17/records/17/comments/g017_comment_1', {})

        // THEN: updatedAt is more recent than createdAt
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.comment.content).toBe('Edited comment')
        expect(new Date(data.comment.updatedAt).getTime()).toBeGreaterThan(
          new Date(data.comment.createdAt).getTime()
        )
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-001: should return 200 with comments array', async () => {
        // GIVEN: Table with a record that has multiple comments
        // Using record_id='18' (matches step's table_id) so list endpoint
        // filters by record_id and only returns this step's comments.
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-l001@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_018 (id, title, status) VALUES (18, 'Task One', 'in-progress')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email, email_verified) VALUES
            ('l018_user_1', 'Alice Johnson', 'alice-l001@example.com', true),
            ('l018_user_2', 'Bob Smith', 'bob-l001@example.com', true)
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at)
          VALUES
            ('l018_comment_1', '18', '18', 'l018_user_1', 'First comment', NOW() - INTERVAL '2 hours'),
            ('l018_comment_2', '18', '18', 'l018_user_2', 'Second comment', NOW() - INTERVAL '1 hour'),
            ('l018_comment_3', '18', '18', 'l018_user_1', 'Third comment', NOW())
        `)

        // WHEN: User requests all comments for the record
        const response = await request.get('/api/tables/18/records/18/comments', {})

        // THEN: Returns 200 with comments array in chronological order (newest first)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.comments).toHaveLength(3)
        expect(data.comments[0].id).toBe('l018_comment_3')
        expect(data.comments[0].content).toBe('Third comment')
        expect(data.comments[0].userId).toBe('l018_user_1')
        expect(data.comments[1].id).toBe('l018_comment_2')
        expect(data.comments[2].id).toBe('l018_comment_1')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-002: should return empty array when no comments exist', async () => {
        // GIVEN: Table with a record that has no comments
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-l002@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_019 (id, title) VALUES (19, 'Task Without Comments')
        `)

        // WHEN: User requests comments for the record
        const response = await request.get('/api/tables/19/records/19/comments', {})

        // THEN: Returns 200 with empty comments array
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.comments).toEqual([])
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-003: should return 401 Unauthorized', async () => {
        // GIVEN: A record with comments in an authenticated app
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO tasks_020 (id, title) VALUES (20, 'Private Task')
        `)

        // WHEN: Unauthenticated user attempts to list comments
        const response = await request.get('/api/tables/20/records/20/comments')

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-004: should return 404 Not Found', async () => {
        // GIVEN: Table exists but record does not
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-l004@example.com',
        })

        // WHEN: User requests comments for non-existent record
        const response = await request.get('/api/tables/21/records/9999/comments', {})

        // THEN: Returns 404 Not Found
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-005: should exclude soft-deleted comments by default', async () => {
        // GIVEN: Record with active and soft-deleted comments
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-l005@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_022 (id, title) VALUES (22, 'Task with deleted comments')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email, email_verified) VALUES
            ('l022_user_1', 'Test User', 'user1-l005@example.com', true)
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, deleted_at)
          VALUES
            ('l022_comment_1', '22', '22', 'l022_user_1', 'Active comment', NULL),
            ('l022_comment_2', '22', '22', 'l022_user_1', 'Deleted comment', NOW())
        `)

        // WHEN: User lists comments without includeDeleted parameter
        const response = await request.get('/api/tables/22/records/22/comments', {})

        // THEN: Returns only active comments (soft-deleted excluded)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.comments).toHaveLength(1)
        expect(data.comments[0].id).toBe('l022_comment_1')
        expect(data.comments[0].content).toBe('Active comment')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-006: should include user metadata with each comment', async () => {
        // GIVEN: Record with comments from different users
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-l006@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_023 (id, title) VALUES (23, 'Collaborative Task')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email, email_verified) VALUES
            ('l023_user_1', 'Alice Johnson', 'alice-l006@example.com', true),
            ('l023_user_2', 'Bob Smith', 'bob-l006@example.com', true)
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES
            ('l023_comment_1', '23', '23', 'l023_user_1', 'Comment by Alice'),
            ('l023_comment_2', '23', '23', 'l023_user_2', 'Comment by Bob')
        `)

        // WHEN: User lists comments
        const response = await request.get('/api/tables/23/records/23/comments', {})

        // THEN: Each comment includes user metadata (name, email, image)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.comments).toHaveLength(2)
        expect(data.comments[0].user).toMatchObject({
          id: 'l023_user_2',
          name: 'Bob Smith',
        })
        expect(data.comments[1].user).toMatchObject({
          id: 'l023_user_1',
          name: 'Alice Johnson',
        })
        // Privacy: commenter email must NOT be surfaced on the wire
        expect(data.comments[0].user).not.toHaveProperty('email')
        expect(data.comments[1].user).not.toHaveProperty('email')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-007: should support pagination with limit and offset', async () => {
        // GIVEN: Record with many comments (15 comments)
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-l007@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_024 (id, title) VALUES (24, 'Popular Task')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email, email_verified) VALUES
            ('l024_user_1', 'Test User', 'user1-l007@example.com', true)
        `)
        // Insert 15 comments
        const values = Array.from({ length: 15 }, (_, i) => {
          const commentId = i + 1
          return `('l024_comment_${commentId}', '24', '24', 'l024_user_1', 'Comment ${commentId}', NOW() - INTERVAL '${15 - commentId} hours')`
        }).join(',')
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at)
          VALUES ${values}
        `)

        // WHEN: User requests page 2 with limit=5 (offset=5)
        const response = await request.get('/api/tables/24/records/24/comments', {
          params: {
            limit: '5',
            offset: '5',
          },
        })

        // THEN: Returns 5 comments (comments 6-10) with pagination metadata
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.comments).toHaveLength(5)
        expect(data.comments[0].id).toBe('l024_comment_10')
        expect(data.pagination).toMatchObject({
          total: 15,
          limit: 5,
          offset: 5,
          hasMore: true,
        })
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-008: should support sorting by createdAt', async () => {
        // GIVEN: Record with comments at different times
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-l008@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_025 (id, title) VALUES (25, 'Task with sorted comments')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email, email_verified) VALUES
            ('l025_user_1', 'Test User', 'user1-l008@example.com', true)
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at)
          VALUES
            ('l025_comment_1', '25', '25', 'l025_user_1', 'Oldest', NOW() - INTERVAL '3 days'),
            ('l025_comment_2', '25', '25', 'l025_user_1', 'Middle', NOW() - INTERVAL '2 days'),
            ('l025_comment_3', '25', '25', 'l025_user_1', 'Newest', NOW())
        `)

        // WHEN: User requests comments sorted oldest first
        const response = await request.get('/api/tables/25/records/25/comments', {
          params: {
            sort: 'createdAt:asc',
          },
        })

        // THEN: Returns comments in ascending chronological order
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.comments).toHaveLength(3)
        expect(data.comments[0].id).toBe('l025_comment_1')
        expect(data.comments[0].content).toBe('Oldest')
        expect(data.comments[1].id).toBe('l025_comment_2')
        expect(data.comments[2].id).toBe('l025_comment_3')
        expect(data.comments[2].content).toBe('Newest')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-009: should include timestamps for each comment', async () => {
        // GIVEN: Record with a comment that was edited
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-l009@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_026 (id, title) VALUES (26, 'Task with edited comment')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email, email_verified) VALUES
            ('l026_user_1', 'Test User', 'user1-l009@example.com', true)
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at, updated_at)
          VALUES ('l026_comment_1', '26', '26', 'l026_user_1', 'Edited comment', NOW() - INTERVAL '1 hour', NOW())
        `)

        // WHEN: User lists comments
        const response = await request.get('/api/tables/26/records/26/comments', {})

        // THEN: Each comment includes createdAt and updatedAt timestamps
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.comments).toHaveLength(1)
        expect(data.comments[0]).toHaveProperty('createdAt')
        expect(data.comments[0]).toHaveProperty('updatedAt')
        // updatedAt should be more recent than createdAt for edited comment
        expect(new Date(data.comments[0].updatedAt).getTime()).toBeGreaterThan(
          new Date(data.comments[0].createdAt).getTime()
        )
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-010: should return 404 (S1)', async () => {
        // GIVEN: User without read permission for the table
        await signOut().catch(() => {})
        await createAuthenticatedViewer({
          name: 'Viewer',
          email: 'viewer-l010@example.com',
        })
        await executeQuery(`
          INSERT INTO confidential_tasks_027 (id, title) VALUES (27, 'Secret Task')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email, email_verified) VALUES
            ('l027_user_1', 'Test User', 'user1-l010@example.com', true)
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('l027_comment_1', '27', '27', 'l027_user_1', 'Confidential comment')
        `)

        // WHEN: User without read permission attempts to list comments
        const response = await request.get('/api/tables/27/records/27/comments', {})

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-011: should expose user.name but never user.email to non-admin readers (B1)', async () => {
        // GIVEN: A non-admin reader and a comment authored by a DIFFERENT user
        // whose email must never leak on the wire.
        await signOut().catch(() => {})
        await createAuthenticatedUser({
          name: 'Reader',
          email: 'reader-l011@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_028 (id, title) VALUES (28, 'Privacy Task')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email, email_verified) VALUES
            ('l028_author', 'Comment Author', 'author-l011-secret@example.com', true)
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('l028_comment_1', '28', '28', 'l028_author', 'Hello')
        `)

        // WHEN: the non-admin reader lists the record's comments
        const response = await request.get('/api/tables/28/records/28/comments', {})

        // THEN: name is exposed for attribution, email is NOT present anywhere
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.comments).toHaveLength(1)
        expect(data.comments[0].user).toMatchObject({
          id: 'l028_author',
          name: 'Comment Author',
        })
        expect(data.comments[0].user).not.toHaveProperty('email')
        // Belt-and-braces: the raw payload string must not contain the email.
        expect(JSON.stringify(data)).not.toContain('author-l011-secret@example.com')
      })

      // ── Story 1: the comment read gates honour group grants

      {
        await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-HISTORY-REGRESSION-2: the comment read gates honour group grants', async () => {
          await startServerWithSchema(
            {
              name: 'comment-group-read-app',
              auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'ops' }] },
              tables: [
                {
                  id: 40,
                  name: 'shipments',
                  fields: [{ id: 1, name: 'code', type: 'single-line-text', required: true }],
                  permissions: { read: ['admin', 'group:ops'] },
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
          const { user } = await createAuthenticatedUser({
            email: 'ops@example.com',
            password: 'Pass123!',
            name: 'Ops',
          })
          await signIn({ email: 'admin@example.com', password: 'Admin123!' })
          const teams = await (await request.get('/api/auth/organization/list-teams')).json()
          const teamId = teams.teams.find((t: { name: string }) => t.name === 'ops')?.id
          await request.post('/api/auth/organization/add-team-member', {
            data: { teamId, userId: user.id },
          })
          await executeQuery(`INSERT INTO shipments (id, code) VALUES (1, 'SHP-1')`)
          await executeQuery(`
  INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
  VALUES ('comment_g1', '1', '40', '${user.id}', 'Parti ce matin')
`)
          await signIn({ email: 'ops@example.com', password: 'Pass123!' })
          // Shared positive control: the group overlay is live on this session,
          // proven through the group-AWARE records read gate.
          const control = await request.get('/api/tables/40/records')
          expect(control.status()).toBe(200)
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-LIST-012: the comment list and get-by-id gates honour the grant', async () => {
          const list = await request.get('/api/tables/40/records/1/comments')
          expect(list.status()).toBe(200)
          expect(
            ((await list.json()) as { comments: { id: string }[] }).comments.map((c) => c.id)
          ).toEqual(['comment_g1'])

          const one = await request.get('/api/tables/40/records/1/comments/comment_g1')
          expect(one.status()).toBe(200)
          expect((await one.json()).comment.content).toBe('Parti ce matin')
        })
      }

      // ── Story 2: a script reads a task history by the table name

      {
        const { id } =
          await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-HISTORY-REGRESSION-3: a script reads a task history by the table name', async () => {
            await startServerWithSchema(taskApiApp, { freshDatabase: true })
            await createAuthenticatedUser({
              email: 'samir.haddad@taskapi.example',
              name: 'Samir Haddad',
            })
            const created = await request.post('/api/tables/tasks/records', {
              data: { fields: { title: 'Rotate the staging certificate', done: false } },
            })
            const { id } = (await created.json()) as { id: string | number }
            await request.patch(`/api/tables/tasks/records/${id}`, {
              data: { fields: { done: true } },
            })
            return { id }
          })

        await test.step('API-ACTIVITY-RECORD-HISTORY-011: /api/tables/tasks/…/history answers 200', async () => {
          expect((await request.get(`/api/tables/tasks/records/${id}/history`)).status()).toBe(200)
        })
      }

      // ── Story 3: a record history answers to the table, row and field read rules

      {
        const { priyaId, unlistedId, minutesId } =
          await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-HISTORY-REGRESSION-4: a record history answers to the table, row and field read rules', async () => {
            await startServerWithSchema(staffDirectoryApp, { freshDatabase: true })
            await createAuthenticatedAdmin({ email: 'hr-lead@peopleops.example' })
            const priya = await request.post('/api/tables/staff/records', {
              data: {
                fields: {
                  full_name: 'Priya Raman',
                  job_title: 'Engineer',
                  salary: 87_500,
                  listing: 'directory',
                },
              },
            })
            const priyaId = ((await priya.json()) as { id: string | number }).id
            await request.patch(`/api/tables/staff/records/${priyaId}`, {
              data: { fields: { job_title: 'Senior Engineer', salary: 104_000 } },
            })
            const unlisted = await request.post('/api/tables/staff/records', {
              data: {
                fields: {
                  full_name: 'Confidential Hire',
                  job_title: 'Chief of Staff',
                  listing: 'unlisted',
                },
              },
            })
            const unlistedId = ((await unlisted.json()) as { id: string | number }).id
            const minutes = await request.post('/api/tables/board_minutes/records', {
              data: { fields: { summary: 'Approved the acquisition of Northwind Ltd' } },
            })
            const minutesId = ((await minutes.json()) as { id: string | number }).id
            await createAuthenticatedMember({ email: 'colleague@peopleops.example' })
            return { priyaId, unlistedId, minutesId }
          })

        await test.step('API-ACTIVITY-RECORD-HISTORY-012: a record history omits the fields the caller cannot read', async () => {
          const history = await request.get(`/api/tables/staff/records/${priyaId}/history`)
          expect(history.status()).toBe(200)
          const wire = JSON.stringify(await history.json())
          expect(wire).toContain('Senior Engineer')
          expect(wire).not.toContain('salary')
          expect(wire).not.toContain('104000')
        })

        await test.step('API-ACTIVITY-RECORD-HISTORY-013: a record the row-level read rule hides answers 404 on its history, as on a read', async () => {
          const hidden = await request.get(`/api/tables/staff/records/${unlistedId}/history`)
          expect(hidden.status()).toBe(404)
          expect(await hidden.text()).not.toContain('Confidential Hire')
        })

        await test.step('API-ACTIVITY-RECORD-HISTORY-014: a table the caller may not read answers 404 on a record history', async () => {
          const history = await request.get(
            `/api/tables/board_minutes/records/${minutesId}/history`
          )
          expect(history.status()).toBe(404)
          expect(await history.text()).not.toContain('Northwind')
        })
      }

      // ── Story 4: a comment read on its own resolves its mentions as the thread does

      {
        const { carol, commentId } =
          await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-HISTORY-REGRESSION-5: a comment read on its own resolves its mentions as the thread does', async () => {
            await startServerWithSchema(designReviewApp, { freshDatabase: true })
            const { user: carol } = await createAuthenticatedMember({
              email: 'carol.dupont@studio.example',
              name: 'Carol Dupont',
            })
            const { user: victor } = await createAuthenticatedViewer({
              email: 'victor.lambert@studio.example',
              name: 'Victor Lambert',
            })
            await createAuthenticatedMember({
              email: 'dave.moreau@studio.example',
              name: 'Dave Moreau',
            })
            await executeQuery(
              `INSERT INTO design_reviews (id, title) VALUES (1, 'Checkout redesign v3')`
            )
            const posted = await request.post('/api/tables/12/records/1/comments', {
              data: {
                content: `@[${carol.id}] and @[${victor.id}], please sign off the mobile flow.`,
              },
            })
            const commentId = ((await posted.json()) as { comment: { id: string } }).comment.id
            return { carol, commentId }
          })

        await test.step('API-TABLES-RECORDS-COMMENTS-GET-008: a comment fetched by id carries the same resolved mentions as the thread', async () => {
          const one = await request.get(`/api/tables/12/records/1/comments/${commentId}`)
          expect(one.status()).toBe(200)
          const { comment } = (await one.json()) as { comment: { mentions?: unknown } }
          expect(comment.mentions).toEqual([{ id: carol.id, name: 'Carol Dupont' }])
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-LIST-013: a comment list refuses a limit or offset that names no page with 400 naming the parameter, after its read gate', async () => {
          await executeQuery(
            `INSERT INTO design_reviews (id, title) VALUES (2, 'Checkout redesign v4')`
          )
          for (const content of [
            'The total moves when the coupon field opens.',
            'Card errors should sit under the field, not in a toast.',
            'Signed off on mobile.',
          ]) {
            const posted = await request.post('/api/tables/12/records/2/comments', {
              data: { content },
            })
            expect(posted.status()).toBe(201)
          }
          for (const [query, param] of [
            ['?limit=abc', 'limit'],
            ['?limit=0', 'limit'],
            ['?limit=-1', 'limit'],
            ['?limit=2.5', 'limit'],
            ['?limit=101', 'limit'],
            ['?offset=-5', 'offset'],
            ['?offset=abc', 'offset'],
            ['?limit=2&offset=1.5', 'offset'],
          ] as const) {
            const response = await request.get(`/api/tables/12/records/2/comments${query}`)
            expect(response.status(), query).toBe(400)
            const body = (await response.json()) as { code?: string; message?: string }
            expect(body.code, query).toBe('VALIDATION_ERROR')
            expect(body.message, query).toContain(`Invalid ${param}`)
          }
          const widest = await request.get('/api/tables/12/records/2/comments?limit=100&offset=0')
          expect(widest.status()).toBe(200)
          const widestBody = (await widest.json()) as {
            comments: unknown[]
            pagination: { limit: number; offset: number; total: number }
          }
          expect(widestBody.comments).toHaveLength(3)
          expect(widestBody.pagination).toMatchObject({ limit: 100, offset: 0, total: 3 })
          const unpaged = await request.get('/api/tables/12/records/2/comments?limit=&offset=')
          expect(unpaged.status()).toBe(200)
          expect(((await unpaged.json()) as { comments: unknown[] }).comments).toHaveLength(3)
          const missing = await request.get('/api/tables/12/records/999999/comments?limit=abc')
          expect(missing.status()).toBe(404)
        })
      }

      // story: a record's history as sentences, newest first
      {
        const { id } =
          await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-HISTORY-REGRESSION-6: a record page reads its history as sentences, newest first, a page at a time', async () => {
            await startServerWithSchema(briefApp, { freshDatabase: true })
            await createAuthenticatedUser({ email: 'ines@studio.example', name: 'Inès Garnier' })
            const created = await request.post('/api/tables/briefs/records', {
              data: { fields: { title: 'Draft the spring brief' } },
            })
            const { id } = (await created.json()) as { id: string | number }
            await createAuthenticatedUser({ email: 'paul@studio.example', name: 'Paul Moreau' })
            await request.patch(`/api/tables/briefs/records/${id}`, {
              data: { fields: { title: 'Spring brief, second pass' } },
            })
            return { id }
          })

        await test.step('API-ACTIVITY-RECORD-HISTORY-015: each entry names its actor flatly', async () => {
          const { history } = (await (
            await request.get(`/api/tables/briefs/records/${id}/history`)
          ).json()) as { history: { userName?: string | null }[] }
          expect(history.map((entry) => entry.userName)).toEqual(['Inès Garnier', 'Paul Moreau'])
        })

        await test.step('API-ACTIVITY-RECORD-HISTORY-016: sort=createdAt:desc reads newest first', async () => {
          const { history } = (await (
            await request.get(`/api/tables/briefs/records/${id}/history?sort=createdAt:desc`)
          ).json()) as { history: { action: string }[] }
          expect(history.map((entry) => entry.action)).toEqual(['update', 'create'])
        })

        await test.step('API-ACTIVITY-RECORD-HISTORY-017: page numbers and a top-level total', async () => {
          const body = (await (
            await request.get(`/api/tables/briefs/records/${id}/history?page=2&limit=1`)
          ).json()) as { history: { action: string }[]; total?: number }
          expect(body.history.map((entry) => entry.action)).toEqual(['update'])
          expect(body.total).toBe(2)
        })

        await test.step('API-ACTIVITY-RECORD-HISTORY-021: a record history refuses a limit or offset that names no page with 400 naming the parameter, after its read gate', async () => {
          for (const [query, param] of [
            ['?limit=abc', 'limit'],
            ['?limit=0', 'limit'],
            ['?limit=-1', 'limit'],
            ['?limit=2.5', 'limit'],
            ['?limit=101', 'limit'],
            ['?offset=-5', 'offset'],
            ['?offset=abc', 'offset'],
            ['?limit=2&offset=1.5', 'offset'],
          ] as const) {
            const response = await request.get(`/api/tables/briefs/records/${id}/history${query}`)
            expect(response.status(), query).toBe(400)
            const body = (await response.json()) as { code?: string; message?: string }
            expect(body.code, query).toBe('VALIDATION_ERROR')
            expect(body.message, query).toContain(`Invalid ${param}`)
          }
          const widest = await request.get(
            `/api/tables/briefs/records/${id}/history?limit=100&offset=0`
          )
          expect(widest.status()).toBe(200)
          const widestBody = (await widest.json()) as {
            history: unknown[]
            pagination: { limit: number; offset: number; total: number }
          }
          expect(widestBody.history).toHaveLength(2)
          expect(widestBody.pagination).toMatchObject({ limit: 100, offset: 0, total: 2 })
          const unpaged = await request.get(
            `/api/tables/briefs/records/${id}/history?limit=&offset=`
          )
          expect(unpaged.status()).toBe(200)
          expect(((await unpaged.json()) as { history: unknown[] }).history).toHaveLength(2)
          const missing = await request.get('/api/tables/briefs/records/999999/history?limit=abc')
          expect(missing.status()).toBe(404)
        })
      }

      // ── Story: API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-HISTORY-REGRESSION-7 ──
      {
        await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-HISTORY-REGRESSION-7: a record history admits exactly the rows the records list admits its reader', async () => {
          await openQuoteHistory({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
          })
        })

        await test.step('API-ACTIVITY-RECORD-HISTORY-018: a reader the records list admits to no row of a table gets, on the history of a row of it, the same 404 as for a missing record', async () => {
          await expectNoRowReaderHistoryRefused({ request, signIn })
        })

        await test.step('API-ACTIVITY-RECORD-HISTORY-019: a reader the records list admits only to the rows a grant opens reads the history of a granted row, and gets the missing-record 404 on the history of any other row', async () => {
          await expectGrantedRowReaderHistoryOnly({ request, signIn })
        })

        await test.step('API-ACTIVITY-RECORD-HISTORY-020: a reader the records list admits to a row through a grant reads, in its history, exactly the fields her list returns for that row', async () => {
          await expectGrantedRowHistoryFields({ request, signIn })
        })
      }

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-014: comments stamped with one millisecond keep their writing order', async () => {
        await expectTiedCommentsListedInWritingOrder({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          executeQuery,
          createAuthenticatedUser,
        })
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-015: the comment count of a record answers its published comments to every reader, alone or in a batch', async () => {
        await expectPublishedCommentCount({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          createAuthenticatedViewer,
          signIn,
        })
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-LIST-016: the comment count of a record is never kept by a cache: it answers Cache-Control private, no-store', async () => {
        await startServerWithSchema(
          {
            name: 'purchasing-desk',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'suppliers',
                fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
                permissions: {
                  read: ['admin', 'member'],
                  create: ['admin', 'member'],
                  comment: ['admin', 'member'],
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedMember({ email: 'lea@purchasing.example', name: 'Léa Moreau' })
        await request.post('/api/tables/suppliers/records', {
          data: { fields: { name: 'Ravel Emballages' } },
        })
        await request.post('/api/tables/suppliers/records/1/comments', {
          data: { content: 'Quote expected Friday.' },
        })
        const counted = await request.get('/api/tables/suppliers/records/1/comments/count')
        expect(counted.status()).toBe(200)
        expect(await counted.json()).toEqual({ count: 1 })
        const caching = (counted.headers()['cache-control'] ?? '').split(/\s*,\s*/)
        expect(caching).toEqual(expect.arrayContaining(['private', 'no-store']))
      })
    }
  )

  /**
   * API-ACTIVITY-RECORD-HISTORY-011 — the api-only template's README call,
   * `/api/tables/tasks/records/1/history`. The history route takes a table's name or its id, as
   * every other records route does.
   */
  const taskApiApp = {
    name: 'task-api',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 2,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'done', type: 'checkbox' as const },
        ],
      },
    ],
  }

  test(
    'API-ACTIVITY-RECORD-HISTORY-011: a record history answers by the table name as it does by the table id',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a task created and then marked done through the API
      await startServerWithSchema(taskApiApp)
      await createAuthenticatedUser({ email: 'samir.haddad@taskapi.example', name: 'Samir Haddad' })
      const created = await request.post('/api/tables/tasks/records', {
        data: { fields: { title: 'Rotate the staging certificate', done: false } },
      })
      expect(created.status()).toBe(201)
      const { id } = (await created.json()) as { id: string | number }
      const updated = await request.patch(`/api/tables/tasks/records/${id}`, {
        data: { fields: { done: true } },
      })
      expect(updated.status()).toBe(200)

      // WHEN: its history is read by the table's id (positive control)
      const byId = await request.get(`/api/tables/2/records/${id}/history`)
      expect(byId.status()).toBe(200)
      const expected = await byId.json()
      expect(JSON.stringify(expected)).toContain('done')

      // AND: by the table's name, as every other records route allows
      const byName = await request.get(`/api/tables/tasks/records/${id}/history`)

      // THEN: the name answers the same history
      expect(byName.status()).toBe(200)
      expect(await byName.json()).toEqual(expected)
    }
  )

  // ── The history answers to the same permissions as the record ─────────────
  //
  // A history entry is the record's own values, before and after. So it is
  // gated like a read of the record: the table's read grant, its row-level
  // read rule, and each field's read rule. A caller must never learn from
  // /history what GET /records/:id would refuse them.
  const staffDirectoryApp = {
    name: 'people-ops',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 3,
        name: 'staff',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' as const },
          { id: 2, name: 'job_title', type: 'single-line-text' as const },
          { id: 3, name: 'salary', type: 'number' as const },
          { id: 4, name: 'listing', type: 'single-line-text' as const },
        ],
        permissions: {
          read: 'authenticated' as const,
          create: ['admin'],
          update: ['admin'],
          fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
        },
        rowLevelPermissions: {
          read: { when: { field: 'listing', operator: 'eq' as const, value: 'directory' } },
        },
      },
      {
        id: 4,
        name: 'board_minutes',
        fields: [{ id: 1, name: 'summary', type: 'long-text' as const }],
        permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
      },
    ],
  } as const

  test(
    'API-ACTIVITY-RECORD-HISTORY-012: a record history omits the fields the caller cannot read',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: an admin hires Priya and later promotes her, raising her salary
      await startServerWithSchema(staffDirectoryApp)
      await createAuthenticatedAdmin({ email: 'hr-lead@peopleops.example' })
      const created = await request.post('/api/tables/staff/records', {
        data: {
          fields: {
            full_name: 'Priya Raman',
            job_title: 'Engineer',
            salary: 87_500,
            listing: 'directory',
          },
        },
      })
      expect(created.status()).toBe(201)
      const { id } = (await created.json()) as { id: string | number }
      const promoted = await request.patch(`/api/tables/staff/records/${id}`, {
        data: { fields: { job_title: 'Senior Engineer', salary: 104_000 } },
      })
      expect(promoted.status()).toBe(200)

      // AND: a member, whose field rule hides salary, can read the record without it
      await createAuthenticatedMember({ email: 'colleague@peopleops.example' })
      const record = await request.get(`/api/tables/staff/records/${id}`)
      expect(record.status()).toBe(200)
      expect(JSON.stringify(await record.json())).not.toContain('salary')

      // WHEN: the member reads the record's history
      const history = await request.get(`/api/tables/staff/records/${id}/history`)

      // THEN: the history answers, and still shows the change the member may see
      expect(history.status()).toBe(200)
      const wire = JSON.stringify(await history.json())
      expect(wire).toContain('Senior Engineer')

      // AND: neither the salary field nor any salary value is in it
      expect(wire).not.toContain('salary')
      expect(wire).not.toContain('87500')
      expect(wire).not.toContain('104000')
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-013: a record the row-level read rule hides answers 404 on its history, as on a read',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: an admin records one listed employee and one unlisted one
      await startServerWithSchema(staffDirectoryApp)
      await createAuthenticatedAdmin({ email: 'hr-lead@peopleops.example' })
      const listed = await request.post('/api/tables/staff/records', {
        data: {
          fields: { full_name: 'Tomás Ortega', job_title: 'Designer', listing: 'directory' },
        },
      })
      const unlisted = await request.post('/api/tables/staff/records', {
        data: {
          fields: {
            full_name: 'Confidential Hire',
            job_title: 'Chief of Staff',
            listing: 'unlisted',
          },
        },
      })
      const listedId = ((await listed.json()) as { id: string | number }).id
      const unlistedId = ((await unlisted.json()) as { id: string | number }).id
      await request.patch(`/api/tables/staff/records/${unlistedId}`, {
        data: { fields: { job_title: 'Chief Operating Officer' } },
      })

      // AND: a member for whom the unlisted record does not exist on a read
      await createAuthenticatedMember({ email: 'colleague@peopleops.example' })
      expect((await request.get(`/api/tables/staff/records/${unlistedId}`)).status()).toBe(404)

      // WHEN: the member reads the unlisted record's history
      const hidden = await request.get(`/api/tables/staff/records/${unlistedId}/history`)

      // THEN: 404, and nothing of the record
      expect(hidden.status()).toBe(404)
      const wire = await hidden.text()
      expect(wire).not.toContain('Confidential Hire')
      expect(wire).not.toContain('Chief Operating Officer')

      // AND (positive control): the listed record's history answers
      expect((await request.get(`/api/tables/staff/records/${listedId}/history`)).status()).toBe(
        200
      )
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-014: a table the caller may not read answers 404 on a record history',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: an admin writes minutes into a table only admins may read
      await startServerWithSchema(staffDirectoryApp)
      await createAuthenticatedAdmin({ email: 'hr-lead@peopleops.example' })
      const created = await request.post('/api/tables/board_minutes/records', {
        data: { fields: { summary: 'Approved the acquisition of Northwind Ltd' } },
      })
      const { id } = (await created.json()) as { id: string | number }

      // AND (positive control): the admin reads its history
      expect((await request.get(`/api/tables/board_minutes/records/${id}/history`)).status()).toBe(
        200
      )

      // AND: a member, whom the records API refuses with 404
      await createAuthenticatedMember({ email: 'colleague@peopleops.example' })
      expect((await request.get(`/api/tables/board_minutes/records/${id}`)).status()).toBe(404)

      // WHEN: the member reads the same record's history
      const history = await request.get(`/api/tables/board_minutes/records/${id}/history`)

      // THEN: 404, and nothing of the minutes
      expect(history.status()).toBe(404)
      expect(await history.text()).not.toContain('Northwind')
    }
  )

  // ── A history a page can draw as sentences, newest first ─────────────────
  //
  // A record page reads this endpoint through a list's system binding, whose
  // row template reaches flat keys only (`$record.<key>` walks no path) and
  // whose "load more" asks for `?page=N` and counts against a flat total. So
  // each entry names its actor flatly, the reader may ask for the newest
  // first, and the envelope carries the total at the top. Every addition is
  // opt-in or additive: a caller that asks for nothing new reads the history unchanged.
  const briefApp = {
    name: 'studio-briefs',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 5,
        name: 'briefs',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
        permissions: {
          read: 'authenticated' as const,
          create: 'authenticated' as const,
          update: 'authenticated' as const,
        },
      },
    ],
  } as const

  test(
    'API-ACTIVITY-RECORD-HISTORY-015: each history entry names who made the change in a flat userName, null when no one did',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Inès drafts a brief and Paul renames it, both through the API
      await startServerWithSchema(briefApp)
      await createAuthenticatedUser({ email: 'ines@studio.example', name: 'Inès Garnier' })
      const created = await request.post('/api/tables/briefs/records', {
        data: { fields: { title: 'Draft the spring brief' } },
      })
      expect(created.status()).toBe(201)
      const { id } = (await created.json()) as { id: string | number }
      await createAuthenticatedUser({ email: 'paul@studio.example', name: 'Paul Moreau' })
      const renamed = await request.patch(`/api/tables/briefs/records/${id}`, {
        data: { fields: { title: 'Spring brief, second pass' } },
      })
      expect(renamed.status()).toBe(200)

      // AND: a later change no person made — an import running with no session
      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES (NULL, 'update', 'briefs', '${id}', '{"before": {"title": "Spring brief, second pass"}, "after": {"title": "Spring brief, imported"}}', NOW() + INTERVAL '1 minute')
      `)

      // WHEN: the history is read
      const response = await request.get(`/api/tables/briefs/records/${id}/history`)
      expect(response.status()).toBe(200)
      const { history } = (await response.json()) as {
        history: { action: string; userName?: string | null; user?: { name: string } }[]
      }

      // THEN: each entry made by a person carries that person's name flatly,
      // the same name its nested `user` carries
      expect(history.map((entry) => entry.userName)).toEqual(['Inès Garnier', 'Paul Moreau', null])
      expect(history[0]?.userName).toBe(history[0]?.user?.name)
      expect(history[1]?.userName).toBe(history[1]?.user?.name)

      // AND: the entry no person made says so with null — present, never missing,
      // so a page can tell "no one" from "not sent" — and has no nested user
      expect(history[2]).toHaveProperty('userName', null)
      expect(history[2]?.user).toBeUndefined()
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-016: a record history answers newest first when asked with sort=createdAt:desc, and oldest first otherwise',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a brief drafted, then renamed twice
      await startServerWithSchema(briefApp)
      await createAuthenticatedUser({ email: 'ines@studio.example', name: 'Inès Garnier' })
      const created = await request.post('/api/tables/briefs/records', {
        data: { fields: { title: 'Draft the spring brief' } },
      })
      const { id } = (await created.json()) as { id: string | number }
      for (const title of ['Spring brief, second pass', 'Spring brief, final']) {
        const updated = await request.patch(`/api/tables/briefs/records/${id}`, {
          data: { fields: { title } },
        })
        expect(updated.status()).toBe(200)
      }
      const titles = async (query: string): Promise<readonly string[]> => {
        const response = await request.get(`/api/tables/briefs/records/${id}/history${query}`)
        expect(response.status()).toBe(200)
        const { history } = (await response.json()) as {
          history: { action: string; changes: { after?: { title?: string } } | null }[]
        }
        // A rename reads as the title it gave; the creation, which copies no
        // value into its entry, reads as its action
        return history.map((entry) => entry.changes?.after?.title ?? entry.action)
      }

      // WHEN: the history is read newest first
      // THEN: the latest rename leads and the draft closes the list
      expect(await titles('?sort=createdAt:desc')).toEqual([
        'Spring brief, final',
        'Spring brief, second pass',
        'create',
      ])

      // AND: asked for nothing, or for createdAt:asc, it reads oldest first
      const oldestFirst = ['create', 'Spring brief, second pass', 'Spring brief, final']
      expect(await titles('')).toEqual(oldestFirst)
      expect(await titles('?sort=createdAt:asc')).toEqual(oldestFirst)
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-017: a record history pages by page number as it does by offset, and carries its total at the top of the answer',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a brief drafted and then renamed eleven times — twelve changes
      await startServerWithSchema(briefApp)
      await createAuthenticatedUser({ email: 'ines@studio.example', name: 'Inès Garnier' })
      const created = await request.post('/api/tables/briefs/records', {
        data: { fields: { title: 'Spring brief, take 0' } },
      })
      const { id } = (await created.json()) as { id: string | number }
      for (const take of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
        const updated = await request.patch(`/api/tables/briefs/records/${id}`, {
          data: { fields: { title: `Spring brief, take ${take}` } },
        })
        expect(updated.status()).toBe(200)
      }
      const read = async (query: string) => {
        const response = await request.get(`/api/tables/briefs/records/${id}/history${query}`)
        expect(response.status()).toBe(200)
        return (await response.json()) as {
          history: { changes: { after?: { title?: string } } | null }[]
          total?: number
          pagination?: { total: number }
        }
      }
      const titlesOf = (body: Awaited<ReturnType<typeof read>>) =>
        body.history.map((entry) => entry.changes?.after?.title ?? '')

      // WHEN: the second page of five is asked for by page number
      const byPage = await read('?page=2&limit=5')

      // THEN: it holds the sixth to the tenth change — exactly what offset 5 answers
      expect(titlesOf(byPage)).toEqual(titlesOf(await read('?offset=5&limit=5')))
      expect(titlesOf(byPage)).toEqual([
        'Spring brief, take 5',
        'Spring brief, take 6',
        'Spring brief, take 7',
        'Spring brief, take 8',
        'Spring brief, take 9',
      ])

      // AND: the answer carries the whole history's size at its top, the same
      // number its pagination block carries
      expect(byPage.total).toBe(12)
      expect(byPage.pagination?.total).toBe(12)

      // AND: page numbers compose with the newest-first order — the first page
      // of five, newest first, starts with the last rename
      expect(titlesOf(await read('?page=1&limit=5&sort=createdAt:desc'))[0]).toBe(
        'Spring brief, take 11'
      )
    }
  )

  // ── One comment reads with the same resolved mentions as the thread ──────
  //
  // The list and create responses carry, per comment, `mentions: [{ id, name }]`
  // — the people its `@[<user id>]` markup names who can read the record. A
  // comment fetched on its own must carry the same list, so a client that
  // refreshes one comment renders its mentions exactly as the thread does.
  const designReviewApp = {
    name: 'design-reviews',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 12,
        name: 'design_reviews',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
        permissions: {
          read: ['admin', 'member'],
          create: ['admin', 'member'],
          comment: ['admin', 'member'],
        },
        comments: { threading: true },
      },
    ],
  } as const

  test(
    'API-TABLES-RECORDS-COMMENTS-GET-008: a comment fetched by id carries the same resolved mentions as the thread',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: Carol (a member, who reads design reviews), Victor (a viewer, who does not)
      await startServerWithSchema(designReviewApp)
      const { user: carol } = await createAuthenticatedMember({
        email: 'carol.dupont@studio.example',
        name: 'Carol Dupont',
      })
      const { user: victor } = await createAuthenticatedViewer({
        email: 'victor.lambert@studio.example',
        name: 'Victor Lambert',
      })
      await createAuthenticatedMember({ email: 'dave.moreau@studio.example', name: 'Dave Moreau' })
      await executeQuery(
        `INSERT INTO design_reviews (id, title) VALUES (1, 'Checkout redesign v3')`
      )

      // AND: Dave posts a comment mentioning both of them
      const posted = await request.post('/api/tables/12/records/1/comments', {
        data: { content: `@[${carol.id}] and @[${victor.id}], please sign off the mobile flow.` },
      })
      expect(posted.status()).toBe(201)
      const commentId = ((await posted.json()) as { comment: { id: string } }).comment.id

      // AND (control): the thread lists the comment with Carol resolved, Victor left out
      const thread = (await (await request.get('/api/tables/12/records/1/comments')).json()) as {
        comments: { id: string; mentions: unknown }[]
      }
      const inThread = thread.comments.find((comment) => comment.id === commentId)
      expect(inThread?.mentions).toEqual([{ id: carol.id, name: 'Carol Dupont' }])

      // WHEN: Dave fetches that one comment by its id
      const one = await request.get(`/api/tables/12/records/1/comments/${commentId}`)

      // THEN: it carries the same mentions as the thread — Carol by name, and no Victor
      expect(one.status()).toBe(200)
      const { comment } = (await one.json()) as { comment: { mentions?: unknown } }
      expect(comment.mentions).toEqual([{ id: carol.id, name: 'Carol Dupont' }])
    }
  )

  // ── A page window the list cannot name is refused, after the read gate ───
  //
  // `limit` and `offset` follow the records list (`GET /api/tables/:t/records`):
  // `limit` a whole number from 1 to 100, `offset` a whole number from 0. A
  // value outside that is the caller's mistake, answered 400 with the
  // parameter named, never read as "no limit" and never a 500. An absent or
  // empty parameter keeps its meaning. The check runs after authentication
  // and the record's read gate, so a record the caller cannot reach still
  // answers the missing-record 404 whatever its query says (S1).
  test(
    'API-ACTIVITY-RECORD-HISTORY-021: a record history refuses a limit or offset that names no page with 400 naming the parameter, after its read gate',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Inès drafts a brief and renames it twice — three changes
      await startServerWithSchema(briefApp)
      await createAuthenticatedUser({ email: 'ines@studio.example', name: 'Inès Garnier' })
      const created = await request.post('/api/tables/briefs/records', {
        data: { fields: { title: 'Autumn brief, take 0' } },
      })
      const { id } = (await created.json()) as { id: string | number }
      for (const take of [1, 2]) {
        const updated = await request.patch(`/api/tables/briefs/records/${id}`, {
          data: { fields: { title: `Autumn brief, take ${take}` } },
        })
        expect(updated.status()).toBe(200)
      }

      // WHEN: she asks for pages the list cannot name
      for (const [query, param] of [
        ['?limit=abc', 'limit'],
        ['?limit=0', 'limit'],
        ['?limit=-1', 'limit'],
        ['?limit=2.5', 'limit'],
        ['?limit=101', 'limit'],
        ['?offset=-5', 'offset'],
        ['?offset=abc', 'offset'],
        ['?limit=2&offset=1.5', 'offset'],
      ] as const) {
        const response = await request.get(`/api/tables/briefs/records/${id}/history${query}`)

        // THEN: 400, a validation error naming the parameter at fault
        expect(response.status(), query).toBe(400)
        const body = (await response.json()) as { code?: string; message?: string }
        expect(body.code, query).toBe('VALIDATION_ERROR')
        expect(body.message, query).toContain(`Invalid ${param}`)
      }

      // AND: the widest page the contract allows still answers, with every change
      const widest = await request.get(
        `/api/tables/briefs/records/${id}/history?limit=100&offset=0`
      )
      expect(widest.status()).toBe(200)
      const widestBody = (await widest.json()) as {
        history: unknown[]
        pagination: { limit: number; offset: number; total: number }
      }
      expect(widestBody.history).toHaveLength(3)
      expect(widestBody.pagination).toMatchObject({ limit: 100, offset: 0, total: 3 })

      // AND: an empty parameter keeps meaning "not given" — the whole history
      const unpaged = await request.get(`/api/tables/briefs/records/${id}/history?limit=&offset=`)
      expect(unpaged.status()).toBe(200)
      expect(((await unpaged.json()) as { history: unknown[] }).history).toHaveLength(3)

      // AND: a record that does not exist answers 404, not 400, whatever its query says
      const missing = await request.get('/api/tables/briefs/records/999999/history?limit=abc')
      expect(missing.status()).toBe(404)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-LIST-013: a comment list refuses a limit or offset that names no page with 400 naming the parameter, after its read gate',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Carol, a member, has left three comments on a design review
      await startServerWithSchema(designReviewApp)
      await createAuthenticatedMember({
        email: 'carol.dupont@studio.example',
        name: 'Carol Dupont',
      })
      await executeQuery(
        `INSERT INTO design_reviews (id, title) VALUES (1, 'Checkout redesign v4')`
      )
      for (const content of [
        'The total moves when the coupon field opens.',
        'Card errors should sit under the field, not in a toast.',
        'Signed off on mobile.',
      ]) {
        const posted = await request.post('/api/tables/12/records/1/comments', {
          data: { content },
        })
        expect(posted.status()).toBe(201)
      }

      // WHEN: she asks the thread for pages it cannot name
      for (const [query, param] of [
        ['?limit=abc', 'limit'],
        ['?limit=0', 'limit'],
        ['?limit=-1', 'limit'],
        ['?limit=2.5', 'limit'],
        ['?limit=101', 'limit'],
        ['?offset=-5', 'offset'],
        ['?offset=abc', 'offset'],
        ['?limit=2&offset=1.5', 'offset'],
      ] as const) {
        const response = await request.get(`/api/tables/12/records/1/comments${query}`)

        // THEN: 400, a validation error naming the parameter at fault
        expect(response.status(), query).toBe(400)
        const body = (await response.json()) as { code?: string; message?: string }
        expect(body.code, query).toBe('VALIDATION_ERROR')
        expect(body.message, query).toContain(`Invalid ${param}`)
      }

      // AND: the widest page the contract allows still answers, with every comment
      const widest = await request.get('/api/tables/12/records/1/comments?limit=100&offset=0')
      expect(widest.status()).toBe(200)
      const widestBody = (await widest.json()) as {
        comments: unknown[]
        pagination: { limit: number; offset: number; total: number }
      }
      expect(widestBody.comments).toHaveLength(3)
      expect(widestBody.pagination).toMatchObject({ limit: 100, offset: 0, total: 3 })

      // AND: an empty parameter keeps meaning "not given" — the whole thread
      const unpaged = await request.get('/api/tables/12/records/1/comments?limit=&offset=')
      expect(unpaged.status()).toBe(200)
      expect(((await unpaged.json()) as { comments: unknown[] }).comments).toHaveLength(3)

      // AND: a record that does not exist answers 404, not 400, whatever its query says
      const missing = await request.get('/api/tables/12/records/999999/comments?limit=abc')
      expect(missing.status()).toBe(404)
    }
  )
})

/**
 * A record history admits exactly the rows the records list admits its
 * reader (`API-ACTIVITY-RECORD-HISTORY-018`, `-019`).
 *
 * On a table whose field rules leave a reader's own role no field to read,
 * the records API admits her only to the rows a grant opens to her under a
 * role that reads one, and to none without such a grant. A history entry is
 * its row's values at a moment, so the history of a row the list does not
 * admit answers exactly as the history of a row that does not exist.
 */
const quoteHistoryApp = {
  name: 'atelier-nord-quote-history',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'accounting-read', level: 15 }],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 51,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [
          { field: 'reference', read: ['admin', 'accounting-read'] },
          { field: 'amount', read: ['admin', 'accounting-read'] },
        ],
      },
    },
  ],
} as const

/** Hugo Martin, a member holding no grant on the quotes. */
const QUOTE_HUGO = {
  email: 'hugo@atelier-nord.example',
  password: 'HugoNord1234!',
  name: 'Hugo Martin',
} as const

/** Lucas Roux, a member granted quote DV-2026-0142 alone, for invoicing. */
const QUOTE_LUCAS = {
  email: 'lucas@atelier-nord.example',
  password: 'LucasNord1234!',
  name: 'Lucas Roux',
} as const

/**
 * Boots the workshop with two quotes, each created then repriced by Camille,
 * the admin — quote 100 (DV-2026-0142) and quote 101 (DV-2026-0072) — and
 * Lucas granted quote 100 under the invoicing role. Leaves Camille signed in.
 */
async function openQuoteHistory(
  fixtures: Pick<
    ServerFixtures,
    | 'startServerWithSchema'
    | 'executeQuery'
    | 'createAuthenticatedAdmin'
    | 'createAuthenticatedMember'
    | 'signIn'
  >
): Promise<void> {
  await fixtures.startServerWithSchema(quoteHistoryApp)
  await fixtures.createAuthenticatedMember(QUOTE_HUGO)
  const { user: lucas } = await fixtures.createAuthenticatedMember(QUOTE_LUCAS)
  const { user: camille } = await fixtures.createAuthenticatedAdmin({
    email: 'camille@atelier-nord.example',
    password: 'CamilleNord1234!',
    name: 'Camille Durand',
  })
  await fixtures.executeQuery([
    `INSERT INTO quotes (id, reference, amount) VALUES
       (100, 'DV-2026-0142', 18450), (101, 'DV-2026-0072', 9800)`,
    `INSERT INTO system.user_access (user_id, table_slug, record_ids, role)
       VALUES ('${lucas.id}', 'quotes', ARRAY['100'], 'accounting-read')`,
    `INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at) VALUES
       (gen_random_uuid()::text, '51', '${camille.id}', 'create', 'quotes', '100', '{"after": {"reference": "DV-2026-0142", "amount": 17900}}', NOW() - INTERVAL '4 minutes'),
       (gen_random_uuid()::text, '51', '${camille.id}', 'update', 'quotes', '100', '{"before": {"amount": 17900}, "after": {"amount": 18450}}', NOW() - INTERVAL '3 minutes'),
       (gen_random_uuid()::text, '51', '${camille.id}', 'create', 'quotes', '101', '{"after": {"reference": "DV-2026-0072", "amount": 9200}}', NOW() - INTERVAL '2 minutes'),
       (gen_random_uuid()::text, '51', '${camille.id}', 'update', 'quotes', '101', '{"before": {"amount": 9200}, "after": {"amount": 9800}}', NOW() - INTERVAL '1 minutes')`,
  ])
  await fixtures.signIn({ email: 'camille@atelier-nord.example', password: 'CamilleNord1234!' })
}

test.describe('US-RECORDS-API-RECORD-HISTORY-COMMENT-READ-AND-HISTORY: a record history admits the rows the records list admits', () => {
  test(
    'API-ACTIVITY-RECORD-HISTORY-018: a reader the records list admits to no row of a table gets, on the history of a row of it, the same 404 as for a missing record',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: two repriced quotes, and Hugo, a member whose role reads no
      // field of the quotes and who holds no grant on them
      await openQuoteHistory({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: Hugo reads the history of each quote
      // THEN: each answers the missing-record 404
      await expectNoRowReaderHistoryRefused({ request, signIn })
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-019: a reader the records list admits only to the rows a grant opens reads the history of a granted row, and gets the missing-record 404 on the history of any other row',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: two repriced quotes, and Lucas, a member whose role reads no
      // field of the quotes, granted quote 100 alone for invoicing
      await openQuoteHistory({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: Lucas reads the history of each quote
      // THEN: the history of quote 100 answers him, and that of quote 101 the missing-record 404
      await expectGrantedRowReaderHistoryOnly({ request, signIn })
    }
  )

  test(
    'API-ACTIVITY-RECORD-HISTORY-020: a reader the records list admits to a row through a grant reads, in its history, exactly the fields her list returns for that row',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: two repriced quotes, and Lucas, a member whose role reads no
      // field of the quotes, granted quote 100 alone under the invoicing role,
      // which reads its reference and its amount
      await openQuoteHistory({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: Lucas reads the history of quote 100
      // THEN: each change shows the reference and amount his list returns, with their values
      await expectGrantedRowHistoryFields({ request, signIn })
    }
  )
})

/** Hugo, admitted to no quote, meets the missing-record 404 on a quote history. */
async function expectNoRowReaderHistoryRefused(
  fixtures: { readonly request: APIRequestContext } & Pick<ServerFixtures, 'signIn'>
): Promise<void> {
  const { request, signIn } = fixtures
  // AND (control): the admin reads quote 100's history, both changes of it
  const adminHistory = await request.get('/api/tables/51/records/100/history')
  expect(adminHistory.status()).toBe(200)
  expect(JSON.stringify(await adminHistory.json())).toContain('18450')

  // AND (control): the records API answers Hugo the quotes as a table that does not exist
  await signIn(QUOTE_HUGO)
  expect((await request.get('/api/tables/51/records')).status()).toBe(404)
  const missing = await request.get('/api/tables/51/records/999999/history')
  expect(missing.status()).toBe(404)
  const missingBody = await missing.json()

  // WHEN: Hugo reads quote 100's history, by the table id and by its name
  for (const path of [
    '/api/tables/51/records/100/history',
    '/api/tables/quotes/records/100/history',
  ]) {
    const history = await request.get(path)

    // THEN: 404 with exactly the body of a record that does not exist
    expect(history.status(), path).toBe(404)
    const wire = await history.text()
    expect(JSON.parse(wire), path).toEqual(missingBody)
    expect(wire, path).not.toContain('Camille Durand')
    expect(wire, path).not.toContain('update')
  }
}

/** Lucas, admitted to quote 100 alone, reads its history and no other. */
async function expectGrantedRowReaderHistoryOnly(
  fixtures: { readonly request: APIRequestContext } & Pick<ServerFixtures, 'signIn'>
): Promise<void> {
  const { request, signIn } = fixtures
  await signIn(QUOTE_LUCAS)

  // AND (control): the records API reads him quote 100 and refuses quote 101
  expect((await request.get('/api/tables/51/records/100')).status()).toBe(200)
  expect((await request.get('/api/tables/51/records/101')).status()).toBe(404)
  const missingBody = await (await request.get('/api/tables/51/records/999999/history')).json()

  // WHEN: he reads the history of quote 100, the row his grant opens
  const granted = await request.get('/api/tables/51/records/100/history')

  // THEN: it answers with its two entries, the creation then the repricing
  expect(granted.status()).toBe(200)
  const grantedBody = (await granted.json()) as {
    history: { action: string; recordId?: string }[]
  }
  expect(grantedBody.history.map((entry) => entry.action)).toEqual(['create', 'update'])

  // WHEN: he reads the history of quote 101, which no grant of his names
  const other = await request.get('/api/tables/51/records/101/history')

  // THEN: 404 with exactly the body of a record that does not exist
  expect(other.status()).toBe(404)
  const wire = await other.text()
  expect(JSON.parse(wire)).toEqual(missingBody)
}

/** Lucas reads quote 100's history with the fields his list returns for it. */
async function expectGrantedRowHistoryFields(
  fixtures: { readonly request: APIRequestContext } & Pick<ServerFixtures, 'signIn'>
): Promise<void> {
  const { request, signIn } = fixtures
  await signIn(QUOTE_LUCAS)

  // AND (control): his list returns quote 100 with its reference and its amount
  const listed = await request.get('/api/tables/51/records')
  expect(listed.status()).toBe(200)
  const { records } = (await listed.json()) as {
    records: { id: string | number; fields: Record<string, unknown> }[]
  }
  const quote = records.find((record) => String(record.id) === '100')
  expect(Object.keys(quote?.fields ?? {}).sort()).toEqual(['amount', 'reference'])

  // WHEN: he reads the history of quote 100
  const response = await request.get('/api/tables/51/records/100/history')
  expect(response.status()).toBe(200)
  const { history } = (await response.json()) as {
    history: { action: string; changes: unknown }[]
  }

  // THEN: the creation shows both fields as the quote was created
  expect(history.map((entry) => entry.action)).toEqual(['create', 'update'])
  expect(history[0]?.changes).toEqual({ after: { reference: 'DV-2026-0142', amount: 17_900 } })

  // AND: the repricing shows the amount it replaced and the amount it set
  expect(history[1]?.changes).toEqual({ before: { amount: 17_900 }, after: { amount: 18_450 } })
}

/**
 * API-TABLES-RECORDS-COMMENTS-LIST-014: six comments posted one after the
 * other on a delivery, given one creation millisecond, listed oldest first and
 * newest first three times each.
 */
async function expectTiedCommentsListedInWritingOrder(
  fixtures: Pick<
    ServerFixtures,
    'request' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedUser'
  >
): Promise<void> {
  await fixtures.startServerWithSchema({
    name: 'deliveries',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 41,
        name: 'deliveries',
        fields: [{ id: 1, name: 'reference', type: 'single-line-text', required: true }],
        permissions: { read: 'authenticated', comment: 'authenticated' },
      },
    ],
  })
  await fixtures.createAuthenticatedUser({
    name: 'Malik Diallo',
    email: 'malik@deliveries.example',
  })
  await fixtures.executeQuery(`INSERT INTO deliveries (id, reference) VALUES (1, 'DLV-2207')`)
  const steps = [
    'Loaded at the depot',
    'Left the depot',
    'Stopped for fuel',
    'Arrived at the client',
    'Signed for by reception',
    'Back at the depot',
  ]
  for (const content of steps) {
    const posted = await fixtures.request.post('/api/tables/deliveries/records/1/comments', {
      data: { content },
    })
    expect(posted.status(), await posted.text()).toBe(201)
  }

  // AND: the six share one creation millisecond
  await fixtures.executeQuery(
    `UPDATE system.record_comments SET created_at = (SELECT MIN(created_at) FROM system.record_comments WHERE record_id = '1') WHERE record_id = '1'`
  )
  const stamps = await fixtures.executeQuery(
    `SELECT DISTINCT created_at FROM system.record_comments WHERE record_id = '1'`
  )
  expect(stamps.rows, 'the six comments do not share one millisecond').toHaveLength(1)

  const listed = async (sort: 'asc' | 'desc'): Promise<readonly string[]> => {
    const response = await fixtures.request.get(
      `/api/tables/deliveries/records/1/comments?sort=createdAt:${sort}`
    )
    expect(response.status()).toBe(200)
    return ((await response.json()) as { comments: readonly { content: string }[] }).comments.map(
      (comment) => comment.content
    )
  }

  for (let read = 1; read <= 3; read++) {
    // WHEN: the comments are listed oldest first
    // THEN: in the order they were written
    expect(await listed('asc'), `oldest first, read ${String(read)}`).toEqual(steps)

    // WHEN: the comments are listed newest first
    // THEN: in the reverse order
    expect(await listed('desc'), `newest first, read ${String(read)}`).toEqual([...steps].reverse())
  }
}

/**
 * API-TABLES-RECORDS-COMMENTS-LIST-015: a support desk's ticket with two
 * published replies, one turned down and one awaiting review; its count read by
 * the author, inside a batch, by a moderator, and refused to a viewer.
 */
async function expectPublishedCommentCount(
  fixtures: Pick<
    ServerFixtures,
    | 'request'
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'createAuthenticatedMember'
    | 'createAuthenticatedViewer'
    | 'signIn'
  >
): Promise<void> {
  // GIVEN: a support desk whose ticket comments are reviewed before they are
  // published; Agathe (admin) published two replies and turned one down, and
  // Nina (a member) has one comment awaiting review
  await fixtures.startServerWithSchema({
    name: 'support-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'tickets',
        fields: [{ id: 1, name: 'subject', type: 'single-line-text', required: true }],
        permissions: {
          read: ['admin', 'member'],
          create: ['admin', 'member'],
          comment: ['admin', 'member'],
        },
        comments: { moderation: 'manual' },
      },
    ],
  })
  const desk = { password: 'SupportDesk-2026!' }
  await fixtures.createAuthenticatedViewer({
    ...desk,
    email: 'sam@desk.example',
    name: 'Sam Petit',
  })
  await fixtures.createAuthenticatedAdmin({
    ...desk,
    email: 'agathe@desk.example',
    name: 'Agathe Roy',
  })
  const ticket = await fixtures.request.post('/api/tables/tickets/records', {
    data: { subject: 'Printer on floor 2 jams' },
  })
  expect(ticket.status(), await ticket.text()).toBe(201)
  const post = async (content: string): Promise<string> => {
    const posted = await fixtures.request.post('/api/tables/tickets/records/1/comments', {
      data: { content },
    })
    expect(posted.status(), await posted.text()).toBe(201)
    return String(((await posted.json()) as { comment: { id: string } }).comment.id)
  }
  const moderate = async (id: string, status: 'approved' | 'rejected'): Promise<void> => {
    const moderated = await fixtures.request.patch(`/api/tables/tickets/records/1/comments/${id}`, {
      data: { status },
    })
    expect(moderated.status(), await moderated.text()).toBe(200)
  }
  await moderate(await post('Technician booked for Thursday.'), 'approved')
  await moderate(await post('Toner replaced, please try again.'), 'approved')
  await moderate(await post('Cheap toner at best-deals.example'), 'rejected')
  await fixtures.createAuthenticatedMember({
    ...desk,
    email: 'nina@desk.example',
    name: 'Nina Moreau',
  })
  await post('Still jamming after the toner change.')
  const countPath = '/api/tables/tickets/records/1/comments/count'

  // WHEN: Nina asks for the ticket's comment count
  const ninas = await fixtures.request.get(countPath)

  // THEN: the two published replies, though her own list counts her comment
  // too (positive control: the list total is the reader's, not the count)
  expect(ninas.status(), await ninas.text()).toBe(200)
  expect(await ninas.json()).toEqual({ count: 2 })
  const ninasList = await fixtures.request.get('/api/tables/tickets/records/1/comments?limit=20')
  expect(((await ninasList.json()) as { pagination?: { total: number } }).pagination?.total).toBe(3)

  // AND: the same number inside a batch of reads, beside her list
  const batch = await fixtures.request.post('/api/reads', {
    data: {
      reads: [
        { key: 'ticket-count', path: countPath },
        { key: 'ticket', path: '/api/tables/tickets/records/1' },
      ],
    },
  })
  expect(batch.status(), await batch.text()).toBe(200)
  const { answers } = (await batch.json()) as {
    answers: readonly { key: string; status: number; body: unknown }[]
  }
  expect(answers.find((answer) => answer.key === 'ticket-count')).toEqual(
    expect.objectContaining({ status: 200, body: { count: 2 } })
  )

  // WHEN: Agathe, who moderates and lists every held comment, asks for it
  await fixtures.signIn({ ...desk, email: 'agathe@desk.example' })
  const agathes = await fixtures.request.get(countPath)

  // THEN: the same two
  expect(await agathes.json()).toEqual({ count: 2 })

  // WHEN: Sam, a viewer who may not read the tickets, asks for it
  await fixtures.signIn({ ...desk, email: 'sam@desk.example' })
  const sams = await fixtures.request.get(countPath)

  // THEN: 404, and no number
  expect(sams.status()).toBe(404)
  expect(await sams.text()).not.toContain('"count"')
}
