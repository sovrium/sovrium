/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { validationErrorResponseSchema } from '@/domain/models/api/error'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { expect413PayloadTooLarge } from '@/specs/fixtures/auth'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Batch create and update records
 * Scope: the base batch contract on a plain table — status codes, permissions, rollback and
 * response shape. The guarantee that a batch write matches what the single-record path would have
 * done (array binding, view-backed tables, returned ids, unique-violation status) lives in the
 * sibling batch-write-parity-and-constraint-handling.spec.ts.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression test - ONE combined integration test - Single-server boot
 */

test.describe('US-RECORDS-API-BATCH-OPERATIONS-CREATE-UPDATE: Batch create and update records', () => {
  // ============================================================================
  // @spec tests - Exhaustive coverage (one per acceptance criterion)
  // ============================================================================

  test.describe('Batch create records', () => {
    test(
      'API-TABLES-RECORDS-BATCH-POST-001: should return 201 with created=3 and records array',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table 'users' exists with 0 records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true, unique: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'created_at', type: 'created-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: Batch create 3 valid records with returnRecords=true
        const response = await request.post('/api/tables/1/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              {
                fields: {
                  email: 'john@example.com',
                  name: 'John Doe',
                },
              },
              {
                fields: {
                  email: 'jane@example.com',
                  name: 'Jane Smith',
                },
              },
              {
                fields: {
                  email: 'bob@example.com',
                  name: 'Bob Johnson',
                },
              },
            ],
            returnRecords: true,
          },
        })

        // THEN: Returns 201 with created=3 and records array
        expect(response.status()).toBe(201)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('created')
        expect(data).toHaveProperty('records')
        expect(data.created).toBe(3)
        expect(data.records).toHaveLength(3)

        // Verify database contains all 3 records
        const result = await executeQuery(`SELECT COUNT(*) as count FROM users`)
        // THEN: assertion
        expect(result.rows[0].count).toBe('3')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-002: should return 201 with created=2 and no records array',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: Table 'users' exists
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 2,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: Batch create 2 records with returnRecords=false
        const response = await request.post('/api/tables/2/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              {
                fields: {
                  email: 'user1@example.com',
                  name: 'User One',
                },
              },
              {
                fields: {
                  email: 'user2@example.com',
                  name: 'User Two',
                },
              },
            ],
            returnRecords: false,
          },
        })

        // THEN: Returns 201 with created=2 and no records array
        expect(response.status()).toBe(201)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('created')
        expect(data.created).toBe(2)
        expect(data).not.toHaveProperty('records')

        // AND: the rows really exist. This is the `returnRecords: false` path,
        // where the count IS the entire response — so a handler computing
        // `created = request.records.length` and inserting nothing satisfies
        // every assertion above. The count is the only claim this endpoint
        // makes, which is precisely why it has to be checked against the table.
        const stored = await executeQuery('SELECT COUNT(*) as count FROM users')
        expect(Number(stored.rows[0].count)).toBe(2)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-003: should return 400 with rollback on validation error',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table 'users' with email NOT NULL constraint
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 3,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: Batch create with 1 valid record and 1 missing email
        const response = await request.post('/api/tables/3/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              {
                fields: {
                  email: 'valid@example.com',
                  name: 'Valid User',
                },
              },
              {
                fields: {
                  name: 'Invalid User',
                },
              },
            ],
          },
        })

        // THEN: Returns 400 BatchValidationError, no records created (rollback)
        expect(response.status()).toBe(400)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data).toHaveProperty('details')

        // Verify no records created due to transaction rollback
        const result = await executeQuery(`SELECT COUNT(*) as count FROM users`)
        // THEN: assertion
        expect(result.rows[0].count).toBe('0')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-014: a validation error reveals no database internals',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: the same NOT NULL scenario as BATCH-POST-003 (this is BATCH-POST-014), but on SQLite.
        //
        // The engine is the whole point of this test: SQLite words a constraint
        // violation in its own way, so the batch handler has to recognise that
        // wording to answer without naming the physical table or column (standing
        // rule S4). Postgres words it otherwise, so the assertion below says
        // nothing about SQLite when it runs on the default engine.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 3,
                name: 'users',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedUser()

        // WHEN: a batch create omits the required column
        const response = await request.post('/api/tables/3/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ fields: { name: 'Missing Email' } }] },
        })

        // THEN: still a 400
        expect(response.status()).toBe(400)

        // AND: the body carries no database internals
        const body = JSON.stringify(await response.json())
        expect(body).not.toMatch(/constraint failed|relation|violates|SQLSTATE/i)
        expect(body).not.toContain('users.email')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-004: should return 401 Unauthorized',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema }) => {
        // GIVEN: An unauthenticated user with auth enabled
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 4,
              name: 'employees',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
          ],
        })

        // WHEN: User attempts batch create without auth token
        const response = await request.post('/api/tables/4/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [{ fields: { name: 'Alice Cooper' } }],
          },
        })

        // THEN: Returns 401 Unauthorized error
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
      'API-TABLES-RECORDS-BATCH-POST-005: should return 404 for member without create permission (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
        // GIVEN: A member user without create permission
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 5,
              name: 'projects',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              permissions: {
                create: ['admin'],
              },
            },
          ],
        })
        await createAuthenticatedMember()

        // WHEN: Member attempts batch create
        const response = await request.post('/api/tables/5/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [{ fields: { name: 'Project Alpha' } }, { fields: { name: 'Project Beta' } }],
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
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
      'API-TABLES-RECORDS-BATCH-POST-006: should return 404 for viewer (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedViewer }) => {
        // GIVEN: A viewer user with read-only access
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 6,
              name: 'documents',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        })
        await createAuthenticatedViewer()

        // WHEN: Viewer attempts batch create
        const response = await request.post('/api/tables/6/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [{ fields: { title: 'Doc 1' } }, { fields: { title: 'Doc 2' } }],
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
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
      'API-TABLES-RECORDS-BATCH-POST-007: should return 404 when creating with protected field (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
        // GIVEN: A member user with field-level write restrictions (salary protected)
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 8,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'salary', type: 'currency', currency: 'USD' },
              ],
              permissions: {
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
        await createAuthenticatedMember()

        // WHEN: Member attempts batch create with protected field only
        const response = await request.post('/api/tables/8/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [{ fields: { salary: 85_000 } }, { fields: { salary: 90_000 } }],
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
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
      'API-TABLES-RECORDS-BATCH-POST-008: should return 400 for readonly fields (validation)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
        // GIVEN: An admin user attempting to set readonly fields
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 9,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'created_at', type: 'created-at' },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()

        // WHEN: Admin batch creates with id in payload
        const response = await request.post('/api/tables/9/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [{ fields: { id: 999, name: 'Alice Cooper' } }],
          },
        })

        // THEN: Returns 400 Validation error (readonly field validation)
        expect(response.status()).toBe(400)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.success).toBe(false)
        expect(data.message).toBe("Cannot write to readonly field 'id'")
        expect(data.code).toBe('VALIDATION_ERROR')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-009: should filter protected fields from response',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
        // GIVEN: A member user with field-level read restrictions
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 11,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
              ],
              permissions: {
                fields: [
                  {
                    field: 'salary',
                    read: ['admin'],
                    write: ['admin', 'member'],
                  },
                ],
              },
            },
          ],
        })
        await createAuthenticatedMember()

        // WHEN: Member batch creates records successfully
        const response = await request.post('/api/tables/11/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              { fields: { name: 'Alice Cooper', email: 'alice@example.com', salary: 80_000 } },
              { fields: { name: 'Bob Smith', email: 'bob@example.com', salary: 85_000 } },
            ],
            returnRecords: true,
          },
        })

        // THEN: Returns 201 with protected fields filtered from response
        expect(response.status()).toBe(201)

        const data = await response.json()
        // THEN: assertion
        expect(data.created).toBe(2)
        expect(data.records[0].fields.name).toBe('Alice Cooper')
        expect(data.records[1].fields.name).toBe('Bob Smith')

        // Salary field not in response
        // THEN: assertion
        expect(data.records[0].fields).not.toHaveProperty('salary')
        expect(data.records[1].fields).not.toHaveProperty('salary')

        // AND: salary WAS persisted. The member holds `write: ['admin',
        // 'member']` on that field and only lacks `read`, so the correct
        // behaviour is "stored, then stripped from the response". Without this,
        // read-filtering and write-DROPPING are indistinguishable: the
        // assertions above pass either way, and in the second case the salaries
        // are simply lost.
        const stored = await executeQuery('SELECT name, salary FROM employees ORDER BY name')
        expect(stored.rows).toHaveLength(2)
        expect(Number(stored.rows[0].salary)).toBe(80_000)
        expect(Number(stored.rows[1].salary)).toBe(85_000)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-010: should return 201 with all fields for admin',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
        // GIVEN: An admin user with full permissions
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 12,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'salary', type: 'currency', currency: 'USD' },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()

        // WHEN: Admin batch creates records with all fields
        const response = await request.post('/api/tables/12/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              { fields: { name: 'Charlie Brown', salary: 130_000 } },
              { fields: { name: 'Diana Prince', salary: 95_000 } },
            ],
            returnRecords: true,
          },
        })

        // THEN: Returns 201 with all fields visible in response
        expect(response.status()).toBe(201)

        const data = await response.json()
        // THEN: assertion
        expect(data.created).toBe(2)
        expect(data.records[0].fields.name).toBe('Charlie Brown')
        expect(data.records[0].fields.salary).toBe(130_000)
        expect(data.records[1].fields.name).toBe('Diana Prince')
        expect(data.records[1].fields.salary).toBe(95_000)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-011: should enforce combined permissions',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
        // GIVEN: A member with create permission but field restrictions
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 13,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
              ],
              // The member may not read the salary, so she writes it only
              // through an explicit write grant.
              permissions: {
                fields: [{ field: 'salary', read: ['admin'], write: ['admin', 'member'] }],
              },
            },
          ],
        })
        await createAuthenticatedMember()

        // WHEN: Member batch creates with only permitted fields
        const response = await request.post('/api/tables/13/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              { fields: { name: 'Alice Cooper', email: 'alice@example.com', salary: 80_000 } },
              { fields: { name: 'Bob Smith', email: 'bob@example.com', salary: 85_000 } },
              { fields: { name: 'Charlie Davis', email: 'charlie@example.com', salary: 70_000 } },
            ],
            returnRecords: true,
          },
        })

        // THEN: Returns 201 with field filtering applied across all records
        expect(response.status()).toBe(201)

        const data = await response.json()
        // THEN: assertion
        expect(data.created).toBe(3)

        // Salary field not in response for all records
        // THEN: assertion
        expect(data.records[0].fields).not.toHaveProperty('salary')
        expect(data.records[1].fields).not.toHaveProperty('salary')
        expect(data.records[2].fields).not.toHaveProperty('salary')

        // AND: all three rows exist with salary stored. Same reason as -009 —
        // an absence in the response proves read-filtering only if the write
        // demonstrably landed.
        const stored = await executeQuery('SELECT name, salary FROM employees ORDER BY name')
        expect(stored.rows).toHaveLength(3)
        expect(Number(stored.rows[0].salary)).toBe(80_000)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-012: should return 409 for duplicate unique field values',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with unique email constraint
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 14,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true, unique: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: Batch create with duplicate email values
        const response = await request.post('/api/tables/14/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              { fields: { email: 'duplicate@example.com', name: 'User One' } },
              { fields: { email: 'duplicate@example.com', name: 'User Two' } },
            ],
          },
        })

        // THEN: Returns 409 Conflict — a uniqueness collision is a CONFLICT, not a
        // malformed request. The single-record path answers 409 here
        // (API-TABLES-RECORDS-CREATE-004); one condition must not need two client handlers just
        // because the caller batched it.
        expect(response.status()).toBe(409)

        const data = await response.json()
        // THEN: the shared conflict envelope — same `code` and client-safe wording
        // the single-record path emits, so a caller can branch on one contract.
        expect(data.code).toBe('CONFLICT')
        expect(data.message).toBe('Resource already exists')
        // ...and no driver text leaks (constraint name, SQLSTATE, table name).
        expect(JSON.stringify(data)).not.toMatch(/duplicate key|SQLSTATE|23505|idx_|constraint/i)

        // Verify no records created due to rollback. `COUNT(*)` comes back as a
        // string on Postgres and a number on SQLite, so compare numerically rather
        // than pinning the Postgres-shaped '0' literal.
        const result = await executeQuery(`SELECT COUNT(*) as count FROM users`)
        // THEN: assertion
        expect(Number(result.rows[0].count)).toBe(0)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-013: should return 413 when exceeding 1000 record limit',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: Table exists
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 15,
              name: 'users',
              fields: [{ id: 1, name: 'email', type: 'email', required: true }],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: Batch create with 1001 records
        const records = Array.from({ length: 1001 }, (_, i) => ({
          fields: { email: `user${i}@example.com` },
        }))

        const response = await request.post('/api/tables/15/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records,
          },
        })

        // THEN: Returns 413 Payload Too Large using the canonical envelope
        expect(response.status()).toBe(413)
        await expect413PayloadTooLarge(response, {
          errorMessage: 'Batch size exceeds maximum of 1000 records',
        })
      }
    )
  })

  test.describe('Batch update records', () => {
    test(
      'API-TABLES-RECORDS-BATCH-PATCH-001: should return 200 with updated=2 and records array',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table 'users' with records ID=1 and ID=2
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true, unique: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'status', type: 'single-line-text' },
                { id: 4, name: 'updated_at', type: 'updated-at' },
              ],
            },
          ],
        })
        await executeQuery(`
        INSERT INTO users (id, email, name, status) VALUES
          (1, 'john@example.com', 'John', 'active'),
          (2, 'jane@example.com', 'Jane', 'active')
      `)
        await createAuthenticatedUser()

        // WHEN: Batch update both records with returnRecords=true
        const response = await request.patch('/api/tables/1/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              {
                id: 1,
                fields: { status: 'inactive' },
              },
              {
                id: 2,
                fields: { email: 'jane.smith@example.com' },
              },
            ],
            returnRecords: true,
          },
        })

        // THEN: Returns 200 with updated=2 and records array
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('updated')
        expect(data).toHaveProperty('records')
        expect(data.updated).toBe(2)
        expect(data.records).toHaveLength(2)

        // Verify database reflects updates
        const result = await executeQuery(`
        SELECT id, status, email FROM users ORDER BY id
      `)
        // THEN: assertion
        expect(result.rows[0].status).toBe('inactive')
        expect(result.rows[1].email).toBe('jane.smith@example.com')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-002: should return 200 with updated=2 and no records array',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table 'users' with records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 2,
              name: 'users',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'status', type: 'single-line-text' },
              ],
            },
          ],
        })
        await executeQuery(`
        INSERT INTO users (id, name, status) VALUES
          (1, 'User One', 'active'),
          (2, 'User Two', 'active')
      `)
        await createAuthenticatedUser()

        // WHEN: Batch update with returnRecords=false
        const response = await request.patch('/api/tables/2/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              { id: 1, fields: { status: 'inactive' } },
              { id: 2, fields: { status: 'inactive' } },
            ],
            returnRecords: false,
          },
        })

        // THEN: Returns 200 with updated count only
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('updated')
        expect(data.updated).toBe(2)
        expect(data).not.toHaveProperty('records')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-003: should return 400 with rollback on validation error',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with NOT NULL constraint
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 3,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
            },
          ],
        })
        await executeQuery(`
        INSERT INTO users (id, email, name) VALUES
          (1, 'user1@example.com', 'User One'),
          (2, 'user2@example.com', 'User Two')
      `)
        await createAuthenticatedUser()

        // WHEN: Batch update with invalid data (setting email to NULL)
        const response = await request.patch('/api/tables/3/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              { id: 1, fields: { name: 'Updated One' } },
              { id: 2, fields: { email: null } },
            ],
          },
        })

        // THEN: Returns 400 with rollback
        expect(response.status()).toBe(400)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data).toHaveProperty('details')

        // Verify no updates applied (rollback)
        const result = await executeQuery(`SELECT name FROM users WHERE id=1`)
        // THEN: assertion
        expect(result.rows[0].name).toBe('User One')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-004: should return 401 Unauthorized',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery }) => {
        // GIVEN: An unauthenticated user with auth enabled
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 4,
              name: 'employees',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
          ],
        })
        await executeQuery(`
        INSERT INTO employees (id, name) VALUES (1, 'Alice')
      `)

        // WHEN: User attempts batch update without auth token
        const response = await request.patch('/api/tables/4/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [{ id: 1, fields: { name: 'Updated Alice' } }],
          },
        })

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data).toHaveProperty('message')

        // Verify no updates applied
        const result = await executeQuery(`SELECT name FROM employees WHERE id=1`)
        // THEN: assertion
        expect(result.rows[0].name).toBe('Alice')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-005: should return 404 for member without update permission (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: A member user without update permission
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 5,
              name: 'projects',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              permissions: {
                update: ['admin'],
              },
            },
          ],
        })
        await executeQuery(`
        INSERT INTO projects (id, name) VALUES (1, 'Project Alpha')
      `)
        await createAuthenticatedMember()

        // WHEN: Member attempts batch update
        const response = await request.patch('/api/tables/5/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [{ id: 1, fields: { name: 'Updated Project' } }],
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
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
      'API-TABLES-RECORDS-BATCH-PATCH-006: should return 404 for viewer (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
        // GIVEN: A viewer user with read-only access
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 6,
              name: 'documents',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        })
        await executeQuery(`
        INSERT INTO documents (id, title) VALUES (1, 'Doc 1')
      `)
        await createAuthenticatedViewer()

        // WHEN: Viewer attempts batch update
        const response = await request.patch('/api/tables/6/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [{ id: 1, fields: { title: 'Updated Doc' } }],
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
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
      'API-TABLES-RECORDS-BATCH-PATCH-007: should return 404 when updating protected field (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: A member user with field-level write restrictions
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 8,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'salary', type: 'currency', currency: 'USD' },
              ],
              permissions: {
                fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
              },
            },
          ],
        })
        await executeQuery(`
        INSERT INTO employees (id, name, salary) VALUES
          (1, 'Alice', 75000),
          (2, 'Bob', 80000)
      `)
        await createAuthenticatedMember()

        // WHEN: Member attempts batch update with protected field
        const response = await request.patch('/api/tables/8/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              { id: 1, fields: { salary: 85_000 } },
              { id: 2, fields: { salary: 90_000 } },
            ],
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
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
      'API-TABLES-RECORDS-BATCH-PATCH-008: should return 400 for readonly fields (validation)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
        // GIVEN: Table with readonly fields
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 9,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'created_at', type: 'created-at' },
              ],
            },
          ],
        })
        await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task 1')
      `)
        await createAuthenticatedAdmin()

        // WHEN: Admin attempts to update readonly field
        const response = await request.patch('/api/tables/9/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [{ id: 1, fields: { created_at: '2025-01-01T00:00:00Z' } }],
          },
        })

        // THEN: Returns 400 Bad Request (validation error)
        expect(response.status()).toBe(400)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.success).toBe(false)
        expect(data.code).toBe('VALIDATION_ERROR')
        expect(data.message).toBe("Cannot write to readonly field 'created_at'")
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-009: should filter protected fields from response',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: A member user with field-level read restrictions
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 11,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
              ],
            },
          ],
        })
        await executeQuery(`
        INSERT INTO employees (id, name, email, salary) VALUES
          (1, 'Alice', 'alice@example.com', 75000),
          (2, 'Bob', 'bob@example.com', 80000)
      `)
        await createAuthenticatedMember()

        // WHEN: Member batch updates successfully
        const response = await request.patch('/api/tables/11/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              { id: 1, fields: { name: 'Alice Updated', salary: 80_000 } },
              { id: 2, fields: { name: 'Bob Updated', salary: 85_000 } },
            ],
            returnRecords: true,
          },
        })

        // THEN: Returns 200 with protected fields filtered from response
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data.updated).toBe(2)
        expect(data.records[0].fields.name).toBe('Alice Updated')
        expect(data.records[1].fields.name).toBe('Bob Updated')

        // Salary field not in response
        // THEN: assertion
        expect(data.records[0].fields).not.toHaveProperty('salary')
        expect(data.records[1].fields).not.toHaveProperty('salary')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-010: should return 200 with all fields for admin',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
        // GIVEN: An admin user with full permissions
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 12,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'salary', type: 'currency', currency: 'USD' },
              ],
            },
          ],
        })
        await executeQuery(`
        INSERT INTO employees (id, name, salary) VALUES
          (1, 'Charlie', 120000),
          (2, 'Diana', 95000)
      `)
        await createAuthenticatedAdmin()

        // WHEN: Admin batch updates with all fields
        const response = await request.patch('/api/tables/12/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              { id: 1, fields: { salary: 130_000 } },
              { id: 2, fields: { salary: 100_000 } },
            ],
            returnRecords: true,
          },
        })

        // THEN: Returns 200 with all fields visible
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data.updated).toBe(2)
        expect(data.records[0].fields.salary).toBe(130_000)
        expect(data.records[1].fields.salary).toBe(100_000)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-011: should enforce combined permissions',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: A member with update permission but field restrictions
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 13,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
              ],
            },
          ],
        })
        await executeQuery(`
        INSERT INTO employees (id, name, email, salary) VALUES
          (1, 'Alice', 'alice@example.com', 75000),
          (2, 'Bob', 'bob@example.com', 80000)
      `)
        await createAuthenticatedMember()

        // WHEN: Member batch updates with only permitted fields
        const response = await request.patch('/api/tables/13/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              { id: 1, fields: { name: 'Alice Updated', salary: 80_000 } },
              { id: 2, fields: { email: 'bob.updated@example.com', salary: 85_000 } },
            ],
            returnRecords: true,
          },
        })

        // THEN: Returns 200 with field filtering applied
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data.updated).toBe(2)

        // Salary field not in response
        // THEN: assertion
        expect(data.records[0].fields).not.toHaveProperty('salary')
        expect(data.records[1].fields).not.toHaveProperty('salary')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-012: should update only found records',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Some records exist, others don't
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 14,
              name: 'users',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
          ],
        })
        await executeQuery(`
        INSERT INTO users (id, name) VALUES (1, 'User One')
      `)
        await createAuthenticatedUser()

        // WHEN: Batch update includes existing and non-existing IDs
        const response = await request.patch('/api/tables/14/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [
              { id: 1, fields: { name: 'Updated One' } },
              { id: 999, fields: { name: 'Non-existent' } },
            ],
          },
        })

        // THEN: Returns 200 with partial success
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('updated')
        expect(data.updated).toBe(1)

        // Verify only existing record was updated
        const result = await executeQuery(`SELECT name FROM users WHERE id=1`)
        // THEN: assertion
        expect(result.rows[0].name).toBe('Updated One')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-013: should exclude unreadable fields from response',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: Member updates with field-level read restrictions
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 15,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'salary', type: 'currency', currency: 'USD' },
              ],
            },
          ],
        })
        await executeQuery(`
        INSERT INTO employees (id, name, salary) VALUES (1, 'David', 72000)
      `)
        await createAuthenticatedMember()

        // WHEN: Update is successful
        const response = await request.patch('/api/tables/15/records/batch', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            records: [{ id: 1, fields: { name: 'David Updated' } }],
            returnRecords: true,
          },
        })

        // THEN: Response excludes unreadable fields
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data.updated).toBe(1)
        expect(data.records[0].fields.name).toBe('David Updated')
        expect(data.records[0].fields).not.toHaveProperty('salary')
      }
    )
  })

  test.describe('Malformed request body', () => {
    /**
     * `handleBatchCreate` reads the body twice: a pre-guard for the >1000 record limit, then
     * `validateRequest(c, batchCreateRecordsRequestSchema)` for the real decode. A body that is not
     * JSON must get through the first read and reach the validator, whose answer is the canonical
     * one: `{ success: false, message: 'Invalid JSON body', code: 'VALIDATION_ERROR', errors: [{
     * field: 'body', message: 'Request body must be valid JSON' }] }`. A caller's typo is a client
     * error, never a 500 that reads like a server fault.
     *
     * The malformed body MUST be a `Buffer`. Playwright's `data` option is JSON-serialised when it
     * is a plain string and the content-type is JSON, so passing the truncated text as a string
     * puts a VALID JSON string on the wire (the text, quoted and escaped) rather than the invalid
     * JSON: the route then answers 400 `'Validation failed'` (the schema rejecting a string where
     * an object was due) — the right status for the wrong reason.
     */
    test(
      'API-TABLES-RECORDS-BATCH-POST-026: a non-JSON body returns the canonical 400, not a 500',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: An authenticated user and a table that accepts batch creates
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 26,
              name: 'bc_026',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
          ],
        })
        await createAuthenticatedUser()

        // Positive control: the route works for this caller on this table, so
        // the failure below is about the BODY and not about auth, the table, or
        // a route that rejects everything.
        const ok = await request.post('/api/tables/26/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ fields: { name: 'Valid' } }] },
        })
        expect(ok.status()).toBe(201)

        // WHEN: The same caller sends a body that is not JSON
        const response = await request.post('/api/tables/26/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: Buffer.from('{"records": ['),
        })

        // THEN: 400 with the canonical validation envelope — a client error
        // reported as a client error.
        expect(response.status()).toBe(400)
        const body = decodeOrThrow(validationErrorResponseSchema)(await response.json())
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.message).toBe('Invalid JSON body')
        expect(body.errors.map((e) => e.field)).toContain('body')
      }
    )
  })

  // ============================================================================
  // @regression test (exactly one) - OPTIMIZED integration
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // tables[] schema (26 distinct bc_NNN / bu_NNN tables, one per @spec, plus
  // the three atomic_* tables of the all-or-nothing steps). Each test.step
  // hits its own table via /api/tables/N/... and uses a distinct user email
  // (signOut() between fixture calls). @spec tests cover the identical
  // scenarios with their own per-test server.
  //
  // Two boots, not one: the steps that need SQLite (POST-014, and the
  // all-or-nothing steps POST-036 / PATCH-021 / POST-037, which run on BOTH
  // engines) come last, after a single reboot onto SQLite.
  // ============================================================================

  test(
    'API-RECORDS-BATCH-OPERATIONS-CREATE-UPDATE-REGRESSION: developer can complete full batch create and update workflows',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      signOut,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
    }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned tables schema covering all 26 scenarios', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // ───────── Batch Create (POST) steps 1-13 ─────────
              // BC-001: 201 created=3
              {
                id: 1,
                name: 'bc_001',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true, unique: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
              },
              // BC-002: returnRecords=false
              {
                id: 2,
                name: 'bc_002',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
              },
              // BC-003: validation rollback (asserts no rows in bc_003)
              {
                id: 3,
                name: 'bc_003',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
              },
              // BC-004: 401 unauthenticated
              {
                id: 4,
                name: 'bc_004',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              },
              // BC-005: 403 member denied (admin-only create)
              {
                id: 5,
                name: 'bc_005',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
                permissions: { create: ['admin'] },
              },
              // BC-006: 403 viewer denied
              {
                id: 6,
                name: 'bc_006',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
              // BC-007: 403 member cannot write protected salary
              {
                id: 7,
                name: 'bc_007',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'salary', type: 'currency', currency: 'USD' },
                ],
                permissions: {
                  fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
                },
              },
              // BC-008: 400 attempts to set readonly id via batch
              {
                id: 8,
                name: 'bc_008',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'created_at', type: 'created-at' },
                ],
              },
              // BC-009: protected salary filtered from response (admin write only)
              {
                id: 9,
                name: 'bc_009',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
                ],
                permissions: {
                  fields: [{ field: 'salary', read: ['admin'], write: ['admin', 'member'] }],
                },
              },
              // BC-010: admin sees all fields (no special perms)
              {
                id: 10,
                name: 'bc_010',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'salary', type: 'currency', currency: 'USD' },
                ],
              },
              // BC-011: combined permissions across records
              {
                id: 11,
                name: 'bc_011',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
                ],
                permissions: {
                  fields: [{ field: 'salary', read: ['admin'], write: ['admin', 'member'] }],
                },
              },
              // BC-012: 400 duplicate unique values
              {
                id: 12,
                name: 'bc_012',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true, unique: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
              },
              // BC-013: 413 exceeds 1000 record limit
              {
                id: 13,
                name: 'bc_013',
                fields: [{ id: 1, name: 'email', type: 'email', required: true }],
              },
              // ───────── Batch Update (PATCH) steps 1-13 (ids 14-26) ─────────
              // BU-001: 200 updated=2
              {
                id: 14,
                name: 'bu_001',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true, unique: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  { id: 3, name: 'status', type: 'single-line-text' },
                  { id: 4, name: 'updated_at', type: 'updated-at' },
                ],
              },
              // BU-002: returnRecords=false
              {
                id: 15,
                name: 'bu_002',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-line-text' },
                ],
              },
              // BU-003: validation rollback (asserts bu_003 id=1 row name unchanged)
              {
                id: 16,
                name: 'bu_003',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
              },
              // BU-004: 401 unauthenticated
              {
                id: 17,
                name: 'bu_004',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              },
              // BU-005: 403 member denied (admin-only update)
              {
                id: 18,
                name: 'bu_005',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
                permissions: { update: ['admin'] },
              },
              // BU-006: 403 viewer denied
              {
                id: 19,
                name: 'bu_006',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
              // BU-007: 403 member cannot update protected salary
              {
                id: 20,
                name: 'bu_007',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'salary', type: 'currency', currency: 'USD' },
                ],
                permissions: {
                  fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
                },
              },
              // BU-008: 400 cannot update readonly created_at
              {
                id: 21,
                name: 'bu_008',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'created_at', type: 'created-at' },
                ],
              },
              // BU-009: protected salary filtered from response
              {
                id: 22,
                name: 'bu_009',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
                ],
              },
              // BU-010: admin sees all fields
              {
                id: 23,
                name: 'bu_010',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'salary', type: 'currency', currency: 'USD' },
                ],
              },
              // BU-011: combined permissions across records
              {
                id: 24,
                name: 'bu_011',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
                ],
              },
              // BU-012: only found records updated
              {
                id: 25,
                name: 'bu_012',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              },
              // BU-013: exclude unreadable salary from response
              {
                id: 26,
                name: 'bu_013',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'salary', type: 'currency', currency: 'USD' },
                ],
              },
              // ───────── All-or-nothing (POST-036, PATCH-021, POST-037) ─────────
              ...ATOMIC_TABLES,
              // ───────── Set-based batch update (PATCH-023) ─────────
              ...BACKLOG_APP.tables,
              // ───────── Batch create into computed fields (POST-044) ─────────
              ...ORDER_LINES_APP.tables,
            ],
          },
          // Short rate-limit window so 26 sequential sign-ups don't trip
          // the 20/window limit on sign-in/sign-up endpoints. The query
          // count is reported for the PATCH-023 step.
          { rateLimitWindowSeconds: 1, env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }
        )
      })

      // ───────────────────────── Batch Create ─────────────────────────

      await test.step('API-TABLES-RECORDS-BATCH-POST-001: returns 201 with created=3 and records array', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bc001@example.com' })
        const response = await request.post('/api/tables/1/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { email: 'a@example.com', name: 'A' } },
              { fields: { email: 'b@example.com', name: 'B' } },
              { fields: { email: 'c@example.com', name: 'C' } },
            ],
            returnRecords: true,
          },
        })
        expect(response.status()).toBe(201)
        const data = await response.json()
        expect(data.created).toBe(3)
        expect(data.records).toHaveLength(3)
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-002: returnRecords=false yields no records array', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bc002@example.com' })
        const response = await request.post('/api/tables/2/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { email: 'u1@example.com', name: 'User One' } },
              { fields: { email: 'u2@example.com', name: 'User Two' } },
            ],
            returnRecords: false,
          },
        })
        expect(response.status()).toBe(201)
        const data = await response.json()
        expect(data.created).toBe(2)
        expect(data).not.toHaveProperty('records')
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-003: validation error rolls back the batch', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bc003@example.com' })
        const response = await request.post('/api/tables/3/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { email: 'valid@example.com', name: 'Valid' } },
              { fields: { name: 'Invalid' } },
            ],
          },
        })
        expect(response.status()).toBe(400)
        const count = await executeQuery(`SELECT COUNT(*) as count FROM bc_003`)
        expect(count.rows[0].count).toBe('0')
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-004: unauthenticated request returns 401', async () => {
        await signOut().catch(() => {})
        // No auth fixture invocation
        const response = await request.post('/api/tables/4/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ fields: { name: 'Alice' } }] },
        })
        expect(response.status()).toBe(401)
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-005: member without create permission is denied (404 S1)', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedMember({ name: 'Member', email: 'member-bc005@example.com' })
        const response = await request.post('/api/tables/5/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ fields: { name: 'P1' } }, { fields: { name: 'P2' } }] },
        })
        // S1: anti-enumeration
        expect(response.status()).toBe(404)
        const data = await response.json()
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-006: viewer is denied (404 S1)', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedViewer({ name: 'Viewer', email: 'viewer-bc006@example.com' })
        const response = await request.post('/api/tables/6/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ fields: { title: 'Doc 1' } }, { fields: { title: 'Doc 2' } }] },
        })
        // S1: anti-enumeration
        expect(response.status()).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-007: member cannot write protected field (404 S1)', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedMember({ name: 'Member', email: 'member-bc007@example.com' })
        const response = await request.post('/api/tables/7/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ fields: { salary: 85_000 } }, { fields: { salary: 90_000 } }] },
        })
        // S1: anti-enumeration
        expect(response.status()).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-008: cannot write readonly field', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedAdmin({ name: 'Admin', email: 'admin-bc008@example.com' })
        const response = await request.post('/api/tables/8/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ fields: { id: 999, name: 'Alice' } }] },
        })
        expect(response.status()).toBe(400)
        const data = await response.json()
        expect(data.code).toBe('VALIDATION_ERROR')
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-009: protected fields filtered from response', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedMember({ name: 'Member', email: 'member-bc009@example.com' })
        const response = await request.post('/api/tables/9/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { name: 'Alice', email: 'a@example.com', salary: 80_000 } },
              { fields: { name: 'Bob', email: 'b@example.com', salary: 85_000 } },
            ],
            returnRecords: true,
          },
        })
        expect(response.status()).toBe(201)
        const data = await response.json()
        expect(data.records[0].fields).not.toHaveProperty('salary')
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-010: admin sees all fields', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedAdmin({ name: 'Admin', email: 'admin-bc010@example.com' })
        const response = await request.post('/api/tables/10/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { name: 'Charlie', salary: 130_000 } },
              { fields: { name: 'Diana', salary: 95_000 } },
            ],
            returnRecords: true,
          },
        })
        expect(response.status()).toBe(201)
        const data = await response.json()
        expect(data.records[0].fields.salary).toBe(130_000)
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-011: combined permissions across records', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedMember({ name: 'Member', email: 'member-bc011@example.com' })
        const response = await request.post('/api/tables/11/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { name: 'A', email: 'a@example.com', salary: 80_000 } },
              { fields: { name: 'B', email: 'b@example.com', salary: 85_000 } },
              { fields: { name: 'C', email: 'c@example.com', salary: 70_000 } },
            ],
            returnRecords: true,
          },
        })
        expect(response.status()).toBe(201)
        const data = await response.json()
        expect(data.created).toBe(3)
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-012: duplicate unique field values conflict', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bc012@example.com' })
        const response = await request.post('/api/tables/12/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { email: 'dup@example.com', name: 'One' } },
              { fields: { email: 'dup@example.com', name: 'Two' } },
            ],
          },
        })
        expect(response.status()).toBe(409)
        expect((await response.json()).code).toBe('CONFLICT')
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-013: exceeding 1000 record limit returns 413', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bc013@example.com' })
        const records = Array.from({ length: 1001 }, (_, i) => ({
          fields: { email: `user${i}@example.com` },
        }))
        const response = await request.post('/api/tables/13/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records },
        })
        expect(response.status()).toBe(413)
        await expect413PayloadTooLarge(response, {
          errorMessage: 'Batch size exceeds maximum of 1000 records',
        })
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-026: a non-JSON body returns the canonical 400, not a 500', async () => {
        // Reuses `bc_013` and the session established by the step above: this
        // step is about the BODY, and re-proving auth would only widen what a
        // failure here could mean. The single valid create below is the control
        // that the route still works for this caller on this table.
        const ok = await request.post('/api/tables/13/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ fields: { email: 'bc026@example.com' } }] },
        })
        expect(ok.status()).toBe(201)

        // The malformed body MUST be a `Buffer`. Playwright JSON-serialises a
        // plain string under a JSON content-type, putting VALID JSON on the wire
        // — which answers 400 'Validation failed' from the schema instead, the
        // right status for the wrong reason.
        const response = await request.post('/api/tables/13/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: Buffer.from('{"records": ['),
        })
        expect(response.status()).toBe(400)
        const body = decodeOrThrow(validationErrorResponseSchema)(await response.json())
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.message).toBe('Invalid JSON body')
        expect(body.errors.map((e) => e.field)).toContain('body')
      })

      // ───────────────────────── Batch Update ─────────────────────────

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-001: returns 200 with updated=2 and records array', async () => {
        await executeQuery(`
          INSERT INTO bu_001 (id, email, name, status) VALUES
            (1, 'john@example.com', 'John', 'active'),
            (2, 'jane@example.com', 'Jane', 'active')
        `)
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bu001@example.com' })
        const response = await request.patch('/api/tables/14/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { id: 1, fields: { status: 'inactive' } },
              { id: 2, fields: { email: 'jane.smith@example.com' } },
            ],
            returnRecords: true,
          },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.updated).toBe(2)
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-002: returnRecords=false yields no records array', async () => {
        await executeQuery(`
          INSERT INTO bu_002 (id, name, status) VALUES
            (1, 'User One', 'active'),
            (2, 'User Two', 'active')
        `)
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bu002@example.com' })
        const response = await request.patch('/api/tables/15/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { id: 1, fields: { status: 'inactive' } },
              { id: 2, fields: { status: 'inactive' } },
            ],
            returnRecords: false,
          },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.updated).toBe(2)
        expect(data).not.toHaveProperty('records')
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-003: validation error rolls back the batch', async () => {
        await executeQuery(`
          INSERT INTO bu_003 (id, email, name) VALUES
            (1, 'u1@example.com', 'User One'),
            (2, 'u2@example.com', 'User Two')
        `)
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bu003@example.com' })
        const response = await request.patch('/api/tables/16/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { id: 1, fields: { name: 'Updated One' } },
              { id: 2, fields: { email: null } },
            ],
          },
        })
        expect(response.status()).toBe(400)
        const result = await executeQuery(`SELECT name FROM bu_003 WHERE id=1`)
        expect(result.rows[0].name).toBe('User One')
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-004: unauthenticated request returns 401', async () => {
        await executeQuery(`INSERT INTO bu_004 (id, name) VALUES (1, 'Alice')`)
        await signOut().catch(() => {})
        const response = await request.patch('/api/tables/17/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ id: 1, fields: { name: 'Updated Alice' } }] },
        })
        expect(response.status()).toBe(401)
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-005: member without update permission is denied (404 S1)', async () => {
        await executeQuery(`INSERT INTO bu_005 (id, name) VALUES (1, 'Project Alpha')`)
        await signOut().catch(() => {})
        await createAuthenticatedMember({ name: 'Member', email: 'member-bu005@example.com' })
        const response = await request.patch('/api/tables/18/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ id: 1, fields: { name: 'Updated' } }] },
        })
        // S1: anti-enumeration
        expect(response.status()).toBe(404)
        const data = await response.json()
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-006: viewer is denied (404 S1)', async () => {
        await executeQuery(`INSERT INTO bu_006 (id, title) VALUES (1, 'Doc 1')`)
        await signOut().catch(() => {})
        await createAuthenticatedViewer({ name: 'Viewer', email: 'viewer-bu006@example.com' })
        const response = await request.patch('/api/tables/19/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ id: 1, fields: { title: 'Updated' } }] },
        })
        // S1: anti-enumeration
        expect(response.status()).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-007: member cannot update protected field (404 S1)', async () => {
        await executeQuery(`
          INSERT INTO bu_007 (id, name, salary) VALUES
            (1, 'Alice', 75000),
            (2, 'Bob', 80000)
        `)
        await signOut().catch(() => {})
        await createAuthenticatedMember({ name: 'Member', email: 'member-bu007@example.com' })
        const response = await request.patch('/api/tables/20/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { id: 1, fields: { salary: 85_000 } },
              { id: 2, fields: { salary: 90_000 } },
            ],
          },
        })
        // S1: anti-enumeration
        expect(response.status()).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-008: cannot update readonly field', async () => {
        await executeQuery(`INSERT INTO bu_008 (id, title) VALUES (1, 'Task 1')`)
        await signOut().catch(() => {})
        await createAuthenticatedAdmin({ name: 'Admin', email: 'admin-bu008@example.com' })
        const response = await request.patch('/api/tables/21/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ id: 1, fields: { created_at: '2025-01-01T00:00:00Z' } }] },
        })
        expect(response.status()).toBe(400)
        const data = await response.json()
        expect(data.code).toBe('VALIDATION_ERROR')
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-009: protected fields filtered from response', async () => {
        await executeQuery(`
          INSERT INTO bu_009 (id, name, email, salary) VALUES
            (1, 'Alice', 'alice@example.com', 75000),
            (2, 'Bob', 'bob@example.com', 80000)
        `)
        await signOut().catch(() => {})
        await createAuthenticatedMember({ name: 'Member', email: 'member-bu009@example.com' })
        const response = await request.patch('/api/tables/22/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { id: 1, fields: { name: 'Alice Updated', salary: 80_000 } },
              { id: 2, fields: { name: 'Bob Updated', salary: 85_000 } },
            ],
            returnRecords: true,
          },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields).not.toHaveProperty('salary')
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-010: admin sees all fields', async () => {
        await executeQuery(`
          INSERT INTO bu_010 (id, name, salary) VALUES
            (1, 'Charlie', 120000),
            (2, 'Diana', 95000)
        `)
        await signOut().catch(() => {})
        await createAuthenticatedAdmin({ name: 'Admin', email: 'admin-bu010@example.com' })
        const response = await request.patch('/api/tables/23/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { id: 1, fields: { salary: 130_000 } },
              { id: 2, fields: { salary: 100_000 } },
            ],
            returnRecords: true,
          },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.salary).toBe(130_000)
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-011: combined permissions across records', async () => {
        await executeQuery(`
          INSERT INTO bu_011 (id, name, email, salary) VALUES
            (1, 'Alice', 'alice@example.com', 75000),
            (2, 'Bob', 'bob@example.com', 80000)
        `)
        await signOut().catch(() => {})
        await createAuthenticatedMember({ name: 'Member', email: 'member-bu011@example.com' })
        const response = await request.patch('/api/tables/24/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { id: 1, fields: { name: 'Alice Updated', salary: 80_000 } },
              { id: 2, fields: { email: 'bob.updated@example.com', salary: 85_000 } },
            ],
            returnRecords: true,
          },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.updated).toBe(2)
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-012: update only found records', async () => {
        await executeQuery(`INSERT INTO bu_012 (id, name) VALUES (1, 'User One')`)
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-bu012@example.com' })
        const response = await request.patch('/api/tables/25/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { id: 1, fields: { name: 'Updated One' } },
              { id: 999, fields: { name: 'Non-existent' } },
            ],
          },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.updated).toBe(1)
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-013: exclude unreadable fields from response', async () => {
        await executeQuery(`INSERT INTO bu_013 (id, name, salary) VALUES (1, 'David', 72000)`)
        await signOut().catch(() => {})
        await createAuthenticatedMember({ name: 'Member', email: 'member-bu013@example.com' })
        const response = await request.patch('/api/tables/26/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [{ id: 1, fields: { name: 'David Updated' } }],
            returnRecords: true,
          },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields).not.toHaveProperty('salary')
      })

      // ───────────────── All-or-nothing, on PostgreSQL ─────────────────
      // The same three steps run again on SQLite after the reboot below.

      await test.step('Setup: sign in and seed the contacts the PostgreSQL all-or-nothing edit step renames', async () => {
        await seedAtomicEditContacts(executeQuery)
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Importer', email: 'importer-pg@example.com' })
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-036: a batch create whose last record collides on a unique field stores none of the batch (PostgreSQL)', async () => {
        await expectLateCollisionImportStoresNothing(request, executeQuery)
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-021: a batch update whose last record collides on a unique field changes none of the records (PostgreSQL)', async () => {
        await expectLateCollisionEditChangesNothing(request, executeQuery)
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-037: a batch create of the maximum size whose last record collides stores none of its records (PostgreSQL)', async () => {
        await expectFullSizeImportStoresNothing(request, executeQuery)
      })

      // A batch update of a hundred records stays set-based
      await test.step('API-RECORDS-BATCH-OPERATIONS-CREATE-UPDATE-REGRESSION-2: a batch update stays set-based at the size limit, on every engine — seed the backlog (PostgreSQL)', async () => {
        await seedBacklog(executeQuery)
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-023: 100 records cost what 10 cost, within the bound (PostgreSQL)', async () => {
        await expectSetBasedTriage(request)
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-044: a batch create of 100 records into a lookup and a formula answers their computed values and costs what 10 cost (PostgreSQL)', async () => {
        await expectSetBasedImport(request, executeQuery)
      })

      // ─────────────────────────────────────────────────────────────────────
      // The SQLite steps run LAST because they cannot share the unioned
      // Postgres server: the engine IS the assertion.
      //
      // POST-014: SQLite words a constraint violation in its own way, so the
      // answer that names no physical table or column (rule S4) has to be
      // asserted on SQLite: the unioned Postgres server above says nothing
      // about it.
      //
      // POST-036 / PATCH-021 / POST-037: all-or-nothing is promised on both engines, and SQLite's
      // driver transaction is synchronous, so it is asserted there on its own.
      // ─────────────────────────────────────────────────────────────────────
      await test.step('Setup: reboot on SQLite with the tables of the SQLite-only and all-or-nothing steps', async () => {
        await signOut().catch(() => {})
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'bc_014',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
              },
              ...ATOMIC_TABLES,
              ...BACKLOG_APP.tables,
              ...ORDER_LINES_APP.tables,
            ],
          },
          { databaseEngine: 'sqlite', env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }
        )
        await seedAtomicEditContacts(executeQuery)
        await seedBacklog(executeQuery)
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-014: a validation error reveals no database internals', async () => {
        await createAuthenticatedUser({ name: 'User', email: 'user-bc014@example.com' })

        // WHEN: a batch create omits the required column
        const response = await request.post('/api/tables/1/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ fields: { name: 'Missing Email' } }] },
        })

        // THEN: still a 400
        expect(response.status()).toBe(400)

        // AND: the body carries no database internals
        const body = JSON.stringify(await response.json())
        expect(body).not.toMatch(/constraint failed|relation|violates|SQLSTATE/i)
        expect(body).not.toContain('bc_014.email')
      })

      // ───────────────── All-or-nothing, on SQLite ─────────────────

      await test.step('API-TABLES-RECORDS-BATCH-POST-036: a batch create whose last record collides on a unique field stores none of the batch (SQLite)', async () => {
        await expectLateCollisionImportStoresNothing(request, executeQuery)
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-021: a batch update whose last record collides on a unique field changes none of the records (SQLite)', async () => {
        await expectLateCollisionEditChangesNothing(request, executeQuery)
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-037: a batch create of the maximum size whose last record collides stores none of its records (SQLite)', async () => {
        await expectFullSizeImportStoresNothing(request, executeQuery)
      })

      await test.step('API-TABLES-RECORDS-BATCH-PATCH-023: 100 records cost what 10 cost, within the bound (SQLite)', async () => {
        await expectSetBasedTriage(request)
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-044: a batch create of 100 records into a lookup and a formula answers their computed values and costs what 10 cost (SQLite)', async () => {
        await expectSetBasedImport(request, executeQuery)
      })
    }
  )
})

/**
 * The tables the regression's all-or-nothing steps write to, booted on BOTH
 * engines — each step on its own table, so one step's rollback cannot be
 * confused with another's rows.
 */
const ATOMIC_TABLES = [
  {
    id: 27,
    name: 'atomic_import',
    fields: [
      { id: 1, name: 'email', type: 'email', required: true, unique: true },
      { id: 2, name: 'name', type: 'single-line-text' },
    ],
  },
  {
    id: 28,
    name: 'atomic_edit',
    fields: [
      { id: 1, name: 'email', type: 'email', required: true, unique: true },
      { id: 2, name: 'name', type: 'single-line-text' },
    ],
  },
  {
    id: 29,
    name: 'atomic_tickets',
    fields: [
      { id: 1, name: 'code', type: 'single-line-text', required: true, unique: true },
      { id: 2, name: 'title', type: 'single-line-text' },
    ],
  },
] as const

/** The two contacts the all-or-nothing edit step renames, seeded once per engine. */
const seedAtomicEditContacts = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  await executeQuery(`
    INSERT INTO atomic_edit (id, email, name) VALUES
      (101, 'ada@example.com', 'Ada Lovelace'),
      (102, 'grace@example.com', 'Grace Hopper')
  `)
}

/** BATCH-POST-036 as a regression step: an import failing on its third record keeps none. */
const expectLateCollisionImportStoresNothing = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const response = await request.post('/api/tables/27/records/batch', {
    headers: { 'Content-Type': 'application/json' },
    data: {
      records: [
        { fields: { email: 'ada@example.com', name: 'Ada Lovelace' } },
        { fields: { email: 'grace@example.com', name: 'Grace Hopper' } },
        { fields: { email: 'ada@example.com', name: 'Ada (duplicate row)' } },
      ],
    },
  })
  expect(response.status()).toBe(409)
  const stored = await executeQuery('SELECT email FROM atomic_import ORDER BY email')
  expect(stored.rows).toEqual([])

  const retry = await request.post('/api/tables/27/records/batch', {
    headers: { 'Content-Type': 'application/json' },
    data: {
      records: [
        { fields: { email: 'ada@example.com', name: 'Ada Lovelace' } },
        { fields: { email: 'grace@example.com', name: 'Grace Hopper' } },
      ],
    },
  })
  expect(retry.status()).toBe(201)
  const afterRetry = await executeQuery('SELECT email FROM atomic_import ORDER BY email')
  expect(afterRetry.rows.map((row) => row.email)).toEqual(['ada@example.com', 'grace@example.com'])
}

/** BATCH-PATCH-021 as a regression step: an edit failing on its second record changes neither. */
const expectLateCollisionEditChangesNothing = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const response = await request.patch('/api/tables/28/records/batch', {
    headers: { 'Content-Type': 'application/json' },
    data: {
      records: [
        { id: 101, fields: { name: 'Augusta Ada King' } },
        { id: 102, fields: { email: 'ada@example.com' } },
      ],
    },
  })
  expect(response.status()).toBe(409)
  const stored = await executeQuery('SELECT id, email, name FROM atomic_edit ORDER BY id')
  expect(
    stored.rows.map((row) => ({ id: Number(row.id), email: row.email, name: row.name }))
  ).toEqual([
    { id: 101, email: 'ada@example.com', name: 'Ada Lovelace' },
    { id: 102, email: 'grace@example.com', name: 'Grace Hopper' },
  ])

  const renameOnly = await request.patch('/api/tables/28/records/batch', {
    headers: { 'Content-Type': 'application/json' },
    data: { records: [{ id: 101, fields: { name: 'Augusta Ada King' } }] },
  })
  expect(renameOnly.status()).toBe(200)
  const renamed = await executeQuery('SELECT name FROM atomic_edit WHERE id = 101')
  expect(renamed.rows[0].name).toBe('Augusta Ada King')
}

/** BATCH-POST-037 as a regression step: a 1000-record import failing on its last row keeps none. */
const expectFullSizeImportStoresNothing = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const response = await request.post('/api/tables/29/records/batch', {
    headers: { 'Content-Type': 'application/json' },
    data: { records: importThatFailsOnItsLastRow() },
    timeout: IMPORT_REQUEST_TIMEOUT_MS,
  })
  expect(response.status()).toBe(409)
  const stored = await executeQuery('SELECT COUNT(*) AS count FROM atomic_tickets')
  expect(Number(stored.rows[0].count)).toBe(0)

  const retry = await request.post('/api/tables/29/records/batch', {
    headers: { 'Content-Type': 'application/json' },
    data: { records: importThatFailsOnItsLastRow().slice(0, IMPORT_SIZE - 1) },
    timeout: IMPORT_REQUEST_TIMEOUT_MS,
  })
  expect(retry.status()).toBe(201)
  const afterRetry = await executeQuery('SELECT COUNT(*) AS count FROM atomic_tickets')
  expect(Number(afterRetry.rows[0].count)).toBe(IMPORT_SIZE - 1)
}

/** The most records one batch may carry, so the longest transaction the API allows. */
const IMPORT_SIZE = 1000

/**
 * A full-size import is the slowest request the API allows, and under a parallel run it can brush
 * the default 10 s request timeout. It gets its own, so a loaded machine slows the step down
 * instead of failing it.
 */
const IMPORT_REQUEST_TIMEOUT_MS = 60_000

/** Ticket N of an import, numbered from 1. */
const importedTicket = (index: number) => ({
  fields: {
    code: `TCK-${String(index + 1).padStart(4, '0')}`,
    title: `Imported ticket ${index + 1}`,
  },
})

/** A full-size import whose LAST ticket repeats the first code, so 999 rows are written first. */
const importThatFailsOnItsLastRow = (): readonly { fields: Record<string, string> }[] => [
  ...Array.from({ length: IMPORT_SIZE - 1 }, (_, index) => importedTicket(index)),
  {
    fields: { code: 'TCK-0001', title: `Imported ticket ${IMPORT_SIZE} (repeats TCK-0001)` },
  },
]

/**
 * A batch write is all-or-nothing on EVERY engine, the default one included.
 *
 * The rollback criteria above (BATCH-POST-003, -012, BATCH-PATCH-003) run on
 * PostgreSQL, the fixture default, and a failure there rolls the whole batch
 * back. SQLite is the engine a fresh install runs, and its driver's transaction is synchronous, so
 * the promise is asserted there as well.
 *
 * Each case fails LATE on purpose — the colliding record comes last — so that
 * the earlier records have really been written when the failure arrives. A
 * batch refused before its first write would pass here on any engine and prove
 * nothing.
 *
 * BATCH-POST-037 holds the same promise at the size limit: a 1000-record
 * import that fails on its last row, so the transaction carries the most writes
 * the API lets one request make before it is rolled back.
 *
 * What these specs do NOT cover is isolation — that a transaction left open on
 * SQLite's single shared connection cannot capture another request's write.
 * It cannot be tested from outside the server: the batch handler runs from its route match to its
 * rollback without yielding to the network, so no other request even starts while the transaction
 * is open. A black-box spec of it passes whether or not the engine is isolated. The guarantee is
 * held by the unit tests of the connection gate instead
 * (`src/infrastructure/database/transaction.test.ts`).
 *
 * Wrapped in `eachDialect` because the contract is the same on both engines. Their regression steps
 * live in the file's single `@regression` test, which runs them once per engine (on the unioned
 * PostgreSQL server, then after its reboot on SQLite).
 */
eachDialect(
  'US-RECORDS-API-BATCH-OPERATIONS-CREATE-UPDATE: batch writes are all-or-nothing',
  (dialect) => {
    test(
      'API-TABLES-RECORDS-BATCH-POST-036: a batch create whose last record collides on a unique field stores none of the batch',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: A contacts table whose email must be unique, on the engine under test
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 36,
                name: 'contacts',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true, unique: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        // WHEN: An import of three contacts arrives in which the THIRD repeats the
        // first one's email, so two records are written before the collision
        const response = await request.post('/api/tables/36/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { email: 'ada@example.com', name: 'Ada Lovelace' } },
              { fields: { email: 'grace@example.com', name: 'Grace Hopper' } },
              { fields: { email: 'ada@example.com', name: 'Ada (duplicate row)' } },
            ],
          },
        })

        // THEN: The batch is refused as a conflict
        expect(response.status()).toBe(409)

        // AND: Not one of its records was kept — not Ada, not Grace
        const stored = await executeQuery('SELECT email FROM contacts ORDER BY email')
        expect(stored.rows).toEqual([])

        // AND (control): the same import without the duplicate row is accepted in
        // full, so the empty table above is the rollback and not a table that
        // refuses these records for some other reason
        const retry = await request.post('/api/tables/36/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { email: 'ada@example.com', name: 'Ada Lovelace' } },
              { fields: { email: 'grace@example.com', name: 'Grace Hopper' } },
            ],
          },
        })
        expect(retry.status()).toBe(201)
        const afterRetry = await executeQuery('SELECT email FROM contacts ORDER BY email')
        expect(afterRetry.rows.map((row) => row.email)).toEqual([
          'ada@example.com',
          'grace@example.com',
        ])
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-021: a batch update whose last record collides on a unique field changes none of the records',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Two existing contacts in a table whose email must be unique
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 37,
                name: 'contacts',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true, unique: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await executeQuery(`
        INSERT INTO contacts (id, email, name) VALUES
          (101, 'ada@example.com', 'Ada Lovelace'),
          (102, 'grace@example.com', 'Grace Hopper')
      `)
        await createAuthenticatedUser()

        // WHEN: A batch renames the first contact, then gives the second one the
        // first one's email — the rename is written before the collision
        const response = await request.patch('/api/tables/37/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { id: 101, fields: { name: 'Augusta Ada King' } },
              { id: 102, fields: { email: 'ada@example.com' } },
            ],
          },
        })

        // THEN: The batch is refused as a conflict
        expect(response.status()).toBe(409)

        // AND: Both contacts read exactly as they did before the request — the
        // rename of the first one was undone with the rest of the batch
        const stored = await executeQuery('SELECT id, email, name FROM contacts ORDER BY id')
        expect(
          stored.rows.map((row) => ({ id: Number(row.id), email: row.email, name: row.name }))
        ).toEqual([
          { id: 101, email: 'ada@example.com', name: 'Ada Lovelace' },
          { id: 102, email: 'grace@example.com', name: 'Grace Hopper' },
        ])

        // AND (control): the rename alone is accepted, so the unchanged name above
        // is the rollback and not an update this caller may not make
        const renameOnly = await request.patch('/api/tables/37/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ id: 101, fields: { name: 'Augusta Ada King' } }] },
        })
        expect(renameOnly.status()).toBe(200)
        const renamed = await executeQuery('SELECT name FROM contacts WHERE id = 101')
        expect(renamed.rows[0].name).toBe('Augusta Ada King')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-037: a batch create of the maximum size whose last record collides stores none of its records',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        test.setTimeout(120_000)

        // GIVEN: A tickets table whose code must be unique, on the engine under test
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 38,
                name: 'tickets',
                fields: [
                  { id: 1, name: 'code', type: 'single-line-text', required: true, unique: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        // WHEN: An import of 1000 tickets — the most one batch may carry — arrives
        // in which the LAST ticket repeats the first code, so 999 tickets are
        // written before the collision
        const response = await request.post('/api/tables/38/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: importThatFailsOnItsLastRow() },
          timeout: IMPORT_REQUEST_TIMEOUT_MS,
        })

        // THEN: The import is refused as a conflict
        expect(response.status()).toBe(409)

        // AND: Not one of its 999 written tickets was kept
        const stored = await executeQuery('SELECT COUNT(*) AS count FROM tickets')
        expect(Number(stored.rows[0].count)).toBe(0)

        // AND (control): the same import without its last ticket is accepted in
        // full, so the empty table above is the rollback and not a table that
        // refuses these tickets for some other reason
        const retry = await request.post('/api/tables/38/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: importThatFailsOnItsLastRow().slice(0, IMPORT_SIZE - 1) },
          timeout: IMPORT_REQUEST_TIMEOUT_MS,
        })
        expect(retry.status()).toBe(201)
        const afterRetry = await executeQuery('SELECT COUNT(*) AS count FROM tickets')
        expect(Number(afterRetry.rows[0].count)).toBe(IMPORT_SIZE - 1)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-023: a batch update of 100 records, the most one batch may carry, costs the same bounded number of database statements as a batch of 10',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a backlog of 100 open tasks, on the engine under test, served
        // by a process that reports how many statements each request issues
        await startServerWithSchema(BACKLOG_APP, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await createAuthenticatedUser()
        await seedBacklog(executeQuery)

        // A one-task batch first: it burns the per-process warm-up, and it is the
        // floor the larger batches are measured against.
        const single = await triageBatch(request, 1)
        expect(single.response.status()).toBe(200)

        // WHEN: a triage pass moves 10 tasks to "in progress", then all 100
        const ten = await triageBatch(request, 10)
        const hundred = await triageBatch(request, BACKLOG_SIZE)

        // THEN: both batches really wrote every record they named — the
        // comparison below is between two batches doing their whole job
        expect(ten.response.status()).toBe(200)
        expect(ten.updated).toBe(10)
        expect(hundred.response.status()).toBe(200)
        expect(hundred.updated).toBe(BACKLOG_SIZE)
        const stored = await executeQuery(
          "SELECT COUNT(*) AS count FROM backlog WHERE status = 'in progress' AND priority = 2"
        )
        expect(Number(stored.rows[0].count)).toBe(BACKLOG_SIZE)

        // AND: a hundred records cost exactly what ten cost. Updating one record at a time would
        // cost four to five statements per record.
        expect(
          hundred.statements,
          `a 100-record batch issued ${hundred.statements} statements against ${ten.statements} for 10; ` +
            'a difference means the batch writes record by record'
        ).toBe(ten.statements)

        // AND: the batch's own work — everything above what a one-record batch
        // spends on the session, the role and the catalog — stays within its
        // stated bound
        expect(
          hundred.statements - single.statements,
          `a 100-record batch issued ${hundred.statements - single.statements} statements more than a ` +
            `1-record batch; the bound is ${BATCH_UPDATE_EXTRA_STATEMENTS}`
        ).toBeLessThanOrEqual(BATCH_UPDATE_EXTRA_STATEMENTS)
        expect(
          hundred.statements,
          `a 100-record batch issued ${hundred.statements} statements; the ceiling is ${BATCH_UPDATE_STATEMENT_CEILING}`
        ).toBeLessThanOrEqual(BATCH_UPDATE_STATEMENT_CEILING)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-044: a batch create of 100 records into a table with a lookup and a formula answers each record with its computed values and costs the same number of database statements as a batch of 10',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a workshop's order lines, each naming its customer and showing
        // the customer's name (a lookup) and its line total (a formula), on the
        // engine under test, served by a process that reports how many
        // statements each request issues
        await startServerWithSchema(ORDER_LINES_APP, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await createAuthenticatedUser()
        await executeQuery(
          "INSERT INTO customers (id, name) VALUES (1, 'Harbour Chandlery'), (2, 'Lena Varga')"
        )

        // A one-line batch first: it burns the per-process warm-up
        const single = await importOrderLines(request, 1)
        expect(single.response.status()).toBe(201)

        // WHEN: the clerk imports 10 order lines, then 100
        const ten = await importOrderLines(request, 10)
        const hundred = await importOrderLines(request, BACKLOG_SIZE)

        // THEN: every line of both imports is stored and answered with its
        // computed values: the customer's name and the line total
        expect(ten.response.status()).toBe(201)
        expect(hundred.response.status()).toBe(201)
        expect(hundred.records).toHaveLength(BACKLOG_SIZE)
        expect(hundred.records[0]?.fields?.customer_name).toBe('Harbour Chandlery')
        expect(Number(hundred.records[0]?.fields?.line_total)).toBe(3)
        expect(hundred.records[99]?.fields?.customer_name).toBe('Lena Varga')
        expect(Number(hundred.records[99]?.fields?.line_total)).toBe(300)
        const stored = await executeQuery('SELECT COUNT(*) AS count FROM order_lines')
        expect(Number(stored.rows[0].count)).toBe(1 + 10 + BACKLOG_SIZE)

        // AND: a hundred lines cost exactly what ten cost: computing the
        // lookup and the formula of each answered line does not add statements
        // line by line
        expect(
          hundred.statements,
          `a 100-line import issued ${hundred.statements} statements against ${ten.statements} for 10; ` +
            'a difference means the computed values are read or written line by line'
        ).toBe(ten.statements)
      }
    )
  }
)

/**
 * A workshop's order lines: each names a customer (a link), shows the
 * customer's name (a lookup) and its total (a formula).
 */
const ORDER_LINES_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 41,
      name: 'customers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
    },
    {
      id: 42,
      name: 'order_lines',
      fields: [
        { id: 1, name: 'item', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'customer',
          type: 'relationship',
          relatedTable: 'customers',
          relationType: 'many-to-one',
        },
        {
          id: 3,
          name: 'customer_name',
          type: 'lookup',
          relationshipField: 'customer',
          relatedField: 'name',
        },
        { id: 4, name: 'quantity', type: 'integer' },
        { id: 5, name: 'unit_price', type: 'integer' },
        { id: 6, name: 'line_total', type: 'formula', formula: 'quantity * unit_price' },
      ],
    },
  ],
} as const

/**
 * Import `size` order lines in one batch, the first half for the chandlery and
 * the rest for Lena Varga, line `i` ordering `i + 1` items at 3 each, and
 * report what it answered and how many statements it cost.
 */
const importOrderLines = async (
  request: APIRequestContext,
  size: number
): Promise<{
  readonly response: Awaited<ReturnType<APIRequestContext['post']>>
  readonly records: ReadonlyArray<{ readonly fields?: Record<string, unknown> }>
  readonly statements: number
}> => {
  const response = await request.post('/api/tables/42/records/batch', {
    headers: { 'Content-Type': 'application/json' },
    data: {
      records: Array.from({ length: size }, (_, i) => ({
        fields: {
          item: `Storm lantern ${i + 1}`,
          customer: i < size / 2 ? 1 : 2,
          quantity: i + 1,
          unit_price: 3,
        },
      })),
      returnRecords: true,
    },
    timeout: IMPORT_REQUEST_TIMEOUT_MS,
  })
  const raw = response.headers()['x-sovrium-db-queries']
  expect(
    raw,
    'X-Sovrium-Db-Queries missing — the query-count seam is not reporting, so this test proves nothing'
  ).toBeDefined()
  const body = (await response.json()) as {
    readonly records?: ReadonlyArray<{ readonly fields?: Record<string, unknown> }>
  }
  return { response, records: body.records ?? [], statements: Number(raw) }
}

/**
 * The largest batch update the API accepts — `Maximum 100 records per batch`
 * (a batch CREATE takes 1,000) — and the backlog the cost pin edits.
 */
const BACKLOG_SIZE = 100

/**
 * The bound a batch update is held to, in database statements.
 *
 * `BATCH_UPDATE_EXTRA_STATEMENTS` is the batch's OWN work: what a full batch
 * may issue beyond what a 1-record batch issues. Reading the records'
 * before-state, resolving column types, writing every record and reading the
 * rows back are each one set-based statement whatever the batch size, and the
 * activity log takes one multi-row insert — so the difference is zero for a
 * set-based write, and the bound leaves room for a chunked write (a dialect
 * whose parameter limit splits a batch into a few statements) without
 * allowing anything that grows with the batch.
 *
 * `BATCH_UPDATE_STATEMENT_CEILING` is the whole request, session and role
 * reads included: a 1-record batch takes 12 statements on PostgreSQL and 11 on SQLite, so the
 * ceiling is that floor plus the bound. Record-by-record, a full batch costs about 480.
 */
const BATCH_UPDATE_EXTRA_STATEMENTS = 8
const BATCH_UPDATE_STATEMENT_CEILING = 20

/** A team backlog: the table a triage pass edits in bulk. */
const BACKLOG_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 40,
      name: 'backlog',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'status', type: 'single-line-text' },
        { id: 3, name: 'priority', type: 'integer' },
      ],
    },
  ],
} as const

/** 100 open tasks with ids 1001 to 1100, at priority 3, in one statement. */
const seedBacklog = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  const values = Array.from(
    { length: BACKLOG_SIZE },
    (_, i) => `(${1001 + i}, 'Task ${i + 1}', 'open', 3)`
  ).join(', ')
  await executeQuery(`INSERT INTO backlog (id, title, status, priority) VALUES ${values}`)
}

/**
 * Move the first `size` backlog tasks to "in progress" at priority 2 in one
 * batch, and report what it answered and how many statements it cost.
 */
const triageBatch = async (
  request: APIRequestContext,
  size: number
): Promise<{
  readonly response: Awaited<ReturnType<APIRequestContext['patch']>>
  readonly updated: number
  readonly statements: number
}> => {
  const response = await request.patch('/api/tables/40/records/batch', {
    headers: { 'Content-Type': 'application/json' },
    data: {
      records: Array.from({ length: size }, (_, i) => ({
        id: 1001 + i,
        fields: { status: 'in progress', priority: 2 },
      })),
    },
    timeout: IMPORT_REQUEST_TIMEOUT_MS,
  })
  const raw = response.headers()['x-sovrium-db-queries']
  expect(
    raw,
    'X-Sovrium-Db-Queries missing — the query-count seam is not reporting, so this test proves nothing'
  ).toBeDefined()
  const body = (await response.json()) as { readonly updated?: number }
  return { response, updated: body.updated ?? 0, statements: Number(raw) }
}

/**
 * PATCH-023 as the regression walks it: one, ten and a hundred backlog tasks
 * triaged in turn, the hundred costing what the ten cost and staying within
 * the stated bound.
 */
const expectSetBasedTriage = async (request: APIRequestContext): Promise<void> => {
  const single = await triageBatch(request, 1)
  const ten = await triageBatch(request, 10)
  const hundred = await triageBatch(request, BACKLOG_SIZE)
  expect(hundred.updated).toBe(BACKLOG_SIZE)
  expect(hundred.statements).toBe(ten.statements)
  expect(hundred.statements - single.statements).toBeLessThanOrEqual(BATCH_UPDATE_EXTRA_STATEMENTS)
  expect(hundred.statements).toBeLessThanOrEqual(BATCH_UPDATE_STATEMENT_CEILING)
}

/**
 * BATCH-POST-044 as a regression step: an import of 100 order lines answers
 * each line with its lookup and formula, stores every line, and costs the
 * statements an import of 10 costs.
 */
const expectSetBasedImport = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  await executeQuery(
    "INSERT INTO customers (id, name) VALUES (1, 'Harbour Chandlery'), (2, 'Lena Varga')"
  )
  const single = await importOrderLines(request, 1)
  expect(single.response.status()).toBe(201)
  const ten = await importOrderLines(request, 10)
  const hundred = await importOrderLines(request, BACKLOG_SIZE)
  expect(ten.response.status()).toBe(201)
  expect(hundred.response.status()).toBe(201)
  expect(hundred.records).toHaveLength(BACKLOG_SIZE)
  expect(hundred.records[0]?.fields?.customer_name).toBe('Harbour Chandlery')
  expect(Number(hundred.records[0]?.fields?.line_total)).toBe(3)
  expect(hundred.records[99]?.fields?.customer_name).toBe('Lena Varga')
  expect(Number(hundred.records[99]?.fields?.line_total)).toBe(300)
  const stored = await executeQuery('SELECT COUNT(*) AS count FROM order_lines')
  expect(Number(stored.rows[0].count)).toBe(1 + 10 + BACKLOG_SIZE)
  expect(hundred.statements).toBe(ten.statements)
}
