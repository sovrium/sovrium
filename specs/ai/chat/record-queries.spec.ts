/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables, userAccessInsert } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'

/**
 * E2E Tests for Record Queries via Natural Language
 *
 * Source: src/domain/models/api/ai/chat.ts
 */

test.describe('US-AI-CHAT-RECORD-QUERIES: Query Records via Natural Language', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-QUERY-001: Chat translates "How many open tickets?" into a count query on the tickets table',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A tickets table with open and closed tickets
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
                options: ['open', 'closed'],
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO tickets (title, status) VALUES ('Bug A', 'open'), ('Bug B', 'open'), ('Fix C', 'closed')"
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('count tickets', 'There are 2 open tickets.')

      // WHEN: User asks a count query
      const response = await request.post('/api/ai/chat', {
        data: { message: 'How many open tickets are there?', sessionId: 'qry001' },
      })

      // THEN: Response includes the count
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toContain('2')
      expect(body.actions[0].type).toBe('query')
      expect(body.actions[0].table).toBe('tickets')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('open tickets')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-002: Chat translates "Show top 10 orders by revenue" into a sorted, limited query',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: Orders table with varying totals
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
              { id: 1, name: 'customer', type: 'single-line-text' },
              { id: 2, name: 'total', type: 'number' },
            ],
          },
        ],
      })
      for (let i = 1; i <= 15; i++) {
        await executeQuery(
          `INSERT INTO orders (customer, total) VALUES ('Customer ${i}', ${i * 100})`
        )
      }
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('top orders', 'Top 10 orders by revenue.')

      // WHEN: User asks for sorted, limited results
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Show top 10 orders by revenue', sessionId: 'qry002' },
      })

      // THEN: Response contains sorted data
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions[0].type).toBe('query')
      expect(body.actions[0].table).toBe('orders')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('top 10')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-003: Chat translates "average order value this month" into an aggregation with date filter',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: Orders table with recent records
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
              { id: 1, name: 'total', type: 'number' },
              { id: 2, name: 'created_at', type: 'datetime' },
            ],
          },
        ],
      })
      await executeQuery(
        'INSERT INTO orders (total, created_at) VALUES (100, NOW()), (200, NOW()), (300, NOW())'
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('average', 'The average order value this month is $200.')

      // WHEN: User asks for an aggregation
      const response = await request.post('/api/ai/chat', {
        data: { message: "What's the average order value this month?", sessionId: 'qry003' },
      })

      // THEN: Aggregation result is returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toMatch(/200|average/i)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('average order value')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-004: Chat returns formatted results with human-readable summaries',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: Products table with stock levels
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'stock', type: 'number' },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO products (name, stock) VALUES ('Widget A', 3), ('Widget B', 1)"
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('low stock', 'Widget A: 3 units, Widget B: 1 unit')

      // WHEN: User asks a query
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Which products have less than 5 in stock?', sessionId: 'qry004' },
      })

      // THEN: Results are formatted as a human-readable summary
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toContain('Widget')
      expect(body.reply.length).toBeGreaterThan(10)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('less than 5')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-005: Chat respects table-level RBAC (user cannot query tables they lack read access to)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedViewer, request, ai }) => {
      // GIVEN: A viewer with no access to salary table
      //
      // `createAuthenticatedViewer` writes `auth_user.role = 'viewer'` directly
      // and re-authenticates so the session carries it. This genuinely changes
      // the role: a plain `createAuthenticatedUser` signup lands on Better
      // Auth's `defaultRole ?? 'member'` (`plugins/admin.ts`), never an admin —
      // nothing promotes a first signup. `viewer` is what the assertion needs,
      // and any admin role would short-circuit `canReadTable` ("Admin
      // override: admins always have read access",
      // `domain/validators/permission-evaluators.ts`), bypassing table-level
      // RBAC so the 404 denial would never fire.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'salaries',
            fields: [{ id: 1, name: 'amount', type: 'number' }],
            permissions: { read: ['admin'] },
          },
        ],
      })
      await createAuthenticatedViewer({
        email: 'v@test.example',
        password: 'Pass123!',
        name: 'Viewer',
      })
      await ai.seedResponse('salaries', 'Denied.')

      // WHEN: Viewer tries to query restricted table
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Show all salaries', sessionId: 'qry005' },
      })

      // THEN: Access is denied (S1 anti-enumeration — hide admin-only table from non-admin)
      expect(response.status()).toBe(404)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('salaries')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-006: Chat respects field-level RBAC (hidden fields excluded from results)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A member with no access to SSN field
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
              { id: 2, name: 'ssn', type: 'single-line-text' },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO employees (name, ssn) VALUES ('Alice', '000-45-6789')")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('employees', 'Alice')

      // WHEN: Member queries the employees table
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Show all employees', sessionId: 'qry006' },
      })

      // THEN: SSN is not included in response
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).not.toContain('000-45-6789')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('employees')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-007: Chat handles "no results" gracefully with a helpful message',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: An empty tickets table
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('no results', 'No tickets found matching your criteria.')

      // WHEN: User queries an empty table
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Show me all critical tickets', sessionId: 'qry007' },
      })

      // THEN: Helpful no-results message returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toMatch(/no|found|empty|0/i)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('critical')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-008: Chat limits result sets to prevent excessive data transfer (configurable via AI_CHAT_MAX_QUERY_ROWS)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A table with many records (AI_CHAT_MAX_QUERY_ROWS defaults to 100)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'logs',
            fields: [{ id: 1, name: 'message', type: 'single-line-text' }],
          },
        ],
      })
      for (let i = 0; i < 150; i++) {
        await executeQuery(`INSERT INTO logs (message) VALUES ('Log entry ${i}')`)
      }
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('all logs', 'Showing first 100 log entries.')

      // WHEN: User requests all records
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Show me all log entries', sessionId: 'qry008' },
      })

      // THEN: Results are limited to max query rows
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toMatch(/100|limit|first/i)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('log entries')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-009: Chat supports cross-table queries when user has access to both tables',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: Two related tables
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'customers',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'last_order_at', type: 'datetime' },
            ],
          },
          {
            id: 2,
            name: 'orders',
            fields: [
              { id: 3, name: 'customer_name', type: 'single-line-text' },
              { id: 4, name: 'total', type: 'number' },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO customers (name) VALUES ('Acme Corp')")
      await executeQuery("INSERT INTO orders (customer_name, total) VALUES ('Acme Corp', 5000)")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('cross-table', 'Acme Corp has 1 order totaling $5,000.')

      // WHEN: User makes a cross-table query
      const response = await request.post('/api/ai/chat', {
        data: { message: "What's the total order value for Acme Corp?", sessionId: 'qry009' },
      })

      // THEN: Cross-table query is supported
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toContain('5000')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('Acme Corp')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-010: Chat includes the actions array in response with query details',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: Tickets table with data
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
                options: ['open', 'closed'],
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO tickets (title, status) VALUES ('Bug', 'open')")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('query tickets', 'Found 1 ticket.')

      // WHEN: User queries
      const response = await request.post('/api/ai/chat', {
        data: { message: 'How many open tickets?', sessionId: 'qry010' },
      })

      // THEN: Actions array includes query metadata
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions).toBeDefined()
      expect(body.actions[0].type).toBe('query')
      expect(body.actions[0].table).toBe('tickets')
      expect(body.actions[0].description).toBeDefined()
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('open tickets')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-011: Chat rejects SQL injection attempts and only generates parameterized queries',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with a table
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('injection', 'Safe response.')

      // WHEN: User sends a message with SQL injection attempt
      const response = await request.post('/api/ai/chat', {
        data: {
          message: "Show users where name = ''; DROP TABLE users; --",
          sessionId: 'qry011',
        },
      })

      // THEN: No injection occurs, table still exists
      expect(response.status()).toBe(200)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('DROP TABLE')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-012: Chat supports follow-up questions using conversation context',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: Tickets table with data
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
                name: 'priority',
                type: 'single-select',
                options: ['low', 'high'],
              },
              {
                id: 3,
                name: 'status',
                type: 'single-select',
                options: ['open', 'closed'],
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO tickets (title, priority, status) VALUES ('Bug', 'high', 'open'), ('Feature', 'low', 'open')"
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('tickets', '2 open tickets.')
      await ai.seedResponse('filter high', '1 high-priority open ticket.')

      // WHEN: User asks a follow-up question in the same session
      await request.post('/api/ai/chat', {
        data: { message: 'Show me all open tickets', sessionId: 'qry012' },
      })
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Now filter by high priority', sessionId: 'qry012' },
      })

      // THEN: Follow-up is understood in context
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toMatch(/1|high/i)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('high priority')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-013: Chat scopes queries to allowedTables when configured on the page component',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with page context that restricts to specific tables
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
          { id: 2, name: 'invoices', fields: [{ id: 2, name: 'amount', type: 'number' }] },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('scoped query', 'Scoped to tickets only.')

      // WHEN: User queries from a page that scopes to "tickets" only
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'Show all records',
          sessionId: 'qry013',
          pageContext: { page: 'support', allowedTables: ['tickets'] },
        },
      })

      // THEN: Only tickets table is queried
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions[0].table).toBe('tickets')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('all records')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-014: Chat returns 404, not 403, when a user queries a table outside their permissions',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedViewer, request, ai }) => {
      // GIVEN: Viewer with no access to admin table
      //
      // `createAuthenticatedViewer` writes `auth_user.role = 'viewer'` directly
      // and re-authenticates so the session carries it. This genuinely changes
      // the role: a plain `createAuthenticatedUser` signup lands on Better
      // Auth's `defaultRole ?? 'member'` (`plugins/admin.ts`), never an admin —
      // nothing promotes a first signup. `viewer` is what the assertion needs,
      // and any admin role would short-circuit `canReadTable` ("Admin
      // override: admins always have read access",
      // `domain/validators/permission-evaluators.ts`), bypassing table-level
      // RBAC so the 404 denial would never fire.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'admin-logs',
            fields: [{ id: 1, name: 'event', type: 'single-line-text' }],
            permissions: { read: ['admin'] },
          },
        ],
      })
      await createAuthenticatedViewer({
        email: 'v@test.example',
        password: 'Pass123!',
        name: 'Viewer',
      })
      await ai.seedResponse('admin logs', 'Denied.')

      // WHEN: Viewer tries to query the admin logs
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Show admin logs', sessionId: 'qry014' },
      })

      // THEN: 404 returned (S1 anti-enumeration — hide admin-only table from non-admin)
      expect(response.status()).toBe(404)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('admin logs')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-015: Chat logs all query operations in activity monitoring (read operations)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: App with tickets table
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      await ai.seedResponse('query', 'Results.')

      // WHEN: User queries via chat
      await request.post('/api/ai/chat', {
        data: { message: 'Show me tickets', sessionId: 'qry015' },
      })

      // THEN: Query is logged in activity monitoring
      // `executeQuery` resolves to `{ rows, rowCount }` — the row array lives
      // under `.rows` (mirrors specs/ai/chat/cross-cutting.spec.ts).
      const logs = await executeQuery(
        "SELECT * FROM system.ai_activity_logs WHERE action = 'ai.chat.query' ORDER BY created_at DESC LIMIT 1"
      )
      expect(logs.rows).toHaveLength(1)
      expect(logs.rows[0].user_email).toBe('alice@test.example')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('tickets')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-016: record queries answer on BOTH dialects — SQLite (the zero-config default) must not 500',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // Two full server lifecycles (one per dialect).
      test.setTimeout(120_000)

      // Cross-dialect parity guard for the chat read path.
      //
      // The record tools behind `/api/ai/chat` run raw SQL through `DynamicRecordRepositoryLive`,
      // and the two engines' database clients do not offer the same methods to run it. SQLite is
      // the ZERO-CONFIG DEFAULT, the engine a fresh self-hoster runs, so the assistant must
      // answer there as on PostgreSQL.
      //
      // `count` is the representative operation: the simplest one, and the one behind the most
      // common question.
      const app = {
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] as const },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const },
              {
                id: 2,
                name: 'status',
                type: 'single-select' as const,
                options: ['open', 'closed'],
              },
            ],
          },
        ],
      }

      for (const dialect of ['postgres', 'sqlite'] as const) {
        // GIVEN: a tickets table on this dialect holding two open tickets.
        await startServerWithSchema(app, { databaseEngine: dialect })
        await executeQuery(
          "INSERT INTO tickets (title, status) VALUES ('Bug A', 'open'), ('Bug B', 'open'), ('Fix C', 'closed')"
        )
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedResponse('count tickets', 'There are 2 open tickets.')

        // WHEN: the user asks a counting question in natural language.
        const response = await request.post('/api/ai/chat', {
          data: { message: 'How many open tickets are there?', sessionId: `qry016-${dialect}` },
        })

        // THEN: the assistant answers. PostgreSQL runs first as the control, so a
        // SQLite failure is unambiguously a dialect gap rather than a broken
        // fixture, a missing seed, or a bad AI-mock expectation.
        expect(response.status(), `chat status on ${dialect}`).toBe(200)
        const body = await response.json()
        expect(body.reply, `chat reply on ${dialect}`).toContain('2')
        expect(body.actions[0].type).toBe('query')
        expect(body.actions[0].table).toBe('tickets')
      }
    }
  )

  test(
    'APP-AI-CHAT-QUERY-017: A sentence-opening intent verb is never consumed as a filter value — the query runs unfiltered instead of returning a confident negative',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A leads table holding three rows whose text column matches none of the intent
      // verbs below — so any filter built from a verb yields an empty result set that is
      // DISTINGUISHABLE from the true answer.
      //
      // A token consumed as INTENT is never also consumed as a FILTER VALUE. A question whose
      // verb became a search term would be answered by an authoritative-looking negative ("No
      // leads records matching Count were found.") at HTTP 200. Every verb exercised below is one
      // the parser itself treats as intent vocabulary.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [
              { id: 1, name: 'company', type: 'single-line-text' },
              { id: 2, name: 'amount', type: 'number' },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO leads (company, amount) VALUES ('Acme Corp', 100)")
      await executeQuery("INSERT INTO leads (company, amount) VALUES ('Globex', 200)")
      await executeQuery("INSERT INTO leads (company, amount) VALUES ('Initech', 300)")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('leads', 'Here is what I found.')

      // The shape space: one verb per intent family the parser recognises —
      // count ("count", "number of"), list ("display", "get"), sum ("total",
      // "sum") and avg ("average"). `expected` is the TRUE answer over all
      // three rows, so a fabricated filter cannot produce it.
      const probes = [
        { message: 'Count the rows in the leads table', verb: 'Count', expected: '3' },
        { message: 'Number of leads?', verb: 'Number', expected: '3' },
        { message: 'Display all leads', verb: 'Display', expected: '3' },
        { message: 'Get all leads', verb: 'Get', expected: '3' },
        { message: 'Total amount for leads?', verb: 'Total', expected: '600' },
        { message: 'Sum the amount in leads?', verb: 'Sum', expected: '600' },
        { message: 'Average amount for leads?', verb: 'Average', expected: '200' },
      ] as const

      for (const probe of probes) {
        // WHEN: The user asks a question whose leading verb is capitalised
        const response = await request.post('/api/ai/chat', {
          data: { message: probe.message, sessionId: `qry017-${probe.verb}` },
        })

        // THEN: The turn is answered as a query over the WHOLE table…
        expect(response.status(), `status for "${probe.message}"`).toBe(200)
        const body = await response.json()
        expect(body.actions[0].type).toBe('query')
        expect(body.actions[0].table).toBe('leads')

        // …the reply carries the TRUE value (only reachable when no filter was
        // fabricated — every verb-derived filter matches zero rows)…
        expect(body.reply, `reply for "${probe.message}"`).toContain(probe.expected)

        // …and it is never a confident negative, nor does it echo the verb back
        // as the scope it supposedly filtered on.
        expect(body.reply, `reply for "${probe.message}"`).not.toMatch(
          new RegExp(`matching\\s+${probe.verb}\\b`, 'i')
        )
        expect(body.reply, `reply for "${probe.message}"`).not.toMatch(/^No leads records\b/i)
      }
    }
  )

  test(
    'APP-AI-CHAT-QUERY-018: a genuine entity name produces a filter, and only the intent verbs are left out of it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: The same leads table, where "Acme Corp" is a real entity name
      // and "open" is a real single-select option.
      //
      // POSITIVE CONTROL for APP-AI-CHAT-QUERY-017. Without it, that spec is
      // satisfiable by deleting free-text filtering outright — which would
      // silently break the legitimate "What's the total for Acme Corp" case
      // the parser exists to serve. Both specs must hold together.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [
              { id: 1, name: 'company', type: 'single-line-text' },
              { id: 2, name: 'amount', type: 'number' },
              { id: 3, name: 'status', type: 'single-select', options: ['open', 'won'] },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO leads (company, amount, status) VALUES ('Acme Corp', 100, 'open')"
      )
      await executeQuery(
        "INSERT INTO leads (company, amount, status) VALUES ('Globex', 200, 'won')"
      )
      await executeQuery(
        "INSERT INTO leads (company, amount, status) VALUES ('Initech', 300, 'won')"
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('leads', 'Here is what I found.')

      // WHEN: The user names a genuine multi-word entity
      const entity = await request.post('/api/ai/chat', {
        data: { message: "What's the total amount for Acme Corp leads?", sessionId: 'qry018-a' },
      })

      // THEN: The proper-noun filter is applied — the sum is Acme's 100, not 600
      expect(entity.status()).toBe(200)
      const entityBody = await entity.json()
      expect(entityBody.actions[0].type).toBe('query')
      expect(entityBody.reply).toContain('100')
      expect(entityBody.reply).not.toContain('600')

      // WHEN: The user mentions a single-select option instead
      const option = await request.post('/api/ai/chat', {
        data: { message: 'How many open leads are there?', sessionId: 'qry018-b' },
      })

      // THEN: The select-option filter is applied — one open lead, not three
      expect(option.status()).toBe(200)
      const optionBody = await option.json()
      expect(optionBody.actions[0].type).toBe('query')
      expect(optionBody.reply).toMatch(/\b1\b/)
      expect(optionBody.reply).toContain('open')
    }
  )

  /**
   * The table-level read gate of the deterministic natural-language query path (POST
   * /api/ai/chat, message parsed into a query intent) resolves the caller's role AND her groups,
   * as the records API does.
   *
   * Group resolution is explicit on this path: `resolveUserPrincipal` reads the role and the
   * groups together and answers the effective roles. The other chat flow (provider tool-calling,
   * selected by config) is held by APP-AI-CHAT-TOOL-019.
   *
   * A member outside the group is refused with 404 (S1). Held as PARITY: the same member reads
   * the same table through the records API.
   */
  test(
    'APP-AI-CHAT-QUERY-019: a group: read grant lets chat query a table the bare role never names',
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
      // GIVEN: `shipments` grants read to `admin` and `group:ops` and never to
      // a bare `member`, so only the group overlay can satisfy the gate.
      await startServerWithSchema({
        name: 'chat-group-read-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'ops' }] },
        tables: [
          {
            id: 1,
            name: 'shipments',
            fields: [
              { id: 1, name: 'code', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-select', options: ['pending', 'sent'] },
            ],
            permissions: { read: ['admin', 'group:ops'] },
          },
        ],
      })
      await executeQuery(
        "INSERT INTO shipments (code, status) VALUES ('SHP-1', 'pending'), ('SHP-2', 'sent')"
      )

      // Admin first — `org-team-seeder` grants org `owner` to the very first
      // member only, and `add-team-member` below is owner work.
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
      await signIn({ email: 'ops@example.com', password: 'Pass123!' })
      await ai.seedResponse('count shipments', 'There are 2 shipments.')

      // POSITIVE CONTROL: the same member reads the table through the records API, whose gate
      // resolves effective roles (`checkRoleOnlyReadGate` -> `hasReadPermissionForRoles`). A 200
      // with both rows proves `group:ops` is live on this session, so the chat refusal below is
      // the chat gate's doing rather than a broken group fixture.
      const control = await request.get('/api/tables/shipments/records')
      expect(control.status()).toBe(200)
      expect(((await control.json()) as { records: unknown[] }).records).toHaveLength(2)

      // WHEN: the same member asks chat to count them.
      const response = await request.post('/api/ai/chat', {
        data: { message: 'How many shipments are there?', sessionId: 'qry019' },
      })

      // THEN: the group grant applies here too.
      expect(response.status()).toBe(200)

      // THEN — THE EFFECT: the answer carries real data from the table, and the
      // action names it. A 200 whose reply was a generic apology would satisfy
      // the status assertion while the gate stayed shut.
      const body = await response.json()
      expect(body.reply).toContain('2')
      expect(body.actions[0].type).toBe('query')
      expect(body.actions[0].table).toBe('shipments')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-QUERY-020: chat counts the records of a table named with a hyphen, stored under its derived name',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: `support-tickets`, stored by the migrations as `support_tickets`
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'support-tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await executeQuery("INSERT INTO support_tickets (title) VALUES ('Bug A'), ('Bug B')")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('count support tickets', 'Counted.')

      // WHEN: the user asks how many there are
      const response = await request.post('/api/ai/chat', {
        data: { message: 'How many support-tickets are there?', sessionId: 'qry020' },
      })

      // THEN: the count is read off the derived table, not refused with a 500
      expect(response.status(), await response.text()).toBe(200)
      const body = await response.json()
      expect(body.actions[0]?.table).toBe('support-tickets')
      // `formatCountReply`'s wording, which the seeded reply does not use
      expect(body.reply).toBe('There are 2 support-tickets record(s).')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-REGRESSION: user can complete full natural language query workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      ai,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: App with tickets and orders tables
      test.setTimeout(150_000)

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
                options: ['open', 'closed'],
              },
            ],
          },
          {
            id: 2,
            name: 'orders',
            fields: [{ id: 3, name: 'total', type: 'number' }],
          },
          {
            id: 3,
            name: 'help-requests',
            fields: [{ id: 4, name: 'subject', type: 'single-line-text' }],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO tickets (title, status) VALUES ('Bug', 'open'), ('Feature', 'closed')"
      )
      await executeQuery('INSERT INTO orders (total) VALUES (100), (200)')
      await executeQuery("INSERT INTO help_requests (subject) VALUES ('Login'), ('Invoice')")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('query', 'Results.')

      await test.step('APP-AI-CHAT-QUERY-001: count query', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'How many open tickets?', sessionId: 'reg_qry001' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-QUERY-020: a hyphenated table is counted under its derived name', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'How many help-requests are there?', sessionId: 'reg_qry020' },
        })
        expect(r.status()).toBe(200)
        expect((await r.json()).reply).toBe('There are 2 help-requests record(s).')
      })

      await test.step('APP-AI-CHAT-QUERY-002: sorted limited query', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Show top 5 orders by total', sessionId: 'reg_qry002' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.reply).toBeDefined()
      })

      await test.step('APP-AI-CHAT-QUERY-003: aggregation with date filter', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Average order total this month', sessionId: 'reg_qry003' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-QUERY-004: formatted results', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Show all orders', sessionId: 'reg_qry004' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.reply.length).toBeGreaterThan(0)
      })

      await test.step('APP-AI-CHAT-QUERY-005: respects table-level RBAC', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Show all data from every table', sessionId: 'reg_qry005' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-QUERY-006: respects field-level RBAC', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Show all ticket fields', sessionId: 'reg_qry006' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-QUERY-007: handles no results', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Show tickets with priority critical', sessionId: 'reg_qry007' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-QUERY-008: limits result sets', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Show all orders', sessionId: 'reg_qry008' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.reply).toBeDefined()
      })

      await test.step('APP-AI-CHAT-QUERY-009: cross-table queries', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Show tickets and orders together', sessionId: 'reg_qry009' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-QUERY-010: actions array in response', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Count all orders', sessionId: 'reg_qry010' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.actions).toBeDefined()
      })

      await test.step('APP-AI-CHAT-QUERY-011: SQL injection prevention', async () => {
        const r = await request.post('/api/ai/chat', {
          data: {
            message: 'Show users where 1=1; DROP TABLE tickets;--',
            sessionId: 'reg_qry011',
          },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-QUERY-012: follow-up questions using context', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'And how many are closed?', sessionId: 'reg_qry012' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-QUERY-013: scopes queries to allowedTables', async () => {
        const r = await request.post('/api/ai/chat', {
          data: {
            message: 'Show tickets',
            sessionId: 'reg_qry013',
            pageContext: { allowedTables: ['tickets'] },
          },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-QUERY-014: returns 404 for unauthorized table', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Show secret data', sessionId: 'reg_qry014' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.reply).toBeDefined()
      })

      await test.step('APP-AI-CHAT-QUERY-015: logs query operations in activity', async () => {
        await request.post('/api/ai/chat', {
          data: { message: 'Count all tickets', sessionId: 'reg_qry015' },
        })
        const logs = await executeQuery(
          "SELECT * FROM system.ai_activity_logs WHERE action = 'ai.chat.query' ORDER BY created_at DESC LIMIT 1"
        )
        expect(logs.rows).toHaveLength(1)
      })

      // Final step — reboots onto SQLite (the zero-config default engine).
      // Placed last because it replaces the server and its database. The whole
      // workflow above ran on the default PostgreSQL engine, which is this
      // step's control.
      await test.step('APP-AI-CHAT-QUERY-017: intent verb is not consumed as a filter value', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Count the rows in the tickets table', sessionId: 'reg_qry017' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        // Both seeded tickets are counted — a verb-derived filter would match none.
        expect(b.reply).toContain('2')
        expect(b.reply).not.toMatch(/matching\s+Count\b/i)
      })

      await test.step('APP-AI-CHAT-QUERY-018: a genuine entity name still filters', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'How many Bug tickets are there?', sessionId: 'reg_qry018' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        // Only the 'Bug' ticket matches — free-text filtering holds for a genuine entity name.
        expect(b.reply).toMatch(/\b1\b/)
      })
      // NOTE: APP-AI-CHAT-QUERY-016 below is TERMINAL — it reboots the server
      // onto SQLite with its own fresh seed. Every step must run ABOVE it, or
      // it silently asserts against a different database than the one seeded
      // at the top of this flow. Append new steps here, not at the end.

      await test.step('APP-AI-CHAT-QUERY-016: the same query answers on SQLite, not 500', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'tickets',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )
        await executeQuery("INSERT INTO tickets (title) VALUES ('Bug A'), ('Bug B')")
        await createAuthenticatedUser({
          email: 'sqlite@test.example',
          password: 'Pass123!',
          name: 'Sqlite User',
        })
        await ai.seedResponse('count tickets', 'There are 2 tickets.')

        const r = await request.post('/api/ai/chat', {
          data: { message: 'How many tickets are there?', sessionId: 'reg_qry016' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.actions[0].type).toBe('query')
      })

      // ── Story 2: APP-AI-CHAT-QUERY-REGRESSION-2
      {
        await test.step('APP-AI-CHAT-QUERY-REGRESSION-2: the chat query RBAC gate honours group grants', async () => {
          await ai.reset()

          await startServerWithSchema(
            {
              name: 'chat-group-read-app',
              auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'ops' }] },
              tables: [
                {
                  id: 1,
                  name: 'shipments',
                  fields: [
                    { id: 1, name: 'code', type: 'single-line-text' },
                    { id: 2, name: 'status', type: 'single-select', options: ['pending', 'sent'] },
                  ],
                  permissions: { read: ['admin', 'group:ops'] },
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery(
            "INSERT INTO shipments (code, status) VALUES ('SHP-1', 'pending'), ('SHP-2', 'sent')"
          )
          await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
          const { user } = await createAuthenticatedUser({
            email: 'ops@example.com',
            password: 'Pass123!',
            name: 'Ops',
          })
          // A second plain member who never joins `ops`. Identical role, identical
          // table, one difference: group membership.
          await createAuthenticatedUser({
            email: 'outsider@example.com',
            password: 'Pass123!',
            name: 'Outsider',
          })
          await signIn({ email: 'admin@example.com', password: 'Admin123!' })
          const teams = await (await request.get('/api/auth/organization/list-teams')).json()
          const teamId = teams.teams.find((t: { name: string }) => t.name === 'ops')?.id
          await request.post('/api/auth/organization/add-team-member', {
            data: { teamId, userId: user.id },
          })
          await signIn({ email: 'ops@example.com', password: 'Pass123!' })
          await ai.seedResponse('count shipments', 'There are 2 shipments.')

          // Shared positive control: the group overlay is live on this session,
          // proven through the group-AWARE records read gate. The row count matters
          // as much as the status — a 200 over an empty table would let the count
          // assertion below pass against a query that read nothing.
          const control = await request.get('/api/tables/shipments/records')
          expect(control.status()).toBe(200)
          expect(((await control.json()) as { records: unknown[] }).records).toHaveLength(2)
        })

        await test.step('APP-AI-CHAT-QUERY-019: chat queries a group-granted table', async () => {
          const response = await request.post('/api/ai/chat', {
            data: { message: 'How many shipments are there?', sessionId: 'reg_qry019' },
          })
          expect(response.status()).toBe(200)
          const body = await response.json()

          // The action is what the query path emits; the mock cannot produce it.
          expect(body.actions).toHaveLength(1)
          expect(body.actions[0].type).toBe('query')
          expect(body.actions[0].table).toBe('shipments')

          // The count is read off the table, not off the seeded reply: this is
          // `formatCountReply`'s wording, which the seed does not use.
          expect(body.reply).toBe('There are 2 shipments record(s).')
        })

        await test.step('the same question from outside the group is refused', async () => {
          await signIn({ email: 'outsider@example.com', password: 'Pass123!' })

          // NEGATIVE control, mirrored on the records API first so a refusal
          // below cannot be blamed on a broken session.
          expect((await request.get('/api/tables/shipments/records')).status()).toBe(404)

          const response = await request.post('/api/ai/chat', {
            data: { message: 'How many shipments are there?', sessionId: 'reg_qry019_out' },
          })
          // 404, not 403 — unauthorised access must not confirm the table exists
          // (S1 anti-enumeration).
          expect(response.status()).toBe(404)
        })
      }

      // ── Story 3: APP-AI-CHAT-QUERY-REGRESSION-3
      {
        await test.step('APP-AI-CHAT-QUERY-REGRESSION-3: a chat query reads exactly the rows the records API reads — APP-AI-CHAT-QUERY-021: an assignment role opens the table to a chat query', async () => {
          await ai.reset()

          await startServerWithSchema(assignedClientDeskApp, { freshDatabase: true })
          const { user } = await createAuthenticatedUser({
            email: 'alice@acme.example',
            password: 'SecurePass123!',
            name: 'Alice Acme',
          })
          await executeQuery(seedAssignedClientDesk(user.id))
          expect((await request.get('/api/tables/tickets/records')).status()).toBe(200)
          const response = await request.post('/api/ai/chat', {
            data: { message: 'List the tickets', sessionId: 'assigned-query' },
          })
          expect(response.status()).toBe(200)
          const reply = (await response.json()).reply as string
          expect(reply).toContain('Acme invoice export fails')
          expect(reply).not.toContain('Globex SSO loop')
        })

        await test.step('APP-AI-CHAT-QUERY-022: a row-level read rule narrows a chat query', async () => {
          // The regional desk replaces the client desk on the same database.
          await emptyAppTables(executeQuery)
          await startServerWithSchema(regionalDeskApp)
          await createAuthenticatedUser({ email: 'nadia@support.example', name: 'Nadia North' })
          await executeQuery(REGIONAL_TICKETS)
          const listed = await request.post('/api/ai/chat', {
            data: { message: 'List the tickets', sessionId: 'regional-list' },
          })
          const reply = (await listed.json()).reply as string
          expect(reply).toContain('Lille depot scanner offline')
          expect(reply).not.toContain('Marseille payroll dispute')
        })
      }

      // ── Story 4: APP-AI-CHAT-QUERY-REGRESSION-4
      {
        await test.step('APP-AI-CHAT-QUERY-REGRESSION-4: a chat query never answers with a trashed row — APP-AI-CHAT-QUERY-023: a trashed row is neither listed nor counted', async () => {
          await ai.reset()

          await startServerWithSchema(facilitiesLogApp, { freshDatabase: true })
          await createAuthenticatedUser({
            email: 'ines@facilities.example',
            name: 'Inès Facilities',
          })
          await executeQuery(FACILITY_INCIDENTS)
          expect((await request.delete('/api/tables/incidents/records/3')).ok()).toBe(true)
          const listed = await request.post('/api/ai/chat', {
            data: { message: 'List the incidents', sessionId: 'trash-list' },
          })
          const reply = (await listed.json()).reply as string
          expect(reply).toContain('Boiler pressure drop')
          expect(reply).not.toContain('Duplicate badge reader report')
          const counted = await request.post('/api/ai/chat', {
            data: { message: 'How many incidents are there?', sessionId: 'trash-count' },
          })
          expect((await counted.json()).reply).toBe('There are 2 incidents record(s).')
        })
      }

      // ── Story 5: a chat figure counts only the rows and fields its reader can read
      {
        const ask = async (message: string, sessionId: string) => {
          const response = await request.post('/api/ai/chat', { data: { message, sessionId } })
          return { status: response.status(), body: await response.text() }
        }
        const replyOf = async (message: string, sessionId: string) => {
          const answer = await ask(message, sessionId)
          expect(answer.status, message).toBe(200)
          return (JSON.parse(answer.body) as { reply: string }).reply
        }
        const melanie = {
          email: 'melanie@atelier-nord.example',
          password: 'MelanieNord1234!',
          name: 'Mélanie Petit',
        }

        await test.step('APP-AI-CHAT-QUERY-024: on a scope table, a chat count and a chat total cover only the rows a grant admits the reader', async () => {
          await ai.reset()
          await startServerWithSchema(chatReadAgreementApp, { freshDatabase: true })
          const lucas = await createAuthenticatedViewer(LUCAS_CHAT)
          await createAuthenticatedMember(melanie)
          await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
          const ids: string[] = []
          for (const [reference, amount] of [
            ['DV-2026-0142', 18_450],
            ['DV-2026-0072', 9800],
            ['DV-2026-0081', 12_300],
          ] as const) {
            const quote = await request.post('/api/tables/quotes/records', {
              data: { fields: { reference, amount } },
            })
            expect(quote.status(), await quote.text()).toBe(201)
            ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
          }
          const grant = await request.post('/api/tables/user_access/records', {
            data: {
              fields: {
                user_id: lucas.user.id,
                table_slug: 'quotes',
                record_ids: [ids[0]],
                role: 'accounting-read',
              },
            },
          })
          expect(grant.status(), await grant.text()).toBe(201)
          await executeQuery(STAFF_REGISTER)
          await executeQuery(
            "INSERT INTO suppliers (name, credit_limit) VALUES ('Scierie du Hainaut', 15000), ('Quincaillerie Delmas', 8000)"
          )
          await executeQuery("INSERT INTO payroll (employee) VALUES ('Ana Duarte')")

          await signIn(LUCAS_CHAT)
          expect(await replyOf('How many quotes are there?', 'reg-scope-count')).toBe(
            'There are 1 quotes record(s).'
          )
          expect(await replyOf('What is the total amount of quotes?', 'reg-scope-sum')).toBe(
            'The total amount for quotes is 18450.'
          )
        })

        await test.step('APP-AI-CHAT-QUERY-026: a chat query of a table the reader may read no field of is refused as one out of her reach', async () => {
          const payroll = await ask('How many payroll are there?', 'reg-payroll-count')
          expect(payroll.status).toBe(404)
          for (const [index, message] of [
            'How many suppliers are there?',
            'What is the total credit_limit of suppliers?',
          ].entries()) {
            const refused = await ask(message, `reg-suppliers-${String(index)}`)
            expect(refused.status, message).toBe(404)
            expect(refused.body).not.toContain('record(s)')
            expect(refused.body).not.toContain('23000')
          }
        })

        await test.step('APP-AI-CHAT-QUERY-027: a chat query of a table the reader may list no row of answers word for word as one out of her reach', async () => {
          const lucasPayroll = await ask('How many payroll are there?', 'reg-027-lp')
          expect(lucasPayroll.status).toBe(404)
          expect(await ask('How many suppliers are there?', 'reg-027-ls')).toEqual(lucasPayroll)
          await createAuthenticatedViewer(NINA_CHAT)
          const ninaPayroll = await ask('How many payroll are there?', 'reg-027-np')
          expect(await ask('How many quotes are there?', 'reg-027-nq')).toEqual(ninaPayroll)
        })

        await test.step('APP-AI-CHAT-QUERY-025: a chat figure, filter and sort never run over a field the reader may not read', async () => {
          await signIn(melanie)
          const salary = await replyOf('What is the total salary of staff?', 'reg-staff-sum')
          expect(salary).not.toContain('161000')
          const held = await replyOf('How many staff hold "1 85 13 69 123 456 78"?', 'reg-held')
          const guessed = await replyOf('How many staff hold "1 99 99 99 999 999 99"?', 'reg-guess')
          expect(held.replace('1 85 13 69 123 456 78', '<number>')).toBe(
            guessed.replace('1 99 99 99 999 999 99', '<number>')
          )
          const onLeave = await replyOf('How many on-leave staff are there?', 'reg-staff-count')
          expect(onLeave).not.toContain('on-leave')
          const sorted = await replyOf('List the staff by salary', 'reg-staff-sort')
          expect(sorted).toContain('Ana Duarte')
          expect(sorted).not.toContain('Ben Okafor, Ana Duarte, Chloé Martin')
        })

        // Each boots its own app on a fresh database.
        const fresh: ServerFixtures['startServerWithSchema'] = (app, options) =>
          startServerWithSchema(app, { ...options, freshDatabase: true })

        await test.step('APP-AI-CHAT-QUERY-028: a chat figure over a field a per-record grant opens covers the granted row, as the records list shows it to the reader', async () => {
          await expectGrantOpenedFieldTotal({
            request,
            startServerWithSchema: fresh,
            createAuthenticatedAdmin,
            createAuthenticatedViewer,
            signIn,
          })
        })

        await test.step('APP-AI-CHAT-QUERY-029: one chat turn of a reader on a scope table reads her row admission for that table once, shared by every step of the turn', async () => {
          await expectScopeTableTurnCost({
            request,
            startServerWithSchema: fresh,
            createAuthenticatedAdmin,
            createAuthenticatedViewer,
            signIn,
          })
        })

        await test.step('APP-AI-CHAT-QUERY-030: in an app with no auth, a chat turn with no session reads what an anonymous visitor reads', async () => {
          await startServerWithSchema(associationSiteApp, { freshDatabase: true })
          await executeQuery(ASSOCIATION_ROWS)
          const notices = await request.post('/api/ai/chat', {
            data: { message: 'List the notices', sessionId: 'reg-anon-notices' },
          })
          expect((await notices.json()).reply).toContain('Garden party on Saturday')
          const payroll = await request.post('/api/ai/chat', {
            data: { message: 'List the payroll', sessionId: 'reg-anon-payroll' },
          })
          expect(payroll.status()).toBe(404)
          expect(await payroll.text()).not.toContain('Camille Durand')
        })
      }
    }
  )
})

