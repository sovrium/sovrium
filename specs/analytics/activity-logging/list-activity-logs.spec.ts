/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for List Activity Logs
 *
 * Source: specs/api/activity/get.spec.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (21 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 */

test.describe('US-ACTIVITY-ACTIVITY-LOGGING-001: GET /api/activity - List Activity Logs', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-ACTIVITY-LIST-001: should return 200 with paginated activity logs',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with audit logging enabled and multiple activities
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

      // Create activity logs via direct database insertion
      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${user.id}', 'create', 'tasks', 1, '{"title": "Task 1"}', NOW() - INTERVAL '5 minutes'),
          ('${user.id}', 'update', 'tasks', 1, '{"title": {"old": "Task 1", "new": "Updated Task 1"}}', NOW() - INTERVAL '3 minutes'),
          ('${user.id}', 'delete', 'tasks', 1, NULL, NOW() - INTERVAL '1 minute')
      `)

      // WHEN: User requests activity logs
      const response = await page.request.get('/api/activity')

      // THEN: Returns 200 with paginated activity logs
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('activities')
      expect(data).toHaveProperty('pagination')
      expect(data.activities).toHaveLength(3)
      expect(data.pagination.total).toBe(3)
      expect(data.pagination.page).toBe(1)
      expect(data.pagination.pageSize).toBe(50)
    }
  )

  test(
    'API-ACTIVITY-LIST-002: should return 401 when user is not authenticated',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application with auth enabled but user not signed in
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: Unauthenticated user requests activity logs
      const response = await page.request.get('/api/activity')

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
    }
  )

  test(
    'API-ACTIVITY-LIST-003: should return activities filtered by table name',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with activities across multiple tables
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
          {
            id: 2,
            name: 'projects',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      const { user } = await createAuthenticatedUser()

      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${user.id}', 'create', 'tasks', 1, '{"title": "Task 1"}', NOW()),
          ('${user.id}', 'create', 'tasks', 2, '{"title": "Task 2"}', NOW()),
          ('${user.id}', 'create', 'projects', 1, '{"name": "Project 1"}', NOW())
      `)

      // WHEN: User requests activities filtered by table name 'tasks'
      const response = await page.request.get('/api/activity?tableName=tasks')

      // THEN: Returns only activities for 'tasks' table
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.activities).toHaveLength(2)
      expect(data.activities.every((a: any) => a.tableName === 'tasks')).toBe(true)
    }
  )

  test(
    'API-ACTIVITY-LIST-004: should return activities filtered by action type',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with activities of different action types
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

      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${user.id}', 'create', 'tasks', 1, '{"title": "Task 1"}', NOW()),
          ('${user.id}', 'update', 'tasks', 1, '{"title": {"old": "Task 1", "new": "Updated"}}', NOW()),
          ('${user.id}', 'update', 'tasks', 2, '{"title": {"old": "Task 2", "new": "Updated 2"}}', NOW()),
          ('${user.id}', 'delete', 'tasks', 3, NULL, NOW())
      `)

      // WHEN: User requests activities filtered by action type 'update'
      const response = await page.request.get('/api/activity?action=update')

      // THEN: Returns only 'update' activities
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.activities).toHaveLength(2)
      expect(data.activities.every((a: any) => a.action === 'update')).toBe(true)
    }
  )

  test(
    'API-ACTIVITY-LIST-005: should return activities filtered by user ID',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with activities from multiple users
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

      const user1 = await createAuthenticatedUser({ email: 'user1@example.com' })
      const user2 = await createAuthenticatedUser({ email: 'user2@example.com' })

      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${user1.user.id}', 'create', 'tasks', 1, '{"title": "Task 1"}', NOW()),
          ('${user1.user.id}', 'create', 'tasks', 2, '{"title": "Task 2"}', NOW()),
          ('${user2.user.id}', 'create', 'tasks', 3, '{"title": "Task 3"}', NOW())
      `)

      // WHEN: User requests activities filtered by their own ID (user2 is currently authenticated)
      const response = await page.request.get(`/api/activity?userId=${user2.user.id}`)

      // THEN: Returns only their own activities (user2 has 1 activity)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.activities).toHaveLength(1)
      expect(data.activities.every((a: any) => a.userId === user2.user.id)).toBe(true)
    }
  )

  test(
    'API-ACTIVITY-LIST-006: should return activities filtered by date range',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with activities across different time periods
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

      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${user.id}', 'create', 'tasks', 1, '{"title": "Old Task"}', NOW() - INTERVAL '10 days'),
          ('${user.id}', 'create', 'tasks', 2, '{"title": "Recent Task"}', NOW() - INTERVAL '2 days'),
          ('${user.id}', 'create', 'tasks', 3, '{"title": "Today Task"}', NOW())
      `)

      // WHEN: User requests activities from last 3 days
      const startDate = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()
      const response = await page.request.get(`/api/activity?startDate=${startDate}`)

      // THEN: Returns only activities within date range
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.activities).toHaveLength(2)
    }
  )

  test(
    'API-ACTIVITY-LIST-007: should return activities sorted by creation date descending',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with multiple activities at different times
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

      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${user.id}', 'create', 'tasks', 1, '{"title": "First"}', NOW() - INTERVAL '5 minutes'),
          ('${user.id}', 'create', 'tasks', 2, '{"title": "Second"}', NOW() - INTERVAL '3 minutes'),
          ('${user.id}', 'create', 'tasks', 3, '{"title": "Third"}', NOW() - INTERVAL '1 minute')
      `)

      // WHEN: User requests activities (default sorting)
      const response = await page.request.get('/api/activity')

      // THEN: Returns activities sorted by creation date descending (newest first)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.activities).toHaveLength(3)
      expect(new Date(data.activities[0].createdAt).getTime()).toBeGreaterThan(
        new Date(data.activities[1].createdAt).getTime()
      )
      expect(new Date(data.activities[1].createdAt).getTime()).toBeGreaterThan(
        new Date(data.activities[2].createdAt).getTime()
      )
    }
  )

  test(
    'API-ACTIVITY-LIST-008: should support pagination with page and pageSize parameters',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with 25 activity logs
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

      // Create 25 activity logs
      const insertValues = Array.from(
        { length: 25 },
        (_, i) => `('${user.id}', 'create', 'tasks', ${i + 1}, '{"title": "Task ${i + 1}"}', NOW())`
      ).join(',')
      await executeQuery(
        `INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at) VALUES ${insertValues}`
      )

      // WHEN: User requests page 2 with pageSize 10
      const response = await page.request.get('/api/activity?page=2&pageSize=10')

      // THEN: Returns correct page with pagination metadata
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.activities).toHaveLength(10)
      expect(data.pagination.page).toBe(2)
      expect(data.pagination.pageSize).toBe(10)
      expect(data.pagination.total).toBe(25)
      expect(data.pagination.totalPages).toBe(3)
    }
  )

  test(
    'API-ACTIVITY-LIST-009: should return empty array when no activities exist',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Application with no activity logs
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      await createAuthenticatedUser()

      // WHEN: User requests activity logs
      const response = await page.request.get('/api/activity')

      // THEN: Returns empty array with pagination metadata
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.activities).toHaveLength(0)
      expect(data.pagination.total).toBe(0)
      expect(data.pagination.totalPages).toBe(0)
    }
  )

  test(
    'API-ACTIVITY-LIST-010: should return 400 when page parameter is invalid',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Application with authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      await createAuthenticatedUser()

      // WHEN: User requests with invalid page parameter
      const response = await page.request.get('/api/activity?page=-1')

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
    }
  )

  test(
    'API-ACTIVITY-LIST-011: should return 400 when pageSize exceeds maximum',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Application with authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      await createAuthenticatedUser()

      // WHEN: User requests with pageSize > 100
      const response = await page.request.get('/api/activity?pageSize=200')

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
    }
  )

  test(
    'API-ACTIVITY-LIST-012: should include user metadata in activity logs',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with activities and user information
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

      const { user } = await createAuthenticatedUser({ name: 'Alice Johnson' })

      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES ('${user.id}', 'create', 'tasks', 1, '{"title": "Task 1"}', NOW())
      `)

      // WHEN: User requests activity logs
      const response = await page.request.get('/api/activity')

      // THEN: Activity includes user metadata (name, email)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.activities).toHaveLength(1)
      expect(data.activities[0]).toHaveProperty('user')
      expect(data.activities[0].user.name).toBe('Alice Johnson')
      expect(data.activities[0].user.email).toBe(user.email)
    }
  )

  test(
    'API-ACTIVITY-LIST-013: should exclude activities older than 1 year (retention policy)',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with activities older and newer than 1 year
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

      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${user.id}', 'create', 'tasks', 1, '{"title": "Old Activity"}', NOW() - INTERVAL '400 days'),
          ('${user.id}', 'create', 'tasks', 2, '{"title": "Recent Activity"}', NOW() - INTERVAL '30 days'),
          ('${user.id}', 'create', 'tasks', 3, '{"title": "Today Activity"}', NOW())
      `)

      // WHEN: User requests activity logs
      const response = await page.request.get('/api/activity')

      // THEN: Returns only activities within 1 year retention period
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.activities).toHaveLength(2)
      expect(data.activities.every((a: any) => a.recordId !== 1)).toBe(true)
    }
  )

  test(
    'API-ACTIVITY-LIST-014: should return 400 when action filter has invalid value',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Application with authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      await createAuthenticatedUser()

      // WHEN: User requests with invalid action type
      const response = await page.request.get('/api/activity?action=invalid_action')

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
    }
  )

  test(
    'API-ACTIVITY-LIST-015: should return 401 Unauthorized when auth is not configured',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application WITHOUT auth configured
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        // NOTE: No auth field - activity endpoints still require authentication
      })

      // WHEN: Unauthenticated user requests activity logs
      const response = await page.request.get('/api/activity')

      // THEN: Returns 401 Unauthorized (activity APIs always require auth)
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-ACTIVITY-LIST-016: should include null user metadata for system-logged activities',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with auth enabled and system-logged activities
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

      // System-logged activities (e.g., automated background processes) have null user_id
      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          (NULL, 'create', 'tasks', 1, '{"title": "System-created Task"}', NOW() - INTERVAL '5 minutes'),
          ('${user.id}', 'update', 'tasks', 1, '{"title": {"old": "System-created Task", "new": "User-updated Task"}}', NOW())
      `)

      // WHEN: Authenticated user requests activity logs
      const response = await page.request.get('/api/activity')

      // THEN: Returns all activities with null user metadata for system-logged entries
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.activities).toHaveLength(2)
      expect(data.activities[0].user).toBeNull()
      expect(data.activities[1].user).not.toBeNull()
      expect(data.activities[1].user.id).toBe(user.id)
    }
  )

  test(
    'API-ACTIVITY-LIST-017: should allow non-admin user to filter by their own userId',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Regular user with their own activities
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

      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${user.id}', 'create', 'tasks', 1, '{"title": "My Task"}', NOW()),
          ('${user.id}', 'update', 'tasks', 1, '{"title": {"old": "My Task", "new": "Updated Task"}}', NOW())
      `)

      // WHEN: User filters activities by their own userId
      const response = await page.request.get(`/api/activity?userId=${user.id}`)

      // THEN: Returns their activities successfully
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.activities).toHaveLength(2)
      expect(data.activities.every((a: any) => a.userId === user.id)).toBe(true)
    }
  )

  test(
    'API-ACTIVITY-LIST-018: should return 404 when non-admin filters by another users userId',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Two regular users with separate activities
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

      const user1 = await createAuthenticatedUser({ email: 'user1@example.com' })
      const user2 = await createAuthenticatedUser({ email: 'user2@example.com' })

      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${user1.user.id}', 'create', 'tasks', 1, '{"title": "User1 Task"}', NOW()),
          ('${user2.user.id}', 'create', 'tasks', 2, '{"title": "User2 Task"}', NOW())
      `)

      // WHEN: User2 (currently authenticated) tries to filter by user1's userId
      const response = await page.request.get(`/api/activity?userId=${user1.user.id}`)

      // THEN: Returns 404 Not Found (S1 anti-enumeration — hide cross-user activity records from non-admin)
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
    }
  )

  test(
    'API-ACTIVITY-LIST-019: should allow admin to filter by any userId',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
    }) => {
      // GIVEN: Admin user and regular user with activities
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

      const regularUser = await createAuthenticatedUser({ email: 'regular@example.com' })
      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${regularUser.user.id}', 'create', 'tasks', 1, '{"title": "Regular User Task"}', NOW()),
          ('${regularUser.user.id}', 'update', 'tasks', 1, '{"title": {"old": "Regular User Task", "new": "Updated"}}', NOW())
      `)

      // Sign in as admin
      await createAuthenticatedAdmin({ email: 'admin@example.com' })

      // WHEN: Admin filters activities by regular user's userId
      const response = await page.request.get(`/api/activity?userId=${regularUser.user.id}`)

      // THEN: Returns regular user's activities successfully
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.activities).toHaveLength(2)
      expect(data.activities.every((a: any) => a.userId === regularUser.user.id)).toBe(true)
    }
  )

  test(
    'APP-ACTIVITY-LOGGING-LIST-SQLITE-001: should list paginated activity logs under SQLite engine',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application booted on SQLite with email/password auth + a
      // `tasks` table. The activity-logs API queries `system_activity_logs`
      // (sqlite naming) rather than the Postgres `system.activity_logs`
      // schema-prefixed table — same shape, different SQL dialect.
      await startServerWithSchema(
        {
          name: 'sqlite-activity-list',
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
        },
        { databaseEngine: 'sqlite' }
      )

      const { user } = await createAuthenticatedUser({ email: 'sqlite-user@example.com' })

      // Seed three activity rows across distinct created_at buckets. SQLite
      // stores created_at as `integer(mode: 'timestamp_ms')`, so insert raw
      // epoch-ms via strftime.
      await executeQuery(
        `INSERT INTO system_activity_logs
           (id, user_id, action, table_name, record_id, changes, created_at)
         VALUES
           (lower(hex(randomblob(16))), ?, 'create', 'tasks', '1',
            json('{"after":{"title":"Onboard Alice"}}'),
            CAST(strftime('%s','now','-30 minutes') AS INTEGER) * 1000),
           (lower(hex(randomblob(16))), ?, 'update', 'tasks', '1',
            json('{"before":{"title":"Onboard Alice"},"after":{"title":"Onboard Alice Cooper"}}'),
            CAST(strftime('%s','now','-15 minutes') AS INTEGER) * 1000),
           (lower(hex(randomblob(16))), ?, 'delete', 'tasks', '1',
            json('{"before":{"title":"Onboard Alice Cooper"}}'),
            CAST(strftime('%s','now','-1 minutes') AS INTEGER) * 1000)`,
        [user.id, user.id, user.id]
      )

      // WHEN: User requests activity logs
      const response = await page.request.get('/api/activity?pageSize=10')

      // THEN: Returns 200 with the three seeded activities sorted DESC by
      // created_at — the SQLite query path produces the same paginated shape
      // as Postgres.
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.activities).toHaveLength(3)
      expect(data.activities[0].action).toBe('delete')
      expect(data.activities[1].action).toBe('update')
      expect(data.activities[2].action).toBe('create')
      expect(data.pagination.total).toBe(3)
      expect(data.pagination.page).toBe(1)
      expect(data.pagination.pageSize).toBe(10)
      expect(data.pagination.totalPages).toBe(1)
    }
  )

  test(
    'APP-ACTIVITY-LOGGING-LIST-RETENTION-001: should exclude activities older than 1 year (retention policy)',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with the 1-year retention policy active on the
      // activity-logs list endpoint. The policy has its own criterion id
      // (`-RETENTION-001`) beside API-ACTIVITY-LIST-013, which carries the same
      // behavior.
      await startServerWithSchema({
        name: 'test-app-retention',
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

      const { user } = await createAuthenticatedUser({ email: 'retention-user@example.com' })

      // Seed 4 rows: two outside retention (400d + 366d ago, both excluded)
      // and two inside retention (30d ago + now, both included).
      await executeQuery(
        `INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
         VALUES
           ($1, 'create', 'tasks', '1',
            '{"after":{"title":"Created 400 days ago"}}'::jsonb,
            NOW() - INTERVAL '400 days'),
           ($1, 'create', 'tasks', '2',
            '{"after":{"title":"Created 366 days ago (just over 1 year)"}}'::jsonb,
            NOW() - INTERVAL '366 days'),
           ($1, 'create', 'tasks', '3',
            '{"after":{"title":"Created 30 days ago"}}'::jsonb,
            NOW() - INTERVAL '30 days'),
           ($1, 'create', 'tasks', '4',
            '{"after":{"title":"Created today"}}'::jsonb,
            NOW())`,
        [user.id]
      )

      // WHEN: User requests activity logs
      const response = await page.request.get('/api/activity?pageSize=100')

      // THEN: Only the 2 in-retention activities are returned. The 400d and
      // 366d rows are excluded by the retention WHERE-clause regardless of
      // pagination — pagination.total reflects post-filter count, not the
      // raw row count.
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.activities).toHaveLength(2)
      const recordIds = data.activities.map((a: any) => String(a.recordId)).sort()
      expect(recordIds).toEqual(['3', '4'])
      expect(data.pagination.total).toBe(2)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly ONE test)
  // ============================================================================

  test(
    'API-ACTIVITY-LIST-REGRESSION: user can retrieve and filter activity logs',
    { tag: ['@regression', '@domain:activity'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      executeQuery,
      page,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      ai,
      createAuthenticatedEngineer,
    }) => {
      test.setTimeout(60_000)

      // Setup: Start server with activity logging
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
          // The later steps each log under their own table, so the growing log
          // never makes an exact count drift. The feed shows a reader only the
          // tables the records API would let her read (API-ACTIVITY-LIST-020),
          // so each of those tables is declared here like any other.
          ...['actor_probe', 'paging_probe', 'retention_probe', 'multi_actor'].map(
            (name, index) => ({
              id: index + 2,
              name,
              fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
            })
          ),
        ],
      })

      // --- Step 002: 401 Unauthorized (BEFORE authentication) ---
      await test.step('API-ACTIVITY-LIST-002: Return 401 when not authenticated', async () => {
        const response = await request.get('/api/activity')
        expect(response.status()).toBe(401)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
      })

      // --- Authenticate as member ---
      const { user } = await createAuthenticatedUser()

      // --- Step 009: Empty array when no activities exist ---
      await test.step('API-ACTIVITY-LIST-009: Return empty array when no activities exist', async () => {
        const response = await request.get('/api/activity')
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.activities).toHaveLength(0)
        expect(data.pagination.total).toBe(0)
        expect(data.pagination.totalPages).toBe(0)
      })

      // Setup: Insert activity data with varied timestamps
      await executeQuery(`
        INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
        VALUES
          ('${user.id}', 'create', 'tasks', 1, '{"title": "Task 1"}', NOW() - INTERVAL '10 minutes'),
          ('${user.id}', 'update', 'tasks', 1, '{"status": {"old": "pending", "new": "active"}}', NOW() - INTERVAL '5 minutes'),
          ('${user.id}', 'create', 'tasks', 2, '{"title": "Task 2"}', NOW() - INTERVAL '3 minutes'),
          ('${user.id}', 'delete', 'tasks', 2, NULL, NOW() - INTERVAL '1 minute')
      `)

      // --- Step 001: Paginated activity logs ---
      await test.step('API-ACTIVITY-LIST-001: Return 200 with paginated activity logs', async () => {
        const response = await request.get('/api/activity')
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('activities')
        expect(data).toHaveProperty('pagination')
        expect(data.activities).toHaveLength(4)
        expect(data.pagination.total).toBe(4)
      })

      // --- Step 007: Sort by creation date descending ---
      await test.step('API-ACTIVITY-LIST-007: Return activities sorted by date descending', async () => {
        const response = await request.get('/api/activity')
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.activities).toHaveLength(4)
        expect(new Date(data.activities[0].createdAt).getTime()).toBeGreaterThan(
          new Date(data.activities[1].createdAt).getTime()
        )
      })

      // --- Step 004: Filter by action type ---
      await test.step('API-ACTIVITY-LIST-004: Return activities filtered by action type', async () => {
        const response = await request.get('/api/activity?action=create')
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.activities).toHaveLength(2)
        expect(data.activities.every((a: any) => a.action === 'create')).toBe(true)
      })

      // --- Step 003: Filter by table name ---
      await test.step('API-ACTIVITY-LIST-003: Return activities filtered by table name', async () => {
        const response = await request.get('/api/activity?tableName=tasks')
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.activities).toHaveLength(4)
        expect(data.activities.every((a: any) => a.tableName === 'tasks')).toBe(true)
      })

      // --- Step 006: Filter by date range ---
      await test.step('API-ACTIVITY-LIST-006: Return activities filtered by date range', async () => {
        // 6 minutes ago: should capture update(-5m), create(-3m), delete(-1m) but not create(-10m)
        const startDate = new Date(Date.now() - 6 * 60 * 1000).toISOString()
        const response = await request.get(`/api/activity?startDate=${startDate}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.activities).toHaveLength(3)
      })

      // --- Step 017: Filter by own userId ---
      await test.step('API-ACTIVITY-LIST-017: Allow non-admin to filter by own userId', async () => {
        const response = await request.get(`/api/activity?userId=${user.id}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.activities).toHaveLength(4)
        expect(data.activities.every((a: any) => a.userId === user.id)).toBe(true)
      })

      // --- Step 012: User metadata in activity logs ---
      await test.step('API-ACTIVITY-LIST-012: Include user metadata in activity logs', async () => {
        const response = await request.get('/api/activity')
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.activities[0]).toHaveProperty('user')
        expect(data.activities[0].user).toHaveProperty('id', user.id)
      })

      // --- Step 010: Invalid page parameter ---
      await test.step('API-ACTIVITY-LIST-010: Return 400 for invalid page parameter', async () => {
        const response = await request.get('/api/activity?page=-1')
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
      })

      // --- Step 011: PageSize exceeds maximum ---
      await test.step('API-ACTIVITY-LIST-011: Return 400 when pageSize exceeds maximum', async () => {
        const response = await request.get('/api/activity?pageSize=200')
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
      })

      // --- Step 014: Invalid action filter ---
      await test.step('API-ACTIVITY-LIST-014: Return 400 for invalid action filter', async () => {
        const response = await request.get('/api/activity?action=invalid_action')
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
      })

      // The steps below share this one server. Each seeds its rows under its
      // OWN `table_name` and reads them back through the `tableName` filter, so
      // the accumulating log does not make any exact-length assertion drift.

      await test.step('API-ACTIVITY-LIST-016: a system-logged activity carries a null user while a user-logged one does not', async () => {
        await executeQuery(
          `INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
             VALUES
               ('${user.id}', 'create', 'actor_probe', 1, '{"title": "By a user"}', NOW() - INTERVAL '2 minutes'),
               (NULL,         'delete', 'actor_probe', 2, NULL,                     NOW() - INTERVAL '1 minute')`
        )

        const response = await request.get('/api/activity?tableName=actor_probe')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.activities).toHaveLength(2)
        // Newest first: the NULL-actor row leads, and the user-actor row that
        // follows is the positive control proving `user` is populated at all.
        expect(data.activities[0].user).toBeNull()
        expect(data.activities[1].user).not.toBeNull()
      })

      await test.step('API-ACTIVITY-LIST-008: page and pageSize walk a 25-row window', async () => {
        const rows = Array.from(
          { length: 25 },
          (_, i) =>
            `('${user.id}', 'create', 'paging_probe', ${i + 1}, '{"title": "Row ${i + 1}"}', NOW() - INTERVAL '${i + 1} minutes')`
        ).join(',\n               ')
        await executeQuery(
          `INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
             VALUES
               ${rows}`
        )

        const response = await request.get(
          '/api/activity?tableName=paging_probe&page=2&pageSize=10'
        )
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.activities).toHaveLength(10)
        expect(data.pagination.page).toBe(2)
        expect(data.pagination.pageSize).toBe(10)
        expect(data.pagination.total).toBe(25)
        expect(data.pagination.totalPages).toBe(3)
        // Page 2 must be a DIFFERENT window from page 1, not the same slice.
        const firstPage = await request.get('/api/activity?tableName=paging_probe&pageSize=10')
        const firstIds = new Set(
          (await firstPage.json()).activities.map((a: { id: string }) => a.id)
        )
        const secondIds = data.activities.map((a: { id: string }) => a.id)
        expect(secondIds.some((id: string) => firstIds.has(id))).toBe(false)
      })

      await test.step('API-ACTIVITY-LIST-013 + APP-ACTIVITY-LOGGING-LIST-RETENTION-001: rows older than a year are excluded', async () => {
        await executeQuery(
          `INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
             VALUES
               ('${user.id}', 'create', 'retention_probe', 1, '{"title": "400 days ago"}', NOW() - INTERVAL '400 days'),
               ('${user.id}', 'create', 'retention_probe', 2, '{"title": "366 days ago"}', NOW() - INTERVAL '366 days'),
               ('${user.id}', 'create', 'retention_probe', 3, '{"title": "30 days ago"}',  NOW() - INTERVAL '30 days'),
               ('${user.id}', 'create', 'retention_probe', 4, '{"title": "today"}',        NOW())`
        )

        const response = await request.get('/api/activity?tableName=retention_probe&pageSize=100')
        expect(response.status()).toBe(200)
        const data = await response.json()
        // The two in-window rows come back; the two beyond a year do not.
        // Asserting the surviving ids (not just the count) is what makes this
        // a retention check rather than a pagination coincidence.
        expect(
          data.activities.map((a: { recordId: unknown }) => String(a.recordId)).sort()
        ).toEqual(['3', '4'])
      })

      // From here on the session changes hands, so these steps run last.
      await test.step('API-ACTIVITY-LIST-005: a member filtering by their own userId sees only their rows', async () => {
        const second = await createAuthenticatedUser({ email: 'second-actor@example.com' })
        await executeQuery(
          `INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
             VALUES ('${second.user.id}', 'create', 'multi_actor', 1, '{"title": "Second actor"}', NOW())`
        )
        // The first actor also has rows on this table, so the filter has
        // something to exclude rather than an empty set to trivially match.
        await executeQuery(
          `INSERT INTO system.activity_logs (user_id, action, table_name, record_id, changes, created_at)
             VALUES ('${user.id}', 'create', 'multi_actor', 2, '{"title": "First actor"}', NOW())`
        )

        const response = await request.get(
          `/api/activity?tableName=multi_actor&userId=${second.user.id}`
        )
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.activities).toHaveLength(1)
        expect(data.activities.every((a: { userId: string }) => a.userId === second.user.id)).toBe(
          true
        )
      })

      await test.step('API-ACTIVITY-LIST-019: an admin may filter by any userId', async () => {
        await createAuthenticatedAdmin({ email: 'activity-admin@example.com' })
        const response = await request.get(`/api/activity?tableName=multi_actor&userId=${user.id}`)
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.activities).toHaveLength(1)
        expect(data.activities[0].userId).toBe(user.id)
      })

      await test.step('API-ACTIVITY-LIST-018: a non-admin filtering by another userId gets 404, not 403', async () => {
        // A fresh member session — the admin above could read any userId, so
        // this is the same request answered differently by role, which is the
        // whole point of the anti-enumeration 404.
        await createAuthenticatedUser({ email: 'third-actor@example.com' })
        const response = await request.get(`/api/activity?userId=${user.id}`)
        expect(response.status()).toBe(404)
      })

      await test.step('API-ACTIVITY-LIST-015: the endpoint answers 401 when auth is not configured', async () => {
        // Own boot without an `auth` block.
        await startServerWithSchema({ name: 'activity-no-auth-regression' })
        const response = await request.get('/api/activity')
        expect(response.status()).toBe(401)
      })

      await test.step('APP-ACTIVITY-LOGGING-LIST-SQLITE-001: the activity list reads back under SQLite', async () => {
        // Own boot for the SQLite lane — a flat `system_activity_logs` table
        // with epoch-ms timestamps, versus Postgres `system.activity_logs`.
        await startServerWithSchema(
          {
            name: 'sqlite-activity-list-regression',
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
          },
          { databaseEngine: 'sqlite' }
        )
        const sqliteActor = await createAuthenticatedUser({
          email: 'sqlite-activity@example.com',
        })

        await executeQuery(
          `INSERT INTO system_activity_logs
               (id, user_id, action, table_name, record_id, changes, created_at)
             VALUES
               (lower(hex(randomblob(16))), ?, 'create', 'tasks', '1',
                json('{"after":{"title":"Onboard Alice"}}'),
                CAST(strftime('%s','now','-30 minutes') AS INTEGER) * 1000),
               (lower(hex(randomblob(16))), ?, 'update', 'tasks', '1',
                json('{"before":{"title":"Onboard Alice"},"after":{"title":"Onboard Alice Cooper"}}'),
                CAST(strftime('%s','now','-15 minutes') AS INTEGER) * 1000),
               (lower(hex(randomblob(16))), ?, 'delete', 'tasks', '1',
                json('{"before":{"title":"Onboard Alice Cooper"}}'),
                CAST(strftime('%s','now','-1 minutes') AS INTEGER) * 1000)`,
          [sqliteActor.user.id, sqliteActor.user.id, sqliteActor.user.id]
        )

        const response = await request.get('/api/activity?pageSize=10')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.activities).toHaveLength(3)
        // Newest first — the SQLite epoch-ms sort must order identically to
        // the Postgres timestamp sort, and the pagination envelope must be
        // computed from a real COUNT rather than the returned slice.
        expect(data.activities[0].action).toBe('delete')
        expect(data.activities[1].action).toBe('update')
        expect(data.activities[2].action).toBe('create')
        expect(data.pagination.total).toBe(3)
        expect(data.pagination.totalPages).toBe(1)
      })

      // ── Story: API-ACTIVITY-LIST-REGRESSION-2 ──
      {
        await test.step('API-ACTIVITY-LIST-REGRESSION-2: the activity list is narrowed to what the records API shows the reader', async () => {
          await startServerWithSchema(backOfficeApp, { freshDatabase: true })
          const { user: admin } = await createAuthenticatedAdmin({
            name: 'Inès Ferrand',
            email: 'ines@studio.example',
          })
          await seedBackOfficeActivity(executeQuery, admin)
        })

        await test.step('API-ACTIVITY-LIST-020: a member sees only readable tables and rows, without another actor email', async () => {
          await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })
          const response = await page.request.get('/api/activity')
          expect(response.status()).toBe(200)
          const body = await response.json()
          const seen = body.activities.map((a: any) => `${a.tableName}/${a.recordId}`).sort()
          expect(seen).toEqual(['articles/1', 'projects/1'])
          expect(body.pagination.total).toBe(2)
          expect(JSON.stringify(body)).not.toContain('ines@studio.example')
        })
      }

      // ── Story: API-ACTIVITY-LIST-REGRESSION-3 ──
      {
        const { theoRun, admin } =
          await test.step('API-ACTIVITY-LIST-REGRESSION-3: viewers, agent approval decisions and agent actions follow the same audience rule', async () => {
            await startServerWithSchema(
              {
                ...backOfficeApp,
                name: 'studio-back-office-with-refunds',
                tables: [...backOfficeApp.tables, { ...approvalDeskApp.tables[0], id: 4 }],
                agents: [...approvalDeskApp.agents, ...backOfficeWithAgentApp.agents],
              },
              { freshDatabase: true }
            )
            // Théo, a member, starts a refund run
            await createAuthenticatedMember({
              name: 'Théo Lemaire',
              email: 'theo@studio.example',
              password: STUDIO_PASSWORD,
            })
            const theoRun = await startRefundRun(page, ai, 'Atelier Brun')
            // Inès, an admin, seeds the back office, has the records agent act on it,
            // starts a run of her own, and decides both
            const { user: admin } = await createAuthenticatedAdmin({
              name: 'Inès Ferrand',
              email: 'ines@studio.example',
            })
            await seedBackOfficeActivity(executeQuery, admin)
            await ai.seedResponse('update', 'Updating the record.')
            await runRecordsAgent(page, {
              action: 'record.create',
              table: 'salaries',
              fields: { employee: 'Lucie Martin', amount: 92_500 },
            })
            await runRecordsAgent(page, {
              action: 'record.create',
              table: 'projects',
              fields: { name: 'Harbour museum', budget: 480_000 },
            })
            await runRecordsAgent(page, {
              action: 'record.update',
              table: 'articles',
              recordId: 1,
              fields: { headline: 'Opening night, revisited' },
            })
            await runRecordsAgent(page, {
              action: 'record.update',
              table: 'articles',
              recordId: 2,
              fields: { headline: 'Layoffs memo, final' },
            })
            const inesRun = await startRefundRun(page, ai, 'Maison Pivert')
            await decideRefund(page, theoRun, 'approve')
            await decideRefund(page, inesRun, 'reject')
            return { theoRun, admin }
          })

        await test.step('API-ACTIVITY-LIST-023: an admin reads the decision with the approver who made it', async () => {
          const body = await (await page.request.get('/api/activity')).json()
          expect(decisionsIn(body)).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                action: 'approval.approved',
                approvalId: theoRun,
                actor: expect.objectContaining({ id: admin.id }),
              }),
            ])
          )
        })

        await test.step('API-ACTIVITY-LIST-022: the member who started a run sees its decision, the approver named without her email', async () => {
          await signIn({ email: 'theo@studio.example', password: STUDIO_PASSWORD })
          const response = await page.request.get('/api/activity')
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(decisionsIn(body)).toEqual([
            expect.objectContaining({
              approvalId: theoRun,
              actor: expect.objectContaining({ id: admin.id, name: 'Inès Ferrand' }),
            }),
          ])
          expect(JSON.stringify(body)).not.toContain('ines@studio.example')
        })

        await test.step('API-ACTIVITY-LIST-025: a member who neither started nor decided a run sees none of its decisions', async () => {
          await createAuthenticatedMember({ name: 'Nadia Benali', email: 'nadia@studio.example' })
          const response = await page.request.get('/api/activity')
          expect(response.status()).toBe(200)
          expect(decisionsIn(await response.json())).toEqual([])
        })

        await test.step('API-ACTIVITY-LIST-026: an agent action follows the records gate of its table and row', async () => {
          const body = await (await page.request.get('/api/activity')).json()
          const backOffice = new Set(['salaries', 'projects', 'articles'])
          const actions = agentActionsIn(body).filter((e: any) => backOffice.has(e.targetTable))
          expect(actions.map((e: any) => e.targetTable).sort()).toEqual(['articles', 'projects'])
          expect(JSON.stringify(actions)).not.toContain('480000')
        })

        await test.step('API-ACTIVITY-LIST-021: a viewer lists exactly the entries she may read', async () => {
          await createAuthenticatedViewer({ name: 'Rania Haddad', email: 'rania@studio.example' })
          const response = await page.request.get('/api/activity')
          expect(response.status()).toBe(200)
          const body = await response.json()
          const backOffice = new Set(['salaries', 'projects', 'articles'])
          const seen = body.activities
            .filter((a: any) => backOffice.has(a.tableName))
            .map((a: any) => `${a.tableName}/${a.recordId}`)
            .sort()
          expect(seen).toEqual(['articles/1', 'projects/1'])
          const projectEntry = body.activities.find((a: any) => a.tableName === 'projects')
          const detail = await page.request.get(`/api/activity/${projectEntry.id}`)
          expect((await detail.json()).changes.after).toEqual({ name: 'Harbour museum' })
        })
      }

      // ── Story: API-ACTIVITY-LIST-REGRESSION-4 ──
      {
        const { theoRun, maya } =
          await test.step('API-ACTIVITY-LIST-REGRESSION-4: who decided an agent run keeps sight of it, an admin reads every decision, and no other email reaches a non-admin', async () => {
            await startServerWithSchema(approvalDeskApp, { freshDatabase: true })
            // Théo, a member, starts a refund run
            await createAuthenticatedMember({
              name: 'Théo Lemaire',
              email: 'theo@studio.example',
              password: STUDIO_PASSWORD,
            })
            const theoRun = await startRefundRun(page, ai, 'Atelier Brun')
            // Maya, another member, approves it
            const { user: maya } = await createAuthenticatedMember({
              name: 'Maya Okafor',
              email: 'maya@studio.example',
            })
            await decideRefund(page, theoRun, 'approve')
            return { theoRun, maya }
          })

        await test.step('API-ACTIVITY-LIST-024: a member who decides a request sees her own decision', async () => {
          const response = await page.request.get('/api/activity')
          expect(response.status()).toBe(200)
          expect(decisionsIn(await response.json())).toEqual([
            expect.objectContaining({
              action: 'approval.approved',
              approvalId: theoRun,
              actor: expect.objectContaining({ id: maya.id }),
            }),
          ])
        })

        // Maya starts a run of her own; Inès, an admin, rejects it
        const mayaRun = await startRefundRun(page, ai, 'Maison Pivert')
        const { user: ines } = await createAuthenticatedAdmin({
          name: 'Inès Ferrand',
          email: 'ines@studio.example',
        })
        await decideRefund(page, mayaRun, 'reject')

        await test.step('API-ACTIVITY-LIST-027: an admin reads every decision with the email of whoever decided', async () => {
          const body = await (await page.request.get('/api/activity')).json()
          const decisions = decisionsIn(body)
          expect(decisions).toHaveLength(2)
          expect(decisions).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                approvalId: theoRun,
                actor: expect.objectContaining({ id: maya.id, email: 'maya@studio.example' }),
              }),
              expect.objectContaining({
                approvalId: mayaRun,
                actor: expect.objectContaining({ id: ines.id, email: 'ines@studio.example' }),
              }),
            ])
          )
          // the two requests, and the refund Théo's approved run created
          expect(agentActionsIn(body)).toHaveLength(3)
          expect(agentActionsIn(body).filter((e: any) => e.recordId !== undefined)).toHaveLength(1)
        })

        await test.step('API-ACTIVITY-LIST-028: a non-admin never reads another actor email among the entries', async () => {
          await signIn({ email: 'theo@studio.example', password: STUDIO_PASSWORD })
          const response = await page.request.get('/api/activity')
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(decisionsIn(body).map((e: any) => e.approvalId)).toContain(theoRun)
          expect(JSON.stringify(body.entries)).not.toContain('maya@studio.example')
          expect(JSON.stringify(body.entries)).not.toContain('ines@studio.example')
        })
      }

      // ── Story: API-ACTIVITY-LIST-REGRESSION-5 ──
      {
        const { pinnedId } =
          await test.step('API-ACTIVITY-LIST-REGRESSION-5: on SQLite, a member lists the activity of the pinned notices she reads', async () => {
            await startServerWithSchema(pinnedNoticesApp, {
              freshDatabase: true,
              databaseEngine: 'sqlite',
            })
            await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
            const created = await page.request.post('/api/tables/notices/records', {
              data: { fields: { title: 'Office closed on Friday', pinned: true } },
            })
            const pinnedId = String((await created.json()).id)
            await page.request.post('/api/tables/notices/records', {
              data: { fields: { title: 'Parking lot repainting', pinned: false } },
            })
            await ai.seedResponse('update', 'Updating the notice.')
            await page.request.post('/api/agents/notice-bot/execute', {
              data: {
                action: 'record.update',
                table: 'notices',
                recordId: Number(pinnedId),
                fields: { title: 'Office closed on Friday afternoon' },
              },
            })
            return { pinnedId }
          })

        await test.step('API-ACTIVITY-LIST-029: on SQLite, a member lists the activity of a row a boolean row-level rule admits, as the records API lists the row', async () => {
          await createAuthenticatedMember({ name: 'Théo Lemaire', email: 'theo@studio.example' })
          expect((await page.request.get(`/api/tables/notices/records/${pinnedId}`)).status()).toBe(
            200
          )
          const body = await (await page.request.get('/api/activity')).json()
          expect(body.activities.map((a: any) => a.recordId)).toContain(pinnedId)
          expect(agentActionsIn(body).map((e: any) => e.targetTable)).toEqual(['notices'])
          expect(JSON.stringify(body)).not.toContain('Parking lot repainting')
        })
      }

      // ── Story: API-ACTIVITY-LIST-REGRESSION-6 ──
      {
        const { ines } =
          await test.step("API-ACTIVITY-LIST-REGRESSION-6: the app's top role reads the activity list as an admin does", async () => {
            await startServerWithSchema(topRoleArchiveApp, { freshDatabase: true })
            const ines = await createAuthenticatedAdmin({
              name: 'Inès Ferrand',
              email: 'ines@archive.example',
            })
            await page.request.post('/api/tables/dossiers/records', {
              data: { fields: { title: 'Harbor lease' } },
            })
            return { ines }
          })

        await test.step("API-ACTIVITY-LIST-030: the app's top role reads every actor's email and filters by any account", async () => {
          await createAuthenticatedEngineer({
            name: 'Nadia Belkacem',
            email: 'nadia@archive.example',
          })
          const body = await (await page.request.get('/api/activity')).json()
          const entry = body.activities.find((a: any) => a.userId === ines.user.id)
          expect(entry.user.email).toBe('ines@archive.example')
          const filtered = await page.request.get(`/api/activity?userId=${ines.user.id}`)
          expect(filtered.status()).toBe(200)
        })
      }

      // ── Story: API-ACTIVITY-LIST-REGRESSION-7 ──
      {
        await test.step('API-ACTIVITY-LIST-REGRESSION-7: the activity list admits exactly the rows the records list admits its reader', async () => {
          await openQuoteActivity({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
          })
        })

        await test.step('API-ACTIVITY-LIST-031: a reader the records list admits to no row of a table lists and counts none of its entries, and filtering on it answers as filtering on a table that does not exist', async () => {
          await expectNoRowReaderActivityHidden({ page, signIn })
        })

        await test.step('API-ACTIVITY-LIST-032: a reader the records list admits only to the rows a grant opens lists and counts the entries of exactly those rows', async () => {
          await expectGrantedRowReaderActivityOnly({ page, signIn })
        })

        await test.step('API-ACTIVITY-LIST-033: a reader the records list admits to a row through a grant reads, in each activity entry of that row she opens, exactly the fields her list returns for it', async () => {
          await expectGrantedRowActivityFields({ page, signIn })
        })

        await test.step('API-ACTIVITY-LIST-034: a reader a row-level rule holds lists none of the entries of a table keyed on several columns, whose entries name no single record, while a reader no rule holds lists them all', async () => {
          await expectCompositeKeyRuledActivityWithheld({ page, signIn })
        })
      }
    }
  )
})

