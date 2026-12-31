/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expect401Unauthorized } from '@/specs/fixtures/auth'

/**
 * The two engines a test runs on in turn: one test id, one fresh database per
 * engine. The file loops rather than using `eachDialect`.
 */
const BOTH_ENGINES = ['sqlite', 'postgres'] as const

/**
 * E2E Tests for Tables API (List, Get-by-ID, Disabled endpoints)
 *
 * Source: src/presentation/api/tables/routes.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (16 tests) - exhaustive coverage
 * 2. @regression test - ONE optimized integration test - efficient workflow validation
 */

/**
 * A public app with no `auth` block: a notes board anyone may read. Every
 * request is anonymous, so no session is ever mounted.
 */
const publicNotesApp = {
  name: 'public-notes-board',
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'contacts',
      fields: [{ id: 1, name: 'full_name', type: 'single-line-text' as const }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/**
 * Four tables, of which only the staff list declares `read`: an archive with
 * no permissions block, a register whose block names a field rule but no
 * operation, and a drafts table whose block names `create` but not `read`.
 */
const undeclaredReadApp = {
  name: 'undeclared-read',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'archive',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'register',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'salary', type: 'integer' as const },
      ],
      permissions: { fields: [{ field: 'salary', read: ['admin'] }] },
    },
    {
      id: 3,
      name: 'drafts',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { create: ['member'] },
    },
    {
      id: 4,
      name: 'staff',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member', 'viewer'] },
    },
  ],
} as const