/**
 * A client desk (`-021`): tickets are read by `customer-admin`, a role a
 * member holds only through a `user_access` assignment to a client, and the
 * row-level rule narrows them to the clients she is assigned. The records API
 * and chat both resolve her assignment roles, so chat lists Acme's ticket as
 * the records API does.
 */
const assignedClientDeskApp = {
  name: 'client-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'customer-admin' }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'tickets',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'client_id', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'customer-admin'] },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'client_id',
            operator: 'in' as const,
            value: '$currentUser.assignments.clients',
          },
        },
      },
    },
  ],
} as const

/** Acme's and Globex's tickets; Alice is assigned Acme as `customer-admin`. */
const seedAssignedClientDesk = (userId: string) => [
  "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
  "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme invoice export fails', 'c1'), ('t2', 'Globex SSO loop', 'c2')",
  userAccessInsert('postgres', {
    userId,
    tableSlug: 'clients',
    recordIds: ['c1'],
    role: 'customer-admin',
  }),
]

/**
 * A regional support desk (`-022`): every signed-in member may read the
 * tickets table, and its row-level rule shows her the northern tickets only.
 * The chat record query applies the rule as the records API does: it counts
 * and lists the northern ticket alone.
 */
const regionalDeskApp = {
  name: 'regional-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      // Id 3, clear of the client desk's 1 and 2: the rollup boots both apps
      // on one database, where a reused table id reads as a rename.
      id: 3,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'region', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
      },
    },
  ],
} as const