/**
 * A studio's back office: a payroll register only an admin reads, a project
 * list every signed-in user reads but whose `budget` only an admin reads, and
 * a newsroom whose drafts stay hidden from everyone but an admin.
 */
const backOfficeApp = {
  name: 'studio-back-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'salaries',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'integer' as const },
      ],
      permissions: { read: ['admin'] },
    },
    {
      id: 2,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'budget', type: 'integer' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'budget', read: ['admin'] }],
      },
    },
    {
      id: 3,
      name: 'articles',
      fields: [
        { id: 1, name: 'headline', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'Published' } },
      },
    },
  ],
} as const

/**
 * The admin creates one row in each table and the log records it. Returns the
 * admin's id and email so a test can look for them in what another reader gets.
 */
const seedBackOfficeActivity = async (
  executeQuery: (sql: string) => Promise<any>,
  admin: { readonly id: string }
) => {
  await executeQuery(
    `INSERT INTO salaries (id, employee, amount) VALUES (1, 'Lucie Martin', 92500)`
  )
  await executeQuery(`INSERT INTO projects (id, name, budget) VALUES (1, 'Harbour museum', 480000)`)
  await executeQuery(
    `INSERT INTO articles (id, headline, status) VALUES (1, 'Opening night', 'Published'), (2, 'Layoffs memo', 'Draft')`
  )
  await executeQuery(`
    INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at)
    VALUES
      (gen_random_uuid()::text, '1', '${admin.id}', 'create', 'salaries', '1', '{"after": {"employee": "Lucie Martin", "amount": 92500}}', NOW() - INTERVAL '4 minutes'),
      (gen_random_uuid()::text, '2', '${admin.id}', 'create', 'projects', '1', '{"after": {"name": "Harbour museum", "budget": 480000}}', NOW() - INTERVAL '3 minutes'),
      (gen_random_uuid()::text, '3', '${admin.id}', 'create', 'articles', '1', '{"after": {"headline": "Opening night", "status": "Published"}}', NOW() - INTERVAL '2 minutes'),
      (gen_random_uuid()::text, '3', '${admin.id}', 'create', 'articles', '2', '{"after": {"headline": "Layoffs memo", "status": "Draft"}}', NOW() - INTERVAL '1 minutes')
  `)
}