test.describe('US-TABLES-TABLE-API: Tables API Exposure & Endpoint Configuration', () => {
  // ============================================================================
  // @spec tests - LIST endpoint (one per acceptance criterion)
  // ============================================================================

  test(
    'API-TABLES-LIST-001: should return 200 OK with array of tables',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A running server with tables configured
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            permissions: {
              read: ['admin', 'member'],
            },
          },
          {
            id: 2,
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: ['admin', 'member'],
            },
          },
        ],
      })

      // Create authenticated user (required for the endpoint)
      await createAuthenticatedUser()

      // WHEN: User requests list of all tables
      const response = await request.get('/api/tables', {})

      // THEN: Response should be 200 OK with array of tables
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(Array.isArray(data)).toBe(true)
      expect(data.length).toBeGreaterThanOrEqual(2)

      // Validate schema structure (list endpoint returns minimal table info)
      for (const table of data) {
        // THEN: assertion
        expect(table).toHaveProperty('id')
        expect(table).toHaveProperty('name')
        expect(typeof table.name).toBe('string')
      }
    }
  )

  test(
    'API-TABLES-LIST-002: should return 200 OK with empty array',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A running server with no tables configured (tables: undefined)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        // tables field omitted (undefined) - no tables configured
      })

      // Create authenticated user (required for the endpoint)
      await createAuthenticatedUser()

      // WHEN: User requests list of all tables
      const response = await request.get('/api/tables', {})

      // THEN: Response should be 200 OK with empty array
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(Array.isArray(data)).toBe(true)
      expect(data).toHaveLength(0)
    }
  )

  test(
    'API-TABLES-LIST-003: should return 401 Unauthorized',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A running server with tables configured
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
        ],
      })

      // WHEN: Unauthenticated user requests list of tables
      const response = await request.get('/api/tables')

      // THEN: Response should be 401 Unauthorized using the canonical envelope
      expect(response.status()).toBe(401)
      await expect401Unauthorized(response)
    }
  )

  test(
    'API-TABLES-LIST-004: should return 200 with an empty list to a viewer whose records serve no table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An app whose only table declares no `read`, and a viewer
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
        ],
      })

      // Create a user and set role to 'viewer' manually
      const viewer = await createAuthenticatedUser()

      // Set viewer role manually (admin plugin not enabled in this test)
      await executeQuery(`
        UPDATE auth.user
        SET role = 'viewer'
        WHERE id = '${viewer.user.id}'
      `)

      // WHEN: The viewer requests the list of tables
      const response = await request.get('/api/tables', {})

      // THEN: Returns 200 with an empty list — the table is not named to her,
      // and no role is refused the list as a whole
      expect(response.status()).toBe(200)
      expect(await response.json()).toEqual([])
    }
  )

  test(
    'API-TABLES-LIST-005: should only return tables user has permission to view',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Multiple tables with different permission levels
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'public_projects',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            permissions: {
              read: ['admin', 'member'],
            },
          },
          {
            id: 2,
            name: 'confidential_data',
            fields: [{ id: 1, name: 'secret', type: 'long-text' }],
            permissions: {
              read: ['admin'], // Only admin can read
            },
          },
          {
            id: 3,
            name: 'team_tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: ['admin', 'member'],
            },
          },
        ],
      })

      // Create a user and set role to 'member' manually
      const member = await createAuthenticatedUser()

      // Set member role manually (admin plugin not enabled in this test)
      await executeQuery(`
        UPDATE auth.user
        SET role = 'member'
        WHERE id = '${member.user.id}'
      `)

      // WHEN: Member with limited permissions requests tables
      const response = await request.get('/api/tables', {})

      // THEN: Returns 200 with only permitted tables
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(Array.isArray(data)).toBe(true)
      expect(data.length).toBeGreaterThan(0)
      expect(data.length).toBeLessThan(3) // Not all tables returned

      // Verify confidential table is not in response
      const tableNames = data.map((t: { name: string }) => t.name)
      expect(tableNames).not.toContain('confidential_data')
    }
  )

  test(
    'API-TABLES-LIST-006: a table declaring no read permission is listed to exactly the callers its records endpoint serves',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: an archive with no permissions block, a register whose block
      // names fields but no operation, a drafts table whose block names
      // `create` but not `read`, and a staff list declaring `read` — the
      // control. One gate judges the list and the records, so the list names
      // exactly what the records serve.
      await startServerWithSchema(undeclaredReadApp)
      await executeQuery([
        "INSERT INTO archive (title) VALUES ('Apollo')",
        "INSERT INTO register (title, salary) VALUES ('Harbour office', 52000)",
      ])
      await createAuthenticatedViewer({ email: 'vera@example.com', password: 'Viewer-Pass-2026!' })
      await createAuthenticatedMember({ email: 'mo@example.com', password: 'Member-Pass-2026!' })

      // WHEN: a member and a viewer each list the tables and read every table's records
      const answers: Record<string, unknown> = {}
      for (const [who, email, password] of [
        ['member', 'mo@example.com', 'Member-Pass-2026!'],
        ['viewer', 'vera@example.com', 'Viewer-Pass-2026!'],
      ] as const) {
        await signIn({ email, password })
        const list = await request.get('/api/tables')
        expect(list.status()).toBe(200)
        const listed = ((await list.json()) as { name: string }[]).map((t) => t.name)
        const served: string[] = []
        for (const table of ['archive', 'register', 'drafts', 'staff']) {
          if ((await request.get(`/api/tables/${table}/records`)).status() === 200) {
            served.push(table)
          }
        }
        answers[who] = { listed: [...listed].sort(), served }
      }

      // THEN: each caller is listed exactly the tables her records serve —
      // the member the archive, the register and the staff list, not the
      // drafts; the viewer the staff list alone
      expect(answers).toEqual({
        member: {
          listed: ['archive', 'register', 'staff'],
          served: ['archive', 'register', 'staff'],
        },
        viewer: { listed: ['staff'], served: ['staff'] },
      })
    }
  )

  // ============================================================================
  // @spec tests - GET-BY-ID endpoint (one per acceptance criterion)
  // ============================================================================

  test(
    'API-TABLES-GET-001: should return 200 OK with table configuration',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A running server with existing table
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'single-line-text' },
              { id: 3, name: 'first_name', type: 'single-line-text' },
            ],
            permissions: {
              read: ['admin', 'member'],
            },
          },
        ],
      })

      // Create authenticated user
      await createAuthenticatedUser({
        email: 'test@example.com',
        password: 'password123',
        name: 'Test User',
      })

      // WHEN: User requests table by ID
      const response = await request.get('/api/tables/1', {})

      // THEN: Response should be 200 OK with table configuration
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('id')
      expect(data).toHaveProperty('name')
      expect(data).toHaveProperty('fields')
      // Note: id may be number or string (JSON serialization of bigint)
      expect(['number', 'string']).toContain(typeof data.id)
      expect(typeof data.name).toBe('string')
      expect(Array.isArray(data.fields)).toBe(true)

      // Validate complete table configuration
      // THEN: assertion
      expect(data.name).toBe('users')
      expect(data.fields).toHaveLength(3)
    }
  )

  test(
    'API-TABLES-GET-002: should return 404 Not Found',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A running server with a table (ID 1)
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

      // Create authenticated user
      await createAuthenticatedUser({
        email: 'test@example.com',
        password: 'password123',
        name: 'Test User',
      })

      // WHEN: User requests non-existent table (ID 9999)
      const response = await request.get('/api/tables/9999', {})

      // THEN: Response should be 404 Not Found
      expect(response.status()).toBe(404)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
      expect(data.success).toBe(false)
      expect(data.message).toBe('Resource not found')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-GET-003: should return 401 Unauthorized',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A running server with existing table and auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [{ id: 1, name: 'id', type: 'single-line-text' }],
          },
        ],
      })

      // WHEN: Unauthenticated user requests table by ID
      const response = await request.get('/api/tables/1')

      // THEN: Response should be 401 Unauthorized
      expect(response.status()).toBe(401)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-TABLES-GET-004: should return 404 when user lacks read permission for table (S1 anti-enumeration)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A viewer user without permission to access confidential table
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'confidential',
            fields: [
              { id: 1, name: 'secret_data', type: 'long-text' },
              { id: 2, name: 'classification', type: 'single-line-text' },
            ],
            // Read by admins only: the definition admits exactly whom the
            // records admit, so the refusal below needs a table whose records
            // refuse the caller.
            permissions: { read: ['admin'] },
          },
        ],
      })

      // Create authenticated user (viewer role by default)
      await createAuthenticatedUser({
        email: 'viewer@example.com',
        password: 'password123',
        name: 'Test Viewer',
      })

      // WHEN: User requests table they don't have permission to access
      const response = await request.get('/api/tables/1', {})

      // THEN: Returns 404 NOT_FOUND (anti-enumeration per S1 — never 403 for authenticated-but-unauthorized;
      // table existence MUST NOT leak via status code)
      expect(response.status()).toBe(404)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
      expect(data.success).toBe(false)
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-GET-005: should include fields array with types in response',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: A running server with a table containing multiple field types
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'member',
        },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'active', type: 'checkbox' },
              { id: 4, name: 'priority', type: 'integer' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['admin', 'member'],
            },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: GET /api/tables/1
      const response = await request.get('/api/tables/1')

      // THEN: Response includes fields array with type info
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(Array.isArray(data.fields)).toBe(true)
      expect(data.fields.length).toBeGreaterThanOrEqual(3)

      const titleField = data.fields.find((f: any) => f.name === 'title')
      expect(titleField).toBeDefined()
      expect(titleField.type).toBe('single-line-text')

      const activeField = data.fields.find((f: any) => f.name === 'active')
      expect(activeField).toBeDefined()
      expect(activeField.type).toBe('checkbox')
    }
  )

  test(
    'API-TABLES-GET-006: should include views array in response',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: A running server with a table configured with read permissions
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
            permissions: {
              read: ['admin', 'member'],
            },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: GET /api/tables/1
      const response = await request.get('/api/tables/1')

      // THEN: Response includes views property
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data).toHaveProperty('views')
      expect(Array.isArray(data.views)).toBe(true)
    }
  )

  test(
    'API-TABLES-GET-007: should include permissions configuration in response',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: A running server with a table that has specific read and create permissions
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'member',
        },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['member'],
              create: ['admin'],
            },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: GET /api/tables/1
      const response = await request.get('/api/tables/1')

      // THEN: Response includes permissions
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data).toHaveProperty('permissions')
      expect(data.permissions).toHaveProperty('read')
      expect(data.permissions).toHaveProperty('create')
    }
  )

  // ============================================================================
  // @spec tests - DISABLED (no tables configured) endpoint behavior
  // ============================================================================

  test(
    'API-TABLES-DISABLED-001: should return 200 with empty array for list tables endpoint when no tables configured',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Server with auth enabled but no tables configuration
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        // No tables config - tables list returns empty array
      })

      // Create authenticated user (required for API access)
      await createAuthenticatedUser()

      // WHEN: Authenticated user requests list of tables
      const response = await request.get('/api/tables')

      // THEN: Returns 200 OK with empty array (no tables configured)
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(Array.isArray(data)).toBe(true)
      expect(data).toHaveLength(0)
    }
  )

  test(
    'API-TABLES-DISABLED-002: should return 404 for get table endpoint when no tables configured',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Server with auth enabled but no tables configuration
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        // No tables config - specific table returns 404
      })

      // Create authenticated user (required for API access)
      await createAuthenticatedUser()

      // WHEN: Authenticated user attempts to get a specific table
      const response = await request.get('/api/tables/1')

      // THEN: Returns 404 Not Found (table does not exist)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-TABLES-DISABLED-003: should return 404 for records endpoints when no tables configured',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Server with auth enabled but no tables configuration
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        // No tables config - records endpoint returns 404 (table not found)
      })

      // Create authenticated user (required for API access)
      await createAuthenticatedUser()

      // WHEN: Authenticated user attempts to access records endpoint
      const response = await request.get('/api/tables/1/records')

      // THEN: Returns 404 Not Found (table does not exist)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-TABLES-DISABLED-004: should return 404 for create record endpoint when no tables configured',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Server with auth enabled but no tables configuration
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        // No tables config - create record returns 404 (table not found)
      })

      // Create authenticated user (required for API access)
      await createAuthenticatedUser()

      // WHEN: Authenticated user attempts to create a record
      const response = await request.post('/api/tables/1/records', {
        data: {
          name: 'Test Record',
        },
      })

      // THEN: Returns 404 Not Found (table does not exist)
      expect(response.status()).toBe(404)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration across list, get-by-id, and disabled
  // Multi-server: each block restarts the server to reach scenarios that need
  // different table configs / auth state. resetPublicSchema() between restarts
  // prevents session/auth/table leakage between scenarios.
  // ============================================================================

  test(
    'API-TABLES-TABLE-API-REGRESSION: full tables API workflow across list, get-by-id, and disabled endpoints',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      executeQuery,
      createAuthenticatedAdmin,
      signIn,
      createAuthenticatedViewer,
    }) => {
      test.setTimeout(180_000)

      // Multi-server regression: cycles through independent table configurations
      // (multi-table + permissions, single rich table for GET-by-id, no-tables).
      // resetPublicSchema() clears app + auth state so each block runs against
      // a clean database.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── Server A: multi-table config for LIST endpoint scenarios ──

      await test.step('API-TABLES-LIST-003: unauthenticated list returns 401', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'tables-api-regression-list',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'projects',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              permissions: { read: ['admin', 'member'] },
            },
          ],
        })

        const response = await request.get('/api/tables')
        expect(response.status()).toBe(401)
        await expect401Unauthorized(response)
      })

      await test.step('API-TABLES-LIST-004: a viewer whose records serve no table gets 200 with an empty list', async () => {
        const viewer = await createAuthenticatedUser({
          email: 'viewer-list@example.com',
          password: 'password123',
          name: 'Viewer User',
        })
        await executeQuery(`
          UPDATE auth.user
          SET role = 'viewer'
          WHERE id = '${viewer.user.id}'
        `)

        const response = await request.get('/api/tables', {})
        expect(response.status()).toBe(200)
        expect(await response.json()).toEqual([])
      })

      await test.step('API-TABLES-LIST-005: member only sees tables they have read permission for', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'tables-api-regression-list-mixed',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'public_projects',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              permissions: { read: ['admin', 'member'] },
            },
            {
              id: 2,
              name: 'confidential_data',
              fields: [{ id: 1, name: 'secret', type: 'long-text' }],
              permissions: { read: ['admin'] },
            },
            {
              id: 3,
              name: 'team_tasks',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              permissions: { read: ['admin', 'member'] },
            },
          ],
        })

        const member = await createAuthenticatedUser({
          email: 'member-list@example.com',
          password: 'password123',
          name: 'Member User',
        })
        await executeQuery(`
          UPDATE auth.user
          SET role = 'member'
          WHERE id = '${member.user.id}'
        `)

        const response = await request.get('/api/tables', {})
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(Array.isArray(data)).toBe(true)
        expect(data.length).toBeGreaterThan(0)
        expect(data.length).toBeLessThan(3)
        const tableNames = data.map((t: { name: string }) => t.name)
        expect(tableNames).not.toContain('confidential_data')
      })

      await test.step('API-TABLES-LIST-001: list returns 200 OK with array of tables (id, name)', async () => {
        // Reuse current server (member auth + 3 tables). Member can see permitted tables.
        const response = await request.get('/api/tables', {})
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(Array.isArray(data)).toBe(true)
        expect(data.length).toBeGreaterThanOrEqual(1)
        for (const table of data) {
          expect(table).toHaveProperty('id')
          expect(table).toHaveProperty('name')
          expect(typeof table.name).toBe('string')
        }
      })

      // ── Server B: rich single-table config for GET-by-id scenarios ──

      await test.step('API-TABLES-GET-003: unauthenticated get-by-id returns 401', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'tables-api-regression-get',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            defaultRole: 'member',
          },
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'active', type: 'checkbox' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                read: ['member'],
                create: ['admin'],
              },
            },
            {
              id: 2,
              name: 'confidential',
              fields: [
                { id: 1, name: 'secret_data', type: 'long-text' },
                { id: 2, name: 'classification', type: 'single-line-text' },
              ],
              // Read by admins only (API-TABLES-GET-004).
              permissions: { read: ['admin'] },
            },
          ],
        })

        const response = await request.get('/api/tables/1')
        expect(response.status()).toBe(401)
      })

      await test.step('API-TABLES-GET-001: authenticated member retrieves table by id with full configuration', async () => {
        await createAuthenticatedMember({
          email: 'member-get@example.com',
          password: 'password123',
        })

        const response = await request.get('/api/tables/1', {})
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data).toHaveProperty('name')
        expect(data).toHaveProperty('fields')
        expect(['number', 'string']).toContain(typeof data.id)
        expect(typeof data.name).toBe('string')
        expect(Array.isArray(data.fields)).toBe(true)
        expect(data.name).toBe('articles')
      })

      await test.step('API-TABLES-GET-005: response includes fields array with type information', async () => {
        const response = await request.get('/api/tables/1', {})
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(Array.isArray(data.fields)).toBe(true)
        expect(data.fields.length).toBeGreaterThanOrEqual(3)

        const titleField = data.fields.find((f: any) => f.name === 'title')
        expect(titleField).toBeDefined()
        expect(titleField.type).toBe('single-line-text')

        const activeField = data.fields.find((f: any) => f.name === 'active')
        expect(activeField).toBeDefined()
        expect(activeField.type).toBe('checkbox')
      })

      await test.step('API-TABLES-GET-006: response includes views array', async () => {
        const response = await request.get('/api/tables/1', {})
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('views')
        expect(Array.isArray(data.views)).toBe(true)
      })

      await test.step('API-TABLES-GET-007: response includes permissions configuration', async () => {
        const response = await request.get('/api/tables/1', {})
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('permissions')
        expect(data.permissions).toHaveProperty('read')
        expect(data.permissions).toHaveProperty('create')
      })

      await test.step('API-TABLES-GET-002: non-existent table id returns 404', async () => {
        const response = await request.get('/api/tables/9999', {})
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-GET-004: member without read permission on confidential table gets 404 (S1 anti-enumeration)', async () => {
        const response = await request.get('/api/tables/2', {})
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      // ── Server C: no-tables-configured (DISABLED) scenarios ──

      await test.step('API-TABLES-LIST-002 & API-TABLES-DISABLED-001: list returns 200 with empty array when no tables configured', async () => {
        // Combined: both ACs assert the same observable behavior — list endpoint
        // returns 200 OK with an empty array when the AppSchema declares no tables.
        // API-TABLES-LIST-002 covers the no-tables case for the LIST endpoint.
        // API-TABLES-DISABLED-001 covers the no-tables case for the disabled-endpoint surface.
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'tables-api-regression-disabled',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          // No tables config
        })
        await createAuthenticatedUser({
          email: 'disabled-user@example.com',
          password: 'password123',
          name: 'Disabled Tester',
        })

        const response = await request.get('/api/tables')
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(Array.isArray(data)).toBe(true)
        expect(data).toHaveLength(0)
      })

      await test.step('API-TABLES-DISABLED-002: get-by-id returns 404 when no tables configured', async () => {
        const response = await request.get('/api/tables/1')
        expect(response.status()).toBe(404)
      })

      await test.step('API-TABLES-DISABLED-003: records endpoint returns 404 when no tables configured', async () => {
        const response = await request.get('/api/tables/1/records')
        expect(response.status()).toBe(404)
      })

      await test.step('API-TABLES-DISABLED-004: create-record endpoint returns 404 when no tables configured', async () => {
        const response = await request.post('/api/tables/1/records', {
          data: { name: 'Test Record' },
        })
        expect(response.status()).toBe(404)
      })

      // ── Story: API-TABLES-TABLE-API-REGRESSION-2 ──
      {
        for (const dialect of BOTH_ENGINES) {
          await test.step('API-TABLES-TABLE-API-REGRESSION-2: a visitor of a public app without auth discovers its tables, on either engine', async () => {
            await startServerWithSchema(publicNotesApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
          })

          await test.step('API-TABLES-LIST-007: the table list answers 200 with the tables', async () => {
            const response = await request.get('/api/tables')
            expect(response.status()).toBe(200)
            const data = (await response.json()) as readonly { name: string }[]
            expect(data.map((table) => table.name).sort()).toEqual(['contacts', 'notes'])
          })
        }
      }

      // ── Story: API-TABLES-TABLE-API-REGRESSION-3 ──
      {
        await test.step('API-TABLES-TABLE-API-REGRESSION-3: a project office lists and opens exactly the tables its records serve each caller', async () => {
          await startServerWithSchema(projectOfficeApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'pmo@office.example', password: 'Admin123!' })
          const { user: fatou } = await createAuthenticatedMember({
            email: 'fatou@office.example',
            password: 'Pass123!',
          })
          await signIn({ email: 'pmo@office.example', password: 'Admin123!' })
          await joinGroups(request, [['finance', fatou.id]])
        })

        await test.step('API-TABLES-GET-008: an admin opens every table, an undeclared read and an inherited one included', async () => {
          for (const table of ['milestones', 'notes', 'archive', 'drafts']) {
            expect((await request.get(`/api/tables/${table}`)).status(), table).toBe(200)
          }
        })

        await signIn({ email: 'fatou@office.example', password: 'Pass123!' })

        await test.step('API-TABLES-LIST-008: the ledgers granted to her group are listed to her', async () => {
          expect(await listedTableNames(request)).toContain('ledgers')
        })

        await test.step('API-TABLES-LIST-009: the narrowed budgets are not listed, the inherited milestones are', async () => {
          const listed = await listedTableNames(request)
          expect(listed).not.toContain('budgets')
          expect(listed).toContain('milestones')
        })

        await test.step('API-TABLES-GET-008: a member opens what her records serve and gets the missing table 404 for the rest', async () => {
          const missingBody = await (await request.get('/api/tables/no_such_table')).json()
          expect((await request.get('/api/tables/notes')).status()).toBe(200)
          expect((await request.get('/api/tables/milestones')).status()).toBe(200)
          const budgets = await request.get('/api/tables/budgets')
          expect(budgets.status()).toBe(404)
          expect(await budgets.json()).toEqual(missingBody)
        })
      }

      // ── Story: API-TABLES-TABLE-API-REGRESSION-4 ──
      {
        await test.step('API-TABLES-TABLE-API-REGRESSION-4: a viewer lists exactly the tables her records serve', async () => {
          await startServerWithSchema(staffIntranetApp, { freshDatabase: true })
          await createAuthenticatedViewer({ email: 'nora.viewer@intranet.example' })
        })

        await test.step('API-TABLES-LIST-010: a viewer lists exactly the tables whose records she may read', async () => {
          expect([...(await listedTableNames(request))].sort()).toEqual([
            'announcements',
            'handbook',
          ])
        })
      }

      // ── Story: API-TABLES-TABLE-API-REGRESSION-5 ──
      {
        await test.step('API-TABLES-TABLE-API-REGRESSION-5: a table declaring no read permission is listed to exactly the callers its records serve', async () => {
          await startServerWithSchema(undeclaredReadApp, { freshDatabase: true })
          await executeQuery("INSERT INTO archive (title) VALUES ('Apollo')")
          await createAuthenticatedMember({ email: 'mo@example.com' })
        })

        await test.step('API-TABLES-LIST-006: the member is listed the undeclared archive her records serve, not the drafts they refuse', async () => {
          expect((await request.get('/api/tables/archive/records')).status()).toBe(200)
          expect((await request.get('/api/tables/drafts/records')).status()).toBe(404)
          const listed = ((await (await request.get('/api/tables')).json()) as { name: string }[])
            .map((t) => t.name)
            .sort()
          expect(listed).toEqual(['archive', 'register', 'staff'])
        })
      }
    }
  )

  // In an app with no `auth` block no session is ever mounted: the list answers as the records
  // endpoint of the same tables does.
  test(
    'API-TABLES-LIST-007: in an app without auth, listing the tables answers the tables, never 500',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: a public notes board with no auth, whose records anyone may read
        await startServerWithSchema(publicNotesApp, { databaseEngine: dialect })
        const records = await request.get('/api/tables/notes/records')
        expect(records.status()).toBe(200)

        // WHEN: a visitor lists the tables
        const response = await request.get('/api/tables')

        // THEN: the list answers 200 with both tables, as it does for a signed-in reader
        expect(response.status()).toBe(200)
        const data = (await response.json()) as readonly { id: unknown; name: string }[]
        expect(data.map((table) => table.name).sort()).toEqual(['contacts', 'notes'])
        for (const table of data) {
          expect(table).toHaveProperty('id')
        }
      }
    }
  )
})

