/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  PARITY_DESK_APP,
  askEveryParityCaller,
  enrolParityCast,
  signInAsParityCaller,
  withdrawRemovedCaller,
} from '@/specs/fixtures/effective-roles-parity'

// Stays on the spawned server: its regression fails in-process (accounts or sessions across its re-boots diverge from the spawned server).

/**
 * E2E Tests for Check table permissions
 *
 * Source: specs/api/paths/tables/{tableId}/permissions/get.json
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (6 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-TABLES-PERMISSIONS-006: Check table permissions', () => {
  // ============================================================================
  // @spec tests (one per spec) - EXHAUSTIVE coverage
  // ============================================================================

  test(
    'API-TABLES-PERMISSIONS-CHECK-001: should return all permissions as true for admin',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, signIn }) => {
      // GIVEN: An authenticated admin user with an employees table
      // Admin role should have full access regardless of table-level permissions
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
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'email', type: 'email' },
                { id: 4, name: 'salary', type: 'currency', currency: 'USD' },
                { id: 5, name: 'created_at', type: 'datetime' },
                { id: 6, name: 'updated_at', type: 'datetime' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                // Even with role restrictions, admin should override
                read: ['admin', 'member'],
                create: ['admin'],
                update: ['admin'],
                delete: ['admin'],
                fields: [
                  {
                    field: 'salary',
                    read: ['admin'],
                    write: ['admin'],
                  },
                ],
              },
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      // Sign in as admin
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      // WHEN: Admin user checks permissions for a table
      const response = await request.get('/api/tables/1/permissions')

      // THEN: All table and field permissions should be returned as true
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('table')
      expect(data).toHaveProperty('fields')
      expect(data.table.read).toBe(true)
      expect(data.table.create).toBe(true)
      expect(data.table.update).toBe(true)
      expect(data.table.delete).toBe(true)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-CHECK-002: should reflect role restrictions for member',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: An authenticated member user with limited permissions
      // Member: read + update only, salary field restricted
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
              { id: 3, name: 'email', type: 'email' },
              { id: 4, name: 'salary', type: 'decimal' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              // Member can read and update, but not create or delete
              read: ['admin', 'member'],
              create: ['admin'],
              update: ['admin', 'member'],
              delete: ['admin'],
              fields: [
                {
                  field: 'salary',
                  // Salary field restricted to admin only
                  read: ['admin'],
                  write: ['admin'],
                },
              ],
            },
          },
        ],
      })

      await createAuthenticatedMember()

      // WHEN: Member user checks permissions for a table
      const response = await request.get('/api/tables/1/permissions')

      // THEN: Permissions should reflect user's role restrictions
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data.table.read).toBe(true)
      expect(data.table.create).toBe(false)
      expect(data.table.update).toBe(true)
      expect(data.table.delete).toBe(false)
      // salary is unreadable to a member, so whether it is named at all is
      // API-TABLES-PERMISSIONS-CHECK-007's to pin.
    }
  )

  test(
    'API-TABLES-PERMISSIONS-CHECK-003: should return 401 Unauthorized',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: An unauthenticated user and a table exists with permissions configured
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
            fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              // Requires authentication to access
              read: 'authenticated',
              create: 'authenticated',
              update: 'authenticated',
              delete: ['admin'],
            },
          },
        ],
      })

      // WHEN: Unauthenticated user attempts to check permissions
      const response = await request.get('/api/tables/1/permissions')

      // THEN: 401 Unauthorized error should be returned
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
    'API-TABLES-PERMISSIONS-CHECK-004: should return 404 Not Found',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: An authenticated user checking a non-existent table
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
            fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'authenticated',
              create: 'authenticated',
              update: 'authenticated',
              delete: ['admin'],
            },
          },
        ],
      })

      await createAuthenticatedMember()

      // WHEN: User checks permissions for invalid table ID
      const response = await request.get('/api/tables/9999/permissions')

      // THEN: 404 Not Found error should be returned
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
    'API-TABLES-PERMISSIONS-CHECK-005: should show sensitive fields as blocked',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: A table with field-level permission restrictions
      // Authenticated user with restricted access to salary field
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
              { id: 3, name: 'email', type: 'email' },
              { id: 4, name: 'salary', type: 'decimal' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              // Table-level: authenticated users can read but not write
              read: 'authenticated',
              create: ['admin'],
              update: ['admin'],
              delete: ['admin'],
              fields: [
                {
                  // Salary field: admin-only for both read and write
                  field: 'salary',
                  read: ['admin'],
                  write: ['admin'],
                },
                {
                  // Email field: readable by all authenticated, writable by admin only
                  field: 'email',
                  read: 'authenticated',
                  write: ['admin'],
                },
                {
                  // Name field: readable by all authenticated, writable by admin only
                  field: 'name',
                  read: 'authenticated',
                  write: ['admin'],
                },
              ],
            },
          },
        ],
      })

      await createAuthenticatedMember()

      // WHEN: User checks permissions
      const response = await request.get('/api/tables/1/permissions')

      // THEN: Sensitive fields should show read: false and write: false
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      // salary is unreadable to a member, so whether it is named at all is
      // API-TABLES-PERMISSIONS-CHECK-007's to pin.
      expect(data.fields.email.read).toBe(true)
      expect(data.fields.email.write).toBe(false)
      expect(data.fields.name.read).toBe(true)
      expect(data.fields.name.write).toBe(false)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-CHECK-006: should show all write operations as false for viewer',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A viewer user with read-only access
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
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              // Viewer role can only read, not create/update/delete
              read: ['admin', 'member', 'viewer'],
              create: ['admin', 'member'],
              update: ['admin', 'member'],
              delete: ['admin'],
            },
          },
        ],
      })

      // Create user and set role to viewer manually
      const viewer = await createAuthenticatedUser()
      await executeQuery(`
        UPDATE auth."user"
        SET role = 'viewer'
        WHERE id = '${viewer.user.id}'
      `)

      // WHEN: Viewer user checks permissions
      const response = await request.get('/api/tables/1/permissions')

      // THEN: All write operations should be false (create, update, delete)
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data.table.read).toBe(true)
      expect(data.table.create).toBe(false)
      expect(data.table.update).toBe(false)
      expect(data.table.delete).toBe(false)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-CHECK-007: should leave a field the caller may not read out of the permissions map',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: A staff directory whose salary only an admin reads or writes,
      // and whose email every signed-in user reads but only an admin edits
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'member',
        },
        tables: [
          {
            id: 1,
            name: 'staff_directory',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'full_name', type: 'single-line-text' },
              { id: 3, name: 'work_email', type: 'email' },
              { id: 4, name: 'salary', type: 'decimal' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['admin', 'member'],
              create: ['admin'],
              update: ['admin', 'member'],
              delete: ['admin'],
              fields: [
                { field: 'salary', read: ['admin'], write: ['admin'] },
                { field: 'work_email', read: 'authenticated', write: ['admin'] },
              ],
            },
          },
        ],
      })

      // Control: the admin, who may read salary, is told about it — so the
      // field rule is really declared and the endpoint does report it.
      await createAuthenticatedAdmin({ email: 'ines.moreau@example.com' })
      const adminResponse = await request.get('/api/tables/1/permissions')
      expect(adminResponse.status()).toBe(200)
      const adminData = await adminResponse.json()
      expect(adminData.fields.salary).toEqual({ read: true, write: true })
      await signOut()

      // WHEN: Théo, a member, asks what he may do on the directory
      await createAuthenticatedMember({ email: 'theo.lambert@example.com' })
      const response = await request.get('/api/tables/1/permissions')

      // THEN: The answer still reports the field he reads but may not edit
      expect(response.status()).toBe(200)
      const body = await response.text()
      const data = JSON.parse(body)
      expect(data.table.update).toBe(true)
      expect(data.fields.work_email).toEqual({ read: true, write: false })

      // THEN: The field he may not read is not named anywhere in the answer
      expect(Object.keys(data.fields)).not.toContain('salary')
      expect(body).not.toContain('salary')
    }
  )

  // ============================================================================
  // @regression test (exactly one) - OPTIMIZED integration
  // Generated from 6 @spec tests - covers: admin permissions, member restrictions,
  // unauthenticated access, not found, field-level permissions, viewer role
  // ============================================================================

  test(
    'API-TABLES-PERMISSIONS-CHECK-REGRESSION: user can complete full permissions check workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      signOut,
      signIn,
      executeQuery,
      createAuthenticatedAdmin,
    }) => {
      test.setTimeout(60_000)

      await test.step('Setup: Start server with comprehensive permissions configuration', async () => {
        // Consolidated schema covering all @spec test scenarios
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
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  { id: 3, name: 'email', type: 'email' },
                  { id: 4, name: 'salary', type: 'currency', currency: 'USD' },
                  { id: 5, name: 'created_at', type: 'datetime' },
                  { id: 6, name: 'updated_at', type: 'datetime' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: {
                  // Table-level: viewer can read, member can read/update, admin has full access
                  read: ['admin', 'member', 'viewer'],
                  create: ['admin', 'member'],
                  update: ['admin', 'member'],
                  delete: ['admin'],
                  fields: [
                    {
                      // Salary field: admin-only for both read and write
                      field: 'salary',
                      read: ['admin'],
                      write: ['admin'],
                    },
                    {
                      // Email field: readable by all authenticated, writable by admin only
                      field: 'email',
                      read: 'authenticated',
                      write: ['admin'],
                    },
                    {
                      // Name field: readable by all authenticated, writable by admin only
                      field: 'name',
                      read: 'authenticated',
                      write: ['admin'],
                    },
                  ],
                },
              },
            ],
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Admin User',
            },
          }
        )
      })

      await test.step('API-TABLES-PERMISSIONS-CHECK-001: Returns all permissions as true for admin', async () => {
        // WHEN: Admin user checks permissions for a table
        await signIn({
          email: 'admin@example.com',
          password: 'AdminPass123!',
        })
        const response = await request.get('/api/tables/1/permissions')

        // THEN: All table and field permissions should be returned as true
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('table')
        expect(data).toHaveProperty('fields')
        expect(data.table.read).toBe(true)
        expect(data.table.create).toBe(true)
        expect(data.table.update).toBe(true)
        expect(data.table.delete).toBe(true)
      })

      await test.step('API-TABLES-PERMISSIONS-CHECK-002: Reflects role restrictions for member', async () => {
        // WHEN: Member user checks permissions for a table
        await signOut()
        await createAuthenticatedMember()
        const response = await request.get('/api/tables/1/permissions')

        // THEN: Permissions should reflect user's role restrictions
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.table.read).toBe(true)
        expect(data.table.create).toBe(true) // member can create
        expect(data.table.update).toBe(true)
        expect(data.table.delete).toBe(false)
        // salary is unreadable to a member, so whether it is named at all is
        // API-TABLES-PERMISSIONS-CHECK-007's to pin.
      })

      await test.step('API-TABLES-PERMISSIONS-CHECK-003: Returns 401 Unauthorized', async () => {
        // WHEN: Unauthenticated user attempts to check permissions
        await signOut()
        const response = await request.get('/api/tables/1/permissions')

        // THEN: 401 Unauthorized error should be returned
        expect(response.status()).toBe(401)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data).toHaveProperty('message')
      })

      await test.step('API-TABLES-PERMISSIONS-CHECK-004: Returns 404 Not Found', async () => {
        // WHEN: User checks permissions for invalid table ID
        await signOut()
        await signIn({
          email: 'admin@example.com',
          password: 'AdminPass123!',
        })
        const response = await request.get('/api/tables/9999/permissions')

        // THEN: 404 Not Found error should be returned
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-PERMISSIONS-CHECK-005: Shows sensitive fields as blocked for member', async () => {
        // WHEN: User checks permissions
        await signOut()
        await createAuthenticatedMember()
        const response = await request.get('/api/tables/1/permissions')

        // THEN: Sensitive fields should show read: false and write: false
        expect(response.status()).toBe(200)

        const data = await response.json()
        // salary is unreadable to a member, so whether it is named at all is
        // API-TABLES-PERMISSIONS-CHECK-007's to pin.
        expect(data.fields.email.read).toBe(true)
        expect(data.fields.email.write).toBe(false)
        expect(data.fields.name.read).toBe(true)
        expect(data.fields.name.write).toBe(false)
      })

      await test.step('API-TABLES-PERMISSIONS-CHECK-007: Leaves the field a member may not read out of the map', async () => {
        // WHEN: The same member asks again
        const response = await request.get('/api/tables/1/permissions')
        expect(response.status()).toBe(200)
        const body = await response.text()
        const data = JSON.parse(body)

        // THEN: The fields he reads are reported, salary is named nowhere
        expect(data.fields.email).toEqual({ read: true, write: false })
        expect(Object.keys(data.fields)).not.toContain('salary')
        expect(body).not.toContain('salary')
      })

      await test.step('API-TABLES-PERMISSIONS-CHECK-006: Shows all write operations as false for viewer', async () => {
        // WHEN: Viewer user checks permissions
        await signOut()
        const viewer = await createAuthenticatedUser()
        await executeQuery(`
          UPDATE auth."user"
          SET role = 'viewer'
          WHERE id = '${viewer.user.id}'
        `)
        const response = await request.get('/api/tables/1/permissions')

        // THEN: All write operations should be false (create, update, delete)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.table.read).toBe(true)
        expect(data.table.create).toBe(false)
        expect(data.table.update).toBe(false)
        expect(data.table.delete).toBe(false)
      })

      // ── Story: API-TABLES-PERMISSIONS-CHECK-REGRESSION-2 ──
      {
        await test.step('API-TABLES-PERMISSIONS-CHECK-REGRESSION-2: a caller refused a table learns nothing of it from its permission map', async () => {
          // GIVEN: a payroll ledger only an admin may read
          await startServerWithSchema(payrollApp, { freshDatabase: true })
        })

        await test.step('API-TABLES-PERMISSIONS-CHECK-008: Names no field of a table its caller may not read', async () => {
          await createAuthenticatedAdmin({ email: 'ines.moreau@payroll.example' })
          const asAdmin = await request.get('/api/tables/payroll_ledger/permissions')
          expect(Object.keys((await asAdmin.json()).fields).sort()).toEqual([
            'bonus_reason',
            'employee_ref',
            'gross_salary',
          ])
          await signOut()
          await createAuthenticatedMember({ email: 'theo.lambert@payroll.example' })
          const body = await (await request.get('/api/tables/payroll_ledger/permissions')).text()
          for (const fieldName of payrollFieldNames) {
            expect(body).not.toContain(fieldName)
          }
        })

        await test.step('API-TABLES-PERMISSIONS-CHECK-009: Answers a refused table exactly as a missing one', async () => {
          expect((await request.get('/api/tables/staff_list/permissions')).status()).toBe(200)
          const refused = await request.get('/api/tables/payroll_ledger/permissions')
          const missing = await request.get('/api/tables/expense_claims/permissions')
          expect(missing.status()).toBe(404)
          expect(refused.status()).toBe(404)
          expect(await refused.json()).toEqual(await missing.json())
        })
      }

      // ── Story: API-TABLES-PERMISSIONS-CHECK-REGRESSION-3 ──
      {
        const { cast } =
          await test.step('API-TABLES-PERMISSIONS-CHECK-REGRESSION-3: the permission map of a table answers exactly the callers its records answer', async () => {
            await startServerWithSchema(PARITY_DESK_APP as never, { freshDatabase: true })
            const cast = await enrolParityCast({
              request,
              executeQuery,
              signIn,
              createAuthenticatedAdmin,
              createCaller: createAuthenticatedMember,
            })
            return { cast }
          })

        await test.step('API-TABLES-PERMISSIONS-CHECK-010: an assignment role opens the row-level map, a group both, a withdrawn grant neither', async () => {
          await signInAsParityCaller(signIn, cast, 'removed')
          expect((await request.get('/api/tables/tasks/permissions')).status()).toBe(200)
          await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)
          const answers = await askEveryParityCaller(signIn, cast, async () => [
            (await request.get('/api/tables/cases/permissions')).status(),
            (await request.get('/api/tables/tasks/permissions')).status(),
          ])
          expect(answers).toEqual({
            assigned: [200, 404],
            groupMember: [200, 200],
            nonMember: [404, 404],
            otherGroup: [404, 404],
            removed: [404, 404],
          })
        })
      }
    }
  )
})

/** A payroll ledger only an admin may read, beside a staff list every signed-in user reads. */
const payrollApp = {
  name: 'payroll-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    defaultRole: 'member',
  },
  tables: [
    {
      id: 1,
      name: 'payroll_ledger',
      fields: [
        { id: 1, name: 'employee_ref', type: 'single-line-text', required: true },
        { id: 2, name: 'gross_salary', type: 'decimal' },
        { id: 3, name: 'bonus_reason', type: 'long-text' },
      ],
      permissions: {
        read: ['admin'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'staff_list',
      fields: [{ id: 1, name: 'full_name', type: 'single-line-text', required: true }],
      permissions: { read: 'authenticated', create: ['admin'] },
    },
  ],
} as const

const payrollFieldNames = ['employee_ref', 'gross_salary', 'bonus_reason'] as const

/**
 * A table its caller may not read.
 *
 * The table itself answers such a caller as a missing one (`GET /api/tables/:t`
 * is 404). Its permission map must disclose no more: no field name, and not even that the table
 * exists.
 */
test.describe('US-TABLES-PERMISSIONS-006: the permission map of a table its caller may not read', () => {
  test(
    'API-TABLES-PERMISSIONS-CHECK-008: should name no field of a table its caller may not read',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: a payroll ledger only an admin may read
      await startServerWithSchema(payrollApp)

      // AND (control): the admin's map names every column of it
      await createAuthenticatedAdmin({ email: 'ines.moreau@payroll.example' })
      const asAdmin = await request.get('/api/tables/payroll_ledger/permissions')
      expect(asAdmin.status()).toBe(200)
      expect(Object.keys((await asAdmin.json()).fields).sort()).toEqual([
        'bonus_reason',
        'employee_ref',
        'gross_salary',
      ])
      await signOut()

      // WHEN: Théo, a member refused the ledger, asks for its permission map
      await createAuthenticatedMember({ email: 'theo.lambert@payroll.example' })
      const asMember = await request.get('/api/tables/payroll_ledger/permissions')

      // THEN: whatever the answer, it names none of the ledger's columns
      const body = await asMember.text()
      for (const fieldName of payrollFieldNames) {
        expect(body).not.toContain(fieldName)
      }
    }
  )

  test(
    'API-TABLES-PERMISSIONS-CHECK-009: should answer a caller refused the table exactly as for a table that does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a payroll ledger only an admin may read, and Théo, a member
      await startServerWithSchema(payrollApp)
      await createAuthenticatedMember({ email: 'theo.lambert@payroll.example' })

      // AND (control): the staff list he may read answers its map
      expect((await request.get('/api/tables/staff_list/permissions')).status()).toBe(200)

      // AND (control): the ledger itself already answers him as a missing table
      expect((await request.get('/api/tables/payroll_ledger')).status()).toBe(404)

      // WHEN: he asks for the ledger's map, and for the map of a table that does not exist
      const refused = await request.get('/api/tables/payroll_ledger/permissions')
      const missing = await request.get('/api/tables/expense_claims/permissions')

      // THEN: both answer 404, with the same body — the ledger's existence is not disclosed
      expect(missing.status()).toBe(404)
      expect(refused.status()).toBe(404)
      expect(await refused.json()).toEqual(await missing.json())
    }
  )
})