/**
 * A finance desk whose expense agent may file refunds only once a person
 * approves each one.
 */
const approvalDeskApp = {
  name: 'finance-approval-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'refunds',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'integer' as const },
      ],
    },
  ],
  agents: [
    {
      name: 'expense-bot',
      role: 'member',
      systemPrompt: 'You file customer refunds.',
      tools: { tables: ['refunds'], actions: ['record.create' as const] },
      approval: { mode: 'all' as const, timeout: 3600 },
    },
  ],
} as const

/** The password every account below signs up with, so a test can sign back in as it. */
const STUDIO_PASSWORD = 'TestPassword123!'

type AiSeeder = { readonly seedResponse: (pattern: string, response: string) => Promise<void> }

/**
 * As the signed-in caller, ask the expense agent for a refund — the caller
 * STARTS the run. Returns the id of the approval request it opens.
 */
const startRefundRun = async (page: any, ai: AiSeeder, customer: string): Promise<string> => {
  await ai.seedResponse('create', 'Filing the refund.')
  const execute = await page.request.post('/api/agents/expense-bot/execute', {
    data: { action: 'record.create', table: 'refunds', fields: { customer, amount: 240 } },
  })
  expect(execute.status()).toBe(202)
  return (await execute.json()).approvalId as string
}

/** As the signed-in caller, decide on an expense-agent approval request. */
const decideRefund = async (
  page: any,
  approvalId: string,
  decision: 'approve' | 'reject'
): Promise<void> => {
  const response = await page.request.post(
    `/api/agents/expense-bot/approvals/${approvalId}/${decision}`
  )
  expect(response.status()).toBe(200)
}