/**
 * A project office whose tables reach their readers through every road the
 * records API resolves: a grant by role (`projects`), a read inherited from a
 * parent (`milestones`), an override narrowing the inherited read to admins
 * (`budgets`), no permissions block at all (`notes`), a grant naming members
 * only (`archive`), a gated block that names no read (`drafts`), and a grant
 * given to the finance group (`ledgers`).
 */
const projectOfficeApp = {
  name: 'project-office',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    groups: [
      { name: 'finance', description: 'Approves and tracks spending' },
      { name: 'marketing', description: 'Runs campaigns' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member'] as readonly string[] },
    },
    {
      id: 2,
      name: 'milestones',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { inherit: 'projects' },
    },
    {
      id: 3,
      name: 'budgets',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: {
        read: ['admin', 'member'] as readonly string[],
        inherit: 'projects',
        override: { read: ['admin'] as readonly string[] },
      },
    },
    {
      id: 4,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
    {
      id: 5,
      name: 'archive',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: ['member'] as readonly string[] },
    },
    {
      id: 6,
      name: 'drafts',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { create: ['admin'] as readonly string[] },
    },
    {
      id: 7,
      name: 'ledgers',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'group:finance'] as readonly string[] },
    },
  ],
} as const

/** The admin adds each user to the named group. */
const joinGroups = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request'],
  memberships: ReadonlyArray<readonly [group: string, userId: string]>
): Promise<void> => {
  const { teams } = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
    teams: Array<{ id: string; name: string }>
  }
  for (const [group, userId] of memberships) {
    const added = await request.post('/api/auth/organization/add-team-member', {
      data: { teamId: teams.find((team) => team.name === group)?.id, userId },
    })
    expect(added.status()).toBe(200)
  }
}