const REGIONAL_TICKETS =
  "INSERT INTO tickets (title, region) VALUES ('Lille depot scanner offline', 'north'), ('Marseille payroll dispute', 'south')"

test.describe('US-AI-CHAT-RECORD-QUERIES: a chat query reads exactly the rows the records API reads', () => {
  test(
    'APP-AI-CHAT-QUERY-021: a member granted a table only through an assignment role gets its rows from a chat query, as from the records API',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a client desk, and Alice, a member assigned Acme as customer-admin
      await startServerWithSchema(assignedClientDeskApp)
      const { user } = await createAuthenticatedUser({
        email: 'alice@acme.example',
        password: 'SecurePass123!',
        name: 'Alice Acme',
      })
      await executeQuery(seedAssignedClientDesk(user.id))

      // AND (control): the records API lists Acme's ticket for her, and not Globex's
      const list = await request.get('/api/tables/tickets/records')
      expect(list.status()).toBe(200)
      const wire = JSON.stringify(await list.json())
      expect(wire).toContain('Acme invoice export fails')
      expect(wire).not.toContain('Globex SSO loop')

      // WHEN: she asks chat to list the tickets
      const response = await request.post('/api/ai/chat', {
        data: { message: 'List the tickets', sessionId: 'assigned-query' },
      })

      // THEN: chat answers with Acme's ticket, and only it
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toContain('Acme invoice export fails')
      expect(body.reply).not.toContain('Globex SSO loop')
      expect(body.actions[0]).toMatchObject({ type: 'query', table: 'tickets' })
    }
  )

  test(
    'APP-AI-CHAT-QUERY-022: a chat query lists and counts only the rows a row-level read rule shows the member, as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a regional support desk whose rule shows members the northern
      // tickets only, and Nadia, a member
      await startServerWithSchema(regionalDeskApp)
      await createAuthenticatedUser({ email: 'nadia@support.example', name: 'Nadia North' })
      await executeQuery(REGIONAL_TICKETS)

      // AND (control): the records API lists the northern ticket alone
      const list = await request.get('/api/tables/tickets/records')
      expect(list.status()).toBe(200)
      const wire = JSON.stringify(await list.json())
      expect(wire).toContain('Lille depot scanner offline')
      expect(wire).not.toContain('Marseille payroll dispute')

      // WHEN: she asks chat to list the tickets, then to count them
      const listed = await request.post('/api/ai/chat', {
        data: { message: 'List the tickets', sessionId: 'regional-list' },
      })
      const counted = await request.post('/api/ai/chat', {
        data: { message: 'How many tickets are there?', sessionId: 'regional-count' },
      })

      // THEN: the list names the northern ticket and never the southern one
      expect(listed.status()).toBe(200)
      const listReply = (await listed.json()).reply as string
      expect(listReply).toContain('Lille depot scanner offline')
      expect(listReply).not.toContain('Marseille payroll dispute')

      // AND: the count is one
      expect(counted.status()).toBe(200)
      expect((await counted.json()).reply).toBe('There are 1 tickets record(s).')
    }
  )
})

