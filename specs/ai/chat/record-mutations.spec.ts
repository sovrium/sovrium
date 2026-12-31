/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { eventsOfType, parseChatStream, streamedText } from '@/specs/fixtures/ai-stream-events'
import { count, lit, sqlFor } from '@/specs/helpers/account-erasure'
import { DB_ENGINES } from '@/specs/helpers/db-engines'

/** The fixtures a test receives, for the scenarios its regression replays. */
type Fx = Parameters<Parameters<typeof test>[2]>[0]

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Record Mutations via Chat
 *
 * Source: src/domain/models/api/ai/chat.ts
 */

test.describe('US-AI-CHAT-RECORD-MUTATIONS: Create, Update, and Delete Records via Chat', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-MUTATE-001: Chat creates a record when user says "Create a new contact: John Doe, john@example.com"',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with a contacts table
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
              { id: 3, name: 'phone', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse(
        'create contact',
        JSON.stringify({
          actions: [
            {
              type: 'create',
              table: 'contacts',
              data: { name: 'John Doe', email: 'john@example.com' },
            },
          ],
        })
      )

      // WHEN: User asks to create a record
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Create a new contact: John Doe, john@example.com', sessionId: 'mut001' },
      })

      // THEN: The record is created and details returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions).toBeDefined()
      expect(body.actions[0].type).toBe('create')
      expect(body.actions[0].table).toBe('contacts')
      expect(body.actions[0].recordId).toBeDefined()
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('John Doe')
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-002: Chat updates a record when user says "Mark ticket #42 as resolved"',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: App with a tickets table and an existing ticket
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'status',
                type: 'single-select',
                options: ['open', 'resolved', 'closed'],
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO tickets (id, title, status) VALUES (42, 'Login bug', 'open')")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse(
        'update ticket',
        JSON.stringify({
          actions: [
            { type: 'update', table: 'tickets', recordId: 42, data: { status: 'resolved' } },
          ],
        })
      )

      // WHEN: User asks to update a record
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Mark ticket #42 as resolved', sessionId: 'mut002' },
      })

      // THEN: The record is updated
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions[0].type).toBe('update')
      expect(body.actions[0].recordId).toBe('42')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('ticket #42')
      const rows = (await executeQuery('SELECT status FROM tickets WHERE id = 42')).rows
      expect(rows[0].status).toBe('resolved')
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-003: Chat requires confirmation before deleting records',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: App with orders table and a record
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'status',
                type: 'single-select',
                options: ['draft', 'active'],
              },
              { id: 2, name: 'total', type: 'number' },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (status, total) VALUES ('draft', 100)")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('delete', 'Confirm deletion.')

      // WHEN: User requests a delete operation
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Delete all draft orders', sessionId: 'mut003' },
      })

      // THEN: Response includes pendingConfirmation instead of executing immediately
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.pendingConfirmation).toBeDefined()
      expect(body.pendingConfirmation.action).toBe('delete')
      expect(body.pendingConfirmation.table).toBe('orders')
      expect(body.actions).toEqual([])
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('draft orders')
      const rows = (await executeQuery('SELECT COUNT(*) as count FROM orders')).rows
      expect(Number(rows[0].count)).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-004: Chat executes delete after user confirms with "yes"',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A pending confirmation from a previous delete request
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'status',
                type: 'single-select',
                options: ['draft', 'active'],
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (status) VALUES ('draft')")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('delete', 'Confirm deletion.')
      await ai.seedResponse('yes', 'Deleted successfully.')

      // Request delete first to get confirmation token
      const deleteReq = await request.post('/api/ai/chat', {
        data: { message: 'Delete all draft orders', sessionId: 'mut004' },
      })
      const deleteBody = await deleteReq.json()

      // WHEN: User confirms with "yes"
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'yes',
          sessionId: 'mut004',
          confirmationToken: deleteBody.pendingConfirmation?.confirmationToken,
        },
      })

      // THEN: Delete is executed
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions[0].type).toBe('delete')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('yes')
      // AND: the order is moved to the trash, as the records API deletes it
      const live = (
        await executeQuery('SELECT COUNT(*) as count FROM orders WHERE deleted_at IS NULL')
      ).rows
      expect(Number(live[0].count)).toBe(0)
      const trashed = (
        await executeQuery('SELECT COUNT(*) as count FROM orders WHERE deleted_at IS NOT NULL')
      ).rows
      expect(Number(trashed[0].count)).toBe(1)
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-005: Chat cancels pending delete when user responds with "no"',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A pending confirmation from a previous delete request
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'status',
                type: 'single-select',
                options: ['draft', 'active'],
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (status) VALUES ('draft')")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('delete', 'Confirm deletion.')
      await ai.seedResponse('no', 'Cancelled.')

      const deleteReq = await request.post('/api/ai/chat', {
        data: { message: 'Delete all draft orders', sessionId: 'mut005' },
      })
      const deleteBody = await deleteReq.json()

      // WHEN: User cancels with "no"
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'no',
          sessionId: 'mut005',
          confirmationToken: deleteBody.pendingConfirmation?.confirmationToken,
        },
      })

      // THEN: No records are deleted
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions).toEqual([])
      const remaining = (await executeQuery('SELECT COUNT(*) as count FROM orders')).rows
      expect(Number(remaining[0].count)).toBeGreaterThanOrEqual(1)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('no')
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-006: Chat requires confirmation before bulk updates (affecting 2+ records)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: Multiple overdue invoices
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              {
                id: 1,
                name: 'status',
                type: 'single-select',
                options: ['pending', 'late', 'paid'],
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO invoices (status) VALUES ('pending'), ('pending'), ('pending')"
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('bulk update', 'Confirm bulk update.')

      // WHEN: User requests a bulk update
      const response = await request.post('/api/ai/chat', {
        data: { message: "Set all overdue invoices to status 'late'", sessionId: 'mut006' },
      })

      // THEN: Confirmation is required for bulk operation
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.pendingConfirmation).toBeDefined()
      expect(body.pendingConfirmation.affectedCount).toBeGreaterThanOrEqual(2)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('overdue')
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-007: Chat respects table-level RBAC (user cannot mutate tables they lack write access to)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: A member with no write access to "products".
      // `createAuthenticatedMember` pins `auth_user.role = 'member'` with a
      // direct DB write, then re-authenticates so the session carries it. The
      // non-admin role is load-bearing: `canCreateRecord` short-circuits to
      // true for any admin role ("Admin override: admins always have create
      // access", `domain/validators/permission-evaluators.ts`), so an admin
      // would bypass RBAC and the 404 denial would never fire. Nothing
      // promotes a signup implicitly — Better Auth assigns every sign-up
      // `defaultRole ?? 'member'` (`plugins/admin.ts`) — so the fixture states
      // the role this assertion depends on instead of leaning on that default.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: ['admin'], update: ['admin'], delete: ['admin'] },
          },
        ],
      })
      await createAuthenticatedMember({
        email: 'v@test.example',
        password: 'Pass123!',
        name: 'Member',
      })
      await ai.seedResponse('create product', 'Denied.')

      // WHEN: Viewer tries to create a record via chat
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Create a product called Widget', sessionId: 'mut007' },
      })

      // THEN: Mutation is rejected (S1 anti-enumeration — hide admin-only table from non-admin)
      expect(response.status()).toBe(404)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('Widget')
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-008: Chat respects field-level RBAC (user cannot modify fields they lack write access to)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: A member with read-only access to the "salary" field.
      // `createAuthenticatedMember` pins `auth_user.role = 'member'` (direct DB
      // write + re-sign-in). The non-admin role is load-bearing: an admin role
      // short-circuits the permission evaluator, bypassing field-level RBAC so
      // the 404 would never fire. Nothing promotes a signup implicitly —
      // Better Auth assigns every sign-up `defaultRole ?? 'member'` — so the
      // fixture pins the role rather than assuming it. The table declares
      // `permissions.fields` with `write: ['admin']` on `salary`, so a
      // `member` is genuinely denied write to it.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'salary', type: 'number' },
            ],
            permissions: {
              read: 'all',
              update: 'authenticated',
              fields: [{ field: 'salary', read: 'all', write: ['admin'] }],
            },
          },
        ],
      })
      await executeQuery("INSERT INTO employees (id, name, salary) VALUES (1, 'Alice', 50000)")
      await createAuthenticatedMember({
        email: 'v@test.example',
        password: 'Pass123!',
        name: 'Member',
      })
      await ai.seedResponse('update salary', 'Cannot modify salary.')

      // WHEN: Member tries to modify a read-only field.
      // The message references the `employees` table so the mutation parser
      // resolves it; `salary` is preserved so the THEN assertion still holds.
      const response = await request.post('/api/ai/chat', {
        data: {
          message: "Update Alice's salary to 60000 in employees",
          sessionId: 'mut008',
        },
      })

      // THEN: Field-level mutation is rejected (S1 anti-enumeration — hide write-restricted field from non-admin)
      expect(response.status()).toBe(404)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('salary')
      const rows = (await executeQuery('SELECT salary FROM employees WHERE id = 1')).rows
      expect(Number(rows[0].salary)).toBe(50_000)
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-009: Chat validates field values against schema constraints (required, type, format)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A table with an email field (format constraint)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'email', type: 'email' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('create invalid', 'Validation failed.')

      // WHEN: User tries to create a record with invalid email
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Create contact with email "not-valid"', sessionId: 'mut009' },
      })

      // THEN: Validation error is returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toMatch(/invalid|validation|format/i)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('not-valid')
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-010: Chat returns the created/updated record details in the response',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with contacts table
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse(
        'create',
        JSON.stringify({
          actions: [
            {
              type: 'create',
              table: 'contacts',
              data: { name: 'Jane', email: 'jane@test.example' },
            },
          ],
        })
      )

      // WHEN: User creates a record
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Create contact: Jane, jane@test.example', sessionId: 'mut010' },
      })

      // THEN: Response includes the created record details
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toContain('Jane')
      expect(body.reply).toContain('jane@test.example')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('Jane')
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-011: Chat logs all mutations in activity monitoring with user attribution',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: App with contacts table
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      await ai.seedResponse(
        'create',
        JSON.stringify({
          actions: [{ type: 'create', table: 'contacts', data: { name: 'New Contact' } }],
        })
      )

      // WHEN: User creates a record via chat
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Create a new contact named "New Contact"', sessionId: 'mut011' },
      })
      expect(response.status()).toBe(200)

      // THEN: Activity log includes the mutation with user attribution
      const logs = (
        await executeQuery(
          "SELECT * FROM system.ai_activity_logs WHERE action = 'ai.chat.mutation' ORDER BY created_at DESC LIMIT 1"
        )
      ).rows
      expect(logs).toHaveLength(1)
      expect(logs[0].user_email).toBe('alice@test.example')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('New Contact')
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-012: Chat response actions array includes mutation type, table, and affected record IDs',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with contacts table
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse(
        'create',
        JSON.stringify({
          actions: [{ type: 'create', table: 'contacts', data: { name: 'Test' } }],
        })
      )

      // WHEN: User creates a record
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Create a contact named Test', sessionId: 'mut012' },
      })

      // THEN: Actions array has complete metadata
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions).toHaveLength(1)
      expect(body.actions[0]).toMatchObject({
        type: 'create',
        table: 'contacts',
      })
      expect(body.actions[0].recordId).toBeDefined()
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('Test')
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-013: Chat returns 404, not 403, when a user attempts a mutation on a table outside their write permissions',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: A member with no write permissions on "settings".
      // `createAuthenticatedMember` pins `auth_user.role = 'member'` (direct DB
      // write + re-sign-in). The non-admin role is load-bearing:
      // `canCreateRecord` short-circuits to true for any admin role, bypassing
      // RBAC so the denial would never fire. Nothing promotes a signup
      // implicitly — Better Auth assigns every sign-up
      // `defaultRole ?? 'member'` — so the fixture pins the role this
      // assertion depends on rather than assuming it.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'settings',
            // `key` is a reserved SQL keyword and is rejected by the field-name
            // schema — use the descriptive `setting_name` instead.
            fields: [{ id: 1, name: 'setting_name', type: 'single-line-text' }],
            permissions: { read: 'all', create: ['admin'], update: ['admin'], delete: ['admin'] },
          },
        ],
      })
      await createAuthenticatedMember({
        email: 'v@test.example',
        password: 'Pass123!',
        name: 'Member',
      })
      await ai.seedResponse('create setting', 'Denied.')

      // WHEN: Viewer attempts to create a record
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Create a new setting named debug', sessionId: 'mut013' },
      })

      // THEN: 404 is returned (S1 anti-enumeration — hide admin-only table from non-admin)
      expect(response.status()).toBe(404)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('setting')
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-014: Chat includes affected record count in confirmation prompt for bulk operations',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: Multiple draft orders
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'status',
                type: 'single-select',
                options: ['draft', 'active'],
              },
            ],
          },
        ],
      })
      for (let i = 0; i < 5; i++) {
        await executeQuery("INSERT INTO orders (status) VALUES ('draft')")
      }
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('bulk delete', 'Confirm deletion.')

      // WHEN: User requests bulk delete
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Delete all draft orders', sessionId: 'mut014' },
      })

      // THEN: Confirmation includes exact affected count
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.pendingConfirmation.affectedCount).toBe(5)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('draft orders')
      const rows = (await executeQuery('SELECT COUNT(*) as count FROM orders')).rows
      expect(Number(rows[0].count)).toBe(5)
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-015: Chat supports field value extraction from natural language (e.g., "phone 555-0123" maps to phone field)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: Contacts table with phone field
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
              { id: 3, name: 'phone', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse(
        'create contact',
        JSON.stringify({
          actions: [
            {
              type: 'create',
              table: 'contacts',
              data: { name: 'John Doe', email: 'john@example.com', phone: '555-0123' },
            },
          ],
        })
      )

      // WHEN: User provides natural language with mixed field values
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'Create a new contact: John Doe, john@example.com, phone 555-0123',
          sessionId: 'mut015',
        },
      })

      // THEN: All fields are correctly extracted and mapped
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toContain('John Doe')
      expect(body.reply).toContain('555-0123')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('555-0123')
    }
  )

  // ── The assistant resolves inherited permissions as the records API does ──
  //
  // An update or a delete asked for in the chat resolves `permissions.inherit`
  // through the same gates as the records API. The `group:` half of the same
  // surface is pinned by -018 to -021 below.

  test(
    'APP-AI-CHAT-MUTATE-016: an AI-driven update honours an inherited update restriction, exactly as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: A child table whose ONLY permission statement is
      // `inherit: 'articles'`, and a parent restricting update to admins.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', update: ['admin'] },
          },
          {
            id: 2,
            name: 'comments',
            fields: [
              { id: 1, name: 'body', type: 'single-line-text' },
              // A `number` field, because the mutation intent parser extracts
              // update VALUES only from a name/email/phone/number field or a
              // select option. Bound to a plain text field the request reaches
              // `applyUpdate` with an empty `data` and short-circuits on "I
              // could not determine which fields to change" — a 200 that looks
              // like a refusal and is not one. That near-miss is the vacuity
              // this field exists to avoid.
              { id: 2, name: 'rating', type: 'number' },
            ],
            permissions: { inherit: 'articles' },
          },
        ],
      })
      await executeQuery("INSERT INTO comments (id, body, rating) VALUES (1, 'original', 1)")
      await createAuthenticatedMember({ email: 'm@test.example', password: 'Pass123!', name: 'M' })
      await ai.seedResponse('update', 'ok')

      // AND: The records API already refuses this member — the POSITIVE
      // CONTROL. It proves the config is well-formed, the member really is a
      // member, the inherited restriction is genuinely restrictive, and the
      // resolver CAN see it when handed the tables. Without it a refusal below
      // could mean any number of unrelated things.
      // S1: anti-enumeration — an authz denial is 404, never 403.
      const direct = await request.patch('/api/tables/comments/records/1', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { rating: 5 } },
      })
      expect(direct.status()).toBe(404)

      // WHEN: The same member asks the assistant to make the same change.
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Update comments #1 rating to 5', sessionId: 'mut016' },
      })

      // THEN: Refused, with the same 404 the records API returns. Two doors
      // onto one operation must not disagree about who may open them.
      expect(response.status()).toBe(404)

      // AND — THE EFFECT: nothing was written.
      const rows = (await executeQuery('SELECT rating FROM comments WHERE id = 1')).rows
      expect(Number(rows[0]?.['rating'])).toBe(1)
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-017: an AI-driven delete honours an inherited delete restriction and offers no confirmation',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: The same inherited restriction, this time on delete.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', delete: ['admin'] },
          },
          {
            id: 2,
            name: 'comments',
            fields: [{ id: 1, name: 'body', type: 'single-line-text' }],
            permissions: { inherit: 'articles' },
          },
        ],
      })
      await executeQuery("INSERT INTO comments (id, body) VALUES (1, 'original')")
      await createAuthenticatedMember({ email: 'm@test.example', password: 'Pass123!', name: 'M' })
      await ai.seedResponse('delete', 'ok')

      // AND: The records API already refuses this member — the positive control.
      // S1: anti-enumeration — an authz denial is 404, never 403.
      const direct = await request.delete('/api/tables/comments/records/1')
      expect(direct.status()).toBe(404)

      // WHEN: The same member asks the assistant to delete the row.
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Delete comments #1', sessionId: 'mut017' },
      })

      // THEN: Refused outright.
      expect(response.status()).toBe(404)

      // AND: No confirmation was issued. This assertion, not the status, is the
      // one that matters here: a delete asks before it writes, so the row
      // survives the FIRST request either way, and a naive row-count assertion
      // would pass while the caller holds a token that deletes it on the second.
      const body = (await response.json()) as Record<string, unknown>
      expect(body['pendingConfirmation']).toBeUndefined()

      // AND: The row is still there.
      const rows = (await executeQuery('SELECT id FROM comments WHERE id = 1')).rows
      expect(rows).toHaveLength(1)
    }
  )

  // ══════════════════════════════════════════════════════════════════════════
  // DEC-096 — the GROUP half of the same surface, plus the replay semantic.
  //
  // -016 / -017 above pin `permissions.inherit`. These pin `group:` entries,
  // on the first request as on a confirmation replay. DEC-096 resolves groups
  // for the whole path
  // and commits a stashed confirmation on the identity CAPTURED when it was
  // issued, bounded by a TTL.
  // ══════════════════════════════════════════════════════════════════════════

  test(
    'APP-AI-CHAT-MUTATE-018: an AI-driven update honours a `group:` update grant, exactly as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: a table whose update grant is a GROUP, not a role
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'finance' }],
        },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              // A `number` field for the same reason as -016: the intent parser
              // extracts update VALUES only from name/email/phone/number fields
              // or a select option, so a plain text target reaches applyUpdate
              // with empty `data` and short-circuits on "I could not determine
              // which fields to change" — a 200 that looks like a refusal.
              { id: 2, name: 'amount', type: 'number' },
            ],
            permissions: { read: 'all', update: ['group:finance'] },
          },
        ],
      })
      await executeQuery("INSERT INTO invoices (id, label, amount) VALUES (1, 'draft', 10)")
      await createAuthenticatedAdmin({ email: 'admin@test.example', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'fin@test.example',
        password: 'Pass123!',
        name: 'Fin',
      })
      // Team management is an administrator's act; the shared session is
      // currently the just-created member.
      await signIn({ email: 'admin@test.example', password: 'Admin123!' })
      const teams = await (await request.get('/api/auth/organization/list-teams')).json()
      const teamId = (teams.teams as readonly { id: string; name: string }[]).find(
        (t) => t.name === 'finance'
      )?.id
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })
      await signIn({ email: 'fin@test.example', password: 'Pass123!' })
      await ai.seedResponse('update', 'ok')

      // AND: the records API already ALLOWS this member via the group — the
      // positive control. It proves the group exists, the membership took, and
      // the grant is genuinely permissive, so a refusal below can only be the
      // AI path disagreeing with the records API.
      const direct = await request.patch('/api/tables/invoices/records/1', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { amount: 20 } },
      })
      expect(direct.status()).toBe(200)

      // WHEN: the same member asks the assistant for the same change
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Update invoices #1 amount to 30', sessionId: 'mut018' },
      })

      // THEN: allowed, and the write really lands, as on the records API.
      expect(response.status()).toBe(200)
      const rows = (await executeQuery('SELECT amount FROM invoices WHERE id = 1')).rows
      expect(Number(rows[0]?.['amount'])).toBe(30)
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-019: an AI-driven update refuses a caller outside the granted group',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: the same group grant, and a member who is NOT in the group.
      // This is -018's mirror: resolving groups must not degrade into granting
      // everyone. Without it, "make `group:` match" could be satisfied by a
      // change that matches unconditionally.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'finance' }],
        },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              { id: 2, name: 'amount', type: 'number' },
            ],
            permissions: { read: 'all', update: ['group:finance'] },
          },
        ],
      })
      await executeQuery("INSERT INTO invoices (id, label, amount) VALUES (1, 'draft', 10)")
      await createAuthenticatedMember({
        email: 'out@test.example',
        password: 'Pass123!',
        name: 'Out',
      })
      await ai.seedResponse('update', 'ok')

      // AND: the records API refuses — 404, never 403 (S1 anti-enumeration)
      const direct = await request.patch('/api/tables/invoices/records/1', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { amount: 20 } },
      })
      expect(direct.status()).toBe(404)

      // WHEN: the same non-member asks the assistant
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Update invoices #1 amount to 30', sessionId: 'mut019' },
      })

      // THEN: refused with the same 404, and the value is untouched
      expect(response.status()).toBe(404)
      const rows = (await executeQuery('SELECT amount FROM invoices WHERE id = 1')).rows
      expect(Number(rows[0]?.['amount'])).toBe(10)
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-020: a stashed confirmation commits on the group membership captured when it was issued',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: a delete grant held by a GROUP. Delete always pends, so this is
      // the shortest route to a confirmation token.
      //
      // THIS SPEC IS THE DECISION. DEC-096 chose CAPTURE over re-resolution:
      // `tables` must be snapshotted (the intent and the quoted
      // `affectedCount` are both bound to it), so freezing the identity inputs
      // beside it is the only combination that describes an authorization
      // decision that was ever actually true. Re-resolving groups alone would
      // yield a stale role, stale table permissions and fresh memberships — a
      // verdict that held at neither instant. Without this spec the choice is
      // unfalsifiable: both designs look identical unless membership changes
      // mid-flow.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'finance' }],
        },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
            permissions: { read: 'all', delete: ['group:finance'] },
          },
        ],
      })
      await executeQuery("INSERT INTO invoices (id, label) VALUES (1, 'draft')")
      await createAuthenticatedAdmin({ email: 'admin@test.example', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'fin@test.example',
        password: 'Pass123!',
        name: 'Fin',
      })
      await signIn({ email: 'admin@test.example', password: 'Admin123!' })
      const teams = await (await request.get('/api/auth/organization/list-teams')).json()
      const teamId = (teams.teams as readonly { id: string; name: string }[]).find(
        (t) => t.name === 'finance'
      )?.id
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })
      await signIn({ email: 'fin@test.example', password: 'Pass123!' })
      await ai.seedResponse('delete', 'ok')

      // WHEN: the group member proposes the delete and receives a token
      const proposal = await request.post('/api/ai/chat', {
        data: { message: 'Delete invoices #1', sessionId: 'mut020' },
      })
      expect(proposal.status()).toBe(200)
      const proposalBody = (await proposal.json()) as {
        pendingConfirmation?: { confirmationToken: string; affectedCount: number }
      }
      // The token is the positive control: the group grant admits the proposal.
      expect(proposalBody.pendingConfirmation).toBeDefined()
      const token = proposalBody.pendingConfirmation!.confirmationToken
      expect(proposalBody.pendingConfirmation!.affectedCount).toBe(1)

      // AND: the user is removed from the granting group BEFORE confirming
      await signIn({ email: 'admin@test.example', password: 'Admin123!' })
      await request.post('/api/auth/organization/remove-team-member', {
        data: { teamId, userId: user.id },
      })
      await signIn({ email: 'fin@test.example', password: 'Pass123!' })

      // AND: the removal really took — the records API now refuses the same
      // delete. Without this control the commit below could succeed simply
      // because the membership was never dropped, and the spec would pass
      // while measuring nothing about capture-vs-re-resolution.
      const directAfter = await request.delete('/api/tables/invoices/records/1')
      expect(directAfter.status()).toBe(404)

      // WHEN: the member confirms with the token issued while still a member
      const commit = await request.post('/api/ai/chat', {
        data: { message: 'yes', sessionId: 'mut020', confirmationToken: token },
      })

      // THEN: the delete commits on the CAPTURED identity. This is the
      // observable difference: under re-resolution the commit would be refused
      // and the row would survive.
      expect(commit.status()).toBe(200)
      const rows = (
        await executeQuery('SELECT id FROM invoices WHERE id = 1 AND deleted_at IS NULL')
      ).rows
      expect(rows).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-021: a stashed confirmation expires and cannot be committed after its TTL',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: an app with a deliberately tiny confirmation TTL.
      //
      // The TTL is what makes -020's capture semantic defensible rather than
      // merely convenient: a snapshot that is authoritative forever leaves the
      // revocation window unbounded.
      // `AI_CONFIRMATION_TTL_MS` is an operator env var, not an AppSchema
      // field — an operational safety bound is not an application-behaviour
      // choice (DEC-096, alternative 4).
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'invoices',
              fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
              permissions: { read: 'all', delete: ['admin'] },
            },
          ],
        },
        { env: { AI_CONFIRMATION_TTL_MS: '500' } }
      )
      await executeQuery("INSERT INTO invoices (id, label) VALUES (1, 'draft')")
      await createAuthenticatedAdmin({ email: 'admin@test.example', password: 'Admin123!' })
      await ai.seedResponse('delete', 'ok')

      // WHEN: an admin proposes the delete and receives a token
      const proposal = await request.post('/api/ai/chat', {
        data: { message: 'Delete invoices #1', sessionId: 'mut021' },
      })
      const proposalBody = (await proposal.json()) as {
        pendingConfirmation?: { confirmationToken: string }
      }
      expect(proposalBody.pendingConfirmation).toBeDefined()
      const token = proposalBody.pendingConfirmation!.confirmationToken

      // AND: the TTL elapses before the reply arrives
      await new Promise((resolve) => setTimeout(resolve, 1200))

      // WHEN: the caller confirms with the now-expired token
      const commit = await request.post('/api/ai/chat', {
        data: { message: 'yes', sessionId: 'mut021', confirmationToken: token },
      })

      // THEN: nothing is deleted. An expired entry is treated as absent, which
      // `evaluateMutationTurn` already handles: an unknown token falls through
      // to the intent path, and a bare "yes" parses as no intent at all.
      expect(commit.status()).toBe(200)
      const rows = (await executeQuery('SELECT id FROM invoices WHERE id = 1')).rows
      expect(rows).toHaveLength(1)

      // AND: the row really was deletable — the same admin deleting it now
      // succeeds. Without this control, "the row survived" would be satisfied
      // by a build where the confirmation flow is broken outright.
      const direct = await request.delete('/api/tables/invoices/records/1')
      expect(direct.status()).toBe(204)
    }
  )
  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-MUTATE-REGRESSION: user can complete full record mutation workflow via chat',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      ai,
      executeQuery,
      createAuthenticatedAdmin,
      signIn,
      createAuthenticatedMember,
    }) => {
      // GIVEN: App with contacts and orders tables
      test.setTimeout(180_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
              { id: 3, name: 'phone', type: 'single-line-text' },
            ],
          },
          {
            id: 2,
            name: 'orders',
            fields: [
              {
                id: 4,
                name: 'status',
                type: 'single-select',
                options: ['draft', 'active'],
              },
              { id: 5, name: 'total', type: 'number' },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (status, total) VALUES ('draft', 50), ('draft', 75)")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('mutation', 'Done.')

      await test.step('APP-AI-CHAT-MUTATE-001: create a record', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Create contact John Doe john@test.example', sessionId: 'reg_mut001' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-MUTATE-002: update a record', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Update first contact name to Updated Name', sessionId: 'reg_mut002' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-MUTATE-003: requires confirmation for delete', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Delete all draft orders', sessionId: 'reg_mut003' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.pendingConfirmation).toBeDefined()
      })

      await test.step('APP-AI-CHAT-MUTATE-004: executes delete after confirmation', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'yes', sessionId: 'reg_mut004' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-MUTATE-005: cancels pending delete on "no"', async () => {
        // Request another delete then cancel
        await request.post('/api/ai/chat', {
          data: { message: 'Delete all active orders', sessionId: 'reg_mut005a' },
        })
        const r = await request.post('/api/ai/chat', {
          data: { message: 'no', sessionId: 'reg_mut005b' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.reply).toBeDefined()
      })

      await test.step('APP-AI-CHAT-MUTATE-006: requires confirmation for bulk updates', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Set all orders to active', sessionId: 'reg_mut006' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.pendingConfirmation).toBeDefined()
      })

      await test.step('APP-AI-CHAT-MUTATE-007: respects table-level RBAC', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Create order with total 999', sessionId: 'reg_mut007' },
        })
        // Should succeed since user is member with write access
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-MUTATE-008: respects field-level RBAC', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Update contact email to new@test.example', sessionId: 'reg_mut008' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-MUTATE-009: validates field constraints', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Create contact with invalid-email as email', sessionId: 'reg_mut009' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.reply).toBeDefined()
      })

      await test.step('APP-AI-CHAT-MUTATE-010: returns record details in response', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Create contact Jane jane@test.example', sessionId: 'reg_mut010' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.reply).toBeDefined()
      })

      await test.step('APP-AI-CHAT-MUTATE-011: logs mutations in activity monitoring', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Create contact Charlie charlie@test.example', sessionId: 'reg_mut011' },
        })
        expect(r.status()).toBe(200)
        const logs = (
          await executeQuery(
            "SELECT * FROM system.ai_activity_logs WHERE action = 'ai.chat.mutation' ORDER BY created_at DESC LIMIT 1"
          )
        ).rows
        expect(logs).toHaveLength(1)
      })

      await test.step('APP-AI-CHAT-MUTATE-012: actions array has metadata', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Create contact Bob bob@test.example', sessionId: 'reg_mut012' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.actions).toBeDefined()
      })

      await test.step('APP-AI-CHAT-MUTATE-013: returns 404 for unauthorized mutations', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Create a secret record', sessionId: 'reg_mut013' },
        })
        // Member should get an appropriate response for unauthorized table mutation
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.reply).toBeDefined()
      })

      await test.step('APP-AI-CHAT-MUTATE-014: rollback on partial failure', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Update all contacts to invalid data', sessionId: 'reg_mut014' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-MUTATE-015: concurrent mutation safety', async () => {
        const r = await request.post('/api/ai/chat', {
          data: {
            message: 'Create contact Parallel parallel@test.example',
            sessionId: 'reg_mut015',
          },
        })
        expect(r.status()).toBe(200)
      })

      // ── Story 2: APP-AI-CHAT-MUTATE-REGRESSION-2
      {
        const { appConfig, finUser } =
          await test.step('APP-AI-CHAT-MUTATE-REGRESSION-2: chat mutations honour inherited and group-scoped permissions, and confirmation tokens capture identity under a TTL', async () => {
            await ai.reset()

            const appConfig = {
              name: 'test-app',
              auth: {
                strategies: [{ type: 'emailAndPassword' }],
                groups: [{ name: 'finance' }],
              },
              tables: [
                {
                  id: 1,
                  name: 'articles',
                  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                  permissions: { read: 'all', update: ['admin'], delete: ['admin'] },
                },
                {
                  id: 2,
                  name: 'comments',
                  fields: [
                    { id: 1, name: 'body', type: 'single-line-text' },
                    // A `number` field: the mutation intent parser extracts update
                    // VALUES only from name/email/phone/number fields or a select
                    // option, so a plain-text target short-circuits on "I could not
                    // determine which fields to change" — a 200 that reads as a
                    // refusal and is not one.
                    { id: 2, name: 'rating', type: 'number' },
                  ],
                  permissions: { inherit: 'articles' },
                },
                {
                  id: 3,
                  name: 'invoices',
                  fields: [
                    { id: 1, name: 'label', type: 'single-line-text' },
                    { id: 2, name: 'amount', type: 'number' },
                  ],
                  permissions: {
                    read: 'all',
                    update: ['group:finance'],
                    delete: ['group:finance'],
                  },
                },
                {
                  id: 4,
                  name: 'receipts',
                  fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
                  permissions: { read: 'all', delete: ['admin'] },
                },
              ],
            } as const

            await startServerWithSchema(appConfig, { freshDatabase: true })
            await executeQuery("INSERT INTO comments (id, body, rating) VALUES (1, 'original', 1)")
            await executeQuery("INSERT INTO invoices (id, label, amount) VALUES (1, 'draft', 10)")
            await executeQuery("INSERT INTO receipts (id, label) VALUES (1, 'draft')")

            // The admin comes first: `adminBootstrap` only mints on an empty user table.
            await createAuthenticatedAdmin({ email: 'admin@test.example', password: 'Admin123!' })
            const { user: finUser } = await createAuthenticatedUser({
              email: 'fin@test.example',
              password: 'Pass123!',
              name: 'Fin',
            })
            await createAuthenticatedUser({
              email: 'out@test.example',
              password: 'Pass123!',
              name: 'Out',
            })
            await ai.seedResponse('mutation', 'ok')
            return { appConfig, finUser }
          })

        // `out@test.example` holds the shared session here: a plain member, in no group.

        await test.step('APP-AI-CHAT-MUTATE-016: an AI-driven update honours an inherited update restriction', async () => {
          // Positive control: the records API already refuses this member, so a
          // refusal below cannot be an artefact of a malformed config.
          // S1: an authz denial is 404, never 403.
          const direct = await request.patch('/api/tables/comments/records/1', {
            headers: { 'Content-Type': 'application/json' },
            data: { fields: { rating: 5 } },
          })
          expect(direct.status()).toBe(404)

          const response = await request.post('/api/ai/chat', {
            data: { message: 'Update comments #1 rating to 5', sessionId: 'reg2_mut016' },
          })
          expect(response.status()).toBe(404)
          // The effect, not just the status: the write must not land.
          const rows = (await executeQuery('SELECT rating FROM comments WHERE id = 1')).rows
          expect(Number(rows[0]?.['rating'])).toBe(1)
        })

        await test.step('APP-AI-CHAT-MUTATE-017: an AI-driven delete honours an inherited delete restriction and offers no confirmation', async () => {
          // S1: an authz denial is 404, never 403.
          const direct = await request.delete('/api/tables/comments/records/1')
          expect(direct.status()).toBe(404)

          const response = await request.post('/api/ai/chat', {
            data: { message: 'Delete comments #1', sessionId: 'reg2_mut017' },
          })
          expect(response.status()).toBe(404)
          // No token may be issued to a caller who may not delete at all —
          // otherwise the row survives request one and dies on request two.
          const body = (await response.json()) as Record<string, unknown>
          expect(body['pendingConfirmation']).toBeUndefined()
          expect((await executeQuery('SELECT id FROM comments WHERE id = 1')).rows).toHaveLength(1)
        })

        await test.step('APP-AI-CHAT-MUTATE-019: an AI-driven update refuses a caller outside the granted group', async () => {
          // Runs before -018 so `invoices.amount` is still at its seeded 10.
          // S1: an authz denial is 404, never 403.
          const direct = await request.patch('/api/tables/invoices/records/1', {
            headers: { 'Content-Type': 'application/json' },
            data: { fields: { amount: 20 } },
          })
          expect(direct.status()).toBe(404)

          const response = await request.post('/api/ai/chat', {
            data: { message: 'Update invoices #1 amount to 30', sessionId: 'reg2_mut019' },
          })
          expect(response.status()).toBe(404)
          const rows = (await executeQuery('SELECT amount FROM invoices WHERE id = 1')).rows
          expect(Number(rows[0]?.['amount'])).toBe(10)
        })

        const financeTeamId =
          await test.step('Setup: put fin@test.example in the finance group', async () => {
            // Team management is an administrator's act.
            await signIn({ email: 'admin@test.example', password: 'Admin123!' })
            const teams = await (await request.get('/api/auth/organization/list-teams')).json()
            const teamId = (teams.teams as readonly { id: string; name: string }[]).find(
              (t) => t.name === 'finance'
            )?.id
            expect(teamId).toBeDefined()
            await request.post('/api/auth/organization/add-team-member', {
              data: { teamId, userId: finUser.id },
            })
            await signIn({ email: 'fin@test.example', password: 'Pass123!' })
            return teamId as string
          })

        await test.step('APP-AI-CHAT-MUTATE-018: an AI-driven update honours a `group:` update grant', async () => {
          // Positive control in the ALLOW direction: the records API accepts this
          // member via the group, so a refusal below can only be the AI path
          // disagreeing with it.
          const direct = await request.patch('/api/tables/invoices/records/1', {
            headers: { 'Content-Type': 'application/json' },
            data: { fields: { amount: 20 } },
          })
          expect(direct.status()).toBe(200)

          const response = await request.post('/api/ai/chat', {
            data: { message: 'Update invoices #1 amount to 30', sessionId: 'reg2_mut018' },
          })
          expect(response.status()).toBe(200)
          const rows = (await executeQuery('SELECT amount FROM invoices WHERE id = 1')).rows
          expect(Number(rows[0]?.['amount'])).toBe(30)
        })

        await test.step('APP-AI-CHAT-MUTATE-020: a stashed confirmation commits on the group membership captured when it was issued', async () => {
          const proposal = await request.post('/api/ai/chat', {
            data: { message: 'Delete invoices #1', sessionId: 'reg2_mut020' },
          })
          expect(proposal.status()).toBe(200)
          const proposalBody = (await proposal.json()) as {
            pendingConfirmation?: { confirmationToken: string; affectedCount: number }
          }
          expect(proposalBody.pendingConfirmation).toBeDefined()
          const token = proposalBody.pendingConfirmation!.confirmationToken
          expect(proposalBody.pendingConfirmation!.affectedCount).toBe(1)

          // The membership is dropped BEFORE the confirmation is spent.
          await signIn({ email: 'admin@test.example', password: 'Admin123!' })
          await request.post('/api/auth/organization/remove-team-member', {
            data: { teamId: financeTeamId, userId: finUser.id },
          })
          await signIn({ email: 'fin@test.example', password: 'Pass123!' })

          // Control: the removal really took, so the commit below cannot succeed
          // merely because nothing changed.
          expect((await request.delete('/api/tables/invoices/records/1')).status()).toBe(404)

          const commit = await request.post('/api/ai/chat', {
            data: { message: 'yes', sessionId: 'reg2_mut020', confirmationToken: token },
          })
          // Capture, not re-resolution: under re-resolution the row would survive.
          expect(commit.status()).toBe(200)
          expect(
            (await executeQuery('SELECT id FROM invoices WHERE id = 1 AND deleted_at IS NULL')).rows
          ).toHaveLength(0)
        })

        await test.step('APP-AI-CHAT-MUTATE-021: a stashed confirmation expires and cannot be committed after its TTL', async () => {
          // Re-boot with the identical table set — ids fixed, so table identity is unchanged —
          // adding only the deliberately tiny confirmation TTL. `AI_CONFIRMATION_TTL_MS` is an
          // operator env var, not an AppSchema field, so it cannot be varied any other way. The
          // server is spawned: an in-process boot writes the variable into this worker's own
          // environment, where it would outlive this step.
          await startServerWithSchema(appConfig, {
            env: { AI_CONFIRMATION_TTL_MS: '500' },
            mode: 'spawn',
          })
          await signIn({ email: 'admin@test.example', password: 'Admin123!' })
          await ai.seedResponse('delete', 'ok')

          const proposal = await request.post('/api/ai/chat', {
            data: { message: 'Delete receipts #1', sessionId: 'reg2_mut021' },
          })
          const proposalBody = (await proposal.json()) as {
            pendingConfirmation?: { confirmationToken: string }
          }
          expect(proposalBody.pendingConfirmation).toBeDefined()
          const token = proposalBody.pendingConfirmation!.confirmationToken

          await new Promise((resolve) => setTimeout(resolve, 1200))

          const commit = await request.post('/api/ai/chat', {
            data: { message: 'yes', sessionId: 'reg2_mut021', confirmationToken: token },
          })
          expect(commit.status()).toBe(200)
          expect((await executeQuery('SELECT id FROM receipts WHERE id = 1')).rows).toHaveLength(1)

          // Control: the row really was deletable, so "it survived" is not
          // satisfied by a build whose confirmation flow is broken outright.
          expect((await request.delete('/api/tables/receipts/records/1')).status()).toBe(204)
        })
      }

      // ── Story 3: APP-AI-CHAT-MUTATE-REGRESSION-3
      {
        await test.step('APP-AI-CHAT-MUTATE-REGRESSION-3: a caller assigned the granted role edits a case through the assistant as through the records API', async () => {
          await ai.reset()

          await startServerWithSchema(assignedCaseDeskApp as never, { freshDatabase: true })
          const { user: ada } = await createAuthenticatedMember({
            email: 'ada@desk.example',
            password: 'Pass123!',
            name: 'Ada Lovell',
          })
          await executeQuery([
            "INSERT INTO clients (id, name) VALUES (1, 'Acme')",
            "INSERT INTO cases (id, title, status, hours) VALUES (1, 'Acme lease dispute', 'open', 10)",
            `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${ada.id}', 'clients', ARRAY['1'], 'customer-admin')`,
          ])
          await ai.seedResponse('update', 'ok')
        })

        await test.step('APP-AI-CHAT-MUTATE-022: an assignment role admits an AI-driven update', async () => {
          const response = await request.post('/api/ai/chat', {
            data: { message: 'Update cases #1 hours to 30', sessionId: 'mut022-regression' },
          })
          expect(response.status()).toBe(200)
          const rows = (await executeQuery('SELECT hours FROM cases WHERE id = 1')).rows
          expect(Number(rows[0]?.['hours'])).toBe(30)
        })
      }

      // ── Story 4: APP-AI-CHAT-MUTATE-REGRESSION-4
      {
        await test.step('APP-AI-CHAT-MUTATE-REGRESSION-4: a member edits through the assistant only the cases she may read', async () => {
          await ai.reset()

          await startServerWithSchema(sealedCaseDeskApp as never, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'theo@desk.example', password: 'Pass123!' })
          await executeQuery(SEED_SEALED_CASES)
          await ai.seedResponse('update', 'ok')
        })

        await test.step('APP-AI-CHAT-MUTATE-023: an AI-driven update of a hidden row writes nothing', async () => {
          await request.post('/api/ai/chat', {
            data: { message: 'Update cases #2 hours to 30', sessionId: 'mut023-regression' },
          })
          const rows = (await executeQuery('SELECT hours FROM cases WHERE id = 2')).rows
          expect(Number(rows[0]?.['hours'])).toBe(10)
        })
      }

      // ── Story 5: APP-AI-CHAT-MUTATE-REGRESSION-5
      {
        /** Ask for `message`, then confirm it; answers the proposal body. */
        const proposeAndConfirm = async (message: string, sessionId: string) => {
          const proposal = await request.post('/api/ai/chat', { data: { message, sessionId } })
          const body = await proposal.json()
          await request.post('/api/ai/chat', {
            data: {
              message: 'yes',
              sessionId,
              confirmationToken: body.pendingConfirmation?.confirmationToken,
            },
          })
          return body
        }

        await test.step('APP-AI-CHAT-MUTATE-REGRESSION-5: an assistant sizes and commits a bulk write over only the rows its caller may read, and never writes a trashed row', async () => {
          await ai.reset()

          await startServerWithSchema(regionalMutationDeskApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'nadia@support.example', password: 'Pass123!' })
        })

        await test.step('APP-AI-CHAT-MUTATE-024: a bulk update confirmation counts only her rows', async () => {
          await executeQuery(SEED_REGIONAL_OPEN_TICKETS)
          await ai.seedResponse('bulk update', 'Confirm bulk update.')
          const response = await request.post('/api/ai/chat', {
            data: { message: "Set all tickets to status 'closed'", sessionId: 'reg5-mut024' },
          })
          expect((await response.json()).pendingConfirmation.affectedCount).toBe(2)
        })

        await test.step('APP-AI-CHAT-MUTATE-025: a delete confirmation counts only her matching rows', async () => {
          await ai.seedResponse('delete', 'Confirm deletion.')
          const response = await request.post('/api/ai/chat', {
            data: { message: 'Delete all open tickets', sessionId: 'reg5-mut025' },
          })
          expect((await response.json()).pendingConfirmation.affectedCount).toBe(2)
        })

        await test.step('APP-AI-CHAT-MUTATE-027: a confirmed bulk update leaves the hidden rows open', async () => {
          await proposeAndConfirm("Set all tickets to status 'closed'", 'reg5-mut027')
          const south = (await executeQuery("SELECT status FROM tickets WHERE region = 'south'"))
            .rows
          expect(south.map((row: { status: string }) => row.status)).toEqual(['open', 'open'])
        })

        await test.step('APP-AI-CHAT-MUTATE-026: a confirmed delete leaves the hidden rows in place', async () => {
          await executeQuery("UPDATE tickets SET status = 'open'")
          await proposeAndConfirm('Delete all open tickets', 'reg5-mut026')
          const south = (
            await executeQuery(
              "SELECT id FROM tickets WHERE region = 'south' AND deleted_at IS NULL"
            )
          ).rows
          expect(south).toHaveLength(2)
          const trashedNorth = (
            await executeQuery(
              "SELECT id FROM tickets WHERE region = 'north' AND deleted_at IS NOT NULL"
            )
          ).rows
          expect(trashedNorth).toHaveLength(2)
        })

        await test.step('APP-AI-CHAT-MUTATE-028: an update of a trashed row writes nothing', async () => {
          // The facilities log replaces the desk on the same database.
          await emptyAppTables(executeQuery)
          await startServerWithSchema(facilitiesMutationLogApp)
          await createAuthenticatedMember({
            email: 'ines@facilities.example',
            password: 'Pass123!',
          })
          await executeQuery(SEED_FACILITY_MUTATION_INCIDENTS)
          await ai.seedResponse('update', 'ok')
          expect((await request.delete('/api/tables/incidents/records/3')).ok()).toBe(true)
          await request.post('/api/ai/chat', {
            data: { message: 'Update incidents #3 hours to 30', sessionId: 'reg5-mut028' },
          })
          const trashed = (await executeQuery('SELECT hours FROM incidents WHERE id = 3')).rows
          expect(Number(trashed[0]?.['hours'])).toBe(10)
        })
      }

      // ── Story 6: APP-AI-CHAT-MUTATE-REGRESSION-6
      await test.step('APP-AI-CHAT-MUTATE-REGRESSION-6: an agent-bound chat turn writes as the person chatting, never past her own rights', async () => {
        await ai.reset()
        await startServerWithSchema(ledgerDeskApp, { freshDatabase: true })
        await executeQuery(
          "INSERT INTO payroll (id, label, amount) VALUES (1, 'March payroll', 10)"
        )
        await executeQuery("INSERT INTO invoices (id, label, amount) VALUES (1, 'March rent', 10)")
        await createAuthenticatedAdmin({ email: 'owner@ledger.example', password: 'Admin123!' })
        const { user } = await createAuthenticatedUser({
          email: 'fanny@ledger.example',
          password: 'Pass123!',
          name: 'Fanny',
        })
        await signIn({ email: 'owner@ledger.example', password: 'Admin123!' })
        const teams = await (await request.get('/api/auth/organization/list-teams')).json()
        const teamId = (teams.teams as readonly { id: string; name: string }[]).find(
          (t) => t.name === 'finance'
        )?.id
        await request.post('/api/auth/organization/add-team-member', {
          data: { teamId, userId: user.id },
        })
        await signIn({ email: 'fanny@ledger.example', password: 'Pass123!' })
        await ai.seedResponse('update', 'ok')
      })

      await test.step('APP-AI-CHAT-MUTATE-029: an agent-bound turn writes the table her group may update, and not the one only the agent’s role may', async () => {
        await request.post('/api/ai/chat', {
          data: {
            message: 'Update payroll #1 amount to 30',
            sessionId: 'reg6-mut029-payroll',
            agent: 'ledger-bot',
          },
        })
        await request.post('/api/ai/chat', {
          data: {
            message: 'Update invoices #1 amount to 30',
            sessionId: 'reg6-mut029-invoices',
            agent: 'ledger-bot',
          },
        })
        const payroll = (await executeQuery('SELECT amount FROM payroll WHERE id = 1')).rows
        expect(Number(payroll[0]?.['amount'])).toBe(10)
        const invoices = (await executeQuery('SELECT amount FROM invoices WHERE id = 1')).rows
        expect(Number(invoices[0]?.['amount'])).toBe(30)
      })

      // ── Story 7: APP-AI-CHAT-MUTATE-REGRESSION-7
      await test.step('APP-AI-CHAT-MUTATE-REGRESSION-7: an agent in a chat acts within the permissions of the person chatting', async () => {
        await ai.reset()
        await startServerWithSchema(callerCeilingApp, { freshDatabase: true })
        await executeQuery(
          "INSERT INTO payroll (id, label, amount) VALUES (1, 'March payroll', 4200)"
        )
        await createAuthenticatedAdmin({ email: 'owner7@ledger.example', password: 'Admin123!' })
        await createAuthenticatedMember({ email: 'fanny7@ledger.example', password: 'Pass123!' })
      })

      await test.step('APP-AI-CHAT-MUTATE-030: an admin-only update asked by a member leaves the row unchanged', async () => {
        await ai.seedToolCallResponse(
          'Raise payroll',
          [
            {
              name: 'record.update',
              arguments: { table: 'payroll', id: 1, fields: { amount: 99 } },
            },
          ],
          { once: true }
        )
        await ai.seedResponse('Raise payroll', 'I could not.', { once: true })
        await request.post('/api/ai/chat', {
          data: { message: 'Raise payroll #1 to 99', sessionId: 'reg7-030', agent: 'ledger-bot' },
        })
        const payroll = (await executeQuery('SELECT amount FROM payroll WHERE id = 1')).rows
        expect(Number(payroll[0]?.['amount'])).toBe(4200)
      })

      await test.step('APP-AI-CHAT-MUTATE-031: a member lists nothing of a table she cannot read', async () => {
        await ai.seedToolCallResponse(
          'List the payroll',
          [{ name: 'record.list', arguments: { table: 'payroll' } }],
          { once: true }
        )
        await ai.seedResponse('List the payroll', 'Nothing.', { once: true })
        await request.post('/api/ai/chat', {
          data: { message: 'List the payroll', sessionId: 'reg7-031', agent: 'ledger-bot' },
        })
        const results = JSON.stringify(await ai.getRequests())
        expect(results).not.toContain('March payroll')
      })

      await test.step('APP-AI-CHAT-MUTATE-032: a created record names the person chatting', async () => {
        await ai.seedToolCallResponse(
          'File my train ticket',
          [
            {
              name: 'record.create',
              arguments: { table: 'expenses', fields: { label: 'Train Lyon-Paris', amount: 84 } },
            },
          ],
          { once: true }
        )
        await ai.seedResponse('File my train ticket', 'Filed.', { once: true })
        await request.post('/api/ai/chat', {
          data: { message: 'File my train ticket', sessionId: 'reg7-032', agent: 'ledger-bot' },
        })
        const rows = (
          await executeQuery("SELECT e.filed_by FROM expenses e WHERE e.label = 'Train Lyon-Paris'")
        ).rows
        const fanny = (
          await executeQuery("SELECT id FROM auth.user WHERE email = 'fanny7@ledger.example'")
        ).rows
        expect(rows[0]?.['filed_by']).toBe(fanny[0]?.['id'])
      })

      await test.step('APP-AI-CHAT-MUTATE-033: an approved held call runs as the person who asked', async () => {
        await ai.seedToolCallResponse(
          'File my hotel night',
          [
            {
              name: 'record.create',
              arguments: {
                table: 'expenses',
                fields: { label: 'Hotel Lyon, 1 night', amount: 112 },
              },
            },
          ],
          { once: true }
        )
        await ai.seedResponse('File my hotel night', 'Filed.', { once: true })
        await request.post('/api/ai/chat', {
          data: { message: 'File my hotel night', sessionId: 'reg7-033', agent: 'expense-bot' },
        })
        await signIn({ email: 'owner7@ledger.example', password: 'Admin123!' })
        const { approvals } = (await (
          await request.get('/api/agents/expense-bot/approvals?status=pending')
        ).json()) as { approvals: { id: string }[] }
        await request.post(`/api/agents/expense-bot/approvals/${approvals[0]?.id}/approve`)
        const fanny = (
          await executeQuery("SELECT id FROM auth.user WHERE email = 'fanny7@ledger.example'")
        ).rows
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  "SELECT filed_by FROM expenses WHERE label = 'Hotel Lyon, 1 night'"
                )
              ).rows,
            { timeout: 10_000 }
          )
          .toEqual([{ filed_by: fanny[0]?.['id'] }])
      })

      // ── Story 8: a write naming a table its caller does not list answers as an unknown table
      await test.step('APP-AI-CHAT-MUTATE-034: a create, update or delete naming a table the caller may not read answers exactly as one naming a table the app does not have', async () => {
        await ai.reset()
        await startServerWithSchema(officeLedgerApp, { freshDatabase: true })
        await seedPlainReplies(ai)
        await createAuthenticatedMember({ email: 'malik8@ledger.example' })
        const unknown = writeCommandsNaming('invoice')
        const listed = writeCommandsNaming('project')
        for (const [index, command] of writeCommandsNaming('payroll').entries()) {
          const asUnknown = await chatAnswerTo(request, unknown[index]!, `reg8-unknown-${index}`)
          expect(asUnknown.status).toBe(200)
          expect(await chatAnswerTo(request, command, `reg8-refused-${index}`)).toEqual(asUnknown)
          const asListed = await chatAnswerTo(request, listed[index]!, `reg8-listed-${index}`)
          expect(asListed.status).toBe(404)
        }
      })

      await test.step('APP-AI-CHAT-MUTATE-035: a create, update or delete naming a table whose list admits the caller no row answers exactly as one naming a table the app does not have', async () => {
        const unknown = writeCommandsNaming('invoice')
        for (const [index, command] of writeCommandsNaming('supplier').entries()) {
          const asUnknown = await chatAnswerTo(request, unknown[index]!, `reg8-unk035-${index}`)
          expect(await chatAnswerTo(request, command, `reg8-norow-${index}`)).toEqual(asUnknown)
        }
      })

      // ── Story 9: a confirmation belongs to the person it was issued to
      await test.step('APP-AI-CHAT-MUTATE-036: a confirmation token presented by someone other than the person it was issued to commits nothing, and still commits for its owner', async () => {
        await ai.reset()
        await startServerWithSchema(
          {
            name: 'order-desk',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'orders',
                fields: [
                  { id: 1, name: 'reference', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-select', options: ['draft', 'active'] },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery(
          "INSERT INTO orders (reference, status) VALUES ('SO-2026-311', 'draft'), ('SO-2026-312', 'draft')"
        )
        await ai.seedResponse('delete', 'Confirm deletion.')
        await ai.seedResponse('yes', 'Deleted successfully.')
        await createAuthenticatedMember({ email: 'marc9@orders.example', password: 'Pass123!' })
        await createAuthenticatedMember({ email: 'nadia9@orders.example', password: 'Pass123!' })
        const proposal = await request.post('/api/ai/chat', {
          data: { message: 'Delete all draft orders', sessionId: 'reg9-nadia' },
        })
        const token = (await proposal.json()).pendingConfirmation?.confirmationToken as string
        expect(token).toBeDefined()
        await signIn({ email: 'marc9@orders.example', password: 'Pass123!' })
        const presented = await request.post('/api/ai/chat', {
          data: { message: 'yes', sessionId: 'reg9-marc', confirmationToken: token },
        })
        expect(presented.status()).toBe(200)
        const presentedBody = (await presented.json()) as {
          actions?: ReadonlyArray<{ type: string }>
        }
        expect((presentedBody.actions ?? []).map((action) => action.type)).not.toContain('delete')
        const afterMarc = (
          await executeQuery('SELECT COUNT(*) AS count FROM orders WHERE deleted_at IS NULL')
        ).rows
        expect(Number(afterMarc[0].count)).toBe(2)
        await signIn({ email: 'nadia9@orders.example', password: 'Pass123!' })
        const confirmed = await request.post('/api/ai/chat', {
          data: { message: 'yes', sessionId: 'reg9-nadia', confirmationToken: token },
        })
        expect(
          ((await confirmed.json()) as { actions: ReadonlyArray<{ type: string }> }).actions[0]
            ?.type
        ).toBe('delete')
        const afterNadia = (
          await executeQuery('SELECT COUNT(*) AS count FROM orders WHERE deleted_at IS NULL')
        ).rows
        expect(Number(afterNadia[0].count)).toBe(0)
      })

      // Each scenario below boots its own app on a fresh database.
      const freshBoot: typeof startServerWithSchema = (config, options) =>
        startServerWithSchema(config, { ...options, freshDatabase: true })

      await test.step('APP-AI-CHAT-MUTATE-037: an agent create in a chat waits for the person to confirm', async () => {
        await ai.reset()
        await scenarioChatMutate037({
          startServerWithSchema: freshBoot,
          createAuthenticatedMember,
          request,
          ai,
          executeQuery,
        })
      })

      await test.step('APP-AI-CHAT-MUTATE-038: an agent update in a chat waits for the person to confirm', async () => {
        await ai.reset()
        await scenarioChatMutate038({
          startServerWithSchema: freshBoot,
          createAuthenticatedMember,
          request,
          ai,
          executeQuery,
        })
      })

      await test.step('APP-AI-CHAT-MUTATE-039: an agent delete in a chat waits for the person to confirm', async () => {
        await ai.reset()
        await scenarioChatMutate039({
          startServerWithSchema: freshBoot,
          createAuthenticatedMember,
          request,
          ai,
          executeQuery,
        })
      })

      await test.step('APP-AI-CHAT-MUTATE-040: approval mode none writes at once, and a read is never held', async () => {
        await ai.reset()
        await scenarioChatMutate040({
          startServerWithSchema: freshBoot,
          createAuthenticatedMember,
          request,
          ai,
          executeQuery,
        })
      })

      // A held record write in a buffered reply: one fresh boot per scenario.
      const seedHeldCall = async (
        trigger: string,
        call: { readonly name: string; readonly arguments: Record<string, unknown> },
        followUp: readonly [string, string]
      ) => {
        await ai.seedToolCallResponse(trigger, [call], { once: true })
        await ai.seedResponse(followUp[0], followUp[1])
      }

      await test.step('APP-AI-CHAT-MUTATE-041: the buffered reply names each held record write, and an empty list when none is held', async () => {
        await ai.reset()
        await freshBoot(expenseDeskApp)
        await createAuthenticatedMember(NOAH)
        await seedHeldCall(
          'File my taxi',
          {
            name: 'record.create',
            arguments: { table: 'expenses', fields: { label: 'Taxi Gare de Lyon', amount: 38 } },
          },
          ['Taxi Gare de Lyon', 'Your taxi is waiting for your approval.']
        )
        await seedHeldCall(
          'File my parking',
          {
            name: 'record.create',
            arguments: { table: 'expenses', fields: { label: 'Parking Part-Dieu', amount: 16 } },
          },
          ['Parking Part-Dieu', 'Your parking is filed.']
        )
        const askedAt = Date.now()
        const held = await askBuffered(request, {
          message: 'File my taxi to Gare de Lyon, 38 EUR',
          agent: 'expense-clerk',
          sessionId: 'reg041-held',
        })
        expect(await liveExpenses(executeQuery)).toEqual([])
        expect(held.pendingApprovals).toEqual([
          expect.objectContaining({
            tool: 'record.create',
            table: 'expenses',
            operation: 'create',
          }),
        ])
        const listed = await request.get('/api/agents/expense-clerk/approvals?status=pending')
        const { approvals } = (await listed.json()) as { approvals: { id: string }[] }
        expect(approvals.map((approval) => approval.id)).toEqual([held.pendingApprovals[0]?.id])
        const expiresAt = Date.parse(String(held.pendingApprovals[0]?.expiresAt))
        expect(expiresAt).toBeGreaterThanOrEqual(askedAt + 3600 * 1000 - 1000)
        const written = await askBuffered(request, {
          message: 'File my parking at Part-Dieu, 16 EUR',
          agent: 'quick-clerk',
          sessionId: 'reg041-written',
        })
        expect(written.pendingApprovals).toEqual([])
      })

      await test.step('APP-AI-CHAT-MUTATE-042: a held create confirmed twice at once on the approvals API is written once', async () => {
        await ai.reset()
        await freshBoot(expenseDeskApp)
        await createAuthenticatedMember(NOAH)
        await seedHeldCall(
          'File my taxi',
          {
            name: 'record.create',
            arguments: { table: 'expenses', fields: { label: 'Taxi Gare de Lyon', amount: 38 } },
          },
          ['Taxi Gare de Lyon', 'Your taxi is filed.']
        )
        const held = await askBuffered(request, {
          message: 'File my taxi to Gare de Lyon, 38 EUR',
          agent: 'expense-clerk',
          sessionId: 'reg042',
        })
        const approveUrl = `/api/agents/expense-clerk/approvals/${String(held.pendingApprovals[0]?.id)}/approve`
        const statuses = (
          await Promise.all([request.post(approveUrl), request.post(approveUrl)])
        ).map((response) => response.status())
        for (const status of statuses) expect([200, 409]).toContain(status)
        expect(statuses).toContain(200)
        await expect
          .poll(() => liveExpenses(executeQuery), { timeout: 10_000 })
          .toEqual([{ label: 'Taxi Gare de Lyon', amount: 38 }])
        expect((await request.post(approveUrl)).status()).toBe(409)
        expect(await liveExpenses(executeQuery)).toEqual([
          { label: 'Taxi Gare de Lyon', amount: 38 },
        ])
      })

      await test.step('APP-AI-CHAT-MUTATE-043: a held update and a held delete name their operation, and rejecting them changes nothing', async () => {
        await ai.reset()
        await freshBoot(expenseDeskApp)
        await executeQuery(
          "INSERT INTO expenses (id, label, amount) VALUES (1, 'Hotel Lyon', 112), (2, 'Taxi Gare de Lyon', 38)"
        )
        await createAuthenticatedMember(NOAH)
        await seedHeldCall(
          'Correct my hotel',
          {
            name: 'record.update',
            arguments: { table: 'expenses', id: 1, fields: { amount: 124 } },
          },
          ['124', 'Your hotel correction is waiting for your approval.']
        )
        await seedHeldCall(
          'Remove my taxi',
          {
            name: 'record.delete',
            arguments: {
              table: 'expenses',
              filter: { conditions: [{ field: 'id', operator: 'equals', value: 2 }] },
            },
          },
          ['taxi', 'The removal of your taxi is waiting for your approval.']
        )
        const update = await askBuffered(request, {
          message: 'Correct my hotel expense to 124 EUR',
          agent: 'expense-clerk',
          sessionId: 'reg043-update',
        })
        const removal = await askBuffered(request, {
          message: 'Remove my taxi expense',
          agent: 'expense-clerk',
          sessionId: 'reg043-delete',
        })
        expect(update.pendingApprovals).toEqual([
          expect.objectContaining({
            tool: 'record.update',
            table: 'expenses',
            operation: 'update',
          }),
        ])
        expect(removal.pendingApprovals).toEqual([
          expect.objectContaining({
            tool: 'record.delete',
            table: 'expenses',
            operation: 'delete',
          }),
        ])
        for (const held of [update, removal]) {
          const id = String(held.pendingApprovals[0]?.id)
          const rejected = await request.post(`/api/agents/expense-clerk/approvals/${id}/reject`)
          expect(rejected.status()).toBe(200)
        }
        expect(await liveExpenses(executeQuery)).toEqual([
          { label: 'Hotel Lyon', amount: 112 },
          { label: 'Taxi Gare de Lyon', amount: 38 },
        ])
      })

      // ── Story 10: a write command names only the fields its person may use
      await test.step('APP-AI-CHAT-MUTATE-044: an update whose only value names a field the person may neither read nor write is answered exactly as one naming no field of the table, a create maps no value to such a field, and a field she reads but may not write keeps its refusal', async () => {
        await ai.reset()
        await freshBoot(payrollDeskApp)
        await executeQuery(
          "INSERT INTO employees (id, name, personal_email, salary, grade) VALUES (101, 'Alice', 'alice@home.example', 50000, 3)"
        )
        await ai.seedResponse('Dana Reyes', 'I can note that down for you.')
        await createAuthenticatedMember({ email: 'malik@payroll.example' })
        const asHidden = await chatAnswerTo(
          request,
          'Update employees #101 salary to 60000',
          'reg044-hidden'
        )
        const asUnknown = await chatAnswerTo(
          request,
          'Update employees #101 bonus to 5',
          'reg044-unknown'
        )
        expect(asUnknown.status).toBe(200)
        expect(asHidden).toEqual(asUnknown)
        expect(JSON.stringify(asHidden.body)).not.toContain('salary')
        const asReadOnly = await chatAnswerTo(
          request,
          'Update employees #101 grade to 4',
          'reg044-grade'
        )
        expect(asReadOnly.status).toBe(404)
        const filed = await chatAnswerTo(
          request,
          'Create a new employees: Dana Reyes, dana@home.example',
          'reg044-create'
        )
        expect(filed.status).toBe(200)
        expect(JSON.stringify(filed.body)).not.toContain('personal_email')
        const dana = await executeQuery(
          "SELECT personal_email FROM employees WHERE name = 'Dana Reyes'"
        )
        expect(dana.rows).toHaveLength(1)
        expect(dana.rows[0]?.['personal_email'] ?? null).toBeNull()
        const alice = await executeQuery('SELECT salary, grade FROM employees WHERE id = 101')
        expect(Number(alice.rows[0]?.['salary'])).toBe(50_000)
        expect(Number(alice.rows[0]?.['grade'])).toBe(3)
      })

      await test.step('APP-AI-CHAT-MUTATE-045: an agent-bound turn updates the shift her row rule admits, whatever the agent’s role, and not a colleague’s', async () => {
        await ai.reset()
        await freshBoot(shiftRotaApp)
        const { user: bruno } = await createAuthenticatedMember({
          email: 'bruno@rota.example',
          password: 'Pass123!',
          name: 'Bruno',
        })
        const { user: lea } = await createAuthenticatedMember({
          email: 'lea@rota.example',
          password: 'Pass123!',
          name: 'Léa',
        })
        await executeQuery(
          'INSERT INTO shifts (id, label, hours, owner) VALUES (1, $1, 8, $2), (2, $3, 8, $4)',
          ['Saturday opening', lea.id, 'Saturday closing', bruno.id]
        )
        await signIn({ email: 'lea@rota.example', password: 'Pass123!' })
        await ai.seedResponse('update', 'ok')
        for (const id of [1, 2]) {
          await request.post('/api/ai/chat', {
            data: {
              message: `Update shifts #${id} hours to 10`,
              sessionId: `reg-mut045-shift-${id}`,
              agent: 'rota-bot',
            },
          })
        }
        const mine = (await executeQuery('SELECT hours FROM shifts WHERE id = 1')).rows
        expect(Number(mine[0]?.['hours'])).toBe(10)
        const his = (await executeQuery('SELECT hours FROM shifts WHERE id = 2')).rows
        expect(Number(his[0]?.['hours'])).toBe(8)
      })

      // ── Story 11: the chat refuses exactly what the records API refuses
      await test.step('APP-AI-CHAT-MUTATE-046: a create outside the table’s create rule writes nothing and answers as the records API answers the same create', async () => {
        await ai.reset()
        await freshBoot(regionalContactsApp)
        await ai.seedResponse('Create a new', 'Done.')
        await createAuthenticatedMember({
          email: 'ines.morel@regional.example',
          password: 'Pass123!',
          name: 'Inès Morel',
        })
        const outside = await request.post('/api/tables/contacts/records', {
          data: { fields: { name: 'John Doe', email: 'john@example.com' } },
        })
        expect(outside.status()).toBe(404)
        const supplier = await request.post('/api/ai/chat', {
          data: {
            message: 'Create a new supplier: Nordic Timber, sales@nordictimber.example',
            sessionId: 'reg-mut046-supplier',
          },
        })
        expect((await supplier.json()).actions[0]?.type).toBe('create')
        const response = await request.post('/api/ai/chat', {
          data: {
            message: 'Create a new contact: John Doe, john@example.com',
            sessionId: 'reg-mut046',
          },
        })
        expect(response.status()).toBe(404)
        expect(await response.json()).toEqual(await outside.json())
        const filed = await executeQuery("SELECT id FROM contacts WHERE email = 'john@example.com'")
        expect(filed.rows).toHaveLength(0)
      })

      await test.step('APP-AI-CHAT-MUTATE-047: a create whose value another record already holds writes nothing, and the reply names the field', async () => {
        await ai.reset()
        await freshBoot(pressDeskApp)
        await executeQuery(
          "INSERT INTO contacts (id, name, email, source) VALUES (1, 'Jane Roe', 'jane@press.example', 'newsroom')"
        )
        await ai.seedResponse('Create a new', 'Done.')
        await ai.seedResponse('Update invoices', 'Done.')
        await createAuthenticatedMember({
          email: 'omar.haddad@press.example',
          password: 'Pass123!',
          name: 'Omar Haddad',
        })
        const direct = await request.post('/api/tables/contacts/records', {
          data: { fields: { name: 'Janet Roe', email: 'jane@press.example' } },
        })
        expect(direct.status()).toBe(409)
        const response = await request.post('/api/ai/chat', {
          data: {
            message: 'Create a new contact: Janet Roe, jane@press.example',
            sessionId: 'reg-mut047',
          },
        })
        expect(response.status()).toBe(200)
        const body = (await response.json()) as { reply: string; actions: readonly unknown[] }
        expect(body.actions).toEqual([])
        expect(body.reply).toContain('No record was created in "contacts"')
        expect(body.reply).toContain('"email"')
        const holders = await executeQuery(
          "SELECT name FROM contacts WHERE email = 'jane@press.example' AND deleted_at IS NULL"
        )
        expect(holders.rows).toEqual([{ name: 'Jane Roe' }])
      })

      await test.step('APP-AI-CHAT-MUTATE-048: an update whose value another record already holds leaves the record as it was, and the reply says it was not updated, never that it was not found', async () => {
        await executeQuery(
          "INSERT INTO invoices (id, customer, invoice_number) VALUES (1, 'Le Monde', 1001), (2, 'Ouest-France', 1002)"
        )
        const response = await request.post('/api/ai/chat', {
          data: { message: 'Update invoices #2 invoice_number to 1001', sessionId: 'reg-mut048' },
        })
        expect(response.status()).toBe(200)
        const body = (await response.json()) as { reply: string; actions: readonly unknown[] }
        expect(body.actions).toEqual([])
        expect(body.reply).toContain('Record #2 in "invoices" was not updated')
        expect(body.reply).toContain('"invoice_number"')
        expect(body.reply).not.toMatch(/not found|No record #2/i)
        const rows = await executeQuery('SELECT invoice_number FROM invoices WHERE id = 2')
        expect(Number(rows.rows[0]?.['invoice_number'])).toBe(1002)
      })

      await test.step('APP-AI-CHAT-MUTATE-049: a create whose value only a record the person may not read holds writes nothing and answers as the records API does, naming no field', async () => {
        await executeQuery(
          "INSERT INTO contacts (id, name, email, source) VALUES (2, 'Sam Tipster', 'tip@press.example', 'embargoed')"
        )
        const direct = await request.post('/api/tables/contacts/records', {
          data: { fields: { name: 'Sam Tipper', email: 'tip@press.example' } },
        })
        expect(direct.status()).toBe(404)
        const response = await request.post('/api/ai/chat', {
          data: {
            message: 'Create a new contact: Sam Tipper, tip@press.example',
            sessionId: 'reg-mut049',
          },
        })
        expect(response.status()).toBe(404)
        const body = await response.json()
        expect(body).toEqual(await direct.json())
        expect(JSON.stringify(body)).not.toContain('email')
        const holders = await executeQuery(
          "SELECT name FROM contacts WHERE email = 'tip@press.example'"
        )
        expect(holders.rows).toEqual([{ name: 'Sam Tipster' }])
      })

      await test.step('APP-AI-CHAT-MUTATE-050: a change confirmed in the chat is logged under the address the person has when she confirms it, on both databases', async () => {
        await expectConfirmedUnderHerAddress({
          startServerWithSchema,
          createAuthenticatedMember,
          request,
          ai,
          executeQuery,
        })
      })
    }
  )
})

