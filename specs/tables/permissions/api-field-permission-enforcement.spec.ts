/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, emptyAppTables, userAccessInsert } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * E2E Tests for API-Level Field Permission Enforcement
 *
 * PURPOSE: Test that field-level permissions are correctly enforced in API responses
 *
 * TESTING STRATEGY (Hybrid Approach):
 * - Database-level tests (specs/app/tables/permissions/) verify RLS policy GENERATION
 * - API-level tests (this file) verify ENFORCEMENT in the full request flow
 *
 * WHY API-LEVEL TESTING MATTERS:
 * 1. Tests the complete authentication → session context → RLS → response flow
 * 2. Validates field filtering in JSON responses (not just SQL access)
 * 3. Catches integration bugs between middleware and database layer
 * 4. Tests what users actually experience
 *
 * Test Organization:
 * 1. @spec tests - Exhaustive field permission scenarios
 * 2. @regression test - Complete workflow validation
 */

test.describe('US-TABLES-PERMISSIONS-004: API Field Permission Enforcement', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of field permission enforcement via API
  // ============================================================================

  test(
    'API-TABLES-PERMISSIONS-FIELD-001: should exclude salary field from API response when member lacks read permission',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: Table with field-level permissions (salary restricted to admin)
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
              { id: 4, name: 'salary', type: 'currency', currency: 'USD' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'authenticated',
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
      })

      // Create member user (explicitly set to member role)
      await createAuthenticatedMember({ email: 'member@example.com' })

      // Insert test data
      await executeQuery(`
        INSERT INTO employees (name, email, salary)
        VALUES ('John Doe', 'john@example.com', 75000)
      `)

      // WHEN: Member user requests employee data via API
      const response = await request.get('/api/tables/1/records')

      // THEN: API response should include name but EXCLUDE salary field
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.records).toHaveLength(1)
      expect(data.records[0].fields).toHaveProperty('name', 'John Doe')
      expect(data.records[0].fields).toHaveProperty('email', 'john@example.com')
      // KEY ASSERTION: Salary field should be filtered out
      expect(data.records[0].fields).not.toHaveProperty('salary')
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-002: should include all fields in API response when admin has full read permission',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: Same table with field-level permissions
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
                { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                read: 'authenticated',
                fields: [
                  {
                    field: 'salary',
                    read: ['admin'],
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

      // Insert test data
      await executeQuery(`
        INSERT INTO employees (name, salary)
        VALUES ('Jane Smith', 95000)
      `)

      // WHEN: Admin user requests employee data via API
      const response = await request.get('/api/tables/1/records')

      // THEN: Admin should see ALL fields including salary
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.records).toHaveLength(1)
      expect(data.records[0].fields).toHaveProperty('name', 'Jane Smith')
      // KEY ASSERTION: Admin can see salary field (numeric type coerced to number)
      expect(data.records[0].fields).toHaveProperty('salary', 95_000)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-003: should return 404 when user lacks field write permission (S1)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: Table where salary field is admin-write only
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
              { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'authenticated',
              update: 'authenticated',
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
      })

      // Create member user
      await createAuthenticatedMember({ email: 'member@example.com' })

      // Insert test data
      await executeQuery(`
        INSERT INTO employees (id, name, salary)
        VALUES (1, 'John Doe', 75000)
      `)

      // WHEN: Member tries to update salary field via API
      const response = await request.patch('/api/tables/1/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: { salary: 100_000 }, // Attempting to give themselves a raise!
        },
      })

      // THEN: Should return 404 (S1: anti-enumeration — field write permission denied)
      // S1: anti-enumeration
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.code).toBe('NOT_FOUND')

      // VERIFY: Salary should remain unchanged in database
      const result = await executeQuery(`SELECT salary FROM employees WHERE id = 1`)
      expect(result.salary).toBe('75000')
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-004: should allow partial update when user has write permission for some fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: Table where member can update name but not salary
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
              { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'authenticated',
              update: 'authenticated',
              fields: [
                {
                  field: 'name',
                  write: 'authenticated', // Anyone can update name
                },
                {
                  field: 'salary',
                  read: ['admin'],
                  write: ['admin'], // Only admin can update salary
                },
              ],
            },
          },
        ],
      })

      await createAuthenticatedMember({ email: 'member@example.com' })

      await executeQuery(`
        INSERT INTO employees (id, name, salary)
        VALUES (1, 'John Doe', 75000)
      `)

      // WHEN: Member updates only the name field (which they have permission for)
      const response = await request.patch('/api/tables/1/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: { name: 'John Smith' }, // This should work
        },
      })

      // THEN: Update should succeed
      expect(response.status()).toBe(200)

      // VERIFY: Name updated, salary unchanged
      const result = await executeQuery(`SELECT name, salary FROM employees WHERE id = 1`)
      expect(result.name).toBe('John Smith')
      expect(result.salary).toBe('75000')
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-005: should return 404 when filtering by restricted field (S1)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Table where salary field is admin-only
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
              { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'authenticated',
              fields: [
                {
                  field: 'salary',
                  read: ['admin'],
                },
              ],
            },
          },
        ],
      })

      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: Member tries to filter by salary field they can't read
      const response = await request.get('/api/tables/1/records', {
        params: {
          filter: JSON.stringify({
            and: [{ field: 'salary', operator: 'greaterThan', value: 60_000 }],
          }),
        },
      })

      // THEN: 404 (S1: anti-enumeration — cannot filter by an inaccessible field).
      //
      // Filtering on an unreadable field is either denied or it is an
      // oracle; there is no third reading.
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-006: should return 404 when filtering, grouping or aggregating by a field restricted via permissions.fields (S1)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two admin-only fields whose types are NOT covered by any
      // built-in default read rule. That is the whole point of the fixture:
      // FIELD-005 restricts `salary`, a `currency` field, which the hardcoded
      // member default already excludes — so it cannot distinguish "the
      // explicit grant was enforced" from "the default rule happened to fire".
      // `notes` (long-text) and `secret_score` (number) are unrestricted by
      // default for a member, so ONLY `permissions.fields` can deny them.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'notes', type: 'long-text' },
              { id: 3, name: 'secret_score', type: 'number' },
            ],
            permissions: {
              read: 'authenticated',
              fields: [
                { field: 'notes', read: ['admin'] },
                { field: 'secret_score', read: ['admin'] },
              ],
            },
          },
        ],
      })

      await createAuthenticatedMember({ email: 'member@example.com' })
      await executeQuery(
        "INSERT INTO employees (id, name, notes, secret_score) VALUES (1, 'Ada', 'under review', 91)"
      )

      // WHEN: the member lists records normally
      const list = await request.get('/api/tables/1/records')

      // THEN: the restricted fields are absent from the response. This is the
      // premise the rest of the test rests on — the member demonstrably cannot
      // READ these two fields.
      expect(list.status()).toBe(200)
      const listed = (await list.json()).records[0]
      expect(listed.fields.name).toBe('Ada')
      expect(listed.fields).not.toHaveProperty('notes')
      expect(listed.fields).not.toHaveProperty('secret_score')

      // WHEN: the member filters on a field they cannot read
      const filtered = await request.get('/api/tables/1/records', {
        params: {
          filter: JSON.stringify({
            and: [{ field: 'notes', operator: 'equals', value: 'under review' }],
          }),
        },
      })

      // THEN: 404. Allowing the filter would turn an unreadable field into an
      // oracle: the caller cannot see `notes`, but a matching vs empty result
      // set reveals its value one guess at a time.
      expect(filtered.status()).toBe(404)
      expect((await filtered.json()).code).toBe('NOT_FOUND')

      // WHEN: the member groups by a field they cannot read
      const grouped = await request.get('/api/tables/1/records?groupBy=notes')

      // THEN: 404. groupBy is the strongest oracle of the three — it returns
      // the distinct values of the hidden field directly.
      expect(grouped.status()).toBe(404)
      expect((await grouped.json()).code).toBe('NOT_FOUND')

      // WHEN: the member aggregates a field they cannot read
      const aggregated = await request.get(
        '/api/tables/1/records?aggregate=secret_score:min,secret_score:max'
      )

      // THEN: 404. min/max on a hidden numeric column leaks its actual values.
      expect(aggregated.status()).toBe(404)
      expect((await aggregated.json()).code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-007: should allow an admin to filter, group and aggregate the same restricted fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the same table and the same restricted fields as FIELD-006, but
      // an ADMIN actor. This is the positive control for FIELD-006: without it,
      // FIELD-006's three 404s would also be produced by a table that simply
      // rejects these query parameters outright, and would prove nothing about
      // permissions.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'notes', type: 'long-text' },
              { id: 3, name: 'secret_score', type: 'number' },
            ],
            permissions: {
              read: 'authenticated',
              fields: [
                { field: 'notes', read: ['admin'] },
                { field: 'secret_score', read: ['admin'] },
              ],
            },
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      await executeQuery(
        "INSERT INTO employees (id, name, notes, secret_score) VALUES (1, 'Ada', 'under review', 91)"
      )

      // WHEN: the admin filters on the restricted field
      const filtered = await request.get('/api/tables/1/records', {
        params: {
          filter: JSON.stringify({
            and: [{ field: 'notes', operator: 'equals', value: 'under review' }],
          }),
        },
      })

      // THEN: it succeeds and matches the row — the field is genuinely usable
      // by a role that holds the grant, so FIELD-006's denials are about the
      // caller's permission and not about the parameter being unsupported.
      expect(filtered.status()).toBe(200)
      expect((await filtered.json()).records).toHaveLength(1)

      // WHEN: the admin groups by the restricted field
      const grouped = await request.get('/api/tables/1/records?groupBy=notes')

      // THEN: it succeeds
      expect(grouped.status()).toBe(200)

      // WHEN: the admin aggregates the restricted numeric field
      const aggregated = await request.get(
        '/api/tables/1/records?aggregate=secret_score:min,secret_score:max'
      )

      // THEN: it succeeds
      expect(aggregated.status()).toBe(200)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-016: should let an admin filter on a field whose read allowlist does not name admin',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a field whose `permissions.read` allowlist names `member` and
      // NOT `admin`. FIELD-007 already covers the easy half of the admin
      // story — an allowlist of `['admin']`, which admin passes by being
      // literally in the array. This is the other half: everywhere else in
      // Sovrium admin passes a role-array gate by OVERRIDE rather than by
      // membership (`isAdminRole` short-circuits `hasReadPermission`,
      // `hasCreatePermission`, `hasCommentPermission`, `canSign`, `canAct`,
      // `triggerRoleAllowed`), so an allowlist that omits admin still admits
      // an admin.
      //
      // The check delegates to the canonical `isFieldReadableByRole`, which short-circuits on
      // `isAdminEquivalent`.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'notes', type: 'long-text' },
            ],
            permissions: {
              read: 'authenticated',
              // Admin is deliberately absent from this allowlist.
              fields: [{ field: 'notes', read: ['member'] }],
            },
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      await executeQuery(
        "INSERT INTO employees (id, name, notes) VALUES (1, 'Ada', 'under review')"
      )

      // POSITIVE CONTROL: the admin can READ the field, via the canonical
      // evaluator's admin override, even though the allowlist omits admin.
      // This is what makes the filter denial below a contradiction rather
      // than a coherent policy: the same caller, the same field, one path
      // says readable and the other says the field may as well not exist.
      const list = await request.get('/api/tables/1/records')
      expect(list.status()).toBe(200)
      expect((await list.json()).records[0].fields.notes).toBe('under review')

      // WHEN: the admin filters on that same field
      const filtered = await request.get('/api/tables/1/records', {
        params: {
          filter: JSON.stringify({
            and: [{ field: 'notes', operator: 'equals', value: 'under review' }],
          }),
        },
      })

      // THEN: the filter is honoured and matches the row. A 404 here would contradict the read the
      // caller has just been given.
      expect(filtered.status()).toBe(200)
      expect((await filtered.json()).records).toHaveLength(1)

      // AND: the same admin override holds for groupBy, which routes through
      // the same validator
      const grouped = await request.get('/api/tables/1/records?groupBy=notes')
      expect(grouped.status()).toBe(200)
    }
  )

  // ==========================================================================
  // NESTED groupBy (FIELD-014 / FIELD-015)
  //
  // `?groupBy=` is a COMMA-SEPARATED list of up to three nesting levels. Every level reaches the
  // reader as a group header LABEL, so every level is its own enumeration oracle: a nested level
  // naming a restricted field answers with one header per distinct value of a field the caller
  // cannot read.
  //
  // `validateGroupByParam` checks every level for existence AND readability.
  // These two specs pin that; FIELD-006 exercises a single field name.
  //
  // The pair mirrors FIELD-006 / FIELD-007 deliberately: denials in the first,
  // the admin positive control in the second, because a set of 404s alone
  // cannot distinguish an enforced permission from a parameter shape the route
  // rejects outright.
  // ==========================================================================

  test(
    'API-TABLES-PERMISSIONS-FIELD-014: should check every level of a nested groupBy, not only the first (S1)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: three readable fields and two restricted ones. The restricted
      // fields are `long-text` and `number` on purpose — a `currency` field is
      // already excluded from a member by the hardcoded default, so restricting
      // one could not distinguish "the explicit grant was enforced" from "the
      // default rule happened to fire" (the fixture reasoning FIELD-006 records).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'region', type: 'single-line-text' },
              { id: 3, name: 'stage', type: 'single-line-text' },
              { id: 4, name: 'band', type: 'long-text' },
              { id: 5, name: 'score', type: 'number' },
            ],
            permissions: {
              read: 'authenticated',
              fields: [
                { field: 'band', read: ['admin'] },
                { field: 'score', read: ['admin'] },
              ],
            },
          },
        ],
      })

      await createAuthenticatedMember({ email: 'member@example.com' })
      await executeQuery(
        `INSERT INTO employees (id, name, region, stage, band, score) VALUES
           (1, 'Ada', 'EMEA', 'Won', 'senior', 91),
           (2, 'Bo', 'AMER', 'Lost', 'junior', 42)`
      )

      // WHEN: the member groups by one readable field
      const single = await request.get('/api/tables/1/records?groupBy=region')

      // THEN: 200 — the level-1 control. Without it every denial below could be
      // explained by grouping simply not working for a member at all.
      expect(single.status()).toBe(200)

      // WHEN: the member groups by TWO readable fields
      const nestedReadable = await request.get('/api/tables/1/records?groupBy=region,stage')

      // THEN: 200 — the control that makes the denials mean something. A nested
      // groupBy is accepted in principle, so a 404 below is about the field the
      // caller may not read, not about the list form being refused wholesale.
      // Without this, an implementation rejecting EVERY comma-separated groupBy
      // would satisfy all three denials at once and look enforced.
      expect(nestedReadable.status()).toBe(200)

      // WHEN: the SECOND level names a field the member cannot read
      const restrictedAtTwo = await request.get('/api/tables/1/records?groupBy=region,band')

      // THEN: 404, not 403 — S1 anti-enumeration. Level 1 is readable and would
      // satisfy a check that stopped there, so this fails precisely when the
      // check walks past the first level.
      expect(restrictedAtTwo.status()).toBe(404)
      expect((await restrictedAtTwo.json()).code).toBe('NOT_FOUND')

      // WHEN: the THIRD level names a restricted field
      const restrictedAtThree = await request.get(
        '/api/tables/1/records?groupBy=region,stage,score'
      )

      // THEN: 404. Two readable levels precede it, so a check that walked one
      // level deeper than the first would still let this through.
      expect(restrictedAtThree.status()).toBe(404)
      expect((await restrictedAtThree.json()).code).toBe('NOT_FOUND')

      // WHEN: the restricted field LEADS the list
      const restrictedAtOne = await request.get('/api/tables/1/records?groupBy=band,stage')

      // THEN: 404. The rule is per level — not "the last level", not "every
      // level after the first". Every position is checked.
      expect(restrictedAtOne.status()).toBe(404)
      expect((await restrictedAtOne.json()).code).toBe('NOT_FOUND')

      // WHEN: a nested level names a field that does not exist
      const unknownAtDepth = await request.get('/api/tables/1/records?groupBy=region,nope')

      // THEN: 404 — the EXISTENCE check reaches every level too, and it gives
      // the permission check's verdict: a caller cannot tell "restricted" from
      // "absent", which would map field NAMES (DEC-254).
      expect(unknownAtDepth.status()).toBe(404)
      expect((await unknownAtDepth.json()).code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-015: should allow an admin the same nested groupBy a member was denied',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the same table and the same restricted fields as FIELD-014, but
      // an ADMIN actor. This is the positive control for FIELD-014: without it,
      // those 404s would also be produced by a route that rejects a nested
      // groupBy outright, and would prove nothing about permissions.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'region', type: 'single-line-text' },
              { id: 3, name: 'stage', type: 'single-line-text' },
              { id: 4, name: 'band', type: 'long-text' },
              { id: 5, name: 'score', type: 'number' },
            ],
            permissions: {
              read: 'authenticated',
              fields: [
                { field: 'band', read: ['admin'] },
                { field: 'score', read: ['admin'] },
              ],
            },
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      await executeQuery(
        `INSERT INTO employees (id, name, region, stage, band, score) VALUES
           (1, 'Ada', 'EMEA', 'Won', 'senior', 91),
           (2, 'Bo', 'AMER', 'Lost', 'junior', 42)`
      )

      // WHEN: the admin groups two levels deep, the second being restricted
      const atTwo = await request.get('/api/tables/1/records?groupBy=region,band')

      // THEN: it succeeds — the grant is what decides
      expect(atTwo.status()).toBe(200)

      // WHEN: the admin groups three levels deep, the third being restricted
      const atThree = await request.get('/api/tables/1/records?groupBy=region,stage,score')

      // THEN: it succeeds too, so FIELD-014's denials are about the caller's
      // permission rather than about depth being unsupported.
      expect(atThree.status()).toBe(200)
    }
  )

  // ==========================================================================
  // BULK-UPDATE WRITE PATH (FIELD-008 .. FIELD-011)
  //
  // `POST /api/tables/:tableId/records/bulk-update` (form-encoded: `_ids`,
  // `_data`, `_redirect`; handled by `handleFormBulkUpdate` in
  // presentation/api/tables/bulk-form-handlers.ts) enforces the
  // TABLE-level update permission and the Z-3 row-level gate, and then runs the per-FIELD and
  // per-VALUE rules over the parsed `_data` blob in `resolveBulkUpdateFields` before handing it to
  // `batchUpdateProgram`.
  //
  // The reference contract is the single-record JSON verb `handleUpdateRecord`. The four specs
  // below assert the SAME contract on the bulk route:
  //
  //   - a field the role cannot write  -> 404 NOT_FOUND, nothing written
  //     (`:510` -> `validateUpdateForbiddenFields`, record-update-guards.ts:269-284,
  //      which returns the S1 anti-enumeration 404 rather than dropping the field)
  //   - an engine-managed readonly col -> 400 VALIDATION_ERROR, nothing written
  //     (`:482` -> `validateUpdateReadonlyFields`, record-update-guards.ts:74-89)
  //   - an undeclared multi-select opt -> 422 VALIDATION_ERROR, nothing written
  //     (`:527` -> `validateUpdateFieldValues`, record-update-guards.ts:205-214)
  //
  // Each guard runs BEFORE the write in the reference handler, so the refusal
  // is atomic: a payload mixing a permitted field with a refused one writes
  // NEITHER. That is what the mixed-payload halves below pin.
  //
  // Silently dropping a key across N rows would report success for a write that did
  // not happen.
  // ==========================================================================

  const bulkUpdateSchema: AppEncoded = {
    name: 'bulk-update-field-permissions',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'employees',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'salary', type: 'currency', currency: 'USD' },
          { id: 3, name: 'tags', type: 'multi-select', options: ['tech', 'news'] },
        ],
        permissions: {
          read: 'authenticated',
          // Declared because these specs seed their rows through
          // `POST /records` as a member. The block already declares `read` and
          // `update`, so it is a GATING block and every operation it omits —
          // `create` included — denies. Leaving it out would 404 the seeding
          // step and the specs would fail before reaching their subject.
          create: 'authenticated',
          update: 'authenticated',
          fields: [
            // A member may rename and re-tag, but `salary` is admin-only —
            // exactly the shape FIELD-003 pins on the single-record verb.
            { field: 'name', write: 'authenticated' },
            { field: 'salary', read: ['admin'], write: ['admin'] },
            { field: 'tags', write: 'authenticated' },
          ],
        },
      },
    ],
  }

  test(
    'API-TABLES-PERMISSIONS-FIELD-008: should return 404 and write nothing when a bulk-update targets a field the role cannot write (S1)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: two employee rows and a member who may write `name` but not
      // `salary`. This is FIELD-003's fixture reached through the bulk verb:
      // the member holds the TABLE-level update grant, so only the field-level rule can stop them.
      await startServerWithSchema(bulkUpdateSchema)
      await createAuthenticatedMember({ email: 'member@example.com' })

      // Seed through the API so each engine assigns its own id, then set the
      // admin-only baseline directly — the member cannot write `salary`, which
      // is the whole premise of the test.
      const first = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { name: 'John Doe', tags: ['tech'] } },
      })
      expect(first.status()).toBe(201)
      const second = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { name: 'Jane Roe', tags: ['news'] } },
      })
      expect(second.status()).toBe(201)
      const ids = [String((await first.json()).id), String((await second.json()).id)]
      await executeQuery('UPDATE employees SET salary = 75000')

      // WHEN: the member bulk-updates ONLY the admin-write-only column across
      // both rows. `_ids` and `_data` are JSON strings inside a form body —
      // this route reads `c.req.parseBody()`, not JSON.
      const denied = await request.post('/api/tables/1/records/bulk-update', {
        form: { _ids: JSON.stringify(ids), _data: JSON.stringify({ salary: 999_999 }) },
      })

      // THEN: the same S1 anti-enumeration 404 the single-record verb returns
      // (FIELD-003) — the field-permission boundary stays undiscoverable.
      expect(denied.status()).toBe(404)
      const deniedBody = await denied.json()
      expect(deniedBody.success).toBe(false)
      expect(deniedBody.code).toBe('NOT_FOUND')

      // AND: no row moved. This is the security assertion — it holds whichever
      // status the route ends up returning, so it cannot be satisfied by changing only the
      // envelope.
      const afterDenied = await executeQuery('SELECT id, salary FROM employees ORDER BY id')
      expect(afterDenied.rows.map((row: { salary: unknown }) => String(row.salary))).toEqual([
        '75000',
        '75000',
      ])

      // WHEN: the denied column rides along with a permitted one — the
      // realistic shape, since a bulk toolbar action posts whatever `_data`
      // the client assembled and an extra key costs the caller nothing.
      const mixed = await request.post('/api/tables/1/records/bulk-update', {
        form: {
          _ids: JSON.stringify(ids),
          _data: JSON.stringify({ name: 'Renamed', salary: 888_888 }),
        },
      })

      // THEN: the whole request is refused, and NEITHER column is written —
      // the reference handler runs this guard before `executeUpdate`, so a
      // partially-applied bulk write is not an admissible outcome.
      expect(mixed.status()).toBe(404)
      expect((await mixed.json()).code).toBe('NOT_FOUND')
      const afterMixed = await executeQuery('SELECT id, name, salary FROM employees ORDER BY id')
      expect(afterMixed.rows.map((row: { name: string }) => row.name)).toEqual([
        'John Doe',
        'Jane Roe',
      ])
      expect(afterMixed.rows.map((row: { salary: unknown }) => String(row.salary))).toEqual([
        '75000',
        '75000',
      ])
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-009: should return 400 and write nothing when a bulk-update targets an engine-managed readonly column',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: one employee row on SQLite.
      //
      // The engine is PINNED, and not for convenience: on PostgreSQL
      // `generateCreatedAtTriggers` emits a BEFORE UPDATE trigger
      // (`prevent_<table>_created_at_update`, database/generators/trigger-generators.ts:39-91)
      // that restores `NEW.created_at = OLD.created_at`, so the column keeps its
      // value even though the co-supplied `name` lands. Asserting "created_at
      // unchanged" there would pass without any application-layer rule existing
      // and prove nothing. That generator opens with `if (isSqliteRuntime())
      // return []`, so SQLite carries no such backstop and is the engine on which the guard is
      // observable. Same reasoning, and same `databaseEngine: 'sqlite'` pin, as
      // APP-TABLES-FIELD-TYPES-MULTI-SELECT-011.
      await startServerWithSchema(bulkUpdateSchema, { databaseEngine: 'sqlite' })
      await createAuthenticatedMember({ email: 'member@example.com' })

      const created = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { name: 'John Doe', tags: ['tech'] } },
      })
      expect(created.status()).toBe(201)
      const recordId = String((await created.json()).id)
      const before = await executeQuery(
        `SELECT name, created_at FROM employees WHERE id = ${recordId}`
      )
      const originalCreatedAt = String(before.created_at)

      // WHEN: the bulk-update carries `created_at` alongside a column the
      // member may legitimately write
      const response = await request.post('/api/tables/1/records/bulk-update', {
        form: {
          _ids: JSON.stringify([recordId]),
          _data: JSON.stringify({ name: 'ReadonlyProbe', created_at: '1999-01-01T00:00:00.000Z' }),
        },
      })

      // THEN: the same 400 envelope the single-record verbs return, naming the
      // offending column (it is engine-managed, not caller data, so naming it
      // leaks nothing)
      expect(response.status()).toBe(400)
      const body = await response.json()
      expect(body.success).toBe(false)
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.message).toContain('created_at')

      // AND: nothing was written — the readonly guard runs before any write in
      // the reference handler, so the permitted `name` does not land either
      const after = await executeQuery(
        `SELECT name, created_at FROM employees WHERE id = ${recordId}`
      )
      expect(String(after.created_at)).toBe(originalCreatedAt)
      expect(after.name).toBe('John Doe')
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-010: should apply a bulk-update across every targeted record when the role may write the field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: two employee rows and a member who holds `write` on `name`.
      //
      // It guards FIELD-008/009/011 against an over-broad rule. A route that started refusing
      // legitimate bulk writes — by filtering against READ permission instead of WRITE, by treating
      // an absent `permissions.fields` entry as a denial, by rejecting the whole batch when any
      // single row is untouched, or by validating columns the payload never supplied — would pass
      // the three specs above and fail here.
      await startServerWithSchema(bulkUpdateSchema)
      await createAuthenticatedMember({ email: 'member@example.com' })

      const first = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { name: 'John Doe', tags: ['tech'] } },
      })
      expect(first.status()).toBe(201)
      const second = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { name: 'Jane Roe', tags: ['news'] } },
      })
      expect(second.status()).toBe(201)
      const ids = [String((await first.json()).id), String((await second.json()).id)]
      await executeQuery('UPDATE employees SET salary = 75000')

      // WHEN: the member bulk-updates a column they may write across both rows
      const response = await request.post('/api/tables/1/records/bulk-update', {
        form: { _ids: JSON.stringify(ids), _data: JSON.stringify({ name: 'Team Alpha' }) },
      })

      // THEN: the write succeeds
      expect(response.status()).toBe(200)
      expect((await response.json()).success).toBe(true)

      // AND: BOTH targeted rows carry the new value — a bulk verb that only
      // applied the first row would satisfy a naive status assertion
      const after = await executeQuery('SELECT id, name, salary FROM employees ORDER BY id')
      expect(after.rows.map((row: { name: string }) => row.name)).toEqual([
        'Team Alpha',
        'Team Alpha',
      ])

      // AND: columns the payload never supplied are untouched — a partial
      // bulk-update must not blank the rest of the row
      expect(after.rows.map((row: { salary: unknown }) => String(row.salary))).toEqual([
        '75000',
        '75000',
      ])
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-011: should return 422 and write nothing when a bulk-update carries a multi-select value that is not a declared option',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: one employee row tagged with a declared option, on SQLite.
      //
      // The engine is PINNED for the same reason as FIELD-009 and
      // APP-TABLES-FIELD-TYPES-MULTI-SELECT-011: PostgreSQL compiles a member
      // CHECK for `multi-select`, so there the undeclared value is refused by
      // the driver and the surrounding transaction rolls back — the stored
      // value survives without any application-layer rule, and the assertion
      // would be vacuous. SQLite carries no CHECK, so the guard is observable: the shared
      // `validateUpdateFieldValues`, rendered through `formatValidationError` as
      // `handleUpdateRecord` renders it, answers the 422 and the `field`-scoped envelope.
      await startServerWithSchema(bulkUpdateSchema, { databaseEngine: 'sqlite' })
      await createAuthenticatedMember({ email: 'member@example.com' })

      const created = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { name: 'John Doe', tags: ['tech'] } },
      })
      expect(created.status()).toBe(201)
      const recordId = String((await created.json()).id)

      // WHEN: the bulk-update selects a value absent from `options`, alongside
      // a column the member may legitimately write
      const response = await request.post('/api/tables/1/records/bulk-update', {
        form: {
          _ids: JSON.stringify([recordId]),
          _data: JSON.stringify({ name: 'MultiSelectProbe', tags: ['bogus'] }),
        },
      })

      // THEN: the same field-scoped 422 envelope the single-record verbs
      // return — one resource, one contract, regardless of verb
      expect(response.status()).toBe(422)
      const body = await response.json()
      expect(body.success).toBe(false)
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.field).toBe('tags')
      expect(body.message).toContain('tags')

      // AND: nothing was written — neither the refused selection nor the
      // permitted rename, since the value rules run before the write
      const list = await request.get('/api/tables/1/records')
      expect(list.status()).toBe(200)
      const stored = (await list.json()).records.find(
        (record: { id: unknown }) => String(record.id) === recordId
      )
      expect(stored.fields.tags).toEqual(['tech'])
      expect(stored.fields.name).toBe('John Doe')
    }
  )

  // ==========================================================================
  // BULK-UPDATE RICH-TEXT SANITIZATION (FIELD-012 / FIELD-013)
  //
  // The fourth rule the single-record verb applies to an update payload. `resolveBulkUpdateFields`
  // chains four GUARDS — readonly columns, field-write permissions, forbidden fields, per-value
  // rules — each of which either admits or refuses the write. `sanitizeUpdateRichTextFields`
  // (record-update-guards.ts:249) is different: it TRANSFORMS the payload, so it runs LAST, on the
  // map that survived the guards, and the helper must RETURN its result rather than merely compute
  // it.
  //
  // These specs live in this file because that seam is the subject: the same
  // route, the same helper, the same "one resource, one write contract"
  // invariant FIELD-008..011 pin, here for security rule S2
  // (`docs/architecture/patterns/pre-launch-security-checklist.md`).
  //
  // The expected values below are the canonical sanitizer's allowlist, taken
  // verbatim from `src/domain/kernel/sanitize/html-sanitization.ts` and identical to the
  // pair API-TABLES-RECORDS-UPDATE-018/019 already pin on the PATCH verb:
  //   - `<script>` is in `nonTextTags` (`:106`), so it is dropped TOGETHER
  //     with its text content — not merely unwrapped.
  //   - `onclick` is absent from `ALLOWED_ATTRIBUTES` (`:91-95`), so the
  //     handler is stripped while the `<p>` and its text survive.
  //   - `javascript:` is absent from `allowedSchemes` (`:103`), so the `href`
  //     is dropped but the `<a>` and its text survive.
  //   - `https:` IS allowed, so a well-formed link keeps its `href`.
  //   - every `<a>` of a record's rich text, with or without an `href`,
  //     carries `rel="noopener noreferrer nofollow"` after its own attributes.
  //   - `p`/`strong`/`a` are in `ALLOWED_TAGS` (`:45-79`), so benign markup is
  //     preserved rather than flattened to text.
  // Asserted as EXACT strings so the whole allowlist is pinned at once: a
  // partial fix that stripped `<script>` but kept `onclick` still fails.
  // ==========================================================================

  const bulkRichTextSchema: AppEncoded = {
    name: 'bulk-update-rich-text-sanitization',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'articles',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'body', type: 'rich-text' },
        ],
      },
    ],
  }

  const HOSTILE_RICH_TEXT =
    '<p>Quarterly review with <strong>bold</strong> emphasis.</p>' +
    '<script>window.__pwned = true</script>' +
    '<p onclick="window.__pwned = true">Click me</p>' +
    '<a href="javascript:alert(1)">Bad link</a>' +
    '<a href="https://example.com">Good link</a>'

  const SANITIZED_RICH_TEXT =
    '<p>Quarterly review with <strong>bold</strong> emphasis.</p>' +
    '<p>Click me</p>' +
    '<a rel="noopener noreferrer nofollow">Bad link</a>' +
    '<a href="https://example.com" rel="noopener noreferrer nofollow">Good link</a>'

  test(
    'API-TABLES-PERMISSIONS-FIELD-012: should sanitize a rich-text column on every record a bulk-update targets (S2)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: an articles table with a `rich-text` body and two rows created
      // through the API — never seeded with an explicit `id`, which would
      // leave the Postgres sequence at 1 and answer 409 on the first POST.
      await startServerWithSchema(bulkRichTextSchema)
      await createAuthenticatedUser()

      const first = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Q1 review', body: '<p>Draft</p>' } },
      })
      expect(first.status()).toBe(201)
      const second = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Q2 review', body: '<p>Draft</p>' } },
      })
      expect(second.status()).toBe(201)
      const ids = [String((await first.json()).id), String((await second.json()).id)]

      // WHEN: the caller bulk-updates the rich-text column with hostile markup
      // across both rows. `_ids` and `_data` are JSON strings inside a FORM
      // body — this route reads `c.req.parseBody()`, not JSON.
      const response = await request.post('/api/tables/1/records/bulk-update', {
        form: {
          _ids: JSON.stringify(ids),
          _data: JSON.stringify({ body: HOSTILE_RICH_TEXT }),
        },
      })

      // THEN: the write succeeds — sanitization TRANSFORMS the payload, it does
      // not refuse it, so the caller still gets a 200 the way FIELD-010 does
      expect(response.status()).toBe(200)
      expect((await response.json()).success).toBe(true)

      // AND: EVERY targeted row holds the sanitized HTML. Both rows are
      // asserted because the bulk verb fans one `_data` blob out across N
      // rows — an engine that sanitized only the first would satisfy a single-row assertion while
      // leaving the rest of the batch poisoned.
      const rows = await executeQuery('SELECT id, body FROM articles ORDER BY id')
      expect(rows.rows.map((row: { body: string }) => row.body)).toEqual([
        SANITIZED_RICH_TEXT,
        SANITIZED_RICH_TEXT,
      ])

      // AND: reading the records back through the API returns the same value,
      // so no later read path re-introduces the raw markup
      const list = await request.get('/api/tables/1/records')
      expect(list.status()).toBe(200)
      const bodies = (await list.json()).records.map(
        (record: { fields: { body: string } }) => record.fields.body
      )
      expect(bodies).toEqual([SANITIZED_RICH_TEXT, SANITIZED_RICH_TEXT])
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-013: should store the same sanitized rich-text whether the payload arrives via PATCH or bulk-update',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: two benign articles, one per verb
      await startServerWithSchema(bulkRichTextSchema)
      await createAuthenticatedUser()

      const patchTarget = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Patched', body: '<p>Draft</p>' } },
      })
      expect(patchTarget.status()).toBe(201)
      const patchedId = String((await patchTarget.json()).id)

      const bulkTarget = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Bulk-updated', body: '<p>Draft</p>' } },
      })
      expect(bulkTarget.status()).toBe(201)
      const bulkId = String((await bulkTarget.json()).id)

      // WHEN: the identical payload is written once through the single-record
      // JSON verb...
      const patched = await request.patch(`/api/tables/1/records/${patchedId}`, {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { body: HOSTILE_RICH_TEXT } },
      })
      expect(patched.status()).toBe(200)

      // ...and once through the bulk verb
      const bulk = await request.post('/api/tables/1/records/bulk-update', {
        form: {
          _ids: JSON.stringify([bulkId]),
          _data: JSON.stringify({ body: HOSTILE_RICH_TEXT }),
        },
      })
      expect(bulk.status()).toBe(200)

      // THEN: both verbs leave the column in the SAME state. One resource must not enforce two
      // different write contracts depending on which verb reached it, and a caller cannot be
      // allowed to pick the verb that skips the sanitizer.
      const rows = await executeQuery(
        `SELECT id, body FROM articles WHERE id IN (${patchedId}, ${bulkId}) ORDER BY id`
      )
      const byId = new Map<string, string>(
        rows.rows.map((row: { id: unknown; body: string }) => [String(row.id), row.body])
      )
      // Looked up by id rather than by position so the failure message names
      // the offending verb: `received` is the value the BULK verb stored.
      expect(byId.get(bulkId)).toBe(byId.get(patchedId))

      // AND: that shared state is the sanitized HTML, not the raw payload —
      // without this, a regression that STOPPED sanitizing on PATCH would
      // satisfy the equality above while both columns held hostile markup.
      expect(byId.get(patchedId)).toBe(SANITIZED_RICH_TEXT)
      expect(byId.get(bulkId)).toBe(SANITIZED_RICH_TEXT)
    }
  )

  // ==========================================================================
  // FILTER SHAPES AND FILTER ENTRY POINTS (FIELD-017 / FIELD-018)
  //
  // FIELD-005/006 pin one filter SHAPE arriving at one ENTRY POINT: a flat
  // `{ and: [ leaf ] }` on `GET /records`. These two specs pin the others.
  //
  //  - SHAPE. `FilterNode` is recursive by design (`row-level-read-helpers.ts`)
  //    and `renderFilterNode` walks the whole tree into SQL, and one recursive
  //    `findForbiddenFilterField` reads every leaf of it.
  //
  //  - ENTRY POINT. `checkExportGates` runs the table-level read gate, then the field-level one.
  //
  // The rows a filter keeps say something of the field it reads, so a field the caller may not read
  // is refused in every shape and at every entry point.
  //
  // Each spec carries its own positive control, for the reason FIELD-014's
  // note gives: a denial alone cannot distinguish an enforced permission from
  // a route that refuses the parameter shape outright. A nested filter, or an export filter, on a
  // field the caller reads is served.
  // ==========================================================================

  const restrictedNotesTable = {
    id: 1,
    name: 'employees',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'notes', type: 'long-text' },
    ],
    permissions: {
      read: 'authenticated',
      fields: [{ field: 'notes', read: ['admin'] }],
    },
  } as const

  const restrictedNotesApp = {
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [restrictedNotesTable],
  } as const

  const seedTwoEmployees =
    "INSERT INTO employees (id, name, notes) VALUES (1, 'Ada', 'under review'), (2, 'Bob', 'cleared')"

  test(
    'API-TABLES-PERMISSIONS-FIELD-017: should deny a restricted filter field wrapped in a nested group, not only a flat leaf (S1)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the FIELD-006 table — `notes` is admin-only, and it is
      // `long-text` rather than `currency` on purpose, so only the explicit
      // `permissions.fields` grant can deny it to a member.
      await startServerWithSchema(restrictedNotesApp as never)
      await createAuthenticatedMember({ email: 'member@example.com' })
      await executeQuery(seedTwoEmployees)

      // PREMISE: the member demonstrably cannot read `notes`, and both rows
      // are otherwise visible. Everything below is about what the member can
      // LEARN about a column they were just denied.
      const list = await request.get('/api/tables/1/records')
      expect(list.status()).toBe(200)
      const listed = (await list.json()).records
      expect(listed).toHaveLength(2)
      expect(listed[0].fields).not.toHaveProperty('notes')

      // PREMISE: the flat form is already denied (this is FIELD-005/006).
      const flat = await request.get('/api/tables/1/records', {
        params: {
          filter: JSON.stringify({
            and: [{ field: 'notes', operator: 'equals', value: 'under review' }],
          }),
        },
      })
      expect(flat.status()).toBe(404)

      // WHEN: the SAME leaf is wrapped in a one-element `or` group — a shape
      // the SQL renderer honours (`( … )`)
      const nested = await request.get('/api/tables/1/records', {
        params: {
          filter: JSON.stringify({
            and: [{ or: [{ field: 'notes', operator: 'equals', value: 'under review' }] }],
          }),
        },
      })

      // THEN: 404, exactly as the flat form. A guard that a caller escapes by
      // adding one level of nesting is not a guard.
      expect(nested.status()).toBe(404)
      expect((await nested.json()).code).toBe('NOT_FOUND')

      // AND: the same nesting on a READABLE field still works. This is the
      // positive control: without it, an engine that refused every nested filter outright would
      // satisfy the denial above and silently break the composite row-level predicates that
      // motivated nesting in the first place.
      const readableNested = await request.get('/api/tables/1/records', {
        params: {
          filter: JSON.stringify({
            and: [{ or: [{ field: 'name', operator: 'equals', value: 'Ada' }] }],
          }),
        },
      })
      expect(readableNested.status()).toBe(200)
      expect((await readableNested.json()).records).toHaveLength(1)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-018: should deny a restricted filter field supplied to CSV export via ?filterField (S1)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the same table and the same member
      await startServerWithSchema(restrictedNotesApp as never)
      await createAuthenticatedMember({ email: 'member@example.com' })
      await executeQuery(seedTwoEmployees)

      // PREMISE: an unfiltered export returns both rows and no `notes` column.
      // The member can enumerate the rows and cannot see the hidden value —
      // which is the intended posture, and the baseline the filter must not
      // move.
      const all = await request.get('/api/tables/1/export')
      expect(all.status()).toBe(200)
      const allCsv = await all.text()
      expect(allCsv).not.toContain('notes')
      expect(allCsv).toContain('Ada')
      expect(allCsv).toContain('Bob')

      // WHEN: the member exports with a filter on the field they cannot read
      const filtered = await request.get(
        '/api/tables/1/export?filterField=notes&filterValue=under+review'
      )

      // THEN: 404, uniformly with `GET /records`. The CSV omitting the `notes` COLUMN does not
      // contain the leak: the answer is which rows came back.
      expect(filtered.status()).toBe(404)
      expect((await filtered.json()).code).toBe('NOT_FOUND')

      // AND: exporting with a filter on a READABLE field still works. The
      // positive control — an engine that ignored `?filterField=` altogether would satisfy the
      // denial above and break "Export filtered" in the table toolbar.
      const readable = await request.get('/api/tables/1/export?filterField=name&filterValue=Ada')
      expect(readable.status()).toBe(200)
      const readableCsv = await readable.text()
      expect(readableCsv).toContain('Ada')
      expect(readableCsv).not.toContain('Bob')
    }
  )

  // ==========================================================================
  // THE SERVER'S OWN PREDICATE IS NOT THE CALLER'S FILTER (FIELD-019)
  //
  // The row-level read predicate and the `?q=` search group are AND-merged onto the
  // caller's filter. The caller's field-read permission is checked on the RAW filter
  // the caller supplied, before that merge, never on a field the SERVER chose.
  // Scoping a table by a column the scoped role may not read is the natural
  // configuration — you partition by tenant and hide the tenant column — and such a
  // table lists its in-scope rows.
  // ==========================================================================

  test(
    'API-TABLES-PERMISSIONS-FIELD-019: should not check the row-level read predicate against the caller who is being scoped by it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: two row-level-scoped tables that differ in exactly one thing.
      // `tickets` restricts its scoping column `client_id` to admin; `notices`
      // does not. Both are scoped by that same column against the caller's
      // `clients` assignments, and both hold one in-scope and one out-of-scope
      // row. The pair is the discriminator: any divergence between them is
      // attributable to the field permission and to nothing else.
      await startServerWithSchema({
        name: 'rl-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'customer-member' }],
          scopeTables: ['clients'],
        },
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          {
            name: 'tickets',
            primaryKey: { type: 'text', field: 'id' },
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'client_id', type: 'single-line-text' },
            ],
            permissions: {
              read: ['customer-member'],
              fields: [{ field: 'client_id', read: ['admin'] }],
            },
            rowLevelPermissions: {
              read: {
                when: {
                  field: 'client_id',
                  operator: 'in',
                  value: '$currentUser.assignments.clients',
                },
              },
            },
          },
          {
            name: 'notices',
            primaryKey: { type: 'text', field: 'id' },
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'client_id', type: 'single-line-text' },
            ],
            permissions: { read: ['customer-member'] },
            rowLevelPermissions: {
              read: {
                when: {
                  field: 'client_id',
                  operator: 'in',
                  value: '$currentUser.assignments.clients',
                },
              },
            },
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme bug', 'c1'), ('t2', 'Globex bug', 'c2')",
        "INSERT INTO notices (id, title, client_id) VALUES ('n1', 'Acme notice', 'c1'), ('n2', 'Globex notice', 'c2')",
        userAccessInsert('postgres', {
          userId: user.id,
          tableSlug: 'clients',
          recordIds: ['c1'],
          role: 'customer-member',
        }),
      ])

      // POSITIVE CONTROL: on the table WITHOUT the field restriction, scoping
      // works — the caller sees their one in-scope row and not the other. The
      // grant, the overlay role and the predicate are all wired correctly, so
      // an empty answer from the sibling below cannot be blamed on the fixture.
      const notices = await request.get('/api/tables/notices/records')
      expect(notices.status()).toBe(200)
      const noticeRows = (await notices.json()).records
      expect(noticeRows).toHaveLength(1)
      expect(noticeRows[0].fields.title).toBe('Acme notice')

      // WHEN: the same caller lists the table whose scoping column is
      // admin-only — with NO filter of their own in the request
      const tickets = await request.get('/api/tables/tickets/records')

      // THEN: they still get their in-scope row. The predicate on `client_id`
      // was written by the server to CONSTRAIN this caller; running the
      // caller's own field-read permission over it inverts the guarantee —
      // hiding the partition column empties the table instead of scoping it.
      expect(tickets.status()).toBe(200)
      const ticketRows = (await tickets.json()).records
      expect(ticketRows).toHaveLength(1)
      expect(ticketRows[0].fields.title).toBe('Acme bug')

      // AND: the hidden column is still hidden. The rule is "do not VALIDATE the server's
      // predicate", never "stop enforcing the field permission" — the caller must be scoped BY
      // `client_id` without being shown it.
      expect(ticketRows[0].fields).not.toHaveProperty('client_id')

      // AND: the caller may still filter on a field they can read, and is
      // still scoped while doing it. This pins the boundary from the other
      // side: their own filter is checked, the server's predicate is not.
      const filtered = await request.get('/api/tables/tickets/records', {
        params: {
          filter: JSON.stringify({
            and: [{ field: 'title', operator: 'equals', value: 'Acme bug' }],
          }),
        },
      })
      expect(filtered.status()).toBe(200)
      expect((await filtered.json()).records).toHaveLength(1)

      // AND: filtering on the restricted column is still refused. Relaxing the
      // server-derived case must not relax the caller-supplied one.
      const forbidden = await request.get('/api/tables/tickets/records', {
        params: {
          filter: JSON.stringify({
            and: [{ field: 'client_id', operator: 'equals', value: 'c2' }],
          }),
        },
      })
      expect(forbidden.status()).toBe(404)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Covers: field read filtering, field write restrictions, partial updates
  // ============================================================================

  test(
    'API-TABLES-PERMISSIONS-FIELD-REGRESSION: complete field permission workflow via API',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signOut,
      signIn,
      page,
      createAuthenticatedMember,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      test.setTimeout(90_000)

      await test.step('Setup: Start server with field-level permissions', async () => {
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
                  // FIELD-006 / FIELD-007: restricted fields whose types no
                  // built-in default rule covers, so only the explicit
                  // permissions.fields grant can deny them to a member.
                  { id: 5, name: 'notes', type: 'long-text' },
                  { id: 6, name: 'secret_score', type: 'number' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: {
                  read: 'authenticated',
                  update: 'authenticated',
                  fields: [
                    {
                      field: 'name',
                      write: 'authenticated', // Anyone can update name (FIELD-004)
                    },
                    {
                      field: 'salary',
                      read: ['admin'],
                      write: ['admin'],
                    },
                    { field: 'notes', read: ['admin'] },
                    { field: 'secret_score', read: ['admin'] },
                  ],
                },
              },
            ],
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'TestPassword123!',
              name: 'Admin User',
            },
          }
        )
      })

      await test.step('Setup: Create member user', async () => {
        // Admin user is created via adminBootstrap in server configuration

        // Create member user (signup creates viewer due to defaultRole: 'viewer')
        await signOut()
        const signUpResponse = await page.request.post('/api/auth/sign-up/email', {
          data: {
            email: 'member@example.com',
            password: 'TestPassword123!',
            name: 'Member User',
          },
        })
        const signUpData = await signUpResponse.json()
        // Explicitly set role to member (defaultRole is viewer)
        await executeQuery(
          `UPDATE auth."user" SET role = 'member' WHERE id = '${signUpData.user.id}'`
        )
      })

      await test.step('Setup: Insert test data', async () => {
        await executeQuery(`
          INSERT INTO employees (id, name, email, salary, notes, secret_score)
          VALUES (1, 'John Doe', 'john@example.com', 75000, 'under review', 91)
        `)
      })

      await test.step('API-TABLES-PERMISSIONS-FIELD-001: Excludes salary field from member response', async () => {
        // WHEN: Member user requests employee data via API
        await signOut()
        await signIn({ email: 'member@example.com', password: 'TestPassword123!' })
        const response = await request.get('/api/tables/1/records')

        // THEN: API response should include name but EXCLUDE salary field
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(1)
        expect(data.records[0].fields).toHaveProperty('name', 'John Doe')
        expect(data.records[0].fields).toHaveProperty('email', 'john@example.com')
        // KEY ASSERTION: Salary field should be filtered out
        expect(data.records[0].fields).not.toHaveProperty('salary')
      })

      await test.step('API-TABLES-PERMISSIONS-FIELD-002: Includes all fields for admin response', async () => {
        // WHEN: Admin user requests employee data via API
        await signOut()
        await signIn({ email: 'admin@example.com', password: 'TestPassword123!' })
        const response = await request.get('/api/tables/1/records')

        // THEN: Admin should see ALL fields including salary
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(1)
        expect(data.records[0].fields).toHaveProperty('name', 'John Doe')
        // KEY ASSERTION: Admin can see salary field (numeric type coerced to number)
        expect(data.records[0].fields).toHaveProperty('salary', 75_000)
      })

      await test.step('API-TABLES-PERMISSIONS-FIELD-003: Returns 404 when user lacks field permission (S1)', async () => {
        // WHEN: Member tries to update salary field via API
        await signOut()
        await signIn({ email: 'member@example.com', password: 'TestPassword123!' })
        const response = await request.patch('/api/tables/1/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { salary: 100_000 } }, // Attempting to give themselves a raise!
        })

        // THEN: Should return 404 (S1: anti-enumeration — field write permission denied)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)
        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')

        // VERIFY: Salary should remain unchanged in database
        const result = await executeQuery(`SELECT salary FROM employees WHERE id = 1`)
        expect(result.salary).toBe('75000')
      })

      await test.step('API-TABLES-PERMISSIONS-FIELD-005: Returns 404 when filtering by restricted field (S1)', async () => {
        // WHEN: Member tries to filter by salary field they can't read
        await signOut()
        await signIn({ email: 'member@example.com', password: 'TestPassword123!' })
        const response = await request.get('/api/tables/1/records', {
          params: {
            filter: JSON.stringify({
              and: [{ field: 'salary', operator: 'greaterThan', value: 60_000 }],
            }),
          },
        })

        // THEN: 404 (S1: anti-enumeration).
        expect(response.status()).toBe(404)
      })

      await test.step('API-TABLES-PERMISSIONS-FIELD-006: Returns 404 when grouping or aggregating by a field restricted via permissions.fields (S1)', async () => {
        await signOut()
        await signIn({ email: 'member@example.com', password: 'TestPassword123!' })

        // GIVEN: the member cannot read `notes` or `secret_score` — neither is
        // covered by a default rule, so only the explicit grant denies them.
        const list = await request.get('/api/tables/1/records')
        expect(list.status()).toBe(200)
        const listedFields = (await list.json()).records[0].fields
        expect(listedFields).not.toHaveProperty('notes')
        expect(listedFields).not.toHaveProperty('secret_score')

        // WHEN/THEN: grouping by the hidden field is denied — it would return
        // that field's distinct values outright.
        const grouped = await request.get('/api/tables/1/records?groupBy=notes')
        expect(grouped.status()).toBe(404)

        // WHEN/THEN: aggregating the hidden numeric field is denied — min/max
        // leak its actual values.
        const aggregated = await request.get(
          '/api/tables/1/records?aggregate=secret_score:min,secret_score:max'
        )
        expect(aggregated.status()).toBe(404)
      })

      await test.step('API-TABLES-PERMISSIONS-FIELD-007: Allows an admin to filter, group and aggregate the same restricted fields', async () => {
        await signOut()
        await signIn({ email: 'admin@example.com', password: 'TestPassword123!' })

        // Positive control for FIELD-006: without it those 404s would also be
        // produced by a table that simply rejects these parameters outright.
        const filtered = await request.get('/api/tables/1/records', {
          params: {
            filter: JSON.stringify({
              and: [{ field: 'notes', operator: 'equals', value: 'under review' }],
            }),
          },
        })
        expect(filtered.status()).toBe(200)
        expect((await filtered.json()).records).toHaveLength(1)

        const grouped = await request.get('/api/tables/1/records?groupBy=notes')
        expect(grouped.status()).toBe(200)

        const aggregated = await request.get(
          '/api/tables/1/records?aggregate=secret_score:min,secret_score:max'
        )
        expect(aggregated.status()).toBe(200)
      })

      await test.step('API-TABLES-PERMISSIONS-FIELD-014 + API-TABLES-PERMISSIONS-FIELD-015: Checks every level of a nested groupBy, and lets an admin through', async () => {
        // `?groupBy=` takes a comma-separated list of nesting levels, and every
        // level reaches the reader as a group header label. A check that stopped
        // at the first level would leak the restricted field's distinct values.
        // The readable-nested control (`region,stage` -> 200) lives in FIELD-014
        // itself; this rollup carries the denial and the admin counterpart.
        await signOut()
        await signIn({ email: 'member@example.com', password: 'TestPassword123!' })

        // Level 1 is readable, so these fail only if the check walks past it.
        const nestedNotes = await request.get('/api/tables/1/records?groupBy=name,notes')
        expect(nestedNotes.status()).toBe(404)

        const nestedScore = await request.get('/api/tables/1/records?groupBy=name,secret_score')
        expect(nestedScore.status()).toBe(404)

        // The admin counterpart — the grant is what decides, not the depth.
        await signOut()
        await signIn({ email: 'admin@example.com', password: 'TestPassword123!' })
        const asAdmin = await request.get('/api/tables/1/records?groupBy=name,notes')
        expect(asAdmin.status()).toBe(200)
      })

      await test.step('API-TABLES-PERMISSIONS-FIELD-004: Allows partial update for permitted fields', async () => {
        // WHEN: Member updates only the name field (which they have permission for)
        await signOut()
        await signIn({ email: 'member@example.com', password: 'TestPassword123!' })
        const response = await request.patch('/api/tables/1/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'John Smith' } }, // This should work
        })

        // THEN: Update should succeed
        expect(response.status()).toBe(200)

        // VERIFY: Name updated, salary unchanged
        const result = await executeQuery(`SELECT name, salary FROM employees WHERE id = 1`)
        expect(result.name).toBe('John Smith')
        expect(result.salary).toBe('75000')
      })

      // ── Story: API-TABLES-PERMISSIONS-FIELD-REGRESSION-2 ──
      {
        const ids =
          await test.step('API-TABLES-PERMISSIONS-FIELD-REGRESSION-2: bulk-update honours field permissions, readonly columns and value rules — Setup: SQLite app, member actor, two seeded rows', async () => {
            await startServerWithSchema(bulkUpdateSchema, {
              freshDatabase: true,
              databaseEngine: 'sqlite',
            })
            await createAuthenticatedMember({ email: 'member@example.com' })

            const first = await request.post('/api/tables/1/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { name: 'John Doe', tags: ['tech'] } },
            })
            const second = await request.post('/api/tables/1/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { name: 'Jane Roe', tags: ['news'] } },
            })
            const seeded = [String((await first.json()).id), String((await second.json()).id)]
            await executeQuery('UPDATE employees SET salary = 75000')
            return seeded
          })

        await test.step('API-TABLES-PERMISSIONS-FIELD-010: a permitted field applies to every targeted record', async () => {
          const response = await request.post('/api/tables/1/records/bulk-update', {
            form: { _ids: JSON.stringify(ids), _data: JSON.stringify({ name: 'Team Alpha' }) },
          })
          expect(response.status()).toBe(200)

          const after = await executeQuery('SELECT id, name, salary FROM employees ORDER BY id')
          expect(after.rows.map((row: { name: string }) => row.name)).toEqual([
            'Team Alpha',
            'Team Alpha',
          ])
          expect(after.rows.map((row: { salary: unknown }) => String(row.salary))).toEqual([
            '75000',
            '75000',
          ])
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-008: a field the role cannot write is refused with 404 and never written', async () => {
          const response = await request.post('/api/tables/1/records/bulk-update', {
            form: {
              _ids: JSON.stringify(ids),
              _data: JSON.stringify({ name: 'Renamed', salary: 999_999 }),
            },
          })
          expect(response.status()).toBe(404)
          expect((await response.json()).code).toBe('NOT_FOUND')

          // Neither column moved — the refusal is atomic, so the permitted
          // rename does not land either.
          const after = await executeQuery('SELECT id, name, salary FROM employees ORDER BY id')
          expect(after.rows.map((row: { name: string }) => row.name)).toEqual([
            'Team Alpha',
            'Team Alpha',
          ])
          expect(after.rows.map((row: { salary: unknown }) => String(row.salary))).toEqual([
            '75000',
            '75000',
          ])
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-009: an engine-managed readonly column is refused with 400 and never written', async () => {
          const before = await executeQuery(
            `SELECT created_at FROM employees WHERE id = ${ids[0]!}`
          )
          const response = await request.post('/api/tables/1/records/bulk-update', {
            form: {
              _ids: JSON.stringify([ids[0]!]),
              _data: JSON.stringify({
                name: 'ReadonlyProbe',
                created_at: '1999-01-01T00:00:00.000Z',
              }),
            },
          })
          expect(response.status()).toBe(400)
          expect((await response.json()).message).toContain('created_at')

          const after = await executeQuery(
            `SELECT name, created_at FROM employees WHERE id = ${ids[0]!}`
          )
          expect(String(after.created_at)).toBe(String(before.created_at))
          expect(after.name).toBe('Team Alpha')
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-011: an undeclared multi-select option is refused with 422 and never written', async () => {
          const response = await request.post('/api/tables/1/records/bulk-update', {
            form: {
              _ids: JSON.stringify([ids[0]!]),
              _data: JSON.stringify({ name: 'MultiSelectProbe', tags: ['bogus'] }),
            },
          })
          expect(response.status()).toBe(422)
          expect((await response.json()).field).toBe('tags')

          const list = await request.get('/api/tables/1/records')
          const stored = (await list.json()).records.find(
            (record: { id: unknown }) => String(record.id) === ids[0]!
          )
          expect(stored.fields.tags).toEqual(['tech'])
          expect(stored.fields.name).toBe('Team Alpha')
        })
      }

      // ── Story: API-TABLES-PERMISSIONS-FIELD-REGRESSION-3 ──
      {
        const ids =
          await test.step('API-TABLES-PERMISSIONS-FIELD-REGRESSION-3: bulk-update sanitizes rich-text exactly as the single-record verb does — Setup: articles app, authenticated actor, two benign rows', async () => {
            await startServerWithSchema(bulkRichTextSchema, { freshDatabase: true })
            await createAuthenticatedUser()

            const first = await request.post('/api/tables/1/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Q1 review', body: '<p>Draft</p>' } },
            })
            const second = await request.post('/api/tables/1/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Q2 review', body: '<p>Draft</p>' } },
            })
            return [String((await first.json()).id), String((await second.json()).id)]
          })

        await test.step('API-TABLES-PERMISSIONS-FIELD-012: hostile rich-text is sanitized on every targeted record', async () => {
          const response = await request.post('/api/tables/1/records/bulk-update', {
            form: {
              _ids: JSON.stringify(ids),
              _data: JSON.stringify({ body: HOSTILE_RICH_TEXT }),
            },
          })
          expect(response.status()).toBe(200)

          const rows = await executeQuery('SELECT id, body FROM articles ORDER BY id')
          expect(rows.rows.map((row: { body: string }) => row.body)).toEqual([
            SANITIZED_RICH_TEXT,
            SANITIZED_RICH_TEXT,
          ])
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-013: PATCH and bulk-update agree on the stored value', async () => {
          // Reset the PATCH target to benign markup, then re-apply the same
          // payload through the other verb — the two columns must converge.
          await executeQuery(`UPDATE articles SET body = '<p>Draft</p>' WHERE id = ${ids[0]!}`)

          const patched = await request.patch(`/api/tables/1/records/${ids[0]!}`, {
            headers: { 'Content-Type': 'application/json' },
            data: { fields: { body: HOSTILE_RICH_TEXT } },
          })
          expect(patched.status()).toBe(200)

          const rows = await executeQuery('SELECT id, body FROM articles ORDER BY id')
          const stored = rows.rows.map((row: { body: string }) => row.body)
          expect(stored[0]).toBe(stored[1])
          expect(stored).toEqual([SANITIZED_RICH_TEXT, SANITIZED_RICH_TEXT])
        })
      }

      // ── Story: API-TABLES-PERMISSIONS-FIELD-REGRESSION-4 ──
      {
        await test.step('API-TABLES-PERMISSIONS-FIELD-REGRESSION-4: an admin reads, filters and groups a field whose allowlist omits admin', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'employees',
                  fields: [
                    { id: 1, name: 'name', type: 'single-line-text' },
                    { id: 2, name: 'notes', type: 'long-text' },
                  ],
                  permissions: {
                    read: 'authenticated',
                    fields: [{ field: 'notes', read: ['member'] }],
                  },
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin({ email: 'admin@example.com' })
          await executeQuery(
            "INSERT INTO employees (id, name, notes) VALUES (1, 'Ada', 'under review')"
          )
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-016: admin outranks a field allowlist that omits admin', async () => {
          // Positive control: the canonical evaluator's admin override already
          // shows the admin this field.
          const list = await request.get('/api/tables/1/records')
          expect(list.status()).toBe(200)
          expect((await list.json()).records[0].fields.notes).toBe('under review')

          const filtered = await request.get('/api/tables/1/records', {
            params: {
              filter: JSON.stringify({
                and: [{ field: 'notes', operator: 'equals', value: 'under review' }],
              }),
            },
          })
          expect(filtered.status()).toBe(200)
          expect((await filtered.json()).records).toHaveLength(1)

          expect((await request.get('/api/tables/1/records?groupBy=notes')).status()).toBe(200)
        })
      }

      // ── Story: API-TABLES-PERMISSIONS-FIELD-REGRESSION-5 ──
      {
        await test.step('API-TABLES-PERMISSIONS-FIELD-REGRESSION-5: a restricted filter field is refused through every shape and entry point, while the server-derived predicate is not — Setup: restricted-field table, member actor, two seeded rows', async () => {
          await startServerWithSchema(restrictedNotesApp as never, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'member@example.com' })
          await executeQuery(seedTwoEmployees)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-017: a nested group carrying a restricted field is refused like a flat leaf', async () => {
          // Premise: the flat form is already denied.
          const flat = await request.get('/api/tables/1/records', {
            params: {
              filter: JSON.stringify({
                and: [{ field: 'notes', operator: 'equals', value: 'under review' }],
              }),
            },
          })
          expect(flat.status()).toBe(404)

          const nested = await request.get('/api/tables/1/records', {
            params: {
              filter: JSON.stringify({
                and: [{ or: [{ field: 'notes', operator: 'equals', value: 'under review' }] }],
              }),
            },
          })
          expect(nested.status()).toBe(404)

          // Control: nesting itself stays usable on a readable field.
          const readableNested = await request.get('/api/tables/1/records', {
            params: {
              filter: JSON.stringify({
                and: [{ or: [{ field: 'name', operator: 'equals', value: 'Ada' }] }],
              }),
            },
          })
          expect(readableNested.status()).toBe(200)
          expect((await readableNested.json()).records).toHaveLength(1)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-018: CSV export refuses ?filterField on a restricted field', async () => {
          const filtered = await request.get(
            '/api/tables/1/export?filterField=notes&filterValue=under+review'
          )
          expect(filtered.status()).toBe(404)

          // Control: exporting filtered on a readable field still works.
          const readable = await request.get(
            '/api/tables/1/export?filterField=name&filterValue=Ada'
          )
          expect(readable.status()).toBe(200)
          const csv = await readable.text()
          expect(csv).toContain('Ada')
          expect(csv).not.toContain('Bob')
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-019: the row-level read predicate is not checked against the caller it scopes', async () => {
          // A second app on the same database: the first app's seeded rows would
          // make startup refuse to drop its `employees` table
          await emptyAppTables(executeQuery)
          await startServerWithSchema({
            name: 'rl-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              roles: [{ name: 'customer-member' }],
              scopeTables: ['clients'],
            },
            tables: [
              { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
              {
                name: 'tickets',
                primaryKey: { type: 'text', field: 'id' },
                fields: [
                  { name: 'title', type: 'single-line-text' },
                  { name: 'client_id', type: 'single-line-text' },
                ],
                permissions: {
                  read: ['customer-member'],
                  fields: [{ field: 'client_id', read: ['admin'] }],
                },
                rowLevelPermissions: {
                  read: {
                    when: {
                      field: 'client_id',
                      operator: 'in',
                      value: '$currentUser.assignments.clients',
                    },
                  },
                },
              },
            ],
          } as never)

          const { user } = await createAuthenticatedUser({
            email: 'alice@example.com',
            password: 'SecurePass123!',
            name: 'Alice',
          })
          await executeQuery([
            "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
            "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme bug', 'c1'), ('t2', 'Globex bug', 'c2')",
            userAccessInsert('postgres', {
              userId: user.id,
              tableSlug: 'clients',
              recordIds: ['c1'],
              role: 'customer-member',
            }),
          ])

          const tickets = await request.get('/api/tables/tickets/records')
          expect(tickets.status()).toBe(200)
          const rows = (await tickets.json()).records
          expect(rows).toHaveLength(1)
          expect(rows[0].fields.title).toBe('Acme bug')
          expect(rows[0].fields).not.toHaveProperty('client_id')
        })
      }

      // ── Story: API-TABLES-PERMISSIONS-FIELD-REGRESSION-6 ──
      {
        await test.step('API-TABLES-PERMISSIONS-FIELD-REGRESSION-6: a finance member sets the budget she reads, and a member drops a note in a box she cannot read', async () => {
          await startServerWithSchema(blindWriteProjectsApp, { freshDatabase: true })
          await executeQuery(HARBOUR_PROJECT)
          await createAuthenticatedAdmin({
            email: 'controller@budgets.example',
            password: 'Admin123!',
          })
          const { user: fatou } = await createAuthenticatedMember({
            email: 'fatou@budgets.example',
            password: 'Pass123!',
          })
          await createAuthenticatedMember({ email: 'nina@budgets.example', password: 'Pass123!' })
          await signIn({ email: 'controller@budgets.example', password: 'Admin123!' })
          await addProjectMemberToGroup(request, 'finance', fatou.id)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-024: a reader writes a field with no write rule, a write grant keeps an unreadable field writable', async () => {
          await signIn({ email: 'fatou@budgets.example', password: 'Pass123!' })
          const set = await request.patch('/api/tables/projects/records/100', {
            data: { fields: { budget: 1500 } },
          })
          expect(set.status()).toBe(200)
          expect((await set.json()).fields.budget).toBe(1500)
          await signIn({ email: 'nina@budgets.example', password: 'Pass123!' })
          const note = await request.patch('/api/tables/projects/records/100', {
            data: { fields: { feedback: 'The quay needs more lighting at night' } },
          })
          expect(note.status()).toBe(200)
          expect((await note.json()).fields).not.toHaveProperty('feedback')
          const stored = await executeQuery('SELECT budget, feedback FROM projects WHERE id = 100')
          expect(Number(stored.rows[0]?.budget)).toBe(1500)
          expect(stored.rows[0]?.feedback).toBe('The quay needs more lighting at night')
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-020: a PATCH of the budget Nina may not read is refused', async () => {
          const blind = await request.patch('/api/tables/projects/records/100', {
            data: { fields: { budget: 99_999 } },
          })
          expect(blind.status()).toBe(404)
          expect(await projectsWithBudget(executeQuery, 99_999)).toBe(0)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-021: a create carrying the budget is refused', async () => {
          const blind = await request.post('/api/tables/projects/records', {
            data: { fields: { name: 'Dock cranes', budget: 77_777 } },
          })
          expect(blind.status()).toBe(404)
          expect(await projectsWithBudget(executeQuery, 77_777)).toBe(0)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-022: a batch update of the budget is refused', async () => {
          const blind = await request.patch('/api/tables/projects/records/batch', {
            data: { records: [{ id: 100, fields: { budget: 55_555 } }] },
          })
          expect(blind.status()).toBe(404)
          expect(await projectsWithBudget(executeQuery, 55_555)).toBe(0)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-023: an upsert of the budget is refused', async () => {
          const blind = await request.post('/api/tables/projects/records/upsert', {
            data: {
              records: [{ fields: { name: 'Ferry ramp', budget: 22_222 } }],
              fieldsToMergeOn: ['name'],
            },
          })
          expect(blind.status()).toBe(404)
          expect(await projectsWithBudget(executeQuery, 22_222)).toBe(0)
        })
      }

      // ── Story: a visitor of an app with no auth block writes no field she may not read ──
      {
        await test.step('Setup: the village market on an app with no sign-in, two stalls pending, beside a public notice board', async () => {
          await startServerWithSchema(marketWithNoticesApp, { freshDatabase: true })
          await executeQuery(MARKET_STALLS)
          await executeQuery("INSERT INTO notices (id, title) VALUES (400, 'Market closes at one')")
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-025: a visitor create, batch or import of a field kept to signed-in readers is refused as a write rule refuses it', async () => {
          const reference = await request.post('/api/tables/stalls/records', {
            data: { fields: { trader: 'Miel Garnier', pitch: 'B1' } },
          })
          expect(reference.status()).toBe(404)
          const blind = await request.post('/api/tables/stalls/records', {
            data: { fields: { trader: 'Miel Garnier', checked: 'passed' } },
          })
          await expectAnsweredLikeTheWriteRule(blind, reference)
          const batchReference = await request.post('/api/tables/stalls/records/batch', {
            data: { records: [{ fields: { trader: 'Cidre Leroy', pitch: 'B2' } }] },
          })
          const batchBlind = await request.post('/api/tables/stalls/records/batch', {
            data: { records: [{ fields: { trader: 'Cidre Leroy', checked: 'batch-passed' } }] },
          })
          await expectAnsweredLikeTheWriteRule(batchBlind, batchReference)
          const importReference = await request.post('/api/tables/stalls/records/import', {
            data: { records: [{ fields: { trader: 'Olives Martin', pitch: 'B3' } }] },
          })
          const importBlind = await request.post('/api/tables/stalls/records/import', {
            data: { records: [{ fields: { trader: 'Olives Martin', checked: 'import-passed' } }] },
          })
          await expectAnsweredLikeTheWriteRule(importBlind, importReference)
          const note = await request.post('/api/tables/stalls/records', {
            data: { fields: { trader: 'Primeurs Roy', feedback: 'More shade by the fountain' } },
          })
          expect(note.status()).toBe(201)
          expect((await note.json()).fields).not.toHaveProperty('feedback')
          for (const checked of ['passed', 'batch-passed', 'import-passed']) {
            expect(await stallsChecked(executeQuery, checked), checked).toBe(0)
          }
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-026: a visitor update of that field is refused by PATCH, the edit form, the batch route and bulk-update', async () => {
          const reference = await request.patch('/api/tables/stalls/records/101', {
            data: { fields: { pitch: 'C9' } },
          })
          expect(reference.status()).toBe(404)
          const blind = await request.patch('/api/tables/stalls/records/101', {
            data: { fields: { checked: 'passed' } },
          })
          await expectAnsweredLikeTheWriteRule(blind, reference)
          const formReference = await request.post('/api/tables/stalls/records/101/update', {
            form: { pitch: 'C9' },
            maxRedirects: 0,
          })
          const formBlind = await request.post('/api/tables/stalls/records/101/update', {
            form: { checked: 'form-passed' },
            maxRedirects: 0,
          })
          await expectAnsweredLikeTheWriteRule(formBlind, formReference)
          const batchReference = await request.patch('/api/tables/stalls/records/batch', {
            data: { records: [{ id: 102, fields: { pitch: 'C9' } }] },
          })
          const batchBlind = await request.patch('/api/tables/stalls/records/batch', {
            data: { records: [{ id: 102, fields: { checked: 'batch-passed' } }] },
          })
          await expectAnsweredLikeTheWriteRule(batchBlind, batchReference)
          const bulkReference = await request.post('/api/tables/stalls/records/bulk-update', {
            form: { _ids: JSON.stringify(['101', '102']), _data: JSON.stringify({ pitch: 'C9' }) },
          })
          const bulkBlind = await request.post('/api/tables/stalls/records/bulk-update', {
            form: {
              _ids: JSON.stringify(['101', '102']),
              _data: JSON.stringify({ checked: 'bulk-passed' }),
            },
          })
          expect(bulkReference.status()).toBe(404)
          await expectAnsweredLikeTheWriteRule(bulkBlind, bulkReference)
          expect(await stallsChecked(executeQuery, 'pending')).toBe(2)
          const patched = await request.patch('/api/tables/stalls/records/101', {
            data: { fields: { feedback: 'Open the gate at seven' } },
          })
          expect(patched.status()).toBe(200)
          expect((await patched.json()).fields).not.toHaveProperty('feedback')
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-027: a visitor upsert of that field is refused, merging or creating', async () => {
          const reference = await upsertStall(request, {
            trader: 'Fromagerie Duval',
            email: 'duval@market.example',
            pitch: 'C9',
          })
          expect(reference.status()).toBe(404)
          const merged = await upsertStall(request, {
            trader: 'Fromagerie Duval',
            email: 'duval@market.example',
            checked: 'passed',
          })
          await expectAnsweredLikeTheWriteRule(merged, reference)
          const created = await upsertStall(request, {
            trader: 'Miel Garnier',
            email: 'garnier@market.example',
            checked: 'new-passed',
          })
          await expectAnsweredLikeTheWriteRule(created, reference)
          expect(await stallsChecked(executeQuery, 'passed')).toBe(0)
          expect(await stallsChecked(executeQuery, 'new-passed')).toBe(0)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-031: on an app with no auth block, a visitor writing a field the table does not declare is answered exactly as for a field she may not use where the table holds one, and told the field it does not declare where she may use every field', async () => {
          const hidden = await request.post('/api/tables/stalls/records', {
            data: { fields: { trader: 'Miel Garnier', checked: 'passed' } },
          })
          const undeclared = await request.post('/api/tables/stalls/records', {
            data: { fields: { trader: 'Miel Garnier', rating: '5' } },
          })
          await expectAnsweredAlike(undeclared, hidden)
          const patchHidden = await request.patch('/api/tables/stalls/records/101', {
            data: { fields: { checked: 'passed' } },
          })
          const patchUndeclared = await request.patch('/api/tables/stalls/records/101', {
            data: { fields: { rating: '5' } },
          })
          await expectAnsweredAlike(patchUndeclared, patchHidden)
          const posted = await request.post('/api/tables/notices/records', {
            data: { fields: { titel: 'Lost dog by the fountain' } },
          })
          await expectNamesUndeclaredField(posted, 'titel')
          const notices = await executeQuery('SELECT title FROM notices ORDER BY id')
          expect(notices.rows).toEqual([{ title: 'Market closes at one' }])
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-034: a visitor of an app with no auth block is refused a column the engine keeps as every caller is, and no stall moves to the trash or is added', async () => {
          const before = (await executeQuery('SELECT id, deleted_at FROM stalls ORDER BY id')).rows
          const trashed = await request.patch('/api/tables/stalls/records/101', {
            data: { fields: { deleted_at: '2020-01-01T00:00:00.000Z' } },
          })
          await expectRefusedAsEngineColumn(trashed, 'deleted_at', "a visitor's PATCH")
          const authored = await request.post('/api/tables/stalls/records', {
            data: { fields: { trader: 'Miel Garnier', created_by: 'someone-else' } },
          })
          await expectRefusedAsEngineColumn(authored, 'created_by', "a visitor's create")
          const after = (await executeQuery('SELECT id, deleted_at FROM stalls ORDER BY id')).rows
          expect(after).toEqual(before)
          expect(after.every((row) => (row['deleted_at'] ?? null) === null)).toBe(true)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-043: a field whose `write` is `authenticated` admits signed-in people, and nobody on an app with no auth block', async () => {
          await expectSignedInWriteAudience(
            { request, startServerWithSchema, executeQuery, createAuthenticatedMember },
            'postgres'
          )
        })
      }

      // ── Story: a write naming a field the table does not declare tells the caller nothing the table does not show her ──
      {
        let ninaId: string | undefined

        await test.step('Setup: the project register with a computed margin, a supplier list, a log of site visits and the market stalls anyone may register, Nina a member in no group', async () => {
          await startServerWithSchema(engineColumnsWithStallsApp, { freshDatabase: true })
          await executeQuery(HARBOUR_PROJECT)
          await executeQuery(MARKET_STALLS)
          await executeQuery(
            "INSERT INTO suppliers (id, name, city) VALUES (300, 'Quai Steel', 'Brest')"
          )
          const { user } = await createAuthenticatedMember({
            email: 'nina@budgets.example',
            password: 'Pass123!',
          })
          ninaId = user.id
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-028: a member creating a record with a field the table does not declare, on a table holding a field she may neither read nor write, is answered exactly as for that field, one record, a batch, an import or an upsert, as she is for a computed field she may not read, and nothing is created', async () => {
          const before = await projectCount(executeQuery)
          const hidden = await request.post('/api/tables/projects/records', {
            data: { fields: { name: 'Dock cranes', budget: 77_777 } },
          })
          const undeclared = await request.post('/api/tables/projects/records', {
            data: { fields: { name: 'Dock cranes', bonus: 77_777 } },
          })
          await expectAnsweredAlike(undeclared, hidden)
          const computed = await request.post('/api/tables/projects/records', {
            data: { fields: { name: 'Dock cranes', margin: 1 } },
          })
          await expectAnsweredAlike(computed, hidden)
          const batchHidden = await request.post('/api/tables/projects/records/batch', {
            data: { records: [{ fields: { name: 'Ferry ramp', budget: 66_666 } }] },
          })
          const batchUndeclared = await request.post('/api/tables/projects/records/batch', {
            data: { records: [{ fields: { name: 'Ferry ramp', bonus: 66_666 } }] },
          })
          await expectAnsweredAlike(batchUndeclared, batchHidden)
          const overwriteHidden = await request.post('/api/tables/projects/records/import', {
            data: {
              records: [{ fields: { name: 'Harbour renovation', budget: 55_555 } }],
              strategy: 'overwrite',
              mergeOn: 'name',
            },
          })
          const overwriteUndeclared = await request.post('/api/tables/projects/records/import', {
            data: {
              records: [{ fields: { name: 'Harbour renovation', bonus: 55_555 } }],
              strategy: 'overwrite',
              mergeOn: 'name',
            },
          })
          await expectAnsweredAlike(overwriteUndeclared, overwriteHidden)
          const upsertHidden = await request.post('/api/tables/projects/records/upsert', {
            data: {
              records: [{ fields: { name: 'Breakwater', budget: 1 } }],
              fieldsToMergeOn: ['name'],
            },
          })
          const upsertUndeclared = await request.post('/api/tables/projects/records/upsert', {
            data: {
              records: [{ fields: { name: 'Breakwater', bonus: 1 } }],
              fieldsToMergeOn: ['name'],
            },
          })
          await expectAnsweredAlike(upsertUndeclared, upsertHidden)
          expect(await projectCount(executeQuery)).toBe(before)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-029: a member updating a record with a field the table does not declare, on a table holding a field she may neither read nor write, is answered exactly as for that field, by PATCH, the edit form, the batch route and bulk-update, never as a server error, and the record is unchanged', async () => {
          const hidden = await request.patch('/api/tables/projects/records/100', {
            data: { fields: { budget: 99_999 } },
          })
          const undeclared = await request.patch('/api/tables/projects/records/100', {
            data: { fields: { bonus: 99_999 } },
          })
          await expectAnsweredAlike(undeclared, hidden)
          const formHidden = await request.post('/api/tables/projects/records/100/update', {
            form: { budget: '88888' },
            maxRedirects: 0,
          })
          const formUndeclared = await request.post('/api/tables/projects/records/100/update', {
            form: { bonus: '88888' },
            maxRedirects: 0,
          })
          await expectAnsweredAlike(formUndeclared, formHidden)
          const batchHidden = await request.patch('/api/tables/projects/records/batch', {
            data: { records: [{ id: 100, fields: { budget: 77_777 } }] },
          })
          const batchUndeclared = await request.patch('/api/tables/projects/records/batch', {
            data: { records: [{ id: 100, fields: { bonus: 77_777 } }] },
          })
          await expectAnsweredAlike(batchUndeclared, batchHidden)
          const bulkHidden = await request.post('/api/tables/projects/records/bulk-update', {
            form: { _ids: JSON.stringify(['100']), _data: JSON.stringify({ budget: 66_666 }) },
          })
          const bulkUndeclared = await request.post('/api/tables/projects/records/bulk-update', {
            form: { _ids: JSON.stringify(['100']), _data: JSON.stringify({ bonus: 66_666 }) },
          })
          await expectAnsweredAlike(bulkUndeclared, bulkHidden)
          expect(await projectsWithBudget(executeQuery, 1200)).toBe(1)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-035: a bulk update naming a column the engine keeps, which the table does not declare, is refused with a 400 naming it, and no record moves to the trash or changes', async () => {
          for (const [column, value] of ENGINE_KEPT_COLUMNS) {
            const bulk = await request.post('/api/tables/projects/records/bulk-update', {
              form: { _ids: JSON.stringify(['100']), _data: JSON.stringify({ [column]: value }) },
            })
            await expectRefusedAsEngineColumn(bulk, column, 'bulk-update')
          }
          const harbour = await executeQuery(
            'SELECT deleted_at, budget FROM projects WHERE id = 100'
          )
          expect(harbour.rows[0]?.['deleted_at'] ?? null).toBeNull()
          expect(Number(harbour.rows[0]?.['budget'])).toBe(1200)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-032: a create naming a column the engine keeps, which the table does not declare, is refused with a 400 naming it, one record, a batch, or an import that creates, skips or overwrites, before any field permission, and nothing is written', async () => {
          const before = await storedProjects(executeQuery)
          for (const [column, value] of ENGINE_KEPT_COLUMNS) {
            const chunk = [
              { fields: { name: 'Dock cranes' } },
              { fields: { name: 'Harbour renovation', [column]: value } },
            ]
            const roads = {
              'a create': await request.post('/api/tables/projects/records', {
                data: { fields: { name: 'Dock cranes', [column]: value } },
              }),
              'a batch create': await request.post('/api/tables/projects/records/batch', {
                data: { records: chunk },
              }),
              'an import that creates': await request.post('/api/tables/projects/records/import', {
                data: { records: chunk, strategy: 'create' },
              }),
              'an import that skips': await request.post('/api/tables/projects/records/import', {
                data: { records: chunk, strategy: 'skip', mergeOn: 'name' },
              }),
              'an import that overwrites': await request.post(
                '/api/tables/projects/records/import',
                { data: { records: chunk, strategy: 'overwrite', mergeOn: 'name' } }
              ),
            }
            for (const [road, answer] of Object.entries(roads)) {
              await expectRefusedAsEngineColumn(answer, column, road)
            }
          }
          const withHidden = await request.post('/api/tables/projects/records', {
            data: {
              fields: { name: 'Dock cranes', budget: 5, created_at: '2020-01-01T00:00:00.000Z' },
            },
          })
          const withUndeclared = await request.post('/api/tables/projects/records', {
            data: {
              fields: { name: 'Dock cranes', bonus: 5, created_at: '2020-01-01T00:00:00.000Z' },
            },
          })
          await expectRefusedAsEngineColumn(withHidden, 'created_at', 'a create with the budget')
          await expectRefusedAsEngineColumn(withUndeclared, 'created_at', 'a create with a bonus')
          expect(await storedProjects(executeQuery)).toEqual(before)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-033: an update naming a column the engine keeps, which the table does not declare, is refused with a 400 naming it, by PATCH, the edit form, the batch route and both branches of an upsert, before any field permission, and no record moves to or from the trash', async () => {
          await executeQuery(MORE_PROJECTS)
          const before = await storedProjects(executeQuery)
          for (const [column, value] of ENGINE_KEPT_COLUMNS) {
            const roads = {
              'a PATCH': await request.patch('/api/tables/projects/records/101', {
                data: { fields: { [column]: value } },
              }),
              'the edit form': await request.post('/api/tables/projects/records/101/update', {
                form: { [column]: String(value) },
                maxRedirects: 0,
              }),
              'a batch update': await request.patch('/api/tables/projects/records/batch', {
                data: {
                  records: [
                    { id: 100, fields: { name: 'Harbour renovation, phase 2' } },
                    { id: 101, fields: { [column]: value } },
                  ],
                },
              }),
              'an upsert that merges': await request.post('/api/tables/projects/records/upsert', {
                data: {
                  records: [{ fields: { name: 'Breakwater repair', [column]: value } }],
                  fieldsToMergeOn: ['name'],
                },
              }),
              'an upsert that creates': await request.post('/api/tables/projects/records/upsert', {
                data: {
                  records: [{ fields: { name: 'Dock cranes', [column]: value } }],
                  fieldsToMergeOn: ['name'],
                },
              }),
            }
            for (const [road, answer] of Object.entries(roads)) {
              await expectRefusedAsEngineColumn(answer, column, road)
            }
          }
          const restored = await request.patch('/api/tables/projects/records/102', {
            data: { fields: { deleted_at: null } },
          })
          await expectRefusedAsEngineColumn(
            restored,
            'deleted_at',
            'a PATCH clearing the trash date'
          )
          const withHidden = await request.patch('/api/tables/projects/records/101', {
            data: { fields: { budget: 5, deleted_at: '2020-01-01T00:00:00.000Z' } },
          })
          const withUndeclared = await request.patch('/api/tables/projects/records/101', {
            data: { fields: { bonus: 5, deleted_at: '2020-01-01T00:00:00.000Z' } },
          })
          await expectRefusedAsEngineColumn(withHidden, 'deleted_at', 'a PATCH with the budget')
          await expectRefusedAsEngineColumn(withUndeclared, 'deleted_at', 'a PATCH with a bonus')
          const shouted = await request.patch('/api/tables/projects/records/batch', {
            data: {
              records: [
                { id: 100, fields: { name: 'Harbour renovation, phase 2' } },
                { id: 101, fields: { DELETED_AT: '2020-01-01T00:00:00.000Z' } },
              ],
            },
          })
          await expectRefusedAsEngineColumn(shouted, 'DELETED_AT', 'a batch update in capitals')
          expect(await storedProjects(executeQuery)).toEqual(before)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-030: a caller who may read or write every field of a table is told which field of her write the table does not declare, with a 400 naming it, on every write road, and nothing is written', async () => {
          const roads = [
            await request.post('/api/tables/suppliers/records', {
              data: { fields: { name: 'Port Timber', citty: 'Lorient' } },
            }),
            await request.post('/api/tables/suppliers/records/batch', {
              data: { records: [{ fields: { name: 'Port Timber', citty: 'Lorient' } }] },
            }),
            await request.patch('/api/tables/suppliers/records/300', {
              data: { fields: { citty: 'Lorient' } },
            }),
            await request.post('/api/tables/suppliers/records/bulk-update', {
              form: { _ids: JSON.stringify(['300']), _data: JSON.stringify({ citty: 'Lorient' }) },
            }),
          ]
          for (const answer of roads) await expectNamesUndeclaredField(answer, 'citty')
          const suppliers = await executeQuery('SELECT name, city FROM suppliers ORDER BY id')
          expect(suppliers.rows).toEqual([{ name: 'Quai Steel', city: 'Brest' }])
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-034: the refusal of a column the engine keeps depends on the name alone, answered the same to a member and an admin, while a field the table declares under such a name keeps its own rule', async () => {
          const visit = await request.post('/api/tables/site_visits/records', {
            data: { fields: { place: 'North quay', created_by: 'someone-else' } },
          })
          expect(visit.status()).toBe(201)
          const author = await executeQuery(
            "SELECT created_by FROM site_visits WHERE place = 'North quay'"
          )
          expect(author.rows[0]?.['created_by']).toBe(ninaId)
          const memberAnswer = await request.patch('/api/tables/projects/records/101', {
            data: { fields: { deleted_at: '2020-01-01T00:00:00.000Z' } },
          })
          const memberText = await memberAnswer.text()
          expect(memberAnswer.status()).toBe(400)
          expect(memberText).toContain("Cannot write to readonly field 'deleted_at'")

          await createAuthenticatedAdmin({ email: 'admin@budgets.example' })
          const before = await storedProjects(executeQuery)
          const adminAnswer = await request.patch('/api/tables/projects/records/101', {
            data: { fields: { deleted_at: '2020-01-01T00:00:00.000Z' } },
          })
          expect(adminAnswer.status()).toBe(400)
          expect(await adminAnswer.text()).toBe(memberText)
          const roads = {
            'a PATCH clearing the trash date': [
              'deleted_at',
              await request.patch('/api/tables/projects/records/102', {
                data: { fields: { deleted_at: null } },
              }),
            ],
            'a create dating the project': [
              'created_at',
              await request.post('/api/tables/projects/records', {
                data: { fields: { name: 'Dock cranes', created_at: '2020-01-01T00:00:00.000Z' } },
              }),
            ],
            'a batch create naming its author': [
              'created_by',
              await request.post('/api/tables/projects/records/batch', {
                data: {
                  records: [{ fields: { name: 'Dock cranes', created_by: 'someone-else' } }],
                },
              }),
            ],
            'a batch update naming who trashed it': [
              'deleted_by',
              await request.patch('/api/tables/projects/records/batch', {
                data: { records: [{ id: 101, fields: { deleted_by: 'someone-else' } }] },
              }),
            ],
          } as const
          for (const [road, [column, answer]] of Object.entries(roads)) {
            await expectRefusedAsEngineColumn(answer, column, `an admin's ${road}`)
          }
          expect(await storedProjects(executeQuery)).toEqual(before)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-036: a visitor who is not signed in, on an app with an auth block, creating a record that names an authorship column the table does not declare is refused with a 400 naming it, as every other caller is, and nothing is created', async () => {
          await signOut()
          const registered = await request.post('/api/tables/stalls/records', {
            data: { fields: { trader: 'Primeurs Roy' } },
          })
          expect(registered.status()).toBe(201)
          const before = (await executeQuery('SELECT id, trader FROM stalls ORDER BY id')).rows
          for (const column of ['created_by', 'updated_by'] as const) {
            const authored = await request.post('/api/tables/stalls/records', {
              data: { fields: { trader: 'Miel Garnier', [column]: 'someone-else' } },
            })
            await expectRefusedAsEngineColumn(authored, column, "a signed-out visitor's create")
          }
          expect((await executeQuery('SELECT id, trader FROM stalls ORDER BY id')).rows).toEqual(
            before
          )
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-037: an engine-kept name declared as a field the writer may neither read nor write is answered as on a table that declares none, and an admin keeps the field’s own rule', async () => {
          await startServerWithSchema(hiddenAuthorFieldApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'nina@budgets.example' })
          for (const table of ['site_visits', 'inspections'] as const) {
            const logged = await request.post(`/api/tables/${table}/records`, {
              data: { fields: { place: 'South quay' } },
            })
            expect(logged.status(), `${table}: ${await logged.text()}`).toBe(201)
          }
          const onHidden = await request.post('/api/tables/site_visits/records', {
            data: { fields: { place: 'North quay', created_by: 'someone-else' } },
          })
          const onUndeclared = await request.post('/api/tables/inspections/records', {
            data: { fields: { place: 'North quay', created_by: 'someone-else' } },
          })
          await expectRefusedAsEngineColumn(onUndeclared, 'created_by', 'an inspection she logs')
          expect(onHidden.status()).toBe(onUndeclared.status())
          expect(await onHidden.text()).toBe(await onUndeclared.text())
          const patchHidden = await request.patch('/api/tables/site_visits/records/1', {
            data: { fields: { created_by: 'someone-else' } },
          })
          const patchUndeclared = await request.patch('/api/tables/inspections/records/1', {
            data: { fields: { created_by: 'someone-else' } },
          })
          expect(patchHidden.status()).toBe(patchUndeclared.status())
          expect(await patchHidden.text()).toBe(await patchUndeclared.text())
          const { user: admin } = await createAuthenticatedAdmin({ email: 'admin@budgets.example' })
          const asAdmin = await request.post('/api/tables/site_visits/records', {
            data: { fields: { place: 'West jetty', created_by: 'someone-else' } },
          })
          expect(asAdmin.status(), await asAdmin.text()).toBe(201)
          const author = await executeQuery(
            "SELECT created_by FROM site_visits WHERE place = 'West jetty'"
          )
          expect(author.rows[0]?.['created_by']).toBe(admin.id)
        })

        await test.step('API-TABLES-PERMISSIONS-FIELD-038: a field the table declares under an engine column name follows its own read rule on every read, while an engine column the table does not declare stays readable', async () => {
          const asAdmin = await (await request.get('/api/tables/site_visits/records/1')).json()
          expect(asAdmin).toHaveProperty('createdBy', expect.any(String))
          await signIn({ email: 'nina@budgets.example', password: 'TestPassword123!' })
          const definition = await request.get('/api/tables/site_visits')
          expect(definition.status()).toBe(200)
          const fieldNames = ((await definition.json()).fields as readonly { name: string }[]).map(
            (field) => field.name
          )
          expect(fieldNames).toContain('place')
          expect(fieldNames).not.toContain('created_by')
          const listed = await request.get('/api/tables/site_visits/records')
          const single = await request.get('/api/tables/site_visits/records/1')
          expect(single.status()).toBe(200)
          const visits = [
            ...((await listed.json()).records as readonly Record<string, unknown>[]),
            (await single.json()) as Record<string, unknown>,
          ]
          for (const visit of visits) {
            expect(visit['fields']).not.toHaveProperty('created_by')
            expect(visit).not.toHaveProperty('createdBy')
          }
          expect(await single.json()).toHaveProperty('createdAt', expect.any(String))
        })
      }

      await test.step('API-TABLES-PERMISSIONS-FIELD-039: a view grouped by a field a reader may not read serves her its rows ungrouped, while a reader of the field still gets the groups', async () => {
        await signOut()
        await startServerWithSchema(salaryBandsApp, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'hr@harbour-payroll.example' })
        for (const employee of [
          { full_name: 'Alice Martin', salary: 4200 },
          { full_name: 'Bruno Petit', salary: 3100 },
        ]) {
          expect(
            (await request.post('/api/tables/employees/records', { data: employee })).status()
          ).toBe(201)
        }
        const asAdmin = await request.get('/api/tables/employees/views/by_salary/records')
        expect(((await asAdmin.json()) as { groups?: unknown[] }).groups?.length).toBe(2)
        await signOut()
        await createAuthenticatedMember({ email: 'staff@harbour-payroll.example' })
        const asMember = await request.get('/api/tables/employees/views/by_salary/records')
        expect(asMember.status()).toBe(200)
        const served = (await asMember.json()) as { records: unknown[] }
        expect(served.records).toHaveLength(2)
        expect(served).not.toHaveProperty('groups')
        expect(JSON.stringify(served)).not.toContain('4200')
      })

      await test.step('API-TABLES-PERMISSIONS-FIELD-040: sovrium validate names a view that filters or sorts on a field some of its readers may not read, and the config still loads', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            ...salaryBandsApp,
            tables: (salaryBandsApp.tables ?? []).map((table) => ({
              ...table,
              views: [
                {
                  id: 'high_earners',
                  name: 'High earners',
                  filters: { and: [{ field: 'salary', operator: 'greaterThan', value: 4000 }] },
                  sorts: [{ field: 'salary', direction: 'desc' }],
                },
              ],
            })),
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(0)
          expect(result.stderr).toContain(
            "View 'high_earners' of table 'employees' filters on 'salary', which"
          )
          expect(result.stderr).toContain(
            "View 'high_earners' of table 'employees' sorts by 'salary', which"
          )
          expect(result.stderr).toContain(
            'may not read: the rows it shows them, and their order, follow that field.'
          )
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      // ── Story: a date the engine stamps is never written by a record write, even where the table declares it ──
      await test.step('Setup: the harbour work orders, whose table declares the three engine dates and a second created-at field, Nina a member who may change but not delete them', async () => {
        await signOut()
        await startServerWithSchema(stampedWorkOrdersApp, { freshDatabase: true })
        await executeQuery(WORK_ORDERS)
        await createAuthenticatedMember({ email: 'nina@harbour.example' })
      })

      await test.step('API-TABLES-PERMISSIONS-FIELD-041: a create naming a created-at, updated-at or deleted-at field the table declares is refused with a 400 naming it, one record, a batch, an import or an upsert, and nothing is written', async () => {
        const before = await storedWorkOrders(executeQuery)
        for (const [field, value] of DECLARED_DATE_FIELDS) {
          const chunk = [
            { fields: { title: 'Check the buoys' } },
            { fields: { title: 'Dredge the slipway', [field]: value } },
          ]
          const roads = {
            'a create': await request.post('/api/tables/work_orders/records', {
              data: { fields: { title: 'Dredge the slipway', [field]: value } },
            }),
            'a batch create': await request.post('/api/tables/work_orders/records/batch', {
              data: { records: chunk },
            }),
            'an import that creates': await request.post('/api/tables/work_orders/records/import', {
              data: { records: chunk, strategy: 'create' },
            }),
            'an upsert that creates': await request.post('/api/tables/work_orders/records/upsert', {
              data: {
                records: [{ fields: { title: 'Dredge the slipway', [field]: value } }],
                fieldsToMergeOn: ['title'],
              },
            }),
          }
          for (const [road, answer] of Object.entries(roads)) {
            await expectRefusedAsEngineColumn(answer, field, `a member's ${road}`)
          }
        }
        expect(await storedWorkOrders(executeQuery)).toEqual(before)
      })

      await test.step('API-TABLES-PERMISSIONS-FIELD-042: an update naming the deleted-at or a created-at field the table declares is refused with a 400 naming it, by PATCH, the edit form, the batch route, bulk-update and an upsert that merges, so a member who may update but not delete a record can neither move it to the trash nor bring it back', async () => {
        const before = await storedWorkOrders(executeQuery)
        const value = '2020-01-01T00:00:00.000Z'
        const roads = {
          'a PATCH': await request.patch('/api/tables/work_orders/records/201', {
            data: { fields: { deleted_at: value } },
          }),
          'the edit form': await request.post('/api/tables/work_orders/records/201/update', {
            form: { deleted_at: value },
            maxRedirects: 0,
          }),
          'a batch update': await request.patch('/api/tables/work_orders/records/batch', {
            data: { records: [{ id: 201, fields: { deleted_at: value } }] },
          }),
          'bulk-update': await request.post('/api/tables/work_orders/records/bulk-update', {
            form: { _ids: JSON.stringify(['201']), _data: JSON.stringify({ deleted_at: value }) },
          }),
          'an upsert that merges': await request.post('/api/tables/work_orders/records/upsert', {
            data: {
              records: [{ fields: { title: 'Replace pump seal', deleted_at: value } }],
              fieldsToMergeOn: ['title'],
            },
          }),
        }
        for (const [road, answer] of Object.entries(roads)) {
          await expectRefusedAsEngineColumn(answer, 'deleted_at', `a member's ${road}`)
        }
        const restored = await request.patch('/api/tables/work_orders/records/202', {
          data: { fields: { deleted_at: null } },
        })
        await expectRefusedAsEngineColumn(restored, 'deleted_at', 'a PATCH clearing the trash date')
        const redated = await request.patch('/api/tables/work_orders/records/201', {
          data: { fields: { logged_on: value } },
        })
        await expectRefusedAsEngineColumn(redated, 'logged_on', 'a PATCH of a created-at field')
        expect(await storedWorkOrders(executeQuery)).toEqual(before)
        expect(await trashedWorkOrderIds(executeQuery)).toEqual([202])
      })
    }
  )
})

