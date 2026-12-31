/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

/**
 * E2E Tests for Create Record
 *
 * User story: docs/user-stories/as-developer/records-api/crud-operations.md
 *   (US-RECORDS-API-CRUD-OPERATIONS-CREATE-RECORD)
 *
 * The read half lives in get-single-record.spec.ts (US-…-GET-SINGLE-RECORD).
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression tests - Combined integration tests (coverage is collective
 *    across them): the single-server rollup carrying CREATE-001..015 and
 *    CREATE-020, a second rollup carrying the user_id round-trip steps
 *    (CREATE-021..023), and a third carrying the multi-error accumulation steps
 *    (CREATE-024..028) so the three stay independently green.
 *
 * The first rollup uses ids 1-15 for cr_001..cr_015 and id 26 for cr_020. The gap in the numbering
 * is inert — table lookup is by declared id (`app.tables.find((t) => String(t.id) === tableId)`),
 * never by position.
 */

test.describe('US-RECORDS-API-CRUD-OPERATIONS-CREATE-RECORD: Create Record', () => {
  test.describe('Create new record', () => {
    // ============================================================================
    // @spec tests (one per spec) - EXHAUSTIVE coverage
    // ============================================================================

    test(
      'API-TABLES-RECORDS-CREATE-001: should return 201 Created with record data',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: A running server with valid table
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true, unique: true },
                { id: 2, name: 'first_name', type: 'single-line-text' },
                { id: 3, name: 'last_name', type: 'single-line-text' },
              ],
            },
          ],
        })

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User creates record with valid data
        const response = await request.post('/api/tables/1/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              email: 'john.doe@example.com',
              first_name: 'John',
              last_name: 'Doe',
            },
          },
        })

        // THEN: Response should be 201 Created with record data
        expect(response.status()).toBe(201)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('id')
        expect(data.fields.email).toBe('john.doe@example.com')
        expect(data.fields.first_name).toBe('John')
        expect(data.fields.last_name).toBe('Doe')

        // Verify record exists in database
        const result = await executeQuery(`
          SELECT * FROM users WHERE email = 'john.doe@example.com'
        `)
        // THEN: assertion
        expect(result.rows).toHaveLength(1)
        expect(result.rows[0].first_name).toBe('John')
        expect(result.rows[0].last_name).toBe('Doe')
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-002: should return 404 Not Found',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A running server with valid table but attempting to access non-existent table
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 1, name: 'email', type: 'email', required: true }],
            },
          ],
        })

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User attempts to create record in non-existent table
        const response = await request.post('/api/tables/9999/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              email: 'user@example.com',
            },
          },
        })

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
      'API-TABLES-RECORDS-CREATE-003: should return 400 Bad Request with validation error',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A table with required email field
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true, unique: true },
                { id: 2, name: 'first_name', type: 'single-line-text' },
              ],
            },
          ],
        })

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User creates record without required field
        const response = await request.post('/api/tables/1/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              first_name: 'John',
            },
          },
        })

        // THEN: Response should be 400 Bad Request with validation error
        expect(response.status()).toBe(400)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.success).toBe(false)
        expect(data.message).toBe('Missing required fields')
        expect(data.code).toBe('VALIDATION_ERROR')
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-004: should return 409 Conflict',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: A table with unique email constraint and existing record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 3,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true, unique: true },
                { id: 2, name: 'first_name', type: 'single-line-text' },
              ],
            },
          ],
        })

        // Create authenticated user
        await createAuthenticatedUser()

        // Seed test data
        await executeQuery(`
          INSERT INTO users (email, first_name)
          VALUES ('existing@example.com', 'Jane')
        `)

        // WHEN: User attempts to create record with duplicate email
        const response = await request.post('/api/tables/3/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              email: 'existing@example.com',
              first_name: 'John',
            },
          },
        })

        // THEN: Response should be 409 Conflict for unique constraint violation
        expect(response.status()).toBe(409)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource already exists')
        expect(data.code).toBe('CONFLICT')

        // Verify database still contains only original record
        const result = await executeQuery(`
          SELECT COUNT(*) as count FROM users WHERE email = 'existing@example.com'
        `)
        // THEN: assertion
        expect(result.rows[0].count).toBe('1')
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-005: should return 401 Unauthorized',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema }) => {
        // GIVEN: A valid table with auth enabled
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 4,
              name: 'users',
              fields: [{ id: 1, name: 'email', type: 'email', required: true }],
            },
          ],
        })

        // WHEN: Unauthenticated user attempts to create record
        const response = await request.post('/api/tables/4/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              email: 'test@example.com',
            },
          },
        })

        // THEN: Response should be 401 Unauthorized
        expect(response.status()).toBe(401)
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-006: should return 404 for member without create permission (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A member user without create permission for the table
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 5,
              name: 'projects',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              permissions: {
                create: ['admin'], // Only admin can create
              },
            },
          ],
        })

        // Create authenticated user with default role (member)
        await createAuthenticatedUser()

        // WHEN: Member attempts to create a record
        const response = await request.post('/api/tables/5/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              name: 'New Project',
            },
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration — unauthorized create)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        // THEN: assertion
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-007: should return 201 Created with all fields',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
        // GIVEN: An admin user with write access to all fields including sensitive
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 8,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
              ],
            },
          ],
        })

        // Create user and promote to admin role via database
        const user = await createAuthenticatedUser()
        await executeQuery(`UPDATE auth.user SET role = 'admin' WHERE id = $1`, [user.user.id])
        // Re-authenticate to get session with updated role
        await signIn({ email: user.user.email, password: 'TestPassword123!' })

        // WHEN: Admin creates record with sensitive field (salary)
        const response = await request.post('/api/tables/8/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              name: 'John Doe',
              email: 'john@example.com',
              salary: 75_000,
            },
          },
        })

        // THEN: Returns 201 Created with all fields
        expect(response.status()).toBe(201)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('id')
        expect(data.fields.name).toBe('John Doe')
        expect(data.fields.email).toBe('john@example.com')
        // Currency fields are coerced to numbers in API responses (see
        // record-transformer NUMERIC_FIELD_TYPES — `currency` is in the set).
        expect(data.fields.salary).toBe(75_000)
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-008: should return 404 for write-protected field (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A member user attempting to create with write-protected field
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 9,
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
                    write: ['admin'], // Only admin can write salary
                  },
                ],
              },
            },
          ],
        })

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: Member includes salary field in create request
        const response = await request.post('/api/tables/9/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              name: 'Jane Smith',
              email: 'jane@example.com',
              salary: 85_000,
            },
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration — cannot write to protected field)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        // THEN: assertion
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-009: should return 404 for member writing protected email (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A viewer user with very limited write permissions
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 10,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
              ],
              permissions: {
                fields: [
                  {
                    field: 'email',
                    write: ['admin'], // Only admin can write email
                  },
                ],
              },
            },
          ],
        })

        // Create authenticated user with default role (member/user)
        await createAuthenticatedUser()

        // WHEN: Viewer attempts to create with write-protected fields
        const response = await request.post('/api/tables/10/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              name: 'Bob Wilson',
              email: 'bob@example.com',
            },
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        // THEN: assertion
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-010: should return 400 for readonly fields (validation)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: User attempts to set system-managed readonly fields
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 11,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'created_at', type: 'datetime', default: 'NOW()' },
              ],
            },
          ],
        })

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: Create request includes id or created_at fields
        const response = await request.post('/api/tables/11/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              id: 999,
              title: 'Important Task',
              created_at: '2025-01-01T00:00:00Z',
            },
          },
        })

        // THEN: Returns 400 Bad Request (readonly field is a validation error, not permission)
        expect(response.status()).toBe(400)

        const data = await response.json()
        // THEN: assertion
        expect(data.success).toBe(false)
        expect(data.message).toBe("Cannot write to readonly field 'id'")
        expect(data.code).toBe('VALIDATION_ERROR')
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-011: should return 404 for first forbidden field (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: Multiple fields with different write permission levels
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 12,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'phone', type: 'phone-number' },
                { id: 4, name: 'salary', type: 'decimal' },
                { id: 5, name: 'ssn', type: 'single-line-text' },
              ],
              permissions: {
                fields: [
                  {
                    field: 'salary',
                    write: ['admin'], // Only admin can write salary
                  },
                  {
                    field: 'ssn',
                    write: ['admin'], // Only admin can write ssn
                  },
                ],
              },
            },
          ],
        })

        // Create authenticated user with default role (member)
        await createAuthenticatedUser()

        // WHEN: User creates with mix of permitted and forbidden fields
        const response = await request.post('/api/tables/12/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              name: 'Alice Cooper',
              email: 'alice@example.com',
              phone: '555-0100',
              salary: 95_000,
              ssn: '000-45-6789',
            },
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration — first forbidden field encountered)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        // THEN: assertion
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-013: should return 201 with filtered fields',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: Field write restrictions and table permission all apply
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 15,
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
                    read: ['admin'], // Only admin can read salary
                    write: ['admin'], // Only admin can write salary
                  },
                ],
              },
            },
          ],
        })

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: Member creates record with only permitted fields
        const response = await request.post('/api/tables/15/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              name: 'Carol Davis',
              email: 'carol@example.com',
            },
          },
        })

        // THEN: Returns 201 Created with filtered fields (salary not included due to write restrictions)
        expect(response.status()).toBe(201)

        const data = await response.json()
        // THEN: assertion
        expect(data.fields.name).toBe('Carol Davis')
        expect(data.fields.email).toBe('carol@example.com')
        expect(data.fields).not.toHaveProperty('salary')
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-014: should use database defaults',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery }) => {
        // GIVEN: User creates record with only permitted fields
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 16,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'salary', type: 'currency', currency: 'USD', default: 50_000 },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // WHEN: Some fields are omitted due to write restrictions
        const response = await request.post('/api/tables/16/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              name: 'David Lee',
              email: 'david@example.com',
            },
          },
        })

        // THEN: Returns 201 Created with defaults/nulls for omitted fields
        expect(response.status()).toBe(201)

        const data = await response.json()
        // THEN: assertion
        expect(data.fields.name).toBe('David Lee')
        expect(data.fields.email).toBe('david@example.com')

        // Verify database has default salary value
        const result = await executeQuery(`
          SELECT salary FROM employees WHERE name = 'David Lee'
        `)
        // THEN: assertion
        expect(result.rows[0].salary).toBe('50000')
      }
    )

    // ============================================================================
    // Activity Log Tests
    // ============================================================================

    test(
      'API-TABLES-RECORDS-CREATE-015: should create an activity log entry naming the action, the actor and the record, with no field values',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Application with auth and activity logging
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 17,
              name: 'contacts',
              fields: [
                { id: 1, name: 'id', type: 'autonumber', required: true },
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'email', type: 'email', required: true },
                { id: 4, name: 'phone', type: 'phone-number' },
              ],
              primaryKey: { type: 'auto-increment', field: 'id' },
            },
          ],
        })

        const { user } = await createAuthenticatedUser({
          email: 'user@example.com',
        })

        // WHEN: User creates a new record
        const response = await request.post('/api/tables/17/records', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            fields: {
              name: 'John Doe',
              email: 'john@example.com',
              phone: '555-1234',
            },
          },
        })

        expect(response.status()).toBe(201)
        const record = await response.json()

        // THEN: Activity log entry is created with comprehensive data
        const logs = await executeQuery(`
          SELECT * FROM system.activity_logs
          WHERE table_name = 'contacts' AND action = 'create'
          ORDER BY created_at DESC
          LIMIT 1
        `)

        expect(logs.rows).toHaveLength(1)
        const log = logs.rows[0]

        // THEN: Log has correct metadata
        expect(log.action).toBe('create')
        expect(log.user_id).toBe(user.id)
        expect(log.table_id).toBe('1')
        expect(log.record_id).toBe(String(record.id))

        // THEN: No field value is copied into the entry: the record is the
        // state at creation
        expect(log.changes?.after).toBeUndefined()
        expect(log.changes?.before).toBeUndefined()
        expect(JSON.stringify(log.changes ?? null)).not.toContain('john@example.com')
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-012: validates URL format for URL fields',
      { tag: ['@spec', '@domain:records'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: a table with a URL field type
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'bookmarks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'link', type: 'url' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: creating a record with an invalid URL format in the URL field
        const invalidResponse = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Bad Link', link: 'not-a-valid-url' } },
        })

        // THEN: the server returns a validation error indicating invalid URL format
        expect(invalidResponse.status()).toBe(422)
        const errorBody = await invalidResponse.json()
        expect(errorBody.error).toBeDefined()

        // Verify a valid URL succeeds
        const validResponse = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Good Link', link: 'https://example.com/page' } },
        })
        expect(validResponse.status()).toBe(201)
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-020: required text field accepts one character and rejects only empty',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: a table whose required single-line-text field declares NO length
        // constraint — `required` is the only constraint on it. AppSchema has no
        // `minLength` option for text fields, so the ONLY contract `required` can
        // express is "a value must be supplied", never "a value must be N chars".
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'code', type: 'single-line-text', required: true },
                { id: 2, name: 'notes', type: 'single-line-text' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: a single-character value is supplied for the required field
        const oneChar = await request.post('/api/tables/1/records', {
          data: { fields: { code: 'A' } },
        })

        // THEN: it is accepted and stored verbatim. A one-character product code,
        // initial, or label is ordinary business data; nothing in the table
        // configuration asks the platform to reject it.
        expect(oneChar.status()).toBe(201)
        const created = await oneChar.json()
        expect(created.fields.code).toBe('A')

        // WHEN: a two-character value is supplied (control — a name like "Bo")
        const twoChar = await request.post('/api/tables/1/records', {
          data: { fields: { code: 'Bo' } },
        })

        // THEN: it is accepted, exactly as the one-character value was. The two
        // cases must not diverge: an operator who declared only `required` has
        // configured no boundary between them.
        expect(twoChar.status()).toBe(201)

        // WHEN: an empty string is supplied for the required field
        const empty = await request.post('/api/tables/1/records', {
          data: { fields: { code: '' } },
        })

        // THEN: it is rejected — `required` means a value must be present, and an
        // empty string supplies none. The error is field-scoped so a form can
        // render it inline, and its wording names the REQUIRED constraint the
        // operator declared rather than a length the operator never configured.
        expect(empty.status()).toBe(400)
        const emptyBody = await empty.json()
        expect(emptyBody.code).toBe('VALIDATION_ERROR')
        expect(emptyBody.field).toBe('code')
        expect(emptyBody.message).toBe('This field is required')

        // WHEN: a whitespace-only value is supplied
        const blank = await request.post('/api/tables/1/records', {
          data: { fields: { code: '   ' } },
        })

        // THEN: it is rejected on the same grounds — whitespace carries no value
        expect(blank.status()).toBe(400)
        const blankBody = await blank.json()
        expect(blankBody.field).toBe('code')
        expect(blankBody.message).toBe('This field is required')

        // WHEN: an optional field is left empty
        const optionalEmpty = await request.post('/api/tables/1/records', {
          data: { fields: { code: 'OK', notes: '' } },
        })

        // THEN: it is accepted — the emptiness rule is scoped to `required`
        expect(optionalEmpty.status()).toBe(201)
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-021: a field named user_id round-trips through create and read-back',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: an ordinary business table whose foreign key to the app's own
        // staff table is named `user_id`. Nothing about that name is reserved:
        // tenant isolation is by SCHEMA (`auth.*` / `system.*` are separate
        // Postgres schemas, see docs/architecture/patterns/
        // internal-table-naming-convention.md), precisely so "app authors can
        // create any table name without colliding". There is no RLS in the
        // engine, and the `user` field type does not auto-create a `user_id`
        // column — so a `user_id` declared here is the operator's own column
        // and nothing else.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'time_entries',
              fields: [
                { id: 1, name: 'task', type: 'single-line-text' },
                { id: 2, name: 'user_id', type: 'integer' },
                { id: 3, name: 'hours', type: 'number' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: a record is created with a value supplied for `user_id`
        const created = await request.post('/api/tables/1/records', {
          data: { fields: { task: 'Client onboarding call', user_id: 42, hours: 1.5 } },
        })

        // THEN: the write is accepted
        expect(created.status()).toBe(201)

        // THEN: the create response echoes the value that was supplied. A 201 carrying `user_id:
        // null` would look successful while the column the caller populated came back empty.
        const createdBody = await created.json()
        expect(createdBody.fields.user_id).toBe(42)
        expect(createdBody.fields.task).toBe('Client onboarding call')

        // THEN (load-bearing): reading the record back returns the value. The status code alone
        // would not say it: the round-trip is what proves the column was kept rather than silently
        // dropped on the way in.
        const readBack = await request.get(`/api/tables/1/records/${createdBody.id}`)
        expect(readBack.status()).toBe(200)
        const fetched = await readBack.json()
        expect(fetched.fields.user_id).toBe(42)

        // THEN: the value reached the database, not merely the response
        // serializer. Both channels are asserted here so neither can mask the other.
        const rows = await executeQuery(`SELECT user_id, task FROM time_entries`)
        expect(rows.rows).toHaveLength(1)
        expect(Number(rows.rows[0].user_id)).toBe(42)
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-022: a required user_id is satisfied by supplying it',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a membership table whose `user_id` is declared `required: true`
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'memberships',
              fields: [
                { id: 1, name: 'user_id', type: 'integer', required: true },
                { id: 2, name: 'role_label', type: 'single-line-text' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: the caller supplies the required `user_id`
        const created = await request.post('/api/tables/1/records', {
          data: { fields: { user_id: 7, role_label: 'owner' } },
        })

        // THEN: the requirement is satisfied and the record is created. The
        // caller supplied the field, so `required` is met — no error of any
        // kind is correct here.
        //
        // The API must not report as absent the very field the request contained.
        expect(created.status()).toBe(201)

        // THEN: the supplied value is the one stored — a `required` field must
        // never be quietly satisfied by some substituted value
        const createdBody = await created.json()
        expect(createdBody.fields.user_id).toBe(7)

        const readBack = await request.get(`/api/tables/1/records/${createdBody.id}`)
        expect(readBack.status()).toBe(200)
        expect((await readBack.json()).fields.user_id).toBe(7)

        const rows = await executeQuery(`SELECT user_id, role_label FROM memberships`)
        expect(rows.rows).toHaveLength(1)
        expect(Number(rows.rows[0].user_id)).toBe(7)
        expect(rows.rows[0].role_label).toBe('owner')

        // WHEN: the required `user_id` is genuinely omitted
        const omitted = await request.post('/api/tables/1/records', {
          data: { fields: { role_label: 'viewer' } },
        })

        // THEN: it is rejected — the positive control above must not be
        // achieved by weakening `required`. Only a value that was never sent
        // may be reported missing.
        expect(omitted.status()).toBe(400)
        const omittedBody = await omitted.json()
        expect(omittedBody.code).toBe('VALIDATION_ERROR')
        expect(omittedBody.field).toBe('user_id')
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-023: user_id as half of a composite primary key is writable',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: the `tenant_users` shape that specs/tables/relationships.spec.ts
        // and specs/tables/table-definition/primary-keys-and-fields.spec.ts
        // declare — a composite primary key over (tenant_id, user_id). Those specs seed the table
        // with raw INSERTs; this one writes it through the records API.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tenant_users',
              primaryKey: { type: 'composite', fields: ['tenant_id', 'user_id'] },
              fields: [
                { id: 1, name: 'tenant_id', type: 'integer', required: true },
                { id: 2, name: 'user_id', type: 'integer', required: true },
                { id: 3, name: 'name', type: 'single-line-text' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: a membership row is created through the API
        const created = await request.post('/api/tables/1/records', {
          data: { fields: { tenant_id: 1, user_id: 5, name: 'Alice' } },
        })

        // THEN: it succeeds. Primary-key fields are exempt from the
        // required-field check (they are expected to arrive from the caller), and both of them
        // reach the INSERT.
        expect(created.status()).toBe(201)

        // THEN: both halves of the key came back
        const createdBody = await created.json()
        expect(createdBody.fields.tenant_id).toBe(1)
        expect(createdBody.fields.user_id).toBe(5)

        // THEN: the row exists with both key columns populated
        const rows = await executeQuery(
          `SELECT tenant_id, user_id, name FROM tenant_users ORDER BY tenant_id, user_id`
        )
        expect(rows.rows).toHaveLength(1)
        expect(Number(rows.rows[0].tenant_id)).toBe(1)
        expect(Number(rows.rows[0].user_id)).toBe(5)
        expect(rows.rows[0].name).toBe('Alice')

        // WHEN: a second row reuses the tenant but a different user
        const second = await request.post('/api/tables/1/records', {
          data: { fields: { tenant_id: 1, user_id: 6, name: 'Bob' } },
        })

        // THEN: it is accepted — the composite key discriminates on the pair,
        // which is only meaningful if `user_id` actually carries the value the
        // caller sent. Two stripped writes would collide on (1, NULL) instead.
        expect(second.status()).toBe(201)
        const bothRows = await executeQuery(`SELECT user_id FROM tenant_users ORDER BY user_id`)
        expect(bothRows.rows).toHaveLength(2)
        expect(bothRows.rows.map((r: { user_id: unknown }) => Number(r.user_id))).toEqual([5, 6])
      }
    )

    // ========================================================================
    // Multi-error accumulation (CREATE-024..028)
    //
    // Every field-validation rule in `src/application/use-cases/tables/field-rules.ts` inspects
    // EVERY declared field and reports EVERY offender. A table declaring a valid url field ahead of
    // an invalid one still has the invalid value inspected: `url` compiles to a bare VARCHAR(255)
    // (Postgres) / TEXT (SQLite) with no CHECK constraint, so nothing downstream would refuse it.
    // CREATE-025 asserts the row is ABSENT, not merely that an error came back.
    //
    // Wire contract. `success` / `error` / `message` / `code` / `field` describe the FIRST
    // offender. The crud-form island decodes `code` + `field` (`handleMutationError` in
    // crud-form-island/submit-pipeline.ts) and renders one message. The `errors: [{ field, message
    // }]` array carries the full set in table field-declaration order, the shape
    // `validationErrorResponseSchema` in `src/domain/models/api/error.ts` declares.
    //
    // NOT `ValidationError.details` (`src/domain/errors/index.ts`): its `record` key is a batch-row
    // ordinal, indexing ACROSS records rather than across fields within one record.
    //
    // Accumulation is WITHIN one rule. `validateRecordCreation` (record-rules.ts) yields its rules
    // sequentially, so the first FAILING RULE short-circuits: a missing required field and a
    // malformed url in the same request report the required-field failure alone. Merging ACROSS
    // rules would have to choose between 400 and 422 for a mixed batch.
    //
    // The field-permission rule does not accumulate: its envelope drops the field name entirely and
    // returns 404 for S1 anti-enumeration (CREATE-011).
    //
    // The single-offender cases are CREATE-002 (one missing required), CREATE-010 (one readonly),
    // CREATE-012 (one malformed url) and CREATE-020 (one blank required).
    // ========================================================================

    test(
      'API-TABLES-RECORDS-CREATE-024: every malformed url in one request is reported, not only the first',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a bookmarks table declaring TWO url fields
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'bookmarks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'homepage', type: 'url' },
                { id: 3, name: 'docs_link', type: 'url' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: BOTH url fields carry a malformed value in one request
        const response = await request.post('/api/tables/1/records', {
          data: {
            fields: {
              title: 'Both Broken',
              homepage: 'not-a-valid-url',
              docs_link: 'also not a valid url',
            },
          },
        })

        // THEN: rejected as a format violation
        expect(response.status()).toBe(422)
        const body = await response.json()
        expect(body.success).toBe(false)
        expect(body.code).toBe('VALIDATION_ERROR')

        // THEN: the single-offender keys describe the FIRST offender, so the crud-form island
        // renders exactly one inline message against `homepage`.
        expect(body.field).toBe('homepage')
        expect(body.message).toBe("Invalid URL format for field 'homepage'")

        // THEN: and the accumulated array names BOTH offenders, in table
        // field-declaration order.
        expect(body.errors).toHaveLength(2)
        expect(body.errors.map((e: { field: string }) => e.field)).toEqual([
          'homepage',
          'docs_link',
        ])
        expect(body.errors[1].message).toBe("Invalid URL format for field 'docs_link'")

        // THEN: no row was written
        const rows = await executeQuery(`SELECT id FROM bookmarks`)
        expect(rows.rows).toHaveLength(0)
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-025: a malformed url is validated even when a VALID url field is declared before it',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a table declaring the url field that will carry a VALID value
        // AHEAD of the one that will carry a malformed value. Declaration order is the point: the
        // check must not stop at the first url field present.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'bookmarks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'homepage', type: 'url' },
                { id: 3, name: 'docs_link', type: 'url' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: the first-declared url is well-formed and the second is not
        const response = await request.post('/api/tables/1/records', {
          data: {
            fields: {
              title: 'Half Broken',
              homepage: 'https://example.com',
              docs_link: 'definitely not a url',
            },
          },
        })

        // THEN: the malformed value is rejected and NAMED.
        expect(response.status()).toBe(422)
        const body = await response.json()
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.field).toBe('docs_link')
        expect(body.message).toBe("Invalid URL format for field 'docs_link'")
        expect(body.errors).toHaveLength(1)
        expect(body.errors[0].field).toBe('docs_link')

        // THEN: and NOTHING was persisted. `docs_link` is a plain VARCHAR(255)/TEXT column with no
        // CHECK constraint, so no later layer would refuse the value.
        const rows = await executeQuery(`SELECT docs_link FROM bookmarks`)
        expect(rows.rows).toHaveLength(0)
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-026: every missing required field is named, not only the first',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a table with TWO required fields and one optional field
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'sku', type: 'single-line-text', required: true },
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'notes', type: 'single-line-text' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: a request omits BOTH required fields
        const response = await request.post('/api/tables/1/records', {
          data: { fields: { notes: 'draft entry' } },
        })

        // THEN: rejected as a constraint violation
        expect(response.status()).toBe(400)
        const body = await response.json()
        expect(body.success).toBe(false)
        expect(body.code).toBe('VALIDATION_ERROR')

        // THEN: the single-offender keys: CREATE-002 pins this exact generic message for the
        // one-missing-field case.
        expect(body.message).toBe('Missing required fields')
        expect(body.field).toBe('sku')

        // THEN: and the accumulated array names BOTH. Per-field wording is left to the
        // implementation — only the field SET and its order are contractual, because the top-level
        // `message` stays generic.
        expect(body.errors).toHaveLength(2)
        expect(body.errors.map((e: { field: string }) => e.field)).toEqual(['sku', 'name'])
        expect(
          body.errors.every(
            (e: { message: string }) => typeof e.message === 'string' && e.message.length > 0
          )
        ).toBe(true)

        // THEN: no row was written
        const rows = await executeQuery(`SELECT id FROM products`)
        expect(rows.rows).toHaveLength(0)
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-027: every blank required field is named, not only the first',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: the same two-required-field table. This exercises the SECOND
        // required-field branch: both keys are PRESENT, so the missing-field check passes and the
        // present-but-empty check runs instead.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'sku', type: 'single-line-text', required: true },
                { id: 2, name: 'name', type: 'single-line-text', required: true },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: both required fields are supplied but blank (one whitespace-
        // only, one empty — neither supplies a value)
        const response = await request.post('/api/tables/1/records', {
          data: { fields: { sku: '   ', name: '' } },
        })

        // THEN: rejected, with the per-field wording of the single case (CREATE-020 pins 'This
        // field is required').
        expect(response.status()).toBe(400)
        const body = await response.json()
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.field).toBe('sku')
        expect(body.message).toBe('This field is required')

        // THEN: and BOTH blank fields are named. Naming `sku` alone would have the user fix it only
        // to be told about `name` on the next round-trip.
        expect(body.errors).toHaveLength(2)
        expect(body.errors.map((e: { field: string }) => e.field)).toEqual(['sku', 'name'])
        expect(body.errors[1].message).toBe('This field is required')

        // THEN: no row was written
        const rows = await executeQuery(`SELECT id FROM products`)
        expect(rows.rows).toHaveLength(0)
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-028: every readonly computed field written is named, not only the first',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a table declaring TWO genuinely computed fields. The types
        // here matter: `READONLY_COMPUTED_FIELD_TYPES` (fields/index.ts) holds
        // only `formula` / `rollup` / `count` / `lookup` / `autonumber`.
        // Authorship and timestamp types (`created-at`, `updated-by`, …) are
        // deliberately EXCLUDED — they are system-STAMPED, so a user-supplied
        // value is silently overridden and the request returns 201 rather than
        // being rejected. Only the DB-computed types take this branch.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'invoices',
              fields: [
                { id: 1, name: 'amount', type: 'integer' },
                { id: 2, name: 'invoice_number', type: 'autonumber' },
                {
                  id: 3,
                  name: 'amount_with_tax',
                  type: 'formula',
                  formula: 'amount * 1.2',
                  resultType: 'decimal',
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: a request attempts to write BOTH computed columns
        const response = await request.post('/api/tables/1/records', {
          data: {
            fields: {
              amount: 100,
              invoice_number: 999,
              amount_with_tax: 0,
            },
          },
        })

        // THEN: rejected
        expect(response.status()).toBe(400)
        const body = await response.json()
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.field).toBe('invoice_number')
        expect(body.message).toBe("Cannot write to readonly field 'invoice_number'")

        // THEN: and BOTH rejected columns are named, so a caller fixing its
        // payload learns the full set in one round-trip.
        expect(body.errors).toHaveLength(2)
        expect(body.errors.map((e: { field: string }) => e.field)).toEqual([
          'invoice_number',
          'amount_with_tax',
        ])
        expect(body.errors[1].message).toBe("Cannot write to readonly field 'amount_with_tax'")

        // THEN: no row was written
        const rows = await executeQuery(`SELECT id FROM invoices`)
        expect(rows.rows).toHaveLength(0)
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-029: a rejected option value names the field that carried it',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a table with TWO option-constrained fields. Only `status`
        // receives a bad value; `priority` is a decoy that must stay unnamed,
        // so the field in the answer is proven to come from the constraint that
        // actually fired rather than from "every constrained column we have".
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                {
                  id: 2,
                  name: 'status',
                  type: 'single-select',
                  options: ['todo', 'doing', 'done'],
                },
                { id: 3, name: 'priority', type: 'single-select', options: ['low', 'high'] },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: a caller submits an option value the config never declared.
        // The records API checks option membership before the write, so the
        // value never reaches the column's `check_status_enum`.
        const response = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Ship the release', status: 'Pending' } },
        })

        // THEN: it is refused as a malformed value with the field-scoped 422
        // every pre-write value rule answers (the same contract as `email`,
        // `url` and `multi-select`).
        expect(response.status()).toBe(422)
        const body = await response.json()
        expect(body.success).toBe(false)
        expect(body.code).toBe('VALIDATION_ERROR')

        // THEN: and the answer NAMES the offending field — exactly one entry,
        // carrying an actionable message.
        expect(body.field).toBe('status')
        expect(body.errors).toHaveLength(1)
        expect(body.errors[0].field).toBe('status')
        expect(typeof body.errors[0].message).toBe('string')
        expect(body.errors[0].message.length).toBeGreaterThan(0)

        // THEN: the decoy column is NOT named. Echoing a field the caller never
        // submitted would turn an error answer into schema discovery; naming one
        // they DID submit only replays their own input back to them, which is
        // what makes this echo safe under standing rule S4.
        expect(JSON.stringify(body)).not.toContain('priority')

        // THEN: no row was written
        const rows = await executeQuery(`SELECT id FROM tasks`)
        expect(rows.rows).toHaveLength(0)
      }
    )

    test(
      'API-TABLES-RECORDS-CREATE-030: a rejected format value names the field that carried it',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a table whose `barcode` field declares `format: 'EAN-13'`,
        // emitting `check_barcode_format`. The suffix differs from the enum
        // case above (`_format` vs `_enum`), so this pins that field recovery
        // spans the whole family of generated CHECK names rather than matching
        // one suffix — the constraint vocabulary is `_enum`, `_format`,
        // `_range`, `_max_length`, `_max_items`, `_max_files`.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'assets',
              fields: [
                { id: 1, name: 'label', type: 'single-line-text', required: true },
                { id: 2, name: 'barcode', type: 'barcode', format: 'EAN-13' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: a caller submits a value the format rejects (11 digits, not 13)
        const response = await request.post('/api/tables/1/records', {
          data: { fields: { label: 'Warehouse trolley', barcode: '12345678901' } },
        })

        // THEN: a caller error naming the field it came from
        expect(response.status()).toBe(400)
        const body = await response.json()
        expect(body.success).toBe(false)
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.field).toBe('barcode')
        expect(body.errors).toHaveLength(1)
        expect(body.errors[0].field).toBe('barcode')

        // THEN: the answer never echoes the driver's own text. SQLite echoes the
        // CHECK expression and Postgres the constraint name, and drizzle wraps
        // both in `Failed query: <SQL> params: <bound values>` — which would
        // replay the caller's submitted value straight back into the response
        // body and disclose the column predicate (standing rule S4).
        const serialized = JSON.stringify(body)
        expect(serialized).not.toContain('check_barcode_format')
        expect(serialized).not.toContain('GLOB')
        expect(serialized).not.toContain('Failed query')

        // THEN: no row was written
        const rows = await executeQuery(`SELECT id FROM assets`)
        expect(rows.rows).toHaveLength(0)
      }
    )

    // A caller error must read as one on both engines, and name the field it came from.
    eachDialect('API-TABLES-RECORDS-CREATE-035', (dialect) => {
      test(
        'API-TABLES-RECORDS-CREATE-035: a field the table does not declare is refused with 400 naming it, and nothing is written',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
          // GIVEN: a notes table declaring a title and a body, and nothing else
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'notes',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'body', type: 'long-text' },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await createAuthenticatedUser()

          // POSITIVE CONTROL: the same note without the misspelt key is created,
          // so the refusal below is about the unknown name and nothing else
          const accepted = await request.post('/api/tables/notes/records', {
            data: { fields: { title: 'Quarterly review', body: 'Agenda for Thursday' } },
          })
          expect(accepted.status(), await accepted.text()).toBe(201)

          // WHEN: a caller misspells `body` as `bdoy`
          const response = await request.post('/api/tables/notes/records', {
            data: { fields: { title: 'Quarterly review', bdoy: 'Agenda for Thursday' } },
          })

          // THEN: a caller error naming the field `notes` does not have — never a
          // 500, which reads as a server fault and hides the typo
          expect(response.status()).toBe(400)
          const body = await response.json()
          expect(body.success).toBe(false)
          expect(body.code).toBe('VALIDATION_ERROR')
          expect(body.field).toBe('bdoy')
          expect(body.message).toContain('bdoy')

          // THEN: no second note was written
          const rows = await executeQuery(`SELECT id FROM notes`)
          expect(rows.rows).toHaveLength(1)
        }
      )
    })

    test(
      'API-TABLES-RECORDS-CREATE-036: a create that leaves out a required field its writer may not read is refused without naming that field, while a missing required field she may read is still named',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: a staff register whose salary is required and readable by admins only,
        // and Margaux, a member who may create staff records
        await startServerWithSchema({
          name: 'staff-register',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'employees',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true },
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'salary', type: 'currency', currency: 'EUR', required: true },
              ],
              permissions: {
                read: 'authenticated',
                create: 'authenticated',
                fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
              },
            },
          ],
        })
        await createAuthenticatedMember({ email: 'margaux@staff-register.test' })

        // WHEN: she files a new hire with the name and email she may write
        const withoutSalary = await request.post('/api/tables/1/records', {
          data: { fields: { email: 'yanis.ferhat@staff-register.test', name: 'Yanis Ferhat' } },
        })

        // THEN: it is refused, and the answer never names the salary she may not read
        expect(withoutSalary.ok()).toBe(false)
        expect(await withoutSalary.text()).not.toContain('salary')

        // WHEN (control): she leaves out the name too
        const withoutName = await request.post('/api/tables/1/records', {
          data: { fields: { email: 'yanis.ferhat@staff-register.test' } },
        })

        // THEN (control): the missing name, which she may read, is named — and the salary is not
        expect(withoutName.status()).toBe(400)
        const body = await withoutName.text()
        expect(body).toContain('name')
        expect(body).not.toContain('salary')

        // AND: no record was written
        expect((await executeQuery('SELECT id FROM employees')).rows).toEqual([])
      }
    )
  })

  // ============================================================================
  // @regression test - OPTIMIZED integration (first of three rollups)
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // tables[] schema (16 distinct cr_NNN tables, one per @spec). Each test.step
  // hits its own table via /api/tables/N/... and uses a distinct user email
  // (signOut() between fixture calls). @spec tests cover the identical
  // scenarios with their own per-test server.
  // ============================================================================
  test(
    'API-RECORDS-CRUD-OPERATIONS-CREATE-RECORD-REGRESSION: developer can complete full create record workflow',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      signOut,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedMember,
      signIn,
    }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned tables schema covering all 16 create scenarios', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // ───────── Create Record (POST) steps 1-15 ─────────
              // CR-001: 201 Created with record data
              {
                id: 1,
                name: 'cr_001',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true, unique: true },
                  { id: 2, name: 'first_name', type: 'single-line-text' },
                  { id: 3, name: 'last_name', type: 'single-line-text' },
                ],
              },
              // CR-002: 404 for non-existent table (request hits id 9999; this table is a placeholder so test can authenticate)
              {
                id: 2,
                name: 'cr_002',
                fields: [{ id: 1, name: 'email', type: 'email', required: true }],
              },
              // CR-003: 400 missing required fields
              {
                id: 3,
                name: 'cr_003',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true, unique: true },
                  { id: 2, name: 'first_name', type: 'single-line-text' },
                ],
              },
              // CR-004: 409 unique constraint
              {
                id: 4,
                name: 'cr_004',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true, unique: true },
                  { id: 2, name: 'first_name', type: 'single-line-text' },
                ],
              },
              // CR-005: 401 unauthenticated
              {
                id: 5,
                name: 'cr_005',
                fields: [{ id: 1, name: 'email', type: 'email', required: true }],
              },
              // CR-006: 403 member denied (admin-only create)
              {
                id: 6,
                name: 'cr_006',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
                permissions: { create: ['admin'] },
              },
              // CR-007: 201 admin can write all fields
              {
                id: 7,
                name: 'cr_007',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
                ],
              },
              // CR-008: 403 write-protected salary
              {
                id: 8,
                name: 'cr_008',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
                ],
                permissions: { fields: [{ field: 'salary', write: ['admin'] }] },
              },
              // CR-009: 403 member writing protected email
              {
                id: 9,
                name: 'cr_009',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                ],
                permissions: { fields: [{ field: 'email', write: ['admin'] }] },
              },
              // CR-010: 400 readonly id field
              {
                id: 10,
                name: 'cr_010',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'created_at', type: 'datetime', default: 'NOW()' },
                ],
              },
              // CR-011: 403 first forbidden field encountered
              {
                id: 11,
                name: 'cr_011',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'phone', type: 'phone-number' },
                  { id: 4, name: 'salary', type: 'decimal' },
                  { id: 5, name: 'ssn', type: 'single-line-text' },
                ],
                permissions: {
                  fields: [
                    { field: 'salary', write: ['admin'] },
                    { field: 'ssn', write: ['admin'] },
                  ],
                },
              },
              // CR-012: validates URL format
              {
                id: 12,
                name: 'cr_012',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'link', type: 'url' },
                ],
              },
              // CR-013: 201 with filtered fields when salary restricted
              {
                id: 13,
                name: 'cr_013',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
                ],
                permissions: {
                  fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
                },
              },
              // CR-014: uses database default for omitted fields
              {
                id: 14,
                name: 'cr_014',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD', default: 50_000 },
                ],
              },
              // CR-015: activity log entry
              {
                id: 15,
                name: 'cr_015',
                fields: [
                  { id: 1, name: 'id', type: 'autonumber', required: true },
                  { id: 2, name: 'name', type: 'single-line-text', required: true },
                  { id: 3, name: 'email', type: 'email', required: true },
                  { id: 4, name: 'phone', type: 'phone-number' },
                ],
                primaryKey: { type: 'auto-increment', field: 'id' },
              },
              // ───────── Create Record (POST) step 20 (id 26) ─────────
              // CR-020: required text field with NO length constraint — `required`
              // is the only constraint, so the only contract it can express is
              // "a value must be supplied".
              {
                id: 26,
                name: 'cr_020',
                fields: [
                  { id: 1, name: 'code', type: 'single-line-text', required: true },
                  { id: 2, name: 'notes', type: 'single-line-text' },
                ],
              },
            ],
          },
          // Short rate-limit window so 16 sequential sign-ups don't trip
          // the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      // ========== Create Record steps ==========

      await test.step('API-TABLES-RECORDS-CREATE-001: return 201 Created with record data', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-cr001@example.com' })

        const response = await request.post('/api/tables/1/records', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            fields: {
              email: 'john.doe@example.com',
              first_name: 'John',
              last_name: 'Doe',
            },
          },
        })

        expect(response.status()).toBe(201)

        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data.fields.email).toBe('john.doe@example.com')
        expect(data.fields.first_name).toBe('John')
        expect(data.fields.last_name).toBe('Doe')

        const result = await executeQuery(`
          SELECT * FROM cr_001 WHERE email = 'john.doe@example.com'
        `)
        expect(result.rows).toHaveLength(1)
        expect(result.rows[0].first_name).toBe('John')
        expect(result.rows[0].last_name).toBe('Doe')
      })

      await test.step('API-TABLES-RECORDS-CREATE-002: return 404 Not Found for non-existent table', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-cr002@example.com' })

        const response = await request.post('/api/tables/9999/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { email: 'user@example.com' } },
        })

        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-CREATE-003: return 400 Bad Request with validation error', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-cr003@example.com' })

        const response = await request.post('/api/tables/3/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { first_name: 'John' } },
        })

        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Missing required fields')
        expect(data.code).toBe('VALIDATION_ERROR')
      })

      await test.step('API-TABLES-RECORDS-CREATE-035: a field the table does not declare is refused with 400 naming it, and nothing is written', async () => {
        const accepted = await request.post('/api/tables/3/records', {
          data: { fields: { email: 'declared-cr035@example.com', first_name: 'John' } },
        })
        expect(accepted.status(), await accepted.text()).toBe(201)

        const response = await request.post('/api/tables/3/records', {
          data: { fields: { email: 'misspelt-cr035@example.com', frist_name: 'John' } },
        })
        expect(response.status()).toBe(400)
        const body = await response.json()
        expect(body.success).toBe(false)
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.field).toBe('frist_name')
        expect(body.message).toContain('frist_name')

        const rows = await executeQuery(
          `SELECT id FROM cr_003 WHERE email = 'misspelt-cr035@example.com'`
        )
        expect(rows.rows).toHaveLength(0)
      })

      await test.step('API-TABLES-RECORDS-CREATE-004: return 409 Conflict for unique constraint', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-cr004@example.com' })
        await executeQuery(`
          INSERT INTO cr_004 (email, first_name)
          VALUES ('existing@example.com', 'Jane')
        `)

        const response = await request.post('/api/tables/4/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { email: 'existing@example.com', first_name: 'John' } },
        })

        expect(response.status()).toBe(409)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource already exists')
        expect(data.code).toBe('CONFLICT')

        const result = await executeQuery(`
          SELECT COUNT(*) as count FROM cr_004 WHERE email = 'existing@example.com'
        `)
        expect(result.rows[0].count).toBe('1')
      })

      await test.step('API-TABLES-RECORDS-CREATE-005: return 401 Unauthorized', async () => {
        await signOut().catch(() => {})

        const response = await request.post('/api/tables/5/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { email: 'test@example.com' } },
        })

        expect(response.status()).toBe(401)
      })

      await test.step('API-TABLES-RECORDS-CREATE-006: return 404 for member without create permission (S1)', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-cr006@example.com' })

        const response = await request.post('/api/tables/6/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'New Project' } },
        })

        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-CREATE-007: return 201 Created with all fields for admin', async () => {
        await signOut().catch(() => {})
        const user = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-cr007@example.com',
        })
        await executeQuery(`UPDATE auth.user SET role = 'admin' WHERE id = $1`, [user.user.id])
        await signIn({ email: user.user.email, password: 'TestPassword123!' })

        const response = await request.post('/api/tables/7/records', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            fields: {
              name: 'John Doe',
              email: 'john@example.com',
              salary: 75_000,
            },
          },
        })

        expect(response.status()).toBe(201)

        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data.fields.name).toBe('John Doe')
        expect(data.fields.email).toBe('john@example.com')
        // Currency fields are coerced to numbers in API responses (matches the
        // live record-transformer convention and API-TABLES-RECORDS-UPSERT-012).
        expect(data.fields.salary).toBe(75_000)
      })

      await test.step('API-TABLES-RECORDS-CREATE-008: return 404 for write-protected field (S1)', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-cr008@example.com' })

        const response = await request.post('/api/tables/8/records', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            fields: {
              name: 'Jane Smith',
              email: 'jane@example.com',
              salary: 85_000,
            },
          },
        })

        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-CREATE-009: return 404 for member writing protected email (S1)', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-cr009@example.com' })

        const response = await request.post('/api/tables/9/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Bob Wilson', email: 'bob@example.com' } },
        })

        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-CREATE-010: return 400 Validation Error for readonly fields', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-cr010@example.com' })

        const response = await request.post('/api/tables/10/records', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            fields: {
              id: 999,
              title: 'Important Task',
              created_at: '2025-01-01T00:00:00Z',
            },
          },
        })

        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe("Cannot write to readonly field 'id'")
        expect(data.code).toBe('VALIDATION_ERROR')
      })

      await test.step('API-TABLES-RECORDS-CREATE-011: return 404 for first forbidden field (S1)', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-cr011@example.com' })

        const response = await request.post('/api/tables/11/records', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            fields: {
              name: 'Alice Cooper',
              email: 'alice@example.com',
              phone: '555-0100',
              salary: 95_000,
              ssn: '000-45-6789',
            },
          },
        })

        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-CREATE-012: validates URL format for URL fields', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-cr012@example.com' })

        const invalidResponse = await request.post('/api/tables/12/records', {
          data: { fields: { title: 'Bad Link', link: 'not-a-valid-url' } },
        })
        expect(invalidResponse.status()).toBe(422)
        const errorBody = await invalidResponse.json()
        expect(errorBody.error).toBeDefined()

        const validResponse = await request.post('/api/tables/12/records', {
          data: { fields: { title: 'Good Link', link: 'https://example.com/page' } },
        })
        expect(validResponse.status()).toBe(201)
      })

      await test.step('API-TABLES-RECORDS-CREATE-013: return 201 with filtered fields when salary is restricted', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-cr013@example.com' })

        const response = await request.post('/api/tables/13/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Carol Davis', email: 'carol@example.com' } },
        })

        expect(response.status()).toBe(201)

        const data = await response.json()
        expect(data.fields.name).toBe('Carol Davis')
        expect(data.fields.email).toBe('carol@example.com')
        expect(data.fields).not.toHaveProperty('salary')
      })

      await test.step('API-TABLES-RECORDS-CREATE-014: use database defaults for omitted fields', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-cr014@example.com' })

        const response = await request.post('/api/tables/14/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'David Lee', email: 'david@example.com' } },
        })

        expect(response.status()).toBe(201)

        const data = await response.json()
        expect(data.fields.name).toBe('David Lee')
        expect(data.fields.email).toBe('david@example.com')

        const result = await executeQuery(`
          SELECT salary FROM cr_014 WHERE name = 'David Lee'
        `)
        expect(result.rows[0].salary).toBe('50000')
      })

      await test.step('API-TABLES-RECORDS-CREATE-015: create an activity log entry naming the action, the actor and the record, with no field values', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-cr015@example.com',
        })

        const response = await request.post('/api/tables/15/records', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            fields: {
              name: 'John Doe',
              email: 'john@example.com',
              phone: '555-1234',
            },
          },
        })

        expect(response.status()).toBe(201)
        const record = await response.json()

        const logs = await executeQuery(`
          SELECT * FROM system.activity_logs
          WHERE table_name = 'cr_015' AND action = 'create'
          ORDER BY created_at DESC
          LIMIT 1
        `)

        expect(logs.rows).toHaveLength(1)
        const log = logs.rows[0]
        expect(log.action).toBe('create')
        expect(log.user_id).toBe(user.id)
        // Note: activity-log-helpers falls back to '1' when the app payload
        // doesn't surface the resolved table.
        expect(log.table_id).toBe('1')
        expect(log.record_id).toBe(String(record.id))

        expect(log.changes?.after).toBeUndefined()
        expect(log.changes?.before).toBeUndefined()
        expect(JSON.stringify(log.changes ?? null)).not.toContain('john@example.com')
      })

      await test.step('API-TABLES-RECORDS-CREATE-020: required text field accepts one character and rejects only empty', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-cr020@example.com' })

        const oneChar = await request.post('/api/tables/26/records', {
          data: { fields: { code: 'A' } },
        })
        expect(oneChar.status()).toBe(201)
        const created = await oneChar.json()
        expect(created.fields.code).toBe('A')

        // Control: a two-character value must not diverge from the one-character one
        const twoChar = await request.post('/api/tables/26/records', {
          data: { fields: { code: 'Bo' } },
        })
        expect(twoChar.status()).toBe(201)

        const empty = await request.post('/api/tables/26/records', {
          data: { fields: { code: '' } },
        })
        expect(empty.status()).toBe(400)
        const emptyBody = await empty.json()
        expect(emptyBody.code).toBe('VALIDATION_ERROR')
        expect(emptyBody.field).toBe('code')
        expect(emptyBody.message).toBe('This field is required')

        const blank = await request.post('/api/tables/26/records', {
          data: { fields: { code: '   ' } },
        })
        expect(blank.status()).toBe(400)
        const blankBody = await blank.json()
        expect(blankBody.field).toBe('code')
        expect(blankBody.message).toBe('This field is required')

        // The emptiness rule is scoped to `required`: an empty optional field passes
        const optionalEmpty = await request.post('/api/tables/26/records', {
          data: { fields: { code: 'OK', notes: '' } },
        })
        expect(optionalEmpty.status()).toBe(201)
      })

      // ── Story 1: developer can create records carrying a user_id column

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-CREATE-RECORD-USER-ID-REGRESSION: developer can create records carrying a user_id column', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                // ui_021: optional user_id
                {
                  id: 1,
                  name: 'ui_021',
                  fields: [
                    { id: 1, name: 'task', type: 'single-line-text' },
                    { id: 2, name: 'user_id', type: 'integer' },
                    { id: 3, name: 'hours', type: 'number' },
                  ],
                },
                // ui_022: required user_id
                {
                  id: 2,
                  name: 'ui_022',
                  fields: [
                    { id: 1, name: 'user_id', type: 'integer', required: true },
                    { id: 2, name: 'role_label', type: 'single-line-text' },
                  ],
                },
                // ui_023: user_id as half of a composite primary key
                {
                  id: 3,
                  name: 'ui_023',
                  primaryKey: { type: 'composite', fields: ['tenant_id', 'user_id'] },
                  fields: [
                    { id: 1, name: 'tenant_id', type: 'integer', required: true },
                    { id: 2, name: 'user_id', type: 'integer', required: true },
                    { id: 3, name: 'name', type: 'single-line-text' },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedUser()
        })

        await test.step('API-TABLES-RECORDS-CREATE-021: user_id round-trips through create and read-back', async () => {
          const created = await request.post('/api/tables/1/records', {
            data: { fields: { task: 'Client onboarding call', user_id: 42, hours: 1.5 } },
          })
          expect(created.status()).toBe(201)
          const body = await created.json()
          expect(body.fields.user_id).toBe(42)

          const readBack = await request.get(`/api/tables/1/records/${body.id}`)
          expect(readBack.status()).toBe(200)
          expect((await readBack.json()).fields.user_id).toBe(42)

          const rows = await executeQuery(`SELECT user_id FROM ui_021`)
          expect(Number(rows.rows[0].user_id)).toBe(42)
        })

        await test.step('API-TABLES-RECORDS-CREATE-022: a required user_id is satisfied by supplying it', async () => {
          const created = await request.post('/api/tables/2/records', {
            data: { fields: { user_id: 7, role_label: 'owner' } },
          })
          expect(created.status()).toBe(201)
          expect((await created.json()).fields.user_id).toBe(7)

          // Control: genuinely omitting it is still rejected
          const omitted = await request.post('/api/tables/2/records', {
            data: { fields: { role_label: 'viewer' } },
          })
          expect(omitted.status()).toBe(400)
          expect((await omitted.json()).field).toBe('user_id')
        })

        await test.step('API-TABLES-RECORDS-CREATE-023: user_id as half of a composite primary key is writable', async () => {
          const first = await request.post('/api/tables/3/records', {
            data: { fields: { tenant_id: 1, user_id: 5, name: 'Alice' } },
          })
          expect(first.status()).toBe(201)

          const second = await request.post('/api/tables/3/records', {
            data: { fields: { tenant_id: 1, user_id: 6, name: 'Bob' } },
          })
          expect(second.status()).toBe(201)

          const rows = await executeQuery(`SELECT user_id FROM ui_023 ORDER BY user_id`)
          expect(rows.rows.map((r: { user_id: unknown }) => Number(r.user_id))).toEqual([5, 6])
        })
      }

      // ── Story 2: developer sees every offending field in one response

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-CREATE-RECORD-MULTI-ERROR-REGRESSION: developer sees every offending field in one response', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                // ma_url: two url fields, declaration order is load-bearing
                {
                  id: 1,
                  name: 'ma_url',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'homepage', type: 'url' },
                    { id: 3, name: 'docs_link', type: 'url' },
                  ],
                },
                // ma_req: two required text fields plus an optional one
                {
                  id: 2,
                  name: 'ma_req',
                  fields: [
                    { id: 1, name: 'sku', type: 'single-line-text', required: true },
                    { id: 2, name: 'name', type: 'single-line-text', required: true },
                    { id: 3, name: 'notes', type: 'single-line-text' },
                  ],
                },
                // ma_ro: two genuinely computed (write-rejected) fields
                {
                  id: 3,
                  name: 'ma_ro',
                  fields: [
                    { id: 1, name: 'amount', type: 'integer' },
                    { id: 2, name: 'invoice_number', type: 'autonumber' },
                    {
                      id: 3,
                      name: 'amount_with_tax',
                      type: 'formula',
                      formula: 'amount * 1.2',
                      resultType: 'decimal',
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedUser()
        })

        await test.step('API-TABLES-RECORDS-CREATE-024: every malformed url in one request is reported, not only the first', async () => {
          const response = await request.post('/api/tables/1/records', {
            data: {
              fields: {
                title: 'Both Broken',
                homepage: 'not-a-valid-url',
                docs_link: 'also not a valid url',
              },
            },
          })

          expect(response.status()).toBe(422)
          const body = await response.json()
          expect(body.field).toBe('homepage')
          expect(body.errors.map((e: { field: string }) => e.field)).toEqual([
            'homepage',
            'docs_link',
          ])
          expect((await executeQuery(`SELECT id FROM ma_url`)).rows).toHaveLength(0)
        })

        await test.step('API-TABLES-RECORDS-CREATE-025: a malformed url is validated even when a VALID url field is declared before it', async () => {
          const response = await request.post('/api/tables/1/records', {
            data: {
              fields: {
                title: 'Half Broken',
                homepage: 'https://example.com',
                docs_link: 'definitely not a url',
              },
            },
          })

          expect(response.status()).toBe(422)
          const body = await response.json()
          expect(body.field).toBe('docs_link')
          expect(body.errors.map((e: { field: string }) => e.field)).toEqual(['docs_link'])

          // The refused value must not reach the column: `url` carries no CHECK constraint, so
          // nothing downstream would refuse it.
          expect((await executeQuery(`SELECT id FROM ma_url`)).rows).toHaveLength(0)
        })

        await test.step('API-TABLES-RECORDS-CREATE-026: every missing required field is named, not only the first', async () => {
          const response = await request.post('/api/tables/2/records', {
            data: { fields: { notes: 'draft entry' } },
          })

          expect(response.status()).toBe(400)
          const body = await response.json()
          expect(body.message).toBe('Missing required fields')
          expect(body.field).toBe('sku')
          expect(body.errors.map((e: { field: string }) => e.field)).toEqual(['sku', 'name'])
          expect((await executeQuery(`SELECT id FROM ma_req`)).rows).toHaveLength(0)
        })

        await test.step('API-TABLES-RECORDS-CREATE-027: every blank required field is named, not only the first', async () => {
          const response = await request.post('/api/tables/2/records', {
            data: { fields: { sku: '   ', name: '' } },
          })

          expect(response.status()).toBe(400)
          const body = await response.json()
          expect(body.message).toBe('This field is required')
          expect(body.field).toBe('sku')
          expect(body.errors.map((e: { field: string }) => e.field)).toEqual(['sku', 'name'])
          expect((await executeQuery(`SELECT id FROM ma_req`)).rows).toHaveLength(0)
        })

        await test.step('API-TABLES-RECORDS-CREATE-028: every readonly computed field written is named, not only the first', async () => {
          const response = await request.post('/api/tables/3/records', {
            data: { fields: { amount: 100, invoice_number: 999, amount_with_tax: 0 } },
          })

          expect(response.status()).toBe(400)
          const body = await response.json()
          expect(body.field).toBe('invoice_number')
          expect(body.errors.map((e: { field: string }) => e.field)).toEqual([
            'invoice_number',
            'amount_with_tax',
          ])
          expect((await executeQuery(`SELECT id FROM ma_ro`)).rows).toHaveLength(0)
        })
      }

      // ── Story 3: a rejected value names the field that carried it

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-CREATE-RECORD-CONSTRAINT-REGRESSION: a rejected value names the field that carried it', async () => {
          // GIVEN: one server carrying both constraint shapes — an option-membership
          // CHECK (`check_status_enum`) and a format CHECK (`check_barcode_format`).
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'cn_tasks',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text', required: true },
                    {
                      id: 2,
                      name: 'status',
                      type: 'single-select',
                      options: ['todo', 'doing', 'done'],
                    },
                    { id: 3, name: 'priority', type: 'single-select', options: ['low', 'high'] },
                  ],
                },
                {
                  id: 2,
                  name: 'cn_assets',
                  fields: [
                    { id: 1, name: 'label', type: 'single-line-text', required: true },
                    { id: 2, name: 'barcode', type: 'barcode', format: 'EAN-13' },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedUser()
        })

        await test.step('API-TABLES-RECORDS-CREATE-029: a rejected option value names the field that carried it', async () => {
          const response = await request.post('/api/tables/1/records', {
            data: { fields: { title: 'Ship the release', status: 'Pending' } },
          })
          expect(response.status()).toBe(422)
          const body = await response.json()
          expect(body.code).toBe('VALIDATION_ERROR')
          expect(body.field).toBe('status')
          expect(body.errors.map((e: { field: string }) => e.field)).toEqual(['status'])
          // The decoy column the caller never submitted is not disclosed.
          expect(JSON.stringify(body)).not.toContain('priority')
          expect((await executeQuery(`SELECT id FROM cn_tasks`)).rows).toHaveLength(0)
        })

        await test.step('API-TABLES-RECORDS-CREATE-030: a rejected format value names the field that carried it', async () => {
          const response = await request.post('/api/tables/2/records', {
            data: { fields: { label: 'Warehouse trolley', barcode: '12345678901' } },
          })
          expect(response.status()).toBe(400)
          const body = await response.json()
          expect(body.code).toBe('VALIDATION_ERROR')
          expect(body.field).toBe('barcode')
          expect(body.errors.map((e: { field: string }) => e.field)).toEqual(['barcode'])
          // Driver text never reaches the client (standing rule S4).
          const serialized = JSON.stringify(body)
          expect(serialized).not.toContain('check_barcode_format')
          expect(serialized).not.toContain('Failed query')
          expect((await executeQuery(`SELECT id FROM cn_assets`)).rows).toHaveLength(0)
        })
      }

      await test.step('API-TABLES-RECORDS-CREATE-036: a missing required field the writer may not read is refused unnamed, one she may read is named', async () => {
        await startServerWithSchema(
          {
            name: 'staff-register',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'employees',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true },
                  { id: 2, name: 'name', type: 'single-line-text', required: true },
                  { id: 3, name: 'salary', type: 'currency', currency: 'EUR', required: true },
                ],
                permissions: {
                  read: 'authenticated',
                  create: 'authenticated',
                  fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedMember({ email: 'margaux@staff-register.test' })
        const withoutSalary = await request.post('/api/tables/1/records', {
          data: { fields: { email: 'yanis.ferhat@staff-register.test', name: 'Yanis Ferhat' } },
        })
        expect(withoutSalary.ok()).toBe(false)
        expect(await withoutSalary.text()).not.toContain('salary')
        const withoutName = await request.post('/api/tables/1/records', {
          data: { fields: { email: 'yanis.ferhat@staff-register.test' } },
        })
        expect(withoutName.status()).toBe(400)
        const body = await withoutName.text()
        expect(body).toContain('name')
        expect(body).not.toContain('salary')
        expect((await executeQuery('SELECT id FROM employees')).rows).toEqual([])
      })
    }
  )
})