/**
 * As the signed-in caller, ask the expense agent for a refund and approve the
 * request it opens. Returns the approval request's id.
 */
const approveOneRefund = async (page: any, ai: AiSeeder): Promise<string> => {
  const approvalId = await startRefundRun(page, ai, 'Atelier Brun')
  await decideRefund(page, approvalId, 'approve')
  return approvalId
}

/** The agent approval decisions among a list response's `entries`. */
const decisionsIn = (body: any) =>
  (body.entries ?? []).filter((e: any) => String(e.action).startsWith('approval.'))

/** The agent-action entries (an action an agent ran) among a list response's `entries`. */
const agentActionsIn = (body: any) =>
  (body.entries ?? []).filter((e: any) => e.actor?.type === 'agent')

/**
 * The studio back office with a records agent that runs its actions without
 * approval, so each one lands in the list's `entries` as an agent action.
 */
const backOfficeWithAgentApp = {
  ...backOfficeApp,
  name: 'studio-back-office-with-records-agent',
  agents: [
    {
      name: 'records-bot',
      role: 'admin',
      systemPrompt: 'You keep the studio records up to date.',
      tools: {
        tables: ['salaries', 'projects', 'articles'],
        actions: ['record.create' as const, 'record.update' as const],
      },
    },
  ],
} as const