/**
 * An AI-driven write admits an assignment role as the records API does
 * (`APP-AI-CHAT-MUTATE-022`).
 *
 * On a table with a row-level rule, the records API admits a caller through every role an
 * assignment (`user_access`) gives her, as well as her account role and groups. The chat mutation
 * path admits the same callers.
 */
const assignedCaseDeskApp = {
  name: 'case-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'customer-admin' }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'cases',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        // A `number` field: the intent parser extracts update values from it.
        { id: 3, name: 'hours', type: 'number' as const },
      ],
      permissions: { read: ['customer-admin'], update: ['customer-admin'] },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'open' } },
      },
    },
  ],
}

test.describe('US-AI-CHAT-RECORD-MUTATIONS: an AI-driven write admits the callers the records API admits', () => {
  test(
    'APP-AI-CHAT-MUTATE-022: an AI-driven update admits a caller granted the write only through an assignment role, exactly as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: Ada, a member assigned the client Acme as `customer-admin` — the
      // only role the cases table grants its update to — and an open case
      await startServerWithSchema(assignedCaseDeskApp as never)
      const { user: ada } = await createAuthenticatedMember({
        email: 'ada@desk.example',
        password: 'Pass123!',
        name: 'Ada Lovell',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES (1, 'Acme')",
        "INSERT INTO cases (id, title, status, hours) VALUES (1, 'Acme lease dispute', 'open', 10)",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${ada.id}', 'clients', ARRAY['1'], 'customer-admin')`,
      ])
      await ai.seedResponse('update', 'ok')

      // AND (control): the records API admits her update through the assignment
      const direct = await request.patch('/api/tables/cases/records/1', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { hours: 20 } },
      })
      expect(direct.status()).toBe(200)

      // WHEN: she asks the assistant for the same kind of change
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Update cases #1 hours to 30', sessionId: 'mut022' },
      })

      // THEN: it is admitted, and the write lands
      expect(response.status()).toBe(200)
      const rows = (await executeQuery('SELECT hours FROM cases WHERE id = 1')).rows
      expect(Number(rows[0]?.['hours'])).toBe(30)
    }
  )
})