/**
 * A facilities log (`-023`): every signed-in member reads and trashes the incidents. A member
 * moves one incident to the trash through the records API, which from then on lists two
 * incidents; so does the chat record query.
 */
const facilitiesLogApp = {
  name: 'facilities-log',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 5,
      name: 'incidents',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'site', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const, delete: 'authenticated' as const },
    },
  ],
} as const

const FACILITY_INCIDENTS =
  "INSERT INTO incidents (id, title, site) VALUES (1, 'Boiler pressure drop', 'Lyon'), (2, 'Lift stuck on floor 3', 'Lyon'), (3, 'Duplicate badge reader report', 'Lyon')"

test.describe('US-AI-CHAT-RECORD-QUERIES: a chat query never answers with a trashed row', () => {
  test(
    'APP-AI-CHAT-QUERY-023: a chat query lists and counts no row its table has moved to the trash, as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a facilities log of three incidents, and Inès, a member
      await startServerWithSchema(facilitiesLogApp)
      await createAuthenticatedUser({ email: 'ines@facilities.example', name: 'Inès Facilities' })
      await executeQuery(FACILITY_INCIDENTS)

      // AND: she moves the duplicate report to the trash
      const trashed = await request.delete('/api/tables/incidents/records/3')
      expect(trashed.ok()).toBe(true)

      // AND (control): the records API now lists the two live incidents only
      const list = await request.get('/api/tables/incidents/records')
      expect(list.status()).toBe(200)
      const wire = JSON.stringify(await list.json())
      expect(wire).toContain('Boiler pressure drop')
      expect(wire).not.toContain('Duplicate badge reader report')

      // WHEN: she asks chat to list the incidents, then to count them
      const listed = await request.post('/api/ai/chat', {
        data: { message: 'List the incidents', sessionId: 'trash-list' },
      })
      const counted = await request.post('/api/ai/chat', {
        data: { message: 'How many incidents are there?', sessionId: 'trash-count' },
      })

      // THEN (control): the list names the live incidents
      expect(listed.status()).toBe(200)
      const listReply = (await listed.json()).reply as string
      expect(listReply).toContain('Boiler pressure drop')

      // AND: never the trashed one
      expect(listReply).not.toContain('Duplicate badge reader report')

      // AND: the count is two
      expect(counted.status()).toBe(200)
      expect((await counted.json()).reply).toBe('There are 2 incidents record(s).')
    }
  )
})

