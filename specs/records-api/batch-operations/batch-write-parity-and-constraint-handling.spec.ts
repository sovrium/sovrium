/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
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

/**
 * E2E Tests for Batch write parity and constraint handling
 *
 * batch-create-and-update-records.spec.ts owns the base batch contract (status codes, permissions,
 * rollback, response shape) on a plain table; this file owns the guarantee that routing a write
 * through the BATCH path does not change what the single-record path would have done — the value
 * written, the id handed back, or the status returned.
 *
 * Three seams, all cross-dialect (`eachDialect`) because every one of them is
 * invisible on exactly one engine:
 *   1. array-valued fields must round-trip as arrays (POST-015..017, PATCH-015..017)
 *   2. view-backed tables must accept a batch and return usable ids (POST-018/019/023)
 *   3. a unique collision must answer 409 on every write path (POST-020..022, PATCH-014)
 *
 * And one rule that holds on every write path, single or batched: a write
 * refused because its unique value is taken answers 409 only to a caller who
 * may read the record holding that value; anyone else gets the same 404 a
 * write out of her reach gets (POST-038..040, PATCH-024..026).
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion
 * 2. @regression tests - siblings, one per seam; coverage is COLLECTIVE
 */

// Same shape BATCH-POST-023 declares inline.
const VIEW_BACKED_CATALOGUE = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'movements',
          type: 'relationship' as const,
          relatedTable: 'stock_movements',
          relationType: 'one-to-many',
          foreignKey: 'product_id',
        },
        {
          id: 3,
          name: 'total_moved',
          type: 'rollup' as const,
          relationshipField: 'movements',
          relatedField: 'units',
          aggregation: 'sum' as const,
        },
      ],
    },
    {
      id: 2,
      name: 'stock_movements',
      fields: [
        { id: 1, name: 'units', type: 'integer' as const, required: true },
        {
          id: 2,
          name: 'product_id',
          type: 'relationship' as const,
          relatedTable: 'products',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
}

const UNIQUE_USERS = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 40,
      name: 'members',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true, unique: true },
        { id: 2, name: 'name', type: 'single-line-text' as const },
      ],
    },
  ],
}

/**
 * A shared address book where each member sees and edits only the contacts
 * she owns, and an email address belongs to one contact across the whole book.
 * The uniqueness rule spans every contact, including the ones a member cannot
 * see — which is what the refusal criteria below are about.
 */
const OWNED_CONTACTS = {
  name: 'address-book',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 42,
      name: 'contacts',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true, unique: true },
        { id: 2, name: 'full_name', type: 'single-line-text' as const },
        { id: 3, name: 'owner_id', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        delete: 'authenticated' as const,
      },
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' } },
        write: { when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
  ],
}

/**
 * A staff register whose badge numbers are unique: every member may file a
 * badge number, only an admin may read one back.
 */
const BADGE_REGISTER = {
  name: 'staff-register',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 43,
      name: 'staff',
      fields: [
        { id: 1, name: 'badge_number', type: 'single-line-text' as const, unique: true },
        { id: 2, name: 'full_name', type: 'single-line-text' as const, required: true },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        fields: [{ field: 'badge_number', read: ['admin'], write: 'authenticated' as const }],
      },
    },
  ],
}

/**
 * A meeting-room calendar where each member sees and edits only her own
 * bookings, and a room is booked once per slot across the whole calendar: the
 * uniqueness rule holds on the room and the slot TOGETHER, so a room may hold
 * many bookings and a slot many rooms.
 */
const ROOM_BOOKINGS = {
  name: 'meeting-rooms',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 45,
      name: 'bookings',
      fields: [
        { id: 1, name: 'room', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'slot', type: 'single-line-text' as const, required: true },
        { id: 3, name: 'topic', type: 'single-line-text' as const },
        { id: 4, name: 'booked_by', type: 'single-line-text' as const },
      ],
      unique: [{ fields: ['room', 'slot'] }],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
      rowLevelPermissions: {
        read: { when: { field: 'booked_by', operator: 'eq' as const, value: '$currentUser.id' } },
        write: { when: { field: 'booked_by', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
  ],
}

/** The answer a write refused over a taken unique value gets, when the caller may be told. */
const UNIQUE_CONFLICT = {
  success: false,
  error: 'Conflict',
  message: 'Resource already exists',
  code: 'CONFLICT',
}

/** The answer every records route gives for something out of the caller's reach. */
const NOT_FOUND_REFUSAL = {
  success: false,
  error: 'Not Found',
  message: 'Resource not found',
  code: 'NOT_FOUND',
}

/** The unique-email members table both atomicity scenarios boot. */
const UNIQUE_MEMBERS = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 41,
      name: 'enrollees',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true, unique: true },
        { id: 2, name: 'name', type: 'single-line-text' as const },
      ],
    },
  ],
}

/**
 * A billing desk with one field of each computed kind a write must refuse: an
 * `autonumber` invoice number and a `formula` total on the invoice, and a
 * `rollup` of what the client owes. The rollup sits on the client and the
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

/** Fabrikam owing 100 on invoice 1, Contoso owing 40 on invoice 2, through the records API. */
const seedTwoInvoices = async (request: APIRequestContext): Promise<void> => {
  for (const name of ['Fabrikam', 'Contoso']) {
    const client = await request.post('/api/tables/clients/records', {
      data: { fields: { name } },
    })
    expect(client.status(), await client.text()).toBe(201)
  }
  for (const [amount, clientId] of [
    [100, 1],
    [40, 2],
  ] as const) {
    const invoice = await request.post('/api/tables/invoices/records', {
      data: { fields: { note: 'Net 30', amount, client_id: clientId } },
    })
    expect(invoice.status(), await invoice.text()).toBe(201)
  }
}

/** How many clients and invoices are stored. */
const countRows = async (executeQuery: ExecuteQueryFn) => {
  const clients = await executeQuery('SELECT COUNT(*) AS n FROM clients')
  const invoices = await executeQuery('SELECT COUNT(*) AS n FROM invoices')
  return { clients: Number(clients.rows[0]!.n), invoices: Number(invoices.rows[0]!.n) }
}

/** Every stored client and invoice, numbers read as numbers. */
const billingSnapshot = async (executeQuery: ExecuteQueryFn) => {
  const invoices = await executeQuery(
    'SELECT id, note, amount, invoice_number, amount_with_tax FROM invoices ORDER BY id'
  )
  const clients = await executeQuery('SELECT id, name, outstanding FROM clients ORDER BY id')
  return {
    invoices: invoices.rows.map((row) => ({
      note: row.note,
      amount: Number(row.amount),
      invoice_number: Number(row.invoice_number),
      amount_with_tax: Number(row.amount_with_tax),
    })),
    clients: clients.rows.map((row) => ({ name: row.name, outstanding: Number(row.outstanding) })),
  }
}

/** API-TABLES-RECORDS-BATCH-POST-043, PATCH-032, UPSERT-020: a newsroom's articles. */
const NEWSROOM = {
  name: 'newsroom',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'headline', type: 'single-line-text' as const },
        { id: 2, name: 'body', type: 'rich-text' as const },
        { id: 3, name: 'source', type: 'url' as const },
      ],
    },
  ],
}

/** The markup a writer sent: a paragraph, a script, a handler and two links. */
const SUBMITTED_BODY =
  '<p>Harbour <strong>reopens</strong> on Monday.</p>' +
  '<script>window.__batchBody = true</script>' +
  '<p onclick="window.__batchBody = true">Read more</p>' +
  '<a href="javascript:alert(1)">Timetable</a>' +
  '<a href="https://port.example/notice">Notice</a>'

/** What the single-record routes store for that markup. */
const STORED_BODY =
  '<p>Harbour <strong>reopens</strong> on Monday.</p>' +
  '<p>Read more</p>' +
  '<a rel="noopener noreferrer nofollow">Timetable</a>' +
  '<a href="https://port.example/notice" rel="noopener noreferrer nofollow">Notice</a>'

const SOURCE_REFUSED = "Invalid URL format for field 'source'"

const storedArticles = async (executeQuery: ExecuteQueryFn) =>
  (await executeQuery('SELECT headline, body, source FROM articles ORDER BY id')).rows as {
    headline: string
    body: string
    source: string | null
  }[]

const expectSourceRefused = async (response: APIResponse) => {
  expect(response.status(), await response.text()).toBe(422)
  const body = await response.json()
  expect(body.code).toBe('VALIDATION_ERROR')
  expect(body.field).toBe('source')
  expect(body.message).toBe(SOURCE_REFUSED)
}

type TestFixtures = Parameters<Parameters<typeof test>[2]>[0]

/** What the record value rule stories run on; `boot` starts the server for one app. */
type ValueRuleFixtures = Pick<
  TestFixtures,
  'request' | 'executeQuery' | 'createAuthenticatedUser'
> & {
  readonly boot: (
    app: Parameters<TestFixtures['startServerWithSchema']>[0]
  ) => ReturnType<TestFixtures['startServerWithSchema']>
}

/**
 * Create two articles in a batch and through the CSV import, then assert the
 * rich-text body is stored cleaned and a batch carrying a script or inline-
 * data source stores none of its rows (`API-TABLES-RECORDS-BATCH-POST-043`).
 */
const expectBatchCreateAndImportToKeepRecordValueRules = async ({
  boot,
  request,
  executeQuery,
  createAuthenticatedUser,
}: ValueRuleFixtures): Promise<void> => {
  // GIVEN: the newsroom, with no article yet
  await boot(NEWSROOM)
  await createAuthenticatedUser({ email: 'ines@newsroom.example' })

  // WHEN: two articles are created in one batch, the second carrying markup
  const batch = await request.post('/api/tables/1/records/batch', {
    data: {
      records: [
        { fields: { headline: 'Ferry fares', body: '<p>Unchanged.</p>' } },
        {
          fields: {
            headline: 'Harbour reopens',
            body: SUBMITTED_BODY,
            source: 'https://port.example/notice',
          },
        },
      ],
    },
  })

  // THEN: both are stored, the markup cleaned exactly as a single create cleans it
  expect(batch.status(), await batch.text()).toBe(201)
  expect((await storedArticles(executeQuery)).map((row) => row.body)).toEqual([
    '<p>Unchanged.</p>',
    STORED_BODY,
  ])

  // WHEN: a batch's second article cites a script address as its source
  const refused = await request.post('/api/tables/1/records/batch', {
    data: {
      records: [
        { fields: { headline: 'Tide tables', source: 'https://port.example/tides' } },
        { fields: { headline: 'Night ferry', source: 'javascript:alert(1)' } },
      ],
    },
  })

  // THEN: refused with the url field's message, and neither article stored
  await expectSourceRefused(refused)
  expect(await storedArticles(executeQuery)).toHaveLength(2)

  // WHEN: the same rows arrive through the CSV import
  const imported = await request.post('/api/tables/1/records/import', {
    data: {
      records: [{ fields: { headline: 'Dredging works', body: SUBMITTED_BODY } }],
      strategy: 'create',
    },
  })

  // THEN: the imported article's markup is cleaned the same way
  expect(imported.status(), await imported.text()).toBe(200)
  expect((await storedArticles(executeQuery))[2]?.body).toBe(STORED_BODY)

  // WHEN: an imported row cites an inline-data address
  const importRefused = await request.post('/api/tables/1/records/import', {
    data: {
      records: [
        { fields: { headline: 'Quay closures', source: 'data:text/html,<p>Closures</p>' } },
      ],
      strategy: 'create',
    },
  })

  // THEN: it is refused like a batch create, and stores nothing
  await expectSourceRefused(importRefused)
  expect(await storedArticles(executeQuery)).toHaveLength(3)
}

/**
 * Edit two articles in a batch update and from the grid, then assert the rich-
 * text body is stored cleaned and an update carrying a script source changes
 * none of the batch (`API-TABLES-RECORDS-BATCH-PATCH-032`).
 */
const expectBatchAndBulkUpdateToKeepRecordValueRules = async ({
  boot,
  request,
  executeQuery,
  createAuthenticatedUser,
}: ValueRuleFixtures): Promise<void> => {
  // GIVEN: two published articles citing their sources
  await boot(NEWSROOM)
  await createAuthenticatedUser({ email: 'ines@newsroom.example' })
  const created = await request.post('/api/tables/1/records/batch', {
    data: {
      records: [
        { fields: { headline: 'Ferry fares', source: 'https://port.example/fares' } },
        { fields: { headline: 'Harbour reopens', source: 'https://port.example/notice' } },
      ],
    },
  })
  expect(created.status(), await created.text()).toBe(201)
  const ids = (await executeQuery('SELECT id FROM articles ORDER BY id')).rows.map(
    (row) => (row as { id: number | string }).id
  )

  // WHEN: a batch update writes markup into the second article's body
  const cleaned = await request.patch('/api/tables/1/records/batch', {
    data: { records: [{ id: ids[1], fields: { body: SUBMITTED_BODY } }] },
  })

  // THEN: the body is stored cleaned, as a single update stores it
  expect(cleaned.status(), await cleaned.text()).toBe(200)
  expect((await storedArticles(executeQuery))[1]?.body).toBe(STORED_BODY)

  // WHEN: a batch update replaces both sources, the second with a script address
  const refused = await request.patch('/api/tables/1/records/batch', {
    data: {
      records: [
        { id: ids[0], fields: { source: 'https://port.example/fares-2027' } },
        { id: ids[1], fields: { source: 'javascript:alert(1)' } },
      ],
    },
  })

  // THEN: refused with the url field's message, and neither source changed
  await expectSourceRefused(refused)
  expect((await storedArticles(executeQuery)).map((row) => row.source)).toEqual([
    'https://port.example/fares',
    'https://port.example/notice',
  ])

  // WHEN: the grid's selection toolbar sets both sources to a script address
  const bulk = await request.post('/api/tables/1/records/bulk-update', {
    form: {
      _ids: JSON.stringify(ids.map(String)),
      _data: JSON.stringify({ source: 'vbscript:msgbox(1)' }),
    },
  })

  // THEN: refused the same way, and neither source changed
  await expectSourceRefused(bulk)
  expect((await storedArticles(executeQuery)).map((row) => row.source)).toEqual([
    'https://port.example/fares',
    'https://port.example/notice',
  ])
}

/** A script link's description once stored: the address dropped, the link's `rel` added. */
const CLEANED_STOCK_NOTE = '<p>Now <a rel="noopener noreferrer nofollow">in stock</a>.</p>'

/**
 * Sync a product catalogue through the upsert, then assert both branches store
 * the rich-text description cleaned and refuse a script or inline-data
 * datasheet, writing nothing (`API-TABLES-RECORDS-BATCH-UPSERT-020`).
 */