/**
 * A field the caller may not read is not theirs to write, unless a `write`
 * rule grants it.
 *
 * So Nina, a member in no group, who never sees a project's `budget` (read by admins and the
 * finance group), may not set it either. The reference in every spec below is `sign_off`, a field
 * she reads but whose `write` rule names admins only: a blind write must be answered exactly as
 * that write is, on each door, and must leave the stored budget untouched.
 */
const blindWriteProjectsApp: AppEncoded = {
  name: 'project-budgets',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    groups: [
      { name: 'finance', description: 'Approves and tracks spending' },
      { name: 'marketing', description: 'Runs campaigns' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'budget', type: 'number' },
        { id: 3, name: 'sign_off', type: 'single-line-text' },
        { id: 4, name: 'feedback', type: 'long-text' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        fields: [
          // Hidden from Nina, and no write rule: the blind write under test
          { field: 'budget', read: ['admin', 'group:finance'] },
          // The reference: she reads it, its write rule excludes her
          { field: 'sign_off', write: ['admin'] },
          // A suggestion box: members write it, only admins read it
          { field: 'feedback', read: ['admin'], write: ['member'] },
        ],
      },
    },
  ],
}

/** The harbour project, seeded at id 100 with a budget of 1200 and a pending sign-off. */
const HARBOUR_PROJECT = `
  INSERT INTO projects (id, name, budget, sign_off)
  VALUES (100, 'Harbour renovation', 1200, 'Pending')
`