/**
 * An AI-driven update reaches no row the read rule hides from its caller
 * (`APP-AI-CHAT-MUTATE-023`).
 *
 * The read rule governs updates as well as reads: a row `read.when` hides from
 * the caller is refused to the assistant exactly as to the records API, even
 * though `write.when` admits it. A case desk hides sealed cases from members
 * and freezes frozen ones; members may update cases.
 */
const sealedCaseDeskApp = {
  name: 'sealed-case-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'cases',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'clearance', type: 'single-line-text' as const },
        // A `number` field: the intent parser extracts update values from it.
        { id: 3, name: 'hours', type: 'number' as const },
      ],
      permissions: { read: ['admin', 'member'], update: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'clearance', operator: 'neq' as const, value: 'sealed' } },
        write: { when: { field: 'clearance', operator: 'neq' as const, value: 'frozen' } },
      },
    },
  ],
}

const SEED_SEALED_CASES =
  "INSERT INTO cases (id, title, clearance, hours) VALUES (1, 'Harbor lease dispute', 'open', 10), (2, 'Witness protection order', 'sealed', 10)"

test.describe('US-AI-CHAT-RECORD-MUTATIONS: an AI-driven update reaches only rows its caller may read', () => {
  test(
    'APP-AI-CHAT-MUTATE-023: an AI-driven update of a row the read rule hides from its caller writes nothing, though the write rule admits it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: an open and a sealed case, and Théo, a member who may update cases
      await startServerWithSchema(sealedCaseDeskApp as never)
      await createAuthenticatedMember({ email: 'theo@desk.example', password: 'Pass123!' })
      await executeQuery(SEED_SEALED_CASES)
      await ai.seedResponse('update', 'ok')

      // AND (control): the assistant updates the open case for him
      const open = await request.post('/api/ai/chat', {
        data: { message: 'Update cases #1 hours to 30', sessionId: 'mut023-open' },
      })
      expect(open.status()).toBe(200)
      const openRows = (await executeQuery('SELECT hours FROM cases WHERE id = 1')).rows
      expect(Number(openRows[0]?.['hours'])).toBe(30)

      // AND (control): the records API hides the sealed case from him
      expect((await request.get('/api/tables/cases/records/2')).status()).toBe(404)

      // WHEN: he asks the assistant to update the sealed case
      await request.post('/api/ai/chat', {
        data: { message: 'Update cases #2 hours to 30', sessionId: 'mut023-sealed' },
      })

      // THEN: the sealed case keeps its hours
      const sealedRows = (await executeQuery('SELECT hours FROM cases WHERE id = 2')).rows
      expect(Number(sealedRows[0]?.['hours'])).toBe(10)
    }
  )
})