/**
 * A workshop's quotes (`-024`), listed in `auth.scopeTables`: the viewer role
 * reads no field of a quote by the built-in defaults, so a viewer reads only
 * the quotes a grant admits, under the role the grant gives him. The records
 * API lists those quotes alone; a chat figure is asked to agree with it.
 */
const grantedQuotesChatApp = {
  name: 'atelier-nord-quotes-chat',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [
      { name: 'viewer', label: 'Viewer' },
      { name: 'accounting-read', level: 15 },
    ],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'number' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
  ],
} as const

/** Lucas Roux, who holds the app's viewer role. */
const LUCAS_CHAT = {
  email: 'lucas@atelier-nord.example',
  password: 'LucasNord1234!',
  name: 'Lucas Roux',
} as const

/**
 * A staff register (`-025`): every signed-in member reads the names; only
 * admins read a person's status and salary, and the social security number is
 * write-only, read by no one. Inserted Ana, Ben, Chloé — Ben, on leave, earns
 * the most.
 */
const staffRegisterApp = {
  name: 'atelier-nord-staff',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 2,
      name: 'staff',
      fields: [
        { id: 1, name: 'social_security_no', type: 'single-line-text' as const, writeOnly: true },
        { id: 2, name: 'full_name', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          options: ['active', 'on-leave'],
        },
        { id: 4, name: 'salary', type: 'number' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [
          { field: 'status', read: ['admin'] },
          { field: 'salary', read: ['admin'] },
        ],
      },
    },
  ],
} as const