/** How many stored projects carry the budget a blind write tried to set. */
const projectsWithBudget = async (
  executeQuery: (sql: string) => Promise<{ rows: Array<Record<string, unknown>> }>,
  budget: number
): Promise<number> => {
  const result = await executeQuery(`SELECT COUNT(*) AS n FROM projects WHERE budget = ${budget}`)
  return Number(result.rows[0]?.n)
}

/** The blind write is answered exactly as the reference write a `write` rule refuses. */
const expectAnsweredLikeTheWriteRule = async (
  blind: APIResponse,
  reference: APIResponse
): Promise<void> => {
  expect(blind.status()).toBe(reference.status())
  if (!reference.ok()) expect(await blind.json()).toEqual(await reference.json())
}

/** The admin adds `userId` to the named group (the caller signs back in as whoever it needs). */
const addProjectMemberToGroup = async (
  request: APIRequestContext,
  group: string,
  userId: string
): Promise<void> => {
  const teams = await request.get('/api/auth/organization/list-teams')
  const { teams: list } = (await teams.json()) as { teams: Array<{ id: string; name: string }> }
  const added = await request.post('/api/auth/organization/add-team-member', {
    data: { teamId: list.find((team) => team.name === group)?.id, userId },
  })
  expect(added.status()).toBe(200)
}