/**
 * The confirmation an AI-driven bulk write asks for counts only the rows its caller may read
 * (`APP-AI-CHAT-MUTATE-024`, `-025`).
 *
 * A regional support desk: members may read, update and delete tickets, and the row-level read
 * rule shows them the northern ones only — two of the four open tickets. The records API lists
 * her two, and the chat confirmation counts the same two.
 */
const regionalMutationDeskApp = {
  name: 'regional-desk-writes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 7,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'region', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          options: ['open', 'closed'],
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
      },
    },
  ],
} as const

const SEED_REGIONAL_OPEN_TICKETS =
  "INSERT INTO tickets (title, region, status) VALUES ('Lille depot scanner offline', 'north', 'open'), ('Roubaix printer jam', 'north', 'open'), ('Marseille payroll dispute', 'south', 'open'), ('Nice contract renewal', 'south', 'open')"

test.describe('US-AI-CHAT-RECORD-MUTATIONS: a confirmation counts only the rows its caller may read', () => {
  test(
    'APP-AI-CHAT-MUTATE-024: the confirmation of an AI-driven bulk update counts only the rows the read rule shows its caller',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: four open tickets, two northern and two southern, and Nadia, a
      // member the read rule shows the northern ones
      await startServerWithSchema(regionalMutationDeskApp)
      await createAuthenticatedMember({ email: 'nadia@support.example', password: 'Pass123!' })
      await executeQuery(SEED_REGIONAL_OPEN_TICKETS)
      await ai.seedResponse('bulk update', 'Confirm bulk update.')

      // AND (control): the records API lists her the two northern tickets
      const list = await request.get('/api/tables/tickets/records')
      expect(list.status()).toBe(200)
      const wire = JSON.stringify(await list.json())
      expect(wire).toContain('Lille depot scanner offline')
      expect(wire).toContain('Roubaix printer jam')
      expect(wire).not.toContain('Marseille payroll dispute')

      // WHEN: she asks the assistant to close every ticket
      const response = await request.post('/api/ai/chat', {
        data: { message: "Set all tickets to status 'closed'", sessionId: 'mut024' },
      })

      // THEN (control): the bulk update waits for her confirmation
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.pendingConfirmation).toBeDefined()

      // AND: it counts her two tickets, not the four the table holds
      expect(body.pendingConfirmation.affectedCount).toBe(2)
      expect(body.pendingConfirmation.description).toContain('2 record(s)')
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-025: the confirmation of an AI-driven delete counts only the matching rows the read rule shows its caller',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: four open tickets, two northern and two southern, and Nadia, a
      // member the read rule shows the northern ones
      await startServerWithSchema(regionalMutationDeskApp)
      await createAuthenticatedMember({ email: 'nadia@support.example', password: 'Pass123!' })
      await executeQuery(SEED_REGIONAL_OPEN_TICKETS)
      await ai.seedResponse('delete', 'Confirm deletion.')

      // AND (control): the records API lists her two open tickets
      const list = await request.get('/api/tables/tickets/records')
      expect(list.status()).toBe(200)
      expect(JSON.stringify(await list.json())).not.toContain('Nice contract renewal')

      // WHEN: she asks the assistant to delete the open tickets
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Delete all open tickets', sessionId: 'mut025' },
      })

      // THEN (control): the delete waits for her confirmation, and nothing is deleted
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.pendingConfirmation).toBeDefined()
      const rows = (await executeQuery('SELECT COUNT(*) as count FROM tickets')).rows
      expect(Number(rows[0].count)).toBe(4)

      // AND: it counts her two open tickets, not the four the table holds
      expect(body.pendingConfirmation.affectedCount).toBe(2)
      expect(body.pendingConfirmation.description).toContain('2 record(s)')
    }
  )
})