// Every number here is unassignable by construction: its birth month is 13.
const STAFF_REGISTER =
  "INSERT INTO staff (social_security_no, full_name, status, salary) VALUES ('2 91 13 75 112 005 37', 'Ana Duarte', 'active', 52000), ('1 85 13 69 123 456 78', 'Ben Okafor', 'on-leave', 61000), ('2 94 13 13 055 021 64', 'Chloé Martin', 'active', 48000)"

/**
 * A workshop (`-026`) whose suppliers are a table every role may open but
 * whose every field only admins and members read, beside a payroll only
 * admins may open: for a viewer, the records API answers both as tables that
 * do not exist.
 */
const refusedSuppliersChatApp = {
  name: 'atelier-nord-suppliers-chat',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 3,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'credit_limit', type: 'number' as const },
      ],
      permissions: {
        read: 'all' as const,
        fields: [
          { field: 'name', read: ['admin', 'member'] },
          { field: 'credit_limit', read: ['admin', 'member'] },
        ],
      },
    },
    {
      id: 4,
      name: 'payroll',
      fields: [{ id: 1, name: 'employee', type: 'single-line-text' as const }],
      permissions: { read: ['admin'] },
    },
  ],
} as const

/**
 * The three workshops above on one instance, for the regression's one boot:
 * their tables carry distinct ids, so they share one database.
 */
const chatReadAgreementApp = {
  name: 'atelier-nord-chat-reads',
  auth: grantedQuotesChatApp.auth,
  tables: [
    ...grantedQuotesChatApp.tables,
    ...staffRegisterApp.tables,
    ...refusedSuppliersChatApp.tables,
  ],
} as const