/** As the signed-in caller, have the records agent run one action. */
const runRecordsAgent = async (page: any, data: Record<string, unknown>): Promise<void> => {
  const response = await page.request.post('/api/agents/records-bot/execute', { data })
  expect(response.status()).toBe(200)
}

test.describe('US-ACTIVITY-ACTIVITY-LOGGING-001: the activity list shows a reader only what the records API would show her', () => {
  test(
    'API-ACTIVITY-LIST-020: the activity list of a member leaves out the entries of tables and rows she may not read, and the email of another actor',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
    }) => {
      // GIVEN: the admin's four creations are in the log
      await startServerWithSchema(backOfficeApp)
      const { user: admin } = await createAuthenticatedAdmin({
        name: 'Inès Ferrand',
        email: 'ines@studio.example',
      })
      await seedBackOfficeActivity(executeQuery, admin)

      // Control: the admin sees all four
      const adminList = await page.request.get('/api/activity')
      expect(adminList.status()).toBe(200)
      expect((await adminList.json()).activities).toHaveLength(4)

      // WHEN: Théo, a member, lists the activity
      await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })
      const response = await page.request.get('/api/activity')

      // THEN: he gets the entries of the project and the published article,
      // and nothing of the payroll register or the draft
      expect(response.status()).toBe(200)
      const body = await response.json()
      const seen = body.activities.map((a: any) => `${a.tableName}/${a.recordId}`).sort()
      expect.soft(seen).toEqual(['articles/1', 'projects/1'])
      expect.soft(body.pagination.total).toBe(2)

      // AND: the actor is named, but her email is not his to read
      for (const activity of body.activities) {
        expect.soft(activity.user.name).toBe('Inès Ferrand')
        expect.soft(activity.user.email).toBeUndefined()
      }
      expect.soft(JSON.stringify(body)).not.toContain('ines@studio.example')
    }
  )

  test(
    'API-ACTIVITY-LIST-021: a viewer lists the activity of exactly the tables and rows the records API lets her read, and an entry she opens from it keeps only her readable fields',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      executeQuery,
    }) => {
      // GIVEN: the admin's four creations are in the log
      await startServerWithSchema(backOfficeApp)
      const { user: admin } = await createAuthenticatedAdmin({
        name: 'Inès Ferrand',
        email: 'ines@studio.example',
      })
      await seedBackOfficeActivity(executeQuery, admin)

      // AND: Rania, a viewer, is signed in
      await createAuthenticatedViewer({ name: 'Rania Haddad', email: 'rania@studio.example' })

      // Control: the records API lets her read the projects, not the payroll register
      expect((await page.request.get('/api/tables/2/records')).status()).toBe(200)
      expect((await page.request.get('/api/tables/1/records')).status()).toBe(404)

      // WHEN: she lists the activity
      const response = await page.request.get('/api/activity')

      // THEN: she gets the entries of the project and the published article,
      // and nothing of the payroll register or the draft
      expect(response.status()).toBe(200)
      const body = await response.json()
      const seen = body.activities.map((a: any) => `${a.tableName}/${a.recordId}`).sort()
      expect(seen).toEqual(['articles/1', 'projects/1'])
      expect(body.pagination.total).toBe(2)
      expect.soft(JSON.stringify(body)).not.toContain('ines@studio.example')

      // AND: the project entry she opens from her list shows its name, not its budget
      const projectEntry = body.activities.find((a: any) => a.tableName === 'projects')
      const detail = await page.request.get(`/api/activity/${projectEntry.id}`)
      expect(detail.status()).toBe(200)
      expect((await detail.json()).changes.after).toEqual({ name: 'Harbour museum' })
    }
  )

  test(
    'API-ACTIVITY-LIST-022: a member who started an agent run sees the decision an admin made on it, naming the approver by id and name without her email',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      ai,
    }) => {
      // GIVEN: Théo, a member, asked the expense agent for a refund
      await startServerWithSchema(approvalDeskApp)
      await createAuthenticatedMember({
        name: 'Théo Lemaire',
        email: 'theo@studio.example',
        password: STUDIO_PASSWORD,
      })
      const approvalId = await startRefundRun(page, ai, 'Atelier Brun')

      // AND: Inès, an admin, approved the request his run opened
      const { user: ines } = await createAuthenticatedAdmin({
        name: 'Inès Ferrand',
        email: 'ines@studio.example',
      })
      await decideRefund(page, approvalId, 'approve')

      // WHEN: Théo lists the activity
      await signIn({ email: 'theo@studio.example', password: STUDIO_PASSWORD })
      const response = await page.request.get('/api/activity')

      // THEN: the decision on his run is there, naming Inès by id and name
      expect(response.status()).toBe(200)
      const body = await response.json()
      const decisions = decisionsIn(body)
      expect(decisions).toEqual([
        expect.objectContaining({
          action: 'approval.approved',
          approvalId,
          agentName: 'expense-bot',
          actor: expect.objectContaining({ id: ines.id, name: 'Inès Ferrand' }),
        }),
      ])

      // AND: her email is not his to read
      expect(decisions[0].actor).not.toHaveProperty('email')
      expect(JSON.stringify(body)).not.toContain('ines@studio.example')
    }
  )

  test(
    'API-ACTIVITY-LIST-023: an admin reads every agent approval decision entry, with the approver who decided',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: Inès, an admin, approved the refund the expense agent asked for
      await startServerWithSchema(approvalDeskApp)
      const { user: admin } = await createAuthenticatedAdmin({
        name: 'Inès Ferrand',
        email: 'ines@studio.example',
      })
      const approvalId = await approveOneRefund(page, ai)

      // WHEN: she lists the activity
      const response = await page.request.get('/api/activity')

      // THEN: the decision is there, naming the request and her as the approver
      expect(response.status()).toBe(200)
      const decisions = (await response.json()).entries.filter((e: any) =>
        String(e.action).startsWith('approval.')
      )
      expect(decisions).toEqual([
        expect.objectContaining({
          action: 'approval.approved',
          approvalId,
          agentName: 'expense-bot',
          actor: expect.objectContaining({ id: admin.id }),
        }),
      ])
    }
  )

  test(
    'API-ACTIVITY-LIST-024: a member who decides an agent approval request sees her own decision',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      ai,
    }) => {
      // GIVEN: Inès, an admin, asked the expense agent — whose role is member — for a refund
      await startServerWithSchema(approvalDeskApp)
      await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
      const approvalId = await startRefundRun(page, ai, 'Atelier Brun')

      // AND: Maya, a member, rejected the request — her role is at the agent's level
      const { user: maya } = await createAuthenticatedMember({
        name: 'Maya Okafor',
        email: 'maya@studio.example',
      })
      await decideRefund(page, approvalId, 'reject')

      // WHEN: Maya lists the activity
      const response = await page.request.get('/api/activity')

      // THEN: her decision is there, naming her as the actor
      expect(response.status()).toBe(200)
      expect(decisionsIn(await response.json())).toEqual([
        expect.objectContaining({
          action: 'approval.rejected',
          approvalId,
          agentName: 'expense-bot',
          actor: expect.objectContaining({ id: maya.id }),
        }),
      ])
    }
  )

  test(
    'API-ACTIVITY-LIST-025: a member who neither started nor decided an agent run sees none of its decision entries',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      ai,
    }) => {
      // GIVEN: Nadia, a member, asked the expense agent for a refund of her own
      await startServerWithSchema(approvalDeskApp)
      await createAuthenticatedMember({
        name: 'Nadia Benali',
        email: 'nadia@studio.example',
        password: STUDIO_PASSWORD,
      })
      const nadiaRun = await startRefundRun(page, ai, 'Maison Pivert')

      // AND: Inès, an admin, ran one of her own, and decided both
      await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
      const inesRun = await startRefundRun(page, ai, 'Atelier Brun')
      await decideRefund(page, nadiaRun, 'approve')
      await decideRefund(page, inesRun, 'reject')

      // Control: the admin reads both decisions
      const adminBody = await (await page.request.get('/api/activity')).json()
      expect(
        decisionsIn(adminBody)
          .map((e: any) => e.approvalId)
          .sort()
      ).toEqual([nadiaRun, inesRun].sort())

      // WHEN: Nadia lists the activity
      await signIn({ email: 'nadia@studio.example', password: STUDIO_PASSWORD })
      const response = await page.request.get('/api/activity')

      // THEN: she reads the decision on the run she started, and nothing of Inès's run
      expect(response.status()).toBe(200)
      const decisions = decisionsIn(await response.json())
      expect(decisions.map((e: any) => e.approvalId)).toEqual([nadiaRun])
      expect(decisions.filter((e: any) => e.approvalId === inesRun)).toEqual([])
    }
  )

  // An entry that carries no field values meets the field assertions below by
  // absence; they bind an entry that carries the record it touched.
  test(
    'API-ACTIVITY-LIST-026: an agent-action entry follows the records gate of its table and row, and keeps only the fields its reader may read',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
      ai,
    }) => {
      // GIVEN: an article in print and a draft, and Inès, an admin
      await startServerWithSchema(backOfficeWithAgentApp)
      await executeQuery(
        `INSERT INTO articles (id, headline, status) VALUES (1, 'Opening night', 'Published'), (2, 'Layoffs memo', 'Draft')`
      )
      await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })

      // AND: she has the records agent add a salary and a project, and retitle both articles
      await ai.seedResponse('create', 'Adding the record.')
      await ai.seedResponse('update', 'Updating the record.')
      await runRecordsAgent(page, {
        action: 'record.create',
        table: 'salaries',
        fields: { employee: 'Lucie Martin', amount: 92_500 },
      })
      await runRecordsAgent(page, {
        action: 'record.create',
        table: 'projects',
        fields: { name: 'Harbour museum', budget: 480_000 },
      })
      await runRecordsAgent(page, {
        action: 'record.update',
        table: 'articles',
        recordId: 1,
        fields: { headline: 'Opening night, revisited' },
      })
      await runRecordsAgent(page, {
        action: 'record.update',
        table: 'articles',
        recordId: 2,
        fields: { headline: 'Layoffs memo, final' },
      })

      // Control: the admin reads all four agent actions
      const adminBody = await (await page.request.get('/api/activity')).json()
      expect(agentActionsIn(adminBody)).toHaveLength(4)

      // AND: Théo, a member, may read the projects and the article in print —
      // not the payroll register
      await createAuthenticatedMember({ name: 'Théo Lemaire', email: 'theo@studio.example' })
      expect((await page.request.get('/api/tables/2/records')).status()).toBe(200)
      expect((await page.request.get('/api/tables/1/records')).status()).toBe(404)

      // WHEN: he lists the activity
      const response = await page.request.get('/api/activity')

      // THEN: he reads the agent's actions on the project and on the article in
      // print, and nothing of the payroll register or the draft
      expect(response.status()).toBe(200)
      const actions = agentActionsIn(await response.json())
      expect(actions.map((e: any) => e.targetTable).sort()).toEqual(['articles', 'projects'])
      expect(JSON.stringify(actions)).not.toContain('Layoffs memo')
      expect(JSON.stringify(actions)).not.toContain('Lucie Martin')

      // AND: the project action keeps no trace of the budget only an admin reads
      const projectAction = actions.find((e: any) => e.targetTable === 'projects')
      expect(projectAction.agentName).toBe('records-bot')
      expect(JSON.stringify(projectAction)).not.toContain('480000')
      expect(JSON.stringify(projectAction)).not.toContain('budget')
    }
  )

  test(
    'API-ACTIVITY-LIST-027: an admin reads every agent approval decision, whoever started or decided the run, with the email of the member who decided',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      ai,
    }) => {
      // GIVEN: Théo, a member, asked the expense agent for a refund
      await startServerWithSchema(approvalDeskApp)
      await createAuthenticatedMember({ name: 'Théo Lemaire', email: 'theo@studio.example' })
      const theoRun = await startRefundRun(page, ai, 'Atelier Brun')

      // AND: Maya, another member, approved it, and asked for one of her own
      const { user: maya } = await createAuthenticatedMember({
        name: 'Maya Okafor',
        email: 'maya@studio.example',
      })
      await decideRefund(page, theoRun, 'approve')
      const mayaRun = await startRefundRun(page, ai, 'Maison Pivert')

      // AND: Inès, an admin, rejected Maya's
      const { user: ines } = await createAuthenticatedAdmin({
        name: 'Inès Ferrand',
        email: 'ines@studio.example',
      })
      await decideRefund(page, mayaRun, 'reject')

      // WHEN: Inès lists the activity
      const response = await page.request.get('/api/activity')

      // THEN: she reads both decisions, each naming its actor with her email —
      // including Maya's on a run neither admin started nor decided
      expect(response.status()).toBe(200)
      const body = await response.json()
      const decisions = decisionsIn(body)
      expect(decisions).toHaveLength(2)
      expect(decisions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'approval.approved',
            approvalId: theoRun,
            actor: expect.objectContaining({ id: maya.id, email: 'maya@studio.example' }),
          }),
          expect.objectContaining({
            action: 'approval.rejected',
            approvalId: mayaRun,
            actor: expect.objectContaining({ id: ines.id, email: 'ines@studio.example' }),
          }),
        ])
      )

      // AND: the agent action each run started is hers to read too, and so is
      // the refund the approved run then created (the one entry naming a record)
      const agentActions = agentActionsIn(body)
      expect(agentActions.map((e: any) => e.targetTable)).toEqual(['refunds', 'refunds', 'refunds'])
      expect(agentActions.filter((e: any) => e.recordId !== undefined)).toHaveLength(1)
    }
  )

  test(
    'API-ACTIVITY-LIST-028: a non-admin never reads another actor email among the activity entries',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      ai,
    }) => {
      // GIVEN: Théo, a member, asked the expense agent for a refund
      await startServerWithSchema(approvalDeskApp)
      await createAuthenticatedMember({
        name: 'Théo Lemaire',
        email: 'theo@studio.example',
        password: STUDIO_PASSWORD,
      })
      const approvalId = await startRefundRun(page, ai, 'Atelier Brun')

      // AND: Inès, an admin, approved it
      await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
      await decideRefund(page, approvalId, 'approve')

      // Control: the admin's own list carries her email on her decision
      const adminBody = await (await page.request.get('/api/activity')).json()
      expect(JSON.stringify(adminBody.entries)).toContain('ines@studio.example')

      // WHEN: Théo lists the activity
      await signIn({ email: 'theo@studio.example', password: STUDIO_PASSWORD })
      const response = await page.request.get('/api/activity')

      // THEN: the decision on his run reaches him, and her email does not
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(decisionsIn(body).map((e: any) => e.approvalId)).toEqual([approvalId])
      expect(JSON.stringify(body.entries)).not.toContain('ines@studio.example')
    }
  )
})