const expectUpsertToKeepRecordValueRules = async ({
  boot,
  request,
  executeQuery,
  createAuthenticatedUser,
}: ValueRuleFixtures): Promise<void> => {
  // GIVEN: a product catalogue synced from a supplier feed, matched on the SKU
  await boot({
    name: 'catalogue',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'products',
        fields: [
          { id: 1, name: 'sku', type: 'single-line-text', unique: true },
          { id: 2, name: 'description', type: 'rich-text' },
          { id: 3, name: 'datasheet', type: 'url' },
        ],
      },
    ],
  })
  await createAuthenticatedUser({ email: 'marc@catalogue.example' })
  const sync = (fields: Record<string, unknown>) =>
    request.post('/api/tables/products/records/upsert', {
      data: { records: [{ fields }], matchFields: ['sku'] },
    })
  const stored = async () =>
    (await executeQuery('SELECT sku, description, datasheet FROM products ORDER BY id')).rows as {
      sku: string
      description: string | null
      datasheet: string | null
    }[]

  // WHEN: the feed creates a product whose description carries a script and a handler
  const created = await sync({
    sku: 'KET-12',
    description:
      '<p>Stainless <em>kettle</em>.</p><script>window.__feed = 1</script><p onmouseover="window.__feed = 2">1.7 litres</p>',
    datasheet: 'https://supplier.example/ket-12.pdf',
  })

  // THEN: the product is stored with its description cleaned
  expect(created.status(), await created.text()).toBe(200)
  expect((await stored())[0]?.description).toBe(
    '<p>Stainless <em>kettle</em>.</p><p>1.7 litres</p>'
  )

  // WHEN: the next sync updates it with a script link in the description
  const updated = await sync({
    sku: 'KET-12',
    description: '<p>Now <a href="javascript:alert(1)">in stock</a>.</p>',
  })

  // THEN: the update branch cleans it the same way
  expect(updated.status(), await updated.text()).toBe(200)
  expect((await stored())[0]?.description).toBe(CLEANED_STOCK_NOTE)

  // WHEN: a sync points the datasheet at a script address (update branch),
  // then a new product's datasheet at an inline-data address (create branch)
  for (const fields of [
    { sku: 'KET-12', datasheet: 'javascript:alert(1)' },
    { sku: 'TOA-04', datasheet: 'data:application/pdf;base64,JVBERi0=' },
  ]) {
    const refused = await sync(fields)

    // THEN: refused with the url field's message, as a single write is
    expect(refused.status(), await refused.text()).toBe(422)
    const body = await refused.json()
    expect(body.code).toBe('VALIDATION_ERROR')
    expect(body.field).toBe('datasheet')
    expect(body.message).toBe("Invalid URL format for field 'datasheet'")
  }

  // AND: nothing was written by either
  expect(await stored()).toEqual([
    {
      sku: 'KET-12',
      description: CLEANED_STOCK_NOTE,
      datasheet: 'https://supplier.example/ket-12.pdf',
    },
  ])
}

/**
 * A quote desk: each quote carries its client's signature. Quote Q-2026-018
 * was signed by Hélène Lefort; Q-2026-019 is not signed yet. `reference` is
 * unique, so an upsert and a CSV import can match a quote on it.
 */
const QUOTE_DESK = {
  name: 'quote-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, unique: true },
        { id: 2, name: 'client', type: 'single-line-text' as const },
        { id: 3, name: 'client_signature', type: 'signature' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
} as const

/** The signature Hélène Lefort gave on Q-2026-018, as it is stored. */
const LEFORT_SIGNATURE = {
  image: 'signatures/q-2026-018.png',
  signerName: 'Hélène Lefort',
  signedAt: '2026-09-30T14:05:00.000Z',
  statement: 'I approve quote Q-2026-018 of 980 €.',
  method: 'typed',
} as const

/** A second signature, written over the first by a later write. */
const SECOND_SIGNATURE = {
  image: 'signatures/q-2026-018-second.png',
  signerName: 'Marc Lefort',
  signedAt: '2026-10-06T09:00:00.000Z',
  statement: 'I approve quote Q-2026-018 of 980 €.',
  method: 'drawn',
} as const

/** The refusal a single update answers when it would change a stored signature. */
const SIGNATURE_KEPT = 'client_signature is already signed and cannot be changed'

const seedQuoteDesk = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  await executeQuery(
    `INSERT INTO quotes (id, reference, client, client_signature) VALUES (1, 'Q-2026-018', 'Maison Lefort', '${JSON.stringify(LEFORT_SIGNATURE)}'), (2, 'Q-2026-019', 'Atelier Rousseau', NULL)`
  )
}

/** Every quote as stored, its signature parsed (JSONB on PostgreSQL, JSON text on SQLite). */
const storedQuotes = async (executeQuery: ExecuteQueryFn) =>
  (
    (await executeQuery('SELECT reference, client, client_signature FROM quotes ORDER BY id'))
      .rows as { reference: string; client: string; client_signature: unknown }[]
  ).map((row) => ({
    ...row,
    client_signature:
      typeof row.client_signature === 'string'
        ? (JSON.parse(row.client_signature) as unknown)
        : row.client_signature,
  }))

/** The write was refused as the single update refuses it, with no redirect. */
const expectSignatureKeptRefusal = async (response: APIResponse): Promise<void> => {
  expect(response.status(), await response.text()).toBe(400)
  expect(response.headers()['location']).toBeUndefined()
  expect(await response.json()).toMatchObject({
    code: 'VALIDATION_ERROR',
    message: SIGNATURE_KEPT,
  })
}

/**
 * A batch update and the bulk-form update leave a stored signature as it was,
 * refused as the single update refuses it, and change none of their records
 * (`API-TABLES-RECORDS-BATCH-PATCH-033`).
 */
const expectBatchAndBulkUpdateToKeepAStoredSignature = async ({
  boot,
  request,
  executeQuery,
  createAuthenticatedUser,
}: ValueRuleFixtures): Promise<void> => {
  // GIVEN: the quote desk, Q-2026-018 signed by Hélène Lefort, Q-2026-019 unsigned
  await boot(QUOTE_DESK)
  await seedQuoteDesk(executeQuery)
  await createAuthenticatedUser({ email: 'office@quote-desk.example' })
  const before = await storedQuotes(executeQuery)
  const bulkEdit = (data: Record<string, unknown>) =>
    request.post('/api/tables/quotes/records/bulk-update', {
      form: { _ids: JSON.stringify([1, 2]), _data: JSON.stringify(data), _redirect: '/quotes' },
      maxRedirects: 0,
    })

  // WHEN: a batch update writes a second signature over the first, and renames the other quote's client
  const replaced = await request.patch('/api/tables/quotes/records/batch', {
    data: {
      records: [
        { id: 1, fields: { client_signature: SECOND_SIGNATURE } },
        { id: 2, fields: { client: 'Atelier Rousseau & Fils' } },
      ],
    },
  })

  // THEN: refused as the single update refuses it, and neither quote changed
  await expectSignatureKeptRefusal(replaced)
  expect(await storedQuotes(executeQuery)).toEqual(before)

  // WHEN: a batch update clears the stored signature
  const cleared = await request.patch('/api/tables/quotes/records/batch', {
    data: { records: [{ id: 1, fields: { client_signature: null } }] },
  })

  // THEN: refused the same way, and the signature is kept
  await expectSignatureKeptRefusal(cleared)
  expect(await storedQuotes(executeQuery)).toEqual(before)

  // WHEN: a bulk edit from the list page writes a signature onto both quotes
  const bulk = await bulkEdit({ client_signature: SECOND_SIGNATURE })

  // THEN: refused the same way, never its redirect, and no quote changed
  await expectSignatureKeptRefusal(bulk)
  expect(await storedQuotes(executeQuery)).toEqual(before)

  // WHEN (control): the same two roads change only the client names
  const renamed = await request.patch('/api/tables/quotes/records/batch', {
    data: { records: [{ id: 1, fields: { client: 'Maison Lefort SARL' } }] },
  })
  const bulkRenamed = await bulkEdit({ client: 'Client archivé' })

  // THEN: both are written, and the stored signature is still Hélène Lefort's
  expect(renamed.status(), await renamed.text()).toBe(200)
  expect(bulkRenamed.status()).toBe(302)
  const after = await storedQuotes(executeQuery)
  expect(after.map((quote) => quote.client)).toEqual(['Client archivé', 'Client archivé'])
  expect(after[0]?.client_signature).toEqual(LEFORT_SIGNATURE)
}

/**
 * An upsert matching a signed quote and a CSV import overwriting it leave its
 * signature as it was, refused as the single update refuses it
 * (`API-TABLES-RECORDS-BATCH-UPSERT-021`).
 */
const expectUpsertAndImportToKeepAStoredSignature = async ({
  boot,
  request,
  executeQuery,
  createAuthenticatedUser,
}: ValueRuleFixtures): Promise<void> => {
  // GIVEN: the quote desk, Q-2026-018 signed by Hélène Lefort
  await boot(QUOTE_DESK)
  await seedQuoteDesk(executeQuery)
  await createAuthenticatedUser({ email: 'office@quote-desk.example' })
  const before = await storedQuotes(executeQuery)
  const upsert = (fields: Record<string, unknown>) =>
    request.post('/api/tables/quotes/records/upsert', {
      data: { records: [{ fields }], matchFields: ['reference'] },
    })
  const importOverwrite = (fields: Record<string, unknown>) =>
    request.post('/api/tables/quotes/records/import', {
      data: { records: [{ fields }], strategy: 'overwrite', mergeOn: 'reference' },
    })

  // WHEN: an upsert matched on the reference writes a second signature onto the signed quote
  const upserted = await upsert({ reference: 'Q-2026-018', client_signature: SECOND_SIGNATURE })

  // THEN: refused as the single update refuses it, and the quote is as it was
  await expectSignatureKeptRefusal(upserted)
  expect(await storedQuotes(executeQuery)).toEqual(before)

  // WHEN: a CSV import overwriting on the reference does the same
  const imported = await importOverwrite({
    reference: 'Q-2026-018',
    client_signature: SECOND_SIGNATURE,
  })

  // THEN: refused the same way, and the quote is as it was
  await expectSignatureKeptRefusal(imported)
  expect(await storedQuotes(executeQuery)).toEqual(before)

  // WHEN (control): an upsert resending the stored signature unchanged, and an
  // import changing only the client, update the matched quote
  const resent = await upsert({
    reference: 'Q-2026-018',
    client: 'Maison Lefort SARL',
    client_signature: LEFORT_SIGNATURE,
  })
  const overwritten = await importOverwrite({ reference: 'Q-2026-018', client: 'Maison Lefort SA' })

  // THEN: both are written, and the stored signature is still Hélène Lefort's
  expect(resent.status(), await resent.text()).toBe(200)
  expect(overwritten.status(), await overwritten.text()).toBe(200)
  expect(await overwritten.json()).toEqual({ created: 0, updated: 1, skipped: 0 })
  const [signed] = await storedQuotes(executeQuery)
  expect(signed).toEqual({
    reference: 'Q-2026-018',
    client: 'Maison Lefort SA',
    client_signature: LEFORT_SIGNATURE,
  })
}