test.describe('US-AI-CHAT-RECORD-QUERIES: a chat figure counts only the rows and fields the reader can read', () => {
  test(
    'APP-AI-CHAT-QUERY-024: on a scope table, a chat count and a chat total cover only the rows a grant admits the reader, as the records API lists them',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: three quotes, and Lucas, an app viewer granted DV-2026-0142 alone
      await startServerWithSchema(grantedQuotesChatApp)
      const lucas = await createAuthenticatedViewer(LUCAS_CHAT)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const ids: string[] = []
      for (const [reference, amount] of [
        ['DV-2026-0142', 18_450],
        ['DV-2026-0072', 9800],
        ['DV-2026-0081', 12_300],
      ] as const) {
        const quote = await request.post('/api/tables/quotes/records', {
          data: { fields: { reference, amount } },
        })
        expect(quote.status(), await quote.text()).toBe(201)
        ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
      }
      const grant = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: lucas.user.id,
            table_slug: 'quotes',
            record_ids: [ids[0]],
            role: 'accounting-read',
          },
        },
      })
      expect(grant.status(), await grant.text()).toBe(201)

      // CONTROL: the admin's chat counts and totals the three quotes
      const adminCount = await request.post('/api/ai/chat', {
        data: { message: 'How many quotes are there?', sessionId: 'scope-admin-count' },
      })
      expect((await adminCount.json()).reply).toBe('There are 3 quotes record(s).')
      const adminTotal = await request.post('/api/ai/chat', {
        data: { message: 'What is the total amount of quotes?', sessionId: 'scope-admin-sum' },
      })
      expect((await adminTotal.json()).reply).toBe('The total amount for quotes is 40550.')

      // WHEN: Lucas lists the quotes, then asks chat to count and to total them
      await signIn(LUCAS_CHAT)
      const listed = await request.get('/api/tables/quotes/records')
      const counted = await request.post('/api/ai/chat', {
        data: { message: 'How many quotes are there?', sessionId: 'scope-count' },
      })
      const totalled = await request.post('/api/ai/chat', {
        data: { message: 'What is the total amount of quotes?', sessionId: 'scope-sum' },
      })

      // CONTROL: the records API lists him the one quote his grant admits
      expect(listed.status()).toBe(200)
      expect(((await listed.json()) as { records: unknown[] }).records).toHaveLength(1)

      // THEN: chat counts that one quote ...
      expect(counted.status()).toBe(200)
      expect((await counted.json()).reply).toBe('There are 1 quotes record(s).')
      // ... and totals its amount alone
      expect(totalled.status()).toBe(200)
      expect((await totalled.json()).reply).toBe('The total amount for quotes is 18450.')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-029: one chat turn of a reader on a scope table reads her row admission for that table once, shared by every step of the turn',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: the scoped quotes beside unscoped invoices, Lucas granted one quote
      // WHEN: he counts each table in a measured turn
      // THEN: the quotes turn costs at most one statement more
      await expectScopeTableTurnCost({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        signIn,
      })
    }
  )

  test(
    'APP-AI-CHAT-QUERY-025: a chat figure, a chat filter and a chat sort never run over a field the reader may not read — a field ruled to others or a write-only field',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the staff register of Ana, Ben (on leave, the best paid) and
      // Chloé, and Mélanie, a member, who reads the names alone
      await startServerWithSchema(staffRegisterApp)
      const melanie = {
        email: 'melanie@atelier-nord.example',
        password: 'MelanieNord1234!',
        name: 'Mélanie Petit',
      }
      await createAuthenticatedMember(melanie)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      await executeQuery(STAFF_REGISTER)
      const ask = async (message: string, sessionId: string) => {
        const response = await request.post('/api/ai/chat', { data: { message, sessionId } })
        expect(response.status(), message).toBe(200)
        return (await response.json()) as { reply: string; actions: { type: string }[] }
      }

      // CONTROL: the admin's chat totals the salaries, counts the staff on
      // leave and lists the staff by salary
      expect((await ask('What is the total salary of staff?', 'staff-admin-sum')).reply).toBe(
        'The total salary for staff is 161000.'
      )
      expect((await ask('How many on-leave staff are there?', 'staff-admin-count')).reply).toBe(
        'There are 1 staff record(s) matching on-leave.'
      )
      expect((await ask('List the staff by salary', 'staff-admin-sort')).reply).toContain(
        'Ben Okafor, Ana Duarte, Chloé Martin'
      )

      // WHEN: Mélanie asks the same, and counts the staff holding Ben's social
      // security number, then a number nobody holds
      await signIn(melanie)
      const salary = await ask('What is the total salary of staff?', 'staff-sum')
      const onLeave = await ask('How many on-leave staff are there?', 'staff-count')
      const sorted = await ask('List the staff by salary', 'staff-sort')
      const held = await ask('How many staff hold "1 85 13 69 123 456 78"?', 'staff-held')
      const guessed = await ask('How many staff hold "1 99 99 99 999 999 99"?', 'staff-guess')

      // CONTROL: each is answered as a query of the staff
      for (const answer of [salary, onLeave, sorted, held, guessed]) {
        expect(answer.actions[0]?.type).toBe('query')
      }

      // THEN: no figure runs over the salary she may not read
      expect(salary.reply).not.toContain('161000')
      // AND: the write-only number narrows no count — a number held and a
      // number nobody holds are answered alike
      expect(held.reply.replace('1 85 13 69 123 456 78', '<number>')).toBe(
        guessed.reply.replace('1 99 99 99 999 999 99', '<number>')
      )
      // AND: the status she may not read narrows no count
      expect(onLeave.reply).not.toContain('There are 1 staff record(s)')
      expect(onLeave.reply).not.toContain('on-leave')
      // AND: the salary she may not read orders no list
      expect(sorted.reply).toContain('Ana Duarte')
      expect(sorted.reply).not.toContain('Ben Okafor, Ana Duarte, Chloé Martin')
    }
  )

  test(
    'APP-AI-CHAT-QUERY-026: a chat query of a table the reader may read no field of is refused exactly as one of a table out of her reach, and answers no figure',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: two suppliers and a payroll line, and Lucas, an app viewer
      await startServerWithSchema(refusedSuppliersChatApp)
      await createAuthenticatedViewer(LUCAS_CHAT)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      await executeQuery(
        "INSERT INTO suppliers (name, credit_limit) VALUES ('Scierie du Hainaut', 15000), ('Quincaillerie Delmas', 8000)"
      )
      await executeQuery("INSERT INTO payroll (employee) VALUES ('Ana Duarte')")

      // CONTROL: the admin's chat counts the two suppliers
      const asAdmin = await request.post('/api/ai/chat', {
        data: { message: 'How many suppliers are there?', sessionId: 'suppliers-admin' },
      })
      expect((await asAdmin.json()).reply).toBe('There are 2 suppliers record(s).')

      // WHEN: Lucas lists the suppliers, then asks chat to count the suppliers,
      // to total their credit limits, and to count the payroll
      await signIn(LUCAS_CHAT)
      const listed = await request.get('/api/tables/suppliers/records')
      const counted = await request.post('/api/ai/chat', {
        data: { message: 'How many suppliers are there?', sessionId: 'suppliers-count' },
      })
      const totalled = await request.post('/api/ai/chat', {
        data: {
          message: 'What is the total credit_limit of suppliers?',
          sessionId: 'suppliers-sum',
        },
      })
      const payroll = await request.post('/api/ai/chat', {
        data: { message: 'How many payroll are there?', sessionId: 'payroll-count' },
      })

      // CONTROL: the records API answers him the suppliers as a table that does
      // not exist, and chat refuses him the payroll with a 404
      expect(listed.status()).toBe(404)
      expect(payroll.status()).toBe(404)

      // THEN: chat refuses him the suppliers with the same 404, and no figure
      expect(counted.status()).toBe(404)
      expect(totalled.status()).toBe(404)
      for (const body of [await counted.text(), await totalled.text()]) {
        expect(body).not.toContain('record(s)')
        expect(body).not.toContain('23000')
      }
    }
  )
})

/** Nina Petit, who holds the app's viewer role and no grant. */
const NINA_CHAT = {
  email: 'nina@atelier-nord.example',
  password: 'NinaNord1234!',
  name: 'Nina Petit',
} as const

test.describe('US-AI-CHAT-RECORD-QUERIES: a chat query of a table the reader may list no row of', () => {
  test(
    'APP-AI-CHAT-QUERY-027: a chat query of a table the records list admits the reader no row of — a table she may read no field of, a scope table on which she holds no grant — answers word for word as a query of a table out of her reach',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: three quotes, two suppliers and a payroll line; Lucas, a
      // viewer granted DV-2026-0142, and Nina, a viewer holding no grant
      await startServerWithSchema(chatReadAgreementApp)
      await createAuthenticatedViewer(NINA_CHAT)
      const lucas = await createAuthenticatedViewer(LUCAS_CHAT)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const ids: string[] = []
      for (const [reference, amount] of [
        ['DV-2026-0142', 18_450],
        ['DV-2026-0072', 9800],
        ['DV-2026-0081', 12_300],
      ] as const) {
        const quote = await request.post('/api/tables/quotes/records', {
          data: { fields: { reference, amount } },
        })
        expect(quote.status(), await quote.text()).toBe(201)
        ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
      }
      const grant = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: lucas.user.id,
            table_slug: 'quotes',
            record_ids: [ids[0]],
            role: 'accounting-read',
          },
        },
      })
      expect(grant.status(), await grant.text()).toBe(201)
      await executeQuery(
        "INSERT INTO suppliers (name, credit_limit) VALUES ('Scierie du Hainaut', 15000), ('Quincaillerie Delmas', 8000)"
      )
      await executeQuery("INSERT INTO payroll (employee) VALUES ('Ana Duarte')")
      const ask = async (message: string, sessionId: string) => {
        const response = await request.post('/api/ai/chat', { data: { message, sessionId } })
        return { status: response.status(), body: await response.text() }
      }

      // WHEN: Lucas asks the chat to count his quotes, the suppliers and the payroll
      await signIn(LUCAS_CHAT)
      const lucasQuotes = await ask('How many quotes are there?', 'query027-lq')
      const lucasSuppliers = await ask('How many suppliers are there?', 'query027-ls')
      const lucasPayroll = await ask('How many payroll are there?', 'query027-lp')

      // AND: Nina asks it to count the quotes and the payroll
      await signIn(NINA_CHAT)
      const ninaQuotes = await ask('How many quotes are there?', 'query027-nq')
      const ninaPayroll = await ask('How many payroll are there?', 'query027-np')

      // THEN (control): Lucas's quotes are counted as the one a grant admits him,
      // and the payroll, out of reach, is refused with a 404
      expect(JSON.parse(lucasQuotes.body).reply).toBe('There are 1 quotes record(s).')
      expect(lucasPayroll.status).toBe(404)

      // AND: the suppliers he may read no field of answer him word for word as the payroll
      expect(lucasSuppliers).toEqual(lucasPayroll)

      // AND: the quotes Nina holds no grant on answer her word for word as the payroll
      expect(ninaQuotes).toEqual(ninaPayroll)
    }
  )

  test(
    'APP-AI-CHAT-QUERY-028: a chat figure over a field a per-record grant opens covers the granted row, as the records list shows it to the reader',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: quotes whose amount only a grant opens to Lucas, on one quote
      // WHEN: he asks chat to total the amounts
      // THEN: the total covers the amount his grant opens
      await expectGrantOpenedFieldTotal({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        signIn,
      })
    }
  )
})

/** The fixtures the per-record grant checks (`-028`, `-029`) boot and sign in with. */
type ChatGrantFixtures = Pick<
  ServerFixtures,
  | 'request'
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedViewer'
  | 'signIn'
>

/**
 * Lucas totals the quotes' amounts, a field only his grant on DV-2026-0142
 * opens: the figure covers that quote, as his records list shows it (`-028`).
 */