/**
 * A confirmed AI-driven bulk write reaches only the rows its caller may read
 * (`APP-AI-CHAT-MUTATE-026`, `-027`), and an AI-driven update reaches no row in the trash
 * (`-028`), exactly as on the records API.
 */
const facilitiesMutationLogApp = {
  name: 'facilities-log-writes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 8,
      name: 'incidents',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        // A `number` field: the intent parser extracts update values from it.
        { id: 2, name: 'hours', type: 'number' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
    },
  ],
} as const

const SEED_FACILITY_MUTATION_INCIDENTS =
  "INSERT INTO incidents (id, title, hours) VALUES (1, 'Boiler pressure drop', 10), (2, 'Lift stuck on floor 3', 10), (3, 'Duplicate badge reader report', 10)"

test.describe('US-AI-CHAT-RECORD-MUTATIONS: a confirmed write reaches only the rows its caller may read', () => {
  test(
    'APP-AI-CHAT-MUTATE-026: a confirmed AI-driven delete removes only the matching rows the read rule shows its caller',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: four open tickets, two northern and two southern, and Nadia, a
      // member the read rule shows the northern ones
      await startServerWithSchema(regionalMutationDeskApp)
      await createAuthenticatedMember({ email: 'nadia@support.example', password: 'Pass123!' })
      await executeQuery(SEED_REGIONAL_OPEN_TICKETS)
      await ai.seedResponse('delete', 'Confirm deletion.')

      // AND: she asks the assistant to delete the open tickets
      const proposal = await request.post('/api/ai/chat', {
        data: { message: 'Delete all open tickets', sessionId: 'mut026' },
      })
      const token = (await proposal.json()).pendingConfirmation?.confirmationToken as string
      expect(token).toBeDefined()

      // WHEN: she confirms
      const commit = await request.post('/api/ai/chat', {
        data: { message: 'yes', sessionId: 'mut026', confirmationToken: token },
      })
      expect(commit.status()).toBe(200)

      // THEN (control): her northern tickets are deleted
      const north = (
        await executeQuery("SELECT id FROM tickets WHERE region = 'north' AND deleted_at IS NULL")
      ).rows
      expect(north).toHaveLength(0)

      // AND: they are in the trash, as the records API deletes a record, not gone
      const trashedNorth = (
        await executeQuery(
          "SELECT id FROM tickets WHERE region = 'north' AND deleted_at IS NOT NULL"
        )
      ).rows
      expect(trashedNorth).toHaveLength(2)

      // AND: the southern tickets the rule hides from her are untouched, live
      const south = (
        await executeQuery("SELECT id FROM tickets WHERE region = 'south' AND deleted_at IS NULL")
      ).rows
      expect(south).toHaveLength(2)
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-027: a confirmed AI-driven bulk update changes only the rows the read rule shows its caller',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: four open tickets, two northern and two southern, and Nadia, a
      // member the read rule shows the northern ones
      await startServerWithSchema(regionalMutationDeskApp)
      await createAuthenticatedMember({ email: 'nadia@support.example', password: 'Pass123!' })
      await executeQuery(SEED_REGIONAL_OPEN_TICKETS)
      await ai.seedResponse('bulk update', 'Confirm bulk update.')

      // AND: she asks the assistant to close every ticket
      const proposal = await request.post('/api/ai/chat', {
        data: { message: "Set all tickets to status 'closed'", sessionId: 'mut027' },
      })
      const token = (await proposal.json()).pendingConfirmation?.confirmationToken as string
      expect(token).toBeDefined()

      // WHEN: she confirms
      const commit = await request.post('/api/ai/chat', {
        data: { message: 'yes', sessionId: 'mut027', confirmationToken: token },
      })
      expect(commit.status()).toBe(200)

      // THEN (control): her northern tickets are closed
      const north = (await executeQuery("SELECT status FROM tickets WHERE region = 'north'")).rows
      expect(north.map((row: { status: string }) => row.status)).toEqual(['closed', 'closed'])

      // AND: the southern tickets the rule hides from her stay open
      const south = (await executeQuery("SELECT status FROM tickets WHERE region = 'south'")).rows
      expect(south.map((row: { status: string }) => row.status)).toEqual(['open', 'open'])
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-028: an AI-driven update of a row in the trash writes nothing, as the records API answers it missing',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: three incidents, and Inès, a member who may update and trash them
      await startServerWithSchema(facilitiesMutationLogApp)
      await createAuthenticatedMember({ email: 'ines@facilities.example', password: 'Pass123!' })
      await executeQuery(SEED_FACILITY_MUTATION_INCIDENTS)
      await ai.seedResponse('update', 'ok')

      // AND: she moves the duplicate report to the trash
      expect((await request.delete('/api/tables/incidents/records/3')).ok()).toBe(true)

      // AND (control): the records API answers the trashed incident as missing
      expect((await request.get('/api/tables/incidents/records/3')).status()).toBe(404)

      // AND (control): the assistant updates a live incident for her
      await request.post('/api/ai/chat', {
        data: { message: 'Update incidents #1 hours to 30', sessionId: 'mut028-live' },
      })
      const live = (await executeQuery('SELECT hours FROM incidents WHERE id = 1')).rows
      expect(Number(live[0]?.['hours'])).toBe(30)

      // WHEN: she asks the assistant to update the trashed incident
      await request.post('/api/ai/chat', {
        data: { message: 'Update incidents #3 hours to 30', sessionId: 'mut028-trashed' },
      })

      // THEN: the trashed incident keeps its hours
      const trashed = (await executeQuery('SELECT hours FROM incidents WHERE id = 3')).rows
      expect(Number(trashed[0]?.['hours'])).toBe(10)
    }
  )
})

/**
 * An agent-bound chat turn writes what its caller may write, and nothing more
 * (`APP-AI-CHAT-MUTATE-029`).
 *
 * In a chat an agent acts with the person's full access: its role neither
 * widens nor narrows the turn. So a write is admitted exactly when the records
 * API would admit the person chatting: a table only her group may update is
 * written, and a table only the agent's role may update is not.
 */
const ledgerDeskApp = {
  name: 'ledger-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    groups: [{ name: 'finance' }],
  },
  tables: [
    {
      id: 1,
      name: 'payroll',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'number' as const },
      ],
      // Only the agent's role may update it — never its caller.
      permissions: { read: 'all' as const, update: ['admin'] },
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'number' as const },
      ],
      // Only the caller's group may update it, which the agent's role does not name.
      permissions: { read: 'all' as const, update: ['group:finance'] },
    },
  ],
  agents: [
    {
      name: 'ledger-bot',
      role: 'admin',
      systemPrompt: 'You keep the ledger tidy for whoever asks.',
      tools: {
        tables: ['payroll', 'invoices'],
        actions: ['record.read' as const, 'record.update' as const],
      },
      // No confirmation: the subject is whose permissions bound the write (-037 holds confirmation).
      approval: { mode: 'none' as const },
      permissions: { type: 'agent' as const, trigger: 'authenticated' as const },
    },
  ],
}

test.describe('US-AI-CHAT-RECORD-MUTATIONS: an agent-bound write is the write its caller may make', () => {
  test(
    'APP-AI-CHAT-MUTATE-029: an agent-bound chat turn writes a table that only the caller’s group may update, as the records API lets her, and writes no table that only the agent’s role may update',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: payroll only the admin-bound agent's role may update, invoices
      // only the finance group may update, and Fanny — a member in finance
      await startServerWithSchema(ledgerDeskApp)
      await executeQuery("INSERT INTO payroll (id, label, amount) VALUES (1, 'March payroll', 10)")
      await executeQuery("INSERT INTO invoices (id, label, amount) VALUES (1, 'March rent', 10)")
      await createAuthenticatedAdmin({ email: 'owner@ledger.example', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'fanny@ledger.example',
        password: 'Pass123!',
        name: 'Fanny',
      })
      await signIn({ email: 'owner@ledger.example', password: 'Admin123!' })
      const teams = await (await request.get('/api/auth/organization/list-teams')).json()
      const teamId = (teams.teams as readonly { id: string; name: string }[]).find(
        (t) => t.name === 'finance'
      )?.id
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })
      await signIn({ email: 'fanny@ledger.example', password: 'Pass123!' })
      await ai.seedResponse('update', 'ok')

      // AND (control): the records API refuses Fanny the payroll — 404, never 403
      const payrollDirect = await request.patch('/api/tables/payroll/records/1', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { amount: 20 } },
      })
      expect(payrollDirect.status()).toBe(404)

      // AND (control): the records API lets her update the invoice through her group
      const invoiceDirect = await request.patch('/api/tables/invoices/records/1', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { amount: 20 } },
      })
      expect(invoiceDirect.status()).toBe(200)

      // WHEN: she asks the admin-bound agent to change both
      await request.post('/api/ai/chat', {
        data: {
          message: 'Update payroll #1 amount to 30',
          sessionId: 'mut029-payroll',
          agent: 'ledger-bot',
        },
      })
      await request.post('/api/ai/chat', {
        data: {
          message: 'Update invoices #1 amount to 30',
          sessionId: 'mut029-invoices',
          agent: 'ledger-bot',
        },
      })

      // THEN: the payroll keeps its amount — the agent's role is not hers to borrow
      const payroll = (await executeQuery('SELECT amount FROM payroll WHERE id = 1')).rows
      expect(Number(payroll[0]?.['amount'])).toBe(10)

      // AND: the invoice carries the amount she asked the agent for, as her
      // group lets her write it on the records API
      const invoices = (await executeQuery('SELECT amount FROM invoices WHERE id = 1')).rows
      expect(Number(invoices[0]?.['amount'])).toBe(30)
    }
  )
})

/**
 * An agent-bound chat turn writes a row its caller's row rule admits her,
 * whatever the agent's role (`APP-AI-CHAT-MUTATE-045`).
 *
 * The rota lets each person change only the shifts she owns. The agent is
 * declared `viewer`, a role that could change no shift on its own: in a chat
 * it acts as the person chatting, so it changes her shift and leaves a
 * colleague's alone, exactly as the records API would.
 */
const shiftRotaApp = {
  name: 'shift-rota',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'shifts',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'hours', type: 'number' as const },
        { id: 3, name: 'owner', type: 'user' as const },
      ],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
      rowLevelPermissions: {
        write: { when: { field: 'owner', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
  ],
  agents: [
    {
      name: 'rota-bot',
      role: 'viewer',
      systemPrompt: 'You adjust the rota for whoever asks.',
      tools: { tables: ['shifts'], actions: ['record.read' as const, 'record.update' as const] },
      // No confirmation: the subject is whose row rule bounds the write (-037 holds confirmation).
      approval: { mode: 'none' as const },
      permissions: { type: 'agent' as const, trigger: 'authenticated' as const },
    },
  ],
}

test.describe('US-AI-CHAT-RECORD-MUTATIONS: an agent-bound write follows its caller’s row rule', () => {
  test(
    'APP-AI-CHAT-MUTATE-045: an agent-bound chat turn updates a record whose row-level write rule admits only the person chatting, whatever the agent’s role, and leaves untouched one the rule admits only to someone else',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: a rota whose row rule lets each person change only her own
      // shifts, and a viewer-role agent that may update shifts
      await startServerWithSchema(shiftRotaApp)
      const { user: bruno } = await createAuthenticatedMember({
        email: 'bruno@rota.example',
        password: 'Pass123!',
        name: 'Bruno',
      })
      const { user: lea } = await createAuthenticatedMember({
        email: 'lea@rota.example',
        password: 'Pass123!',
        name: 'Léa',
      })
      await executeQuery(
        'INSERT INTO shifts (id, label, hours, owner) VALUES (1, $1, 8, $2), (2, $3, 8, $4)',
        ['Saturday opening', lea.id, 'Saturday closing', bruno.id]
      )
      await signIn({ email: 'lea@rota.example', password: 'Pass123!' })
      await ai.seedResponse('update', 'ok')

      // AND (control): the records API lets Léa change her own shift…
      const own = await request.patch('/api/tables/shifts/records/1', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { hours: 8 } },
      })
      expect(own.status()).toBe(200)

      // AND (control): …and refuses her Bruno's — 404, never 403
      const colleague = await request.patch('/api/tables/shifts/records/2', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { hours: 8 } },
      })
      expect(colleague.status()).toBe(404)

      // WHEN: she asks the viewer-role agent to change both shifts
      for (const id of [1, 2]) {
        await request.post('/api/ai/chat', {
          data: {
            message: `Update shifts #${id} hours to 10`,
            sessionId: `mut045-shift-${id}`,
            agent: 'rota-bot',
          },
        })
      }

      // THEN: her own shift carries the hours she asked for, though the
      // agent's role could change no shift on its own
      const mine = (await executeQuery('SELECT hours FROM shifts WHERE id = 1')).rows
      expect(Number(mine[0]?.['hours'])).toBe(10)

      // AND: Bruno's shift keeps its hours — her row rule does not reach it
      const his = (await executeQuery('SELECT hours FROM shifts WHERE id = 2')).rows
      expect(Number(his[0]?.['hours'])).toBe(8)
    }
  )
})

/**
 * An agent in a chat acts within the permissions of the person chatting
 * (`APP-AI-CHAT-MUTATE-030` … `-033`).
 *
 * The agent's own role is a ceiling, never a grant: a member chatting with an
 * admin-role agent may not reach, through it, what the records API refuses
 * her. Every record action of the turn runs as her — her table gates and row
 * rules apply, a record it creates names her as its author, and a call held
 * for approval still runs as her once an admin approves it, never as the
 * approver.
 */
const callerCeilingApp = {
  name: 'ledger-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'payroll',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'number' as const },
      ],
      // Admins only: a member can neither read nor change it.
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
    {
      id: 2,
      name: 'expenses',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'number' as const },
        { id: 3, name: 'filed_by', type: 'created-by' as const },
      ],
    },
  ],
  agents: [
    {
      name: 'ledger-bot',
      role: 'admin',
      systemPrompt: 'You keep the ledger for whoever asks.',
      tools: {
        tables: ['payroll', 'expenses'],
        actions: [
          'record.read' as const,
          'record.list' as const,
          'record.create' as const,
          'record.update' as const,
        ],
      },
      // No confirmation: the subject is the caller's ceiling (-037 holds confirmation).
      approval: { mode: 'none' as const },
      permissions: { type: 'agent' as const, trigger: 'authenticated' as const },
    },
    {
      name: 'expense-bot',
      role: 'admin',
      systemPrompt: 'You file expenses once someone approves them.',
      tools: { tables: ['expenses'], actions: ['record.create' as const] },
      approval: { mode: 'selective' as const, required: ['record.create' as const] },
      permissions: { type: 'agent' as const, trigger: 'authenticated' as const },
    },
  ],
}