test.describe('US-TABLES-PERMISSIONS-004: a field the caller may not read is not theirs to write', () => {
  test(
    'API-TABLES-PERMISSIONS-FIELD-020: a member updating a field she may not read, which has no write rule, is refused as a write rule refuses her, by PATCH and by the edit form, and the stored value is unchanged',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the harbour project, and Nina, a member in no group
      await startServerWithSchema(blindWriteProjectsApp)
      await executeQuery(HARBOUR_PROJECT)
      await createAuthenticatedMember({ email: 'nina@budgets.example' })

      // AND (control): she does not read the budget, and she may rename the project
      const opened = await request.get('/api/tables/projects/records/100')
      expect(opened.status()).toBe(200)
      expect((await opened.json()).fields).not.toHaveProperty('budget')
      const renamed = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { name: 'Harbour renovation, phase 1' } },
      })
      expect(renamed.status()).toBe(200)

      // AND (reference): her PATCH of the sign-off, whose write rule excludes her
      const reference = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { sign_off: 'Approved' } },
      })
      expect(reference.status()).toBe(404)

      // WHEN: she PATCHes the budget she cannot read
      const blind = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { budget: 99_999 } },
      })

      // THEN: she is answered as the sign-off answered her, and no budget moved
      await expectAnsweredLikeTheWriteRule(blind, reference)
      expect(await projectsWithBudget(executeQuery, 99_999)).toBe(0)

      // WHEN: she posts the edit form with the sign-off, then with the budget
      const formReference = await request.post('/api/tables/projects/records/100/update', {
        form: { sign_off: 'Approved' },
        maxRedirects: 0,
      })
      const formBlind = await request.post('/api/tables/projects/records/100/update', {
        form: { budget: '88888' },
        maxRedirects: 0,
      })

      // THEN: the form answers the two alike, and the budget is still 1200
      await expectAnsweredLikeTheWriteRule(formBlind, formReference)
      expect(await projectsWithBudget(executeQuery, 88_888)).toBe(0)
      expect(await projectsWithBudget(executeQuery, 1200)).toBe(1)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-021: a member creating a record with a field she may not read, which has no write rule, is refused as a write rule refuses her, one record or a batch, and no record carries the value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the project register, and Nina, a member in no group
      await startServerWithSchema(blindWriteProjectsApp)
      await executeQuery(HARBOUR_PROJECT)
      await createAuthenticatedMember({ email: 'nina@budgets.example' })

      // AND (control): she may file a project with a name alone
      const filed = await request.post('/api/tables/projects/records', {
        data: { fields: { name: 'Quay lighting' } },
      })
      expect(filed.status()).toBe(201)

      // AND (reference): filing one with a sign-off, whose write rule excludes her
      const reference = await request.post('/api/tables/projects/records', {
        data: { fields: { name: 'Dock cranes', sign_off: 'Approved' } },
      })
      expect(reference.status()).toBe(404)

      // WHEN: she files one with a budget she cannot read
      const blind = await request.post('/api/tables/projects/records', {
        data: { fields: { name: 'Dock cranes', budget: 77_777 } },
      })

      // THEN: she is answered as the sign-off answered her, and no project carries that budget
      await expectAnsweredLikeTheWriteRule(blind, reference)
      expect(await projectsWithBudget(executeQuery, 77_777)).toBe(0)

      // WHEN: she files the same two through the batch route
      const batchReference = await request.post('/api/tables/projects/records/batch', {
        data: { records: [{ fields: { name: 'Ferry ramp', sign_off: 'Approved' } }] },
      })
      const batchBlind = await request.post('/api/tables/projects/records/batch', {
        data: { records: [{ fields: { name: 'Ferry ramp', budget: 66_666 } }] },
      })

      // THEN: the batch answers the two alike, and no project carries that budget
      expect(batchReference.status()).toBe(404)
      await expectAnsweredLikeTheWriteRule(batchBlind, batchReference)
      expect(await projectsWithBudget(executeQuery, 66_666)).toBe(0)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-022: a member updating many records with a field she may not read, which has no write rule, is refused as a write rule refuses her, by the batch route and by bulk-update, and the stored value is unchanged',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the harbour project, and Nina, a member in no group
      await startServerWithSchema(blindWriteProjectsApp)
      await executeQuery(HARBOUR_PROJECT)
      await createAuthenticatedMember({ email: 'nina@budgets.example' })

      // AND (control): she may rename it through the batch route
      const renamed = await request.patch('/api/tables/projects/records/batch', {
        data: { records: [{ id: 100, fields: { name: 'Harbour renovation, phase 1' } }] },
      })
      expect(renamed.status()).toBe(200)

      // WHEN: she batch-updates the sign-off (reference), then the budget
      const reference = await request.patch('/api/tables/projects/records/batch', {
        data: { records: [{ id: 100, fields: { sign_off: 'Approved' } }] },
      })
      const blind = await request.patch('/api/tables/projects/records/batch', {
        data: { records: [{ id: 100, fields: { budget: 55_555 } }] },
      })

      // THEN: the budget is answered as the sign-off is, and it did not move
      expect(reference.status()).toBe(404)
      await expectAnsweredLikeTheWriteRule(blind, reference)
      expect(await projectsWithBudget(executeQuery, 55_555)).toBe(0)

      // WHEN: she bulk-updates the same two from the grid's toolbar
      const bulkReference = await request.post('/api/tables/projects/records/bulk-update', {
        form: { _ids: JSON.stringify(['100']), _data: JSON.stringify({ sign_off: 'Approved' }) },
      })
      const bulkBlind = await request.post('/api/tables/projects/records/bulk-update', {
        form: { _ids: JSON.stringify(['100']), _data: JSON.stringify({ budget: 44_444 }) },
      })

      // THEN: bulk-update answers the two alike, and the budget is still 1200
      expect(bulkReference.status()).toBe(404)
      await expectAnsweredLikeTheWriteRule(bulkBlind, bulkReference)
      expect(await projectsWithBudget(executeQuery, 44_444)).toBe(0)
      expect(await projectsWithBudget(executeQuery, 1200)).toBe(1)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-023: a member upserting a field she may not read, which has no write rule, is refused as a write rule refuses her, whether the upsert merges onto a record or creates one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the harbour project, and Nina, a member in no group
      await startServerWithSchema(blindWriteProjectsApp)
      await executeQuery(HARBOUR_PROJECT)
      await createAuthenticatedMember({ email: 'nina@budgets.example' })

      // AND (control): she may upsert a project by its name alone
      const upserted = await request.post('/api/tables/projects/records/upsert', {
        data: { records: [{ fields: { name: 'Quay lighting' } }], fieldsToMergeOn: ['name'] },
      })
      expect(upserted.status()).toBe(200)

      // AND (reference): upserting the harbour project's sign-off, whose write rule excludes her
      const reference = await request.post('/api/tables/projects/records/upsert', {
        data: {
          records: [{ fields: { name: 'Harbour renovation', sign_off: 'Approved' } }],
          fieldsToMergeOn: ['name'],
        },
      })
      expect(reference.status()).toBe(404)

      // WHEN: she upserts the harbour project's budget (a merge onto the stored record)
      const merged = await request.post('/api/tables/projects/records/upsert', {
        data: {
          records: [{ fields: { name: 'Harbour renovation', budget: 33_333 } }],
          fieldsToMergeOn: ['name'],
        },
      })

      // THEN: she is answered as the sign-off answered her, and the budget is still 1200
      await expectAnsweredLikeTheWriteRule(merged, reference)
      expect(await projectsWithBudget(executeQuery, 33_333)).toBe(0)
      expect(await projectsWithBudget(executeQuery, 1200)).toBe(1)

      // WHEN: she upserts a project that does not exist yet, with a budget
      const created = await request.post('/api/tables/projects/records/upsert', {
        data: {
          records: [{ fields: { name: 'Ferry ramp', budget: 22_222 } }],
          fieldsToMergeOn: ['name'],
        },
      })

      // THEN: the create branch answers alike, and no project carries that budget
      await expectAnsweredLikeTheWriteRule(created, reference)
      expect(await projectsWithBudget(executeQuery, 22_222)).toBe(0)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-024: a field stays writable to a caller who reads it when it has no write rule, and to a caller its write rule names when she may not read it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: the harbour project; Fatou, a member of the finance group; Nina, a member in no group
      await startServerWithSchema(blindWriteProjectsApp)
      await executeQuery(HARBOUR_PROJECT)
      await createAuthenticatedAdmin({ email: 'controller@budgets.example', password: 'Admin123!' })
      const { user: fatou } = await createAuthenticatedMember({
        email: 'fatou@budgets.example',
        password: 'Pass123!',
      })
      await createAuthenticatedMember({ email: 'nina@budgets.example', password: 'Pass123!' })
      await signIn({ email: 'controller@budgets.example', password: 'Admin123!' })
      await addProjectMemberToGroup(request, 'finance', fatou.id)

      // WHEN: Fatou, who reads the budget through her group, sets it
      await signIn({ email: 'fatou@budgets.example', password: 'Pass123!' })
      const set = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { budget: 1500 } },
      })

      // THEN: it is written and handed back to her
      expect(set.status()).toBe(200)
      expect((await set.json()).fields.budget).toBe(1500)
      expect(await projectsWithBudget(executeQuery, 1500)).toBe(1)

      // AND: her permission map reports the budget as hers to write
      const map = await request.get('/api/tables/projects/permissions')
      expect((await map.json()).fields.budget).toEqual({ read: true, write: true })

      // WHEN: Nina, who may not read the feedback, drops a note in it (its write rule names members)
      await signIn({ email: 'nina@budgets.example', password: 'Pass123!' })
      const note = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { feedback: 'The quay needs more lighting at night' } },
      })

      // THEN: it is written, and she is not handed it back
      expect(note.status()).toBe(200)
      expect((await note.json()).fields).not.toHaveProperty('feedback')
      const stored = await executeQuery('SELECT feedback FROM projects WHERE id = 100')
      expect(stored.rows[0]?.feedback).toBe('The quay needs more lighting at night')
    }
  )
})

