/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { expect401Unauthorized } from '@/specs/fixtures/auth'
import { liftJunctionFault, refuseOneJunctionInsert } from '@/specs/fixtures/junction-faults'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * Upload one file into the built-in `system` bucket and return the key the
 * server assigned (`<uuid>-<name>`).
 *
 * An attachment column accepts only keys the storage catalog holds under the
 * column's own bucket, readable by the writer — a made-up key is refused with
 * a 400. The array-encoding specs below therefore reference REAL uploads, so
 * they keep exercising the JSONB attachment column under that contract.
 */
const uploadAttachment = async (request: APIRequestContext, name: string): Promise<string> => {
  const upload = await request.post('/api/buckets/system/files', {
    multipart: {
      file: {
        name,
        mimeType: name.endsWith('.png') ? 'image/png' : 'application/pdf',
        buffer: Buffer.from(`${name} — press kit asset`),
      },
    },
  })
  expect(upload.status()).toBe(201)
  return (await upload.json()).key as string
}

/** The ids of the labels project 100 links to, as the junction stores them. */
const labelsOfProject = async (executeQuery: ExecuteQueryFn): Promise<readonly number[]> => {
  const links = await executeQuery(
    'SELECT label_id FROM projects_labels WHERE project_id = 100 ORDER BY label_id'
  )
  return links.rows.map((row) => Number(row.label_id))
}

/**
 * A small billing desk with one field of each computed kind an update must
 * refuse: an `autonumber` invoice number and a `formula` total on the invoice,
 * and a `rollup` of what the client owes. The rollup sits on the client and the
 * autonumber on the invoice, so neither table holds both.
 */
const BILLING_DESK = {
  name: 'billing-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        {
          id: 2,
          name: 'invoices',
          type: 'relationship',
          relatedTable: 'invoices',
          relationType: 'one-to-many',
          foreignKey: 'client_id',
        },
        {
          id: 3,
          name: 'outstanding',
          type: 'rollup',
          relationshipField: 'invoices',
          relatedField: 'amount',
          aggregation: 'sum',
        },
      ],
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'invoice_number', type: 'autonumber' },
        { id: 2, name: 'note', type: 'single-line-text' },
        { id: 3, name: 'amount', type: 'integer' },
        {
          id: 4,
          name: 'amount_with_tax',
          type: 'formula',
          formula: 'amount * 1.2',
          resultType: 'decimal',
        },
        {
          id: 5,
          name: 'client_id',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
} as const

/** Northwind Traders and its one invoice of 100, written through the records API. */
const seedBillingDesk = async (request: APIRequestContext): Promise<void> => {
  const client = await request.post('/api/tables/clients/records', {
    data: { fields: { name: 'Northwind Traders' } },
  })
  expect(client.status(), await client.text()).toBe(201)
  const invoice = await request.post('/api/tables/invoices/records', {
    data: { fields: { note: 'Net 30', amount: 100, client_id: 1 } },
  })
  expect(invoice.status(), await invoice.text()).toBe(201)
}

/** The invoice and its client as stored, numbers read as numbers. */
const billingRows = async (executeQuery: ExecuteQueryFn) => {
  const invoice = await executeQuery(
    'SELECT note, amount, invoice_number, amount_with_tax FROM invoices WHERE id = 1'
  )
  const client = await executeQuery('SELECT name, outstanding FROM clients WHERE id = 1')
  const i = invoice.rows[0]!
  const c = client.rows[0]!
  return {
    invoice: {
      note: i.note,
      amount: Number(i.amount),
      invoice_number: Number(i.invoice_number),
      amount_with_tax: Number(i.amount_with_tax),
    },
    client: { name: c.name, outstanding: Number(c.outstanding) },
  }
}

/**
 * E2E Tests for Update Record
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression tests - Combined integration tests (coverage is collective
 *    across them): a single-server rollup, a second rollup carrying the user_id round-trip steps,
 *    and a third carrying the rich-text sanitization steps.
 */

/**
 * API-TABLES-RECORDS-UPDATE-039: a repair desk's tickets twice over, alike but
 * for the ticket number the database assigns on the second table.
 */
const TICKET_FIELDS = [
  { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
  { id: 2, name: 'status', type: 'single-line-text' as const },
]
const REPAIR_DESK = {
  name: 'repair-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    { id: 1, name: 'tickets', fields: TICKET_FIELDS },
    {
      id: 2,
      name: 'numbered_tickets',
      fields: [...TICKET_FIELDS, { id: 3, name: 'ticket_number', type: 'autonumber' as const }],
    },
  ],
}

/** The statements one request issued, from `X-Sovrium-Db-Queries`. */
const readStatementCount = (response: APIResponse): number => {
  const raw = response.headers()['x-sovrium-db-queries']
  expect(raw, 'X-Sovrium-Db-Queries missing: the count proves nothing').toBeDefined()
  return Number(raw)
}