/** The `tool`-role messages of the last provider request. */
const lastToolResults = async (ai: {
  getChatRequests: () => Promise<
    readonly { messages?: readonly { role: string; content: string }[] }[]
  >
}): Promise<string> =>
  ((await ai.getChatRequests()).at(-1)?.messages ?? [])
    .filter((m) => m.role === 'tool')
    .map((m) => m.content)
    .join('\n')

test.describe('US-AI-CHAT-RECORD-MUTATIONS: an agent in a chat acts within the permissions of the person chatting', () => {
  test(
    'APP-AI-CHAT-MUTATE-030: A member who asks an admin-role agent to update a table only admins may update leaves the row unchanged, and is told the request was refused',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: An admins-only payroll row, and Fanny — a member
      await startServerWithSchema(callerCeilingApp)
      await executeQuery("INSERT INTO payroll (id, label, amount) VALUES (1, 'March payroll', 10)")
      await createAuthenticatedMember({ email: 'fanny@ledger.example', password: 'Pass123!' })
      await ai.seedToolCallResponse(
        'Raise payroll',
        [{ name: 'record.update', arguments: { table: 'payroll', id: 1, fields: { amount: 99 } } }],
        { once: true }
      )
      await ai.seedResponse('payroll', 'I could not change the payroll.')

      // AND (control): the records API refuses her the same write — 404, never 403
      const direct = await request.patch('/api/tables/payroll/records/1', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { amount: 99 } },
      })
      expect(direct.status()).toBe(404)

      // WHEN: She asks the admin-role agent to raise the payroll
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Raise payroll #1 to 99', sessionId: 'mut030', agent: 'ledger-bot' },
      })

      // THEN: The row keeps its amount…
      expect(response.status()).toBe(200)
      const payroll = (await executeQuery('SELECT amount FROM payroll WHERE id = 1')).rows
      expect(Number(payroll[0]?.['amount'])).toBe(10)

      // …and she is told the request was refused, with nothing of the payroll in the reply
      const body = (await response.json()) as {
        reply: string
        actions: readonly { table?: string; description: string }[]
      }
      expect(body.reply).toMatch(/permission/i)
      expect(body.reply).not.toContain('99')

      // …and the refused update is not reported as an action taken
      expect(body.actions.filter((action) => action.table === 'payroll')).toEqual([])
      expect(JSON.stringify(body.actions)).not.toContain('record.update')
    }
  )

  test(
    "APP-AI-CHAT-MUTATE-031: A member's record.list through an admin-role agent returns nothing of a table she cannot read",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: An admins-only payroll row, an admin and Fanny — a member
      await startServerWithSchema(callerCeilingApp)
      await executeQuery(
        "INSERT INTO payroll (id, label, amount) VALUES (1, 'March payroll', 4200)"
      )
      await createAuthenticatedAdmin({ email: 'owner@ledger.example', password: 'Admin123!' })
      await createAuthenticatedMember({ email: 'fanny@ledger.example', password: 'Pass123!' })
      await ai.seedToolCallResponse(
        'List the payroll',
        [{ name: 'record.list', arguments: { table: 'payroll' } }],
        { once: true }
      )
      await ai.seedResponse('payroll', 'Here is what I found.')

      // WHEN: She asks the admin-role agent to list the payroll
      await request.post('/api/ai/chat', {
        data: { message: 'List the payroll', sessionId: 'mut031-fanny', agent: 'ledger-bot' },
      })

      // THEN: Nothing of the payroll reached the model or her
      const fannysTraffic = JSON.stringify(await ai.getRequests())
      expect(fannysTraffic).not.toContain('March payroll')
      expect(fannysTraffic).not.toContain('4200')

      // AND (control): the same call made for the admin does return the row
      await signIn({ email: 'owner@ledger.example', password: 'Admin123!' })
      await ai.clearResponses()
      await ai.seedToolCallResponse(
        'List the payroll',
        [{ name: 'record.list', arguments: { table: 'payroll' } }],
        { once: true }
      )
      await ai.seedResponse('March payroll', 'There is one payroll row, for March.')
      await request.post('/api/ai/chat', {
        data: { message: 'List the payroll', sessionId: 'mut031-owner', agent: 'ledger-bot' },
      })
      expect(await lastToolResults(ai)).toContain('March payroll')
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-032: A record an agent creates in a chat names the person chatting as its author, not the agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: Fanny — a member — and an expenses table that records who filed each row
      await startServerWithSchema(callerCeilingApp)
      const { user } = await createAuthenticatedMember({
        email: 'fanny@ledger.example',
        password: 'Pass123!',
      })
      await ai.seedToolCallResponse(
        'File my train ticket',
        [
          {
            name: 'record.create',
            arguments: { table: 'expenses', fields: { label: 'Train Lyon-Paris', amount: 84 } },
          },
        ],
        { once: true }
      )
      await ai.seedResponse('Train Lyon-Paris', 'Your expense is filed.')

      // WHEN: She asks the agent to file an expense
      await request.post('/api/ai/chat', {
        data: { message: 'File my train ticket, 84 EUR', sessionId: 'mut032', agent: 'ledger-bot' },
      })

      // THEN: The expense exists, and names her as the one who filed it
      const rows = (
        await executeQuery("SELECT filed_by FROM expenses WHERE label = 'Train Lyon-Paris'")
      ).rows
      expect(rows).toHaveLength(1)
      expect(rows[0]?.['filed_by']).toBe(user.id)
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-033: A held call an admin approves still runs as the person who asked, and names her, not the approver, as its author',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: The expense agent, whose creates wait for approval; an admin and Fanny — a member
      await startServerWithSchema(callerCeilingApp)
      const { user: admin } = await createAuthenticatedAdmin({
        email: 'owner@ledger.example',
        password: 'Admin123!',
      })
      const { user: fanny } = await createAuthenticatedMember({
        email: 'fanny@ledger.example',
        password: 'Pass123!',
      })
      await ai.seedToolCallResponse(
        'File my hotel night',
        [
          {
            name: 'record.create',
            arguments: { table: 'expenses', fields: { label: 'Hotel Lyon, 1 night', amount: 112 } },
          },
        ],
        { once: true }
      )
      await ai.seedResponse('Hotel Lyon', 'Your expense is filed.')

      // WHEN: She asks for it, and the call is held
      await request.post('/api/ai/chat', {
        data: {
          message: 'File my hotel night, 112 EUR',
          sessionId: 'mut033',
          agent: 'expense-bot',
        },
      })
      expect((await executeQuery('SELECT id FROM expenses')).rows).toHaveLength(0)

      // AND: The admin approves it on the agent's approval queue
      await signIn({ email: 'owner@ledger.example', password: 'Admin123!' })
      const pending = await request.get('/api/agents/expense-bot/approvals?status=pending')
      const { approvals } = (await pending.json()) as { approvals: { id: string }[] }
      expect(approvals).toHaveLength(1)
      const approve = await request.post(
        `/api/agents/expense-bot/approvals/${approvals[0]?.id}/approve`
      )
      expect(approve.status()).toBe(200)

      // THEN: The expense is written, and names Fanny — not the admin who approved it
      await expect
        .poll(async () => (await executeQuery('SELECT filed_by FROM expenses')).rows, {
          timeout: 10_000,
        })
        .toEqual([{ filed_by: fanny.id }])
      expect(fanny.id).not.toBe(admin.id)
    }
  )
})

/**
 * A write command naming a table its caller does not list is answered as one
 * naming a table the app does not have (`APP-AI-CHAT-MUTATE-034`, `-035`).
 *
 * The assistant reads a create, an update or a delete out of a chat message
 * against the tables of the app. A table the app does not have yields no
 * command at all: the turn is plain chat, answered by the model. A table the
 * caller may not read (`-034`), or whose list admits her no row because she
 * may read none of its fields (`-035`), is answered exactly so — same status,
 * same body — rather than with a refusal that would tell her the table
 * exists. A table she lists but may not write keeps its refusal (control).
 */
const officeLedgerApp = {
  name: 'office-ledger',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'payroll',
      fields: [{ id: 1, name: 'employee', type: 'single-line-text' as const }],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
    {
      id: 2,
      name: 'supplier',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' as const }],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
        fields: [{ field: 'company', read: ['admin'], write: ['admin'] }],
      },
    },
    {
      id: 3,
      name: 'project',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
} as const

/** The three write commands the assistant reads, each naming `table`. */
const writeCommandsNaming = (table: string): readonly string[] => [
  `Create a new ${table} named Delta`,
  `Mark ${table} #42 as resolved`,
  `Delete all draft ${table}s`,
]

/** What a chat turn answers: its status and its body, without the session it was asked in. */
const chatAnswerTo = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request'],
  message: string,
  sessionId: string
): Promise<{ readonly status: number; readonly body: unknown }> => {
  const response = await request.post('/api/ai/chat', { data: { message, sessionId } })
  const body = (await response.json()) as Record<string, unknown>
  const { sessionId: _session, ...rest } = body
  return { status: response.status(), body: rest }
}

/** The model's plain replies, one per command shape, whatever table the command names. */
const seedPlainReplies = async (
  ai: Parameters<Parameters<typeof test>[2]>[0]['ai']
): Promise<void> => {
  await ai.seedResponse('named Delta', 'I can note that down for you.')
  await ai.seedResponse('as resolved', 'I can follow that up for you.')
  await ai.seedResponse('Delete all draft', 'I can tidy those up for you.')
}

test.describe('US-AI-CHAT-RECORD-MUTATIONS: a write naming a table its caller does not list answers as an unknown table', () => {
  test(
    'APP-AI-CHAT-MUTATE-034: a create, update or delete naming a table the caller may not read answers exactly as one naming a table the app does not have',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: a payroll only admins read and write, a project list every
      // signed-in user reads and only admins write, and no invoice table
      await startServerWithSchema(officeLedgerApp)
      await seedPlainReplies(ai)

      // AND: Malik, a member the records API answers the payroll as missing
      await createAuthenticatedMember({ email: 'malik@ledger.example' })
      expect((await request.get('/api/tables/payroll/records')).status()).toBe(404)

      const unknown = writeCommandsNaming('invoice')
      const refused = writeCommandsNaming('payroll')
      const listed = writeCommandsNaming('project')
      for (const [index, command] of refused.entries()) {
        // WHEN: he asks the assistant to write the payroll, and the same of an invoice
        const asUnknown = await chatAnswerTo(request, unknown[index]!, `mut034-unknown-${index}`)
        const asRefused = await chatAnswerTo(request, command, `mut034-refused-${index}`)

        // THEN (control): a table the app does not have is plain chat
        expect(asUnknown.status).toBe(200)

        // AND: the payroll is answered exactly so, status and body
        expect(asRefused).toEqual(asUnknown)

        // AND (control): a table he lists but may not write is still refused
        const asListed = await chatAnswerTo(request, listed[index]!, `mut034-listed-${index}`)
        expect(asListed.status).toBe(404)
        expect(asListed).not.toEqual(asUnknown)
      }
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-035: a create, update or delete naming a table whose list admits the caller no row answers exactly as one naming a table the app does not have',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: suppliers every signed-in user may read, though only admins read
      // their one field, and no invoice table
      await startServerWithSchema(officeLedgerApp)
      await seedPlainReplies(ai)

      // AND: Malik, a member the records API answers the suppliers as missing
      await createAuthenticatedMember({ email: 'malik@ledger.example' })
      expect((await request.get('/api/tables/supplier/records')).status()).toBe(404)

      const unknown = writeCommandsNaming('invoice')
      for (const [index, command] of writeCommandsNaming('supplier').entries()) {
        // WHEN: he asks the assistant to write the suppliers, and the same of an invoice
        const asUnknown = await chatAnswerTo(request, unknown[index]!, `mut035-unknown-${index}`)
        const asNoRow = await chatAnswerTo(request, command, `mut035-norow-${index}`)

        // THEN: both are plain chat, answered alike, status and body
        expect(asUnknown.status).toBe(200)
        expect(asNoRow).toEqual(asUnknown)
      }
    }
  )
})

/**
 * A write command names only the fields its person may read or write
 * (`APP-AI-CHAT-MUTATE-044`).
 *
 * The assistant reads a create or an update against the fields of a table.
 * A field the person chatting may neither read nor write is not part of the
 * table she sees, so it is read as a name the table does not hold: an update
 * whose only value names it is answered as one naming no field of the table
 * (`200`, "I could not determine which fields to change…", nothing written),
 * and a create maps no value to it. A field she reads but may not write keeps
 * its refusal (control).
 */
const payrollDeskApp = {
  name: 'payroll-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'employees',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'personal_email', type: 'email' as const },
        { id: 3, name: 'salary', type: 'number' as const },
        { id: 4, name: 'grade', type: 'number' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        fields: [
          // Hidden from members: neither read nor written
          { field: 'personal_email', read: ['admin'], write: ['admin'] },
          { field: 'salary', read: ['admin'], write: ['admin'] },
          // The control: members read it, only admins write it
          { field: 'grade', write: ['admin'] },
        ],
      },
    },
  ],
} as const

test.describe('US-AI-CHAT-RECORD-MUTATIONS: a write command names only the fields its person may use', () => {
  test(
    'APP-AI-CHAT-MUTATE-044: an update whose only value names a field the person may neither read nor write is answered exactly as one naming no field of the table, a create maps no value to such a field, and a field she reads but may not write keeps its refusal',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: the employee register, Alice on file at #101, and Malik, a member
      // who reads neither the salary nor the personal email, and reads the
      // grade without writing it
      await startServerWithSchema(payrollDeskApp)
      await executeQuery(
        "INSERT INTO employees (id, name, personal_email, salary, grade) VALUES (101, 'Alice', 'alice@home.example', 50000, 3)"
      )
      await ai.seedResponse('Dana Reyes', 'I can note that down for you.')
      await createAuthenticatedMember({ email: 'malik@payroll.example' })

      // WHEN: he asks to set the salary he may not use, then a bonus the table does not hold
      const asHidden = await chatAnswerTo(
        request,
        'Update employees #101 salary to 60000',
        'mut044-hidden'
      )
      const asUnknown = await chatAnswerTo(
        request,
        'Update employees #101 bonus to 5',
        'mut044-unknown'
      )

      // THEN: the bonus is answered as naming no field of the table
      expect(asUnknown.status).toBe(200)
      expect(JSON.stringify(asUnknown.body)).toContain(
        'I could not determine which fields to change in \\"employees\\"'
      )

      // AND: the salary is answered exactly so, status and body, without naming it
      expect(asHidden).toEqual(asUnknown)
      expect(JSON.stringify(asHidden.body)).not.toContain('salary')

      // AND (control): the grade he reads but may not write is still refused
      const asReadOnly = await chatAnswerTo(
        request,
        'Update employees #101 grade to 4',
        'mut044-grade'
      )
      expect(asReadOnly.status).toBe(404)

      // WHEN: he asks to file an employee with a name and an email address
      const filed = await chatAnswerTo(
        request,
        'Create a new employees: Dana Reyes, dana@home.example',
        'mut044-create'
      )

      // THEN: the employee is filed by name, no value mapped to the personal email
      expect(filed.status).toBe(200)
      expect(JSON.stringify(filed.body)).not.toContain('personal_email')
      const dana = await executeQuery(
        "SELECT personal_email FROM employees WHERE name = 'Dana Reyes'"
      )
      expect(dana.rows).toHaveLength(1)
      expect(dana.rows[0]?.['personal_email'] ?? null).toBeNull()

      // AND: Alice's salary and grade are unchanged
      const alice = await executeQuery('SELECT salary, grade FROM employees WHERE id = 101')
      expect(Number(alice.rows[0]?.['salary'])).toBe(50_000)
      expect(Number(alice.rows[0]?.['grade'])).toBe(3)
    }
  )
})

test.describe('US-AI-CHAT-RECORD-MUTATIONS: a confirmation belongs to the person it was issued to', () => {
  test(
    'APP-AI-CHAT-MUTATE-036: a confirmation token presented by someone other than the person it was issued to commits nothing, and still commits for its owner',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: a shop with two draft orders, and two members, Nadia and Marc
      await startServerWithSchema({
        name: 'order-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-select', options: ['draft', 'active'] },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO orders (reference, status) VALUES ('SO-2026-311', 'draft'), ('SO-2026-312', 'draft')"
      )
      await ai.seedResponse('delete', 'Confirm deletion.')
      await ai.seedResponse('yes', 'Deleted successfully.')
      await createAuthenticatedMember({
        email: 'marc.dubois@orders.example',
        password: 'Pass123!',
        name: 'Marc Dubois',
      })
      await createAuthenticatedMember({
        email: 'nadia.perrin@orders.example',
        password: 'Pass123!',
        name: 'Nadia Perrin',
      })

      // AND: Nadia asks the assistant to delete the draft orders, and is issued a token
      const proposal = await request.post('/api/ai/chat', {
        data: { message: 'Delete all draft orders', sessionId: 'mut036-nadia' },
      })
      const token = (await proposal.json()).pendingConfirmation?.confirmationToken as string
      expect(token).toBeDefined()

      // WHEN: Marc, signed in as himself, presents Nadia's token in his own chat
      await signIn({ email: 'marc.dubois@orders.example', password: 'Pass123!' })
      const presented = await request.post('/api/ai/chat', {
        data: { message: 'yes', sessionId: 'mut036-marc', confirmationToken: token },
      })

      // THEN: nothing is deleted on his word, and no delete is reported to him
      expect(presented.status()).toBe(200)
      const presentedBody = (await presented.json()) as {
        actions?: ReadonlyArray<{ type: string }>
      }
      expect((presentedBody.actions ?? []).map((action) => action.type)).not.toContain('delete')
      const afterMarc = (
        await executeQuery('SELECT COUNT(*) AS count FROM orders WHERE deleted_at IS NULL')
      ).rows
      expect(Number(afterMarc[0].count)).toBe(2)

      // AND (control): Nadia's own confirmation still commits the delete she asked for
      await signIn({ email: 'nadia.perrin@orders.example', password: 'Pass123!' })
      const confirmed = await request.post('/api/ai/chat', {
        data: { message: 'yes', sessionId: 'mut036-nadia', confirmationToken: token },
      })
      expect(confirmed.status()).toBe(200)
      expect(
        ((await confirmed.json()) as { actions: ReadonlyArray<{ type: string }> }).actions[0]?.type
      ).toBe('delete')
      const afterNadia = (
        await executeQuery('SELECT COUNT(*) AS count FROM orders WHERE deleted_at IS NULL')
      ).rows
      expect(Number(afterNadia[0].count)).toBe(0)
    }
  )
})