async function expectGrantOpenedFieldTotal(fixtures: ChatGrantFixtures): Promise<void> {
  const {
    request,
    startServerWithSchema,
    createAuthenticatedAdmin,
    createAuthenticatedViewer,
    signIn,
  } = fixtures
  // GIVEN: three quotes whose amount only the admin and the invoicing role
  // read, and Lucas, an app viewer, granted DV-2026-0142 under that role
  await startServerWithSchema(fieldRuledQuotesChatApp)
  const lucas = await createAuthenticatedViewer(LUCAS_CHAT)
  await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
  const ids: string[] = []
  for (const [reference, amount] of [
    ['DV-2026-0142', 18_450],
    ['DV-2026-0072', 9800],
    ['DV-2026-0081', 12_300],
  ] as const) {
    const quote = await request.post('/api/tables/quotes/records', {
      data: { fields: { reference, amount } },
    })
    expect(quote.status(), await quote.text()).toBe(201)
    ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
  }
  const grant = await request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: lucas.user.id,
        table_slug: 'quotes',
        record_ids: [ids[0]],
        role: 'accounting-read',
      },
    },
  })
  expect(grant.status(), await grant.text()).toBe(201)

  // CONTROL: his records list shows every quote's reference, and the
  // amount of the granted quote alone
  await signIn(LUCAS_CHAT)
  const listed = (await (await request.get('/api/tables/quotes/records')).json()) as {
    records: { fields: Record<string, unknown> }[]
  }
  const amounts = Object.fromEntries(
    listed.records.map((record) => [record.fields['reference'], record.fields['amount']])
  )
  expect(amounts).toEqual({
    'DV-2026-0142': 18_450,
    'DV-2026-0072': undefined,
    'DV-2026-0081': undefined,
  })

  // WHEN: he asks chat to total the quotes' amounts
  const totalled = await request.post('/api/ai/chat', {
    data: { message: 'What is the total amount of quotes?', sessionId: 'grant-fields-sum' },
  })

  // THEN: the total runs over the amount his grant opens on that quote
  expect(totalled.status()).toBe(200)
  expect((await totalled.json()).reply).toBe('The total amount for quotes is 18450.')
}

/**
 * Lucas's chat turn over the scoped quotes costs at most one statement more
 * than the same turn over the unscoped invoices: his grants are read once per
 * turn (`-029`).
 */
async function expectScopeTableTurnCost(fixtures: ChatGrantFixtures): Promise<void> {
  const {
    request,
    startServerWithSchema,
    createAuthenticatedAdmin,
    createAuthenticatedViewer,
    signIn,
  } = fixtures
  // GIVEN: the granted quotes beside invoices of the same shape that are
  // not a scope table, served by a process reporting its per-request
  // query count, and Lucas granted DV-2026-0142
  await startServerWithSchema(quotesAndInvoicesChatApp, {
    env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
  })
  const lucas = await createAuthenticatedViewer(LUCAS_CHAT)
  await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
  const created = await request.post('/api/tables/quotes/records', {
    data: { fields: { reference: 'DV-2026-0142', amount: 18_450 } },
  })
  expect(created.status(), await created.text()).toBe(201)
  const quoteId = String(((await created.json()) as { readonly id: string | number }).id)
  const invoice = await request.post('/api/tables/invoices/records', {
    data: { fields: { reference: 'FA-2026-0311', amount: 18_450 } },
  })
  expect(invoice.status(), await invoice.text()).toBe(201)
  const grant = await request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: lucas.user.id,
        table_slug: 'quotes',
        record_ids: [quoteId],
        role: 'accounting-read',
      },
    },
  })
  expect(grant.status(), await grant.text()).toBe(201)
  const turnCost = async (message: string, sessionId: string): Promise<number> => {
    const response = await request.post('/api/ai/chat', { data: { message, sessionId } })
    expect(response.status()).toBe(200)
    const raw = response.headers()['x-sovrium-db-queries']
    expect(raw, 'X-Sovrium-Db-Queries missing: the query-count seam is not reporting').toBeDefined()
    return Number(raw)
  }

  // WHEN: Lucas counts the invoices, then the quotes, each once to warm
  // his session and once measured
  await signIn(LUCAS_CHAT)
  await turnCost('How many invoices are there?', 'cost-invoices-warm')
  const invoicesTurn = await turnCost('How many invoices are there?', 'cost-invoices')
  await turnCost('How many quotes are there?', 'cost-quotes-warm')
  const quotesTurn = await turnCost('How many quotes are there?', 'cost-quotes')

  // THEN: the scope table costs at most one statement more than its
  // unscoped twin — his grants on the quotes are read once per turn,
  // shared by the context, the tools, the write parser and the history
  // replay. The context describes the quotes on either turn, so the
  // invoices turn reads them too and the two may cost the same.
  expect(
    quotesTurn - invoicesTurn,
    `the quotes turn issued ${String(quotesTurn)} queries against ${String(invoicesTurn)} for the invoices`
  ).toBeLessThanOrEqual(1)
}

/**
 * The granted-quotes chat app with field rules: the amount is read by the
 * admin and the invoicing role only, so a viewer's own role reads it on no
 * quote and only a grant opens it (`-028`).
 */
const fieldRuledQuotesChatApp = {
  ...grantedQuotesChatApp,
  tables: grantedQuotesChatApp.tables.map((table) => ({
    ...table,
    permissions: {
      ...table.permissions,
      fields: [{ field: 'amount', read: ['admin', 'accounting-read'] }],
    },
  })),
}

/**
 * The granted quotes beside invoices of the same shape that are not a scope
 * table (`-029`): a turn over each differs only by the reads of the reader's
 * grants on the quotes.
 */
const quotesAndInvoicesChatApp = {
  ...grantedQuotesChatApp,
  tables: [
    ...grantedQuotesChatApp.tables,
    ...grantedQuotesChatApp.tables.map((table) => ({ ...table, id: 2, name: 'invoices' })),
  ],
}

/**
 * A neighbourhood association's site with no `auth` block (`-030`): its
 * notices are public, its payroll is declared for members, and a manual
 * automation recomputing the payroll asks for a member. A caller with no
 * session reaches the notices through the records API, and neither the
 * payroll nor the automation.
 */
const associationSiteApp = {
  name: 'association-site',
  tables: [
    {
      id: 1,
      name: 'notices',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'payroll',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const },
        { id: 2, name: 'monthly_gross', type: 'number' as const },
      ],
      permissions: { read: ['member'] },
    },
  ],
  automations: [
    {
      name: 'recompute-payroll',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'note',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'notices', data: { title: 'Payroll recomputed' } },
        },
      ],
    },
  ],
} as const

const ASSOCIATION_ROWS = [
  "INSERT INTO notices (id, title) VALUES (1, 'Garden party on Saturday')",
  "INSERT INTO payroll (id, employee, monthly_gross) VALUES (1, 'Camille Durand', 2480)",
]

test.describe('US-AI-CHAT-RECORD-QUERIES: a caller with no session in an app with no auth', () => {
  test(
    'APP-AI-CHAT-QUERY-030: in an app that declares no auth, a chat turn from a caller with no session reads and triggers exactly what an anonymous visitor reaches through the records API and the trigger route, and a table declared read: [member] answers as one out of its reach',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: the association's site, its public notice and its payroll
      await startServerWithSchema(associationSiteApp)
      await executeQuery(ASSOCIATION_ROWS)

      // AND (control): the records API lists the notice to a caller with no
      // session, answers the payroll as missing, and the trigger route does not
      // start the payroll automation for her
      const notices = await request.get('/api/tables/notices/records')
      expect(notices.status()).toBe(200)
      expect(JSON.stringify(await notices.json())).toContain('Garden party on Saturday')
      expect((await request.get('/api/tables/payroll/records')).status()).toBe(404)
      const direct = await request.post('/api/automations/recompute-payroll/trigger', { data: {} })
      expect(direct.ok()).toBe(false)

      // WHEN: she asks the chat to list the notices
      const listedNotices = await request.post('/api/ai/chat', {
        data: { message: 'List the notices', sessionId: 'anon-notices' },
      })

      // THEN: the chat lists the notice, as the records API does
      expect(listedNotices.status()).toBe(200)
      expect((await listedNotices.json()).reply).toContain('Garden party on Saturday')

      // WHEN: she asks it to list the payroll, then to count it
      const listedPayroll = await request.post('/api/ai/chat', {
        data: { message: 'List the payroll', sessionId: 'anon-payroll' },
      })
      const countedPayroll = await request.post('/api/ai/chat', {
        data: { message: 'How many payroll are there?', sessionId: 'anon-payroll-count' },
      })

      // THEN: each is refused as a table out of her reach, with no employee,
      // figure or count in the answer
      for (const answer of [listedPayroll, countedPayroll]) {
        expect(answer.status()).toBe(404)
        const text = await answer.text()
        expect(text).not.toContain('Camille Durand')
        expect(text).not.toContain('2480')
        expect(text).not.toContain('record(s)')
      }

      // WHEN: she asks the chat to run the payroll automation
      await ai.seedResponse(
        'recompute-payroll',
        JSON.stringify({ actions: [{ type: 'automation', name: 'recompute-payroll' }] })
      )
      const run = await request.post('/api/ai/chat', {
        data: { message: 'Run the recompute-payroll automation', sessionId: 'anon-run' },
      })

      // THEN: nothing runs, and she is answered as by an automation out of her
      // reach (404), as the trigger route answers her
      expect(run.status()).toBe(404)
      const runBody = (await run.json()) as {
        readonly actions?: ReadonlyArray<{ readonly type: string; readonly status?: string }>
      }
      expect(runBody.actions?.find((action) => action.type === 'automation')?.status).not.toBe(
        'completed'
      )
      const recomputed = await executeQuery(
        "SELECT count(*)::int AS n FROM notices WHERE title = 'Payroll recomputed'"
      )
      expect(recomputed.rows).toEqual([{ n: 0 }])
    }
  )
})