/**
 * The same rule for a visitor of an app with no `auth` block.
 *
 * Such an app has no signed-in readers, so a visitor holds a table's write
 * only where it says `all`, and a field kept to `authenticated` is one she may
 * not read. She may not write it either, on any records-API write road. In an app with `auth` the
 * same create from a visitor who is not signed in is refused.
 *
 * The reference in every spec below is `pitch`, a field she reads but whose
 * `write` rule names admins only, whom such an app cannot have. A hosted form
 * is not concerned: it writes the columns its author declared on it.
 */
const marketStallsApp = (withAuth: boolean): AppEncoded => ({
  name: 'village-market',
  ...(withAuth ? { auth: { strategies: [{ type: 'emailAndPassword' }] } } : {}),
  tables: [
    {
      id: 1,
      name: 'stalls',
      fields: [
        { id: 1, name: 'trader', type: 'single-line-text', required: true },
        { id: 2, name: 'email', type: 'single-line-text', unique: true },
        { id: 3, name: 'checked', type: 'single-line-text' },
        { id: 4, name: 'pitch', type: 'single-line-text' },
        { id: 5, name: 'feedback', type: 'long-text' },
      ],
      permissions: {
        read: 'all',
        create: 'all',
        update: 'all',
        fields: [
          // The organiser's hygiene check: kept to signed-in readers, no write rule
          { field: 'checked', read: 'authenticated' },
          // The reference: she reads it, its write rule names admins only
          { field: 'pitch', write: ['admin'] },
          // A suggestion box: anyone writes it, signed-in readers read it
          { field: 'feedback', read: 'authenticated', write: 'all' },
        ],
      },
    },
  ],
})

/** Two stalls, seeded at ids 101 and 102, neither checked yet. */
const MARKET_STALLS = `
  INSERT INTO stalls (id, trader, email, checked, pitch)
  VALUES (101, 'Fromagerie Duval', 'duval@market.example', 'pending', 'A1'),
         (102, 'Boulangerie Petit', 'petit@market.example', 'pending', 'A2')
`

/** One stall upserted by its email. */
const upsertStall = (
  request: APIRequestContext,
  fields: Readonly<Record<string, string>>
): Promise<APIResponse> =>
  request.post('/api/tables/stalls/records/upsert', {
    data: { records: [{ fields }], fieldsToMergeOn: ['email'] },
  })

/** How many stalls carry the hygiene value a write tried to set. */
const stallsChecked = async (
  executeQuery: (sql: string) => Promise<{ rows: Array<Record<string, unknown>> }>,
  checked: string
): Promise<number> => {
  const result = await executeQuery(`SELECT COUNT(*) AS n FROM stalls WHERE checked = '${checked}'`)
  return Number(result.rows[0]?.n)
}