test.describe('US-RECORDS-API-CRUD-OPERATIONS-UPDATE-RECORD: Update Record', () => {
  // ============================================================================
  // @spec tests (one per spec) - EXHAUSTIVE coverage
  // ============================================================================

  test(
    'API-TABLES-RECORDS-UPDATE-001: should return 200 with updated record data',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Table 'users' with record ID=1 (email='old@example.com', name='Old Name')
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
              { id: 3, name: 'updated_at', type: 'updated-at' },
            ],
          },
        ],
      })
      await executeQuery(`
        INSERT INTO users (id, email, name)
        VALUES (1, 'old@example.com', 'Old Name')
      `)

      // Create authenticated user
      await createAuthenticatedUser()

      // WHEN: User updates record with new email and name
      const response = await request.patch('/api/tables/1/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            email: 'new@example.com',
            name: 'New Name',
          },
        },
      })

      // THEN: Returns 200 with updated record and database reflects changes
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('id')
      expect(data.fields).toHaveProperty('email')
      expect(data.fields).toHaveProperty('name')
      expect(data.fields).toHaveProperty('updated_at')
      expect(data.id).toBe('1')
      expect(data.fields.email).toBe('new@example.com')
      expect(data.fields.name).toBe('New Name')

      // Verify database reflects updated values
      const result = await executeQuery(`SELECT email, name FROM users WHERE id=1`)
      // THEN: assertion
      expect(result.rows[0].email).toBe('new@example.com')
      expect(result.rows[0].name).toBe('New Name')
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-002: should return 404 Not Found',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Table 'users' exists but record ID=9999 does not
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 2,
            name: 'users',
            fields: [{ id: 1, name: 'email', type: 'email', required: true }],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: User attempts to update non-existent record
      const response = await request.patch('/api/tables/2/records/9999', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            email: 'test@example.com',
          },
        },
      })

      // THEN: Returns 404 Not Found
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
    'API-TABLES-RECORDS-UPDATE-003: should return 401 Unauthorized',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: An unauthenticated user (no Bearer token) with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 3,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Original Title')
      `)

      // WHEN: User attempts to update a record without auth token
      const response = await request.patch('/api/tables/3/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            title: 'Updated Title',
          },
        },
      })

      // THEN: Returns 401 Unauthorized error using the canonical envelope
      expect(response.status()).toBe(401)
      await expect401Unauthorized(response)
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-004: should return 404 for member without update permission (S1)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: A member user without update permission for the table
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 4,
            name: 'projects',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            permissions: {
              update: ['admin'],
            },
          },
        ],
      })
      await executeQuery(`
        INSERT INTO projects (id, name) VALUES (1, 'Alpha Project')
      `)

      // Create authenticated member (without update permission)
      await createAuthenticatedMember()

      // WHEN: Member attempts to update a record
      const response = await request.patch('/api/tables/4/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            name: 'Beta Project',
          },
        },
      })

      // THEN: Returns 404 (S1: anti-enumeration — unauthorized mutation)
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
    'API-TABLES-RECORDS-UPDATE-005: should return 404 for viewer (S1)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: A viewer user without update permission
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 5,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'content', type: 'long-text' },
            ],
          },
        ],
      })
      await executeQuery(`
        INSERT INTO documents (id, title, content) VALUES (1, 'Doc 1', 'Content')
      `)

      // Create authenticated viewer (no update permission)
      await createAuthenticatedViewer()

      // WHEN: Viewer attempts to update a record
      const response = await request.patch('/api/tables/5/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            title: 'Modified Title',
          },
        },
      })

      // THEN: Returns 404 (S1: anti-enumeration — unauthorized mutation)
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
    'API-TABLES-RECORDS-UPDATE-006: should allow admin to update sensitive fields',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: An admin user with write access to all fields including sensitive
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 7,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'salary', type: 'currency', currency: 'USD' },
            ],
          },
        ],
      })
      await executeQuery(`
        INSERT INTO employees (id, name, salary) VALUES (1, 'John Doe', 75000)
      `)

      // Create authenticated admin (full field access)
      await createAuthenticatedAdmin()

      // WHEN: Admin updates record with sensitive field (salary)
      const response = await request.patch('/api/tables/7/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            salary: 85_000,
          },
        },
      })

      // THEN: Returns 200 with updated record including salary
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('id')
      expect(data.fields).toHaveProperty('salary')
      expect(data.id).toBe('1')
      expect(data.fields.salary).toBe(85_000)

      // Verify database reflects updated salary
      const result = await executeQuery(`SELECT salary FROM employees WHERE id=1`)
      // THEN: assertion
      expect(result.rows[0].salary).toBe('85000')
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-007: should return 404 when updating protected field (S1)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: A member user attempting to update write-protected field
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 8,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email', required: true },
              { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
            ],
            permissions: {
              fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
            },
          },
        ],
      })
      await executeQuery(`
        INSERT INTO employees (id, name, email, salary)
        VALUES (1, 'Jane Smith', 'jane@example.com', 75000)
      `)

      // Create authenticated member (limited field permissions)
      await createAuthenticatedMember()

      // WHEN: Member includes salary field in update request
      const response = await request.patch('/api/tables/8/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            name: 'Jane Updated',
            salary: 95_000,
          },
        },
      })

      // THEN: Returns 404 (S1: anti-enumeration — cannot write to protected field)
      // S1: anti-enumeration
      expect(response.status()).toBe(404)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
      expect(data.success).toBe(false)
      expect(data.code).toBe('NOT_FOUND')

      // Verify database unchanged (salary still 75000)
      const result = await executeQuery(`SELECT salary FROM employees WHERE id=1`)
      // THEN: assertion
      expect(result.rows[0].salary).toBe('75000')
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-008: should return 400 for readonly fields (validation)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: User attempts to update system-managed readonly fields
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
        INSERT INTO tasks (id, title) VALUES (1, 'Important Task')
      `)

      // Create authenticated user
      await createAuthenticatedUser()

      // WHEN: Update request includes id or created_at fields
      const response = await request.patch('/api/tables/9/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            id: 999,
            title: 'Modified Task',
            created_at: '2025-01-01T00:00:00Z',
          },
        },
      })

      // THEN: Returns 400 Bad Request (validation error for readonly fields)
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
    'API-TABLES-RECORDS-UPDATE-009: should update only permitted fields',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Member user updates only permitted fields
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 10,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email', required: true },
              { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
            ],
            permissions: {
              fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
            },
          },
        ],
      })
      await executeQuery(`
        INSERT INTO employees (id, name, email, salary)
        VALUES (1, 'Alice Cooper', 'alice@example.com', 75000)
      `)

      // Create authenticated member (limited permissions)
      await createAuthenticatedMember()

      // WHEN: Update request includes both permitted and omitted fields
      const response = await request.patch('/api/tables/10/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            name: 'Alice Updated',
            email: 'alice.updated@example.com',
          },
        },
      })

      // THEN: Returns 200 with permitted fields updated, protected fields unchanged
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('id')
      expect(data.fields).toHaveProperty('name')
      expect(data.fields).toHaveProperty('email')
      expect(data.id).toBe('1')
      expect(data.fields.name).toBe('Alice Updated')
      expect(data.fields.email).toBe('alice.updated@example.com')

      // Salary field not in response (member cannot read it)
      // THEN: assertion
      expect(data.fields).not.toHaveProperty('salary')

      // Verify salary remains unchanged in database
      const result = await executeQuery(`SELECT salary FROM employees WHERE id=1`)
      // THEN: assertion
      expect(result.rows[0].salary).toBe('75000')
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-010: should enforce combined permissions',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Field write restrictions and table permission apply
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 12,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email', required: true },
              { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
            ],
            permissions: {
              fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
            },
          },
        ],
      })
      await executeQuery(`
        INSERT INTO employees (id, name, email, salary)
        VALUES (1, 'Bob Wilson', 'bob@example.com', 65000)
      `)

      // Create authenticated member (combined permissions test)
      await createAuthenticatedMember()

      // WHEN: Member updates record with only permitted fields
      const response = await request.patch('/api/tables/12/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            name: 'Bob Updated',
            email: 'bob.updated@example.com',
          },
        },
      })

      // THEN: Returns 200 with updated permitted fields
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('id')
      expect(data.fields).toHaveProperty('name')
      expect(data.fields).toHaveProperty('email')
      expect(data.id).toBe('1')
      expect(data.fields.name).toBe('Bob Updated')
      expect(data.fields.email).toBe('bob.updated@example.com')

      // Salary field not in response
      // THEN: assertion
      expect(data.fields).not.toHaveProperty('salary')
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-011: should return 404 for first forbidden field (S1)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Multiple fields with different write permission levels
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 13,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email', required: true },
              { id: 3, name: 'phone', type: 'phone-number' },
              { id: 4, name: 'salary', type: 'currency', currency: 'USD' },
            ],
            permissions: {
              fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
            },
          },
        ],
      })
      await executeQuery(`
        INSERT INTO employees (id, name, email, phone, salary)
        VALUES (1, 'Carol Davis', 'carol@example.com', '555-0100', 70000)
      `)

      // Create authenticated member (testing forbidden field access)
      await createAuthenticatedMember()

      // WHEN: User updates with mix of permitted and forbidden fields
      const response = await request.patch('/api/tables/13/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            name: 'Carol Updated',
            phone: '555-9999',
            salary: 80_000,
          },
        },
      })

      // THEN: Returns 404 (S1: anti-enumeration — first forbidden field encountered)
      // S1: anti-enumeration
      expect(response.status()).toBe(404)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')

      // Verify database unchanged due to failed update
      const result = await executeQuery(`
        SELECT name, phone, salary FROM employees WHERE id=1
      `)
      // THEN: assertion
      expect(result.rows[0].name).toBe('Carol Davis')
      expect(result.rows[0].phone).toBe('555-0100')
      expect(result.rows[0].salary).toBe('70000')
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-012: should exclude unreadable fields from response',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Member updates record and has field-level read restrictions
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 14,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email', required: true },
              { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
            ],
          },
        ],
      })
      await executeQuery(`
        INSERT INTO employees (id, name, email, salary)
        VALUES (1, 'David Lee', 'david@example.com', 72000)
      `)

      // Create authenticated member (testing read restrictions in response)
      await createAuthenticatedMember()

      // WHEN: Update is successful
      const response = await request.patch('/api/tables/14/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            name: 'David Updated',
          },
        },
      })

      // THEN: Response excludes fields member cannot read (even if they exist in DB)
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('id')
      expect(data.fields).toHaveProperty('name')
      expect(data.fields).toHaveProperty('email')
      expect(data.fields.name).toBe('David Updated')

      // Salary field not in response despite existing in database
      // THEN: assertion
      expect(data.fields).not.toHaveProperty('salary')

      // Verify database has salary field unchanged
      const result = await executeQuery(`SELECT salary FROM employees WHERE id=1`)
      // THEN: assertion
      expect(result.rows[0].salary).toBe('72000')
    }
  )

  // ============================================================================
  // Activity Log Tests
  // ============================================================================

  test(
    'API-TABLES-RECORDS-UPDATE-013: should create activity log entry when record is updated',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Application with auth and activity logging configured
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 15,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'autonumber', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
              { id: 3, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
      })

      const { user } = await createAuthenticatedUser({ email: 'user@example.com' })

      await executeQuery(`
        INSERT INTO tasks (id, title, status)
        VALUES (1, 'Original Title', 'pending')
      `)

      // WHEN: User updates the record
      const response = await request.patch('/api/tables/15/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            title: 'Updated Title',
            status: 'completed',
          },
        },
      })

      expect(response.status()).toBe(200)

      // THEN: Activity log entry is created with before and after values
      const logs = await executeQuery(`
        SELECT * FROM system.activity_logs
        WHERE table_name = 'tasks' AND action = 'update' AND record_id = '1'
        ORDER BY created_at DESC
        LIMIT 1
      `)

      expect(logs.rows).toHaveLength(1)
      const log = logs.rows[0]
      expect(log.action).toBe('update')
      expect(log.user_id).toBe(user.id)
      expect(log.table_id).toBe('15')
      expect(log.record_id).toBe('1')

      // `changes` is a jsonb column — the pg driver returns it already parsed
      const changes = log.changes
      expect(changes.before.title).toBe('Original Title')
      expect(changes.before.status).toBe('pending')
      expect(changes.after.title).toBe('Updated Title')
      expect(changes.after.status).toBe('completed')
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-014: should only log changed fields in activity log',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Record with multiple fields
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 16,
            name: 'contacts',
            fields: [
              { id: 1, name: 'id', type: 'autonumber', required: true },
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'email', type: 'email', required: true },
              { id: 4, name: 'phone', type: 'phone-number' },
            ],
          },
        ],
      })

      await createAuthenticatedUser()

      await executeQuery(`
        INSERT INTO contacts (id, name, email, phone)
        VALUES (1, 'John Doe', 'john@example.com', '555-1234')
      `)

      // WHEN: User updates only some fields
      const response = await request.patch('/api/tables/16/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            name: 'Jane Doe',
          },
        },
      })

      expect(response.status()).toBe(200)

      // THEN: Activity log captures the changed field alone, on each side:
      // the unchanged email and phone, and the stamps, are not repeated
      const logs = await executeQuery(`
        SELECT changes FROM system.activity_logs
        WHERE table_name = 'contacts' AND action = 'update' AND record_id = '1'
        ORDER BY created_at DESC
        LIMIT 1
      `)

      // `changes` is a jsonb column — the pg driver returns it already parsed
      const changes = logs.rows[0].changes
      expect(changes).toEqual({ before: { name: 'John Doe' }, after: { name: 'Jane Doe' } })
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-015: should capture user_id who made the update',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Two different users in the system
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 17,
            name: 'items',
            fields: [
              { id: 1, name: 'id', type: 'autonumber', required: true },
              { id: 2, name: 'name', type: 'single-line-text', required: true },
            ],
          },
        ],
      })

      const { user: user1 } = await createAuthenticatedUser({
        email: 'user1@example.com',
      })

      await executeQuery(`
        INSERT INTO items (id, name) VALUES (1, 'Item A')
      `)

      // WHEN: User1 updates the record
      const response = await request.patch('/api/tables/17/records/1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          fields: {
            name: 'Item B',
          },
        },
      })

      expect(response.status()).toBe(200)

      // THEN: Activity log correctly attributes update to user1
      const logs = await executeQuery(`
        SELECT user_id FROM system.activity_logs
        WHERE table_name = 'items' AND action = 'update' AND record_id = '1'
        ORDER BY created_at DESC
        LIMIT 1
      `)

      expect(logs.rows[0].user_id).toBe(user1.id)
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-016: PATCH persists a user_id sent alongside other fields',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a task table with an ordinary `user_id` assignee column, seeded
      // with one row already assigned to user 3
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'user_id', type: 'integer' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`INSERT INTO tasks (id, title, user_id) VALUES (1, 'Draft brief', 3)`)

      // WHEN: the task is reassigned and retitled in one PATCH
      const response = await request.patch('/api/tables/1/records/1', {
        data: { fields: { title: 'Draft brief v2', user_id: 8 } },
      })

      // THEN: the update succeeds
      expect(response.status()).toBe(200)

      // THEN: BOTH edits are reflected. Partial success is indistinguishable from full success at
      // the status code, which is why the field values are asserted individually.
      const data = await response.json()
      expect(data.fields.title).toBe('Draft brief v2')
      expect(data.fields.user_id).toBe(8)

      // THEN (load-bearing): the reassignment survives a read-back
      const readBack = await request.get('/api/tables/1/records/1')
      expect(readBack.status()).toBe(200)
      const fetched = await readBack.json()
      expect(fetched.fields.user_id).toBe(8)
      expect(fetched.fields.title).toBe('Draft brief v2')

      // THEN: the stored row changed — the previous assignee must not remain
      const rows = await executeQuery(`SELECT title, user_id FROM tasks WHERE id = 1`)
      expect(Number(rows.rows[0].user_id)).toBe(8)
      expect(rows.rows[0].title).toBe('Draft brief v2')
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-017: PATCH persists a user_id sent as the only field',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the same assignee column, seeded assigned to user 3
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'user_id', type: 'integer' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`INSERT INTO tasks (id, title, user_id) VALUES (1, 'Draft brief', 3)`)

      // WHEN: the record is reassigned and nothing else is touched — the
      // ordinary "change the assignee" interaction
      const response = await request.patch('/api/tables/1/records/1', {
        data: { fields: { user_id: 8 } },
      })

      // THEN: it is a normal successful update. A 200 over an UNCHANGED record would be a no-op
      // that reports success.
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.user_id).toBe(8)

      // THEN (load-bearing): the new assignee is what a subsequent read sees
      const readBack = await request.get('/api/tables/1/records/1')
      expect(readBack.status()).toBe(200)
      expect((await readBack.json()).fields.user_id).toBe(8)

      // THEN: the stored row moved off the seeded value. Asserting against the
      // ORIGINAL value (3) is what makes the no-op detectable — an assertion
      // that only checked for "a number" would pass on the untouched row.
      const rows = await executeQuery(`SELECT user_id FROM tasks WHERE id = 1`)
      expect(Number(rows.rows[0].user_id)).toBe(8)
    }
  )

  // ============================================================================
  // SQLite-engine parity probe (@spec)
  // Every UPDATE @spec above boots the default Postgres engine. SQLite is the
  // zero-config default DB (no DATABASE_URL). This probe drives a PATCH update round-trip through
  // the HTTP record API on a SQLite-backed app and asserts that the mutated values come back with
  // correct JS types: numeric fields as numbers (not strings), boolean/checkbox fields as
  // true/false (SQLite stores INTEGER 0/1), and text round-trips exactly.
  //
  // The GET-by-id that follows the PATCH reads a row whose `updated_at` differs from its
  // `created_at`, so the timestamp read path is covered on SQLite as well.
  // ============================================================================
  test(
    'APP-RECORDS-CRUD-SQLITE-002: update round-trip serializes numeric/boolean/text correctly under SQLite',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A zero-config SQLite app with a products table seeded with one
      // row whose numeric/boolean/text values will be mutated. Seeding via
      // executeQuery uses the SQLite-native 1/0 for the boolean column.
      await startServerWithSchema(
        {
          name: 'sqlite-records-crud-update',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'price', type: 'number' },
                { id: 3, name: 'in_stock', type: 'checkbox' },
              ],
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedUser()
      // Seed an initial row: price 10, in_stock true (SQLite stores 1).
      await executeQuery(`INSERT INTO products (name, price, in_stock) VALUES (?, ?, ?)`, [
        'Wireless Mouse',
        10,
        1,
      ])

      await test.step('PATCH mutates numeric/boolean/text and returns natively-typed fields', async () => {
        // WHEN: The record is updated with a non-round price, a flipped boolean
        // (true -> false), and a new name.
        const updateResponse = await request.patch('/api/tables/1/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            fields: {
              name: 'Wireless Mouse Pro',
              price: 49.95,
              in_stock: false,
            },
          },
        })

        // THEN: Update succeeds and the response carries correct JS types — the
        // mutated price is a number (not a string), the flipped in_stock is the
        // boolean false (not 0), and text round-trips exactly.
        expect(updateResponse.status()).toBe(200)
        const updated = await updateResponse.json()
        expect(updated.id).toBe('1')
        expect(updated.fields.name).toBe('Wireless Mouse Pro')
        expect(typeof updated.fields.price).toBe('number')
        expect(updated.fields.price).toBe(49.95)
        expect(typeof updated.fields.in_stock).toBe('boolean')
        expect(updated.fields.in_stock).toBe(false)
      })

      await test.step('re-reading the updated record reflects the mutated, natively-typed values', async () => {
        // WHEN: The updated record is read back by id.
        const getResponse = await request.get('/api/tables/1/records/1')

        // THEN: The read path reflects the update and matches the PATCH response
        // types exactly — locking the SQLite update+read serialization.
        expect(getResponse.status()).toBe(200)
        const fetched = await getResponse.json()
        expect(fetched.id).toBe('1')
        expect(fetched.fields.name).toBe('Wireless Mouse Pro')
        expect(typeof fetched.fields.price).toBe('number')
        expect(fetched.fields.price).toBe(49.95)
        expect(typeof fetched.fields.in_stock).toBe('boolean')
        expect(fetched.fields.in_stock).toBe(false)
      })
    }
  )

  // ==========================================================================
  // Rich-text write-path sanitization (UPDATE-018/019/020)
  //
  // `sanitizeRichTextHTML` (`src/domain/kernel/sanitize/html-sanitization.ts`) is the
  // single canonical sanitizer (security rule S2). Its allowlist is what the
  // expected values below encode:
  //   - `<script>` is in `nonTextTags`, so it is dropped TOGETHER with its
  //     text content — not merely unwrapped.
  //   - `onclick` is absent from `ALLOWED_ATTRIBUTES`, so the handler is
  //     stripped while the `<p>` element and its text survive.
  //   - `javascript:` is absent from `allowedSchemes`, so the `href` is
  //     dropped but the `<a>` element and its text survive.
  //   - `https:` IS allowed, so a well-formed link keeps its `href` intact.
  //   - every `<a>` of a record's rich text, with or without an `href`, carries
  //     `rel="noopener noreferrer nofollow"`, appended after its own attributes.
  //   - `p`/`strong`/`a` are in `ALLOWED_TAGS`, so benign markup is preserved
  //     rather than flattened to text.
  // ==========================================================================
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
    'API-TABLES-RECORDS-UPDATE-018: PATCH sanitizes a rich-text field before persistence',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: An articles table with a rich-text `body`, holding one row
      await startServerWithSchema({
        name: 'test-app',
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
      })
      await executeQuery(
        `INSERT INTO articles (id, title, body) VALUES (1, 'Quarterly review', '<p>Draft</p>')`
      )
      await createAuthenticatedUser()

      // WHEN: The caller PATCHes the rich-text column with hostile markup
      const response = await request.patch('/api/tables/1/records/1', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { body: HOSTILE_RICH_TEXT } },
      })

      // THEN: The write succeeds and the response carries the sanitized HTML
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.body).toBe(SANITIZED_RICH_TEXT)

      // AND: The stored column holds the sanitized HTML, not the payload.
      // Asserted as an exact string so the whole allowlist is pinned at once —
      // a partial strip that removed `<script>` but kept `onclick` would still
      // fail here.
      const rows = await executeQuery(`SELECT body FROM articles WHERE id = 1`)
      expect(rows.rows[0].body).toBe(SANITIZED_RICH_TEXT)

      // AND: Reading the record back through the API returns the same value,
      // so no later read path re-introduces the raw markup
      const readBack = await request.get('/api/tables/1/records/1')
      expect((await readBack.json()).fields.body).toBe(SANITIZED_RICH_TEXT)
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-019: PATCH and POST store the same sanitized rich-text for the same payload',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: An articles table with a rich-text `body`.
      // Both rows are created through the API rather than seeded with an
      // explicit `id`: a hardcoded id leaves the Postgres sequence at 1, so
      // the first POST collides and answers 409 instead of exercising the
      // create path at all.
      await startServerWithSchema({
        name: 'test-app',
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
      })
      await createAuthenticatedUser()

      // WHEN: The identical payload is written once through POST...
      const created = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Created', body: HOSTILE_RICH_TEXT } },
      })
      expect(created.status()).toBe(201)
      const createdId = Number((await created.json()).id)

      // ...and once through PATCH, onto a row created benign
      const seeded = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Patched', body: '<p>Draft</p>' } },
      })
      expect(seeded.status()).toBe(201)
      const patchedId = Number((await seeded.json()).id)

      const patched = await request.patch(`/api/tables/1/records/${patchedId}`, {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { body: HOSTILE_RICH_TEXT } },
      })
      expect(patched.status()).toBe(200)

      // THEN: Both verbs leave the column in the same state. One resource must
      // not enforce two different write contracts depending on the verb — this is the invariant
      // asserted here.
      const rows = await executeQuery(
        `SELECT body FROM articles WHERE id IN (${createdId}, ${patchedId}) ORDER BY id`
      )
      const stored = rows.rows.map((row: { body: string }) => row.body)
      expect(stored).toEqual([SANITIZED_RICH_TEXT, SANITIZED_RICH_TEXT])
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-020: PATCH leaves plain-text columns byte-identical — only rich-text is HTML-sanitized',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A table whose text columns are `single-line-text` / `long-text`
      // — neither is rendered as HTML, so neither is a sanitizer target
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [
              { id: 1, name: 'headline', type: 'single-line-text' },
              { id: 2, name: 'summary', type: 'long-text' },
            ],
          },
        ],
      })
      await executeQuery(`INSERT INTO notes (id, headline, summary) VALUES (1, 'Old', 'Old body')`)
      await createAuthenticatedUser()

      // WHEN: Both plain-text columns are PATCHed with values containing markup
      const headline = '5 > 3 && <b>true</b>'
      const summary = 'Literal snippet: <script>alert(1)</script> keep verbatim'
      const response = await request.patch('/api/tables/1/records/1', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { headline, summary } },
      })

      // THEN: Both values round-trip unchanged. This is a scope guard: `sanitizeRichTextFields`
      // selects columns by declared field TYPE, so widening it to every text column would corrupt
      // ordinary prose that merely contains angle brackets.
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.headline).toBe(headline)
      expect(data.fields.summary).toBe(summary)

      const rows = await executeQuery(`SELECT headline, summary FROM notes WHERE id = 1`)
      expect(rows.rows[0].headline).toBe(headline)
      expect(rows.rows[0].summary).toBe(summary)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration
  // Single-server strategy: one startServerWithSchema() boot serves a unioned tables[] schema (15
  // distinct ur_NNN tables, one per @spec). Each test.step hits its own table via /api/tables/N/...
  // and uses a distinct user email (signOut() between fixture calls). @spec tests cover the
  // identical scenarios with their own per-test server.
  // ============================================================================
  test(
    'API-RECORDS-CRUD-OPERATIONS-UPDATE-RECORD-REGRESSION: developer can complete full record update workflow',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      signOut,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned tables schema covering all 15 scenarios', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // UR-001: 200 updated record data
              {
                id: 1,
                name: 'ur_001',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true, unique: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  { id: 3, name: 'updated_at', type: 'updated-at' },
                ],
              },
              // UR-002: 404 non-existent record
              {
                id: 2,
                name: 'ur_002',
                fields: [{ id: 1, name: 'email', type: 'email', required: true }],
              },
              // UR-003: 401 unauthenticated
              {
                id: 3,
                name: 'ur_003',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
              // UR-004: 403 member denied (admin-only update)
              {
                id: 4,
                name: 'ur_004',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
                permissions: { update: ['admin'] },
              },
              // UR-005: 403 viewer denied
              {
                id: 5,
                name: 'ur_005',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'content', type: 'long-text' },
                ],
              },
              // UR-006: admin updates sensitive fields
              {
                id: 6,
                name: 'ur_006',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'salary', type: 'currency', currency: 'USD' },
                ],
              },
              // UR-007: 403 member writes protected salary
              {
                id: 7,
                name: 'ur_007',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email', required: true },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
                ],
                permissions: {
                  fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
                },
              },
              // UR-008: 400 readonly id
              {
                id: 8,
                name: 'ur_008',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'created_at', type: 'created-at' },
                ],
              },
              // UR-009: update only permitted fields
              {
                id: 9,
                name: 'ur_009',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email', required: true },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
                ],
                permissions: {
                  fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
                },
              },
              // UR-010: enforce combined permissions
              {
                id: 10,
                name: 'ur_010',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email', required: true },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
                ],
                permissions: {
                  fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
                },
              },
              // UR-011: 403 first forbidden field
              {
                id: 11,
                name: 'ur_011',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email', required: true },
                  { id: 3, name: 'phone', type: 'phone-number' },
                  { id: 4, name: 'salary', type: 'currency', currency: 'USD' },
                ],
                permissions: {
                  fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
                },
              },
              // UR-012: exclude unreadable salary from response (member-only sees name)
              {
                id: 12,
                name: 'ur_012',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email', required: true },
                  { id: 3, name: 'salary', type: 'currency', currency: 'USD' },
                ],
                permissions: {
                  fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
                },
              },
              // UR-013: activity log on update
              {
                id: 13,
                name: 'ur_013',
                fields: [
                  { id: 1, name: 'id', type: 'autonumber', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                  { id: 3, name: 'status', type: 'single-line-text' },
                ],
              },
              // UR-014: activity log only changed fields
              {
                id: 14,
                name: 'ur_014',
                fields: [
                  { id: 1, name: 'id', type: 'autonumber', required: true },
                  { id: 2, name: 'name', type: 'single-line-text', required: true },
                  { id: 3, name: 'email', type: 'email', required: true },
                  { id: 4, name: 'phone', type: 'phone-number' },
                ],
              },
              // UR-015: capture user_id in activity log
              {
                id: 15,
                name: 'ur_015',
                fields: [
                  { id: 1, name: 'id', type: 'autonumber', required: true },
                  { id: 2, name: 'name', type: 'single-line-text', required: true },
                ],
              },
            ],
          },
          // Short rate-limit window so 15 sequential sign-ups don't trip
          // the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      await test.step('API-TABLES-RECORDS-UPDATE-001: return 200 with updated record data', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO ur_001 (id, email, name)
          VALUES (1, 'old@example.com', 'Old Name')
        `)
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-ur001@example.com' })

        const response = await request.patch('/api/tables/1/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { email: 'new@example.com', name: 'New Name' } },
        })

        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data.fields).toHaveProperty('email')
        expect(data.fields).toHaveProperty('name')
        expect(data.fields).toHaveProperty('updated_at')
        expect(data.id).toBe('1')
        expect(data.fields.email).toBe('new@example.com')
        expect(data.fields.name).toBe('New Name')

        const result = await executeQuery(`SELECT email, name FROM ur_001 WHERE id=1`)
        expect(result.rows[0].email).toBe('new@example.com')
        expect(result.rows[0].name).toBe('New Name')
      })

      await test.step('API-TABLES-RECORDS-UPDATE-002: return 404 Not Found for non-existent record', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-ur002@example.com' })

        const response = await request.patch('/api/tables/2/records/9999', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { email: 'test@example.com' } },
        })

        expect(response.status()).toBe(404)
        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-UPDATE-003: return 401 Unauthorized without auth token', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO ur_003 (id, title) VALUES (1, 'Original Title')
        `)

        const response = await request.patch('/api/tables/3/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Updated Title' } },
        })

        expect(response.status()).toBe(401)
        await expect401Unauthorized(response)
      })

      await test.step('API-TABLES-RECORDS-UPDATE-004: return 404 for member without table update permission (S1)', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO ur_004 (id, name) VALUES (1, 'Alpha Project')
        `)
        await createAuthenticatedMember({ email: 'member-ur004@example.com' })

        const response = await request.patch('/api/tables/4/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Beta Project' } },
        })

        // S1: anti-enumeration
        expect(response.status()).toBe(404)
        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-UPDATE-005: return 404 for viewer (S1)', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO ur_005 (id, title, content) VALUES (1, 'Doc 1', 'Content')
        `)
        await createAuthenticatedViewer({ email: 'viewer-ur005@example.com' })

        const response = await request.patch('/api/tables/5/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Modified Title' } },
        })

        // S1: anti-enumeration
        expect(response.status()).toBe(404)
        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-UPDATE-006: admin can update sensitive fields', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO ur_006 (id, name, salary) VALUES (1, 'John Doe', 75000)
        `)
        await createAuthenticatedAdmin({ email: 'admin-ur006@example.com' })

        const response = await request.patch('/api/tables/6/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { salary: 85_000 } },
        })

        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data.fields).toHaveProperty('salary')
        expect(data.id).toBe('1')
        expect(data.fields.salary).toBe(85_000)

        const result = await executeQuery(`SELECT salary FROM ur_006 WHERE id=1`)
        expect(result.rows[0].salary).toBe('85000')
      })

      await test.step('API-TABLES-RECORDS-UPDATE-007: return 404 when updating protected field (S1)', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO ur_007 (id, name, email, salary)
          VALUES (1, 'Jane Smith', 'jane@example.com', 75000)
        `)
        await createAuthenticatedMember({ email: 'member-ur007@example.com' })

        const response = await request.patch('/api/tables/7/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Jane Updated', salary: 95_000 } },
        })

        // S1: anti-enumeration
        expect(response.status()).toBe(404)
        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')

        const result = await executeQuery(`SELECT salary FROM ur_007 WHERE id=1`)
        expect(result.rows[0].salary).toBe('75000')
      })

      await test.step('API-TABLES-RECORDS-UPDATE-008: return 400 for readonly fields', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO ur_008 (id, title) VALUES (1, 'Important Task')
        `)
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-ur008@example.com' })

        const response = await request.patch('/api/tables/8/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            fields: { id: 999, title: 'Modified Task', created_at: '2025-01-01T00:00:00Z' },
          },
        })

        expect(response.status()).toBe(400)
        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe("Cannot write to readonly field 'id'")
        expect(data.code).toBe('VALIDATION_ERROR')
      })

      await test.step('API-TABLES-RECORDS-UPDATE-009: update only permitted fields', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO ur_009 (id, name, email, salary)
          VALUES (1, 'Alice Cooper', 'alice@example.com', 75000)
        `)
        await createAuthenticatedMember({ email: 'member-ur009@example.com' })

        const response = await request.patch('/api/tables/9/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Alice Updated', email: 'alice.updated@example.com' } },
        })

        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data.fields.name).toBe('Alice Updated')
        expect(data.fields.email).toBe('alice.updated@example.com')
        expect(data.fields).not.toHaveProperty('salary')

        const result = await executeQuery(`SELECT salary FROM ur_009 WHERE id=1`)
        expect(result.rows[0].salary).toBe('75000')
      })

      await test.step('API-TABLES-RECORDS-UPDATE-010: enforce combined permissions', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO ur_010 (id, name, email, salary)
          VALUES (1, 'Bob Wilson', 'bob@example.com', 65000)
        `)
        await createAuthenticatedMember({ email: 'member-ur010@example.com' })

        const response = await request.patch('/api/tables/10/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Bob Updated', email: 'bob.updated@example.com' } },
        })

        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.id).toBe('1')
        expect(data.fields.name).toBe('Bob Updated')
        expect(data.fields.email).toBe('bob.updated@example.com')
        expect(data.fields).not.toHaveProperty('salary')
      })

      await test.step('API-TABLES-RECORDS-UPDATE-011: return 404 for first forbidden field (S1)', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO ur_011 (id, name, email, phone, salary)
          VALUES (1, 'Carol Davis', 'carol@example.com', '555-0100', 70000)
        `)
        await createAuthenticatedMember({ email: 'member-ur011@example.com' })

        const response = await request.patch('/api/tables/11/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Carol Updated', phone: '555-9999', salary: 80_000 } },
        })

        // S1: anti-enumeration
        expect(response.status()).toBe(404)
        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')

        const result = await executeQuery(`
          SELECT name, phone, salary FROM ur_011 WHERE id=1
        `)
        expect(result.rows[0].name).toBe('Carol Davis')
        expect(result.rows[0].phone).toBe('555-0100')
        expect(result.rows[0].salary).toBe('70000')
      })

      await test.step('API-TABLES-RECORDS-UPDATE-012: exclude unreadable fields from response', async () => {
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO ur_012 (id, name, email, salary)
          VALUES (1, 'David Lee', 'david@example.com', 72000)
        `)
        await createAuthenticatedMember({ email: 'member-ur012@example.com' })

        const response = await request.patch('/api/tables/12/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'David Updated' } },
        })

        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.name).toBe('David Updated')
        expect(data.fields).not.toHaveProperty('salary')

        const result = await executeQuery(`SELECT salary FROM ur_012 WHERE id=1`)
        expect(result.rows[0].salary).toBe('72000')
      })

      await test.step('API-TABLES-RECORDS-UPDATE-013: create activity log entry when record is updated', async () => {
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-ur013@example.com',
        })
        await executeQuery(`
          INSERT INTO ur_013 (id, title, status)
          VALUES (1, 'Original Title', 'pending')
        `)

        const response = await request.patch('/api/tables/13/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Updated Title', status: 'completed' } },
        })

        expect(response.status()).toBe(200)

        const logs = await executeQuery(`
          SELECT * FROM system.activity_logs
          WHERE table_name = 'ur_013' AND action = 'update' AND record_id = '1'
          ORDER BY created_at DESC
          LIMIT 1
        `)

        expect(logs.rows).toHaveLength(1)
        const log = logs.rows[0]
        expect(log.action).toBe('update')
        expect(log.user_id).toBe(user.id)
        expect(log.table_id).toBe('13')
        expect(log.record_id).toBe('1')

        const changes = log.changes
        expect(changes.before.title).toBe('Original Title')
        expect(changes.before.status).toBe('pending')
        expect(changes.after.title).toBe('Updated Title')
        expect(changes.after.status).toBe('completed')
      })

      await test.step('API-TABLES-RECORDS-UPDATE-014: only log changed fields in activity log', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-ur014@example.com' })
        await executeQuery(`
          INSERT INTO ur_014 (id, name, email, phone)
          VALUES (1, 'John Doe', 'john@example.com', '555-1234')
        `)

        const response = await request.patch('/api/tables/14/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Jane Doe' } },
        })

        expect(response.status()).toBe(200)

        const logs = await executeQuery(`
          SELECT changes FROM system.activity_logs
          WHERE table_name = 'ur_014' AND action = 'update' AND record_id = '1'
          ORDER BY created_at DESC
          LIMIT 1
        `)

        const changes = logs.rows[0].changes
        expect(changes).toEqual({ before: { name: 'John Doe' }, after: { name: 'Jane Doe' } })
      })

      await test.step('API-TABLES-RECORDS-UPDATE-015: capture user_id who made the update', async () => {
        await signOut().catch(() => {})
        const { user: user1 } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-ur015@example.com',
        })
        await executeQuery(`
          INSERT INTO ur_015 (id, name) VALUES (1, 'Item A')
        `)

        const response = await request.patch('/api/tables/15/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { name: 'Item B' } },
        })

        expect(response.status()).toBe(200)

        const logs = await executeQuery(`
          SELECT user_id FROM system.activity_logs
          WHERE table_name = 'ur_015' AND action = 'update' AND record_id = '1'
          ORDER BY created_at DESC
          LIMIT 1
        `)

        expect(logs.rows[0].user_id).toBe(user1.id)
      })

      await test.step('APP-RECORDS-CRUD-SQLITE-002: PATCH round-trips native JS types under SQLite', async () => {
        // Own boot: the SQLite lane needs `{ databaseEngine: 'sqlite' }`, so it
        // re-boots here. The seed writes the SQLite-native `1` for the boolean
        // column, so a read path that forwarded storage values verbatim would
        // return `0`/`1` instead of `false`/`true` and fail here.
        await startServerWithSchema(
          {
            name: 'sqlite-update-record-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  { id: 2, name: 'price', type: 'number' },
                  { id: 3, name: 'in_stock', type: 'checkbox' },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedUser({ email: 'sqlite-update-writer@example.com' })
        await executeQuery(`INSERT INTO products (name, price, in_stock) VALUES (?, ?, ?)`, [
          'Wireless Mouse',
          10,
          1,
        ])

        const updated = await request.patch('/api/tables/1/records/1', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            fields: { name: 'Wireless Mouse Pro', price: 49.95, in_stock: false },
          },
        })
        expect(updated.status()).toBe(200)
        const body = await updated.json()
        expect(body.id).toBe('1')
        expect(body.fields.name).toBe('Wireless Mouse Pro')
        expect(typeof body.fields.price).toBe('number')
        expect(body.fields.price).toBe(49.95)
        expect(typeof body.fields.in_stock).toBe('boolean')
        expect(body.fields.in_stock).toBe(false)
      })

      // ── Story 1: developer can update records carrying a user_id column

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-UPDATE-RECORD-USER-ID-REGRESSION: developer can update records carrying a user_id column', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'uu_016',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'user_id', type: 'integer' },
                  ],
                },
                {
                  id: 2,
                  name: 'uu_017',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'user_id', type: 'integer' },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery(`INSERT INTO uu_016 (id, title, user_id) VALUES (1, 'Draft brief', 3)`)
          await executeQuery(`INSERT INTO uu_017 (id, title, user_id) VALUES (1, 'Draft brief', 3)`)
          await createAuthenticatedUser()
        })

        await test.step('API-TABLES-RECORDS-UPDATE-016: PATCH persists a user_id sent alongside other fields', async () => {
          const response = await request.patch('/api/tables/1/records/1', {
            data: { fields: { title: 'Draft brief v2', user_id: 8 } },
          })
          expect(response.status()).toBe(200)
          const data = await response.json()
          expect(data.fields.title).toBe('Draft brief v2')
          expect(data.fields.user_id).toBe(8)

          const readBack = await request.get('/api/tables/1/records/1')
          expect((await readBack.json()).fields.user_id).toBe(8)

          const rows = await executeQuery(`SELECT user_id FROM uu_016 WHERE id = 1`)
          expect(Number(rows.rows[0].user_id)).toBe(8)
        })

        await test.step('API-TABLES-RECORDS-UPDATE-017: PATCH persists a user_id sent as the only field', async () => {
          const response = await request.patch('/api/tables/2/records/1', {
            data: { fields: { user_id: 8 } },
          })
          expect(response.status()).toBe(200)
          expect((await response.json()).fields.user_id).toBe(8)

          const readBack = await request.get('/api/tables/2/records/1')
          expect((await readBack.json()).fields.user_id).toBe(8)

          // Asserting against the seeded 3 is what makes the silent no-op visible
          const rows = await executeQuery(`SELECT user_id FROM uu_017 WHERE id = 1`)
          expect(Number(rows.rows[0].user_id)).toBe(8)
        })
      }

      // ── Story 2: developer cannot smuggle markup into a rich-text column through the update path

      {
        await test.step('API-RECORDS-CRUD-OPERATIONS-UPDATE-RECORD-SANITIZE-REGRESSION: developer cannot smuggle markup into a rich-text column through the update path', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'us_articles',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'body', type: 'rich-text' },
                  ],
                },
                {
                  id: 2,
                  name: 'us_notes',
                  fields: [
                    { id: 1, name: 'headline', type: 'single-line-text' },
                    { id: 2, name: 'summary', type: 'long-text' },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery(
            `INSERT INTO us_notes (id, headline, summary) VALUES (1, 'Old', 'Old')`
          )
          await createAuthenticatedUser()
        })

        await test.step('API-TABLES-RECORDS-UPDATE-018: PATCH sanitizes a rich-text field before persistence', async () => {
          const created = await request.post('/api/tables/1/records', {
            data: { fields: { title: 'Quarterly review', body: '<p>Draft</p>' } },
          })
          expect(created.status()).toBe(201)
          const id = Number((await created.json()).id)

          const response = await request.patch(`/api/tables/1/records/${id}`, {
            data: { fields: { body: HOSTILE_RICH_TEXT } },
          })
          expect(response.status()).toBe(200)
          expect((await response.json()).fields.body).toBe(SANITIZED_RICH_TEXT)

          const readBack = await request.get(`/api/tables/1/records/${id}`)
          expect((await readBack.json()).fields.body).toBe(SANITIZED_RICH_TEXT)

          const rows = await executeQuery(`SELECT body FROM us_articles WHERE id = ${id}`)
          expect(rows.rows[0].body).toBe(SANITIZED_RICH_TEXT)
        })

        await test.step('API-TABLES-RECORDS-UPDATE-019: PATCH and POST store the same sanitized rich-text for the same payload', async () => {
          const created = await request.post('/api/tables/1/records', {
            data: { fields: { title: 'Created', body: HOSTILE_RICH_TEXT } },
          })
          expect(created.status()).toBe(201)
          const createdId = Number((await created.json()).id)

          const seeded = await request.post('/api/tables/1/records', {
            data: { fields: { title: 'Patched', body: '<p>Draft</p>' } },
          })
          expect(seeded.status()).toBe(201)
          const patchedId = Number((await seeded.json()).id)

          const patched = await request.patch(`/api/tables/1/records/${patchedId}`, {
            data: { fields: { body: HOSTILE_RICH_TEXT } },
          })
          expect(patched.status()).toBe(200)

          const rows = await executeQuery(
            `SELECT body FROM us_articles WHERE id IN (${createdId}, ${patchedId}) ORDER BY id`
          )
          expect(rows.rows.map((row: { body: string }) => row.body)).toEqual([
            SANITIZED_RICH_TEXT,
            SANITIZED_RICH_TEXT,
          ])
        })

        await test.step('API-TABLES-RECORDS-UPDATE-020: PATCH leaves plain-text columns byte-identical', async () => {
          const headline = '5 > 3 && <b>true</b>'
          const summary = 'Literal snippet: <script>alert(1)</script> keep verbatim'
          const response = await request.patch('/api/tables/2/records/1', {
            data: { fields: { headline, summary } },
          })
          expect(response.status()).toBe(200)
          const data = await response.json()
          expect(data.fields.headline).toBe(headline)
          expect(data.fields.summary).toBe(summary)

          const rows = await executeQuery(`SELECT headline, summary FROM us_notes WHERE id = 1`)
          expect(rows.rows[0].headline).toBe(headline)
          expect(rows.rows[0].summary).toBe(summary)
        })
      }

      // ── Story 3: a developer edits array-valued fields on a record

      {
        for (const dialect of ['postgres', 'sqlite'] as const) {
          const { second, third } =
            await test.step('API-RECORDS-CRUD-OPERATIONS-UPDATE-ARRAY-FIELDS-REGRESSION: a developer edits array-valued fields on a record', async () => {
              // GIVEN: one articles table carrying both a text[] and a JSONB array field
              await startServerWithSchema(
                {
                  name: 'test-app',
                  auth: { strategies: [{ type: 'emailAndPassword' }] },
                  tables: [
                    {
                      id: 1,
                      name: 'articles',
                      fields: [
                        { id: 1, name: 'title', type: 'single-line-text', required: true },
                        {
                          id: 2,
                          name: 'tags',
                          type: 'multi-select',
                          options: ['Urgent', 'Review', 'Archived'],
                        },
                        { id: 3, name: 'labels', type: 'array', itemType: 'text' },
                        { id: 4, name: 'attachments', type: 'multiple-attachments' },
                      ],
                    },
                  ],
                },
                { freshDatabase: true, databaseEngine: dialect }
              )
              await createAuthenticatedUser()
              const [first, second, third] = await Promise.all(
                ['cover.png', 'chart.png', 'appendix.pdf'].map((name) =>
                  uploadAttachment(request, name)
                )
              )
              const created = await request.post('/api/tables/1/records', {
                data: { title: 'Quarterly review', tags: ['Review'], attachments: [first] },
              })
              expect(created.status()).toBe(201)
              return { second, third }
            })

          await test.step('API-TABLES-RECORDS-UPDATE-021: a multi-select round-trips at every arity', async () => {
            for (const value of [['Urgent', 'Archived'], ['Review'], []]) {
              const res = await request.patch('/api/tables/1/records/1', { data: { tags: value } })
              expect(res.status()).toBe(200)
              const record = await (await request.get('/api/tables/1/records/1')).json()
              expect(Array.isArray(record.fields.tags)).toBe(true)
              expect(record.fields.tags).toEqual(value)
            }
          })

          await test.step('API-TABLES-RECORDS-UPDATE-022: a sibling array-valued field round-trips too', async () => {
            const res = await request.patch('/api/tables/1/records/1', {
              data: { labels: ['beta', 'gamma'] },
            })
            expect(res.status()).toBe(200)
          })

          await test.step('API-TABLES-RECORDS-UPDATE-023: a JSONB array column takes the values it is given', async () => {
            const res = await request.patch('/api/tables/1/records/1', {
              data: { attachments: [second, third] },
            })
            expect(res.status()).toBe(200)
            const record = await (await request.get('/api/tables/1/records/1')).json()
            expect(record.fields.attachments.map((a: { key: string }) => a.key)).toEqual([
              second,
              third,
            ])
          })
        }
      }

      // ── Story 4: a member cannot move a shared note out of their reach by naming a user_id they may not write

      {
        const { bob, alice } =
          await test.step('API-RECORDS-CRUD-OPERATIONS-UPDATE-RECORD-USER-ID-REGRESSION-2: a member cannot move a shared note out of their reach by naming a user_id they may not write', async () => {
            await startServerWithSchema(sharedNotesApp, { freshDatabase: true })
            const bob = await createAuthenticatedMember({ email: 'bob@team-notes.example' })
            const alice = await createAuthenticatedMember({ email: 'alice@team-notes.example' })
            await executeQuery(
              `INSERT INTO notes (id, title, user_id, shared) VALUES
    (1, 'Offsite agenda', '${bob.user.id}', 'yes'),
    (2, 'Q3 hiring plan', '${bob.user.id}', 'yes')`
            )
            return { bob, alice }
          })

        await test.step('API-TABLES-RECORDS-UPDATE-024: a PATCH whose user_id the role may not write is checked against the row as it will be written, not the row it asked for', async () => {
          const retitled = await request.patch('/api/tables/notes/records/1', {
            data: { fields: { title: 'Offsite agenda, day two' } },
          })
          expect(retitled.status()).toBe(200)
          const smuggled = await request.patch('/api/tables/notes/records/2', {
            data: { fields: { shared: 'no', user_id: alice.user.id } },
          })
          expect(smuggled.status()).toBe(404)
          const { rows } = await executeQuery('SELECT user_id, shared FROM notes WHERE id = 2')
          expect(rows[0]).toEqual({ user_id: bob.user.id, shared: 'yes' })
        })
      }

      // ── Story 5: an update is one write — with its links, and with its optimistic-lock token

      {
        await test.step('Setup: boot articles <-> tags and a tasks table tracking updated_at', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'articles',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text', required: true },
                    {
                      id: 2,
                      name: 'tags',
                      type: 'relationship',
                      relatedTable: 'tags',
                      relationType: 'many-to-many',
                      reciprocalField: 'articles',
                    },
                  ],
                },
                {
                  id: 2,
                  name: 'tags',
                  fields: [
                    { id: 1, name: 'label', type: 'single-line-text', required: true },
                    {
                      id: 2,
                      name: 'articles',
                      type: 'relationship',
                      relatedTable: 'articles',
                      relationType: 'many-to-many',
                      reciprocalField: 'tags',
                    },
                  ],
                },
                {
                  id: 3,
                  name: 'tasks',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'updated_at', type: 'updated-at' },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedUser({ email: 'editor@one-write.example' })
        })

        await test.step('API-TABLES-RECORDS-UPDATE-028: an update whose second new link fails keeps the previous values and links', async () => {
          await executeQuery(
            "INSERT INTO tags (id, label) VALUES (101, 'engineering'), (102, 'security'), (103, 'release notes')"
          )
          await executeQuery(
            "INSERT INTO articles (id, title) VALUES (201, 'Draft: hardening the API')"
          )
          await executeQuery('INSERT INTO articles_tags (article_id, tag_id) VALUES (201, 101)')
          await refuseOneJunctionInsert(executeQuery, 'postgres', {
            junction: 'articles_tags',
            column: 'tag_id',
            refusedId: 102,
          })

          const refused = await request.patch('/api/tables/articles/records/201', {
            data: { fields: { title: 'Hardening the API', tags: [103, 102] } },
          })
          expect(refused.status()).toBe(500)
          const article = await executeQuery('SELECT title FROM articles WHERE id = 201')
          expect(article.rows[0].title).toBe('Draft: hardening the API')
          const links = await executeQuery(
            'SELECT tag_id FROM articles_tags WHERE article_id = 201 ORDER BY tag_id'
          )
          expect(links.rows.map((row) => Number(row.tag_id))).toEqual([101])

          await liftJunctionFault(executeQuery, 'postgres', 'articles_tags')
          const retry = await request.patch('/api/tables/articles/records/201', {
            data: { fields: { title: 'Hardening the API', tags: [103, 102] } },
          })
          expect(retry.status()).toBe(200)
          const relinked = await executeQuery(
            'SELECT tag_id FROM articles_tags WHERE article_id = 201 ORDER BY tag_id'
          )
          expect(relinked.rows.map((row) => Number(row.tag_id))).toEqual([101, 102, 103])
        })

        await test.step('API-TABLES-RECORDS-UPDATE-029: two edits with the same updatedAt token apply exactly one; the other answers 409', async () => {
          await executeQuery(
            "INSERT INTO tasks (id, title) VALUES (1, 'Prepare the launch checklist')"
          )
          const stored = await executeQuery(
            "SELECT (EXTRACT(EPOCH FROM date_trunc('milliseconds', updated_at)) * 1000)::bigint" +
              ' AS epoch_ms FROM tasks WHERE id = 1'
          )
          const readToken = new Date(Number(stored.rows[0].epoch_ms)).toISOString()
          await executeQuery(`
            CREATE FUNCTION hold_first_edit() RETURNS trigger AS $$
            BEGIN
              IF NEW.title = 'Checklist (edited in tab A)' THEN
                PERFORM pg_sleep(2);
              END IF;
              RETURN NEW;
            END
            $$ LANGUAGE plpgsql
          `)
          await executeQuery(
            'CREATE TRIGGER hold_first_edit BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION hold_first_edit()'
          )

          const tabA = request.patch('/api/tables/tasks/records/1', {
            data: { fields: { title: 'Checklist (edited in tab A)' }, updatedAt: readToken },
          })
          await expect
            .poll(
              async () =>
                Number(
                  (
                    await executeQuery(
                      "SELECT COUNT(*) AS sleeping FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND datname = current_database()"
                    )
                  ).rows[0].sleeping
                ),
              { timeout: 5000 }
            )
            .toBe(1)
          const tabB = request.patch('/api/tables/tasks/records/1', {
            data: { fields: { title: 'Checklist (edited in tab B)' }, updatedAt: readToken },
          })
          const [answerA, answerB] = await Promise.all([tabA, tabB])

          expect([answerA.status(), answerB.status()].sort()).toEqual([200, 409])
          const [winner, loser] = answerA.status() === 200 ? [answerA, answerB] : [answerB, answerA]
          expect((await loser.json()).code).toBe('CONFLICT')
          const final = await executeQuery('SELECT title FROM tasks WHERE id = 1')
          expect(final.rows[0].title).toBe((await winner.json()).fields.title)
        })
      }

      // ── Story 6: how a many-to-many list in an update is written — adding by
      // default, or replacing the list with `linkLists: 'replace'`

      {
        let mayaId = ''
        /** Re-link the project to exactly these labels before a step. */
        const linkProjectTo = (labelIds: readonly number[]) =>
          executeQuery([
            'DELETE FROM projects_labels WHERE project_id = 100',
            `INSERT INTO projects_labels (project_id, label_id) VALUES ${labelIds.map((id) => `(100, ${id})`).join(', ')}`,
          ])

        await test.step('Setup: boot the studio desk, labels hidden by a row-level read rule', async () => {
          await startServerWithSchema(labelledProjectsDesk, { freshDatabase: true })
          const maya = await createAuthenticatedMember({ email: 'maya@studio.example' })
          mayaId = maya.user.id
          await executeQuery([
            STUDIO_LABELS,
            `INSERT INTO projects (id, title, owner_id) VALUES (100, 'Studio rebrand', '${mayaId}')`,
          ])
        })

        await test.step('API-TABLES-RECORDS-UPDATE-033: an update without linkLists adds the links a list names and removes none', async () => {
          await linkProjectTo([1, 2])
          const response = await request.patch('/api/tables/projects/records/100', {
            data: { fields: { labels: [4] } },
          })
          expect(response.status()).toBe(200)
          expect(await labelsOfProject(executeQuery)).toEqual([1, 2, 4])
        })

        await test.step('API-TABLES-RECORDS-UPDATE-037: an update naming only a list answers the count as it stands after, and its receipt names the record', async () => {
          await linkProjectTo([1])
          const response = await request.patch('/api/tables/projects/records/100', {
            data: { fields: { labels: [4] } },
          })
          expect(response.status()).toBe(200)
          const { fields } = (await response.json()) as { fields: Record<string, unknown> }
          expect(Number(fields['label_count'])).toBe(2)
          const receipt = JSON.parse(response.headers()['x-sovrium-wrote'] ?? '{"tables":[]}') as {
            readonly tables: ReadonlyArray<{
              readonly table: string
              readonly ids?: readonly string[]
            }>
          }
          expect(receipt.tables.map((entry) => [entry.table, entry.ids?.map(String)])).toEqual([
            ['projects', ['100']],
          ])
        })

        await test.step('API-TABLES-RECORDS-UPDATE-038: an update naming a field and a list answers the count as it stands after', async () => {
          await linkProjectTo([1])
          const response = await request.patch('/api/tables/projects/records/100', {
            data: { fields: { title: 'Studio rebrand 2027', labels: [4] } },
          })
          expect(response.status()).toBe(200)
          const { fields } = (await response.json()) as { fields: Record<string, unknown> }
          expect(fields['title']).toBe('Studio rebrand 2027')
          expect([...(fields['labels'] as unknown[])].map(String).sort()).toEqual(['1', '4'])
          expect(Number(fields['label_count'])).toBe(2)
          // The steps that follow read the project under the title it was seeded with.
          const restored = await request.patch('/api/tables/projects/records/100', {
            data: { fields: { title: 'Studio rebrand' } },
          })
          expect(restored.status()).toBe(200)
        })

        await test.step('API-TABLES-RECORDS-UPDATE-030: a replacing update keeps exactly the links each named list holds', async () => {
          await linkProjectTo([1, 2])
          const response = await request.patch('/api/tables/projects/records/100', {
            data: { fields: { labels: [1, 4] }, linkLists: 'replace' },
          })
          expect(response.status()).toBe(200)
          expect(await labelsOfProject(executeQuery)).toEqual([1, 4])
          const { fields } = (await response.json()) as { fields: { labels: unknown[] } }
          expect([...fields.labels].map(String).sort()).toEqual(['1', '4'])
        })

        await test.step('API-TABLES-RECORDS-UPDATE-031: a refused replacing update removes none of the links it left out', async () => {
          await linkProjectTo([1, 2, 4])
          const badValue = await request.patch('/api/tables/projects/records/100', {
            data: {
              fields: { labels: [1], contact_email: 'press at studio' },
              linkLists: 'replace',
            },
          })
          expect(badValue.status()).toBe(422)
          expect(await labelsOfProject(executeQuery)).toEqual([1, 2, 4])

          const handedOver = await request.patch('/api/tables/projects/records/100', {
            data: { fields: { labels: [1], owner_id: 'theo-user' }, linkLists: 'replace' },
          })
          expect(handedOver.status()).toBe(404)
          expect(await labelsOfProject(executeQuery)).toEqual([1, 2, 4])
          const owner = await executeQuery('SELECT owner_id FROM projects WHERE id = 100')
          expect(owner.rows[0]?.owner_id).toBe(mayaId)

          const stale = await request.patch('/api/tables/projects/records/100', {
            data: {
              fields: { labels: [1] },
              linkLists: 'replace',
              updatedAt: '2020-01-01T00:00:00.000Z',
            },
          })
          expect(stale.status()).toBe(409)
          expect(await labelsOfProject(executeQuery)).toEqual([1, 2, 4])

          const accepted = await request.patch('/api/tables/projects/records/100', {
            data: { fields: { labels: [1] }, linkLists: 'replace' },
          })
          expect(accepted.status()).toBe(200)
          expect(await labelsOfProject(executeQuery)).toEqual([1])
        })

        await test.step('API-TABLES-RECORDS-UPDATE-032: a replacing update never removes a link to a record the caller may not read', async () => {
          await linkProjectTo([1, 2, 3])
          const before = await request.get('/api/tables/projects/records/100')
          const read = (await before.json()) as { fields: { labels: unknown[] } }
          expect([...read.fields.labels].map(String).sort()).toEqual(['1', '2'])
          const response = await request.patch('/api/tables/projects/records/100', {
            data: { fields: { labels: [1] }, linkLists: 'replace' },
          })
          expect(response.status()).toBe(200)
          expect(await labelsOfProject(executeQuery)).toEqual([1, 3])
        })
      }

      // ── Story 7: a computed field is refused on update as it is on create

      {
        let before: Awaited<ReturnType<typeof billingRows>>

        await test.step('Setup: boot the billing desk with one client owing on one invoice', async () => {
          await startServerWithSchema(BILLING_DESK, { freshDatabase: true })
          await createAuthenticatedUser({ email: 'lea@billing.example' })
          await seedBillingDesk(request)
          before = await billingRows(executeQuery)
        })

        await test.step('API-TABLES-RECORDS-UPDATE-035: an update naming several computed fields names every one in field order, and writes nothing', async () => {
          const response = await request.patch('/api/tables/invoices/records/1', {
            data: { fields: { amount: 90, amount_with_tax: 108, invoice_number: 4200 } },
          })
          expect(response.status()).toBe(400)
          const body = await response.json()
          expect(body.field).toBe('invoice_number')
          expect(body.errors.map((error: { field: string }) => error.field)).toEqual([
            'invoice_number',
            'amount_with_tax',
          ])
          expect(await billingRows(executeQuery)).toEqual(before)
        })

        await test.step('API-TABLES-RECORDS-UPDATE-036: an update clearing a computed field with null is refused the same way, and writes nothing', async () => {
          const response = await request.patch('/api/tables/clients/records/1', {
            data: { fields: { name: 'Closed', outstanding: null } },
          })
          expect(response.status()).toBe(400)
          const body = await response.json()
          expect(body.field).toBe('outstanding')
          expect(body.message).toBe("Cannot write to readonly field 'outstanding'")
          expect(await billingRows(executeQuery)).toEqual(before)
        })

        await test.step('API-TABLES-RECORDS-UPDATE-034: an update naming a formula, a rollup or an autonumber field is refused with 400 naming it, and writes nothing else it carries', async () => {
          const attempts = [
            {
              path: '/api/tables/invoices/records/1',
              fields: { note: 'Paid', invoice_number: 42 },
            },
            {
              path: '/api/tables/clients/records/1',
              fields: { name: 'Northwind', outstanding: 0 },
            },
            {
              path: '/api/tables/invoices/records/1',
              fields: { note: 'Paid', amount_with_tax: 0 },
            },
          ]
          for (const attempt of attempts) {
            const field = Object.keys(attempt.fields)[1]!
            const response = await request.patch(attempt.path, { data: { fields: attempt.fields } })
            expect(response.status(), `${field}: ${await response.text()}`).toBe(400)
            const body = await response.json()
            expect(body.code).toBe('VALIDATION_ERROR')
            expect(body.field).toBe(field)
            expect(body.errors).toEqual([
              { field, message: `Cannot write to readonly field '${field}'` },
            ])
            expect(await billingRows(executeQuery)).toEqual(before)
          }

          const plain = await request.patch('/api/tables/invoices/records/1', {
            data: { fields: { note: 'Paid by transfer', amount: 150 } },
          })
          expect(plain.status(), await plain.text()).toBe(200)
          expect((await billingRows(executeQuery)).invoice.amount_with_tax).toBe(180)

          await createAuthenticatedViewer({ email: 'theo@billing.example' })
          const viewerAttempt = await request.patch('/api/tables/invoices/records/1', {
            data: { fields: { amount_with_tax: 0 } },
          })
          expect(viewerAttempt.status()).toBe(404)
        })
      }

      await test.step('API-TABLES-RECORDS-UPDATE-039: on SQLite a single update of a table nothing computes costs one statement fewer than a numbered one; on PostgreSQL the same', async () => {
        const extraForNumbered = { sqlite: 1, postgres: 0 } as const
        for (const dialect of ['postgres', 'sqlite'] as const) {
          await signOut()
          await startServerWithSchema(REPAIR_DESK, {
            freshDatabase: true,
            databaseEngine: dialect,
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
          })
          await createAuthenticatedUser({ email: 'noor@repair-desk.example' })
          for (const table of ['tickets', 'numbered_tickets']) {
            await executeQuery(
              `INSERT INTO ${table} (title, status) VALUES ('Boiler pressure drops overnight', 'open')`
            )
          }
          const setStatus = async (table: string, status: string): Promise<number> => {
            const response = await request.patch(`/api/tables/${table}/records/1`, {
              data: { fields: { status } },
            })
            expect(response.status(), await response.text()).toBe(200)
            expect((await response.json()).fields.status).toBe(status)
            return readStatementCount(response)
          }
          await setStatus('tickets', 'triaged')
          await setStatus('numbered_tickets', 'triaged')
          const plain = await setStatus('tickets', 'in repair')
          const numbered = await setStatus('numbered_tickets', 'in repair')
          expect(
            numbered - plain,
            `on ${dialect} the plain update issued ${plain} statements against ${numbered} for the numbered one`
          ).toBe(extraForNumbered[dialect])
          const stored = await executeQuery(
            `SELECT (SELECT status FROM tickets WHERE id = 1) AS plain, (SELECT status FROM numbered_tickets WHERE id = 1) AS numbered`
          )
          expect(stored.rows[0]).toEqual({ plain: 'in repair', numbered: 'in repair' })
        }
      })
    }
  )

  // ==========================================================================
  // ARRAY-VALUED UPDATE: every write path binds an array by its column's type
  //
  // There are THREE UPDATE paths: the upsert, the plain `PATCH` and
  // `PATCH /batch`. All three go through `buildUpdateSetClauseCRUD`, which
  // needs the column types: without them an array bound for a `text[]` column
  // (`multi-select`, `array` of text) would be encoded as JSON, and PostgreSQL
  // refuses that cast. A `jsonb` column (`multiple-attachments`) takes the JSON
  // encoding, so API-TABLES-RECORDS-UPDATE-023 holds the other half: encoding
  // every array as `text[]` would corrupt the JSONB ones.
  //
  // SQLite has no native array type and stores JSON text, so a SQLite-only spec
  // would prove nothing here. Hence `eachDialect`.
  //
  // Lengths 0, 1 and many are all exercised: `[]` is the "clear this field"
  // gesture a UI emits, and one element is the case a scalar can stand in for.
  // ==========================================================================
  eachDialect('Array-valued record update', (dialect) => {
    test(
      'API-TABLES-RECORDS-UPDATE-021: PATCH stores a multi-select as an array at every arity',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: an articles table with a multi-select `tags` field (text[])
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'articles',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'tags',
                    type: 'multi-select',
                    options: ['Urgent', 'Review', 'Archived'],
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        // GIVEN (control): the CREATE path stores the same value intact.
        // Asserted in-test so a red assertion below can only mean the UPDATE
        // path — not the field type, the option list, or the dialect.
        const created = await request.post('/api/tables/1/records', {
          data: { title: 'Quarterly review', tags: ['Urgent', 'Review'] },
        })
        expect(created.status()).toBe(201)
        expect((await created.json()).fields.tags).toEqual(['Urgent', 'Review'])

        // WHEN: the same field is updated through PATCH with SEVERAL options
        const many = await request.patch('/api/tables/1/records/1', {
          data: { tags: ['Urgent', 'Archived'] },
        })

        // THEN: the update succeeds and the value round-trips identically.
        expect(many.status()).toBe(200)
        expect((await (await request.get('/api/tables/1/records/1')).json()).fields.tags).toEqual([
          'Urgent',
          'Archived',
        ])

        // WHEN: the field is updated to exactly ONE option
        const one = await request.patch('/api/tables/1/records/1', {
          data: { tags: ['Review'] },
        })

        // THEN: it is stored as a ONE-ELEMENT ARRAY, not the bare string
        // "Review". The arity-1 case is asserted on its SHAPE and not merely on the status line.
        expect(one.status()).toBe(200)
        const afterOne = await (await request.get('/api/tables/1/records/1')).json()
        expect(Array.isArray(afterOne.fields.tags)).toBe(true)
        expect(afterOne.fields.tags).toEqual(['Review'])

        // WHEN: the field is CLEARED with an empty array — the gesture a UI
        // emits when the last chip is removed
        const none = await request.patch('/api/tables/1/records/1', { data: { tags: [] } })

        // THEN: it is stored as an empty array, and the record survives
        expect(none.status()).toBe(200)
        const afterNone = await (await request.get('/api/tables/1/records/1')).json()
        expect(afterNone.fields.tags).toEqual([])
        expect(afterNone.fields.title).toBe('Quarterly review')
      }
    )
  })

  // The sibling text[] type. Postgres-only BY CONSTRUCTION, not by omission: SQLite has no native
  // array type to cast a JSON literal into. `array` reaches the identical
  // `buildUpdateSetClauseCRUD` call through a different field type and a different column
  // generator.
  //
  // (How an `array` field reads back is `APP-TABLES-FIELD-TYPES-ARRAY-008` in
  // `specs/tables/field-types/advanced/array.spec.ts`, on both engines.)
  test(
    'API-TABLES-RECORDS-UPDATE-022: PATCH stores an array field as an array, not JSON',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an articles table with an `array` field of text items (text[])
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'labels', type: 'array', itemType: 'text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // GIVEN (control): CREATE stores the array intact
      const created = await request.post('/api/tables/1/records', {
        data: { title: 'Release notes', labels: ['alpha'] },
      })
      expect(created.status()).toBe(201)
      expect((await created.json()).fields.labels).toEqual(['alpha'])

      // WHEN: the field is updated through PATCH
      const updated = await request.patch('/api/tables/1/records/1', {
        data: { labels: ['beta', 'gamma'] },
      })

      // THEN: the update succeeds and round-trips.
      expect(updated.status()).toBe(200)
      expect((await (await request.get('/api/tables/1/records/1')).json()).fields.labels).toEqual([
        'beta',
        'gamma',
      ])
    }
  )

  eachDialect('JSONB-valued record update', (dialect) => {
    test(
      'API-TABLES-RECORDS-UPDATE-023: PATCH leaves a JSONB array column encoded as JSON',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: an articles table whose `attachments` field is JSONB-backed.
        //
        // Encoding every array as a `text[]` literal would serve multi-select and silently corrupt
        // every JSONB column that legitimately holds an array of primitives. The whole reason
        // `encodeColumnValue` introspects the column instead of guessing is that a JSON literal on
        // a `text[]` column fails LOUDLY while a `text[]` literal on a JSONB column would not.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'articles',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'attachments', type: 'multiple-attachments' },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        // AND: two files really uploaded to the column's (default) bucket
        const logo = await uploadAttachment(request, 'logo.png')
        const brandGuide = await uploadAttachment(request, 'brand-guide.pdf')

        const created = await request.post('/api/tables/1/records', {
          data: { title: 'Press kit', attachments: [logo] },
        })
        expect(created.status()).toBe(201)

        // WHEN: the JSONB array column is updated with several entries
        const updated = await request.patch('/api/tables/1/records/1', {
          data: { attachments: [logo, brandGuide] },
        })

        // THEN: both files are stored and readable
        expect(updated.status()).toBe(200)
        const record = await (await request.get('/api/tables/1/records/1')).json()
        expect(record.fields.attachments.map((a: { key: string }) => a.key)).toEqual([
          logo,
          brandGuide,
        ])
      }
    )
  })

  // ==========================================================================
  // A write the role may not make in full is checked as it will be written
  // (API-TABLES-RECORDS-UPDATE-024).
  //
  // A `user_id` the caller may not write is dropped from a PATCH rather than
  // refused, so the row-level write rule judges the change that remains: a
  // member who may edit a shared note and sends `shared: no` with her own
  // `user_id` is judged on `shared` alone.
  // ==========================================================================
  const sharedNotesApp = {
    name: 'team-notes',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'notes',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'user_id', type: 'single-line-text' as const },
          { id: 3, name: 'shared', type: 'single-line-text' as const },
        ],
        permissions: {
          read: 'authenticated' as const,
          update: 'authenticated' as const,
          fields: [{ field: 'user_id', write: ['admin'] }],
        },
        rowLevelPermissions: {
          read: {
            when: {
              logic: 'or' as const,
              conditions: [
                { field: 'user_id', operator: 'eq' as const, value: '$currentUser.id' },
                { field: 'shared', operator: 'eq' as const, value: 'yes' },
              ],
            },
          },
          write: {
            when: {
              logic: 'or' as const,
              conditions: [
                { field: 'user_id', operator: 'eq' as const, value: '$currentUser.id' },
                { field: 'shared', operator: 'eq' as const, value: 'yes' },
              ],
            },
          },
        },
      },
    ],
  }

  test(
    'API-TABLES-RECORDS-UPDATE-024: a PATCH whose user_id the role may not write is checked against the row as it will be written, not the row it asked for',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Bob's two notes, shared with the team, and Alice, a member who
      // may edit a shared note but may not reassign one
      await startServerWithSchema(sharedNotesApp)
      const bob = await createAuthenticatedMember({ email: 'bob@team-notes.example' })
      const alice = await createAuthenticatedMember({ email: 'alice@team-notes.example' })
      await executeQuery(
        `INSERT INTO notes (id, title, user_id, shared) VALUES
          (1, 'Offsite agenda', '${bob.user.id}', 'yes'),
          (2, 'Q3 hiring plan', '${bob.user.id}', 'yes')`
      )

      // WHEN (control): Alice retitles the first shared note
      const retitled = await request.patch('/api/tables/notes/records/1', {
        data: { fields: { title: 'Offsite agenda, day two' } },
      })

      // THEN: the edit is saved — the note stays shared, so it stays in her reach
      expect(retitled.status()).toBe(200)

      // WHEN: she unshares the second note and names herself its owner
      const smuggled = await request.patch('/api/tables/notes/records/2', {
        data: { fields: { shared: 'no', user_id: alice.user.id } },
      })

      // THEN: the write is refused — the owner she named would never be
      // written, and the note as written (Bob's, unshared) is out of her reach
      expect(smuggled.status()).toBe(404)

      // AND: the note is exactly as Bob left it
      const { rows } = await executeQuery('SELECT user_id, shared FROM notes WHERE id = 2')
      expect(rows[0]).toEqual({ user_id: bob.user.id, shared: 'yes' })
    }
  )

  /**
   * An update and its links are one write.
   *
   * The update writes the base row first and its many-to-many links after, in one transaction: when
   * a link fails, the request answers an error and the new title is not kept.
   *
   * The failure is a storage fault (see `refuseOneJunctionInsert`) on the SECOND
   * new link: every tag exists and passes the API's link check, and only the
   * database refuses the pair, after the base row and the first new link were
   * written. The article starts with one link, which must survive untouched.
   */
  eachDialect(
    'US-RECORDS-API-CRUD-OPERATIONS-UPDATE-RECORD: an update is one write with its links',
    (dialect) => {
      test(
        'API-TABLES-RECORDS-UPDATE-028: an update whose second new many-to-many link fails keeps the previous values and the previous links',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
          // GIVEN: articles <-> tags many-to-many on the engine under test, a draft
          // article already linked to `engineering`, and two more tags
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'articles',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text', required: true },
                    {
                      id: 2,
                      name: 'tags',
                      type: 'relationship',
                      relatedTable: 'tags',
                      relationType: 'many-to-many',
                      reciprocalField: 'articles',
                    },
                  ],
                },
                {
                  id: 2,
                  name: 'tags',
                  fields: [
                    { id: 1, name: 'label', type: 'single-line-text', required: true },
                    {
                      id: 2,
                      name: 'articles',
                      type: 'relationship',
                      relatedTable: 'articles',
                      relationType: 'many-to-many',
                      reciprocalField: 'tags',
                    },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await createAuthenticatedUser()
          await executeQuery(
            "INSERT INTO tags (id, label) VALUES (101, 'engineering'), (102, 'security'), (103, 'release notes')"
          )
          await executeQuery(
            "INSERT INTO articles (id, title) VALUES (201, 'Draft: hardening the API')"
          )
          await executeQuery('INSERT INTO articles_tags (article_id, tag_id) VALUES (201, 101)')

          // GIVEN: the database refuses to link any article to the `security` tag
          await refuseOneJunctionInsert(executeQuery, dialect, {
            junction: 'articles_tags',
            column: 'tag_id',
            refusedId: 102,
          })

          // WHEN: the article is retitled and tagged `release notes` then `security`
          const response = await request.patch('/api/tables/articles/records/201', {
            data: { fields: { title: 'Hardening the API', tags: [103, 102] } },
          })

          // THEN: the request answers the failure, not an updated record
          expect(response.status()).toBe(500)

          // AND: the article keeps its previous title and exactly its previous link
          const article = await executeQuery('SELECT title FROM articles WHERE id = 201')
          expect(article.rows[0].title).toBe('Draft: hardening the API')
          const links = await executeQuery(
            'SELECT tag_id FROM articles_tags WHERE article_id = 201 ORDER BY tag_id'
          )
          expect(links.rows.map((row) => Number(row.tag_id))).toEqual([101])

          // AND (control): once the fault is lifted the same edit is applied in full,
          // so the unchanged row above is the rollback and not an edit the table
          // refuses for some other reason
          await liftJunctionFault(executeQuery, dialect, 'articles_tags')
          const retry = await request.patch('/api/tables/articles/records/201', {
            data: { fields: { title: 'Hardening the API', tags: [103, 102] } },
          })
          expect(retry.status()).toBe(200)
          const retitled = await executeQuery('SELECT title FROM articles WHERE id = 201')
          expect(retitled.rows[0].title).toBe('Hardening the API')
          const relinked = await executeQuery(
            'SELECT tag_id FROM articles_tags WHERE article_id = 201 ORDER BY tag_id'
          )
          expect(relinked.rows.map((row) => Number(row.tag_id))).toEqual([101, 102, 103])
        }
      )
    }
  )

  /**
   * Two edits made from the same read: exactly one is applied.
   *
   * A PATCH carrying `updatedAt` is refused with `409 CONFLICT` when the record
   * changed since that read (APP-REALTIME-047). The check and the write are one step: were they
   * two, edits made from the SAME read could both pass the check before either wrote, and the
   * second would silently overwrite the first — the lost update the token exists to prevent.
   *
   * The window is made deterministic rather than hoped for: a trigger holds the
   * first edit inside its UPDATE (`pg_sleep`), the spec waits until the database
   * reports that edit sleeping, and only then sends the second. The second edit
   * therefore reads the record while the first has not committed, which is
   * exactly the interleaving two browser tabs produce under load.
   *
   * PostgreSQL only. On SQLite the request handler never yields to the network
   * between its read and its write, so no second request can start inside the
   * window and a black-box spec passes whether or not the check and the write
   * are one step; the same guarantee on SQLite is held by a unit test beside the
   * write seam.
   */
  test(
    'API-TABLES-RECORDS-UPDATE-029: two edits sent with the same updatedAt token apply exactly one; the other answers 409 CONFLICT',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a tasks table that tracks `updated_at`, one task, and the token a
      // client read for it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'updated_at', type: 'updated-at' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery("INSERT INTO tasks (id, title) VALUES (1, 'Prepare the launch checklist')")
      // Millisecond precision, as the server compares it (see APP-REALTIME-046).
      const stored = await executeQuery(
        "SELECT (EXTRACT(EPOCH FROM date_trunc('milliseconds', updated_at)) * 1000)::bigint" +
          ' AS epoch_ms FROM tasks WHERE id = 1'
      )
      const readToken = new Date(Number(stored.rows[0].epoch_ms)).toISOString()

      // GIVEN: the first edit is held inside its UPDATE for two seconds
      await executeQuery(`
        CREATE FUNCTION hold_first_edit() RETURNS trigger AS $$
        BEGIN
          IF NEW.title = 'Checklist (edited in tab A)' THEN
            PERFORM pg_sleep(2);
          END IF;
          RETURN NEW;
        END
        $$ LANGUAGE plpgsql
      `)
      await executeQuery(
        'CREATE TRIGGER hold_first_edit BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION hold_first_edit()'
      )

      // WHEN: tab A sends its edit, and tab B sends its own from the same read
      // once tab A's edit is inside the database
      const tabA = request.patch('/api/tables/1/records/1', {
        data: { fields: { title: 'Checklist (edited in tab A)' }, updatedAt: readToken },
      })
      await expect
        .poll(
          async () =>
            Number(
              (
                await executeQuery(
                  "SELECT COUNT(*) AS sleeping FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND datname = current_database()"
                )
              ).rows[0].sleeping
            ),
          { timeout: 5000 }
        )
        .toBe(1)
      const tabB = request.patch('/api/tables/1/records/1', {
        data: { fields: { title: 'Checklist (edited in tab B)' }, updatedAt: readToken },
      })
      const [answerA, answerB] = await Promise.all([tabA, tabB])

      // THEN: exactly one edit is applied and the other is refused as a conflict
      expect([answerA.status(), answerB.status()].sort()).toEqual([200, 409])
      const [winner, loser] = answerA.status() === 200 ? [answerA, answerB] : [answerB, answerA]
      expect((await loser.json()).code).toBe('CONFLICT')

      // AND: the stored task is the edit that was applied, not the one refused
      const winningTitle = (await winner.json()).fields.title
      const final = await executeQuery('SELECT title FROM tasks WHERE id = 1')
      expect(final.rows[0].title).toBe(winningTitle)
    }
  )

  // ==========================================================================
  // Replacing a record's links: `linkLists: 'replace'`
  //
  // A many-to-many list in an update ADDS the links it names and never removes one it leaves out.
  // An update carrying `linkLists: 'replace'` makes each named list the whole set kept, in one
  // write, so a refused save removes nothing. The edit form posted without scripts writes this way.
  //
  // The studio's labels are readable as a team label or as one's own: Theo's
  // private label (3) is invisible to Maya, so her list can never name it, and
  // replacing her list must never remove it. Projects are seeded at id 100 so
  // the records API's own inserts never collide with a seeded row.
  // ==========================================================================

  /** Projects labelled many-to-many; a project is written only by its owner. */
  const labelledProjectsDesk = {
    name: 'studio-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 2,
        name: 'labels',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text', required: true },
          { id: 2, name: 'owner_id', type: 'single-line-text' },
          { id: 3, name: 'visibility', type: 'single-line-text' },
        ],
        permissions: { read: 'authenticated' },
        rowLevelPermissions: {
          read: {
            when: {
              logic: 'or',
              conditions: [
                { field: 'visibility', operator: 'eq', value: 'team' },
                { field: 'owner_id', operator: 'eq', value: '$currentUser.id' },
              ],
            },
          },
        },
      },
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          { id: 2, name: 'owner_id', type: 'single-line-text' },
          { id: 3, name: 'contact_email', type: 'email' },
          {
            id: 4,
            name: 'labels',
            type: 'relationship',
            relatedTable: 'labels',
            relationType: 'many-to-many',
            displayField: 'name',
            reciprocalField: 'projects',
            maxLinked: 5,
          },
          { id: 5, name: 'updated_at', type: 'updated-at' },
          { id: 6, name: 'label_count', type: 'count', relationshipField: 'labels' },
        ],
        permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
        rowLevelPermissions: {
          write: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
        },
      },
    ],
  } as const

  /** Four team labels, and Theo's private one (id 3), which Maya cannot read. */
  const STUDIO_LABELS =
    "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Brand', 'lead', 'team'), (2, 'Print', 'lead', 'team'), (3, 'Theo: salary review', 'theo-user', 'private'), (4, 'Web', 'lead', 'team'), (5, 'Motion', 'lead', 'team')"

  test(
    'API-TABLES-RECORDS-UPDATE-030: an update carrying linkLists replace keeps exactly the links each named list holds, adding the new ones and removing the rest',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Maya's project "Studio rebrand", labelled Brand and Print
      await startServerWithSchema(labelledProjectsDesk)
      const maya = await createAuthenticatedMember({ email: 'maya@studio.example' })
      await executeQuery([
        STUDIO_LABELS,
        `INSERT INTO projects (id, title, owner_id) VALUES (100, 'Studio rebrand', '${maya.user.id}')`,
        'INSERT INTO projects_labels (project_id, label_id) VALUES (100, 1), (100, 2)',
      ])

      // WHEN: she sends its labels as Brand and Web, replacing the list
      const response = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { labels: [1, 4] }, linkLists: 'replace' },
      })

      // THEN: the update is applied
      expect(response.status()).toBe(200)

      // AND: the project keeps Brand, gains Web and has lost Print
      expect(await labelsOfProject(executeQuery)).toEqual([1, 4])

      // AND: the answer reads the same two labels back
      const { fields } = (await response.json()) as { fields: { labels: unknown[] } }
      expect([...fields.labels].map(String).sort()).toEqual(['1', '4'])
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-031: a replacing update refused for a value, a row-level rule or a stale updatedAt removes none of the links it left out',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Maya's project, labelled Brand, Print and Web
      await startServerWithSchema(labelledProjectsDesk)
      const maya = await createAuthenticatedMember({ email: 'maya@studio.example' })
      await executeQuery([
        STUDIO_LABELS,
        `INSERT INTO projects (id, title, owner_id) VALUES (100, 'Studio rebrand', '${maya.user.id}')`,
        'INSERT INTO projects_labels (project_id, label_id) VALUES (100, 1), (100, 2), (100, 4)',
      ])

      // WHEN: she keeps only Brand and, in the same update, sets a contact
      // email that is not an email address
      const badValue = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { labels: [1], contact_email: 'press at studio' }, linkLists: 'replace' },
      })

      // THEN: the update is refused as an invalid value
      expect(badValue.status()).toBe(422)

      // AND: the project keeps all three labels
      expect(await labelsOfProject(executeQuery)).toEqual([1, 2, 4])

      // WHEN: she keeps only Brand and hands the project to Theo, which the
      // project's write rule refuses as the row would be written
      const handedOver = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { labels: [1], owner_id: 'theo-user' }, linkLists: 'replace' },
      })

      // THEN: the update is refused as a write out of her reach
      expect(handedOver.status()).toBe(404)

      // AND: the project still keeps all three labels, and is still hers
      expect(await labelsOfProject(executeQuery)).toEqual([1, 2, 4])
      const owner = await executeQuery('SELECT owner_id FROM projects WHERE id = 100')
      expect(owner.rows[0]?.owner_id).toBe(maya.user.id)

      // WHEN: she keeps only Brand, declaring a version of the project older
      // than the one stored
      const stale = await request.patch('/api/tables/projects/records/100', {
        data: {
          fields: { labels: [1] },
          linkLists: 'replace',
          updatedAt: '2020-01-01T00:00:00.000Z',
        },
      })

      // THEN: the update is refused as a conflict
      expect(stale.status()).toBe(409)

      // AND: the project still keeps all three labels
      expect(await labelsOfProject(executeQuery)).toEqual([1, 2, 4])

      // WHEN (control): she keeps only Brand, with nothing else in the update
      const accepted = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { labels: [1] }, linkLists: 'replace' },
      })

      // THEN: that update is applied, so the three refusals above are what
      // kept the labels
      expect(accepted.status()).toBe(200)
      expect(await labelsOfProject(executeQuery)).toEqual([1])
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-032: a replacing update never removes a link to a record the caller may not read',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Maya's project, labelled Brand, Print, and Theo's private
      // label, which a row-level read rule hides from her
      await startServerWithSchema(labelledProjectsDesk)
      const maya = await createAuthenticatedMember({ email: 'maya@studio.example' })
      await executeQuery([
        STUDIO_LABELS,
        `INSERT INTO projects (id, title, owner_id) VALUES (100, 'Studio rebrand', '${maya.user.id}')`,
        'INSERT INTO projects_labels (project_id, label_id) VALUES (100, 1), (100, 2), (100, 3)',
      ])

      // AND (control): she reads the project labelled Brand and Print only
      const before = await request.get('/api/tables/projects/records/100')
      const read = (await before.json()) as { fields: { labels: unknown[] } }
      expect([...read.fields.labels].map(String).sort()).toEqual(['1', '2'])

      // WHEN: she sends its labels as Brand alone, replacing the list
      const response = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { labels: [1] }, linkLists: 'replace' },
      })

      // THEN: the update is applied
      expect(response.status()).toBe(200)

      // AND: Print is removed, and Theo's private label is still linked
      expect(await labelsOfProject(executeQuery)).toEqual([1, 3])
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-033: an update without linkLists adds the links a many-to-many list names and removes none',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Maya's project, labelled Brand and Print
      await startServerWithSchema(labelledProjectsDesk)
      const maya = await createAuthenticatedMember({ email: 'maya@studio.example' })
      await executeQuery([
        STUDIO_LABELS,
        `INSERT INTO projects (id, title, owner_id) VALUES (100, 'Studio rebrand', '${maya.user.id}')`,
        'INSERT INTO projects_labels (project_id, label_id) VALUES (100, 1), (100, 2)',
      ])

      // WHEN: she sends its labels as Web, with no linkLists
      const response = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { labels: [4] } },
      })

      // THEN: the update is applied
      expect(response.status()).toBe(200)

      // AND: Web is added and Brand and Print are kept
      expect(await labelsOfProject(executeQuery)).toEqual([1, 2, 4])
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-037: an update naming only a many-to-many list answers the record with the count computed from its links as it stands after, and names the record in its write receipt',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Maya's project "Studio rebrand", labelled Brand
      await startServerWithSchema(labelledProjectsDesk)
      const maya = await createAuthenticatedMember({ email: 'maya@studio.example' })
      await executeQuery([
        STUDIO_LABELS,
        `INSERT INTO projects (id, title, owner_id) VALUES (100, 'Studio rebrand', '${maya.user.id}')`,
        'INSERT INTO projects_labels (project_id, label_id) VALUES (100, 1)',
      ])

      // WHEN: she adds Web to its labels, naming no other field
      const response = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { labels: [4] } },
      })

      // THEN: the update is applied
      expect(response.status()).toBe(200)

      // AND: the answer counts two labels, as the project stands after the update
      const { fields } = (await response.json()) as { fields: Record<string, unknown> }
      expect(Number(fields['label_count'])).toBe(2)
      expect(fields['title']).toBe('Studio rebrand')

      // AND: its receipt names the project among the records the write changed
      const receipt = JSON.parse(response.headers()['x-sovrium-wrote'] ?? '{"tables":[]}') as {
        readonly tables: ReadonlyArray<{ readonly table: string; readonly ids?: readonly string[] }>
      }
      expect(receipt.tables.map((entry) => [entry.table, entry.ids?.map(String)])).toEqual([
        ['projects', ['100']],
      ])
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-038: an update naming a field and a many-to-many list answers the count computed from the links as it stands after, as it answers the list',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Maya's project "Studio rebrand", labelled Brand
      await startServerWithSchema(labelledProjectsDesk)
      const maya = await createAuthenticatedMember({ email: 'maya@studio.example' })
      await executeQuery([
        STUDIO_LABELS,
        `INSERT INTO projects (id, title, owner_id) VALUES (100, 'Studio rebrand', '${maya.user.id}')`,
        'INSERT INTO projects_labels (project_id, label_id) VALUES (100, 1)',
      ])

      // WHEN: she renames it and adds Web to its labels in one update
      const response = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { title: 'Studio rebrand 2027', labels: [4] } },
      })

      // THEN: the update is applied, and the answer holds the new title and both labels
      expect(response.status()).toBe(200)
      const { fields } = (await response.json()) as { fields: Record<string, unknown> }
      expect(fields['title']).toBe('Studio rebrand 2027')
      expect([...(fields['labels'] as unknown[])].map(String).sort()).toEqual(['1', '4'])

      // AND: the count beside them is the count of those two labels
      expect(Number(fields['label_count'])).toBe(2)

      // AND: reading the project again answers the same count
      const read = await request.get('/api/tables/projects/records/100')
      expect(read.status()).toBe(200)
      const reread = (await read.json()) as { fields: Record<string, unknown> }
      expect(Number(reread.fields['label_count'])).toBe(2)
    }
  )

  // ==========================================================================
  // A computed field is refused on update as it is on create — API-TABLES-
  // RECORDS-UPDATE-034 to 036. Create refuses a write naming a `formula`,
  // `rollup`, `count`, `lookup` or `autonumber` field with 400 (CREATE-028);
  // an update must answer the same, and write nothing else from the request.
  // ==========================================================================

  test(
    'API-TABLES-RECORDS-UPDATE-034: an update naming a formula, a rollup or an autonumber field is refused with 400 naming it, and writes nothing else it carries',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: Northwind Traders, owing on one invoice of 100 (120 with tax)
      await startServerWithSchema(BILLING_DESK)
      await createAuthenticatedUser({ email: 'lea@billing.example' })
      await seedBillingDesk(request)
      const before = await billingRows(executeQuery)
      expect(before.invoice).toEqual({
        note: 'Net 30',
        amount: 100,
        invoice_number: 1,
        amount_with_tax: 120,
      })
      expect(before.client).toEqual({ name: 'Northwind Traders', outstanding: 100 })

      // WHEN: Léa sends, beside an ordinary edit, a value for each kind of
      // computed field — one request per field
      const attempts = [
        {
          path: '/api/tables/invoices/records/1',
          fields: { note: 'Paid by transfer', invoice_number: 4200 },
          field: 'invoice_number',
        },
        {
          path: '/api/tables/clients/records/1',
          fields: { name: 'Northwind Traders Ltd', outstanding: 0 },
          field: 'outstanding',
        },
        {
          path: '/api/tables/invoices/records/1',
          fields: { note: 'Paid by transfer', amount_with_tax: 0 },
          field: 'amount_with_tax',
        },
      ]
      for (const attempt of attempts) {
        const response = await request.patch(attempt.path, { data: { fields: attempt.fields } })

        // THEN: refused as the create path refuses it — 400, naming the field
        expect(response.status(), `${attempt.field}: ${await response.text()}`).toBe(400)
        const body = await response.json()
        expect(body.success).toBe(false)
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.field).toBe(attempt.field)
        expect(body.message).toBe(`Cannot write to readonly field '${attempt.field}'`)
        expect(body.errors).toEqual([
          { field: attempt.field, message: `Cannot write to readonly field '${attempt.field}'` },
        ])

        // AND: nothing was written — not the computed value, and not the
        // ordinary edit sent beside it
        expect(await billingRows(executeQuery)).toEqual(before)
      }

      // WHEN (guard): the same edits, without the computed fields
      const invoiceEdit = await request.patch('/api/tables/invoices/records/1', {
        data: { fields: { note: 'Paid by transfer', amount: 150 } },
      })
      const clientEdit = await request.patch('/api/tables/clients/records/1', {
        data: { fields: { name: 'Northwind Traders Ltd' } },
      })

      // THEN: both are applied, and the computed fields follow from them
      expect(invoiceEdit.status(), await invoiceEdit.text()).toBe(200)
      expect(clientEdit.status(), await clientEdit.text()).toBe(200)
      expect(await billingRows(executeQuery)).toEqual({
        invoice: { note: 'Paid by transfer', amount: 150, invoice_number: 1, amount_with_tax: 180 },
        client: { name: 'Northwind Traders Ltd', outstanding: 150 },
      })

      // WHEN (S1 order): a viewer, who may not update invoices, names a
      // computed field
      await createAuthenticatedViewer({ email: 'theo@billing.example' })
      const viewerAttempt = await request.patch('/api/tables/invoices/records/1', {
        data: { fields: { amount_with_tax: 0 } },
      })

      // THEN: she gets the 404 of a record out of her reach, never the 400
      // that would tell her the table has a computed field of that name
      expect(viewerAttempt.status()).toBe(404)
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-035: an update naming several computed fields names every one in field order, and writes nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the same invoice of 100
      await startServerWithSchema(BILLING_DESK)
      await createAuthenticatedUser({ email: 'lea@billing.example' })
      await seedBillingDesk(request)
      const before = await billingRows(executeQuery)

      // WHEN: Léa sends a new amount with a made-up number and total — the
      // total listed first in the body, the number first in the table
      const response = await request.patch('/api/tables/invoices/records/1', {
        data: { fields: { amount: 90, amount_with_tax: 108, invoice_number: 4200 } },
      })

      // THEN: refused; the first offender in field order is the one named
      expect(response.status(), await response.text()).toBe(400)
      const body = await response.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.field).toBe('invoice_number')
      expect(body.message).toBe("Cannot write to readonly field 'invoice_number'")

      // AND: every computed field the request named is listed, so the caller
      // fixes the payload in one round-trip
      expect(body.errors.map((error: { field: string }) => error.field)).toEqual([
        'invoice_number',
        'amount_with_tax',
      ])

      // AND: the amount sent beside them was not written either
      expect(await billingRows(executeQuery)).toEqual(before)
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-036: an update clearing a computed field with null is refused the same way, and writes nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the same invoice of 100 and its client
      await startServerWithSchema(BILLING_DESK)
      await createAuthenticatedUser({ email: 'lea@billing.example' })
      await seedBillingDesk(request)
      const before = await billingRows(executeQuery)

      // WHEN: Léa sends null for each computed field, beside an ordinary edit
      const clears = [
        { path: '/api/tables/clients/records/1', fields: { name: 'Closed', outstanding: null } },
        { path: '/api/tables/invoices/records/1', fields: { note: 'Void', invoice_number: null } },
        { path: '/api/tables/invoices/records/1', fields: { note: 'Void', amount_with_tax: null } },
      ]
      for (const clear of clears) {
        const field = Object.keys(clear.fields)[1]!
        const response = await request.patch(clear.path, { data: { fields: clear.fields } })

        // THEN: a clear is a write, refused as a value is
        expect(response.status(), `${field}: ${await response.text()}`).toBe(400)
        const body = await response.json()
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.field).toBe(field)
        expect(body.message).toBe(`Cannot write to readonly field '${field}'`)

        // AND: nothing was written
        expect(await billingRows(executeQuery)).toEqual(before)
      }
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-039: on SQLite, updating one record of a table with no formula and no autonumber costs one statement fewer than the same update where the database numbers the row, because the row is read back by the statement that writes it; on PostgreSQL the two already cost the same',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(90_000)
      // Each engine is promised what it does: PostgreSQL reads every updated row back in the
      // statement that writes it, so its half is the control; SQLite reads the row again after the
      // write only when the database computed something on it.
      const extraForNumbered = { sqlite: 1, postgres: 0 } as const
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await test.step(`on ${dialect}`, async () => {
          // GIVEN: a repair desk's tickets twice over, alike but for the ticket
          // number the database assigns on the second table, one ticket in
          // each, served by a process that reports its per-request statements
          await startServerWithSchema(REPAIR_DESK, {
            freshDatabase: true,
            databaseEngine: dialect,
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
          })
          await createAuthenticatedUser({ email: 'noor@repair-desk.example' })
          for (const table of ['tickets', 'numbered_tickets']) {
            await executeQuery(
              `INSERT INTO ${table} (title, status) VALUES ('Boiler pressure drops overnight', 'open')`
            )
          }
          const setStatus = async (table: string, status: string): Promise<number> => {
            const response = await request.patch(`/api/tables/${table}/records/1`, {
              data: { fields: { status } },
            })
            expect(response.status(), await response.text()).toBe(200)
            expect((await response.json()).fields.status).toBe(status)
            return readStatementCount(response)
          }
          // Burn each table's one-time warm-up so the two readings differ only
          // by the column the database computes
          await setStatus('tickets', 'triaged')
          await setStatus('numbered_tickets', 'triaged')

          // WHEN: Noor moves each ticket on to "in repair"
          const plain = await setStatus('tickets', 'in repair')
          const numbered = await setStatus('numbered_tickets', 'in repair')

          // THEN: on SQLite the ticket nothing is computed for costs one
          // statement fewer than the numbered one; on PostgreSQL the same
          expect(
            numbered - plain,
            `on ${dialect} the plain update issued ${plain} statements against ${numbered} for the numbered one`
          ).toBe(extraForNumbered[dialect])
          // AND: the change is stored, on both tables
          const stored = await executeQuery(
            `SELECT (SELECT status FROM tickets WHERE id = 1) AS plain, (SELECT status FROM numbered_tickets WHERE id = 1) AS numbered`
          )
          expect(stored.rows[0]).toEqual({ plain: 'in repair', numbered: 'in repair' })
        })
      }
    }
  )
})