/** The names `GET /api/tables` lists to the signed-in caller. */
const listedTableNames = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request']
): Promise<readonly string[]> => {
  const listed = await request.get('/api/tables')
  expect(listed.status()).toBe(200)
  return ((await listed.json()) as ReadonlyArray<{ name: string }>).map((table) => table.name)
}

test.describe('US-TABLES-TABLE-API: the tables a caller is shown are the tables a caller reads', () => {
  test(
    'API-TABLES-LIST-008: a table granted to a group is listed to the members of that group, and not to a member of another group',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the project office; Fatou in finance, Marc in marketing
      await startServerWithSchema(projectOfficeApp)
      await createAuthenticatedAdmin({ email: 'pmo@office.example', password: 'Admin123!' })
      const { user: fatou } = await createAuthenticatedMember({
        email: 'fatou@office.example',
        password: 'Pass123!',
      })
      const { user: marc } = await createAuthenticatedMember({
        email: 'marc@office.example',
        password: 'Pass123!',
      })
      await signIn({ email: 'pmo@office.example', password: 'Admin123!' })
      await joinGroups(request, [
        ['finance', fatou.id],
        ['marketing', marc.id],
      ])

      // AND (control): the ledgers' records admit Fatou
      await signIn({ email: 'fatou@office.example', password: 'Pass123!' })
      expect((await request.get('/api/tables/ledgers/records')).status()).toBe(200)

      // WHEN: she lists the tables
      // THEN: the ledgers are among them, beside the projects her role reads
      const fatouTables = await listedTableNames(request)
      expect(fatouTables).toContain('projects')
      expect(fatouTables).toContain('ledgers')

      // WHEN: Marc, in marketing, lists them
      await signIn({ email: 'marc@office.example', password: 'Pass123!' })
      expect((await request.get('/api/tables/ledgers/records')).status()).toBe(404)

      // THEN: the ledgers are not among them
      expect(await listedTableNames(request)).not.toContain('ledgers')
    }
  )

  test(
    'API-TABLES-LIST-009: the list never names a table whose records refuse the caller, an override narrowing the inherited read included, and names a table whose read the caller holds through inheritance',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: the project office, and Paula, a member
      await startServerWithSchema(projectOfficeApp)
      await createAuthenticatedMember({ email: 'paula@office.example' })

      // AND (control): the budgets' records refuse her; the milestones' records answer her
      expect((await request.get('/api/tables/budgets/records')).status()).toBe(404)
      expect((await request.get('/api/tables/milestones/records')).status()).toBe(200)

      // WHEN: she lists the tables
      const listed = await listedTableNames(request)

      // THEN: the budgets are not named, the milestones are
      expect(listed).not.toContain('budgets')
      expect(listed).toContain('milestones')
    }
  )

  test(
    'API-TABLES-GET-008: a table definition admits exactly the callers its records admit and refuses the others with the 404 of a table that does not exist, through inheritance, an override, an undeclared read and the admin override',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the project office
      await startServerWithSchema(projectOfficeApp)

      // The records route's answer for each table (the control)
      const recordsAdmit = {
        member: {
          projects: 200,
          milestones: 200,
          budgets: 404,
          notes: 200,
          archive: 200,
          drafts: 404,
        },
        admin: {
          projects: 200,
          milestones: 200,
          budgets: 200,
          notes: 200,
          archive: 200,
          drafts: 200,
        },
      } as const

      for (const [caller, expected] of Object.entries(recordsAdmit)) {
        if (caller === 'member') await createAuthenticatedMember({ email: 'paula@office.example' })
        else await createAuthenticatedAdmin({ email: 'pmo@office.example' })
        const missing = await request.get('/api/tables/no_such_table')
        expect(missing.status()).toBe(404)
        const missingBody = await missing.json()

        for (const [table, status] of Object.entries(expected)) {
          // AND (control): the records route answers this caller as stated
          expect(
            (await request.get(`/api/tables/${table}/records`)).status(),
            `${caller} ${table} records`
          ).toBe(status)

          // WHEN: the caller asks for the table's definition
          const definition = await request.get(`/api/tables/${table}`)

          // THEN: it answers as the records do; a refusal is the missing table's 404
          expect(definition.status(), `${caller} ${table} definition`).toBe(status)
          if (status === 404) expect(await definition.json()).toEqual(missingBody)
          else expect((await definition.json()).name).toBe(table)
        }
      }
    }
  )
})