test.describe('US-TABLES-PERMISSIONS-004: a visitor of an app with no auth block writes no field she may not read', () => {
  test(
    'API-TABLES-PERMISSIONS-FIELD-025: on an app with no auth block, a visitor creating a record with a field kept to signed-in readers, which has no write rule, is refused as a write rule refuses her, one record, a batch or an import, and no record carries the value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the village market's stall register, on an app with no sign-in
      await startServerWithSchema(marketStallsApp(false))
      await executeQuery(MARKET_STALLS)

      // AND (control): a visitor may register a stall with a trader and an email
      const registered = await request.post('/api/tables/stalls/records', {
        data: { fields: { trader: 'Primeurs Roy', email: 'roy@market.example' } },
      })
      expect(registered.status()).toBe(201)

      // AND (reference): registering one with a pitch, whose write rule names admins only
      const reference = await request.post('/api/tables/stalls/records', {
        data: { fields: { trader: 'Miel Garnier', email: 'garnier@market.example', pitch: 'B1' } },
      })
      expect(reference.status()).toBe(404)

      // WHEN: she registers one with the hygiene check she cannot read
      const blind = await request.post('/api/tables/stalls/records', {
        data: {
          fields: { trader: 'Miel Garnier', email: 'garnier@market.example', checked: 'passed' },
        },
      })

      // THEN: she is answered as the pitch answered her, and no stall is checked
      await expectAnsweredLikeTheWriteRule(blind, reference)
      expect(await stallsChecked(executeQuery, 'passed')).toBe(0)

      // WHEN: she registers the same two through the batch route
      const batchReference = await request.post('/api/tables/stalls/records/batch', {
        data: { records: [{ fields: { trader: 'Cidre Leroy', pitch: 'B2' } }] },
      })
      const batchBlind = await request.post('/api/tables/stalls/records/batch', {
        data: { records: [{ fields: { trader: 'Cidre Leroy', checked: 'batch-passed' } }] },
      })

      // THEN: the batch answers the two alike, and no stall carries that check
      expect(batchReference.status()).toBe(404)
      await expectAnsweredLikeTheWriteRule(batchBlind, batchReference)
      expect(await stallsChecked(executeQuery, 'batch-passed')).toBe(0)

      // WHEN: she imports the same two
      const importReference = await request.post('/api/tables/stalls/records/import', {
        data: { records: [{ fields: { trader: 'Olives Martin', pitch: 'B3' } }] },
      })
      const importBlind = await request.post('/api/tables/stalls/records/import', {
        data: { records: [{ fields: { trader: 'Olives Martin', checked: 'import-passed' } }] },
      })

      // THEN: the import answers the two alike, and no stall carries that check
      expect(importReference.status()).toBe(404)
      await expectAnsweredLikeTheWriteRule(importBlind, importReference)
      expect(await stallsChecked(executeQuery, 'import-passed')).toBe(0)

      // AND (control): a note in the suggestion box, which she may not read but
      // whose write rule says all, is written and not handed back to her
      const note = await request.post('/api/tables/stalls/records', {
        data: { fields: { trader: 'Primeurs Roy', feedback: 'More shade by the fountain' } },
      })
      expect(note.status()).toBe(201)
      expect((await note.json()).fields).not.toHaveProperty('feedback')
      const box = await executeQuery("SELECT feedback FROM stalls WHERE trader = 'Primeurs Roy'")
      expect(box.rows.map((row) => row['feedback'])).toContain('More shade by the fountain')

      // GIVEN (control): the same market on an app with sign-in, visited by
      // someone who is not signed in
      await startServerWithSchema(marketStallsApp(true), { freshDatabase: true })
      await executeQuery(MARKET_STALLS)

      // WHEN: she registers a stall with the hygiene check, then one with a note
      const signedOutBlind = await request.post('/api/tables/stalls/records', {
        data: { fields: { trader: 'Miel Garnier', checked: 'passed' } },
      })
      const signedOutNote = await request.post('/api/tables/stalls/records', {
        data: { fields: { trader: 'Cidre Leroy', feedback: 'Thank you for the stall' } },
      })

      // THEN: the check is refused there too and stored nowhere, and the note is written
      expect(signedOutBlind.status()).toBe(404)
      expect(await stallsChecked(executeQuery, 'passed')).toBe(0)
      expect(signedOutNote.status()).toBe(201)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-026: on an app with no auth block, a visitor updating a field kept to signed-in readers, which has no write rule, is refused as a write rule refuses her, by PATCH, the edit form, the batch route and bulk-update, and the stored value is unchanged',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the village market's stall register, its two stalls pending
      await startServerWithSchema(marketStallsApp(false))
      await executeQuery(MARKET_STALLS)

      // AND (control): a visitor may rename a stall
      const renamed = await request.patch('/api/tables/stalls/records/101', {
        data: { fields: { trader: 'Fromagerie Duval et Fils' } },
      })
      expect(renamed.status()).toBe(200)

      // WHEN: she PATCHes the pitch (reference), then the hygiene check
      const reference = await request.patch('/api/tables/stalls/records/101', {
        data: { fields: { pitch: 'C9' } },
      })
      const blind = await request.patch('/api/tables/stalls/records/101', {
        data: { fields: { checked: 'passed' } },
      })

      // THEN: the check is answered as the pitch is, and did not move
      expect(reference.status()).toBe(404)
      await expectAnsweredLikeTheWriteRule(blind, reference)
      expect(await stallsChecked(executeQuery, 'passed')).toBe(0)

      // WHEN: she posts the edit form with the pitch, then with the check
      const formReference = await request.post('/api/tables/stalls/records/101/update', {
        form: { pitch: 'C9' },
        maxRedirects: 0,
      })
      const formBlind = await request.post('/api/tables/stalls/records/101/update', {
        form: { checked: 'form-passed' },
        maxRedirects: 0,
      })

      // THEN: the form answers the two alike, and nothing moved
      await expectAnsweredLikeTheWriteRule(formBlind, formReference)
      expect(await stallsChecked(executeQuery, 'form-passed')).toBe(0)

      // WHEN: she batch-updates the pitch, then the check
      const batchReference = await request.patch('/api/tables/stalls/records/batch', {
        data: { records: [{ id: 102, fields: { pitch: 'C9' } }] },
      })
      const batchBlind = await request.patch('/api/tables/stalls/records/batch', {
        data: { records: [{ id: 102, fields: { checked: 'batch-passed' } }] },
      })

      // THEN: the batch answers the two alike, and nothing moved
      expect(batchReference.status()).toBe(404)
      await expectAnsweredLikeTheWriteRule(batchBlind, batchReference)
      expect(await stallsChecked(executeQuery, 'batch-passed')).toBe(0)

      // WHEN: she bulk-updates the pitch, then the check
      const bulkReference = await request.post('/api/tables/stalls/records/bulk-update', {
        form: { _ids: JSON.stringify(['101', '102']), _data: JSON.stringify({ pitch: 'C9' }) },
      })
      const bulkBlind = await request.post('/api/tables/stalls/records/bulk-update', {
        form: {
          _ids: JSON.stringify(['101', '102']),
          _data: JSON.stringify({ checked: 'bulk-passed' }),
        },
      })

      // THEN: bulk-update answers the two alike, and both stalls are still pending
      expect(bulkReference.status()).toBe(404)
      await expectAnsweredLikeTheWriteRule(bulkBlind, bulkReference)
      expect(await stallsChecked(executeQuery, 'bulk-passed')).toBe(0)
      expect(await stallsChecked(executeQuery, 'pending')).toBe(2)

      // AND (control): a note in the suggestion box, whose write rule says all,
      // is written by PATCH and by the batch route
      const patched = await request.patch('/api/tables/stalls/records/101', {
        data: { fields: { feedback: 'Open the gate at seven' } },
      })
      const batched = await request.patch('/api/tables/stalls/records/batch', {
        data: { records: [{ id: 102, fields: { feedback: 'A tap near row B' } }] },
      })
      expect(patched.status()).toBe(200)
      expect((await patched.json()).fields).not.toHaveProperty('feedback')
      expect(batched.status()).toBe(200)
      const notes = await executeQuery('SELECT feedback FROM stalls ORDER BY id')
      expect(notes.rows.map((row) => row['feedback'])).toEqual([
        'Open the gate at seven',
        'A tap near row B',
      ])
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-027: on an app with no auth block, a visitor upserting a field kept to signed-in readers, which has no write rule, is refused as a write rule refuses her, whether the upsert merges onto a record or creates one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the village market's stall register
      await startServerWithSchema(marketStallsApp(false))
      await executeQuery(MARKET_STALLS)

      // AND (control): a visitor may upsert a stall by its email
      const upserted = await request.post('/api/tables/stalls/records/upsert', {
        data: {
          records: [{ fields: { trader: 'Primeurs Roy', email: 'roy@market.example' } }],
          fieldsToMergeOn: ['email'],
        },
      })
      expect(upserted.status()).toBe(200)

      // AND (reference): upserting the Duval stall's pitch, whose write rule names admins only
      const reference = await request.post('/api/tables/stalls/records/upsert', {
        data: {
          records: [
            { fields: { trader: 'Fromagerie Duval', email: 'duval@market.example', pitch: 'C9' } },
          ],
          fieldsToMergeOn: ['email'],
        },
      })
      expect(reference.status()).toBe(404)

      // WHEN: she upserts the Duval stall's hygiene check (a merge onto the stored record)
      const merged = await request.post('/api/tables/stalls/records/upsert', {
        data: {
          records: [
            {
              fields: {
                trader: 'Fromagerie Duval',
                email: 'duval@market.example',
                checked: 'passed',
              },
            },
          ],
          fieldsToMergeOn: ['email'],
        },
      })

      // THEN: she is answered as the pitch answered her, and the stall is still pending
      await expectAnsweredLikeTheWriteRule(merged, reference)
      expect(await stallsChecked(executeQuery, 'passed')).toBe(0)
      expect(await stallsChecked(executeQuery, 'pending')).toBe(2)

      // WHEN: she upserts a stall that does not exist yet, with a check
      const created = await request.post('/api/tables/stalls/records/upsert', {
        data: {
          records: [
            {
              fields: {
                trader: 'Miel Garnier',
                email: 'garnier@market.example',
                checked: 'new-passed',
              },
            },
          ],
          fieldsToMergeOn: ['email'],
        },
      })

      // THEN: the create branch answers alike, and no stall carries that check
      await expectAnsweredLikeTheWriteRule(created, reference)
      expect(await stallsChecked(executeQuery, 'new-passed')).toBe(0)
    }
  )
})

/**
 * The market again (`-043`), with an award the organiser gives: everyone reads it,
 * and its `write` admits signed-in people. Nobody signs in to an app with no
 * `auth` block, so there it admits nobody, as `pitch`, whose `write` names admins.
 */
const awardedStallsApp = (withAuth: boolean): AppEncoded => {
  const market = marketStallsApp(withAuth)
  const [stalls] = market.tables!
  return {
    ...market,
    tables: [
      {
        ...stalls!,
        fields: [...stalls!.fields, { id: 6, name: 'award', type: 'single-line-text' }],
        permissions: {
          ...stalls!.permissions,
          fields: [
            ...stalls!.permissions!.fields!,
            { field: 'award', read: 'all', write: 'authenticated' },
          ],
        },
      },
    ],
  }
}

/**
 * Every way the records API writes `field` of a stall: a create (one record, a
 * batch, an import), an update of stall 101 or 102 (one record, the edit form, a
 * batch, bulk-update) and an upsert, merging and creating. Status codes by road.
 */
const writeStallFieldEveryWay = async (
  request: APIRequestContext,
  field: string
): Promise<Readonly<Record<string, number>>> => {
  const base = '/api/tables/stalls/records'
  const valued = { [field]: 'Best display' }
  const answers = {
    create: await request.post(base, {
      data: { fields: { trader: 'Miel Garnier', ...valued } },
    }),
    batchCreate: await request.post(`${base}/batch`, {
      data: { records: [{ fields: { trader: 'Cidre Leroy', ...valued } }] },
    }),
    import: await request.post(`${base}/import`, {
      data: { records: [{ fields: { trader: 'Olives Martin', ...valued } }] },
    }),
    update: await request.patch(`${base}/101`, { data: { fields: valued } }),
    editForm: await request.post(`${base}/101/update`, { form: valued, maxRedirects: 0 }),
    batchUpdate: await request.patch(`${base}/batch`, {
      data: { records: [{ id: 102, fields: valued }] },
    }),
    bulkUpdate: await request.post(`${base}/bulk-update`, {
      form: { _ids: JSON.stringify(['101', '102']), _data: JSON.stringify(valued) },
    }),
    upsertMerging: await upsertStall(request, {
      trader: 'Fromagerie Duval',
      email: 'duval@market.example',
      ...valued,
    }),
    upsertCreating: await upsertStall(request, {
      trader: 'Primeurs Roy',
      email: 'roy@market.example',
      ...valued,
    }),
  }
  return Object.fromEntries(
    Object.entries(answers).map(([road, answer]) => [road, answer.status()])
  )
}

/** What each stall holds in `field`, the empty ones left out. */
const stallValues = async (
  executeQuery: (sql: string) => Promise<{ rows: Array<Record<string, unknown>> }>,
  field: 'award' | 'feedback'
): Promise<readonly unknown[]> => {
  const { rows } = await executeQuery(`SELECT ${field} FROM stalls ORDER BY id`)
  return rows.map((row) => row[field] ?? null).filter((value) => value !== null)
}

/** -043: a field whose `write` is `authenticated` admits signed-in people, and nobody where no one signs in. */
const expectSignedInWriteAudience = async (
  {
    request,
    startServerWithSchema,
    executeQuery,
    createAuthenticatedMember,
  }: Pick<
    ServerFixtures,
    'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
  > & { readonly request: APIRequestContext },
  databaseEngine: 'sqlite' | 'postgres'
): Promise<void> => {
  // GIVEN: the village market's stall register, on an app with no sign-in
  await startServerWithSchema(awardedStallsApp(false), {
    databaseEngine,
    freshDatabase: true,
  })
  await executeQuery(MARKET_STALLS)

  // AND (reference): a visitor writing the pitch, whose `write` names
  // admins, is refused by every road
  const reference = await writeStallFieldEveryWay(request, 'pitch')
  expect(new Set(Object.values(reference))).toEqual(new Set([404]))

  // WHEN: she writes the award, whose `write` is `authenticated`
  const award = await writeStallFieldEveryWay(request, 'award')

  // THEN: every road answers as it did for the pitch, and no award is stored
  expect(award).toEqual(reference)
  expect(await stallValues(executeQuery, 'award')).toEqual([])
  expect(await stallsChecked(executeQuery, 'pending')).toBe(2)

  // AND (control): a note, whose `write` is `all`, is written by an
  // update and by a create
  const noted = await request.patch('/api/tables/stalls/records/101', {
    data: { fields: { feedback: 'Open the gate at seven' } },
  })
  const registered = await request.post('/api/tables/stalls/records', {
    data: { fields: { trader: 'Primeurs Roy', feedback: 'A tap near row B' } },
  })
  expect([noted.status(), registered.status()]).toEqual([200, 201])
  expect(await stallValues(executeQuery, 'feedback')).toHaveLength(2)

  // GIVEN: the same market on an app with sign-in
  await startServerWithSchema(awardedStallsApp(true), {
    databaseEngine,
    freshDatabase: true,
  })
  await executeQuery(MARKET_STALLS)

  // WHEN: someone not signed in registers a stall with an award
  const signedOut = await request.post('/api/tables/stalls/records', {
    data: { fields: { trader: 'Miel Garnier', award: 'Best display' } },
  })

  // THEN: she is refused there too, and nothing is stored
  expect(signedOut.status()).toBe(404)
  expect(await stallValues(executeQuery, 'award')).toEqual([])

  // WHEN: a signed-in member gives stall 101 the award
  await createAuthenticatedMember({ email: 'ines@market.example' })
  const signedIn = await request.patch('/api/tables/stalls/records/101', {
    data: { fields: { award: 'Best display' } },
  })

  // THEN: it is stored: `authenticated` admits her
  expect(signedIn.status()).toBe(200)
  expect(await stallValues(executeQuery, 'award')).toEqual(['Best display'])
}

test.describe('US-TABLES-PERMISSIONS-004: a field written by signed-in people is written by nobody on an app with no auth block', () => {
  eachDialect('a `write` of `authenticated`', (dialect) => {
    test(
      'API-TABLES-PERMISSIONS-FIELD-043: a field whose `write` is `authenticated` admits signed-in people only: on an app with no auth block, a create, an update and an upsert naming it are answered 404, as for a `write` naming roles, and nothing is stored',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: a market's stall register, an award only signed-in people write, with no sign-in
        // WHEN: a visitor writes the award by every road, then a member does on an app with sign-in
        // THEN: the visitor is refused and nothing is stored, the member's award is kept
        await expectSignedInWriteAudience(
          { request, startServerWithSchema, executeQuery, createAuthenticatedMember },
          dialect
        )
      }
    )
  })
})

/**
 * The project register with two more things a write can name: `margin`, a
 * figure computed from the budget and read only by those who read the budget,
 * and a `suppliers` table whose every field Nina reads and writes.
 *
 * A write naming a field the table does not declare must not tell Nina
 * anything the table definition does not: on a table holding a field she may
 * neither read nor write, `bonus` (no such field) is answered exactly as
 * `budget` (a field she may not use), byte for byte. On a table she knows
 * whole, and to an admin who reads every field, the name of the typo is useful
 * and costs nothing: it is refused with a `400` naming it, on every road.
 */
const namedFieldsProjectsApp: AppEncoded = {
  ...blindWriteProjectsApp,
  tables: [
    {
      ...blindWriteProjectsApp.tables![0]!,
      fields: [
        ...blindWriteProjectsApp.tables![0]!.fields,
        { id: 5, name: 'margin', type: 'formula', formula: 'budget * 0.1', resultType: 'decimal' },
      ],
      permissions: {
        ...blindWriteProjectsApp.tables![0]!.permissions,
        fields: [
          ...(blindWriteProjectsApp.tables![0]!.permissions?.fields ?? []),
          { field: 'margin', read: ['admin', 'group:finance'] },
        ],
      },
    },
    {
      id: 2,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'city', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
    },
  ],
}

/** Two answers a caller must not tell apart: same status, same body, byte for byte. */
const expectAnsweredAlike = async (undeclared: APIResponse, hidden: APIResponse): Promise<void> => {
  expect(hidden.status(), 'the reference is refused as a field she may not use').toBe(404)
  expect(undeclared.status()).toBe(hidden.status())
  expect(await undeclared.text()).toBe(await hidden.text())
}

/** A typo answered usefully: a 400 naming the field the table does not declare. */
const expectNamesUndeclaredField = async (response: APIResponse, field: string): Promise<void> => {
  expect(response.status()).toBe(400)
  const body = (await response.json()) as { readonly code?: string }
  expect(body.code).toBe('VALIDATION_ERROR')
  expect(JSON.stringify(body)).toContain(`Field '${field}' is not declared on this table`)
}

/** How many projects the register holds. */
const projectCount = async (
  executeQuery: (sql: string) => Promise<{ rows: Array<Record<string, unknown>> }>
): Promise<number> => {
  const result = await executeQuery('SELECT COUNT(*) AS n FROM projects')
  return Number(result.rows[0]?.n)
}