/**
 * A boolean row-level rule on SQLite (`API-ACTIVITY-LIST-029`).
 *
 * A notice board whose members read only the pinned notices: the rule is
 * `pinned eq true`. SQLite stores a checkbox as `1`, and the records API admits
 * the pinned notice there. The activity list judges the same rule inside its
 * own statement, so it must admit the same rows: the pinned notice's entry and
 * the agent's action on it.
 */
const pinnedNoticesApp = {
  name: 'pinned-notice-board',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'notices',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'pinned', type: 'checkbox' as const },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'], update: ['admin'] },
      rowLevelPermissions: {
        read: { when: { field: 'pinned', operator: 'eq' as const, value: true } },
      },
    },
  ],
  agents: [
    {
      name: 'notice-bot',
      role: 'admin',
      systemPrompt: 'You keep the notices on the board up to date.',
      tools: { tables: ['notices'], actions: ['record.update' as const] },
    },
  ],
} as const

test.describe('US-ACTIVITY-ACTIVITY-LOGGING-001: a boolean row-level rule admits the same rows in the activity list as in the records API', () => {
  test(
    'API-ACTIVITY-LIST-029: on SQLite, a member lists the activity of a row a boolean row-level rule admits, as the records API lists the row',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      ai,
    }) => {
      // GIVEN: a SQLite notice board; Inès, an admin, posts a pinned notice and
      // an unpinned one, and has the notice agent retitle the pinned one
      await startServerWithSchema(pinnedNoticesApp, { databaseEngine: 'sqlite' })
      await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
      const post = async (title: string, pinned: boolean): Promise<string> => {
        const response = await page.request.post('/api/tables/notices/records', {
          data: { fields: { title, pinned } },
        })
        expect(response.status()).toBe(201)
        return String((await response.json()).id)
      }
      const pinnedId = await post('Office closed on Friday', true)
      await post('Parking lot repainting', false)
      await ai.seedResponse('update', 'Updating the notice.')
      const agentRun = await page.request.post('/api/agents/notice-bot/execute', {
        data: {
          action: 'record.update',
          table: 'notices',
          recordId: Number(pinnedId),
          fields: { title: 'Office closed on Friday afternoon' },
        },
      })
      expect(agentRun.status()).toBe(200)

      // Control: the admin reads both creations and the agent's action
      const adminBody = await (await page.request.get('/api/activity')).json()
      expect(adminBody.activities.map((a: any) => a.recordId)).toContain(pinnedId)
      expect(agentActionsIn(adminBody)).toHaveLength(1)

      // AND (control): Théo, a member, reads the pinned notices through the
      // records API — the rule admits the pinned row on SQLite there
      await createAuthenticatedMember({ name: 'Théo Lemaire', email: 'theo@studio.example' })
      const records = await page.request.get('/api/tables/notices/records')
      expect(records.status()).toBe(200)
      const titles = (await records.json()).records.map((r: any) => r.fields.title).sort()
      expect(titles).toEqual(['Office closed on Friday'])
      expect((await page.request.get(`/api/tables/notices/records/${pinnedId}`)).status()).toBe(200)

      // WHEN: he lists the activity
      const response = await page.request.get('/api/activity')

      // THEN: he reads the pinned notice's entry, as the records API reads the row
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.activities.map((a: any) => a.recordId)).toContain(pinnedId)

      // AND: the agent's action on the pinned notice
      expect(agentActionsIn(body).map((e: any) => e.targetTable)).toEqual(['notices'])

      // AND: nothing of the unpinned notice
      expect(JSON.stringify(body)).not.toContain('Parking lot repainting')
    }
  )
})