/**
 * A staff intranet read by viewers: two tables a viewer may read (one through
 * `'authenticated'`, one naming her role), one only an admin reads, and one
 * whose `read` was never declared.
 */
const staffIntranetApp = {
  name: 'staff-intranet',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'announcements',
      fields: [{ id: 1, name: 'headline', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'handbook',
      fields: [{ id: 1, name: 'chapter', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member', 'viewer'] as readonly string[] },
    },
    {
      id: 3,
      name: 'payroll',
      fields: [{ id: 1, name: 'employee', type: 'single-line-text' as const }],
      permissions: { read: ['admin'] as readonly string[] },
    },
    {
      id: 4,
      name: 'scratchpad',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
    },
  ],
} as const

test.describe('US-TABLES-TABLE-API: a viewer lists the tables she reads', () => {
  // The table list answers exactly the tables the records route admits the
  // caller to, for every role: a viewer is never refused the list as a whole.
  test(
    'API-TABLES-LIST-010: a viewer lists exactly the tables whose records she may read',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedViewer }) => {
      // GIVEN: the staff intranet, and Nora, a viewer
      await startServerWithSchema(staffIntranetApp)
      await createAuthenticatedViewer({ email: 'nora.viewer@intranet.example' })

      // AND (control): the records route serves her the announcements and the
      // handbook, and refuses her the payroll and the undeclared scratchpad
      for (const [table, status] of [
        ['announcements', 200],
        ['handbook', 200],
        ['payroll', 404],
        ['scratchpad', 404],
      ] as const) {
        expect((await request.get(`/api/tables/${table}/records`)).status(), table).toBe(status)
      }

      // WHEN: she lists the tables
      const response = await request.get('/api/tables')

      // THEN: 200, naming exactly the two tables her records serve
      expect(response.status()).toBe(200)
      const names = ((await response.json()) as ReadonlyArray<{ name: string }>)
        .map((table) => table.name)
        .sort()
      expect(names).toEqual(['announcements', 'handbook'])
    }
  )
})