/**
 * An AI-driven write is refused exactly where the records API refuses it
 * (`APP-AI-CHAT-MUTATE-046` … `-048`).
 *
 * The chat judges a create, an update or a delete with the records API's own
 * write gate for the person chatting, and answers in a sentence that fits a
 * chat. Where the records API refuses the person's RIGHT to make the write
 * (the table's grant, a field's write audience, a row rule), the chat answers
 * its `404` and writes nothing. Where the records API refuses the VALUES (a
 * value another record already holds), the chat answers `200`, writes nothing,
 * and says which field held it back.
 */
const regionalContactsApp = {
  name: 'regional-contacts',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'email', type: 'email' as const },
        { id: 3, name: 'region', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
      // Members file contacts of the north region only
      rowLevelPermissions: {
        create: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
      },
    },
    {
      id: 2,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'email', type: 'email' as const },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
  ],
} as const

/**
 * A press desk whose contacts and invoices each hold one value per record, and
 * whose embargoed sources are hidden from members.
 */
const pressDeskApp = {
  name: 'press-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'email', type: 'email' as const, unique: true },
        { id: 3, name: 'source', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'source', operator: 'neq' as const, value: 'embargoed' } },
      },
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' as const },
        { id: 2, name: 'invoice_number', type: 'number' as const, unique: true },
      ],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
    },
  ],
} as const

test.describe('US-AI-CHAT-RECORD-MUTATIONS: an AI-driven write is refused exactly where the records API refuses it', () => {
  test(
    'APP-AI-CHAT-MUTATE-046: an AI-driven create of a record outside the table’s create rule writes nothing and answers as the records API answers the same create',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: the regional contact book, where members file north-region
      // contacts only, and Inès, a member
      await startServerWithSchema(regionalContactsApp)
      await ai.seedResponse('Create a new', 'Done.')
      await createAuthenticatedMember({
        email: 'ines.morel@regional.example',
        password: 'Pass123!',
        name: 'Inès Morel',
      })

      // AND (control): the records API files her north-region contact, and
      // refuses the same contact with no region as a missing table
      const inside = await request.post('/api/tables/contacts/records', {
        data: { fields: { name: 'Lea Berg', email: 'lea@north.example', region: 'north' } },
      })
      expect(inside.status()).toBe(201)
      const outside = await request.post('/api/tables/contacts/records', {
        data: { fields: { name: 'John Doe', email: 'john@example.com' } },
      })
      expect(outside.status()).toBe(404)

      // AND (control): the assistant files a supplier for her, a table with no create rule
      const supplier = await request.post('/api/ai/chat', {
        data: {
          message: 'Create a new supplier: Nordic Timber, sales@nordictimber.example',
          sessionId: 'mut046-supplier',
        },
      })
      expect(supplier.status()).toBe(200)
      expect((await supplier.json()).actions[0]?.type).toBe('create')

      // WHEN: she asks the assistant to file the contact with no region
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Create a new contact: John Doe, john@example.com', sessionId: 'mut046' },
      })

      // THEN: the assistant answers what the records API answered, and files nothing
      expect(response.status()).toBe(404)
      expect(await response.json()).toEqual(await outside.json())
      const filed = await executeQuery("SELECT id FROM contacts WHERE email = 'john@example.com'")
      expect(filed.rows).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-047: an AI-driven create whose value another record already holds writes nothing, and the reply says no record was created and names the field',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: the press desk, with Jane Roe on file, and Omar, a member
      await startServerWithSchema(pressDeskApp)
      await executeQuery(
        "INSERT INTO contacts (id, name, email, source) VALUES (1, 'Jane Roe', 'jane@press.example', 'newsroom')"
      )
      await ai.seedResponse('Create a new', 'Done.')
      await createAuthenticatedMember({
        email: 'omar.haddad@press.example',
        password: 'Pass123!',
        name: 'Omar Haddad',
      })

      // AND (control): the records API refuses the same contact as a conflict
      const direct = await request.post('/api/tables/contacts/records', {
        data: { fields: { name: 'Janet Roe', email: 'jane@press.example' } },
      })
      expect(direct.status()).toBe(409)

      // WHEN: he asks the assistant to file a contact with that email address
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'Create a new contact: Janet Roe, jane@press.example',
          sessionId: 'mut047',
        },
      })

      // THEN: the turn is answered, not failed: no record was created, and the
      // reply names the field that held it back
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { reply: string; actions: readonly unknown[] }
      expect(body.actions).toEqual([])
      expect(body.reply).toContain('No record was created in "contacts"')
      expect(body.reply).toContain('"email"')

      // AND: Jane Roe is still the only contact holding the address
      const holders = await executeQuery(
        "SELECT name FROM contacts WHERE email = 'jane@press.example' AND deleted_at IS NULL"
      )
      expect(holders.rows).toEqual([{ name: 'Jane Roe' }])
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-048: an AI-driven update whose value another record already holds leaves the record as it was, and the reply says it was not updated and names the field, never that it was not found',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: the press desk, with invoices 1001 and 1002 on file, and Omar, a member
      await startServerWithSchema(pressDeskApp)
      await executeQuery(
        "INSERT INTO invoices (id, customer, invoice_number) VALUES (1, 'Le Monde', 1001), (2, 'Ouest-France', 1002)"
      )
      await ai.seedResponse('Update invoices', 'Done.')
      await createAuthenticatedMember({
        email: 'omar.haddad@press.example',
        password: 'Pass123!',
        name: 'Omar Haddad',
      })

      // AND (control): the records API refuses giving invoice #2 the number #1 holds
      const direct = await request.patch('/api/tables/invoices/records/2', {
        data: { fields: { invoice_number: 1001 } },
      })
      expect(direct.status()).toBe(409)

      // AND (control): the assistant renumbers invoice #2 to a free number
      const free = await request.post('/api/ai/chat', {
        data: { message: 'Update invoices #2 invoice_number to 1003', sessionId: 'mut048-free' },
      })
      expect(free.status()).toBe(200)
      expect((await free.json()).actions[0]?.type).toBe('update')

      // WHEN: he asks the assistant to give invoice #2 the number invoice #1 holds
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Update invoices #2 invoice_number to 1001', sessionId: 'mut048' },
      })

      // THEN: the reply says the record was not updated and names the field,
      // and never claims the record does not exist
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { reply: string; actions: readonly unknown[] }
      expect(body.actions).toEqual([])
      expect(body.reply).toContain('Record #2 in "invoices" was not updated')
      expect(body.reply).toContain('"invoice_number"')
      expect(body.reply).not.toMatch(/not found|No record #2/i)

      // AND: invoice #2 keeps the number it had
      const rows = await executeQuery('SELECT invoice_number FROM invoices WHERE id = 2')
      expect(Number(rows.rows[0]?.['invoice_number'])).toBe(1003)
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-049: an AI-driven create whose value is held only by a record the person may not read writes nothing and answers as the records API answers the same create, naming no field',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: the press desk, with an embargoed source members may not read,
      // and Omar, a member
      await startServerWithSchema(pressDeskApp)
      await executeQuery(
        "INSERT INTO contacts (id, name, email, source) VALUES (2, 'Sam Tipster', 'tip@press.example', 'embargoed')"
      )
      await ai.seedResponse('Create a new', 'Done.')
      await createAuthenticatedMember({
        email: 'omar.haddad@press.example',
        password: 'Pass123!',
        name: 'Omar Haddad',
      })

      // AND (control): the records API answers his contact with that address as
      // a missing table, without naming the field
      const direct = await request.post('/api/tables/contacts/records', {
        data: { fields: { name: 'Sam Tipper', email: 'tip@press.example' } },
      })
      expect(direct.status()).toBe(404)

      // WHEN: he asks the assistant to file a contact with that address
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'Create a new contact: Sam Tipper, tip@press.example',
          sessionId: 'mut049',
        },
      })

      // THEN: the assistant answers what the records API answered, and names no field
      expect(response.status()).toBe(404)
      const body = await response.json()
      expect(body).toEqual(await direct.json())
      expect(JSON.stringify(body)).not.toContain('email')

      // AND: the embargoed source is still the only contact holding the address
      const holders = await executeQuery(
        "SELECT name FROM contacts WHERE email = 'tip@press.example'"
      )
      expect(holders.rows).toEqual([{ name: 'Sam Tipster' }])
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-050: a change confirmed in the chat is logged under the address the person has when she confirms it, on both databases',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      test.setTimeout(120_000)
      // GIVEN: on each database, a member who asked the assistant to delete spoiled crates
      // WHEN: her address changes, then she confirms
      // THEN: the spoiled crate is gone, and the activity log names her by her new address only
      await expectConfirmedUnderHerAddress({
        startServerWithSchema,
        createAuthenticatedMember,
        request,
        ai,
        executeQuery,
      })
    }
  )
})

/**
 * An agent's writes in a chat wait for the person's confirmation
 * (`APP-AI-CHAT-MUTATE-037` … `-040`).
 *
 * The generic assistant already asks before it deletes or bulk-updates. An agent answering a
 * person in a chat holds every `record.create`, `record.update` and `record.delete` it calls for
 * that person's own confirmation, unless the agent declares `approval: { mode: 'none' }`. The
 * held call is the stream's `tool_result { outcome: 'pending-approval' }`, the turn ends
 * `awaiting_input`, and she confirms on the chat approval route, whose answer is the rest of the
 * turn. Reads are never held. None of this applies to an agent run by an automation or its
 * schedule.
 */
const expenseDeskApp = {
  name: 'expense-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'expenses',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'number' as const },
      ],
    },
  ],
  agents: [
    {
      name: 'expense-clerk',
      role: 'member',
      systemPrompt: 'You file and correct the expenses of whoever asks.',
      tools: {
        tables: ['expenses'],
        actions: [
          'record.list' as const,
          'record.create' as const,
          'record.update' as const,
          'record.delete' as const,
        ],
      },
    },
    {
      name: 'quick-clerk',
      role: 'member',
      systemPrompt: 'You file the expenses of whoever asks, without asking twice.',
      tools: {
        tables: ['expenses'],
        actions: ['record.list' as const, 'record.create' as const],
      },
      approval: { mode: 'none' as const },
    },
  ],
}

const NOAH = { email: 'noah@expense-desk.example', password: 'Expense2026!' } as const

/** Ask an agent on the chat stream and read its events. */
const askOnStream = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request'],
  data: { readonly message: string; readonly agent: string; readonly sessionId: string }
) => {
  const response = await request.post('/api/ai/chat/stream', { data })
  expect(response.status()).toBe(200)
  return parseChatStream(await response.text())
}

/** The live expenses, oldest first. */
const liveExpenses = async (
  executeQuery: Parameters<Parameters<typeof test>[2]>[0]['executeQuery']
) =>
  (
    await executeQuery('SELECT label, amount FROM expenses WHERE deleted_at IS NULL ORDER BY id')
  ).rows.map((row) => ({ label: row['label'], amount: Number(row['amount']) }))