/**
 * The top role reads the activity list as an admin does (`API-ACTIVITY-LIST-030`).
 *
 * DEC-256 point 21 gives every entry to an admin-equivalent role, and point 75
 * makes that the built-in `admin` and the app's top role alike. In an archive
 * whose custom `engineer` (level 90) outranks the built-in admin, Inès (admin)
 * files a record. Nadia, the engineer, reads Inès's entry with her email and may
 * filter on Inès's account id, because the list asks the shared predicate rather
 * than the literal `admin` role.
 */
const topRoleArchiveApp = {
  name: 'top-role-archive',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'engineer', level: 90 }],
  },
  tables: [
    {
      id: 1,
      name: 'dossiers',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: {
        read: ['admin', 'engineer', 'member'],
        create: ['admin', 'engineer'],
        update: ['admin', 'engineer'],
      },
    },
  ],
} as const

test.describe('US-ACTIVITY-ACTIVITY-LOGGING-001: the top role reads the activity list as an admin does', () => {
  test(
    "API-ACTIVITY-LIST-030: the app's top role reads every actor's email in the activity list and filters it by any account, as an admin does",
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Inès, an admin, files a dossier in an archive whose top role is
      // the custom `engineer`
      await startServerWithSchema(topRoleArchiveApp)
      const ines = await createAuthenticatedAdmin({
        name: 'Inès Ferrand',
        email: 'ines@archive.example',
      })
      const created = await page.request.post('/api/tables/dossiers/records', {
        data: { fields: { title: 'Harbor lease' } },
      })
      expect(created.status()).toBe(201)
      const inesId = ines.user.id

      // AND (control): Théo, a member, reads the entry without Inès's email,
      // and may not filter the list on her account
      await createAuthenticatedMember({ name: 'Théo Lemaire', email: 'theo@archive.example' })
      const memberBody = await (await page.request.get('/api/activity')).json()
      expect(memberBody.activities.map((a: any) => a.tableName)).toContain('dossiers')
      expect(JSON.stringify(memberBody)).not.toContain('ines@archive.example')
      expect((await page.request.get(`/api/activity?userId=${inesId}`)).status()).toBe(404)

      // WHEN: Nadia, the engineer, lists the activity
      await createAuthenticatedEngineer({ name: 'Nadia Belkacem', email: 'nadia@archive.example' })
      const response = await page.request.get('/api/activity')

      // THEN: she reads Inès's entry with Inès's email, as an admin does
      expect(response.status()).toBe(200)
      const entry = (await response.json()).activities.find((a: any) => a.userId === inesId)
      expect(entry.user.email).toBe('ines@archive.example')

      // AND: she may filter the list on Inès's account
      const filtered = await page.request.get(`/api/activity?userId=${inesId}`)
      expect(filtered.status()).toBe(200)
      expect((await filtered.json()).activities.map((a: any) => a.userId)).toEqual([inesId])
    }
  )
})

/**
 * The activity list admits exactly the rows the records list admits its
 * reader (`API-ACTIVITY-LIST-031`, `-032`).
 *
 * On a table whose field rules leave a reader's own role no field to read,
 * the records API admits her only to the rows a grant opens to her under a
 * role that reads one, and answers the whole table as one that does not exist
 * when she holds no such grant. An activity entry is its row's values at a
 * moment, so the list shows and counts the entries of exactly those rows.
 * `suppliers`, which every member reads, is the control that the list still
 * answers her.
 */
const quoteActivityApp = {
  name: 'atelier-nord-quote-activity',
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
    {
      id: 52,
      name: 'suppliers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: { read: ['admin', 'member'] },
    },
    {
      id: 53,
      name: 'quote_lines',
      fields: [
        { id: 1, name: 'quote_ref', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'line_no', type: 'integer' as const, required: true },
        { id: 3, name: 'label', type: 'single-line-text' as const },
        { id: 4, name: 'site', type: 'single-line-text' as const },
      ],
      primaryKey: { type: 'composite' as const, fields: ['quote_ref', 'line_no'] },
      permissions: { read: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'site', operator: 'eq' as const, value: 'Lille' } },
      },
    },
  ],
} as const