test.describe('US-TABLES-PERMISSIONS-006: the permission map admits whom the records admit', () => {
  test(
    'API-TABLES-PERMISSIONS-CHECK-010: the permission map of a table answers each caller exactly as the table’s records do — an assignment role, a group, no group, another group, a withdrawn grant',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, its five callers, and one open case
      await startServerWithSchema(PARITY_DESK_APP as never)
      const cast = await enrolParityCast({
        request,
        executeQuery,
        signIn,
        createAuthenticatedAdmin,
        createCaller: createAuthenticatedMember,
      })
      await executeQuery(
        "INSERT INTO cases (id, title, status) VALUES ('k1', 'Acme lease dispute', 'open')"
      )

      // AND (control): Rémi's records are open to him before his grants go
      await signInAsParityCaller(signIn, cast, 'removed')
      expect((await request.get('/api/tables/cases/records')).status()).toBe(200)
      expect((await request.get('/api/tables/tasks/records')).status()).toBe(200)

      // AND: his assignment and his ops membership are withdrawn
      await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)

      // WHEN: each caller asks the records and the permission map of both tables
      const answers = await askEveryParityCaller(signIn, cast, async () => ({
        casesRecords: (await request.get('/api/tables/cases/records')).status(),
        casesMap: (await request.get('/api/tables/cases/permissions')).status(),
        tasksRecords: (await request.get('/api/tables/tasks/records')).status(),
        tasksMap: (await request.get('/api/tables/tasks/permissions')).status(),
      }))

      // THEN: the map admits exactly whom the records admit — Ada's assignment
      // role on the row-level cases, Olu's group on both, nobody else
      expect(answers).toEqual({
        assigned: { casesRecords: 200, casesMap: 200, tasksRecords: 404, tasksMap: 404 },
        groupMember: { casesRecords: 200, casesMap: 200, tasksRecords: 200, tasksMap: 200 },
        nonMember: { casesRecords: 404, casesMap: 404, tasksRecords: 404, tasksMap: 404 },
        otherGroup: { casesRecords: 404, casesMap: 404, tasksRecords: 404, tasksMap: 404 },
        removed: { casesRecords: 404, casesMap: 404, tasksRecords: 404, tasksMap: 404 },
      })
    }
  )
})