test.describe('US-TABLES-PERMISSIONS-004: a write naming a field the table does not declare tells the caller nothing the table does not show her', () => {
  test(
    'API-TABLES-PERMISSIONS-FIELD-028: a member creating a record with a field the table does not declare, on a table holding a field she may neither read nor write, is answered exactly as for that field, one record, a batch, an import or an upsert, as she is for a computed field she may not read, and nothing is created',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the project register, and Nina, a member in no group, who reads
      // neither the budget nor the margin
      await startServerWithSchema(namedFieldsProjectsApp)
      await executeQuery(HARBOUR_PROJECT)
      await createAuthenticatedMember({ email: 'nina@budgets.example' })

      // AND (control): she may file a project with a name alone
      const filed = await request.post('/api/tables/projects/records', {
        data: { fields: { name: 'Quay lighting' } },
      })
      expect(filed.status()).toBe(201)
      const before = await projectCount(executeQuery)

      // WHEN: she files one with the budget she may not use, then one with a
      // bonus the table does not declare
      const hidden = await request.post('/api/tables/projects/records', {
        data: { fields: { name: 'Dock cranes', budget: 77_777 } },
      })
      const undeclared = await request.post('/api/tables/projects/records', {
        data: { fields: { name: 'Dock cranes', bonus: 77_777 } },
      })

      // THEN: the two answers are the same, byte for byte
      await expectAnsweredAlike(undeclared, hidden)

      // AND: a margin, computed and kept from her, is answered as the budget
      // too, never as a field that cannot be written
      const computed = await request.post('/api/tables/projects/records', {
        data: { fields: { name: 'Dock cranes', margin: 1 } },
      })
      await expectAnsweredAlike(computed, hidden)

      // WHEN/THEN: the batch route answers the two alike
      const batchHidden = await request.post('/api/tables/projects/records/batch', {
        data: { records: [{ fields: { name: 'Ferry ramp', budget: 66_666 } }] },
      })
      const batchUndeclared = await request.post('/api/tables/projects/records/batch', {
        data: { records: [{ fields: { name: 'Ferry ramp', bonus: 66_666 } }] },
      })
      await expectAnsweredAlike(batchUndeclared, batchHidden)

      // WHEN/THEN: an import answers the two alike
      const importHidden = await request.post('/api/tables/projects/records/import', {
        data: { records: [{ fields: { name: 'Slipway', budget: 55_555 } }] },
      })
      const importUndeclared = await request.post('/api/tables/projects/records/import', {
        data: { records: [{ fields: { name: 'Slipway', bonus: 55_555 } }] },
      })
      await expectAnsweredAlike(importUndeclared, importHidden)

      // WHEN/THEN: an import that overwrites the harbour project, matched on
      // its name, answers the two alike
      const overwriteHidden = await request.post('/api/tables/projects/records/import', {
        data: {
          records: [{ fields: { name: 'Harbour renovation', budget: 55_555 } }],
          strategy: 'overwrite',
          mergeOn: 'name',
        },
      })
      const overwriteUndeclared = await request.post('/api/tables/projects/records/import', {
        data: {
          records: [{ fields: { name: 'Harbour renovation', bonus: 55_555 } }],
          strategy: 'overwrite',
          mergeOn: 'name',
        },
      })
      await expectAnsweredAlike(overwriteUndeclared, overwriteHidden)

      // WHEN/THEN: an upsert answers the two alike, merging onto the harbour
      // project or creating a new one
      for (const name of ['Harbour renovation', 'Breakwater']) {
        const upsertHidden = await request.post('/api/tables/projects/records/upsert', {
          data: { records: [{ fields: { name, budget: 44_444 } }], fieldsToMergeOn: ['name'] },
        })
        const upsertUndeclared = await request.post('/api/tables/projects/records/upsert', {
          data: { records: [{ fields: { name, bonus: 44_444 } }], fieldsToMergeOn: ['name'] },
        })
        await expectAnsweredAlike(upsertUndeclared, upsertHidden)
      }

      // AND: nothing was created, and the harbour project's budget is still 1200
      expect(await projectCount(executeQuery)).toBe(before)
      expect(await projectsWithBudget(executeQuery, 1200)).toBe(1)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-029: a member updating a record with a field the table does not declare, on a table holding a field she may neither read nor write, is answered exactly as for that field, by PATCH, the edit form, the batch route and bulk-update, on both database engines, never as a server error, and the record is unchanged',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      for (const engine of ['postgres', 'sqlite'] as const) {
        // GIVEN: the harbour project, and Nina, a member in no group
        await startServerWithSchema(namedFieldsProjectsApp, {
          databaseEngine: engine,
          freshDatabase: true,
        })
        await executeQuery(HARBOUR_PROJECT)
        await createAuthenticatedMember({ email: 'nina@budgets.example' })

        // AND (control): she may rename it
        const renamed = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { name: 'Harbour renovation, phase 1' } },
        })
        expect(renamed.status()).toBe(200)

        // WHEN: she PATCHes the budget she may not use, then a bonus the table
        // does not declare
        const hidden = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { budget: 99_999 } },
        })
        const undeclared = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { bonus: 99_999 } },
        })

        // THEN: the two answers are the same, byte for byte, and neither is a server error
        await expectAnsweredAlike(undeclared, hidden)

        // AND: a PATCH of the margin, computed and kept from her, is answered alike
        const computed = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { margin: 1 } },
        })
        await expectAnsweredAlike(computed, hidden)

        // WHEN/THEN: the edit form answers the two alike
        const formHidden = await request.post('/api/tables/projects/records/100/update', {
          form: { budget: '88888' },
          maxRedirects: 0,
        })
        const formUndeclared = await request.post('/api/tables/projects/records/100/update', {
          form: { bonus: '88888' },
          maxRedirects: 0,
        })
        await expectAnsweredAlike(formUndeclared, formHidden)

        // WHEN/THEN: the batch route answers the two alike
        const batchHidden = await request.patch('/api/tables/projects/records/batch', {
          data: { records: [{ id: 100, fields: { budget: 77_777 } }] },
        })
        const batchUndeclared = await request.patch('/api/tables/projects/records/batch', {
          data: { records: [{ id: 100, fields: { bonus: 77_777 } }] },
        })
        await expectAnsweredAlike(batchUndeclared, batchHidden)

        // WHEN/THEN: bulk-update answers the two alike
        const bulkHidden = await request.post('/api/tables/projects/records/bulk-update', {
          form: { _ids: JSON.stringify(['100']), _data: JSON.stringify({ budget: 66_666 }) },
        })
        const bulkUndeclared = await request.post('/api/tables/projects/records/bulk-update', {
          form: { _ids: JSON.stringify(['100']), _data: JSON.stringify({ bonus: 66_666 }) },
        })
        await expectAnsweredAlike(bulkUndeclared, bulkHidden)

        // AND: the record still holds its new name and its budget of 1200
        const stored = await executeQuery('SELECT name, budget FROM projects WHERE id = 100')
        expect(stored.rows[0]?.['name']).toBe('Harbour renovation, phase 1')
        expect(Number(stored.rows[0]?.['budget'])).toBe(1200)
      }
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-030: a caller who may read or write every field of a table is told which field of her write the table does not declare, with a 400 naming it, on every write road and both database engines, and nothing is written',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      for (const engine of ['postgres', 'sqlite'] as const) {
        // GIVEN: the project register, with a supplier on file; Nina, a member who
        // reads and writes every field of the suppliers table
        await startServerWithSchema(namedFieldsProjectsApp, {
          databaseEngine: engine,
          freshDatabase: true,
        })
        await executeQuery(HARBOUR_PROJECT)
        await executeQuery(
          "INSERT INTO suppliers (id, name, city) VALUES (300, 'Quai Steel', 'Brest')"
        )
        await createAuthenticatedMember({ email: 'nina@budgets.example' })

        // WHEN: she mistypes the city as `citty` on each road of the suppliers table
        const roads = [
          await request.post('/api/tables/suppliers/records', {
            data: { fields: { name: 'Port Timber', citty: 'Lorient' } },
          }),
          await request.post('/api/tables/suppliers/records/batch', {
            data: { records: [{ fields: { name: 'Port Timber', citty: 'Lorient' } }] },
          }),
          await request.post('/api/tables/suppliers/records/import', {
            data: { records: [{ fields: { name: 'Port Timber', citty: 'Lorient' } }] },
          }),
          await request.post('/api/tables/suppliers/records/upsert', {
            data: {
              records: [{ fields: { name: 'Quai Steel', citty: 'Lorient' } }],
              fieldsToMergeOn: ['name'],
            },
          }),
          await request.patch('/api/tables/suppliers/records/300', {
            data: { fields: { citty: 'Lorient' } },
          }),
          await request.post('/api/tables/suppliers/records/300/update', {
            form: { citty: 'Lorient' },
            maxRedirects: 0,
          }),
          await request.patch('/api/tables/suppliers/records/batch', {
            data: { records: [{ id: 300, fields: { citty: 'Lorient' } }] },
          }),
          await request.post('/api/tables/suppliers/records/bulk-update', {
            form: { _ids: JSON.stringify(['300']), _data: JSON.stringify({ citty: 'Lorient' }) },
          }),
        ]

        // THEN: every road refuses it with a 400 naming `citty`, never a 404 nor a server error
        for (const answer of roads) await expectNamesUndeclaredField(answer, 'citty')

        // AND: no supplier was added, and Quai Steel is still in Brest
        const suppliers = await executeQuery('SELECT name, city FROM suppliers ORDER BY id')
        expect(suppliers.rows).toEqual([{ name: 'Quai Steel', city: 'Brest' }])

        // GIVEN: an admin, who reads every field of the project register
        await createAuthenticatedAdmin({ email: 'admin@budgets.example' })

        // WHEN: she files and updates a project with a bonus the table does not declare
        const created = await request.post('/api/tables/projects/records', {
          data: { fields: { name: 'Dock cranes', bonus: 5 } },
        })
        const patched = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { bonus: 5 } },
        })

        // THEN: both are refused with a 400 naming `bonus`
        await expectNamesUndeclaredField(created, 'bonus')
        await expectNamesUndeclaredField(patched, 'bonus')

        // AND (control): she may still write the budget she reads
        const budgeted = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { budget: 1500 } },
        })
        expect(budgeted.status()).toBe(200)
      }
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-031: on an app with no auth block, a visitor writing a field the table does not declare is answered exactly as for a field she may not use where the table holds one, and told the field it does not declare where she may use every field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the village market, its stalls holding a hygiene check kept to
      // signed-in readers, and a notice board whose every field is public
      await startServerWithSchema(marketWithNoticesApp)
      await executeQuery(MARKET_STALLS)
      await executeQuery("INSERT INTO notices (id, title) VALUES (400, 'Market closes at one')")

      // WHEN: a visitor registers a stall with the hygiene check, then with a
      // rating the table does not declare
      const hidden = await request.post('/api/tables/stalls/records', {
        data: { fields: { trader: 'Miel Garnier', checked: 'passed' } },
      })
      const undeclared = await request.post('/api/tables/stalls/records', {
        data: { fields: { trader: 'Miel Garnier', rating: '5' } },
      })

      // THEN: the two answers are the same, byte for byte
      await expectAnsweredAlike(undeclared, hidden)

      // WHEN/THEN: a PATCH of a stall answers the two alike
      const patchHidden = await request.patch('/api/tables/stalls/records/101', {
        data: { fields: { checked: 'passed' } },
      })
      const patchUndeclared = await request.patch('/api/tables/stalls/records/101', {
        data: { fields: { rating: '5' } },
      })
      await expectAnsweredAlike(patchUndeclared, patchHidden)

      // WHEN: she posts a notice, then edits one, with a `titel` the board does not declare
      const posted = await request.post('/api/tables/notices/records', {
        data: { fields: { titel: 'Lost dog by the fountain' } },
      })
      const edited = await request.patch('/api/tables/notices/records/400', {
        data: { fields: { titel: 'Market closes at noon' } },
      })

      // THEN: both are refused with a 400 naming `titel`
      await expectNamesUndeclaredField(posted, 'titel')
      await expectNamesUndeclaredField(edited, 'titel')

      // AND: no stall carries the check, and the notice is unchanged
      expect(await stallsChecked(executeQuery, 'passed')).toBe(0)
      const notices = await executeQuery('SELECT title FROM notices ORDER BY id')
      expect(notices.rows).toEqual([{ title: 'Market closes at one' }])
    }
  )
})

/**
 * The columns the engine keeps on its own, each with a value a client might send.
 *
 * `id`, `created_at`, `updated_at` and `deleted_at` are on every table;
 * `created_by`, `updated_by` and `deleted_by` where the table records
 * authorship. Whether a row is live, when it was made and by whom are the
 * engine's to record: a row moves to the trash and back through the delete
 * and restore verbs, and authorship is stamped. So a write naming one of these
 * names, on a table declaring no field of that name, is refused with the
 * readonly `400` naming it, on every road and for every caller, before any
 * field permission is judged. The answer depends on the name alone.
 */
const ENGINE_KEPT_COLUMNS = [
  ['id', 999],
  ['created_at', '2020-01-01T00:00:00.000Z'],
  ['updated_at', '2020-01-01T00:00:00.000Z'],
  ['deleted_at', '2020-01-01T00:00:00.000Z'],
  ['created_by', 'someone-else'],
  ['updated_by', 'someone-else'],
  ['deleted_by', 'someone-else'],
] as const

/** A write refused for naming a column the engine keeps: a 400 naming it. */
const expectRefusedAsEngineColumn = async (
  response: APIResponse,
  column: string,
  road: string
): Promise<void> => {
  const text = await response.text()
  expect(response.status(), `${road} naming ${column}: ${text}`).toBe(400)
  expect((JSON.parse(text) as { readonly code?: string }).code, `${road} naming ${column}`).toBe(
    'VALIDATION_ERROR'
  )
  expect(text, `${road} naming ${column}`).toContain(`Cannot write to readonly field '${column}'`)
}

/** Every stored project, live or in the trash, with the columns the engine keeps. */
const storedProjects = async (
  executeQuery: (sql: string) => Promise<{ rows: Array<Record<string, unknown>> }>
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  (
    await executeQuery(
      'SELECT id, name, budget, created_at, updated_at, deleted_at FROM projects ORDER BY id'
    )
  ).rows

/** Beside the harbour project, a breakwater repair (101) and an old pier already in the trash (102). */
const MORE_PROJECTS = `
  INSERT INTO projects (id, name, budget, sign_off, deleted_at)
  VALUES (101, 'Breakwater repair', 900, 'Pending', NULL),
         (102, 'Old pier', 300, 'Pending', CURRENT_TIMESTAMP)
`

/**
 * The project register beside a log of site visits, whose table declares a
 * created-by field named `created_by`: that field keeps its own rule, the
 * engine stamping the author whatever a create sends.
 */
const engineColumnsProjectsApp: AppEncoded = {
  ...namedFieldsProjectsApp,
  tables: [
    ...(namedFieldsProjectsApp.tables ?? []),
    {
      id: 3,
      name: 'site_visits',
      fields: [
        { id: 1, name: 'place', type: 'single-line-text', required: true },
        { id: 2, name: 'created_by', type: 'created-by' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
    },
  ],
}

/** The same register beside the village market's stalls, which anyone may register: the regression's boot. */
const engineColumnsWithStallsApp: AppEncoded = {
  ...engineColumnsProjectsApp,
  tables: [
    ...(engineColumnsProjectsApp.tables ?? []),
    ...(marketStallsApp(true).tables ?? []).map((table) => ({ ...table, id: 4 })),
  ],
}

test.describe('US-TABLES-PERMISSIONS-004: a write never sets a column the engine keeps', () => {
  test(
    'API-TABLES-PERMISSIONS-FIELD-032: a create naming a column the engine keeps, which the table does not declare, is refused with a 400 naming it, one record, a batch, or an import that creates, skips or overwrites, on both database engines, before any field permission, and nothing is written',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      for (const engine of ['postgres', 'sqlite'] as const) {
        // GIVEN: the project register, and Nina, a member in no group, who may
        // create and update projects but not delete them
        await startServerWithSchema(engineColumnsProjectsApp, {
          databaseEngine: engine,
          freshDatabase: true,
        })
        await executeQuery(HARBOUR_PROJECT)
        await createAuthenticatedMember({ email: 'nina@budgets.example' })

        // AND (control): she may file a project by one record, a batch or an import
        const filed = await request.post('/api/tables/projects/records', {
          data: { fields: { name: 'Quay lighting' } },
        })
        expect(filed.status()).toBe(201)
        const batched = await request.post('/api/tables/projects/records/batch', {
          data: { records: [{ fields: { name: 'Ferry ramp' } }] },
        })
        expect(batched.status()).toBe(201)
        const imported = await request.post('/api/tables/projects/records/import', {
          data: { records: [{ fields: { name: 'Slipway' } }] },
        })
        expect(imported.status()).toBe(200)
        const before = await storedProjects(executeQuery)

        for (const [column, value] of ENGINE_KEPT_COLUMNS) {
          // WHEN: she files a project naming the column, on each create road,
          // a clean row first in every batch and import chunk
          const chunk = [
            { fields: { name: 'Dock cranes' } },
            { fields: { name: 'Harbour renovation', [column]: value } },
          ]
          const roads = {
            'a create': await request.post('/api/tables/projects/records', {
              data: { fields: { name: 'Dock cranes', [column]: value } },
            }),
            'a batch create': await request.post('/api/tables/projects/records/batch', {
              data: { records: chunk },
            }),
            'an import that creates': await request.post('/api/tables/projects/records/import', {
              data: { records: chunk, strategy: 'create' },
            }),
            'an import that skips': await request.post('/api/tables/projects/records/import', {
              data: {
                records: [
                  { fields: { name: 'Dock cranes' } },
                  { fields: { name: 'Pontoon', [column]: value } },
                ],
                strategy: 'skip',
                mergeOn: 'name',
              },
            }),
            'an import that overwrites': await request.post('/api/tables/projects/records/import', {
              data: { records: chunk, strategy: 'overwrite', mergeOn: 'name' },
            }),
          }

          // THEN: every road refuses it with the readonly 400 naming the column
          for (const [road, answer] of Object.entries(roads)) {
            await expectRefusedAsEngineColumn(answer, column, road)
          }
        }

        // WHEN: a create also names the budget she may not use, or a bonus the
        // table does not declare
        const withHidden = await request.post('/api/tables/projects/records', {
          data: {
            fields: { name: 'Dock cranes', budget: 5, created_at: '2020-01-01T00:00:00.000Z' },
          },
        })
        const withUndeclared = await request.post('/api/tables/projects/records', {
          data: {
            fields: { name: 'Dock cranes', bonus: 5, created_at: '2020-01-01T00:00:00.000Z' },
          },
        })

        // THEN: the column the engine keeps is judged first, whatever else the payload names
        await expectRefusedAsEngineColumn(withHidden, 'created_at', 'a create with the budget')
        await expectRefusedAsEngineColumn(withUndeclared, 'created_at', 'a create with a bonus')

        // AND: no project was added, none moved to the trash, none was dated or overwritten
        expect(await storedProjects(executeQuery)).toEqual(before)
      }
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-033: an update naming a column the engine keeps, which the table does not declare, is refused with a 400 naming it, by PATCH, the edit form, the batch route and both branches of an upsert, on both database engines, before any field permission, and no record moves to or from the trash',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      for (const engine of ['postgres', 'sqlite'] as const) {
        // GIVEN: the harbour project, a breakwater repair, an old pier in the
        // trash, and Nina, a member who may update projects but not delete them
        await startServerWithSchema(engineColumnsProjectsApp, {
          databaseEngine: engine,
          freshDatabase: true,
        })
        await executeQuery(HARBOUR_PROJECT)
        await executeQuery(MORE_PROJECTS)
        await createAuthenticatedMember({ email: 'nina@budgets.example' })

        // AND (control): she may rename the harbour project, and may not delete it
        const renamed = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { name: 'Harbour renovation, phase 1' } },
        })
        expect(renamed.status()).toBe(200)
        const deleted = await request.delete('/api/tables/projects/records/100')
        expect(deleted.status()).toBe(404)
        const before = await storedProjects(executeQuery)

        for (const [column, value] of ENGINE_KEPT_COLUMNS) {
          // WHEN: she updates a project naming the column, on each update road,
          // a clean rename first in the batch
          const roads = {
            'a PATCH': await request.patch('/api/tables/projects/records/101', {
              data: { fields: { [column]: value } },
            }),
            'the edit form': await request.post('/api/tables/projects/records/101/update', {
              form: { [column]: String(value) },
              maxRedirects: 0,
            }),
            'a batch update': await request.patch('/api/tables/projects/records/batch', {
              data: {
                records: [
                  { id: 100, fields: { name: 'Harbour renovation, phase 2' } },
                  { id: 101, fields: { [column]: value } },
                ],
              },
            }),
            'an upsert that merges': await request.post('/api/tables/projects/records/upsert', {
              data: {
                records: [{ fields: { name: 'Breakwater repair', [column]: value } }],
                fieldsToMergeOn: ['name'],
              },
            }),
            'an upsert that creates': await request.post('/api/tables/projects/records/upsert', {
              data: {
                records: [{ fields: { name: 'Dock cranes', [column]: value } }],
                fieldsToMergeOn: ['name'],
              },
            }),
          }

          // THEN: every road refuses it with the readonly 400 naming the column
          for (const [road, answer] of Object.entries(roads)) {
            await expectRefusedAsEngineColumn(answer, column, road)
          }
        }

        // WHEN: she clears the old pier's trash date, the restore she is not granted
        const restored = await request.patch('/api/tables/projects/records/102', {
          data: { fields: { deleted_at: null } },
        })

        // THEN: it is refused as any write naming the column
        await expectRefusedAsEngineColumn(restored, 'deleted_at', 'a PATCH clearing the trash date')

        // WHEN: an update also names the budget she may not use, or a bonus the
        // table does not declare
        const withHidden = await request.patch('/api/tables/projects/records/101', {
          data: { fields: { budget: 5, deleted_at: '2020-01-01T00:00:00.000Z' } },
        })
        const withUndeclared = await request.patch('/api/tables/projects/records/101', {
          data: { fields: { bonus: 5, deleted_at: '2020-01-01T00:00:00.000Z' } },
        })

        // THEN: the column the engine keeps is judged first, whatever else the payload names
        await expectRefusedAsEngineColumn(withHidden, 'deleted_at', 'a PATCH with the budget')
        await expectRefusedAsEngineColumn(withUndeclared, 'deleted_at', 'a PATCH with a bonus')

        // WHEN: a batch update renames the harbour project and names the trash
        // date of the breakwater repair in capitals
        const shouted = await request.patch('/api/tables/projects/records/batch', {
          data: {
            records: [
              { id: 100, fields: { name: 'Harbour renovation, phase 2' } },
              { id: 101, fields: { DELETED_AT: '2020-01-01T00:00:00.000Z' } },
            ],
          },
        })

        // THEN: the name is the engine's column in any letter case, refused as sent,
        // and neither record of the batch is written
        await expectRefusedAsEngineColumn(shouted, 'DELETED_AT', 'a batch update in capitals')

        // AND: her list still holds the two live projects, and nothing was written
        const listed = await request.get('/api/tables/projects/records')
        const ids = ((await listed.json()) as { records: Array<{ id: unknown }> }).records.map(
          (record) => String(record.id)
        )
        expect(ids.toSorted()).toEqual(['100', '101'])
        expect(await storedProjects(executeQuery)).toEqual(before)
      }
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-034: the refusal of a column the engine keeps depends on the name alone, answered the same to a member, an admin and a visitor of an app with no auth block, while a field the table declares under such a name keeps its own rule',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: the project register, and Nina, a member in no group
      await startServerWithSchema(engineColumnsProjectsApp)
      await executeQuery(HARBOUR_PROJECT)
      await executeQuery(MORE_PROJECTS)
      const { user: nina } = await createAuthenticatedMember({ email: 'nina@budgets.example' })

      // AND (control): a site visit she logs naming `created_by`, a field the
      // table declares, is filed, the engine stamping her as its author
      const visit = await request.post('/api/tables/site_visits/records', {
        data: { fields: { place: 'North quay', created_by: 'someone-else' } },
      })
      expect(visit.status()).toBe(201)
      const author = await executeQuery(
        "SELECT created_by FROM site_visits WHERE place = 'North quay'"
      )
      expect(author.rows[0]?.['created_by']).toBe(nina.id)

      // WHEN: she moves the breakwater repair to the trash by PATCH
      const memberAnswer = await request.patch('/api/tables/projects/records/101', {
        data: { fields: { deleted_at: '2020-01-01T00:00:00.000Z' } },
      })
      const memberText = await memberAnswer.text()

      // THEN: she is refused with the readonly 400 naming the column
      expect(memberAnswer.status()).toBe(400)
      expect(memberText).toContain("Cannot write to readonly field 'deleted_at'")

      // GIVEN: an admin, who reads and writes every field of the register
      await createAuthenticatedAdmin({ email: 'admin@budgets.example' })
      const before = await storedProjects(executeQuery)

      // WHEN: she sends the same PATCH
      const adminAnswer = await request.patch('/api/tables/projects/records/101', {
        data: { fields: { deleted_at: '2020-01-01T00:00:00.000Z' } },
      })

      // THEN: she is answered exactly as Nina was, status and body
      expect(adminAnswer.status()).toBe(400)
      expect(await adminAnswer.text()).toBe(memberText)

      // AND: she may neither restore the old pier by PATCH, nor date, author or
      // number a project she files, on one record or a batch
      const roads = {
        'a PATCH clearing the trash date': [
          'deleted_at',
          await request.patch('/api/tables/projects/records/102', {
            data: { fields: { deleted_at: null } },
          }),
        ],
        'a create dating the project': [
          'created_at',
          await request.post('/api/tables/projects/records', {
            data: { fields: { name: 'Dock cranes', created_at: '2020-01-01T00:00:00.000Z' } },
          }),
        ],
        'a batch create naming its author': [
          'created_by',
          await request.post('/api/tables/projects/records/batch', {
            data: { records: [{ fields: { name: 'Dock cranes', created_by: 'someone-else' } }] },
          }),
        ],
        'a batch update naming who trashed it': [
          'deleted_by',
          await request.patch('/api/tables/projects/records/batch', {
            data: { records: [{ id: 101, fields: { deleted_by: 'someone-else' } }] },
          }),
        ],
      } as const
      for (const [road, [column, answer]] of Object.entries(roads)) {
        await expectRefusedAsEngineColumn(answer, column, `an admin's ${road}`)
      }

      // AND (control): she may still change the budget she reads
      const budgeted = await request.patch('/api/tables/projects/records/101', {
        data: { fields: { budget: 950 } },
      })
      expect(budgeted.status()).toBe(200)
      expect(
        (await storedProjects(executeQuery)).map(({ id, name, created_at, deleted_at }) => ({
          id,
          name,
          created_at,
          deleted_at,
        }))
      ).toEqual(
        before.map(({ id, name, created_at, deleted_at }) => ({ id, name, created_at, deleted_at }))
      )

      // GIVEN: the village market, on an app with no auth block
      await startServerWithSchema(marketStallsApp(false), { freshDatabase: true })
      await executeQuery(MARKET_STALLS)

      // WHEN: a visitor moves a stall to the trash by PATCH, and registers one
      // naming its author
      const visitorPatch = await request.patch('/api/tables/stalls/records/101', {
        data: { fields: { deleted_at: '2020-01-01T00:00:00.000Z' } },
      })
      const visitorCreate = await request.post('/api/tables/stalls/records', {
        data: { fields: { trader: 'Miel Garnier', created_by: 'someone-else' } },
      })

      // THEN: she is answered as Nina and the admin were, and refused the create alike
      expect(visitorPatch.status()).toBe(400)
      expect(await visitorPatch.text()).toBe(memberText)
      await expectRefusedAsEngineColumn(visitorCreate, 'created_by', "a visitor's create")

      // AND: both stalls are live, and no stall was added
      const stalls = await executeQuery('SELECT id, deleted_at FROM stalls ORDER BY id')
      expect(stalls.rows.map((row) => [Number(row['id']), row['deleted_at'] ?? null])).toEqual([
        [101, null],
        [102, null],
      ])
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-035: a bulk update naming a column the engine keeps, which the table does not declare, is refused with a 400 naming it, on both database engines, before any field permission, and no record moves to the trash or changes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      for (const engine of ['postgres', 'sqlite'] as const) {
        // GIVEN: the harbour project and the breakwater repair, and Nina, a
        // member who may update projects but not delete them
        await startServerWithSchema(engineColumnsProjectsApp, {
          databaseEngine: engine,
          freshDatabase: true,
        })
        await executeQuery(HARBOUR_PROJECT)
        await executeQuery(MORE_PROJECTS)
        await createAuthenticatedMember({ email: 'nina@budgets.example' })
        const before = await storedProjects(executeQuery)

        // WHEN: she bulk-updates both live projects naming each column the engine keeps
        for (const [column, value] of ENGINE_KEPT_COLUMNS) {
          const bulk = await request.post('/api/tables/projects/records/bulk-update', {
            form: {
              _ids: JSON.stringify(['100', '101']),
              _data: JSON.stringify({ [column]: value }),
            },
          })

          // THEN: it is refused with the readonly 400 naming the column
          await expectRefusedAsEngineColumn(bulk, column, 'bulk-update')
        }

        // WHEN: the bulk update also names the budget she may not use, or a bonus
        // the table does not declare
        const withHidden = await request.post('/api/tables/projects/records/bulk-update', {
          form: {
            _ids: JSON.stringify(['100']),
            _data: JSON.stringify({ budget: 5, deleted_at: '2020-01-01T00:00:00.000Z' }),
          },
        })
        const withUndeclared = await request.post('/api/tables/projects/records/bulk-update', {
          form: {
            _ids: JSON.stringify(['100']),
            _data: JSON.stringify({ bonus: 5, deleted_at: '2020-01-01T00:00:00.000Z' }),
          },
        })

        // THEN: the column the engine keeps is judged first
        await expectRefusedAsEngineColumn(withHidden, 'deleted_at', 'bulk-update with the budget')
        await expectRefusedAsEngineColumn(withUndeclared, 'deleted_at', 'bulk-update with a bonus')

        // AND: no project moved to the trash or changed
        expect(await storedProjects(executeQuery)).toEqual(before)
      }
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-036: a visitor who is not signed in, on an app with an auth block, creating a record that names an authorship column the table does not declare is refused with a 400 naming it, as every other caller is, and nothing is created',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the village market on an app with sign-in, whose stalls anyone
      // may register, and a visitor who is not signed in
      await startServerWithSchema(marketStallsApp(true))
      await executeQuery(MARKET_STALLS)

      // AND (control): she may register a stall by its trader alone
      const registered = await request.post('/api/tables/stalls/records', {
        data: { fields: { trader: 'Primeurs Roy' } },
      })
      expect(registered.status()).toBe(201)
      const before = (await executeQuery('SELECT id, trader FROM stalls ORDER BY id')).rows

      for (const column of ['created_by', 'updated_by'] as const) {
        // WHEN: she registers one naming its author
        const authored = await request.post('/api/tables/stalls/records', {
          data: { fields: { trader: 'Miel Garnier', [column]: 'someone-else' } },
        })

        // THEN: she is refused with the readonly 400 naming the column, never
        // a create that quietly leaves the name out
        await expectRefusedAsEngineColumn(authored, column, "a signed-out visitor's create")
      }

      // AND: no stall was added
      expect((await executeQuery('SELECT id, trader FROM stalls ORDER BY id')).rows).toEqual(before)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-037: a writer who may neither read nor write a field the table declares under the name of a column the engine keeps is answered, for that name, exactly as on a table that declares no such field, so the answer never tells her the field is there',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: the harbour's site visits, whose table declares a created-by
      // field named `created_by` that only an admin reads or writes, beside its
      // inspections, whose table declares none; Nina, a member, may log both
      await startServerWithSchema(hiddenAuthorFieldApp)
      await createAuthenticatedMember({ email: 'nina@budgets.example' })

      // AND (control): she may log a site visit and an inspection by their place
      for (const table of ['site_visits', 'inspections'] as const) {
        const logged = await request.post(`/api/tables/${table}/records`, {
          data: { fields: { place: 'South quay' } },
        })
        expect(logged.status(), `${table}: ${await logged.text()}`).toBe(201)
      }

      // WHEN: she logs one of each naming its author
      const onHidden = await request.post('/api/tables/site_visits/records', {
        data: { fields: { place: 'North quay', created_by: 'someone-else' } },
      })
      const onUndeclared = await request.post('/api/tables/inspections/records', {
        data: { fields: { place: 'North quay', created_by: 'someone-else' } },
      })

      // THEN: both are refused with the readonly 400 naming the column, status
      // and body alike, so the site visits' field is not told apart from no field
      await expectRefusedAsEngineColumn(onUndeclared, 'created_by', 'an inspection she logs')
      expect(onHidden.status()).toBe(onUndeclared.status())
      expect(await onHidden.text()).toBe(await onUndeclared.text())

      // AND: the same holds for a change naming it
      const patchHidden = await request.patch('/api/tables/site_visits/records/1', {
        data: { fields: { created_by: 'someone-else' } },
      })
      const patchUndeclared = await request.patch('/api/tables/inspections/records/1', {
        data: { fields: { created_by: 'someone-else' } },
      })
      await expectRefusedAsEngineColumn(patchUndeclared, 'created_by', 'an inspection she changes')
      expect(patchHidden.status()).toBe(patchUndeclared.status())
      expect(await patchHidden.text()).toBe(await patchUndeclared.text())

      // AND: nothing was logged
      for (const table of ['site_visits', 'inspections'] as const) {
        const logged = await executeQuery(`SELECT place FROM ${table} ORDER BY id`)
        expect(logged.rows.map((row) => row['place'])).toEqual(['South quay'])
      }

      // GIVEN (control): an admin, who reads and writes the site visits' field
      const { user: admin } = await createAuthenticatedAdmin({ email: 'admin@budgets.example' })

      // WHEN: she logs a site visit naming its author
      const asAdmin = await request.post('/api/tables/site_visits/records', {
        data: { fields: { place: 'West jetty', created_by: 'someone-else' } },
      })

      // THEN: the declared field keeps its own rule: the visit is filed and
      // the engine stamps her as its author
      expect(asAdmin.status(), await asAdmin.text()).toBe(201)
      const author = await executeQuery(
        "SELECT created_by FROM site_visits WHERE place = 'West jetty'"
      )
      expect(author.rows[0]?.['created_by']).toBe(admin.id)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-038: a field the table declares under the name of a column the engine keeps follows its own read rule on every read, the table definition, the record and its author included, while an engine column the table does not declare stays readable',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the harbour's site visits, whose table declares a created-by
      // field named `created_by` that only an admin reads; Nina, a member,
      // logs a site visit and an inspection
      await startServerWithSchema(hiddenAuthorFieldApp)
      await createAuthenticatedMember({ email: 'nina@budgets.example' })
      for (const table of ['site_visits', 'inspections'] as const) {
        const logged = await request.post(`/api/tables/${table}/records`, {
          data: { fields: { place: 'South quay' } },
        })
        expect(logged.status(), `${table}: ${await logged.text()}`).toBe(201)
      }

      // WHEN: she reads the site visits' definition, their list and the visit she logged
      const definition = await request.get('/api/tables/site_visits')
      const listed = await request.get('/api/tables/site_visits/records')
      const single = await request.get('/api/tables/site_visits/records/1')

      // THEN: the declared field is in none of them: not among the table's
      // fields, not among the record's fields, and no author at the record's root
      expect(definition.status()).toBe(200)
      const fieldNames = ((await definition.json()).fields as readonly { name: string }[]).map(
        (field) => field.name
      )
      expect(fieldNames).toContain('place')
      expect(fieldNames).not.toContain('created_by')
      expect(listed.status()).toBe(200)
      expect(single.status()).toBe(200)
      const [listedVisit] = (await listed.json()).records as readonly Record<string, unknown>[]
      for (const visit of [listedVisit, await single.json()] as Record<string, unknown>[]) {
        expect(visit['fields']).toMatchObject({ place: 'South quay' })
        expect(visit['fields']).not.toHaveProperty('created_by')
        expect(visit).not.toHaveProperty('createdBy')
      }

      // AND (control): an engine column the table does not declare stays
      // readable to her at the record's root
      expect(await single.json()).toHaveProperty('createdAt', expect.any(String))

      // AND (control): an admin reads the declared field's value and the author
      await createAuthenticatedAdmin({ email: 'admin@budgets.example' })
      const asAdmin = await (await request.get('/api/tables/site_visits/records/1')).json()
      expect(asAdmin).toHaveProperty('createdBy', expect.any(String))
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-039: a view grouped by a field a reader may not read serves her its rows ungrouped, with no group named after a value of that field, while a reader of the field still gets the groups',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: an employee directory whose salary only admins read, with a
      // view grouping the employees by salary band
      await startServerWithSchema(salaryBandsApp)
      await createAuthenticatedAdmin({ email: 'hr@harbour-payroll.example' })
      for (const employee of [
        { full_name: 'Alice Martin', salary: 4200 },
        { full_name: 'Bruno Petit', salary: 3100 },
      ]) {
        const created = await request.post('/api/tables/employees/records', { data: employee })
        expect(created.status()).toBe(201)
      }
      const asAdmin = await request.get('/api/tables/employees/views/by_salary/records')
      await signOut()

      // WHEN: a member opens the view
      await createAuthenticatedMember({ email: 'staff@harbour-payroll.example' })
      const asMember = await request.get('/api/tables/employees/views/by_salary/records')

      // THEN: she gets both rows, ungrouped, and no salary anywhere in the answer
      expect(asMember.status()).toBe(200)
      const served = (await asMember.json()) as {
        readonly records: readonly { readonly fields: Record<string, unknown> }[]
        readonly groups?: unknown
      }
      expect(served.records.map((record) => record.fields.full_name).toSorted()).toEqual([
        'Alice Martin',
        'Bruno Petit',
      ])
      expect(served).not.toHaveProperty('groups')
      expect(JSON.stringify(served)).not.toContain('4200')
      expect(JSON.stringify(served)).not.toContain('3100')

      // AND (control): the admin, who reads the salary, gets the groups
      expect(asAdmin.status()).toBe(200)
      const grouped = (await asAdmin.json()) as { readonly groups?: readonly unknown[] }
      expect(grouped.groups?.length).toBe(2)
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-040: sovrium validate names a view that filters or sorts on a field some of its readers may not read, and the config still loads',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the employee directory with a view of the high earners, filtered
      // and sorted on the salary only admins read
      const configPath = await createTempConfigFile(
        JSON.stringify({
          ...salaryBandsApp,
          tables: (salaryBandsApp.tables ?? []).map((table) => ({
            ...table,
            views: [
              {
                id: 'high_earners',
                name: 'High earners',
                filters: { and: [{ field: 'salary', operator: 'greaterThan', value: 4000 }] },
                sorts: [{ field: 'salary', direction: 'desc' }],
              },
            ],
          })),
        }),
        'json'
      )

      try {
        // WHEN: the config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: it passes, and a notice on stderr names the view, the field
        // and that the rows and their order follow it
        expect(result.exitCode).toBe(0)
        expect(result.stderr).toContain(
          "View 'high_earners' of table 'employees' filters on 'salary', which"
        )
        expect(result.stderr).toContain(
          "View 'high_earners' of table 'employees' sorts by 'salary', which"
        )
        expect(result.stderr).toContain(
          'may not read: the rows it shows them, and their order, follow that field.'
        )
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )
})