/** Camille Durand, the workshop's admin. */
const QUOTE_CAMILLE = {
  email: 'camille@atelier-nord.example',
  password: 'CamilleNord1234!',
  name: 'Camille Durand',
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
 * Boots the workshop: Camille, the admin, creates then reprices quote 100
 * (DV-2026-0142) and quote 101 (DV-2026-0072), and files one supplier. Lucas
 * holds a grant on quote 100 under the invoicing role; Hugo holds none. Leaves
 * Camille signed in.
 */
const openQuoteActivity = async ({
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
}: Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
>): Promise<void> => {
  await startServerWithSchema(quoteActivityApp)
  await createAuthenticatedMember(QUOTE_HUGO)
  const { user: lucas } = await createAuthenticatedMember(QUOTE_LUCAS)
  const { user: camille } = await createAuthenticatedAdmin(QUOTE_CAMILLE)
  await executeQuery([
    `INSERT INTO quotes (id, reference, amount) VALUES
       (100, 'DV-2026-0142', 18450), (101, 'DV-2026-0072', 9800)`,
    `INSERT INTO suppliers (id, name) VALUES (100, 'Scierie du Hainaut')`,
    `INSERT INTO system.user_access (user_id, table_slug, record_ids, role)
       VALUES ('${lucas.id}', 'quotes', ARRAY['100'], 'accounting-read')`,
    `INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at) VALUES
       (gen_random_uuid()::text, '51', '${camille.id}', 'create', 'quotes', '100', '{"after": {"reference": "DV-2026-0142", "amount": 17900}}', NOW() - INTERVAL '5 minutes'),
       (gen_random_uuid()::text, '51', '${camille.id}', 'update', 'quotes', '100', '{"before": {"amount": 17900}, "after": {"amount": 18450}}', NOW() - INTERVAL '4 minutes'),
       (gen_random_uuid()::text, '51', '${camille.id}', 'create', 'quotes', '101', '{"after": {"reference": "DV-2026-0072", "amount": 9200}}', NOW() - INTERVAL '3 minutes'),
       (gen_random_uuid()::text, '51', '${camille.id}', 'update', 'quotes', '101', '{"before": {"amount": 9200}, "after": {"amount": 9800}}', NOW() - INTERVAL '2 minutes'),
       (gen_random_uuid()::text, '52', '${camille.id}', 'create', 'suppliers', '100', '{"after": {"name": "Scierie du Hainaut"}}', NOW() - INTERVAL '1 minutes')`,
  ])
  await signIn(QUOTE_CAMILLE)
}

test.describe('US-ACTIVITY-ACTIVITY-LOGGING-001: the activity list admits the rows the records list admits', () => {
  test(
    'API-ACTIVITY-LIST-031: a reader the records list admits to no row of a table lists and counts none of its entries, and filtering on it answers as filtering on a table that does not exist',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop's five entries, and Hugo, a member whose role reads
      // no field of the quotes and who holds no grant on them
      await openQuoteActivity({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: Hugo lists the activity, whole and filtered on the quotes
      // THEN: he lists and counts no quote entry, and the filter answers as one on a table that does not exist
      await expectNoRowReaderActivityHidden({ page, signIn })
    }
  )

  test(
    'API-ACTIVITY-LIST-032: a reader the records list admits only to the rows a grant opens lists and counts the entries of exactly those rows',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop's five entries, and Lucas, a member whose role reads
      // no field of the quotes, granted quote 100 alone for invoicing
      await openQuoteActivity({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: Lucas lists the activity
      // THEN: he lists and counts the entries of quote 100 alone
      await expectGrantedRowReaderActivityOnly({ page, signIn })
    }
  )

  test(
    'API-ACTIVITY-LIST-033: a reader the records list admits to a row through a grant reads, in each activity entry of that row she opens, exactly the fields her list returns for it',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop's five entries, and Lucas, a member whose role reads
      // no field of the quotes, granted quote 100 alone under the invoicing
      // role, which reads its reference and its amount
      await openQuoteActivity({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: Lucas opens each entry of quote 100 from his activity list
      // THEN: each shows the reference and amount his list returns, with their values
      await expectGrantedRowActivityFields({ page, signIn })
    }
  )

  test(
    'API-ACTIVITY-LIST-034: a reader a row-level rule holds lists none of the entries of a table keyed on several columns, whose entries name no single record, while a reader no rule holds lists them all',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, whose quote lines are keyed on the quote and the
      // line number rather than an id, and read through a rule admitting the
      // Lille lines; Camille, the admin, adds two Lille lines to quote 100
      await openQuoteActivity({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: Hugo, a member the rule holds, lists the activity of the quote lines,
      // which his records list returns him
      // THEN: he lists and counts none of their entries, which the admin lists both of
      await expectCompositeKeyRuledActivityWithheld({ page, signIn })
    }
  )
})

/**
 * Camille adds two Lille lines to quote 100. Hugo's records list returns both,
 * the rule admitting them, yet his activity list holds none of their entries:
 * an entry of a table keyed on several columns names no single record, so no
 * entry can be judged row by row for a reader a rule holds. Camille, whom no
 * rule holds, lists both.
 */
async function expectCompositeKeyRuledActivityWithheld(
  fixtures: { readonly page: Page } & Pick<ServerFixtures, 'signIn'>
): Promise<void> {
  const { page, signIn } = fixtures
  await signIn(QUOTE_CAMILLE)
  for (const line of [
    { quote_ref: 'DV-2026-0142', line_no: 1, label: 'Chêne massif, 12 m²', site: 'Lille' },
    { quote_ref: 'DV-2026-0142', line_no: 2, label: 'Pose et finitions', site: 'Lille' },
  ]) {
    const created = await page.request.post('/api/tables/quote_lines/records', {
      data: { fields: line },
    })
    expect(created.status()).toBe(201)
  }

  // AND (control): the admin lists and counts both entries of the quote lines
  const asAdmin = await (await page.request.get('/api/activity?tableName=quote_lines')).json()
  expect(asAdmin.activities.map((a: any) => a.action)).toEqual(['create', 'create'])
  expect(asAdmin.pagination.total).toBe(2)

  // AND (control): the records API lists Hugo both Lille lines
  await signIn(QUOTE_HUGO)
  const listed = await page.request.get('/api/tables/quote_lines/records')
  expect(listed.status()).toBe(200)
  expect(
    (await listed.json()).records.map((r: any) => `${r.fields.quote_ref}/${r.fields.line_no}`)
  ).toEqual(['DV-2026-0142/1', 'DV-2026-0142/2'])

  // WHEN: Hugo lists the activity, whole and filtered on the quote lines
  const all = await (await page.request.get('/api/activity')).json()
  const onLines = await page.request.get('/api/activity?tableName=quote_lines')

  // THEN: no entry of the quote lines is listed or counted
  expect(all.activities.filter((a: any) => a.tableName === 'quote_lines')).toEqual([])
  expect(onLines.status()).toBe(200)
  const lines = await onLines.json()
  expect(lines.activities).toEqual([])
  expect(lines.pagination.total).toBe(0)
}

/** Hugo, admitted to no quote, lists and counts none of its entries. */
async function expectNoRowReaderActivityHidden(
  fixtures: { readonly page: Page } & Pick<ServerFixtures, 'signIn'>
): Promise<void> {
  const { page, signIn } = fixtures
  // AND (control): the admin lists all five
  const adminList = await (await page.request.get('/api/activity')).json()
  expect(adminList.pagination.total).toBe(5)

  // AND (control): the records API answers Hugo the quotes as a table that does not exist
  await signIn(QUOTE_HUGO)
  expect((await page.request.get('/api/tables/quotes/records')).status()).toBe(404)

  // WHEN: Hugo lists the activity
  const response = await page.request.get('/api/activity')

  // THEN: he gets the supplier's entry, and nothing of either quote
  expect(response.status()).toBe(200)
  const body = await response.json()
  const seen = body.activities.map((a: any) => `${a.tableName}/${a.recordId}`)
  expect(seen).toEqual(['suppliers/100'])
  expect(body.pagination.total).toBe(1)

  // WHEN: he filters the list on the quotes, then on a table that does not exist
  const onQuotes = await page.request.get('/api/activity?tableName=quotes')
  const onUnknown = await page.request.get('/api/activity?tableName=purchase_orders')

  // THEN: both answer the same status and the same body
  expect(onQuotes.status()).toBe(onUnknown.status())
  expect(await onQuotes.json()).toEqual(await onUnknown.json())
}

/** Lucas, admitted to quote 100 alone, lists and counts its entries only. */
async function expectGrantedRowReaderActivityOnly(
  fixtures: { readonly page: Page } & Pick<ServerFixtures, 'signIn'>
): Promise<void> {
  const { page, signIn } = fixtures
  await signIn(QUOTE_LUCAS)

  // AND (control): the records API lists him quote 100 alone
  const listed = await page.request.get('/api/tables/quotes/records')
  expect(listed.status()).toBe(200)
  expect((await listed.json()).records.map((r: any) => String(r.id))).toEqual(['100'])

  // WHEN: Lucas lists the activity, then filters it on the quotes
  const all = await (await page.request.get('/api/activity')).json()
  const onQuotes = await (await page.request.get('/api/activity?tableName=quotes')).json()

  // THEN: he gets the two entries of quote 100 and the supplier's, nothing of quote 101
  const seen = all.activities.map((a: any) => `${a.tableName}/${a.recordId}`).sort()
  expect(seen).toEqual(['quotes/100', 'quotes/100', 'suppliers/100'])
  expect(all.pagination.total).toBe(3)

  // AND: filtered on the quotes, the two entries of quote 100, counted as two
  expect(onQuotes.activities.map((a: any) => a.recordId)).toEqual(['100', '100'])
  expect(onQuotes.pagination.total).toBe(2)
}

/** Lucas reads the entries of quote 100 with the fields his list returns for it. */
async function expectGrantedRowActivityFields(
  fixtures: { readonly page: Page } & Pick<ServerFixtures, 'signIn'>
): Promise<void> {
  const { page, signIn } = fixtures
  await signIn(QUOTE_LUCAS)

  // AND (control): his list returns quote 100 with its reference and its amount
  const listed = await page.request.get('/api/tables/quotes/records')
  expect(listed.status()).toBe(200)
  const quote = (await listed.json()).records.find((r: any) => String(r.id) === '100')
  expect(Object.keys(quote?.fields ?? {}).sort()).toEqual(['amount', 'reference'])

  // WHEN: he opens, from his activity list of the quotes, each entry of quote 100
  const response = await page.request.get('/api/activity?tableName=quotes')
  expect(response.status()).toBe(200)
  const entries = (await response.json()).activities.filter((a: any) => a.recordId === '100')
  expect(entries.map((a: any) => a.action).sort()).toEqual(['create', 'update'])
  const opened = new Map<string, any>()
  for (const entry of entries) {
    const detail = await page.request.get(`/api/activity/${entry.id}`)
    expect(detail.status()).toBe(200)
    opened.set(entry.action, await detail.json())
  }
  const byAction = (action: string) => opened.get(action)

  // THEN: the creation shows both fields as the quote was created
  expect(byAction('create')?.changes).toEqual({
    after: { reference: 'DV-2026-0142', amount: 17_900 },
  })

  // AND: the repricing shows the amount it replaced and the amount it set
  expect(byAction('update')?.changes).toEqual({
    before: { amount: 17_900 },
    after: { amount: 18_450 },
  })
}