test.describe('US-RECORDS-API-BATCH-OPERATIONS-WRITE-PARITY: Batch write parity and constraint handling', () => {
  test.describe('Batch create records', () => {
    // ==========================================================================
    // View-backed tables: batch create
    //
    // A table carrying a view-computed field is written through its VIEW, and a
    // batch create there answers and stores what it does on a plain table.
    // Array-valued FIELDS are a separate rule: see the block after this one.
    //
    // `foreignKey: 'product_id'` is declared explicitly to isolate this from the
    // inference of that key.
    // ==========================================================================
    eachDialect('View-backed batch create', (dialect) => {
      test(
        'API-TABLES-RECORDS-BATCH-POST-023: should batch create records on a view-backed table',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
          // GIVEN: A products table made view-backed by a rollup over movements
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'products',
                  fields: [
                    { id: 1, name: 'name', type: 'single-line-text', required: true },
                    {
                      id: 2,
                      name: 'movements',
                      type: 'relationship',
                      relatedTable: 'stock_movements',
                      relationType: 'one-to-many',
                      foreignKey: 'product_id',
                    },
                    {
                      id: 3,
                      name: 'total_moved',
                      type: 'rollup',
                      relationshipField: 'movements',
                      relatedField: 'units',
                      aggregation: 'sum',
                    },
                  ],
                },
                {
                  id: 2,
                  name: 'stock_movements',
                  fields: [
                    { id: 1, name: 'units', type: 'integer', required: true },
                    {
                      id: 2,
                      name: 'product_id',
                      type: 'relationship',
                      relatedTable: 'products',
                      relationType: 'many-to-one',
                    },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await createAuthenticatedUser()

          // WHEN: Three products are imported in a single batch
          const response = await request.post('/api/tables/1/records/batch', {
            data: {
              records: [
                { name: 'Zinc anode 50g' },
                { name: 'Copper busbar 2m' },
                { name: 'Steel bracket M8' },
              ],
            },
          })

          // THEN: All three are created, exactly as they are on a plain table.
          expect(response.status()).toBe(201)

          const data = await response.json()
          expect(data.created).toBe(3)

          const list = await request.get('/api/tables/1/records')
          const listed = await list.json()
          expect(listed.pagination.total).toBe(3)
        }
      )

      // ======================================================================
      // `returnRecords: true` on a view-backed table hands back usable ids
      //
      // BATCH-POST-023 above proves the rows are CREATED correctly. This is the other half: what
      // the caller is handed back.
      //
      // `returnRecords: true` exists for exactly one reason — the caller wants the ids so it can
      // link the new rows to something. On a view-backed table a raw `INSERT ... RETURNING *`
      // yields a null id, so the id has to be resolved from the base row.
      //
      // 018 asserts the id is USABLE, not merely non-null: it fetches the record back by the
      // returned id. A placeholder other than "null" would pass a `not.toBe('null')` assertion and
      // still hand the importer something that addresses no row.
      //
      // 019 is the plain-table control on the same request shape, so the pair separates
      // "view-backed RETURNING" from "`returnRecords`" at large.
      // ======================================================================
      test(
        'API-TABLES-RECORDS-BATCH-POST-018: should return a usable record id from a view-backed batch create',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
          // GIVEN: The same view-backed products table
          await startServerWithSchema(VIEW_BACKED_CATALOGUE, { databaseEngine: dialect })
          await createAuthenticatedUser()

          // WHEN: The caller asks for the created records back
          const response = await request.post('/api/tables/1/records/batch', {
            data: {
              records: [{ name: 'Zinc anode 50g' }],
              returnRecords: true,
            },
          })
          expect(response.status()).toBe(201)

          const [created] = (await response.json()).records

          // THEN: The id is a real id — not the string "null", and not null
          expect(created.id).not.toBe('null')
          expect(created.id).not.toBeNull()

          // AND: it addresses the row it claims to. This is the assertion that
          //      matters; any placeholder satisfies the two above.
          const fetched = await request.get(`/api/tables/1/records/${created.id}`)
          expect(fetched.status()).toBe(200)
          expect((await fetched.json()).fields.name).toBe('Zinc anode 50g')
        }
      )

      test(
        'API-TABLES-RECORDS-BATCH-POST-019: should return a usable record id from a plain-table batch create',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
          // GIVEN: A plain table — no rollup, so no view
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'products',
                  fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await createAuthenticatedUser()

          // WHEN: The identical request shape
          const response = await request.post('/api/tables/1/records/batch', {
            data: {
              records: [{ name: 'Zinc anode 50g' }],
              returnRecords: true,
            },
          })
          expect(response.status()).toBe(201)

          const [created] = (await response.json()).records

          // THEN: The id works here too, so a red above can only mean the view-backed path
          const fetched = await request.get(`/api/tables/1/records/${created.id}`)
          expect(fetched.status()).toBe(200)
          expect((await fetched.json()).fields.name).toBe('Zinc anode 50g')
        }
      )
    })

    // ==========================================================================
    // Batch create binds ARRAY-valued fields as the single create does
    //
    // A JS array handed to a `sql` template expands into a SQL ROW CONSTRUCTOR, so
    // the batch path has to introspect the column type and bind an array for
    // `text[]` and JSON otherwise, as the single-record path does. The fault this
    // guards against depends on the length, not on the type: with one element the
    // row constructor is legal scalar syntax, and the write would answer 201 and
    // store a scalar where an array belongs (BATCH-POST-016). BATCH-POST-017 pins
    // a second field type, so the rule holds for every array-valued field.
    // ==========================================================================
    eachDialect('Array-valued batch create', (dialect) => {
      test(
        'API-TABLES-RECORDS-BATCH-POST-015: should batch create a record whose multi-select holds several options',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
          // GIVEN: A plain articles table with a multi-select `tags` field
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
                    { id: 3, name: 'attachments', type: 'multiple-attachments' },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await createAuthenticatedUser()

          // GIVEN (control): the single-record endpoint stores the array intact.
          // Asserted in-test so a red BATCH-POST-015 can only mean the BATCH
          // path — not the field type, the option list, or the dialect.
          const single = await request.post('/api/tables/1/records', {
            data: { title: 'Quarterly review', tags: ['Urgent', 'Review'] },
          })
          expect(single.status()).toBe(201)
          expect((await single.json()).fields.tags).toEqual(['Urgent', 'Review'])

          // WHEN: The same field value arrives through the batch endpoint
          const batch = await request.post('/api/tables/1/records/batch', {
            data: {
              records: [{ title: 'Release notes', tags: ['Urgent', 'Archived'] }],
            },
          })

          // THEN: The batch succeeds and the value round-trips identically.
          expect(batch.status()).toBe(201)
          expect((await batch.json()).created).toBe(1)

          const listed = await (await request.get('/api/tables/1/records')).json()
          const release = listed.records.find(
            (r: { fields: { title: string } }) => r.fields.title === 'Release notes'
          )
          expect(release.fields.tags).toEqual(['Urgent', 'Archived'])
        }
      )

      test(
        'API-TABLES-RECORDS-BATCH-POST-016: should batch create a single-option multi-select as an array, not a scalar',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
          // GIVEN: The same articles table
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
                    { id: 3, name: 'attachments', type: 'multiple-attachments' },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await createAuthenticatedUser()

          // WHEN: A batch record carries a multi-select with exactly ONE option
          const batch = await request.post('/api/tables/1/records/batch', {
            data: { records: [{ title: 'Hotfix', tags: ['Urgent'] }] },
          })

          // THEN: It is stored as a one-element ARRAY.
          //
          // A one-element array binds to `($2)`, which is legal scalar syntax — so a bare bind
          // would answer 201 on SQLite and write the bare string "Urgent" where `["Urgent"]`
          // belongs. (Postgres rejects the same bind against `text[]`, so there it would fail on
          // the status line.)
          expect(batch.status()).toBe(201)

          const listed = await (await request.get('/api/tables/1/records')).json()
          const hotfix = listed.records.find(
            (r: { fields: { title: string } }) => r.fields.title === 'Hotfix'
          )
          expect(hotfix.fields.tags).toEqual(['Urgent'])
        }
      )

      test(
        'API-TABLES-RECORDS-BATCH-POST-017: should batch create a multiple-attachments field holding several files',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
          // GIVEN: The same articles table, exercised through its
          // `multiple-attachments` field instead of its `multi-select`.
          //
          // The two field types are backed by different column types — `text[]`
          // vs JSONB under Postgres — and reach the identical `sql`${value}``
          // bind in the batch path. A second type here holds the rule for every array-valued field,
          // not for `multi-select` alone.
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
                    { id: 3, name: 'attachments', type: 'multiple-attachments' },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await createAuthenticatedUser()
          const logo = await uploadAttachment(request, 'logo.png')
          const brandGuide = await uploadAttachment(request, 'brand-guide.pdf')

          // WHEN: A batch record carries two attachments
          const batch = await request.post('/api/tables/1/records/batch', {
            data: {
              records: [{ title: 'Press kit', attachments: [logo, brandGuide] }],
            },
          })

          // THEN: Both files are stored.
          expect(batch.status()).toBe(201)

          const listed = await (await request.get('/api/tables/1/records')).json()
          const kit = listed.records.find(
            (r: { fields: { title: string } }) => r.fields.title === 'Press kit'
          )
          expect(kit.fields.attachments.map((a: { key: string }) => a.key)).toEqual([
            logo,
            brandGuide,
          ])
        }
      )

      test(
        'API-TABLES-RECORDS-BATCH-POST-030: should batch create records carrying a many-to-many value and link them as a single create does',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
          // GIVEN: articles linked many-to-many to a small set of labels
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 2,
                  name: 'labels',
                  fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
                },
                {
                  id: 1,
                  name: 'articles',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text', required: true },
                    {
                      id: 2,
                      name: 'labels',
                      type: 'relationship',
                      relatedTable: 'labels',
                      relationType: 'many-to-many',
                      displayField: 'name',
                    },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await createAuthenticatedUser()
          for (const name of ['Engineering', 'Product', 'Security']) {
            const label = await request.post('/api/tables/2/records', { data: { name } })
            expect(label.status()).toBe(201)
          }

          /** The label ids an article reads back, in a stable order. */
          const labelsOf = async (id: string): Promise<readonly string[]> => {
            const read = await request.get(`/api/tables/1/records/${id}`)
            expect(read.status()).toBe(200)
            return [...((await read.json()).fields.labels as string[])].sort()
          }

          // GIVEN (control): the single-record endpoint links an article to two
          // labels, so a red here can only mean the BATCH path
          const single = await request.post('/api/tables/1/records', {
            data: { title: 'Incident review', labels: ['1', '3'] },
          })
          expect(single.status()).toBe(201)
          expect(await labelsOf((await single.json()).id)).toEqual(['1', '3'])

          // WHEN: two articles arrive through the batch endpoint, their links
          // written as strings and as numbers — both spellings a write accepts
          const batch = await request.post('/api/tables/1/records/batch', {
            data: {
              records: [
                { title: 'Release notes', labels: ['1', '2'] },
                { title: 'Threat model', labels: [3] },
              ],
              returnRecords: true,
            },
          })

          // THEN: the batch succeeds, as the single create did
          expect(batch.status()).toBe(201)
          const created = (await batch.json()).records as ReadonlyArray<{
            readonly id: string
            readonly fields: { readonly title: string }
          }>
          expect(created.map((record) => record.fields.title)).toEqual([
            'Release notes',
            'Threat model',
          ])

          // AND: each article reads back with exactly the labels it was sent
          expect(await labelsOf(created[0]!.id)).toEqual(['1', '2'])
          expect(await labelsOf(created[1]!.id)).toEqual(['3'])
        }
      )

      test(
        'API-TABLES-RECORDS-BATCH-POST-031: should create a record that carries only many-to-many values, with its links, by a single create and by a batch',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
          // GIVEN: bookmarks whose only required content may be their tags —
          // the title is optional — linked many-to-many to three tags
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 2,
                  name: 'tags',
                  fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
                },
                {
                  id: 1,
                  name: 'bookmarks',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    {
                      id: 2,
                      name: 'tags',
                      type: 'relationship',
                      relatedTable: 'tags',
                      relationType: 'many-to-many',
                      displayField: 'name',
                    },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await createAuthenticatedUser()
          for (const name of ['Reading list', 'Research', 'Travel']) {
            expect((await request.post('/api/tables/2/records', { data: { name } })).status()).toBe(
              201
            )
          }

          /** The titles and tag ids of every bookmark, in id order. */
          const bookmarks = async () => {
            const list = await request.get('/api/tables/1/records', {
              params: { fields: 'title,tags', sort: 'id:asc' },
            })
            expect(list.status()).toBe(200)
            return (
              (await list.json()).records as ReadonlyArray<{
                readonly fields: { readonly title?: string | null; readonly tags?: string[] }
              }>
            ).map((record) => ({
              title: record.fields.title ?? null,
              tags: [...(record.fields.tags ?? [])].sort(),
            }))
          }

          // WHEN: one bookmark carrying only its tags is created by the
          // single-record endpoint, then a batch carries one titled bookmark
          // and one bookmark carrying only its tags
          const single = await request.post('/api/tables/1/records', {
            data: { tags: ['1', '2'] },
          })
          const batch = await request.post('/api/tables/1/records/batch', {
            data: {
              records: [{ title: 'Lisbon guide', tags: ['3'] }, { tags: ['2', '3'] }],
            },
          })

          // THEN: every bookmark is created — none answers an error and none is
          // skipped for having no value outside its links
          expect({
            single: single.status(),
            batch: batch.status(),
            batchCreated: batch.ok() ? (await batch.json()).created : undefined,
          }).toEqual({ single: 201, batch: 201, batchCreated: 2 })

          // AND: each reads back with exactly the tags it was sent
          expect(await bookmarks()).toEqual([
            { title: null, tags: ['1', '2'] },
            { title: 'Lisbon guide', tags: ['3'] },
            { title: null, tags: ['2', '3'] },
          ])
        }
      )
    })
  })

  test.describe('Batch update records', () => {
    // ==========================================================================
    // ARRAY-VALUED BATCH UPDATE — a write path of its own
    //
    // `batch-update.ts` builds its SET clause with `buildUpdateSetClauseCRUD`, whose array branch
    // needs the column types: a `text[]` column takes a native array and a JSONB column takes JSON.
    // PostgreSQL rejects a `'…'::jsonb` literal bound to a `text[]` column, so the two kinds are
    // asserted apart.
    //
    // `multi-select` and `array` (itemType text) are `text[]` columns, `multiple-attachments` is a
    // JSONB one.
    //
    // SQLite stores arrays as JSON text and cannot tell them apart, which is why these are wrapped
    // in `eachDialect` rather than left on the default engine.
    // ==========================================================================
    eachDialect('Array-valued batch update', (dialect) => {
      test(
        'API-TABLES-RECORDS-BATCH-PATCH-015: should batch update a multi-select at every arity',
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

          // GIVEN (control): the single-record CREATE path stores the array
          // intact, so a red assertion below can only mean the batch UPDATE.
          const created = await request.post('/api/tables/1/records', {
            data: { title: 'Quarterly review', tags: ['Review'] },
          })
          expect(created.status()).toBe(201)
          expect((await created.json()).fields.tags).toEqual(['Review'])

          // WHEN: the field is batch-updated with SEVERAL options
          const many = await request.patch('/api/tables/1/records/batch', {
            data: { records: [{ id: '1', fields: { tags: ['Urgent', 'Archived'] } }] },
          })

          // THEN: the update succeeds and round-trips.
          expect(many.status()).toBe(200)
          expect((await (await request.get('/api/tables/1/records/1')).json()).fields.tags).toEqual(
            ['Urgent', 'Archived']
          )

          // WHEN: batch-updated with exactly ONE option
          const one = await request.patch('/api/tables/1/records/batch', {
            data: { records: [{ id: '1', fields: { tags: ['Review'] } }] },
          })

          // THEN: stored as a ONE-ELEMENT ARRAY, not the bare string "Review".
          // Arity 1 is asserted on SHAPE, not on the status line.
          expect(one.status()).toBe(200)
          const afterOne = await (await request.get('/api/tables/1/records/1')).json()
          expect(Array.isArray(afterOne.fields.tags)).toBe(true)
          expect(afterOne.fields.tags).toEqual(['Review'])

          // WHEN: batch-cleared with an empty array
          const none = await request.patch('/api/tables/1/records/batch', {
            data: { records: [{ id: '1', fields: { tags: [] } }] },
          })

          // THEN: stored as an empty array, record otherwise intact
          expect(none.status()).toBe(200)
          const afterNone = await (await request.get('/api/tables/1/records/1')).json()
          expect(afterNone.fields.tags).toEqual([])
          expect(afterNone.fields.title).toBe('Quarterly review')
        }
      )
    })

    // The sibling text[] type, Postgres-only BY CONSTRUCTION: SQLite has no native array type to
    // cast a JSON literal into. `array` reaches the identical `buildUpdateSetClauseCRUD` call
    // through a different field type and column generator.
    test(
      'API-TABLES-RECORDS-BATCH-PATCH-016: should batch update an array field as an array',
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

        // WHEN: the field is batch-updated
        const updated = await request.patch('/api/tables/1/records/batch', {
          data: { records: [{ id: '1', fields: { labels: ['beta', 'gamma'] } }] },
        })

        // THEN: the update succeeds and round-trips.
        expect(updated.status()).toBe(200)
        expect((await (await request.get('/api/tables/1/records/1')).json()).fields.labels).toEqual(
          ['beta', 'gamma']
        )
      }
    )

    // ==========================================================================
    // A batch update carrying a many-to-many list — API-TABLES-RECORDS-BATCH-
    // PATCH-034. A single update adds the links a list names; a batch create
    // links each record it creates (BATCH-POST-030). A batch update naming a
    // list owes the same, on both engines.
    // ==========================================================================
    eachDialect('Many-to-many batch update', (dialect) => {
      test(
        'API-TABLES-RECORDS-BATCH-PATCH-034: should batch update records carrying a many-to-many list and link each as a single update does',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
          // GIVEN: articles linked many-to-many to a small set of labels
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 2,
                  name: 'labels',
                  fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
                },
                {
                  id: 1,
                  name: 'articles',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text', required: true },
                    {
                      id: 2,
                      name: 'labels',
                      type: 'relationship',
                      relatedTable: 'labels',
                      relationType: 'many-to-many',
                      displayField: 'name',
                    },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await createAuthenticatedUser()
          for (const name of ['Engineering', 'Product', 'Security']) {
            const label = await request.post('/api/tables/2/records', { data: { name } })
            expect(label.status()).toBe(201)
          }
          // AND: three articles, the first two filed under Engineering
          const ids: string[] = []
          for (const title of ['Incident review', 'Release notes', 'Threat model']) {
            const created = await request.post('/api/tables/1/records', {
              data: title === 'Threat model' ? { title } : { title, labels: ['1'] },
            })
            expect(created.status()).toBe(201)
            ids.push(String((await created.json()).id))
          }

          /** The label ids an article reads back, in a stable order. */
          const labelsOf = async (id: string): Promise<readonly string[]> => {
            const read = await request.get(`/api/tables/1/records/${id}`)
            expect(read.status()).toBe(200)
            return [...((await read.json()).fields.labels as unknown[])].map(String).sort()
          }

          // GIVEN (control): a single update adds Security to the first article,
          // so a red below can only mean the BATCH path
          const single = await request.patch(`/api/tables/1/records/${ids[0]}`, {
            data: { fields: { labels: ['3'] } },
          })
          expect(single.status()).toBe(200)
          expect(await labelsOf(ids[0]!)).toEqual(['1', '3'])

          // WHEN: one batch update adds Product to the second article and
          // renames the third while filing it under Security
          const batch = await request.patch('/api/tables/1/records/batch', {
            data: {
              records: [
                { id: ids[1], fields: { labels: ['2'] } },
                { id: ids[2], fields: { title: 'Threat model 2027', labels: [3] } },
              ],
            },
          })

          // THEN: the batch succeeds, as the single update did
          expect(batch.status()).toBe(200)

          // AND: each article keeps the labels it had and gains the ones it was sent
          expect(await labelsOf(ids[1]!)).toEqual(['1', '2'])
          expect(await labelsOf(ids[2]!)).toEqual(['3'])
          const renamed = await request.get(`/api/tables/1/records/${ids[2]}`)
          expect((await renamed.json()).fields.title).toBe('Threat model 2027')
        }
      )
    })

    eachDialect('JSONB-valued batch update', (dialect) => {
      test(
        'API-TABLES-RECORDS-BATCH-PATCH-017: should batch update a JSONB array column as JSON',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
          // GIVEN: an articles table whose `attachments` field is JSONB-backed.
          //
          // Encoding every array as a `text[]` literal would serve multi-select and silently
          // corrupt every JSONB column legitimately holding an array of primitives. Introspecting
          // the column instead of guessing is the whole point: a JSON literal on a `text[]` column
          // fails loudly, a `text[]` literal on a JSONB column would not.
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
          const logo = await uploadAttachment(request, 'logo.png')
          const brandGuide = await uploadAttachment(request, 'brand-guide.pdf')
          const created = await request.post('/api/tables/1/records', {
            data: { title: 'Press kit', attachments: [logo] },
          })
          expect(created.status()).toBe(201)

          // WHEN: the JSONB array column is batch-updated with several entries
          const updated = await request.patch('/api/tables/1/records/batch', {
            data: {
              records: [
                {
                  id: '1',
                  fields: { attachments: [logo, brandGuide] },
                },
              ],
            },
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
  })

  // ==========================================================================
  // @regression — the file's one workflow, on both engines: view-backed and
  // array-valued batch creates, many-to-many links, array-valued batch
  // updates, the unique-violation status and batch-create atomicity, each
  // story on its own database.
  // ==========================================================================
  eachDialect('Batch write parity workflow', (dialect) => {
    test(
      'API-RECORDS-BATCH-OPERATIONS-VIEW-BACKED-REGRESSION: developer bulk-imports records into a view-backed table',
      { tag: ['@regression', '@domain:records-api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        executeQuery,
      }) => {
        test.setTimeout(140_000)

        // GIVEN: A view-backed products table (rollup over movements)
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'movements',
                    type: 'relationship',
                    relatedTable: 'stock_movements',
                    relationType: 'one-to-many',
                    foreignKey: 'product_id',
                  },
                  {
                    id: 3,
                    name: 'total_moved',
                    type: 'rollup',
                    relationshipField: 'movements',
                    relatedField: 'units',
                    aggregation: 'sum',
                  },
                ],
              },
              {
                id: 2,
                name: 'stock_movements',
                fields: [
                  { id: 1, name: 'units', type: 'integer', required: true },
                  {
                    id: 2,
                    name: 'product_id',
                    type: 'relationship',
                    relatedTable: 'products',
                    relationType: 'many-to-one',
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        await test.step('API-TABLES-RECORDS-BATCH-POST-023: bulk import into a view-backed table succeeds', async () => {
          const response = await request.post('/api/tables/1/records/batch', {
            data: {
              records: [
                { name: 'Zinc anode 50g' },
                { name: 'Copper busbar 2m' },
                { name: 'Steel bracket M8' },
              ],
            },
          })

          expect(response.status()).toBe(201)
          expect((await response.json()).created).toBe(3)

          const listed = await (await request.get('/api/tables/1/records')).json()
          expect(listed.pagination.total).toBe(3)
        })

        // ── Story 1: an importer uses the ids a batch create hands back

        {
          await test.step('API-RECORDS-BATCH-OPERATIONS-RETURN-RECORDS-REGRESSION: an importer uses the ids a batch create hands back', async () => {
            await startServerWithSchema(VIEW_BACKED_CATALOGUE, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
          })

          await test.step('API-TABLES-RECORDS-BATCH-POST-018: a view-backed batch returns usable ids', async () => {
            const response = await request.post('/api/tables/1/records/batch', {
              data: {
                records: [{ name: 'Zinc anode 50g' }, { name: 'Copper busbar 2m' }],
                returnRecords: true,
              },
            })
            expect(response.status()).toBe(201)

            const { records } = await response.json()
            expect(records).toHaveLength(2)

            // The importer's actual next move: link a child row to each new id
            for (const created of records) {
              expect(created.id).not.toBe('null')
              const movement = await request.post('/api/tables/2/records', {
                data: { units: 5, product_id: created.id },
              })
              expect(movement.status()).toBe(201)
            }
          })

          await test.step('API-TABLES-RECORDS-BATCH-POST-019: the plain-table control returns usable ids too', async () => {
            const response = await request.post('/api/tables/2/records/batch', {
              data: { records: [{ units: 12 }], returnRecords: true },
            })
            expect(response.status()).toBe(201)

            const [created] = (await response.json()).records
            const fetched = await request.get(`/api/tables/2/records/${created.id}`)
            expect(fetched.status()).toBe(200)
            expect(Number((await fetched.json()).fields.units)).toBe(12)
          })
        }

        // ── Story 2: developer bulk-imports records carrying array-valued fields

        {
          const fieldsOf = async (title: string) => {
            const listed = await (await request.get('/api/tables/1/records')).json()
            return listed.records.find(
              (r: { fields: { title: string } }) => r.fields.title === title
            ).fields
          }

          await test.step('API-RECORDS-BATCH-OPERATIONS-ARRAY-FIELDS-REGRESSION: developer bulk-imports records carrying array-valued fields', async () => {
            // GIVEN: A plain articles table with a multi-select and an attachments field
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
                      { id: 3, name: 'attachments', type: 'multiple-attachments' },
                    ],
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
            await createAuthenticatedUser()
          })

          await test.step('API-TABLES-RECORDS-BATCH-POST-015: a multi-select holding several options round-trips', async () => {
            const single = await request.post('/api/tables/1/records', {
              data: { title: 'Quarterly review', tags: ['Urgent', 'Review'] },
            })
            expect(single.status()).toBe(201)
            expect((await single.json()).fields.tags).toEqual(['Urgent', 'Review'])

            const batch = await request.post('/api/tables/1/records/batch', {
              data: { records: [{ title: 'Release notes', tags: ['Urgent', 'Archived'] }] },
            })
            expect(batch.status()).toBe(201)
            expect((await fieldsOf('Release notes')).tags).toEqual(['Urgent', 'Archived'])
          })

          await test.step('API-TABLES-RECORDS-BATCH-POST-016: a single-option multi-select stays an array', async () => {
            const batch = await request.post('/api/tables/1/records/batch', {
              data: { records: [{ title: 'Hotfix', tags: ['Urgent'] }] },
            })
            expect(batch.status()).toBe(201)
            expect((await fieldsOf('Hotfix')).tags).toEqual(['Urgent'])
          })

          await test.step('API-TABLES-RECORDS-BATCH-POST-017: a multiple-attachments field keeps every file', async () => {
            const logo = await uploadAttachment(request, 'logo.png')
            const brandGuide = await uploadAttachment(request, 'brand-guide.pdf')
            const batch = await request.post('/api/tables/1/records/batch', {
              data: { records: [{ title: 'Press kit', attachments: [logo, brandGuide] }] },
            })
            expect(batch.status()).toBe(201)
            expect(
              (await fieldsOf('Press kit')).attachments.map((a: { key: string }) => a.key)
            ).toEqual([logo, brandGuide])
          })
        }

        // ── Story 3: developer bulk-imports articles already filed under their labels

        {
          await test.step('API-RECORDS-BATCH-OPERATIONS-ARRAY-FIELDS-REGRESSION-2: developer bulk-imports articles already filed under their labels', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 2,
                    name: 'labels',
                    fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
                  },
                  {
                    id: 1,
                    name: 'articles',
                    fields: [
                      { id: 1, name: 'title', type: 'single-line-text', required: true },
                      {
                        id: 2,
                        name: 'labels',
                        type: 'relationship',
                        relatedTable: 'labels',
                        relationType: 'many-to-many',
                        displayField: 'name',
                      },
                    ],
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
            await createAuthenticatedUser()
            for (const name of ['Engineering', 'Product', 'Security']) {
              expect(
                (await request.post('/api/tables/2/records', { data: { name } })).status()
              ).toBe(201)
            }
          })

          await test.step('API-TABLES-RECORDS-BATCH-POST-030: a batch create links each article to its labels', async () => {
            const batch = await request.post('/api/tables/1/records/batch', {
              data: {
                records: [
                  { title: 'Release notes', labels: ['1', '2'] },
                  { title: 'Threat model', labels: [3] },
                ],
                returnRecords: true,
              },
            })
            expect(batch.status()).toBe(201)
            const created = (await batch.json()).records as ReadonlyArray<{ readonly id: string }>
            const labelsOf = async (id: string) =>
              [
                ...((await (await request.get(`/api/tables/1/records/${id}`)).json()).fields
                  .labels as string[]),
              ].sort()
            expect(await labelsOf(created[0]!.id)).toEqual(['1', '2'])
            expect(await labelsOf(created[1]!.id)).toEqual(['3'])
          })

          await test.step('API-TABLES-RECORDS-BATCH-PATCH-034: a batch update links each article to the labels its list names', async () => {
            const listed = (await (await request.get('/api/tables/1/records')).json())
              .records as ReadonlyArray<{ readonly id: string; readonly fields: { title: string } }>
            const idOf = (title: string) =>
              String(listed.find((record) => record.fields.title === title)?.id)
            const batch = await request.patch('/api/tables/1/records/batch', {
              data: {
                records: [
                  { id: idOf('Release notes'), fields: { labels: ['3'] } },
                  { id: idOf('Threat model'), fields: { title: 'Threat model 2027', labels: [1] } },
                ],
              },
            })
            expect(batch.status()).toBe(200)
            const read = async (id: string) =>
              (await (await request.get(`/api/tables/1/records/${id}`)).json()).fields as {
                readonly title: string
                readonly labels: readonly unknown[]
              }
            expect([...(await read(idOf('Release notes'))).labels].map(String).sort()).toEqual([
              '1',
              '2',
              '3',
            ])
            const renamed = await read(idOf('Threat model'))
            expect(renamed.title).toBe('Threat model 2027')
            expect([...renamed.labels].map(String).sort()).toEqual(['1', '3'])
          })
        }

        // ── Story 4: developer bulk-imports bookmarks some of which carry nothing but their tags

        {
          await test.step('API-RECORDS-BATCH-OPERATIONS-ARRAY-FIELDS-REGRESSION-3: developer bulk-imports bookmarks some of which carry nothing but their tags', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 2,
                    name: 'tags',
                    fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
                  },
                  {
                    id: 1,
                    name: 'bookmarks',
                    fields: [
                      { id: 1, name: 'title', type: 'single-line-text' },
                      {
                        id: 2,
                        name: 'tags',
                        type: 'relationship',
                        relatedTable: 'tags',
                        relationType: 'many-to-many',
                        displayField: 'name',
                      },
                    ],
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
            await createAuthenticatedUser()
            for (const name of ['Reading list', 'Research', 'Travel']) {
              await request.post('/api/tables/2/records', { data: { name } })
            }
          })

          await test.step('API-TABLES-RECORDS-BATCH-POST-031: a tags-only record is created with its links, singly and in a batch', async () => {
            const single = await request.post('/api/tables/1/records', {
              data: { tags: ['1', '2'] },
            })
            expect(single.status()).toBe(201)
            const batch = await request.post('/api/tables/1/records/batch', {
              data: { records: [{ title: 'Lisbon guide', tags: ['3'] }, { tags: ['2', '3'] }] },
            })
            expect(batch.status()).toBe(201)
            expect((await batch.json()).created).toBe(2)
            const list = await request.get('/api/tables/1/records', {
              params: { fields: 'title,tags', sort: 'id:asc' },
            })
            const rows = (
              (await list.json()).records as ReadonlyArray<{
                readonly fields: { readonly title?: string | null; readonly tags?: string[] }
              }>
            ).map((record) => [record.fields.title ?? null, [...(record.fields.tags ?? [])].sort()])
            expect(rows).toEqual([
              [null, ['1', '2']],
              ['Lisbon guide', ['3']],
              [null, ['2', '3']],
            ])
          })
        }

        // ── Story 5: developer bulk-edits records carrying array-valued fields

        {
          const fields = async () =>
            (await (await request.get('/api/tables/1/records/1')).json()).fields

          const { second, third } =
            await test.step('API-RECORDS-BATCH-OPERATIONS-UPDATE-ARRAY-FIELDS-REGRESSION: developer bulk-edits records carrying array-valued fields', async () => {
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

          await test.step('API-TABLES-RECORDS-BATCH-PATCH-015: a multi-select round-trips at every arity', async () => {
            for (const value of [['Urgent', 'Archived'], ['Review'], []]) {
              const res = await request.patch('/api/tables/1/records/batch', {
                data: { records: [{ id: '1', fields: { tags: value } }] },
              })
              expect(res.status()).toBe(200)
              const current = await fields()
              expect(Array.isArray(current.tags)).toBe(true)
              expect(current.tags).toEqual(value)
            }
          })

          await test.step('API-TABLES-RECORDS-BATCH-PATCH-016: a sibling array-valued field round-trips too', async () => {
            const res = await request.patch('/api/tables/1/records/batch', {
              data: { records: [{ id: '1', fields: { labels: ['beta', 'gamma'] } }] },
            })
            expect(res.status()).toBe(200)
          })

          await test.step('API-TABLES-RECORDS-BATCH-PATCH-017: a JSONB array column takes the values it is given', async () => {
            const res = await request.patch('/api/tables/1/records/batch', {
              data: { records: [{ id: '1', fields: { attachments: [second, third] } }] },
            })
            expect(res.status()).toBe(200)
            expect((await fields()).attachments.map((a: { key: string }) => a.key)).toEqual([
              second,
              third,
            ])
          })
        }

        // ── Story 6: a uniqueness collision answers 409 on every write path, batched or not

        {
          await test.step('API-RECORDS-BATCH-OPERATIONS-UNIQUE-STATUS-REGRESSION: a uniqueness collision answers 409 on every write path, batched or not', async () => {
            await startServerWithSchema(UNIQUE_USERS, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
          })

          await test.step('API-TABLES-RECORDS-BATCH-POST-022: a non-colliding batch create still succeeds', async () => {
            const response = await request.post('/api/tables/40/records/batch', {
              data: {
                records: [
                  { fields: { email: 'alpha@example.com', name: 'Alpha' } },
                  { fields: { email: 'beta@example.com', name: 'Beta' } },
                ],
              },
            })
            expect(response.status()).toBe(201)
            expect((await response.json()).created).toBe(2)
          })

          await test.step('API-TABLES-RECORDS-BATCH-POST-020: a batch create collision answers 409', async () => {
            const response = await request.post('/api/tables/40/records/batch', {
              data: { records: [{ fields: { email: 'alpha@example.com', name: 'Dup' } }] },
            })
            expect(response.status()).toBe(409)
            expect((await response.json()).code).toBe('CONFLICT')
          })

          await test.step('API-TABLES-RECORDS-BATCH-PATCH-014: a batch update collision answers 409', async () => {
            const list = await request.get('/api/tables/40/records')
            const betaId = (await list.json()).records.find(
              (r: { fields: { email: string } }) => r.fields.email === 'beta@example.com'
            ).id
            const response = await request.patch('/api/tables/40/records/batch', {
              data: { records: [{ id: betaId, fields: { email: 'alpha@example.com' } }] },
            })
            expect(response.status()).toBe(409)
            expect((await response.json()).code).toBe('CONFLICT')
          })

          await test.step('API-TABLES-RECORDS-BATCH-POST-021: the single-record path answers the same 409', async () => {
            const response = await request.post('/api/tables/40/records', {
              data: { fields: { email: 'alpha@example.com', name: 'Dup' } },
            })
            expect(response.status()).toBe(409)
            expect((await response.json()).code).toBe('CONFLICT')
          })
        }

        // Runs on both engines: a refused batch create must leave the table
        // exactly as it found it on SQLite as on PostgreSQL.
        {
          await test.step('API-RECORDS-BATCH-OPERATIONS-ATOMICITY-REGRESSION: a refused batch create leaves the table exactly as it found it', async () => {
            await startServerWithSchema(UNIQUE_MEMBERS, {
              databaseEngine: dialect,
              freshDatabase: true,
            })
            await createAuthenticatedUser()
          })

          await test.step('control: a non-colliding batch really does create its records', async () => {
            const ok = await request.post('/api/tables/41/records/batch', {
              data: {
                records: [
                  { fields: { email: 'alpha@example.com', name: 'Alpha' } },
                  { fields: { email: 'beta@example.com', name: 'Beta' } },
                ],
              },
            })
            expect([200, 201]).toContain(ok.status())
            expect(
              (await (await request.get('/api/tables/41/records')).json()).pagination.total
            ).toBe(2)
          })

          await test.step('API-TABLES-RECORDS-BATCH-POST-027 + API-TABLES-RECORDS-BATCH-POST-028: a batch colliding on its last record adds nothing, on this engine', async () => {
            // Collides with `alpha@example.com` from the step above, on the
            // THIRD entry — so two fresh valid rows are inserted before the
            // failure, and a non-transactional path would leave the table at 4.
            const refused = await request.post('/api/tables/41/records/batch', {
              data: {
                records: [
                  { fields: { email: 'gamma@example.com', name: 'Gamma' } },
                  { fields: { email: 'delta@example.com', name: 'Delta' } },
                  { fields: { email: 'alpha@example.com', name: 'Duplicate of alpha' } },
                ],
              },
            })
            expect(refused.status()).toBe(409)
            expect(
              (await (await request.get('/api/tables/41/records')).json()).pagination.total
            ).toBe(2)
          })
        }

        // ── Story 7: a unique collision with a record the caller may not read
        // answers the refusal a write out of her reach gets, on every path

        {
          const aliceOwns = { id: '' }
          const mine = (email: string, fullName: string) => ({
            fields: { email, full_name: fullName, owner_id: aliceOwns.id },
          })
          const moveFaridIn = (email: string) =>
            request.patch('/api/tables/contacts/records/batch', {
              data: {
                records: [
                  { id: 104, fields: { full_name: 'Grace Liu-Moreau' } },
                  { id: 103, fields: { email } },
                ],
              },
            })

          await test.step('API-TABLES-RECORDS-BATCH-POST-038: a create over a contact the member may not read answers the out-of-reach 404, a reader still gets the 409', async () => {
            await startServerWithSchema(OWNED_CONTACTS, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            const bruno = await createAuthenticatedMember({ email: 'bruno@address-book.example' })
            const alice = await createAuthenticatedMember({ email: 'alice@address-book.example' })
            aliceOwns.id = alice.user.id
            await executeQuery(
              `INSERT INTO contacts (id, email, full_name, owner_id) VALUES
                (101, 'dana@studio.example', 'Dana Ortiz', '${bruno.user.id}'),
                (102, 'elena@studio.example', 'Elena Park', '${alice.user.id}'),
                (103, 'farid@studio.example', 'Farid Haddad', '${alice.user.id}'),
                (104, 'grace@studio.example', 'Grace Liu', '${alice.user.id}')`
            )
            const outOfReach = await request.patch('/api/tables/contacts/records/101', {
              data: { fields: { full_name: 'Dana O.' } },
            })
            expect(outOfReach.status()).toBe(404)

            const hidden = await request.post('/api/tables/contacts/records', {
              data: {
                fields: {
                  email: 'dana@studio.example',
                  full_name: 'Dana',
                  owner_id: alice.user.id,
                },
              },
            })
            expect(hidden.status()).toBe(404)
            expect(await hidden.json()).toEqual(await outOfReach.json())
            expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
            const { rows } = await executeQuery('SELECT count(*) AS n FROM contacts')
            expect(Number(rows[0].n)).toBe(4)

            const visible = await request.post('/api/tables/contacts/records', {
              data: {
                fields: {
                  email: 'elena@studio.example',
                  full_name: 'Elena',
                  owner_id: alice.user.id,
                },
              },
            })
            expect(visible.status()).toBe(409)
            expect((await visible.json()).code).toBe('CONFLICT')
          })

          await test.step('API-TABLES-RECORDS-BATCH-POST-039: a batch create colliding with a hidden contact answers the 404 and stores none of the batch', async () => {
            const hidden = await request.post('/api/tables/contacts/records/batch', {
              data: {
                records: [
                  mine('hana@studio.example', 'Hana Sato'),
                  mine('dana@studio.example', 'Dana'),
                ],
              },
            })
            expect(hidden.status()).toBe(404)
            expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
            const { rows } = await executeQuery('SELECT count(*) AS n FROM contacts')
            expect(Number(rows[0].n)).toBe(4)

            const visible = await request.post('/api/tables/contacts/records/batch', {
              data: {
                records: [
                  mine('hana@studio.example', 'Hana Sato'),
                  mine('elena@studio.example', 'Elena'),
                ],
              },
            })
            expect(visible.status()).toBe(409)
            expect((await visible.json()).code).toBe('CONFLICT')
          })

          await test.step("API-TABLES-RECORDS-BATCH-PATCH-024: an update onto a hidden contact's address answers the 404 and changes nothing", async () => {
            const hidden = await request.patch('/api/tables/contacts/records/103', {
              data: { fields: { email: 'dana@studio.example' } },
            })
            expect(hidden.status()).toBe(404)
            expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
            const { rows } = await executeQuery('SELECT email FROM contacts WHERE id = 103')
            expect(rows[0].email).toBe('farid@studio.example')

            const visible = await request.patch('/api/tables/contacts/records/103', {
              data: { fields: { email: 'elena@studio.example' } },
            })
            expect(visible.status()).toBe(409)
            expect((await visible.json()).code).toBe('CONFLICT')
          })

          await test.step("API-TABLES-RECORDS-BATCH-PATCH-025: a batch update onto a hidden contact's address answers the 404 and changes none of the batch", async () => {
            const hidden = await moveFaridIn('dana@studio.example')
            expect(hidden.status()).toBe(404)
            expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
            const { rows } = await executeQuery(
              'SELECT email, full_name FROM contacts WHERE id IN (103, 104) ORDER BY id'
            )
            expect(rows).toEqual([
              { email: 'farid@studio.example', full_name: 'Farid Haddad' },
              { email: 'grace@studio.example', full_name: 'Grace Liu' },
            ])

            const visible = await moveFaridIn('elena@studio.example')
            expect(visible.status()).toBe(409)
            expect((await visible.json()).code).toBe('CONFLICT')
          })

          const bulkMoveFarid = (email: string) =>
            request.post('/api/tables/contacts/records/bulk-update', {
              form: {
                _ids: JSON.stringify([103]),
                _data: JSON.stringify({ email }),
                _redirect: '/contacts',
              },
              maxRedirects: 0,
            })

          await test.step('API-TABLES-RECORDS-BATCH-PATCH-026: a refused bulk-form update answers what the batch update answers, never its redirect', async () => {
            const hidden = await bulkMoveFarid('dana@studio.example')
            expect(hidden.status()).toBe(404)
            expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
            const visible = await bulkMoveFarid('elena@studio.example')
            expect(visible.status()).toBe(409)
            expect((await visible.json()).code).toBe('CONFLICT')
            const free = await bulkMoveFarid('farid.haddad@studio.example')
            expect(free.status()).toBe(302)
            expect(free.headers()['location']).toBe('/contacts')
            const { rows } = await executeQuery('SELECT email FROM contacts WHERE id = 103')
            expect(rows[0].email).toBe('farid.haddad@studio.example')
          })

          await test.step('API-TABLES-RECORDS-BATCH-POST-040: a create over a value in a field the member may not read answers the 404, an admin still gets the 409', async () => {
            await startServerWithSchema(BADGE_REGISTER, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedMember({ email: 'tom@staff-register.example' })
            await executeQuery(
              "INSERT INTO staff (id, badge_number, full_name) VALUES (101, 'B-1042', 'Ines Duval')"
            )
            const outOfReach = await request.patch('/api/tables/staff/records/999', {
              data: { fields: { full_name: 'Nobody' } },
            })
            expect(outOfReach.status()).toBe(404)

            const hidden = await request.post('/api/tables/staff/records', {
              data: { fields: { badge_number: 'B-1042', full_name: 'Noah Petit' } },
            })
            expect(hidden.status()).toBe(404)
            expect(await hidden.json()).toEqual(await outOfReach.json())
            const { rows } = await executeQuery('SELECT count(*) AS n FROM staff')
            expect(Number(rows[0].n)).toBe(1)

            await createAuthenticatedAdmin({ email: 'hr@staff-register.example' })
            const visible = await request.post('/api/tables/staff/records', {
              data: { fields: { badge_number: 'B-1042', full_name: 'Noah Petit' } },
            })
            expect(visible.status()).toBe(409)
            expect((await visible.json()).code).toBe('CONFLICT')
          })

          const booker = { id: '' }
          const book = (room: string, slot: string) =>
            request.post('/api/tables/bookings/records', {
              data: { fields: { room, slot, topic: 'Design critique', booked_by: booker.id } },
            })
          const moveDesignCritique = (slot: string) =>
            request.patch('/api/tables/bookings/records/104', { data: { fields: { slot } } })

          await test.step('API-TABLES-RECORDS-BATCH-POST-041: a create colliding on a multi-field unique rule answers the 409 over a booking the member reads, the 404 over one she may not read', async () => {
            await startServerWithSchema(ROOM_BOOKINGS, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            const bruno = await createAuthenticatedMember({ email: 'bruno@meeting-rooms.example' })
            const alice = await createAuthenticatedMember({ email: 'alice@meeting-rooms.example' })
            booker.id = alice.user.id
            await executeQuery(
              `INSERT INTO bookings (id, room, slot, topic, booked_by) VALUES
                (101, 'Orion', '2026-11-04 10:00', 'Quarterly review', '${alice.user.id}'),
                (102, 'Orion', '2026-11-04 11:00', 'Hiring panel', '${bruno.user.id}'),
                (103, 'Vega', '2026-11-04 10:00', 'Vendor call', '${bruno.user.id}'),
                (104, 'Orion', '2026-11-04 15:00', 'Design critique', '${alice.user.id}')`
            )
            const visible = await book('Orion', '2026-11-04 10:00')
            expect(visible.status()).toBe(409)
            expect(await visible.json()).toEqual(UNIQUE_CONFLICT)

            const hidden = await book('Orion', '2026-11-04 11:00')
            expect(hidden.status()).toBe(404)
            expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
            const { rows } = await executeQuery('SELECT count(*) AS n FROM bookings')
            expect(Number(rows[0].n)).toBe(4)

            const free = await book('Vega', '2026-11-04 11:00')
            expect(free.status()).toBe(201)
          })

          await test.step('API-TABLES-RECORDS-BATCH-PATCH-027: an update moving a booking onto a taken room and slot answers the 409 over a booking the member reads, the 404 over one she may not read', async () => {
            const visible = await moveDesignCritique('2026-11-04 10:00')
            expect(visible.status()).toBe(409)
            expect(await visible.json()).toEqual(UNIQUE_CONFLICT)

            const hidden = await moveDesignCritique('2026-11-04 11:00')
            expect(hidden.status()).toBe(404)
            expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
            const { rows } = await executeQuery('SELECT slot FROM bookings WHERE id = 104')
            expect(rows[0].slot).toBe('2026-11-04 15:00')
          })
        }

        // ── A computed field on a batch or bulk write: refused, nothing written
        {
          const refusesNaming = async (response: APIResponse, field: string) => {
            expect(response.status(), `${field}: ${await response.text()}`).toBe(400)
            expect(response.headers()['location']).toBeUndefined()
            const body = await response.json()
            expect(body.code).toBe('VALIDATION_ERROR')
            expect(body.message).toBe(`Cannot write to readonly field '${field}'`)
          }

          /** Post a list page's bulk edit of both records, as the browser does. */
          const bulkEdit = (table: string, data: Record<string, unknown>) =>
            request.post(`/api/tables/${table}/records/bulk-update`, {
              form: {
                _ids: JSON.stringify([1, 2]),
                _data: JSON.stringify(data),
                _redirect: `/${table}`,
              },
              maxRedirects: 0,
            })

          await test.step('API-TABLES-RECORDS-BATCH-POST-042: a batch create naming a formula, a rollup or an autonumber field is refused with 400 naming it, and stores none of the batch', async () => {
            await startServerWithSchema(BILLING_DESK, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser({ email: 'lea@billing.example' })
            const client = await request.post('/api/tables/clients/records', {
              data: { fields: { name: 'Northwind Traders' } },
            })
            expect(client.status(), await client.text()).toBe(201)
            const first = { note: 'Net 30', amount: 100, client_id: 1 }
            const batches = [
              { table: 'invoices', second: { ...first, invoice_number: 77 } },
              { table: 'clients', second: { name: 'Contoso', outstanding: 0 } },
              { table: 'invoices', second: { ...first, amount_with_tax: 0 } },
            ]
            for (const batch of batches) {
              const field = Object.keys(batch.second).at(-1)!
              const leading = batch.table === 'invoices' ? first : { name: 'Fabrikam' }
              const response = await request.post(`/api/tables/${batch.table}/records/batch`, {
                data: { records: [{ fields: leading }, { fields: batch.second }] },
              })
              await refusesNaming(response, field)
              expect(await countRows(executeQuery)).toEqual({ clients: 1, invoices: 0 })
            }

            const imported = await request.post('/api/tables/invoices/records/batch', {
              data: { records: [{ fields: first }, { fields: { ...first, amount: 40 } }] },
            })
            expect(imported.status(), await imported.text()).toBe(201)
            const numbers = await executeQuery('SELECT invoice_number FROM invoices ORDER BY id')
            expect(numbers.rows.map((row) => Number(row.invoice_number))).toEqual([1, 2])
          })

          await test.step('API-TABLES-RECORDS-BATCH-PATCH-029: a batch update naming a computed field, or clearing one with null, is refused with 400 naming it, and changes none of the batch', async () => {
            // A second client, owing on the second invoice
            const contoso = await request.post('/api/tables/clients/records', {
              data: { fields: { name: 'Contoso' } },
            })
            expect(contoso.status(), await contoso.text()).toBe(201)
            const moved = await request.patch('/api/tables/invoices/records/2', {
              data: { fields: { client_id: 2 } },
            })
            expect(moved.status(), await moved.text()).toBe(200)
            const before = await billingSnapshot(executeQuery)

            const batches = [
              { table: 'invoices', second: { note: 'Disputed', invoice_number: 4200 } },
              { table: 'clients', second: { name: 'Contoso Ltd', outstanding: null } },
              { table: 'invoices', second: { note: 'Disputed', amount_with_tax: 0 } },
            ]
            for (const batch of batches) {
              const first = batch.table === 'invoices' ? { note: 'Paid' } : { name: 'Fabrikam' }
              const response = await request.patch(`/api/tables/${batch.table}/records/batch`, {
                data: {
                  records: [
                    { id: 1, fields: first },
                    { id: 2, fields: batch.second },
                  ],
                },
              })
              await refusesNaming(response, Object.keys(batch.second)[1]!)
              expect(await billingSnapshot(executeQuery)).toEqual(before)
            }
          })

          await test.step('API-TABLES-RECORDS-BATCH-PATCH-030: a bulk-form update naming a computed field, or clearing one with null, is refused with 400 naming it — never its success or its redirect — and changes no record', async () => {
            const before = await billingSnapshot(executeQuery)
            const posts = [
              { table: 'invoices', data: { note: 'Archived', invoice_number: 4200 } },
              { table: 'clients', data: { name: 'Archived', outstanding: null } },
              { table: 'invoices', data: { note: 'Archived', amount_with_tax: 0 } },
            ]
            for (const post of posts) {
              await refusesNaming(await bulkEdit(post.table, post.data), Object.keys(post.data)[1]!)
              expect(await billingSnapshot(executeQuery)).toEqual(before)
            }

            const archived = await bulkEdit('invoices', { note: 'Archived' })
            expect(archived.status()).toBe(302)
            const notes = await executeQuery('SELECT note FROM invoices ORDER BY id')
            expect(notes.rows.map((row) => row.note)).toEqual(['Archived', 'Archived'])
          })
        }

        // ── Rich text and web addresses: every bulk road keeps the single write's value rules
        {
          const boot = (app: Parameters<typeof startServerWithSchema>[0]) =>
            startServerWithSchema(app, { freshDatabase: true, databaseEngine: dialect })
          const fixtures = { boot, request, executeQuery, createAuthenticatedUser }

          await test.step('API-TABLES-RECORDS-BATCH-POST-043: a batch create and a CSV import clean a rich-text field and check a url field, storing none of a refused batch', async () => {
            await expectBatchCreateAndImportToKeepRecordValueRules(fixtures)
          })

          await test.step('API-TABLES-RECORDS-BATCH-PATCH-032: a batch update and a bulk update from the grid clean a rich-text field and check a url field, changing none of a refused batch', async () => {
            await expectBatchAndBulkUpdateToKeepRecordValueRules(fixtures)
          })

          await test.step('API-TABLES-RECORDS-BATCH-UPSERT-020: an upsert cleans a rich-text field and checks a url field on both branches, writing nothing when refused', async () => {
            await expectUpsertToKeepRecordValueRules(fixtures)
          })

          await test.step('API-TABLES-RECORDS-BATCH-PATCH-033: a batch update and a bulk update from the grid leave a stored signature as it was, refused as a single update refuses it', async () => {
            await expectBatchAndBulkUpdateToKeepAStoredSignature(fixtures)
          })

          await test.step('API-TABLES-RECORDS-BATCH-UPSERT-021: an upsert and a CSV import overwriting a signed record leave its signature as it was, refused as a single update refuses it', async () => {
            await expectUpsertAndImportToKeepAStoredSignature(fixtures)
          })
        }
      }
    )
  })

  // ==========================================================================
  // Unique-violation status, parameterised over EVERY batch write path.
  //
  // A uniqueness collision is a CONFLICT, so it answers 409 wherever it is
  // raised. The single-record path does this (API-TABLES-RECORDS-CREATE-004), and one condition
  // must not need two client handlers depending only on how the caller framed the request.
  //
  // These are parameterised deliberately: when a spec asserts a status or a security property, it
  // must be asked of every path that can emit it.
  //
  // Dual-dialect because the two engines report uniqueness differently:
  // Postgres via SQLSTATE 23505 (carried on `errno`, not `code`, under
  // bun:sql), SQLite via the `SQLITE_CONSTRAINT_UNIQUE` /
  // `SQLITE_CONSTRAINT_PRIMARYKEY` result codes.
  // ==========================================================================
  eachDialect('Batch-path unique violation status', (dialect) => {
    /** Every way either engine can disclose schema through a unique violation. */
    const DRIVER_DISCLOSURE =
      /duplicate key|violates unique|UNIQUE constraint failed|SQLSTATE|23505|idx_|Failed query|params:|INSERT INTO|_base/i

    test(
      'API-TABLES-RECORDS-BATCH-POST-020: should answer 409 when a batch create violates a unique constraint',
      { tag: ['@spec', '@domain:records'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: members.email is unique
        await startServerWithSchema(UNIQUE_USERS, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: a batch create carries the same email twice
        const response = await request.post('/api/tables/40/records/batch', {
          data: {
            records: [
              { fields: { email: 'collide@example.com', name: 'One' } },
              { fields: { email: 'collide@example.com', name: 'Two' } },
            ],
          },
        })

        // THEN: the conflict contract — same status, code and wording the
        // single-record path emits. Asserting the POSITIVE values (not merely
        // "not 400") is what makes this fail loudly if the mapping drifts.
        expect(response.status()).toBe(409)
        const body = await response.json()
        expect(body.code).toBe('CONFLICT')
        expect(body.message).toBe('Resource already exists')
        expect(JSON.stringify(body)).not.toMatch(DRIVER_DISCLOSURE)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-014: should answer 409 when a batch update violates a unique constraint',
      { tag: ['@spec', '@domain:records'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: two members already exist with distinct emails
        await startServerWithSchema(UNIQUE_USERS, { databaseEngine: dialect })
        await createAuthenticatedUser()
        const seeded = await request.post('/api/tables/40/records/batch', {
          data: {
            records: [
              { fields: { email: 'first@example.com', name: 'First' } },
              { fields: { email: 'second@example.com', name: 'Second' } },
            ],
          },
        })
        expect(seeded.status()).toBe(201)
        // Read the id back from the LIST endpoint rather than the batch-create
        // body: that body does not always carry a `records` array, so depending
        // on it would make this test fail while seeding instead of on the status
        // assertion it exists to make.
        const listed = await request.get('/api/tables/40/records')
        expect(listed.status()).toBe(200)
        const secondId = (await listed.json()).records.find(
          (r: { fields: { email: string } }) => r.fields.email === 'second@example.com'
        ).id

        // WHEN: a batch update moves the second member onto the first's email
        const response = await request.patch('/api/tables/40/records/batch', {
          data: { records: [{ id: secondId, fields: { email: 'first@example.com' } }] },
        })

        // THEN: the same conflict contract as the create path
        expect(response.status()).toBe(409)
        const body = await response.json()
        expect(body.code).toBe('CONFLICT')
        expect(body.message).toBe('Resource already exists')
        expect(JSON.stringify(body)).not.toMatch(DRIVER_DISCLOSURE)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-021: should answer the same 409 on the single-record path, so batching never changes the contract',
      { tag: ['@spec', '@domain:records'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: the same table and dialect, one member already created
        await startServerWithSchema(UNIQUE_USERS, { databaseEngine: dialect })
        await createAuthenticatedUser()
        const first = await request.post('/api/tables/40/records', {
          data: { fields: { email: 'solo@example.com', name: 'Solo' } },
        })
        expect(first.status()).toBe(201)

        // WHEN: the SAME collision is submitted one record at a time
        const response = await request.post('/api/tables/40/records', {
          data: { fields: { email: 'solo@example.com', name: 'Duplicate' } },
        })

        // THEN: identical status, code and wording. This is the point of the
        // alignment — the caller writes one handler, not one per framing.
        expect(response.status()).toBe(409)
        const body = await response.json()
        expect(body.code).toBe('CONFLICT')
        expect(body.message).toBe('Resource already exists')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-022: should still create a batch whose unique values do not collide',
      { tag: ['@spec', '@domain:records'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: the same unique-constrained table
        await startServerWithSchema(UNIQUE_USERS, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: a batch create carries DISTINCT emails
        const response = await request.post('/api/tables/40/records/batch', {
          data: {
            records: [
              { fields: { email: 'alpha@example.com', name: 'Alpha' } },
              { fields: { email: 'beta@example.com', name: 'Beta' } },
            ],
          },
        })

        // THEN: it succeeds. Inverse control — without it the three assertions
        // above would also pass on an engine that rejected every batch write.
        expect(response.status()).toBe(201)
        const body = await response.json()
        expect(body.created).toBe(2)
      }
    )
  })

  // ==========================================================================
  // Batch-create ATOMICITY on a driver-detected failure.
  //
  // The existing rollback criteria (BATCH-POST-003, BATCH-PATCH-003) inject a
  // VALIDATION failure, which `batchCreateRecords` raises before any INSERT is
  // issued — so they hold on any engine whether or not a transaction is really
  // open, and they cannot see the seam below.
  //
  // This pair injects a failure only the DATABASE can detect: a unique
  // violation on the LAST record of a batch whose earlier records are
  // perfectly valid and have already been inserted. Rolling that back requires
  // a transaction that is genuinely still open at the Nth statement.
  //
  // SQLite needs its own arm. `withTransaction` (`infrastructure/database/transaction.ts`) hands
  // its body to `db.transaction`, and Drizzle's bun:sqlite driver is SYNCHRONOUS there: it commits
  // as soon as the callback returns, and an async callback returns a pending Promise at its first
  // `await`. Atomicity on that engine therefore rests on an explicit BEGIN/COMMIT/ROLLBACK.
  // ==========================================================================
  test.describe('Batch create atomicity on a driver-detected failure', () => {
    /**
     * Three records whose FIRST TWO are valid and distinct, and whose third
     * collides with the first. Ordering is the whole point: a batch that
     * collided on record 1 would leave nothing behind even with no transaction
     * at all, and would pass this assertion vacuously.
     */
    const COLLIDING_BATCH = {
      records: [
        { fields: { email: 'first@example.com', name: 'First' } },
        { fields: { email: 'second@example.com', name: 'Second' } },
        { fields: { email: 'first@example.com', name: 'Duplicate of first' } },
      ],
    }

    test(
      'API-TABLES-RECORDS-BATCH-POST-027: on PostgreSQL a batch create that collides on its last record leaves no rows behind',
      { tag: ['@spec', '@domain:records'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // The CONTROL for BATCH-POST-028, and coverage in its own right: the rollback of a failure
        // the DRIVER raises, on PostgreSQL.

        // GIVEN: `enrollees.email` is unique, and the table is empty.
        await startServerWithSchema(UNIQUE_MEMBERS, { databaseEngine: 'postgres' })
        await createAuthenticatedUser()

        // WHEN: a three-record batch collides on its third entry.
        const response = await request.post('/api/tables/41/records/batch', {
          data: COLLIDING_BATCH,
        })
        expect(response.status()).toBe(409)

        // THEN: the two valid records that were already inserted are gone. A
        // batch is one unit of work: a caller that reads 409 and retries the
        // corrected batch must not end up with duplicates of the first two.
        const listed = await request.get('/api/tables/41/records')
        expect(listed.status()).toBe(200)
        expect((await listed.json()).pagination.total).toBe(0)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-028: on SQLite the same batch create is atomic too, rather than committing its earlier records',
      { tag: ['@spec', '@domain:records'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // Byte-identical to BATCH-POST-027 except for `databaseEngine`, which
        // is what makes the pair diagnostic: the dialect is the only variable.

        // GIVEN: the same unique-email table, on SQLite.
        await startServerWithSchema(UNIQUE_MEMBERS, { databaseEngine: 'sqlite' })
        await createAuthenticatedUser()

        // WHEN: the same three-record batch collides on its third entry.
        const response = await request.post('/api/tables/41/records/batch', {
          data: COLLIDING_BATCH,
        })

        // The conflict itself is BATCH-POST-020's (it runs under `eachDialect`), so the status is
        // not what this test is about — it is the control that proves the write really was refused,
        // which is what makes the row count below meaningful.
        expect(response.status()).toBe(409)

        // THEN: nothing survives. Anything else means the batch is not one
        // unit of work on this engine, and a caller retrying the corrected
        // batch duplicates whatever got through.
        const listed = await request.get('/api/tables/41/records')
        expect(listed.status()).toBe(200)
        expect((await listed.json()).pagination.total).toBe(0)
      }
    )
  })

  // ==========================================================================
  // A refused unique write answers the same refusal whether or not a unique
  // value is taken by a record the caller may not read (POST-038..040,
  // PATCH-024..025).
  //
  // The `409 CONFLICT` is for a caller who may read the record holding the
  // value (her own contact here, or any record for an admin); for anyone else
  // the write answers the very 404 a write out of her reach gets, and stores
  // nothing.
  // ==========================================================================
  test.describe('A unique collision with a record the caller may not read', () => {
    test(
      'API-TABLES-RECORDS-BATCH-POST-038: a create whose unique value is held by a contact the member may not read answers the same 404 as a write out of her reach, and a reader still gets the 409',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: Bruno's contact for Dana, out of Alice's sight, and Alice's own
        // contact for Elena
        await startServerWithSchema(OWNED_CONTACTS)
        const bruno = await createAuthenticatedMember({ email: 'bruno@address-book.example' })
        const alice = await createAuthenticatedMember({ email: 'alice@address-book.example' })
        await executeQuery(
          `INSERT INTO contacts (id, email, full_name, owner_id) VALUES
            (101, 'dana@studio.example', 'Dana Ortiz', '${bruno.user.id}'),
            (102, 'elena@studio.example', 'Elena Park', '${alice.user.id}')`
        )
        // The refusal a write out of Alice's reach gets: an edit of Bruno's contact
        const outOfReach = await request.patch('/api/tables/contacts/records/101', {
          data: { fields: { full_name: 'Dana O.' } },
        })
        expect(outOfReach.status()).toBe(404)

        // WHEN: Alice files a contact for Dana's address
        const hidden = await request.post('/api/tables/contacts/records', {
          data: {
            fields: { email: 'dana@studio.example', full_name: 'Dana', owner_id: alice.user.id },
          },
        })

        // THEN: the same refusal, body for body — not a conflict
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(await outOfReach.json())
        expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)

        // AND: nothing was stored
        const { rows } = await executeQuery('SELECT count(*) AS n FROM contacts')
        expect(Number(rows[0].n)).toBe(2)

        // WHEN (control): Alice files a second contact for Elena's address, held
        // by a contact she reads
        const visible = await request.post('/api/tables/contacts/records', {
          data: {
            fields: { email: 'elena@studio.example', full_name: 'Elena', owner_id: alice.user.id },
          },
        })

        // THEN: she is told it is a conflict
        expect(visible.status()).toBe(409)
        expect((await visible.json()).code).toBe('CONFLICT')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-039: a batch create one of whose records collides with a contact the member may not read answers the same 404 and stores none of the batch, and a reader still gets the 409',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: Bruno's contact for Dana, out of Alice's sight, and Alice's own
        // contact for Elena
        await startServerWithSchema(OWNED_CONTACTS)
        const bruno = await createAuthenticatedMember({ email: 'bruno@address-book.example' })
        const alice = await createAuthenticatedMember({ email: 'alice@address-book.example' })
        await executeQuery(
          `INSERT INTO contacts (id, email, full_name, owner_id) VALUES
            (101, 'dana@studio.example', 'Dana Ortiz', '${bruno.user.id}'),
            (102, 'elena@studio.example', 'Elena Park', '${alice.user.id}')`
        )
        const mine = (email: string, fullName: string) => ({
          fields: { email, full_name: fullName, owner_id: alice.user.id },
        })

        // WHEN: Alice imports two contacts, the second for Dana's address
        const hidden = await request.post('/api/tables/contacts/records/batch', {
          data: {
            records: [
              mine('farid@studio.example', 'Farid Haddad'),
              mine('dana@studio.example', 'Dana'),
            ],
          },
        })

        // THEN: the refusal a write out of her reach gets, and no record of the batch
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
        const { rows } = await executeQuery('SELECT count(*) AS n FROM contacts')
        expect(Number(rows[0].n)).toBe(2)

        // WHEN (control): the same import, its second record for Elena's address
        const visible = await request.post('/api/tables/contacts/records/batch', {
          data: {
            records: [
              mine('farid@studio.example', 'Farid Haddad'),
              mine('elena@studio.example', 'Elena'),
            ],
          },
        })

        // THEN: the conflict
        expect(visible.status()).toBe(409)
        expect((await visible.json()).code).toBe('CONFLICT')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-024: an update moving a contact onto an address held by a contact the member may not read answers the same 404 and changes nothing, and a reader still gets the 409',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: Bruno's contact for Dana, out of Alice's sight, and Alice's two
        // contacts, for Elena and for Farid
        await startServerWithSchema(OWNED_CONTACTS)
        const bruno = await createAuthenticatedMember({ email: 'bruno@address-book.example' })
        const alice = await createAuthenticatedMember({ email: 'alice@address-book.example' })
        await executeQuery(
          `INSERT INTO contacts (id, email, full_name, owner_id) VALUES
            (101, 'dana@studio.example', 'Dana Ortiz', '${bruno.user.id}'),
            (102, 'elena@studio.example', 'Elena Park', '${alice.user.id}'),
            (103, 'farid@studio.example', 'Farid Haddad', '${alice.user.id}')`
        )

        // WHEN: Alice moves Farid's contact onto Dana's address
        const hidden = await request.patch('/api/tables/contacts/records/103', {
          data: { fields: { email: 'dana@studio.example' } },
        })

        // THEN: the refusal a write out of her reach gets
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)

        // AND: Farid's contact is unchanged
        const { rows } = await executeQuery('SELECT email FROM contacts WHERE id = 103')
        expect(rows[0].email).toBe('farid@studio.example')

        // WHEN (control): she moves it onto Elena's address, held by a contact she reads
        const visible = await request.patch('/api/tables/contacts/records/103', {
          data: { fields: { email: 'elena@studio.example' } },
        })

        // THEN: the conflict
        expect(visible.status()).toBe(409)
        expect((await visible.json()).code).toBe('CONFLICT')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-025: a batch update moving a contact onto an address held by a contact the member may not read answers the same 404 and changes none of the batch, and a reader still gets the 409',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: Bruno's contact for Dana, out of Alice's sight, and Alice's three
        // contacts, for Elena, Farid and Grace
        await startServerWithSchema(OWNED_CONTACTS)
        const bruno = await createAuthenticatedMember({ email: 'bruno@address-book.example' })
        const alice = await createAuthenticatedMember({ email: 'alice@address-book.example' })
        await executeQuery(
          `INSERT INTO contacts (id, email, full_name, owner_id) VALUES
            (101, 'dana@studio.example', 'Dana Ortiz', '${bruno.user.id}'),
            (102, 'elena@studio.example', 'Elena Park', '${alice.user.id}'),
            (103, 'farid@studio.example', 'Farid Haddad', '${alice.user.id}'),
            (104, 'grace@studio.example', 'Grace Liu', '${alice.user.id}')`
        )

        // WHEN: one batch retitles Grace's contact and moves Farid's onto Dana's address
        const hidden = await request.patch('/api/tables/contacts/records/batch', {
          data: {
            records: [
              { id: 104, fields: { full_name: 'Grace Liu-Moreau' } },
              { id: 103, fields: { email: 'dana@studio.example' } },
            ],
          },
        })

        // THEN: the refusal a write out of her reach gets, and neither record changes
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
        const { rows } = await executeQuery(
          'SELECT email, full_name FROM contacts WHERE id IN (103, 104) ORDER BY id'
        )
        expect(rows).toEqual([
          { email: 'farid@studio.example', full_name: 'Farid Haddad' },
          { email: 'grace@studio.example', full_name: 'Grace Liu' },
        ])

        // WHEN (control): the same batch moves Farid's contact onto Elena's address
        const visible = await request.patch('/api/tables/contacts/records/batch', {
          data: {
            records: [
              { id: 104, fields: { full_name: 'Grace Liu-Moreau' } },
              { id: 103, fields: { email: 'elena@studio.example' } },
            ],
          },
        })

        // THEN: the conflict
        expect(visible.status()).toBe(409)
        expect((await visible.json()).code).toBe('CONFLICT')
      }
    )

    // The bulk-form update an HTML page posts answers what the batch update answers for the same
    // change: a refused unique value is never its success or its `_redirect`, so the page does not
    // say it saved a change it did not.
    test(
      'API-TABLES-RECORDS-BATCH-PATCH-026: a bulk-form update refused over a taken value answers what the batch update answers — the 404 when a contact the member may not read holds it, the 409 when she reads it — never its success or its redirect, and changes nothing',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: Bruno's contact for Dana, out of Alice's sight, and Alice's two
        // contacts, for Elena and for Farid
        await startServerWithSchema(OWNED_CONTACTS)
        const bruno = await createAuthenticatedMember({ email: 'bruno@address-book.example' })
        const alice = await createAuthenticatedMember({ email: 'alice@address-book.example' })
        await executeQuery(
          `INSERT INTO contacts (id, email, full_name, owner_id) VALUES
            (101, 'dana@studio.example', 'Dana Ortiz', '${bruno.user.id}'),
            (102, 'elena@studio.example', 'Elena Park', '${alice.user.id}'),
            (103, 'farid@studio.example', 'Farid Haddad', '${alice.user.id}')`
        )
        /** Post the contacts page's bulk edit of Farid's contact, as the browser does. */
        const bulkMoveFarid = (email: string) =>
          request.post('/api/tables/contacts/records/bulk-update', {
            form: {
              _ids: JSON.stringify([103]),
              _data: JSON.stringify({ email }),
              _redirect: '/contacts',
            },
            maxRedirects: 0,
          })

        // WHEN: Alice moves Farid's contact onto Dana's address
        const hidden = await bulkMoveFarid('dana@studio.example')

        // THEN: the refusal a write out of her reach gets — no success, no redirect
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)

        // WHEN: she moves it onto Elena's address, held by a contact she reads
        const visible = await bulkMoveFarid('elena@studio.example')

        // THEN: the conflict the batch update answers — no success, no redirect
        expect(visible.status()).toBe(409)
        expect((await visible.json()).code).toBe('CONFLICT')

        // AND: Farid's contact is unchanged by either
        const before = await executeQuery('SELECT email FROM contacts WHERE id = 103')
        expect(before.rows[0].email).toBe('farid@studio.example')

        // WHEN (control): she moves it onto an address nobody holds
        const free = await bulkMoveFarid('farid.haddad@studio.example')

        // THEN (control): the page's redirect, and the change is made
        expect(free.status()).toBe(302)
        expect(free.headers()['location']).toBe('/contacts')
        const after = await executeQuery('SELECT email FROM contacts WHERE id = 103')
        expect(after.rows[0].email).toBe('farid.haddad@studio.example')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-POST-040: a create whose unique value sits in a field the member may write but not read answers the same 404, and an admin, who reads it, still gets the 409',
      { tag: ['@spec', '@domain:records'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
      }) => {
        // GIVEN: a staff register holding Ines's badge number, which only an admin reads
        await startServerWithSchema(BADGE_REGISTER)
        await createAuthenticatedMember({ email: 'tom@staff-register.example' })
        await executeQuery(
          "INSERT INTO staff (id, badge_number, full_name) VALUES (101, 'B-1042', 'Ines Duval')"
        )
        // The refusal a write out of the member's reach gets: an unknown record
        const outOfReach = await request.patch('/api/tables/staff/records/999', {
          data: { fields: { full_name: 'Nobody' } },
        })
        expect(outOfReach.status()).toBe(404)

        // WHEN: the member files a new starter under Ines's badge number
        const hidden = await request.post('/api/tables/staff/records', {
          data: { fields: { badge_number: 'B-1042', full_name: 'Noah Petit' } },
        })

        // THEN: the same refusal, body for body, and nothing stored
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(await outOfReach.json())
        const { rows } = await executeQuery('SELECT count(*) AS n FROM staff')
        expect(Number(rows[0].n)).toBe(1)

        // WHEN (control): an admin, who reads badge numbers, files the same badge
        await createAuthenticatedAdmin({ email: 'hr@staff-register.example' })
        const visible = await request.post('/api/tables/staff/records', {
          data: { fields: { badge_number: 'B-1042', full_name: 'Noah Petit' } },
        })

        // THEN: the admin is told it is a conflict
        expect(visible.status()).toBe(409)
        expect((await visible.json()).code).toBe('CONFLICT')
      }
    )
  })

  // ==========================================================================
  // The same rule on a uniqueness rule spanning several fields (POST-041,
  // PATCH-027). A member re-booking a room at a slot she already holds herself is told it is a
  // conflict, as a single-field rule tells her. The record holding the value is the one holding
  // EVERY field of the set at once: a booking of the same room at another slot, or of another room
  // at the same slot, holds nothing.
  // ==========================================================================
  test.describe('A collision on a uniqueness rule spanning several fields', () => {
    test(
      'API-TABLES-RECORDS-BATCH-POST-041: a create colliding on a multi-field unique rule with a booking the member reads answers the 409 a single-field collision answers, and one colliding with a booking she may not read still answers the out-of-reach 404',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: Alice's booking of Orion at 10:00; Bruno's, out of her sight,
        // of Orion at 11:00 (her room, another slot) and of Vega at 10:00
        // (her slot, another room)
        await startServerWithSchema(ROOM_BOOKINGS)
        const bruno = await createAuthenticatedMember({ email: 'bruno@meeting-rooms.example' })
        const alice = await createAuthenticatedMember({ email: 'alice@meeting-rooms.example' })
        await executeQuery(
          `INSERT INTO bookings (id, room, slot, topic, booked_by) VALUES
            (101, 'Orion', '2026-11-04 10:00', 'Quarterly review', '${alice.user.id}'),
            (102, 'Orion', '2026-11-04 11:00', 'Hiring panel', '${bruno.user.id}'),
            (103, 'Vega', '2026-11-04 10:00', 'Vendor call', '${bruno.user.id}')`
        )
        const book = (room: string, slot: string, topic: string) =>
          request.post('/api/tables/bookings/records', {
            data: { fields: { room, slot, topic, booked_by: alice.user.id } },
          })

        // WHEN: Alice books Orion at 10:00 again, a slot her own booking holds
        const visible = await book('Orion', '2026-11-04 10:00', 'Design critique')

        // THEN: she is told the slot is taken — the very answer a single-field
        // collision gets — although bookings she may not read share its room
        // and its slot
        expect(visible.status()).toBe(409)
        expect(await visible.json()).toEqual(UNIQUE_CONFLICT)

        // The refusal a write out of her reach gets: an edit of Bruno's booking
        const outOfReach = await request.patch('/api/tables/bookings/records/102', {
          data: { fields: { topic: 'Hiring panel (moved)' } },
        })
        expect(outOfReach.status()).toBe(404)

        // WHEN (control): she books Orion at 11:00, the slot Bruno's booking holds
        const hidden = await book('Orion', '2026-11-04 11:00', 'Design critique')

        // THEN (control): the same refusal, body for body — not a conflict,
        // although her own booking shares its room
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(await outOfReach.json())
        expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)

        // AND: neither refused booking was stored
        const { rows } = await executeQuery('SELECT count(*) AS n FROM bookings')
        expect(Number(rows[0].n)).toBe(3)

        // WHEN (control): she books Vega at 11:00, which nobody holds
        const free = await book('Vega', '2026-11-04 11:00', 'Design critique')

        // THEN (control): the booking is made
        expect(free.status()).toBe(201)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-027: an update moving a booking onto a room and slot a booking the member reads holds answers the 409 and changes nothing, and onto one a booking she may not read holds still answers the out-of-reach 404',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: Alice's bookings of Orion at 10:00 and at 15:00, and Bruno's,
        // out of her sight, of Orion at 11:00
        await startServerWithSchema(ROOM_BOOKINGS)
        const bruno = await createAuthenticatedMember({ email: 'bruno@meeting-rooms.example' })
        const alice = await createAuthenticatedMember({ email: 'alice@meeting-rooms.example' })
        await executeQuery(
          `INSERT INTO bookings (id, room, slot, topic, booked_by) VALUES
            (101, 'Orion', '2026-11-04 10:00', 'Quarterly review', '${alice.user.id}'),
            (102, 'Orion', '2026-11-04 11:00', 'Hiring panel', '${bruno.user.id}'),
            (104, 'Orion', '2026-11-04 15:00', 'Design critique', '${alice.user.id}')`
        )
        // The update names the slot alone: the room the rule also spans is the
        // one the booking already holds
        const moveDesignCritique = (slot: string) =>
          request.patch('/api/tables/bookings/records/104', { data: { fields: { slot } } })

        // WHEN: Alice moves her 15:00 booking to 10:00, which her own booking holds
        const visible = await moveDesignCritique('2026-11-04 10:00')

        // THEN: she is told the slot is taken
        expect(visible.status()).toBe(409)
        expect(await visible.json()).toEqual(UNIQUE_CONFLICT)

        // WHEN (control): she moves it to 11:00, which Bruno's booking holds
        const hidden = await moveDesignCritique('2026-11-04 11:00')

        // THEN (control): the refusal a write out of her reach gets
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)

        // AND: the booking is still at 15:00
        const { rows } = await executeQuery('SELECT slot FROM bookings WHERE id = 104')
        expect(rows[0].slot).toBe('2026-11-04 15:00')
      }
    )
  })

  // ==========================================================================
  // A computed field is refused by every batch and bulk door, as the
  // single-record create refuses it (CREATE-028) and the single-record update
  // does (UPDATE-034): 400, naming the field, and nothing of the request
  // written — on any record it names.
  // ==========================================================================
  test.describe('A computed field on a batch or bulk write', () => {
    test(
      'API-TABLES-RECORDS-BATCH-POST-042: a batch create naming a formula, a rollup or an autonumber field is refused with 400 naming it, and stores none of the batch',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: the billing desk, holding one client and no invoice yet
        await startServerWithSchema(BILLING_DESK)
        await createAuthenticatedUser({ email: 'lea@billing.example' })
        const client = await request.post('/api/tables/clients/records', {
          data: { fields: { name: 'Northwind Traders' } },
        })
        expect(client.status(), await client.text()).toBe(201)

        // WHEN: Léa imports two records at a time, the second carrying a value
        // for a computed field — one batch per kind of computed field
        const batches = [
          {
            table: 'invoices',
            second: { note: 'Net 60', amount: 40, client_id: 1, invoice_number: 77 },
            field: 'invoice_number',
          },
          {
            table: 'clients',
            second: { name: 'Contoso', outstanding: 0 },
            field: 'outstanding',
          },
          {
            table: 'invoices',
            second: { note: 'Net 60', amount: 40, client_id: 1, amount_with_tax: 0 },
            field: 'amount_with_tax',
          },
        ]
        for (const batch of batches) {
          const first =
            batch.table === 'invoices'
              ? { note: 'Net 30', amount: 100, client_id: 1 }
              : { name: 'Fabrikam' }
          const response = await request.post(`/api/tables/${batch.table}/records/batch`, {
            data: { records: [{ fields: first }, { fields: batch.second }] },
          })

          // THEN: refused as a single create is — 400, naming the field
          expect(response.status(), `${batch.field}: ${await response.text()}`).toBe(400)
          const body = await response.json()
          expect(body.success).toBe(false)
          expect(body.code).toBe('VALIDATION_ERROR')
          expect(body.message).toBe(`Cannot write to readonly field '${batch.field}'`)

          // AND: neither record of the batch was stored
          expect(await countRows(executeQuery)).toEqual({ clients: 1, invoices: 0 })
        }

        // WHEN (guard): the same import without the computed fields
        const imported = await request.post('/api/tables/invoices/records/batch', {
          data: {
            records: [
              { fields: { note: 'Net 30', amount: 100, client_id: 1 } },
              { fields: { note: 'Net 60', amount: 40, client_id: 1 } },
            ],
          },
        })

        // THEN: both are stored, numbered by the database in turn
        expect(imported.status(), await imported.text()).toBe(201)
        const numbers = await executeQuery('SELECT invoice_number FROM invoices ORDER BY id')
        expect(numbers.rows.map((row) => Number(row.invoice_number))).toEqual([1, 2])
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-029: a batch update naming a computed field, or clearing one with null, is refused with 400 naming it, and changes none of the batch',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: two clients, each owing on one invoice
        await startServerWithSchema(BILLING_DESK)
        await createAuthenticatedUser({ email: 'lea@billing.example' })
        await seedTwoInvoices(request)
        const before = await billingSnapshot(executeQuery)

        // WHEN: Léa edits both records of a table at once, the second edit
        // carrying a computed field — one batch per kind, and one clearing it
        const batches = [
          { table: 'invoices', second: { note: 'Disputed', invoice_number: 4200 } },
          { table: 'clients', second: { name: 'Contoso Ltd', outstanding: 0 } },
          { table: 'clients', second: { name: 'Contoso Ltd', outstanding: null } },
          { table: 'invoices', second: { note: 'Disputed', amount_with_tax: 0 } },
        ]
        for (const batch of batches) {
          const field = Object.keys(batch.second)[1]!
          const first = batch.table === 'invoices' ? { note: 'Paid' } : { name: 'Fabrikam Inc' }
          const response = await request.patch(`/api/tables/${batch.table}/records/batch`, {
            data: {
              records: [
                { id: 1, fields: first },
                { id: 2, fields: batch.second },
              ],
            },
          })

          // THEN: refused as a single update is — 400, naming the field
          expect(response.status(), `${field}: ${await response.text()}`).toBe(400)
          const body = await response.json()
          expect(body.success).toBe(false)
          expect(body.code).toBe('VALIDATION_ERROR')
          expect(body.message).toBe(`Cannot write to readonly field '${field}'`)

          // AND: neither record changed — not even the first, which named no
          // computed field
          expect(await billingSnapshot(executeQuery)).toEqual(before)
        }

        // WHEN (guard): the same batch edit without the computed field
        const edited = await request.patch('/api/tables/invoices/records/batch', {
          data: {
            records: [
              { id: 1, fields: { note: 'Paid' } },
              { id: 2, fields: { note: 'Disputed' } },
            ],
          },
        })

        // THEN: both are applied
        expect(edited.status(), await edited.text()).toBe(200)
        const notes = await executeQuery('SELECT note FROM invoices ORDER BY id')
        expect(notes.rows.map((row) => row.note)).toEqual(['Paid', 'Disputed'])
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-030: a bulk-form update naming a computed field, or clearing one with null, is refused with 400 naming it — never its success or its redirect — and changes no record',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: two clients, each owing on one invoice
        await startServerWithSchema(BILLING_DESK)
        await createAuthenticatedUser({ email: 'lea@billing.example' })
        await seedTwoInvoices(request)
        const before = await billingSnapshot(executeQuery)

        /** Post a list page's bulk edit of both records, as the browser does. */
        const bulkEdit = (table: string, data: Record<string, unknown>) =>
          request.post(`/api/tables/${table}/records/bulk-update`, {
            form: {
              _ids: JSON.stringify([1, 2]),
              _data: JSON.stringify(data),
              _redirect: `/${table}`,
            },
            maxRedirects: 0,
          })

        // WHEN: Léa applies one change to both records, the change carrying a
        // computed field — one post per kind, and one clearing it
        const posts = [
          { table: 'invoices', data: { note: 'Archived', invoice_number: 4200 } },
          { table: 'clients', data: { name: 'Archived', outstanding: 0 } },
          { table: 'clients', data: { name: 'Archived', outstanding: null } },
          { table: 'invoices', data: { note: 'Archived', amount_with_tax: 0 } },
        ]
        for (const post of posts) {
          const field = Object.keys(post.data)[1]!
          const response = await bulkEdit(post.table, post.data)

          // THEN: refused — 400 naming the field, no redirect
          expect(response.status(), `${field}: ${await response.text()}`).toBe(400)
          expect(response.headers()['location']).toBeUndefined()
          const body = await response.json()
          expect(body.success).toBe(false)
          expect(body.code).toBe('VALIDATION_ERROR')
          expect(body.message).toBe(`Cannot write to readonly field '${field}'`)

          // AND: no record changed
          expect(await billingSnapshot(executeQuery)).toEqual(before)
        }

        // WHEN (guard): the same change without the computed field
        const archived = await bulkEdit('invoices', { note: 'Archived' })

        // THEN: the page's redirect, and both invoices carry the change
        expect(archived.status()).toBe(302)
        expect(archived.headers()['location']).toBe('/invoices')
        const notes = await executeQuery('SELECT note FROM invoices ORDER BY id')
        expect(notes.rows.map((row) => row.note)).toEqual(['Archived', 'Archived'])
      }
    )
  })

  test.describe('Rich text and web addresses on a batch, bulk or import write', () => {
    test(
      'API-TABLES-RECORDS-BATCH-POST-043: a batch create and a CSV import clean a rich-text field and check a url field as a single create does, storing none of a batch one of whose addresses is not a web address',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: the newsroom, with no article yet
        // WHEN: articles arrive by batch create and by CSV import, some with markup, one with a script address
        // THEN: markup is cleaned as a single create cleans it, and a batch with a non-web address stores nothing
        await expectBatchCreateAndImportToKeepRecordValueRules({
          boot: (app) => startServerWithSchema(app),
          request,
          executeQuery,
          createAuthenticatedUser,
        })
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-PATCH-032: a batch update and a bulk update from the grid clean a rich-text field and check a url field as a single update does, changing none of the batch one of whose addresses is not a web address',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: two articles citing their sources
        // WHEN: a batch update and a grid bulk update write markup and non-web addresses
        // THEN: markup is cleaned as a single update cleans it, and no source changes to a non-web address
        await expectBatchAndBulkUpdateToKeepRecordValueRules({
          boot: (app) => startServerWithSchema(app),
          request,
          executeQuery,
          createAuthenticatedUser,
        })
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-020: an upsert cleans a rich-text field and checks a url field on both its create and its update branch, as the single-record routes do, and writes nothing when an address is not a web address',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a product catalogue synced from a supplier feed on the SKU
        // WHEN: the feed upserts markup and non-web datasheet addresses on both branches
        // THEN: markup is cleaned on both branches, and a non-web address is refused with nothing written
        await expectUpsertToKeepRecordValueRules({
          boot: (app) => startServerWithSchema(app),
          request,
          executeQuery,
          createAuthenticatedUser,
        })
      }
    )
  })

  test.describe('A stored signature on a batch, bulk, upsert or import write', () => {
    test(
      'API-TABLES-RECORDS-BATCH-PATCH-033: a batch update and a bulk update from the grid leave a stored signature as it was, refused with 400 as a single update refuses it, and change none of their records',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a signed quote and an unsigned one
        // WHEN: a batch update and a grid bulk update write a second signature, or clear the first
        // THEN: each is refused as the single update refuses it, and no quote changes
        await expectBatchAndBulkUpdateToKeepAStoredSignature({
          boot: (app) => startServerWithSchema(app),
          request,
          executeQuery,
          createAuthenticatedUser,
        })
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-021: an upsert and a CSV import overwriting a signed record leave its signature as it was, refused with 400 as a single update refuses it',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a signed quote, matched on its unique reference
        // WHEN: an upsert and a CSV import overwrite it with a second signature
        // THEN: each is refused as the single update refuses it, and the quote is as it was
        await expectUpsertAndImportToKeepAStoredSignature({
          boot: (app) => startServerWithSchema(app),
          request,
          executeQuery,
          createAuthenticatedUser,
        })
      }
    )
  })
})