/** An employee directory whose salary only admins read, with a view grouped by salary. */
const salaryBandsApp: AppEncoded = {
  name: 'harbour-payroll',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'employees',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' },
        { id: 2, name: 'salary', type: 'decimal' },
      ],
      permissions: {
        read: 'all',
        create: ['admin'],
        fields: [{ field: 'salary', read: ['admin'] }],
      },
      views: [{ id: 'by_salary', name: 'By salary', groupBy: { field: 'salary' } }],
    },
  ],
}

/**
 * The harbour's site visits, whose created-by field `created_by` only an admin
 * reads or writes, beside its inspections, whose table declares no author:
 * every signed-in person may log and change both.
 */
const hiddenAuthorFieldApp: AppEncoded = {
  name: 'harbour-hidden-author',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'site_visits',
      fields: [
        { id: 1, name: 'place', type: 'single-line-text', required: true },
        { id: 2, name: 'created_by', type: 'created-by' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        fields: [{ field: 'created_by', read: ['admin'], write: ['admin'] }],
      },
    },
    {
      id: 2,
      name: 'inspections',
      fields: [{ id: 1, name: 'place', type: 'single-line-text', required: true }],
      permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
    },
  ],
}

/** The village market on an app with no sign-in, with a public notice board beside its stalls. */
const marketWithNoticesApp: AppEncoded = {
  ...marketStallsApp(false),
  tables: [
    ...(marketStallsApp(false).tables ?? []),
    {
      id: 2,
      name: 'notices',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all' },
    },
  ],
}

/**
 * The harbour's maintenance work orders, whose table declares the engine's
 * three dates as its own fields (`created_at`, `updated_at`, `deleted_at`)
 * and a second created-at field, `logged_on`. Every signed-in person may log
 * and change a work order; only an admin may move one to the trash or bring
 * it back.
 */
const stampedWorkOrdersApp: AppEncoded = {
  name: 'harbour-maintenance',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'work_orders',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'crew', type: 'single-line-text' },
        { id: 3, name: 'created_at', type: 'created-at' },
        { id: 4, name: 'updated_at', type: 'updated-at' },
        { id: 5, name: 'deleted_at', type: 'deleted-at' },
        { id: 6, name: 'logged_on', type: 'created-at' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        delete: ['admin'],
      },
    },
  ],
}

/** A live pump repair (201) logged in March, and the railings job (202) already in the trash. */
const WORK_ORDERS = `
  INSERT INTO work_orders (id, title, crew, created_at, deleted_at)
  VALUES (201, 'Replace pump seal', 'North crew', '2026-03-02 08:00:00', NULL),
         (202, 'Paint railings', 'South crew', '2026-03-03 08:00:00', '2026-03-10 17:00:00')
`

/** The date fields a write names, each with the value it tries to set. */
const DECLARED_DATE_FIELDS = [
  ['created_at', '2020-01-01T00:00:00.000Z'],
  ['updated_at', '2020-01-01T00:00:00.000Z'],
  ['deleted_at', '2020-01-01T00:00:00.000Z'],
  ['logged_on', '2020-01-01T00:00:00.000Z'],
] as const

/** Every stored work order, live or in the trash, with when it was made and trashed. */
const storedWorkOrders = async (
  executeQuery: (sql: string) => Promise<{ rows: Array<Record<string, unknown>> }>
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  (
    await executeQuery(
      'SELECT id, title, crew, created_at, deleted_at, logged_on FROM work_orders ORDER BY id'
    )
  ).rows

/** The ids of the work orders in the trash. */
const trashedWorkOrderIds = async (
  executeQuery: (sql: string) => Promise<{ rows: Array<Record<string, unknown>> }>
): Promise<readonly number[]> =>
  (
    await executeQuery('SELECT id FROM work_orders WHERE deleted_at IS NOT NULL ORDER BY id')
  ).rows.map((row) => Number(row['id']))

test.describe('US-TABLES-PERMISSIONS-004: a date the engine stamps is never written by a record write, even where the table declares it', () => {
  test(
    'API-TABLES-PERMISSIONS-FIELD-041: a create naming a created-at, updated-at or deleted-at field the table declares is refused with a 400 naming it, one record, a batch, an import or an upsert, for a member and an admin alike, on both database engines, and nothing is written',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      for (const engine of ['postgres', 'sqlite'] as const) {
        // GIVEN: the work orders, and Nina, a member who may log them
        await startServerWithSchema(stampedWorkOrdersApp, {
          databaseEngine: engine,
          freshDatabase: true,
        })
        await executeQuery(WORK_ORDERS)
        await createAuthenticatedMember({ email: 'nina@harbour.example' })

        // AND (control): a work order she logs with no date is live, and the
        // engine dates it today on both created-at fields
        const logged = await request.post('/api/tables/work_orders/records', {
          data: { fields: { title: 'Grease the winch', crew: 'North crew' } },
        })
        expect(logged.status()).toBe(201)
        const fresh = await executeQuery(
          "SELECT created_at, logged_on, deleted_at FROM work_orders WHERE title = 'Grease the winch'"
        )
        expect(fresh.rows[0]?.['deleted_at'] ?? null).toBeNull()
        expect(new Date(String(fresh.rows[0]?.['created_at'])).getUTCFullYear()).toBeGreaterThan(
          2025
        )
        const before = await storedWorkOrders(executeQuery)

        for (const [field, value] of DECLARED_DATE_FIELDS) {
          // WHEN: she logs a work order naming the date field, on each create
          // road, a clean row first in every batch
          const chunk = [
            { fields: { title: 'Check the buoys' } },
            { fields: { title: 'Dredge the slipway', [field]: value } },
          ]
          const roads = {
            'a create': await request.post('/api/tables/work_orders/records', {
              data: { fields: { title: 'Dredge the slipway', [field]: value } },
            }),
            'a batch create': await request.post('/api/tables/work_orders/records/batch', {
              data: { records: chunk },
            }),
            'an import that creates': await request.post('/api/tables/work_orders/records/import', {
              data: { records: chunk, strategy: 'create' },
            }),
            'an upsert that creates': await request.post('/api/tables/work_orders/records/upsert', {
              data: {
                records: [{ fields: { title: 'Dredge the slipway', [field]: value } }],
                fieldsToMergeOn: ['title'],
              },
            }),
          }

          // THEN: every road refuses it with the readonly 400 naming the field
          for (const [road, answer] of Object.entries(roads)) {
            await expectRefusedAsEngineColumn(answer, field, `a member's ${road}`)
          }
        }

        // GIVEN: an admin, who may do everything with a work order
        await createAuthenticatedAdmin({ email: 'ada@harbour.example' })

        // WHEN: she logs one back-dated, and one already in the trash
        const backdated = await request.post('/api/tables/work_orders/records', {
          data: { fields: { title: 'Dredge the slipway', created_at: '2020-01-01T00:00:00.000Z' } },
        })
        const trashed = await request.post('/api/tables/work_orders/records', {
          data: { fields: { title: 'Dredge the slipway', deleted_at: '2020-01-01T00:00:00.000Z' } },
        })

        // THEN: she is refused as Nina was
        await expectRefusedAsEngineColumn(backdated, 'created_at', "an admin's create")
        await expectRefusedAsEngineColumn(trashed, 'deleted_at', "an admin's create")

        // AND: no work order was added, dated or put in the trash
        expect(await storedWorkOrders(executeQuery)).toEqual(before)
        expect(await trashedWorkOrderIds(executeQuery)).toEqual([202])
      }
    }
  )

  test(
    'API-TABLES-PERMISSIONS-FIELD-042: an update naming the deleted-at or a created-at field the table declares is refused with a 400 naming it, by PATCH, the edit form, the batch route, bulk-update and an upsert that merges, so a member who may update but not delete a record can neither move it to the trash nor bring it back, on both database engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      for (const engine of ['postgres', 'sqlite'] as const) {
        // GIVEN: the work orders, and Nina, a member who may change them but
        // not delete or restore them
        await startServerWithSchema(stampedWorkOrdersApp, {
          databaseEngine: engine,
          freshDatabase: true,
        })
        await executeQuery(WORK_ORDERS)
        await createAuthenticatedMember({ email: 'nina@harbour.example' })

        // AND (control): she may reassign the pump repair, and may neither
        // delete it nor restore the railings job
        const reassigned = await request.patch('/api/tables/work_orders/records/201', {
          data: { fields: { crew: 'South crew' } },
        })
        expect(reassigned.status()).toBe(200)
        expect((await request.delete('/api/tables/work_orders/records/201')).status()).toBe(404)
        expect(
          (await request.post('/api/tables/work_orders/records/202/restore', {})).status()
        ).toBe(404)
        const before = await storedWorkOrders(executeQuery)

        // WHEN: she moves the pump repair to the trash on each update road
        const value = '2020-01-01T00:00:00.000Z'
        const roads = {
          'a PATCH': await request.patch('/api/tables/work_orders/records/201', {
            data: { fields: { deleted_at: value } },
          }),
          'the edit form': await request.post('/api/tables/work_orders/records/201/update', {
            form: { deleted_at: value },
            maxRedirects: 0,
          }),
          'a batch update': await request.patch('/api/tables/work_orders/records/batch', {
            data: { records: [{ id: 201, fields: { deleted_at: value } }] },
          }),
          'bulk-update': await request.post('/api/tables/work_orders/records/bulk-update', {
            form: { _ids: JSON.stringify(['201']), _data: JSON.stringify({ deleted_at: value }) },
          }),
          'an upsert that merges': await request.post('/api/tables/work_orders/records/upsert', {
            data: {
              records: [{ fields: { title: 'Replace pump seal', deleted_at: value } }],
              fieldsToMergeOn: ['title'],
            },
          }),
        }

        // THEN: every road refuses it with the readonly 400 naming the field
        for (const [road, answer] of Object.entries(roads)) {
          await expectRefusedAsEngineColumn(answer, 'deleted_at', `a member's ${road}`)
        }

        // WHEN: she clears the railings job's trash date, and re-dates the pump
        // repair on its second created-at field
        const restored = await request.patch('/api/tables/work_orders/records/202', {
          data: { fields: { deleted_at: null } },
        })
        const redated = await request.patch('/api/tables/work_orders/records/201', {
          data: { fields: { logged_on: value } },
        })

        // THEN: both are refused the same way
        await expectRefusedAsEngineColumn(restored, 'deleted_at', 'a PATCH clearing the trash date')
        await expectRefusedAsEngineColumn(redated, 'logged_on', 'a PATCH of a created-at field')

        // AND: the pump repair is still in her list, the railings job still in
        // the trash, and nothing was written
        const listed = await request.get('/api/tables/work_orders/records')
        const ids = ((await listed.json()) as { records: Array<{ id: unknown }> }).records.map(
          (record) => String(record.id)
        )
        expect(ids).toEqual(['201'])
        expect(await storedWorkOrders(executeQuery)).toEqual(before)

        // GIVEN: an admin, who may delete and restore a work order
        await createAuthenticatedAdmin({ email: 'ada@harbour.example' })

        // WHEN: she moves the pump repair to the trash by PATCH
        const adminPatch = await request.patch('/api/tables/work_orders/records/201', {
          data: { fields: { deleted_at: value } },
        })

        // THEN: she is refused as Nina was: the trash has its own doors
        await expectRefusedAsEngineColumn(adminPatch, 'deleted_at', "an admin's PATCH")
        expect(await trashedWorkOrderIds(executeQuery)).toEqual([202])

        // AND (control): those doors work for her, the delete and the restore
        expect((await request.delete('/api/tables/work_orders/records/201')).status()).toBe(204)
        expect(
          (await request.post('/api/tables/work_orders/records/202/restore', {})).status()
        ).toBe(200)
        expect(await trashedWorkOrderIds(executeQuery)).toEqual([201])
      }
    }
  )
})
