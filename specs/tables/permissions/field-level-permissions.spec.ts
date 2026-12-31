/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Field-Level Permissions (API-Level Enforcement)
 *
 * PURPOSE: Verify field-level permissions are enforced at the API layer
 *
 * TESTING STRATEGY:
 * - Tests authenticate as different roles (member, viewer, admin)
 * - Make HTTP requests to /api/tables/{id}/records
 * - Assert on HTTP status codes and field presence/absence in response
 *
 * FIELD PERMISSION BEHAVIOR:
 * - read: ['admin'] → field only visible to admin, excluded from member response
 * - read: 'authenticated' → field visible to any authenticated user (member, admin)
 * - read: 'all' → field visible to all authenticated users with table access
 * - No read specified → field inherits table-level permissions (visible to all with table access)
 * - write: ['admin'] → only admin can update this field (API-enforced)
 *
 * NOTE: Tests 002, 005, 008 test field-level write enforcement at the API layer.
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (9 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-TABLES-PERMISSIONS-003: Field-Level Permissions', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-PERMISSIONS-001: should exclude salary field for member when field has admin-only read permission',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: field 'salary' with read permission restricted to 'admin' role
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'salary', type: 'decimal' },
              { id: 4, name: 'department', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              fields: [{ field: 'salary', read: ['admin'] }],
            },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO employees (name, salary, department) VALUES ('Alice', 75000.00, 'Engineering'), ('Bob', 65000.00, 'Marketing')`
      )

      // WHEN: member requests records via API
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.get('/api/tables/1/records')

      // THEN: member gets 200 but salary field is excluded
      expect(memberResponse.status()).toBe(200)
      const memberData = await memberResponse.json()
      expect(memberData.records).toHaveLength(2)
      expect(memberData.records[0].fields).toHaveProperty('name', 'Alice')
      expect(memberData.records[0].fields).toHaveProperty('department', 'Engineering')
      expect(memberData.records[0].fields).not.toHaveProperty('salary')

      // WHEN: admin requests records via API
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const adminResponse = await request.get('/api/tables/1/records')

      // THEN: admin gets 200 with salary field included
      expect(adminResponse.status()).toBe(200)
      const adminData = await adminResponse.json()
      expect(adminData.records[0].fields).toHaveProperty('name', 'Alice')
      expect(adminData.records[0].fields).toHaveProperty('salary')
      expect(adminData.records[0].fields).toHaveProperty('department', 'Engineering')
    }
  )

  test(
    'APP-TABLES-FIELD-PERMISSIONS-002: should reject email update by member when field has admin-only write permission',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: field 'email' with write permission restricted to 'admin' role
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'email', type: 'single-line-text' },
              { id: 4, name: 'bio', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              fields: [{ field: 'email', write: ['admin'] }],
            },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO users (name, email, bio) VALUES ('Alice', 'alice@example.com', 'Software engineer')`
      )

      // WHEN: member attempts to update email via API
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.patch('/api/tables/1/records/1', {
        data: { fields: { email: 'hacked@example.com' } },
      })

      // THEN: member gets 404 (field write restricted to admin)
      // S1: anti-enumeration
      expect(memberResponse.status()).toBe(404)

      // WHEN: admin updates email via API
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const adminResponse = await request.patch('/api/tables/1/records/1', {
        data: { fields: { email: 'admin.updated@example.com' } },
      })

      // THEN: admin gets 200 (field write allowed)
      expect(adminResponse.status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-FIELD-PERMISSIONS-003: should filter fields based on multiple different read permissions per role',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: multiple fields with different read permissions
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'staff',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'email', type: 'single-line-text' },
              { id: 4, name: 'salary', type: 'decimal' },
              { id: 5, name: 'department', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              fields: [
                { field: 'email', read: 'authenticated' },
                { field: 'salary', read: ['admin'] },
                { field: 'department', read: 'all' },
              ],
            },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO staff (name, email, salary, department) VALUES ('Alice', 'alice@example.com', 80000.00, 'Engineering')`
      )

      // WHEN: member (authenticated) requests records via API
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.get('/api/tables/1/records')

      // THEN: member sees name, email (authenticated), department (all) but NOT salary (admin)
      expect(memberResponse.status()).toBe(200)
      const memberData = await memberResponse.json()
      expect(memberData.records[0].fields).toHaveProperty('name', 'Alice')
      expect(memberData.records[0].fields).toHaveProperty('email', 'alice@example.com')
      expect(memberData.records[0].fields).toHaveProperty('department', 'Engineering')
      expect(memberData.records[0].fields).not.toHaveProperty('salary')

      // WHEN: admin requests records via API
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const adminResponse = await request.get('/api/tables/1/records')

      // THEN: admin sees ALL fields
      expect(adminResponse.status()).toBe(200)
      const adminData = await adminResponse.json()
      expect(adminData.records[0].fields).toHaveProperty('name', 'Alice')
      expect(adminData.records[0].fields).toHaveProperty('email', 'alice@example.com')
      expect(adminData.records[0].fields).toHaveProperty('salary')
      expect(adminData.records[0].fields).toHaveProperty('department', 'Engineering')
    }
  )

  test(
    'APP-TABLES-FIELD-PERMISSIONS-004: should include status field for all authenticated users when field has public read permission',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: field 'status' with public read permission
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'status', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              fields: [{ field: 'status', read: 'all', write: ['admin'] }],
            },
          },
        ],
      })

      await executeQuery(`INSERT INTO tickets (title, status) VALUES ('Bug #123', 'open')`)

      // WHEN: member requests records via API
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.get('/api/tables/1/records')

      // THEN: member sees status field (read: 'all' includes all authenticated users)
      expect(memberResponse.status()).toBe(200)
      const memberData = await memberResponse.json()
      expect(memberData.records[0].fields).toHaveProperty('title', 'Bug #123')
      expect(memberData.records[0].fields).toHaveProperty('status', 'open')

      // WHEN: admin requests records via API
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const adminResponse = await request.get('/api/tables/1/records')

      // THEN: admin also sees status field
      expect(adminResponse.status()).toBe(200)
      const adminData = await adminResponse.json()
      expect(adminData.records[0].fields).toHaveProperty('title', 'Bug #123')
      expect(adminData.records[0].fields).toHaveProperty('status', 'open')
    }
  )

  // Test 005: role-based field write restriction (member vs viewer).
  test(
    'APP-TABLES-FIELD-PERMISSIONS-005: should restrict notes field write to member role via API',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signOut,
    }) => {
      // GIVEN: field 'notes' with write permission restricted to 'member' role.
      //
      // `update` explicitly admits BOTH roles under test. Without it the
      // table-level default denies viewers outright (`hasUpdatePermission`
      // returns false for 'viewer' whenever no explicit `update` rule is
      // declared), so the viewer would be rejected before the field-level
      // rule was ever consulted — and this test would stay green with the
      // `fields` block deleted entirely. Granting viewer table-level update
      // makes the field rule the only thing that can produce the 404.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'notes', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              // The writers read the table: a write to a stored record needs it.
              read: ['member', 'viewer'],
              update: ['member', 'viewer'],
              fields: [{ field: 'notes', write: ['member'] }],
            },
          },
        ],
      })

      await executeQuery(`INSERT INTO tasks (title, notes) VALUES ('Task 1', 'Initial notes')`)

      // WHEN: member updates notes via API
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.patch('/api/tables/1/records/1', {
        data: { fields: { notes: 'Updated by member' } },
      })

      // THEN: member gets 200 (write: ['member'] allows member)
      expect(memberResponse.status()).toBe(200)

      // WHEN: viewer attempts to update notes via API
      await signOut()
      await createAuthenticatedViewer({ email: 'viewer@example.com' })
      const viewerResponse = await request.patch('/api/tables/1/records/1', {
        data: { fields: { notes: 'Hacked' } },
      })

      // THEN: viewer gets 404 — rejected by the FIELD rule, having already
      // cleared the table-level `update` gate above.
      // S1: anti-enumeration
      expect(viewerResponse.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-FIELD-PERMISSIONS-006: should include all fields when no field-level permissions are specified',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: table with empty fields permission array (no field-level restrictions)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'posts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'content', type: 'single-line-text' },
              { id: 4, name: 'created_at', type: 'datetime' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'authenticated',
              fields: [],
            },
          },
        ],
      })

      await executeQuery(`INSERT INTO posts (title, content) VALUES ('Post 1', 'Content 1')`)

      // WHEN: member requests records via API
      await createAuthenticatedMember({ email: 'member@example.com' })
      const response = await request.get('/api/tables/1/records')

      // THEN: all fields are included (no field-level restrictions)
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.records).toHaveLength(1)
      expect(data.records[0].fields).toHaveProperty('title', 'Post 1')
      expect(data.records[0].fields).toHaveProperty('content', 'Content 1')
      // created_at is present but null (no default value and not provided in INSERT)
      expect(data.records[0].fields).toHaveProperty('created_at')
    }
  )

  test(
    'APP-TABLES-FIELD-PERMISSIONS-007: should demonstrate field filtering where member sees base fields but admin sees all',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: table with explicit table-level read for member+admin, field-level admin-only fields
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'salary', type: 'decimal' },
              { id: 4, name: 'ssn', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['member', 'admin'],
              fields: [
                { field: 'salary', read: ['admin'] },
                { field: 'ssn', read: ['admin'] },
              ],
            },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO employees (name, salary, ssn) VALUES ('Alice', 75000.00, '000-45-6789'), ('Bob', 65000.00, '987-65-4321')`
      )

      // WHEN: member requests records via API
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.get('/api/tables/1/records')

      // THEN: member sees name but NOT salary or ssn (filtered by application layer)
      expect(memberResponse.status()).toBe(200)
      const memberData = await memberResponse.json()
      expect(memberData.records).toHaveLength(2)
      expect(memberData.records[0].fields).toHaveProperty('name')
      expect(memberData.records[0].fields).not.toHaveProperty('salary')
      expect(memberData.records[0].fields).not.toHaveProperty('ssn')

      // WHEN: admin requests records via API
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const adminResponse = await request.get('/api/tables/1/records')

      // THEN: admin sees all fields including salary and ssn
      expect(adminResponse.status()).toBe(200)
      const adminData = await adminResponse.json()
      expect(adminData.records[0].fields).toHaveProperty('name')
      expect(adminData.records[0].fields).toHaveProperty('salary')
      expect(adminData.records[0].fields).toHaveProperty('ssn')
    }
  )

  test(
    'APP-TABLES-FIELD-PERMISSIONS-008: should prevent field modification at API level based on write permissions',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: field 'verified' with write permission restricted to 'admin' role
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'profiles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'display_name', type: 'single-line-text' },
              { id: 3, name: 'verified', type: 'checkbox' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              // The writers read the table: a write to a stored record needs it.
              read: ['member', 'admin'],
              update: ['member', 'admin'],
              fields: [{ field: 'verified', write: ['admin'] }],
            },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO profiles (display_name, verified) VALUES ('User Profile', false)`
      )

      // WHEN: member attempts to update verified field via API
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.patch('/api/tables/1/records/1', {
        data: { fields: { verified: true } },
      })

      // THEN: member gets 404 (field write restricted to admin)
      // S1: anti-enumeration
      expect(memberResponse.status()).toBe(404)

      // Verify field unchanged in database
      const dbResult = await executeQuery('SELECT verified FROM profiles WHERE id = 1')
      expect(dbResult.rows[0].verified).toBe(false)

      // WHEN: admin updates verified field via API
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const adminResponse = await request.patch('/api/tables/1/records/1', {
        data: { fields: { verified: true } },
      })

      // THEN: admin gets 200 (field write allowed)
      expect(adminResponse.status()).toBe(200)

      const adminDbResult = await executeQuery('SELECT verified FROM profiles WHERE id = 1')
      expect(adminDbResult.rows[0].verified).toBe(true)
    }
  )

  // Test 009: admin-only field read restriction at the API level.
  test(
    'APP-TABLES-FIELD-PERMISSIONS-009: should apply complementary permissions where admin-only field is excluded for member',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: table with authenticated read + admin-only secret_content field
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'private_notes',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'secret_content', type: 'long-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'authenticated',
              fields: [{ field: 'secret_content', read: ['admin'] }],
            },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO private_notes (title, secret_content) VALUES ('Note 1', 'Top Secret Data'), ('Note 2', 'Another Secret')`
      )

      // WHEN: member requests records via API
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.get('/api/tables/1/records')

      // THEN: member sees title but NOT secret_content (admin-only field)
      expect(memberResponse.status()).toBe(200)
      const memberData = await memberResponse.json()
      expect(memberData.records).toHaveLength(2)
      expect(memberData.records[0].fields).toHaveProperty('title', 'Note 1')
      expect(memberData.records[0].fields).not.toHaveProperty('secret_content')

      // WHEN: admin requests records via API
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const adminResponse = await request.get('/api/tables/1/records')

      // THEN: admin sees all fields including secret_content
      expect(adminResponse.status()).toBe(200)
      const adminData = await adminResponse.json()
      expect(adminData.records[0].fields).toHaveProperty('title', 'Note 1')
      expect(adminData.records[0].fields).toHaveProperty('secret_content', 'Top Secret Data')
    }
  )

  test(
    'APP-TABLES-FIELD-PERMISSIONS-010: should leave a field the caller may not read out of the table definition',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a staff directory every signed-in role reads, whose salary only
      // an admin reads
      await startServerWithSchema({
        name: 'staff-directory',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'full_name', type: 'single-line-text' },
              { id: 2, name: 'department', type: 'single-line-text' },
              { id: 3, name: 'salary', type: 'decimal' },
            ],
            permissions: {
              read: 'authenticated',
              fields: [{ field: 'salary', read: ['admin'] }],
            },
          },
        ],
      })

      // WHEN (control): Inès, an admin, reads the table definition
      await createAuthenticatedAdmin({ email: 'ines@staff.example' })
      const adminResponse = await request.get('/api/tables/1')

      // THEN: she is told about every field, the salary included
      expect(adminResponse.status()).toBe(200)
      const adminTable = (await adminResponse.json()) as {
        readonly fields: ReadonlyArray<{ readonly name: string }>
      }
      expect(adminTable.fields.map((field) => field.name)).toEqual(
        expect.arrayContaining(['full_name', 'department', 'salary'])
      )

      // WHEN: Théo, a member who may not read the salary, reads the same definition
      await signOut()
      await createAuthenticatedMember({ email: 'theo@staff.example' })
      const memberResponse = await request.get('/api/tables/1')

      // THEN: the table is his to read, with the fields he may read
      expect(memberResponse.status()).toBe(200)
      const memberText = await memberResponse.text()
      const memberTable = JSON.parse(memberText) as {
        readonly fields: ReadonlyArray<{ readonly name: string }>
      }
      expect(memberTable.fields.map((field) => field.name)).toEqual(
        expect.arrayContaining(['full_name', 'department'])
      )

      // AND: the name of the field kept from him appears nowhere in it
      expect(memberText).not.toContain('salary')
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // Generated from 9 @spec tests — covers: field read filtering, write enforcement, multiple permissions, public fields, inheritance, dual-layer, complementary
  // ============================================================================

  test(
    'APP-TABLES-FIELD-PERMISSIONS-REGRESSION: user can complete full field-permissions workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signOut,
    }) => {
      // SETUP: Single schema with 7 tables (each step uses its own table ID)
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            defaultRole: 'viewer',
            roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
          },
          tables: [
            {
              id: 1,
              name: 'employees',
              // `email` carries the admin-only WRITE rule that step -002
              // exercises; `salary` carries the admin-only READ rule that
              // step -001 exercises. Both must be declared here: a field
              // permission naming a field the table does not define is
              // rejected outright by `validateFieldPermissions`, and a PATCH
              // naming a column the table does not have never reaches the
              // permission layer at all — it reaches SQL and fails there.
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'salary', type: 'decimal' },
                { id: 4, name: 'department', type: 'single-line-text' },
                { id: 5, name: 'email', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                fields: [
                  { field: 'salary', read: ['admin'] },
                  { field: 'email', write: ['admin'] },
                ],
              },
            },
            {
              id: 2,
              name: 'staff',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'email', type: 'single-line-text' },
                { id: 4, name: 'salary', type: 'decimal' },
                { id: 5, name: 'department', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                fields: [
                  { field: 'email', read: 'authenticated' },
                  { field: 'salary', read: ['admin'] },
                  { field: 'department', read: 'all' },
                ],
              },
            },
            {
              id: 3,
              name: 'tickets',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'status', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                fields: [{ field: 'status', read: 'all', write: ['admin'] }],
              },
            },
            {
              id: 4,
              name: 'posts',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'content', type: 'single-line-text' },
                { id: 4, name: 'created_at', type: 'datetime' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                read: 'authenticated',
                fields: [],
              },
            },
            {
              id: 5,
              name: 'hr_records',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'salary', type: 'decimal' },
                { id: 4, name: 'ssn', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                read: ['member', 'admin'],
                fields: [
                  { field: 'salary', read: ['admin'] },
                  { field: 'ssn', read: ['admin'] },
                ],
              },
            },
            {
              id: 6,
              name: 'private_notes',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'secret_content', type: 'long-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                read: 'authenticated',
                fields: [{ field: 'secret_content', read: ['admin'] }],
              },
            },
            {
              id: 7,
              name: 'profiles',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'display_name', type: 'single-line-text' },
                { id: 3, name: 'verified', type: 'checkbox' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                // The writers read the table: a write to a stored record needs it.
                read: ['member', 'admin'],
                update: ['member', 'admin'],
                fields: [{ field: 'verified', write: ['admin'] }],
              },
            },
            {
              // Mirrors the @spec -005 fixture. `update` admits viewer explicitly for the same
              // reason it does in @spec -005.
              id: 8,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'notes', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                // The writers read the table: a write to a stored record needs it.
                read: ['member', 'viewer'],
                update: ['member', 'viewer'],
                fields: [{ field: 'notes', write: ['member'] }],
              },
            },
          ],
        },
        { rateLimitWindowSeconds: 1 }
      )

      await executeQuery(
        `INSERT INTO employees (name, salary, department) VALUES ('Alice', 75000.00, 'Engineering')`
      )
      await executeQuery(
        `INSERT INTO staff (name, email, salary, department) VALUES ('Alice', 'alice@example.com', 80000.00, 'Engineering')`
      )
      await executeQuery(`INSERT INTO tickets (title, status) VALUES ('Bug #123', 'open')`)
      await executeQuery(`INSERT INTO posts (title, content) VALUES ('Post 1', 'Content 1')`)
      await executeQuery(
        `INSERT INTO hr_records (name, salary, ssn) VALUES ('Alice', 75000.00, '000-45-6789')`
      )
      await executeQuery(
        `INSERT INTO private_notes (title, secret_content) VALUES ('Note 1', 'Top Secret Data')`
      )
      await executeQuery(
        `INSERT INTO profiles (display_name, verified) VALUES ('User Profile', false)`
      )
      await executeQuery(`INSERT INTO tasks (title, notes) VALUES ('Task 1', 'Initial notes')`)

      await test.step('APP-TABLES-FIELD-PERMISSIONS-001: Admin-only field excluded for member', async () => {
        // Member excluded from salary
        await createAuthenticatedMember({ email: 'member@example.com' })
        const memberResponse = await request.get('/api/tables/1/records')
        expect(memberResponse.status()).toBe(200)
        const memberData = await memberResponse.json()
        expect(memberData.records[0].fields).toHaveProperty('name', 'Alice')
        expect(memberData.records[0].fields).not.toHaveProperty('salary')

        // Admin sees salary
        await signOut()
        await createAuthenticatedAdmin({ email: 'admin@example.com' })
        const adminResponse = await request.get('/api/tables/1/records')
        expect(adminResponse.status()).toBe(200)
        const adminData = await adminResponse.json()
        expect(adminData.records[0].fields).toHaveProperty('salary')
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-PERMISSIONS-003: Multiple field permissions — filtered per role', async () => {
        // Member sees name, email, department but NOT salary
        await createAuthenticatedMember({ email: 'member2@example.com' })
        const memberResponse = await request.get('/api/tables/2/records')
        expect(memberResponse.status()).toBe(200)
        const memberData = await memberResponse.json()
        expect(memberData.records[0].fields).toHaveProperty('name', 'Alice')
        expect(memberData.records[0].fields).toHaveProperty('email')
        expect(memberData.records[0].fields).toHaveProperty('department')
        expect(memberData.records[0].fields).not.toHaveProperty('salary')

        // Admin sees all
        await signOut()
        await createAuthenticatedAdmin({ email: 'admin2@example.com' })
        const adminResponse = await request.get('/api/tables/2/records')
        expect(adminResponse.status()).toBe(200)
        const adminData = await adminResponse.json()
        expect(adminData.records[0].fields).toHaveProperty('salary')
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-PERMISSIONS-004: Public read field — visible to member', async () => {
        await createAuthenticatedMember({ email: 'member3@example.com' })
        const response = await request.get('/api/tables/3/records')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields).toHaveProperty('status', 'open')
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-PERMISSIONS-006: No restrictions — all fields visible', async () => {
        await createAuthenticatedMember({ email: 'member4@example.com' })
        const response = await request.get('/api/tables/4/records')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields).toHaveProperty('title', 'Post 1')
        expect(data.records[0].fields).toHaveProperty('content', 'Content 1')
        expect(data.records[0].fields).toHaveProperty('created_at')
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-PERMISSIONS-007: Dual-layer — member sees base fields, admin sees all', async () => {
        // Member sees name only
        await createAuthenticatedMember({ email: 'member5@example.com' })
        const memberResponse = await request.get('/api/tables/5/records')
        expect(memberResponse.status()).toBe(200)
        const memberData = await memberResponse.json()
        expect(memberData.records[0].fields).toHaveProperty('name')
        expect(memberData.records[0].fields).not.toHaveProperty('salary')
        expect(memberData.records[0].fields).not.toHaveProperty('ssn')

        // Admin sees all
        await signOut()
        await createAuthenticatedAdmin({ email: 'admin3@example.com' })
        const adminResponse = await request.get('/api/tables/5/records')
        expect(adminResponse.status()).toBe(200)
        const adminData = await adminResponse.json()
        expect(adminData.records[0].fields).toHaveProperty('salary')
        expect(adminData.records[0].fields).toHaveProperty('ssn')
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-PERMISSIONS-009: Complementary — admin-only field excluded for member', async () => {
        // Member excluded from secret_content
        await createAuthenticatedMember({ email: 'member6@example.com' })
        const memberResponse = await request.get('/api/tables/6/records')
        expect(memberResponse.status()).toBe(200)
        const memberData = await memberResponse.json()
        expect(memberData.records[0].fields).toHaveProperty('title', 'Note 1')
        expect(memberData.records[0].fields).not.toHaveProperty('secret_content')

        // Admin sees secret_content
        await signOut()
        await createAuthenticatedAdmin({ email: 'admin4@example.com' })
        const adminResponse = await request.get('/api/tables/6/records')
        expect(adminResponse.status()).toBe(200)
        const adminData = await adminResponse.json()
        expect(adminData.records[0].fields).toHaveProperty('secret_content', 'Top Secret Data')
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-PERMISSIONS-010: Table definition omits a field the caller may not read', async () => {
        // Member reads the definition: the admin-only field is not named in it
        await createAuthenticatedMember({ email: 'member10@example.com' })
        const memberResponse = await request.get('/api/tables/6')
        expect(memberResponse.status()).toBe(200)
        const memberText = await memberResponse.text()
        const memberTable = JSON.parse(memberText) as {
          readonly fields: ReadonlyArray<{ readonly name: string }>
        }
        expect(memberTable.fields.map((field) => field.name)).toContain('title')
        expect(memberText).not.toContain('secret_content')
        await signOut()

        // Admin reads the same definition, the restricted field included
        await createAuthenticatedAdmin({ email: 'admin10@example.com' })
        const adminResponse = await request.get('/api/tables/6')
        expect(adminResponse.status()).toBe(200)
        const adminTable = (await adminResponse.json()) as {
          readonly fields: ReadonlyArray<{ readonly name: string }>
        }
        expect(adminTable.fields.map((field) => field.name)).toContain('secret_content')
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-PERMISSIONS-002: Rejects email update by member with admin-only write (404)', async () => {
        // Member attempts write on the admin-only `email` field. Table-level
        // update is permitted for members (no explicit `update` rule =>
        // allowed for every non-viewer role), so the ONLY thing that can
        // reject this is the field-level `write: ['admin']` rule — which is
        // what makes the 404 below evidence of field-level enforcement
        // rather than of a table-level denial.
        await createAuthenticatedMember({ email: 'member8@example.com' })
        const memberResponse = await request.patch('/api/tables/1/records/1', {
          data: { fields: { email: 'hacked@example.com' } },
        })
        // S1: anti-enumeration (rejected via 404)
        expect(memberResponse.status()).toBe(404)
        await signOut()

        // Positive control: the SAME field on the SAME record is writable by
        // admin. Without it a blanket denial (or a write that never reached
        // the permission layer) would satisfy the assertion above.
        await createAuthenticatedAdmin({ email: 'admin8@example.com' })
        const adminResponse = await request.patch('/api/tables/1/records/1', {
          data: { fields: { email: 'admin.updated@example.com' } },
        })
        expect(adminResponse.status()).toBe(200)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-PERMISSIONS-005: Restricts field write to member role via API (404)', async () => {
        // Member is in the field's write list — the positive control that
        // proves the viewer's 404 below is scoped to the ROLE, not to the
        // field or the table being unwritable by everyone.
        await createAuthenticatedMember({ email: 'member9@example.com' })
        const memberResponse = await request.patch('/api/tables/8/records/1', {
          data: { fields: { notes: 'Updated by member' } },
        })
        expect(memberResponse.status()).toBe(200)
        await signOut()

        // Viewer clears the table-level `update` gate (it names viewer
        // explicitly) and is stopped only by `notes`' `write: ['member']`.
        await createAuthenticatedViewer({ email: 'viewer2@example.com' })
        const viewerResponse = await request.patch('/api/tables/8/records/1', {
          data: { fields: { notes: 'Hacked' } },
        })
        // S1: anti-enumeration (rejected via 404)
        expect(viewerResponse.status()).toBe(404)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-PERMISSIONS-008: Write enforcement — member rejected (404), admin allowed', async () => {
        // Member attempts to update admin-only write field
        await createAuthenticatedMember({ email: 'member7@example.com' })
        const memberResponse = await request.patch('/api/tables/7/records/1', {
          data: { fields: { verified: true } },
        })
        // S1: anti-enumeration
        expect(memberResponse.status()).toBe(404)

        // Admin updates the same field successfully
        await signOut()
        await createAuthenticatedAdmin({ email: 'admin5@example.com' })
        const adminResponse = await request.patch('/api/tables/7/records/1', {
          data: { fields: { verified: true } },
        })
        expect(adminResponse.status()).toBe(200)
      })
    }
  )
})