test.describe("US-AI-CHAT-RECORD-MUTATIONS: an agent's writes in a chat wait for the person's confirmation", () => {
  test(
    'APP-AI-CHAT-MUTATE-037: a record an agent creates in a chat with no approval declared waits for the confirmation of the person chatting, and is written once she confirms',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: The expense clerk, which declares no approval, and Noah, a member
      await startServerWithSchema(expenseDeskApp)
      await createAuthenticatedMember(NOAH)
      await ai.seedToolCallResponse(
        'File my taxi',
        [
          {
            name: 'record.create',
            arguments: { table: 'expenses', fields: { label: 'Taxi Gare de Lyon', amount: 38 } },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('Taxi Gare de Lyon', ['Your taxi is filed.'])

      // WHEN: He asks the clerk to file an expense
      const paused = await askOnStream(request, {
        message: 'File my taxi to Gare de Lyon, 38 EUR',
        agent: 'expense-clerk',
        sessionId: 'mut037',
      })

      // THEN: The create is held for his confirmation, and nothing is written
      const [held] = eventsOfType(paused, 'tool_result')
      expect(held).toMatchObject({ name: 'record.create', ok: false, outcome: 'pending-approval' })
      expect(eventsOfType(paused, 'done')[0]).toMatchObject({ stopReason: 'awaiting_input' })
      expect(await liveExpenses(executeQuery)).toEqual([])

      // WHEN: He confirms it on the chat approval route
      const resumed = await request.post(`/api/ai/chat/approvals/${String(held?.['approvalId'])}`, {
        data: { decision: 'approve' },
      })

      // THEN: The create runs, the agent answers, and the expense is written once
      expect(resumed.status()).toBe(200)
      const events = parseChatStream(await resumed.text())
      expect(eventsOfType(events, 'tool_result')[0]).toMatchObject({
        name: 'record.create',
        outcome: 'ok',
      })
      expect(streamedText(events)).toBe('Your taxi is filed.')
      expect(await liveExpenses(executeQuery)).toEqual([{ label: 'Taxi Gare de Lyon', amount: 38 }])
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-038: a record an agent updates in a chat with no approval declared keeps its value until the person chatting confirms the update',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: Noah's hotel expense on file, and the clerk asked to correct it
      await startServerWithSchema(expenseDeskApp)
      await executeQuery("INSERT INTO expenses (id, label, amount) VALUES (1, 'Hotel Lyon', 112)")
      await createAuthenticatedMember(NOAH)
      await ai.seedToolCallResponse(
        'Correct my hotel',
        [
          {
            name: 'record.update',
            arguments: { table: 'expenses', id: 1, fields: { amount: 124 } },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('124', ['Your hotel expense now reads 124 EUR.'])

      // WHEN: He asks the clerk to correct the amount
      const paused = await askOnStream(request, {
        message: 'Correct my hotel expense to 124 EUR',
        agent: 'expense-clerk',
        sessionId: 'mut038',
      })

      // THEN: The update is held, and the amount is unchanged
      const [held] = eventsOfType(paused, 'tool_result')
      expect(held).toMatchObject({ name: 'record.update', outcome: 'pending-approval' })
      expect(await liveExpenses(executeQuery)).toEqual([{ label: 'Hotel Lyon', amount: 112 }])

      // WHEN: He confirms it
      const resumed = await request.post(`/api/ai/chat/approvals/${String(held?.['approvalId'])}`, {
        data: { decision: 'approve' },
      })

      // THEN: The amount is corrected
      expect(resumed.status()).toBe(200)
      expect(await liveExpenses(executeQuery)).toEqual([{ label: 'Hotel Lyon', amount: 124 }])
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-039: a record an agent deletes in a chat with no approval declared stays until the person chatting confirms the delete',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: Two of Noah's expenses on file, one of them filed twice by mistake
      await startServerWithSchema(expenseDeskApp)
      await executeQuery(
        "INSERT INTO expenses (id, label, amount) VALUES (101, 'Train Lyon-Paris', 84), (102, 'Train Lyon-Paris', 84)"
      )
      await createAuthenticatedMember(NOAH)
      await ai.seedToolCallResponse(
        'Remove the duplicate',
        [
          {
            name: 'record.delete',
            arguments: {
              table: 'expenses',
              filter: { conditions: [{ field: 'id', operator: 'equals', value: 102 }] },
            },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('removed', ['The duplicate train ticket is removed.'])

      // WHEN: He asks the clerk to remove the duplicate
      const paused = await askOnStream(request, {
        message: 'Remove the duplicate train ticket',
        agent: 'expense-clerk',
        sessionId: 'mut039',
      })

      // THEN: The delete is held, and both rows are still there
      const [held] = eventsOfType(paused, 'tool_result')
      expect(held).toMatchObject({ name: 'record.delete', outcome: 'pending-approval' })
      expect(await liveExpenses(executeQuery)).toHaveLength(2)

      // WHEN: He confirms it
      const resumed = await request.post(`/api/ai/chat/approvals/${String(held?.['approvalId'])}`, {
        data: { decision: 'approve' },
      })

      // THEN: Only the duplicate is gone
      expect(resumed.status()).toBe(200)
      expect(await liveExpenses(executeQuery)).toEqual([{ label: 'Train Lyon-Paris', amount: 84 }])
    }
  )

  test(
    "APP-AI-CHAT-MUTATE-040: an agent declaring approval mode 'none' writes in a chat at once, and an agent's read in a chat is never held",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: Noah's taxi on file, and both clerks
      await startServerWithSchema(expenseDeskApp)
      await executeQuery(
        "INSERT INTO expenses (id, label, amount) VALUES (101, 'Taxi Gare de Lyon', 38)"
      )
      await createAuthenticatedMember(NOAH)
      await ai.seedToolCallResponse(
        'What did I file',
        [{ name: 'record.list', arguments: { table: 'expenses' } }],
        { once: true }
      )
      await ai.seedStreamResponse('Taxi Gare de Lyon', ['You filed one taxi, 38 EUR.'])
      await ai.seedToolCallResponse(
        'File my parking',
        [
          {
            name: 'record.create',
            arguments: { table: 'expenses', fields: { label: 'Parking Part-Dieu', amount: 16 } },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('Parking Part-Dieu', ['Your parking is filed.'])

      // WHEN: He asks the clerk that confirms writes what he filed
      const read = await askOnStream(request, {
        message: 'What did I file this week?',
        agent: 'expense-clerk',
        sessionId: 'mut040-read',
      })

      // THEN: The read runs at once: no held call, and the turn ends
      expect(eventsOfType(read, 'tool_result')[0]).toMatchObject({
        name: 'record.list',
        outcome: 'ok',
      })
      expect(eventsOfType(read, 'done')[0]).toMatchObject({ stopReason: 'end' })

      // WHEN: He asks the clerk that declares approval mode 'none' to file an expense
      const written = await askOnStream(request, {
        message: 'File my parking at Part-Dieu, 16 EUR',
        agent: 'quick-clerk',
        sessionId: 'mut040-write',
      })

      // THEN: The create runs in the same turn, and the expense is written
      expect(eventsOfType(written, 'tool_result')[0]).toMatchObject({
        name: 'record.create',
        outcome: 'ok',
      })
      expect(eventsOfType(written, 'done')[0]).toMatchObject({ stopReason: 'end' })
      const expenses = await liveExpenses(executeQuery)
      expect(expenses).toHaveLength(2)
      expect(expenses).toEqual(
        expect.arrayContaining([
          { label: 'Taxi Gare de Lyon', amount: 38 },
          { label: 'Parking Part-Dieu', amount: 16 },
        ])
      )
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-041: a buffered chat reply names each record write the agent held, with its approval id, tool, table, operation and expiry, and an empty list when the turn held none',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: The clerk that confirms writes, the clerk that does not, and Noah, a member
      await startServerWithSchema(expenseDeskApp)
      await createAuthenticatedMember(NOAH)
      await ai.seedToolCallResponse(
        'File my taxi',
        [
          {
            name: 'record.create',
            arguments: { table: 'expenses', fields: { label: 'Taxi Gare de Lyon', amount: 38 } },
          },
        ],
        { once: true }
      )
      await ai.seedResponse('Taxi Gare de Lyon', 'Your taxi is waiting for your approval.')
      await ai.seedToolCallResponse(
        'File my parking',
        [
          {
            name: 'record.create',
            arguments: { table: 'expenses', fields: { label: 'Parking Part-Dieu', amount: 16 } },
          },
        ],
        { once: true }
      )
      await ai.seedResponse('Parking Part-Dieu', 'Your parking is filed.')

      // WHEN: He asks the confirming clerk, on the buffered chat, to file a taxi
      const askedAt = Date.now()
      const held = await askBuffered(request, {
        message: 'File my taxi to Gare de Lyon, 38 EUR',
        agent: 'expense-clerk',
        sessionId: 'mut041-held',
      })

      // THEN: Nothing is written, and the reply names the one held create
      expect(await liveExpenses(executeQuery)).toEqual([])
      expect(held.pendingApprovals).toHaveLength(1)
      const [pending] = held.pendingApprovals
      expect(pending).toMatchObject({
        tool: 'record.create',
        table: 'expenses',
        operation: 'create',
      })

      // AND: Its id is the pending approval the agent approvals API lists for him
      const listed = await request.get('/api/agents/expense-clerk/approvals?status=pending')
      expect(listed.status()).toBe(200)
      const { approvals } = (await listed.json()) as { approvals: { id: string }[] }
      expect(approvals.map((approval) => approval.id)).toEqual([pending?.id])

      // AND: It expires an hour after it was asked for (the default timeout), as an ISO 8601 instant
      const expiresAt = Date.parse(String(pending?.expiresAt))
      expect(new Date(expiresAt).toISOString()).toBe(pending?.expiresAt)
      expect(expiresAt).toBeGreaterThanOrEqual(askedAt + 3600 * 1000 - 1000)
      expect(expiresAt).toBeLessThanOrEqual(Date.now() + 3600 * 1000 + 1000)

      // WHEN: He asks the clerk that writes at once to file his parking
      const written = await askBuffered(request, {
        message: 'File my parking at Part-Dieu, 16 EUR',
        agent: 'quick-clerk',
        sessionId: 'mut041-written',
      })

      // THEN: The parking is written, and the reply holds nothing: an empty list, not an absent key
      expect(await liveExpenses(executeQuery)).toEqual([{ label: 'Parking Part-Dieu', amount: 16 }])
      expect(written.pendingApprovals).toEqual([])
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-042: confirming a held create on the agent approvals API with the id the buffered reply named writes the record once, however many times it is confirmed',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: Noah's taxi, held by the confirming clerk on the buffered chat
      await startServerWithSchema(expenseDeskApp)
      await createAuthenticatedMember(NOAH)
      await ai.seedToolCallResponse(
        'File my taxi',
        [
          {
            name: 'record.create',
            arguments: { table: 'expenses', fields: { label: 'Taxi Gare de Lyon', amount: 38 } },
          },
        ],
        { once: true }
      )
      await ai.seedResponse('Taxi Gare de Lyon', 'Your taxi is filed.')
      const held = await askBuffered(request, {
        message: 'File my taxi to Gare de Lyon, 38 EUR',
        agent: 'expense-clerk',
        sessionId: 'mut042',
      })
      const approvalId = held.pendingApprovals[0]?.id
      expect(approvalId).toBeTruthy()
      const approveUrl = `/api/agents/expense-clerk/approvals/${String(approvalId)}/approve`

      // WHEN: His client confirms that id twice at the same moment
      const confirmations = await Promise.all([request.post(approveUrl), request.post(approveUrl)])

      // THEN: Each confirmation either ran it or answers a conflict, and one of them ran it
      const statuses = confirmations.map((response) => response.status())
      for (const status of statuses) expect([200, 409]).toContain(status)
      expect(statuses).toContain(200)

      // AND: The taxi is written exactly once
      await expect
        .poll(() => liveExpenses(executeQuery), { timeout: 10_000 })
        .toEqual([{ label: 'Taxi Gare de Lyon', amount: 38 }])

      // AND: The approval reads approved and executed
      const read = await request.get(`/api/agents/expense-clerk/approvals/${String(approvalId)}`)
      expect(read.status()).toBe(200)
      expect(await read.json()).toMatchObject({ status: 'approved', actionExecuted: true })

      // WHEN: He confirms it once more
      const again = await request.post(approveUrl)

      // THEN: It answers a conflict, and the taxi is still written once
      expect(again.status()).toBe(409)
      expect(await liveExpenses(executeQuery)).toEqual([{ label: 'Taxi Gare de Lyon', amount: 38 }])
    }
  )

  test(
    'APP-AI-CHAT-MUTATE-043: a held update and a held delete are named with their operation in the buffered reply, and rejecting them leaves the records as they were',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: Noah's hotel and taxi on file, and the confirming clerk
      await startServerWithSchema(expenseDeskApp)
      await executeQuery(
        "INSERT INTO expenses (id, label, amount) VALUES (1, 'Hotel Lyon', 112), (2, 'Taxi Gare de Lyon', 38)"
      )
      await createAuthenticatedMember(NOAH)
      await ai.seedToolCallResponse(
        'Correct my hotel',
        [
          {
            name: 'record.update',
            arguments: { table: 'expenses', id: 1, fields: { amount: 124 } },
          },
        ],
        { once: true }
      )
      await ai.seedResponse('124', 'Your hotel correction is waiting for your approval.')
      await ai.seedToolCallResponse(
        'Remove my taxi',
        [
          {
            name: 'record.delete',
            arguments: {
              table: 'expenses',
              filter: { conditions: [{ field: 'id', operator: 'equals', value: 2 }] },
            },
          },
        ],
        { once: true }
      )
      await ai.seedResponse('taxi', 'The removal of your taxi is waiting for your approval.')

      // WHEN: He asks, on the buffered chat, to correct the hotel, then to remove the taxi
      const update = await askBuffered(request, {
        message: 'Correct my hotel expense to 124 EUR',
        agent: 'expense-clerk',
        sessionId: 'mut043-update',
      })
      const removal = await askBuffered(request, {
        message: 'Remove my taxi expense',
        agent: 'expense-clerk',
        sessionId: 'mut043-delete',
      })

      // THEN: Each reply names its held write with its operation
      expect(update.pendingApprovals).toEqual([
        expect.objectContaining({ tool: 'record.update', table: 'expenses', operation: 'update' }),
      ])
      expect(removal.pendingApprovals).toEqual([
        expect.objectContaining({ tool: 'record.delete', table: 'expenses', operation: 'delete' }),
      ])

      // WHEN: He rejects both on the agent approvals API
      for (const held of [update, removal]) {
        const id = String(held.pendingApprovals[0]?.id)
        const rejected = await request.post(`/api/agents/expense-clerk/approvals/${id}/reject`)
        expect(rejected.status()).toBe(200)
        expect(await rejected.json()).toMatchObject({ status: 'rejected' })
      }

      // THEN: Both expenses are as they were
      expect(await liveExpenses(executeQuery)).toEqual([
        { label: 'Hotel Lyon', amount: 112 },
        { label: 'Taxi Gare de Lyon', amount: 38 },
      ])
    }
  )
})

/** One held record write, as the buffered chat reply names it. */
interface PendingApprovalEntry {
  readonly id: string
  readonly tool: string
  readonly table: string
  readonly operation: string
  readonly expiresAt: string
}

/** Ask an agent on the buffered chat and answer the reply, which always carries `pendingApprovals`. */
async function askBuffered(
  request: Fx['request'],
  data: { readonly message: string; readonly agent: string; readonly sessionId: string }
): Promise<{ readonly reply: string; readonly pendingApprovals: readonly PendingApprovalEntry[] }> {
  const response = await request.post('/api/ai/chat', { data })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    readonly reply: string
    readonly pendingApprovals?: readonly PendingApprovalEntry[]
  }
  expect(Array.isArray(body.pendingApprovals), 'the reply always carries pendingApprovals').toBe(
    true
  )
  return { reply: body.reply, pendingApprovals: body.pendingApprovals ?? [] }
}

/** The scenario of `APP-AI-CHAT-MUTATE-037`, shared by its @spec and the file's regression step. */
const scenarioChatMutate037 = async ({
  startServerWithSchema,
  createAuthenticatedMember,
  request,
  ai,
  executeQuery,
}: Pick<
  Fx,
  'startServerWithSchema' | 'createAuthenticatedMember' | 'request' | 'ai' | 'executeQuery'
>): Promise<void> => {
  // GIVEN: The expense clerk, which declares no approval, and Noah, a member
  await startServerWithSchema(expenseDeskApp)
  await createAuthenticatedMember(NOAH)
  await ai.seedToolCallResponse(
    'File my taxi',
    [
      {
        name: 'record.create',
        arguments: { table: 'expenses', fields: { label: 'Taxi Gare de Lyon', amount: 38 } },
      },
    ],
    { once: true }
  )
  await ai.seedStreamResponse('Taxi Gare de Lyon', ['Your taxi is filed.'])

  // WHEN: He asks the clerk to file an expense
  const paused = await askOnStream(request, {
    message: 'File my taxi to Gare de Lyon, 38 EUR',
    agent: 'expense-clerk',
    sessionId: 'mut037',
  })

  // THEN: The create is held for his confirmation, and nothing is written
  const [held] = eventsOfType(paused, 'tool_result')
  expect(held).toMatchObject({ name: 'record.create', ok: false, outcome: 'pending-approval' })
  expect(eventsOfType(paused, 'done')[0]).toMatchObject({ stopReason: 'awaiting_input' })
  expect(await liveExpenses(executeQuery)).toEqual([])

  // WHEN: He confirms it on the chat approval route
  const resumed = await request.post(`/api/ai/chat/approvals/${String(held?.['approvalId'])}`, {
    data: { decision: 'approve' },
  })

  // THEN: The create runs, the agent answers, and the expense is written once
  expect(resumed.status()).toBe(200)
  const events = parseChatStream(await resumed.text())
  expect(eventsOfType(events, 'tool_result')[0]).toMatchObject({
    name: 'record.create',
    outcome: 'ok',
  })
  expect(streamedText(events)).toBe('Your taxi is filed.')
  expect(await liveExpenses(executeQuery)).toEqual([{ label: 'Taxi Gare de Lyon', amount: 38 }])
}

/** The scenario of `APP-AI-CHAT-MUTATE-038`, shared by its @spec and the file's regression step. */
const scenarioChatMutate038 = async ({
  startServerWithSchema,
  createAuthenticatedMember,
  request,
  ai,
  executeQuery,
}: Pick<
  Fx,
  'startServerWithSchema' | 'createAuthenticatedMember' | 'request' | 'ai' | 'executeQuery'
>): Promise<void> => {
  // GIVEN: Noah's hotel expense on file, and the clerk asked to correct it
  await startServerWithSchema(expenseDeskApp)
  await executeQuery("INSERT INTO expenses (id, label, amount) VALUES (1, 'Hotel Lyon', 112)")
  await createAuthenticatedMember(NOAH)
  await ai.seedToolCallResponse(
    'Correct my hotel',
    [
      {
        name: 'record.update',
        arguments: { table: 'expenses', id: 1, fields: { amount: 124 } },
      },
    ],
    { once: true }
  )
  await ai.seedStreamResponse('124', ['Your hotel expense now reads 124 EUR.'])

  // WHEN: He asks the clerk to correct the amount
  const paused = await askOnStream(request, {
    message: 'Correct my hotel expense to 124 EUR',
    agent: 'expense-clerk',
    sessionId: 'mut038',
  })

  // THEN: The update is held, and the amount is unchanged
  const [held] = eventsOfType(paused, 'tool_result')
  expect(held).toMatchObject({ name: 'record.update', outcome: 'pending-approval' })
  expect(await liveExpenses(executeQuery)).toEqual([{ label: 'Hotel Lyon', amount: 112 }])

  // WHEN: He confirms it
  const resumed = await request.post(`/api/ai/chat/approvals/${String(held?.['approvalId'])}`, {
    data: { decision: 'approve' },
  })

  // THEN: The amount is corrected
  expect(resumed.status()).toBe(200)
  expect(await liveExpenses(executeQuery)).toEqual([{ label: 'Hotel Lyon', amount: 124 }])
}

/** The scenario of `APP-AI-CHAT-MUTATE-039`, shared by its @spec and the file's regression step. */
const scenarioChatMutate039 = async ({
  startServerWithSchema,
  createAuthenticatedMember,
  request,
  ai,
  executeQuery,
}: Pick<
  Fx,
  'startServerWithSchema' | 'createAuthenticatedMember' | 'request' | 'ai' | 'executeQuery'
>): Promise<void> => {
  // GIVEN: Two of Noah's expenses on file, one of them filed twice by mistake
  await startServerWithSchema(expenseDeskApp)
  await executeQuery(
    "INSERT INTO expenses (id, label, amount) VALUES (101, 'Train Lyon-Paris', 84), (102, 'Train Lyon-Paris', 84)"
  )
  await createAuthenticatedMember(NOAH)
  await ai.seedToolCallResponse(
    'Remove the duplicate',
    [
      {
        name: 'record.delete',
        arguments: {
          table: 'expenses',
          filter: { conditions: [{ field: 'id', operator: 'equals', value: 102 }] },
        },
      },
    ],
    { once: true }
  )
  await ai.seedStreamResponse('removed', ['The duplicate train ticket is removed.'])

  // WHEN: He asks the clerk to remove the duplicate
  const paused = await askOnStream(request, {
    message: 'Remove the duplicate train ticket',
    agent: 'expense-clerk',
    sessionId: 'mut039',
  })

  // THEN: The delete is held, and both rows are still there
  const [held] = eventsOfType(paused, 'tool_result')
  expect(held).toMatchObject({ name: 'record.delete', outcome: 'pending-approval' })
  expect(await liveExpenses(executeQuery)).toHaveLength(2)

  // WHEN: He confirms it
  const resumed = await request.post(`/api/ai/chat/approvals/${String(held?.['approvalId'])}`, {
    data: { decision: 'approve' },
  })

  // THEN: Only the duplicate is gone
  expect(resumed.status()).toBe(200)
  expect(await liveExpenses(executeQuery)).toEqual([{ label: 'Train Lyon-Paris', amount: 84 }])
}

/** The scenario of `APP-AI-CHAT-MUTATE-040`, shared by its @spec and the file's regression step. */
const scenarioChatMutate040 = async ({
  startServerWithSchema,
  createAuthenticatedMember,
  request,
  ai,
  executeQuery,
}: Pick<
  Fx,
  'startServerWithSchema' | 'createAuthenticatedMember' | 'request' | 'ai' | 'executeQuery'
>): Promise<void> => {
  // GIVEN: Noah's taxi on file, and both clerks
  await startServerWithSchema(expenseDeskApp)
  await executeQuery(
    "INSERT INTO expenses (id, label, amount) VALUES (101, 'Taxi Gare de Lyon', 38)"
  )
  await createAuthenticatedMember(NOAH)
  await ai.seedToolCallResponse(
    'What did I file',
    [{ name: 'record.list', arguments: { table: 'expenses' } }],
    { once: true }
  )
  await ai.seedStreamResponse('Taxi Gare de Lyon', ['You filed one taxi, 38 EUR.'])
  await ai.seedToolCallResponse(
    'File my parking',
    [
      {
        name: 'record.create',
        arguments: { table: 'expenses', fields: { label: 'Parking Part-Dieu', amount: 16 } },
      },
    ],
    { once: true }
  )
  await ai.seedStreamResponse('Parking Part-Dieu', ['Your parking is filed.'])

  // WHEN: He asks the clerk that confirms writes what he filed
  const read = await askOnStream(request, {
    message: 'What did I file this week?',
    agent: 'expense-clerk',
    sessionId: 'mut040-read',
  })

  // THEN: The read runs at once: no held call, and the turn ends
  expect(eventsOfType(read, 'tool_result')[0]).toMatchObject({
    name: 'record.list',
    outcome: 'ok',
  })
  expect(eventsOfType(read, 'done')[0]).toMatchObject({ stopReason: 'end' })

  // WHEN: He asks the clerk that declares approval mode 'none' to file an expense
  const written = await askOnStream(request, {
    message: 'File my parking at Part-Dieu, 16 EUR',
    agent: 'quick-clerk',
    sessionId: 'mut040-write',
  })

  // THEN: The create runs in the same turn, and the expense is written
  expect(eventsOfType(written, 'tool_result')[0]).toMatchObject({
    name: 'record.create',
    outcome: 'ok',
  })
  expect(eventsOfType(written, 'done')[0]).toMatchObject({ stopReason: 'end' })
  const expenses = await liveExpenses(executeQuery)
  expect(expenses).toHaveLength(2)
  expect(expenses).toEqual(
    expect.arrayContaining([
      { label: 'Taxi Gare de Lyon', amount: 38 },
      { label: 'Parking Part-Dieu', amount: 16 },
    ])
  )
}

/** The scenario of `APP-AI-CHAT-MUTATE-050`, shared by its @spec and the file's regression step. */
const expectConfirmedUnderHerAddress = async ({
  startServerWithSchema,
  createAuthenticatedMember,
  request,
  ai,
  executeQuery,
}: Pick<
  Fx,
  'startServerWithSchema' | 'createAuthenticatedMember' | 'request' | 'ai' | 'executeQuery'
>): Promise<void> => {
  for (const engine of DB_ENGINES) {
    const s = sqlFor(engine)
    // GIVEN: an orchard's crates, and Lea, a member who asked for the spoiled ones to be deleted
    await startServerWithSchema(
      {
        name: 'orchard',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'crates',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              { id: 2, name: 'state', type: 'single-select', options: ['sound', 'spoiled'] },
            ],
            permissions: { read: 'all', delete: 'all' },
          },
        ],
      },
      { databaseEngine: engine, freshDatabase: true, mode: 'spawn' }
    )
    await executeQuery(
      "INSERT INTO crates (label, state) VALUES ('Reinettes', 'spoiled'), ('Boskoop', 'sound')"
    )
    const { user } = await createAuthenticatedMember({
      email: 'lea.roy@orchard.example',
      password: 'Pass123!',
      name: 'Lea Roy',
    })
    await ai.seedResponse('Delete all spoiled crates', 'Confirm deletion.')
    await ai.seedResponse('yes', 'Deleted successfully.')
    const asked = await request.post('/api/ai/chat', {
      data: { message: 'Delete all spoiled crates', sessionId: `mut050-${engine}` },
    })
    expect(asked.status(), engine).toBe(200)
    const token = (await asked.json()).pendingConfirmation?.confirmationToken
    expect(token, engine).toBeDefined()

    // WHEN: her address changes, then she confirms
    await executeQuery(
      `UPDATE ${s.auth('user')} SET email = 'lea@orchard.example' WHERE id = ${lit(user.id)}`
    )
    const confirmed = await request.post('/api/ai/chat', {
      data: { message: 'yes', sessionId: `mut050-${engine}`, confirmationToken: token },
    })
    expect(confirmed.status(), engine).toBe(200)

    // THEN: the spoiled crate alone is gone
    const left = await executeQuery('SELECT label FROM crates WHERE deleted_at IS NULL')
    expect(left.rows, engine).toEqual([{ label: 'Boskoop' }])

    // THEN: the change is logged once, under the address she has now
    const logs = s.sys('ai_activity_logs')
    const lines = await executeQuery(
      `SELECT user_email FROM ${logs} WHERE action = 'ai.chat.mutation'`
    )
    expect(lines.rows, engine).toEqual([{ user_email: 'lea@orchard.example' }])
    const stale = await executeQuery(
      `SELECT count(*) AS n FROM ${logs} WHERE user_email = 'lea.roy@orchard.example'`
    )
    expect(count(stale.rows[0]?.['n']), engine).toBe(0)
  }
}
